import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import {
  buildOrdersCsv,
  calculateValidatedOrderTotals,
  SUPER_ADMIN_EMAIL,
  type RequestedOrderItemInput,
} from './src/lib/domainLogic.ts';
import {
  FOOD_TYPE_OPTIONS,
  MASTER_MENU_CATEGORIES,
  MASTER_MENU_DISHES,
  normalizeRestaurantFoodType,
} from './src/lib/indianMenuLibrary.ts';
import { paymentProvider } from './src/lib/paymentProvider.ts';
import { toPublicAccessibleOrigin } from './src/lib/publicUrl.ts';
import {
  CrossTenantAccessError,
  StoreValidationError,
  tenantStore,
  type AdminCreateHotelInput,
  type AdminUpdateHotelInput,
  type HotelSessionPayload,
  type PublicSubmitRegistrationInput,
  type SuperAdminSessionPayload,
} from './src/lib/tenantStore.ts';
import type { MenuItem, OrderRecord, WaiterCallReason } from './src/types/domain.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load public Firebase web config for projectId (verifyIdToken requires NO IAM permissions)
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseProjectId = '';
if (fs.existsSync(firebaseConfigPath)) {
  try {
    const raw = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as { projectId?: string };
    firebaseProjectId = raw.projectId || '';
  } catch {
    firebaseProjectId = '';
  }
}

const adminApp =
  firebaseProjectId && firebaseProjectId !== 'remixed-project-id'
    ? getApps().length
      ? getApp()
      : initializeApp({ projectId: firebaseProjectId })
    : null;

interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
  hotelSession?: HotelSessionPayload;
  superAdminSession?: SuperAdminSessionPayload;
}

// Simple rate limiter for login and password reset endpoints
const authRateMap = new Map<string, number[]>();
function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (authRateMap.get(key) || []).filter((t) => t > now - windowMs);
  if (hits.length >= maxRequests) {
    authRateMap.set(key, hits);
    return false;
  }
  hits.push(now);
  authRateMap.set(key, hits);
  return true;
}

function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return '';
  return authHeader.slice('Bearer '.length).trim();
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (Array.isArray(forwarded)) return forwarded[0] || 'unknown';
  if (typeof forwarded === 'string') return forwarded.split(',')[0].trim() || 'unknown';
  return req.ip || 'unknown';
}

function handleApiError(res: Response, err: unknown): void {
  if (err instanceof CrossTenantAccessError) {
    res.status(403).json({ error: err.message, code: 'CROSS_TENANT_DENIED' });
    return;
  }
  if (err instanceof StoreValidationError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  res.status(500).json({ error: message });
}

async function requireFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Missing Bearer authentication token.' });
    return;
  }
  if (!adminApp) {
    res.status(401).json({ error: 'Firebase authentication verification unavailable.' });
    return;
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
  }
}

async function requireSuperAdminAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Super Admin authentication required.' });
    return;
  }

  // 1. Explicitly block Hotel Owner tokens from ever accessing Super Admin routes
  const hotelCheck = tenantStore.verifySessionToken(token);
  if (hotelCheck.valid) {
    res.status(403).json({
      error: 'Forbidden: Hotel Owner sessions cannot access Super Admin endpoints.',
    });
    return;
  }

  // 2. Verify signed DineOS Super Admin session token (checks SUPER_ADMIN role & sessionVersion)
  if (token.startsWith('sa_v1.')) {
    const saCheck = tenantStore.verifySuperAdminSessionToken(token);
    if (!saCheck.valid || !saCheck.payload) {
      res.status(401).json({ error: saCheck.reason || 'Invalid or expired Super Admin session.' });
      return;
    }
    req.superAdminSession = saCheck.payload;
    req.user = {
      uid: saCheck.payload.uid,
      email: saCheck.payload.email,
      email_verified: true,
    } as DecodedIdToken;
    next();
    return;
  }

  // 3. Fallback: Verified Firebase Google Sign-In ID token for Super Admin
  if (!adminApp) {
    res.status(401).json({ error: 'Invalid or expired Super Admin session.' });
    return;
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    const email = (decoded.email || '').toLowerCase();
    if (!decoded.email_verified || email !== SUPER_ADMIN_EMAIL.toLowerCase()) {
      res.status(403).json({ error: 'Forbidden: Only verified DineOS Super Admin can perform this action.' });
      return;
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired Super Admin session.' });
  }
}

function rejectHotelOwnerOnAdminPortal(req: Request, res: Response): boolean {
  const token = extractBearerToken(req);
  if (!token) return false;
  const hotelCheck = tenantStore.verifySessionToken(token);
  if (hotelCheck.valid) {
    res.status(403).json({
      error: 'Forbidden: Hotel Owner accounts cannot access Super Admin authentication or recovery.',
    });
    return true;
  }
  return false;
}

function requireSuperAdminRecoveryPortalHeader(req: Request, res: Response): boolean {
  const portalHeader = String(req.headers['x-dineos-portal'] || '').trim();
  if (portalHeader !== 'super-admin-recovery') {
    res.status(403).json({
      error: 'Forbidden: Super Admin recovery APIs are restricted to the DineOS Super Admin recovery portal.',
    });
    return false;
  }
  return true;
}

function requireHotelOwnerSession(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Hotel Owner authentication required. Sign in with your Login ID.' });
    return;
  }
  if (token.startsWith('sa_v1.')) {
    res.status(403).json({
      error: 'Forbidden: Super Admin session tokens are isolated from Hotel Owner workspace routes.',
    });
    return;
  }
  const check = tenantStore.verifySessionToken(token);
  if (!check.valid || !check.payload) {
    res.status(401).json({ error: check.reason || 'Invalid or expired hotel session.' });
    return;
  }
  req.hotelSession = check.payload;

  // Strict multi-tenant boundary check: reject any attempt to supply another tenantId in query/body/params
  try {
    const suppliedQuery = typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined;
    const suppliedBody =
      req.body && typeof req.body === 'object' && typeof (req.body as { tenantId?: unknown }).tenantId === 'string'
        ? ((req.body as { tenantId?: string }).tenantId as string)
        : undefined;
    const suppliedParam = typeof req.params.tenantId === 'string' ? req.params.tenantId : undefined;

    tenantStore.assertTenantBoundary(check.payload.tenantId, suppliedQuery);
    tenantStore.assertTenantBoundary(check.payload.tenantId, suppliedBody);
    tenantStore.assertTenantBoundary(check.payload.tenantId, suppliedParam);
    next();
  } catch (err) {
    handleApiError(res, err);
  }
}

function requireActiveHotelSubscription(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.hotelSession) {
    res.status(401).json({ error: 'Hotel session required.' });
    return;
  }
  try {
    tenantStore.assertOperationalSubscription(req.hotelSession.tenantId);
    next();
  } catch (err) {
    if (err instanceof StoreValidationError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: 'SUBSCRIPTION_EXPIRED',
      });
      return;
    }
    handleApiError(res, err);
  }
}

async function requireAnyStaffAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (token.startsWith('sa_v1.')) {
    const saCheck = tenantStore.verifySuperAdminSessionToken(token);
    if (saCheck.valid && saCheck.payload) {
      req.superAdminSession = saCheck.payload;
      req.user = {
        uid: saCheck.payload.uid,
        email: saCheck.payload.email,
        email_verified: true,
      } as DecodedIdToken;
      next();
      return;
    }
  }
  const hotelCheck = tenantStore.verifySessionToken(token);
  if (hotelCheck.valid && hotelCheck.payload) {
    req.hotelSession = hotelCheck.payload;
    next();
    return;
  }
  if (adminApp) {
    try {
      const decoded = await getAuth(adminApp).verifyIdToken(token);
      req.user = decoded;
      next();
      return;
    } catch {
      // fall through to 401
    }
  }
  res.status(401).json({ error: 'Invalid or expired authentication token.' });
}

// Track recent idempotency keys in server memory to prevent rapid duplicate submissions
const recentIdempotencyKeys = new Map<string, { createdAt: number; orderHash: string }>();

function pruneIdempotencyCache() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [key, entry] of recentIdempotencyKeys.entries()) {
    if (entry.createdAt < cutoff) {
      recentIdempotencyKeys.delete(key);
    }
  }
}

async function startServer() {
  const app = express();
  const distDir = path.resolve(__dirname, 'dist');
  const distIndexHtml = path.join(distDir, 'index.html');
  const hasDistBuild = fs.existsSync(distIndexHtml);
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (hasDistBuild && process.env.NODE_ENV !== 'development');

  // Automatic demo hotel creation is DISABLED in production.
  // Retained accounts (such as JKDEMO) remain untouched; seeding runs only when explicitly opted in for dev/demo.
  if (process.env.ENABLE_DEMO_SEED === 'true' && !isProd) {
    tenantStore.ensureDemoShowcaseHotel();
  }
  const port =
    isProd && !process.env.NGINX_PORT
      ? Number(process.env.PORT || 3000)
      : Number(process.env.DEFAULT_APP_PORT || 3000);

  // Capture raw body for Cashfree webhook HMAC verification
  app.use(
    '/api/payments/cashfree/webhook',
    express.raw({ type: 'application/json', limit: '256kb' })
  );
  // Allow bounded 4MB JSON payloads strictly on image upload routes (Payment QR, Payment Screenshot, Dish Photos, Hotel Settings)
  app.use('/api/public/registrations/payment-proof', express.json({ limit: '4mb' }));
  app.use('/api/admin/payment-settings', express.json({ limit: '4mb' }));
  app.use('/api/tenant/menu-items', express.json({ limit: '4mb' }));
  app.use('/api/tenant/settings', express.json({ limit: '4mb' }));
  app.use('/api/tenant/subscription/renew', express.json({ limit: '8mb' }));
  app.use(express.json({ limit: '512kb' }));

  const dispatchOptionalAdminEmail = async (subject: string, textBody: string): Promise<void> => {
    const apiKey = (process.env.RESEND_API_KEY || '').trim();
    const fromEmail = (process.env.NOTIFICATION_FROM_EMAIL || '').trim();
    if (!apiKey || !fromEmail) return;
    try {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [SUPER_ADMIN_EMAIL],
          subject,
          text: textBody,
        }),
      });
    } catch {
      // Non-blocking notification failure
    }
  };

  const resolveServerPublicUrl = (req: Request): string => {
    const raw =
      (process.env.PUBLIC_APP_URL || '').trim() ||
      (process.env.SHARED_APP_URL || '').trim() ||
      (process.env.APP_URL || '').trim() ||
      `${req.protocol}://${req.get('host')}`;
    return toPublicAccessibleOrigin(raw);
  };

  // ---------------------------------------------------------------------------
  // PUBLIC HEALTH & RUNTIME CONFIG
  // ---------------------------------------------------------------------------
  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'DineOS API',
      tagline: 'Smart Restaurant Management System',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      cashfreeConfigured: paymentProvider.isConfigured(),
      publicAppUrl: resolveServerPublicUrl(req),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/public/config', (req, res) => {
    const paySettings = tenantStore.getPlatformPaymentSettings();
    res.json({
      brand: 'DineOS',
      tagline: 'Smart Restaurant Management System',
      publicAppUrl: resolveServerPublicUrl(req),
      menuPathTemplate: '/menu/{restaurantSlug}/{tableToken}',
      publicRegistrationEnabled: true,
      otpRequired: false,
      paymentUpiConfigured: Boolean(paySettings.upiId || paySettings.qrImageDataUrl),
      paymentUpiId: paySettings.upiId,
      paymentPayeeName: paySettings.payeeName,
      paymentQrImageUrl: paySettings.qrImageDataUrl,
      paymentInstructions: paySettings.paymentInstructions,
    });
  });

  // ---------------------------------------------------------------------------
  // HOTEL OWNER AUTHENTICATION (UNIQUE LOGIN ID + PASSWORD ONLY — ZERO OTP)
  // ---------------------------------------------------------------------------
  app.post('/api/auth/hotel-login', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`login:${ip}`, 25, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many login attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    try {
      const { loginId, password } = req.body as { loginId?: string; password?: string };
      const result = tenantStore.authenticateHotelOwner(loginId || '', password || '');
      res.status(200).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/auth/hotel-session', requireHotelOwnerSession, (req: AuthenticatedRequest, res: Response) => {
    try {
      const tenantId = req.hotelSession!.tenantId;
      const workspace = tenantStore.getTenantWorkspace(tenantId);
      res.status(200).json({
        session: req.hotelSession,
        restaurant: workspace.restaurant,
        subscription: workspace.subscription,
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/auth/change-password', requireHotelOwnerSession, (req: AuthenticatedRequest, res: Response) => {
    try {
      const { currentPassword, newPassword } = req.body as {
        currentPassword?: string;
        newPassword?: string;
      };
      const result = tenantStore.changeOwnPassword(
        req.hotelSession!.tenantId,
        currentPassword || '',
        newPassword || ''
      );
      res.status(200).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/auth/request-password-reset', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`pwreset:${ip}`, 10, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many reset requests. Please contact DineOS Super Admin directly.',
      });
      return;
    }
    try {
      const { loginId, contactNote } = req.body as { loginId?: string; contactNote?: string };
      const result = tenantStore.requestAdminAssistedPasswordReset(loginId || '', contactNote);
      res.status(200).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // SUPER ADMIN AUTHENTICATION & SUPER-ADMIN-ONLY PASSWORD RECOVERY
  // Completely independent of Hotel Owner login & strictly blocked for Hotel Owners
  // ---------------------------------------------------------------------------
  app.get('/api/auth/super-admin/status', (req: Request, res: Response) => {
    if (rejectHotelOwnerOnAdminPortal(req, res)) return;
    try {
      const status = tenantStore.getSuperAdminAuthStatus();
      res.status(200).json({
        hasPasswordConfigured: status.hasPasswordConfigured,
        securityQuestion: status.securityQuestion,
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/auth/super-admin/login', (req: Request, res: Response) => {
    if (rejectHotelOwnerOnAdminPortal(req, res)) return;
    const ip = getClientIp(req);
    if (!checkRateLimit(`sa-login:${ip}`, 15, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many Super Admin login attempts. Please wait 15 minutes and try again.',
      });
      return;
    }

    try {
      const { loginId, password } = req.body as { loginId?: string; password?: string };
      const result = tenantStore.authenticateSuperAdmin(loginId || '', password || '');
      res.status(200).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get(
    '/api/auth/super-admin/session',
    requireSuperAdminAuth,
    (req: AuthenticatedRequest, res: Response) => {
      res.status(200).json({
        authenticated: true,
        session: req.superAdminSession || {
          uid: req.user?.uid,
          email: req.user?.email,
          role: 'super_admin',
          canonicalRole: 'SUPER_ADMIN',
        },
      });
    }
  );

  app.post(
    '/api/auth/super-admin/logout',
    requireSuperAdminAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const { invalidateAll } = (req.body || {}) as { invalidateAll?: boolean };
      if (invalidateAll) {
        tenantStore.invalidateSuperAdminSessions();
      }
      res.status(200).json({ ok: true });
    }
  );

  app.post('/api/auth/super-admin/recovery/verify', (req: Request, res: Response) => {
    if (rejectHotelOwnerOnAdminPortal(req, res)) return;
    if (!requireSuperAdminRecoveryPortalHeader(req, res)) return;

    const ip = getClientIp(req);
    if (!checkRateLimit(`sa-recovery-verify:${ip}`, 10, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many recovery attempts from this network. Please wait 15 minutes before retrying.',
      });
      return;
    }

    try {
      const { loginId, securityAnswer } = req.body as {
        loginId?: string;
        securityAnswer?: string;
      };
      const result = tenantStore.verifySuperAdminRecoveryQuestion(
        loginId || '',
        securityAnswer || ''
      );
      res.status(200).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/auth/super-admin/recovery/reset', (req: Request, res: Response) => {
    if (rejectHotelOwnerOnAdminPortal(req, res)) return;
    if (!requireSuperAdminRecoveryPortalHeader(req, res)) return;

    const ip = getClientIp(req);
    if (!checkRateLimit(`sa-recovery-reset:${ip}`, 10, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many password reset requests. Please wait 15 minutes before retrying.',
      });
      return;
    }

    try {
      const { recoveryToken, newPassword, confirmPassword } = req.body as {
        recoveryToken?: string;
        newPassword?: string;
        confirmPassword?: string;
      };
      const result = tenantStore.resetSuperAdminPasswordWithRecoveryToken(
        recoveryToken || '',
        newPassword || '',
        confirmPassword || ''
      );
      res.status(200).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // PUBLIC HOTEL REGISTRATION REQUESTS & SECURE STATUS / PAYMENT PROOF SUBMISSION
  // Never auto-activates hotels or auto-approves payments; routes strictly to Super Admin.
  // ---------------------------------------------------------------------------
  app.post('/api/public/registrations', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`reg-submit:${ip}`, 15, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many registration requests from this network. Please wait a few minutes.',
      });
      return;
    }

    try {
      const input = req.body as PublicSubmitRegistrationInput;
      if (!input.foodType || !normalizeRestaurantFoodType(String(input.foodType))) {
        res.status(400).json({
          error: 'Restaurant Food Type is required. Please choose Pure Veg, Non-Veg, or Both Veg & Non-Veg.',
        });
        return;
      }
      const result = tenantStore.submitHotelRegistrationRequest(input);
      void dispatchOptionalAdminEmail(
        `[DineOS] New Hotel Registration: ${result.request.hotelName} (${result.request.requestId})`,
        `A new hotel registration request has arrived on DineOS.\n\nRequest ID: ${result.request.requestId}\nHotel: ${result.request.hotelName} (${result.request.city})\nFood Type: ${result.request.foodType}\nOwner: ${result.request.ownerName}\nPlan: ${result.request.planName}\nStatus: ${result.request.approvalStatus}\n\nReview and approve in the DineOS Super Admin Dashboard.`
      );
      res.status(201).json({
        request: result.request,
        verificationCode: result.verificationCode,
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/public/registrations/status', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`reg-status:${ip}`, 30, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many status lookup attempts. Please wait a few minutes.',
      });
      return;
    }

    try {
      const { requestId, email, verificationCode } = req.body as {
        requestId?: string;
        email?: string;
        verificationCode?: string;
      };
      const statusView = tenantStore.lookupHotelRegistrationStatus(
        requestId || '',
        email || '',
        verificationCode || ''
      );
      res.status(200).json({ request: statusView });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/public/registrations/payment-proof', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`reg-payment:${ip}`, 15, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many payment submissions. Please wait a few minutes.',
      });
      return;
    }

    try {
      const {
        requestId,
        email,
        verificationCode,
        upiTransactionId,
        screenshotDataUrl,
        screenshotFileName,
      } = req.body as {
        requestId?: string;
        email?: string;
        verificationCode?: string;
        upiTransactionId?: string;
        screenshotDataUrl?: string;
        screenshotFileName?: string;
      };
      const updated = tenantStore.submitRegistrationPaymentProof({
        requestId: requestId || '',
        email: email || '',
        verificationCode: verificationCode || '',
        upiTransactionId: upiTransactionId || '',
        screenshotDataUrl: screenshotDataUrl || '',
        screenshotFileName,
      });
      void dispatchOptionalAdminEmail(
        `[DineOS] Payment Proof Submitted: ${updated.hotelName} (${updated.requestId})`,
        `Hotel ${updated.hotelName} (${updated.requestId}) submitted UPI Transaction ID ${upiTransactionId || ''} for ${updated.planName} (₹${updated.amountInr}).\n\nVerify and approve in DineOS Super Admin Dashboard.`
      );
      res.status(200).json({ request: updated });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // SUPER ADMIN: REGISTRATION REQUESTS, NOTIFICATIONS & PLATFORM PAYMENT QR SETTINGS
  // Strictly gated by requireSuperAdminAuth (never accessible to Hotel Owners or public)
  // ---------------------------------------------------------------------------
  app.get('/api/admin/registrations', requireSuperAdminAuth, (_req: AuthenticatedRequest, res: Response) => {
    try {
      res.status(200).json(tenantStore.listRegistrationRequestsForAdmin());
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post(
    '/api/admin/notifications/read',
    requireSuperAdminAuth,
    (_req: AuthenticatedRequest, res: Response) => {
      try {
        res.status(200).json(tenantStore.markAdminNotificationsRead());
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/registrations/:requestId/accept',
    requireSuperAdminAuth,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const { adminRemarks } = (req.body || {}) as { adminRemarks?: string };
        const result = tenantStore.acceptRegistrationRequestByAdmin(
          req.params.requestId,
          { uid: req.user!.uid, email: req.user!.email || SUPER_ADMIN_EMAIL },
          adminRemarks
        );
        res.status(200).json(result);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/registrations/:requestId/send-qr',
    requireSuperAdminAuth,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const { adminRemarks } = (req.body || {}) as { adminRemarks?: string };
        const request = tenantStore.sendPaymentQrToRequestByAdmin(
          req.params.requestId,
          { uid: req.user!.uid, email: req.user!.email || SUPER_ADMIN_EMAIL },
          adminRemarks
        );
        res.status(200).json({ request });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/registrations/:requestId/decline',
    requireSuperAdminAuth,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const { reason } = (req.body || {}) as { reason?: string };
        const request = tenantStore.declineRegistrationRequestByAdmin(
          req.params.requestId,
          reason || '',
          { uid: req.user!.uid, email: req.user!.email || SUPER_ADMIN_EMAIL }
        );
        res.status(200).json({ request });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/registrations/:requestId/approve-payment',
    requireSuperAdminAuth,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const { adminRemarks } = (req.body || {}) as { adminRemarks?: string };
        const result = tenantStore.approveRegistrationPaymentByAdmin(
          req.params.requestId,
          { uid: req.user!.uid, email: req.user!.email || SUPER_ADMIN_EMAIL },
          adminRemarks
        );
        res.status(200).json(result);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/registrations/:requestId/reject-payment',
    requireSuperAdminAuth,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const { reason } = (req.body || {}) as { reason?: string };
        const request = tenantStore.rejectRegistrationPaymentByAdmin(
          req.params.requestId,
          reason || '',
          { uid: req.user!.uid, email: req.user!.email || SUPER_ADMIN_EMAIL }
        );
        res.status(200).json({ request });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.get(
    '/api/admin/payment-settings',
    requireSuperAdminAuth,
    (_req: AuthenticatedRequest, res: Response) => {
      try {
        res.status(200).json({ paymentSettings: tenantStore.getPlatformPaymentSettings() });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.put(
    '/api/admin/payment-settings',
    requireSuperAdminAuth,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const { payeeName, upiId, qrImageDataUrl, paymentInstructions } = (req.body || {}) as {
          payeeName?: string;
          upiId?: string;
          qrImageDataUrl?: string;
          paymentInstructions?: string;
        };
        const paymentSettings = tenantStore.updatePlatformPaymentSettings(
          { payeeName, upiId, qrImageDataUrl, paymentInstructions },
          { uid: req.user!.uid, email: req.user!.email || SUPER_ADMIN_EMAIL }
        );
        res.status(200).json({ paymentSettings });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  // Public / hotel-owner readable platform subscription payment QR details (non-sensitive payee info)
  app.get('/api/public/platform-payment-qr', (_req: Request, res: Response) => {
    try {
      res.status(200).json({ paymentSettings: tenantStore.getPublicPlatformPaymentSettings() });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Super Admin subscription renewal & payment verification endpoints
  app.get(
    '/api/admin/subscription-payments',
    requireSuperAdminAuth,
    (_req: AuthenticatedRequest, res: Response) => {
      try {
        res.status(200).json({ payments: tenantStore.listAllSubscriptionPaymentsForAdmin() });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/subscription-payments/:paymentId/approve',
    requireSuperAdminAuth,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = tenantStore.approveSubscriptionPaymentByAdmin(req.params.paymentId, {
          uid: req.user!.uid,
          email: req.user!.email || SUPER_ADMIN_EMAIL,
        });
        res.status(200).json(result);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/subscription-payments/:paymentId/reject',
    requireSuperAdminAuth,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = (req.body || {}) as { reason?: string; rejectionReason?: string };
        const cleanReason =
          (typeof body.reason === 'string' && body.reason.trim()) ||
          (typeof body.rejectionReason === 'string' && body.rejectionReason.trim()) ||
          '';
        const payment = tenantStore.rejectSubscriptionPaymentByAdmin(
          req.params.paymentId,
          cleanReason,
          { uid: req.user!.uid, email: req.user!.email || SUPER_ADMIN_EMAIL }
        );
        res.status(200).json({ payment });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // SUPER ADMIN: HOTEL MANAGEMENT & PLATFORM ANALYTICS
  // ---------------------------------------------------------------------------
  app.get('/api/admin/overview', requireSuperAdminAuth, (_req: AuthenticatedRequest, res: Response) => {
    try {
      res.status(200).json(tenantStore.getPlatformOverviewForAdmin());
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/admin/hotels', requireSuperAdminAuth, (_req: AuthenticatedRequest, res: Response) => {
    try {
      res.status(200).json({ hotels: tenantStore.listHotelsForAdmin() });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/admin/hotels', requireSuperAdminAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const input = req.body as AdminCreateHotelInput;
      const result = tenantStore.createHotelByAdmin(input, {
        uid: req.user!.uid,
        email: req.user!.email || SUPER_ADMIN_EMAIL,
      });
      res.status(201).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.patch('/api/admin/hotels/:tenantId', requireSuperAdminAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const tenantId = req.params.tenantId;
      const patch = req.body as AdminUpdateHotelInput;
      const result = tenantStore.updateHotelByAdmin(tenantId, patch, {
        uid: req.user!.uid,
        email: req.user!.email || SUPER_ADMIN_EMAIL,
      });
      res.status(200).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/admin/hotels/:tenantId/reset-password', requireSuperAdminAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const tenantId = req.params.tenantId;
      const { newTempPassword } = req.body as { newTempPassword?: string };
      const result = tenantStore.resetHotelPasswordByAdmin(tenantId, newTempPassword || '', {
        uid: req.user!.uid,
        email: req.user!.email || SUPER_ADMIN_EMAIL,
      });
      res.status(200).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/admin/hotels/:tenantId/assign-login', requireSuperAdminAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const tenantId = req.params.tenantId;
      const body = req.body as {
        name: string;
        slug: string;
        ownerName?: string;
        phone?: string;
        email?: string;
        address?: string;
        city?: string;
        businessType?: AdminCreateHotelInput['businessType'];
        planId?: AdminCreateHotelInput['planId'];
        status?: AdminCreateHotelInput['status'];
        tempPassword: string;
        customLoginId?: string;
      };
      const result = tenantStore.assignLoginToExistingHotel(
        { ...body, tenantId },
        { uid: req.user!.uid, email: req.user!.email || SUPER_ADMIN_EMAIL }
      );
      res.status(200).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.delete('/api/admin/hotels/:tenantId', requireSuperAdminAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const tenantId = req.params.tenantId;
      const { confirmHotelName } = req.body as { confirmHotelName?: string };
      const result = tenantStore.deleteHotelByAdmin(tenantId, confirmHotelName || '', {
        uid: req.user!.uid,
        email: req.user!.email || SUPER_ADMIN_EMAIL,
      });
      res.status(200).json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/admin/hotels/:tenantId/report', requireSuperAdminAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const report = tenantStore.getIsolatedHotelReportForAdmin(req.params.tenantId);
      res.status(200).json(report);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // STRICTLY ISOLATED HOTEL OWNER WORKSPACE API
  // tenantId is ALWAYS derived from verified server-side session (req.hotelSession.tenantId).
  // ---------------------------------------------------------------------------
  app.get('/api/tenant/workspace', requireHotelOwnerSession, (req: AuthenticatedRequest, res: Response) => {
    try {
      const snapshot = tenantStore.getTenantWorkspace(req.hotelSession!.tenantId);
      res.status(200).json(snapshot);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Explicit cross-tenant probe route: if a hotel tries to address another tenantId by URL, block with 403
  app.get('/api/tenant/hotels/:tenantId', requireHotelOwnerSession, (req: AuthenticatedRequest, res: Response) => {
    try {
      tenantStore.assertTenantBoundary(req.hotelSession!.tenantId, req.params.tenantId);
      const snapshot = tenantStore.getTenantWorkspace(req.hotelSession!.tenantId);
      res.status(200).json(snapshot);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Subscription Renewal endpoint: intentionally allowed even when subscription is expired
  app.post(
    '/api/tenant/subscription/renew',
    requireHotelOwnerSession,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = (req.body || {}) as {
          hotelId?: string;
          planId?: string;
          upiTransactionId?: string;
          transactionReference?: string;
          transactionId?: string;
          utr?: string;
          screenshotDataUrl?: string;
          paymentScreenshotUrl?: string;
          notes?: string;
        };
        if (typeof body.hotelId === 'string' && body.hotelId.trim()) {
          tenantStore.assertTenantBoundary(req.hotelSession!.tenantId, body.hotelId.trim());
        }
        const resolvedUtr =
          (typeof body.upiTransactionId === 'string' && body.upiTransactionId) ||
          (typeof body.transactionReference === 'string' && body.transactionReference) ||
          (typeof body.transactionId === 'string' && body.transactionId) ||
          (typeof body.utr === 'string' && body.utr) ||
          '';
        const resolvedScreenshot =
          (typeof body.screenshotDataUrl === 'string' && body.screenshotDataUrl) ||
          (typeof body.paymentScreenshotUrl === 'string' && body.paymentScreenshotUrl) ||
          undefined;
        const result = tenantStore.submitTenantSubscriptionRenewal(req.hotelSession!.tenantId, {
          planId: body.planId || 'professional',
          upiTransactionId: resolvedUtr,
          screenshotDataUrl: resolvedScreenshot,
          notes: body.notes,
        });
        void dispatchOptionalAdminEmail(
          `[DineOS] Subscription Renewal Submitted: ${result.payment.hotelName} (${result.payment.referenceId})`,
          `Hotel ${result.payment.hotelName} submitted ₹${result.payment.amountInr} for ${result.payment.planName} renewal (UTR: ${result.payment.gatewayReference}).\n\nVerify and approve in DineOS Super Admin Dashboard.`
        );
        res.status(201).json(result);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  // Operational hotel endpoints below strictly enforce active/trial subscription status
  app.post(
    '/api/tenant/categories',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const cat = tenantStore.createCategory(req.hotelSession!.tenantId, req.body);
        res.status(201).json(cat);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.delete(
    '/api/tenant/categories/:categoryId',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        tenantStore.deleteCategory(req.hotelSession!.tenantId, req.params.categoryId);
        res.status(200).json({ deleted: true });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  // Shared read-only Ready-Made Indian Restaurant Menu Library (8 categories, 87 dishes, zero default prices)
  app.get('/api/menu-library', (_req: Request, res: Response) => {
    res.status(200).json({
      categories: MASTER_MENU_CATEGORIES,
      dishes: MASTER_MENU_DISHES,
      foodTypes: FOOD_TYPE_OPTIONS,
    });
  });

  app.post(
    '/api/tenant/menu-items/import-library',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = tenantStore.importLibraryDishes(req.hotelSession!.tenantId, req.body || {});
        res.status(201).json(result);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/tenant/menu-items',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const item = tenantStore.createMenuItem(req.hotelSession!.tenantId, req.body);
        res.status(201).json(item);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.patch(
    '/api/tenant/menu-items/:itemId',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const item = tenantStore.updateMenuItem(req.hotelSession!.tenantId, req.params.itemId, req.body);
        res.status(200).json(item);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.delete(
    '/api/tenant/menu-items/:itemId',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        tenantStore.deleteMenuItem(req.hotelSession!.tenantId, req.params.itemId);
        res.status(200).json({ deleted: true });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/tenant/tables',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = tenantStore.createTable(req.hotelSession!.tenantId, req.body);
        res.status(201).json(result);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.patch(
    '/api/tenant/tables/:tableId',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const table = tenantStore.updateTable(req.hotelSession!.tenantId, req.params.tableId, req.body);
        res.status(200).json(table);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.delete(
    '/api/tenant/tables/:tableId',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        tenantStore.deleteTable(req.hotelSession!.tenantId, req.params.tableId);
        res.status(200).json({ deleted: true });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/tenant/orders',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const order = tenantStore.createStaffOrder(req.hotelSession!.tenantId, req.body);
        res.status(201).json(order);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.patch(
    '/api/tenant/orders/:orderId',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const order = tenantStore.updateOrder(req.hotelSession!.tenantId, req.params.orderId, req.body);
        res.status(200).json(order);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  // Dedicated Final Bill generation (idempotent per order) & Payment Verification Confirmation
  app.post(
    '/api/tenant/orders/:orderId/bill',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = tenantStore.generateFinalBill(
          req.hotelSession!.tenantId,
          req.params.orderId
        );
        res.status(result.alreadyGenerated ? 200 : 201).json(result);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/tenant/bills/:billId/confirm-payment',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = (req.body || {}) as {
          paymentMethod?: 'Cash' | 'UPI' | 'Card' | 'Online';
          paymentReference?: string;
          completeOrder?: boolean;
        };
        const result = tenantStore.confirmBillPayment(
          req.hotelSession!.tenantId,
          req.params.billId,
          {
            ...body,
            verifiedBy: req.hotelSession!.loginId,
          }
        );
        res.status(200).json(result);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.patch(
    '/api/tenant/waiter-calls/:callId',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const { status } = req.body as { status: 'Open' | 'Acknowledged' | 'Resolved' };
        const call = tenantStore.updateWaiterCall(req.hotelSession!.tenantId, req.params.callId, status);
        res.status(200).json(call);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.post(
    '/api/tenant/staff',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const staff = tenantStore.createStaffMember(req.hotelSession!.tenantId, req.body);
        res.status(201).json(staff);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.delete(
    '/api/tenant/staff/:staffId',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        tenantStore.deleteStaffMember(req.hotelSession!.tenantId, req.params.staffId);
        res.status(200).json({ deleted: true });
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  app.patch(
    '/api/tenant/settings',
    requireHotelOwnerSession,
    requireActiveHotelSubscription,
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = tenantStore.updateTenantSettings(req.hotelSession!.tenantId, req.body);
        res.status(200).json(result);
      } catch (err) {
        handleApiError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // PUBLIC QR DIGITAL MENU & CUSTOMER ONLINE ORDERING (TENANT DERIVED FROM TOKEN)
  // ---------------------------------------------------------------------------
  app.get('/api/public/menu/:restaurantSlug', (req: Request, res: Response) => {
    try {
      const data = tenantStore.getPublicMenu(req.params.restaurantSlug);
      if (!data) {
        res.status(404).json({ found: false, error: 'Restaurant not found in backend registry.' });
        return;
      }
      res.status(200).json({ found: true, ...data });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/public/menu/:restaurantSlug/:tableToken', (req: Request, res: Response) => {
    try {
      const data = tenantStore.getPublicMenu(req.params.restaurantSlug, req.params.tableToken);
      if (!data) {
        res.status(404).json({ found: false, error: 'Restaurant not found in backend registry.' });
        return;
      }
      res.status(200).json({ found: true, ...data });
    } catch (err) {
      if (err instanceof StoreValidationError) {
        res.status(err.statusCode).json({
          found: true,
          tokenInvalid: true,
          error: err.message,
        });
        return;
      }
      handleApiError(res, err);
    }
  });

  app.post('/api/public/orders', (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      // Explicitly pick only customer-safe fields; tenantId, tableId, and live prices are derived strictly on the server
      const rawTokenId =
        typeof body.tokenId === 'string' && body.tokenId.trim()
          ? body.tokenId
          : typeof body.tableToken === 'string'
          ? body.tableToken
          : '';
      const order = tenantStore.createPublicQrOrder({
        tokenId: rawTokenId,
        restaurantSlug: typeof body.restaurantSlug === 'string' ? body.restaurantSlug : undefined,
        customerName: typeof body.customerName === 'string' ? body.customerName : undefined,
        customerSessionId:
          typeof body.customerSessionId === 'string' ? body.customerSessionId : undefined,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
        idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
        requestedItems: Array.isArray(body.requestedItems)
          ? (body.requestedItems as RequestedOrderItemInput[])
          : [],
      });
      const { customerOrderRef, customerSessionId: _omitSess, ...publicOrder } = order;
      res.status(201).json({
        ok: true,
        order: publicOrder,
        orderReference: customerOrderRef,
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/public/orders/:orderId', (req: Request, res: Response) => {
    const tokenId =
      typeof req.query.token === 'string' && req.query.token.trim()
        ? req.query.token
        : typeof req.query.tableToken === 'string'
        ? req.query.tableToken
        : '';
    const orderRef =
      typeof req.headers['x-order-ref'] === 'string' && req.headers['x-order-ref'].trim()
        ? req.headers['x-order-ref']
        : typeof req.query.ref === 'string'
        ? req.query.ref
        : '';
    const result = tenantStore.getPublicOrderWithBill(req.params.orderId, tokenId, orderRef);
    if (!result) {
      res.status(404).json({ ok: false, error: 'Order not found for this customer session.' });
      return;
    }
    res.status(200).json({ ok: true, order: result.order, bill: result.bill });
  });

  app.post('/api/public/orders/:orderId/payment-proof', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`cust-pay-proof:${ip}`, 20, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many payment confirmation submissions. Please wait a moment.',
      });
      return;
    }
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const tokenId =
        typeof body.tokenId === 'string' && body.tokenId.trim()
          ? body.tokenId
          : typeof body.tableToken === 'string'
          ? body.tableToken
          : '';
      const orderRef =
        typeof req.headers['x-order-ref'] === 'string' && req.headers['x-order-ref'].trim()
          ? req.headers['x-order-ref']
          : typeof body.orderReference === 'string'
          ? body.orderReference
          : '';
      const resolvedUtr =
        (typeof body.upiTransactionId === 'string' && body.upiTransactionId) ||
        (typeof body.utrReference === 'string' && body.utrReference) ||
        (typeof body.transactionReference === 'string' && body.transactionReference) ||
        '';
      const result = tenantStore.submitCustomerBillPaymentProof({
        orderId: req.params.orderId,
        tokenId,
        orderReference: orderRef,
        upiTransactionId: resolvedUtr,
        note: typeof body.note === 'string' ? body.note : undefined,
      });
      res.status(200).json({ ok: true, order: result.order, bill: result.bill });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/public/waiter-calls', (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const rawTokenId =
        typeof body.tokenId === 'string' && body.tokenId.trim()
          ? body.tokenId
          : typeof body.tableToken === 'string'
          ? body.tableToken
          : '';
      const allowedReasons: WaiterCallReason[] = [
        'Call Waiter',
        'Water Refill',
        'Request Bill',
        'Cutlery / Napkins',
        'Order Help',
      ];
      const safeReason: WaiterCallReason = allowedReasons.includes(body.reason as WaiterCallReason)
        ? (body.reason as WaiterCallReason)
        : 'Call Waiter';
      const call = tenantStore.createPublicWaiterCall({
        tokenId: rawTokenId,
        restaurantSlug: typeof body.restaurantSlug === 'string' ? body.restaurantSlug : undefined,
        reason: safeReason,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
      });
      res.status(201).json({ ok: true, waiterCall: call });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // QR SIGNING, SERVER ORDER VALIDATION, PAYMENTS & CSV EXPORT
  // ---------------------------------------------------------------------------
  app.get('/api/payments/status', (_req, res) => {
    res.json({
      provider: paymentProvider.providerName,
      configured: paymentProvider.isConfigured(),
      environment: process.env.CASHFREE_ENV === 'production' ? 'production' : 'sandbox',
      supportsRecurringWebhooks: true,
    });
  });

  app.post('/api/qr/sign', requireAnyStaffAuth, (req: AuthenticatedRequest, res: Response) => {
    const { tenantId, tableId, tokenId } = req.body as {
      tenantId?: string;
      tableId?: string;
      tokenId?: string;
    };
    const effectiveTenantId = req.hotelSession ? req.hotelSession.tenantId : tenantId;
    if (req.hotelSession) {
      if (tenantId && tenantId !== req.hotelSession.tenantId) {
        res.status(403).json({ error: 'Cross-tenant QR signing denied.' });
        return;
      }
      try {
        tenantStore.assertOperationalSubscription(req.hotelSession.tenantId);
      } catch (err) {
        handleApiError(res, err);
        return;
      }
    }
    const idRegex = /^[a-zA-Z0-9_-]{2,128}$/;
    if (
      !effectiveTenantId ||
      !tableId ||
      !tokenId ||
      !idRegex.test(effectiveTenantId) ||
      !idRegex.test(tableId) ||
      !idRegex.test(tokenId)
    ) {
      res.status(400).json({ error: 'Invalid tenantId, tableId, or tokenId format.' });
      return;
    }
    const signature = tenantStore.signQrToken(effectiveTenantId, tableId, tokenId);
    res.json({
      tokenId,
      signature,
      verifiedBy: req.hotelSession?.loginId || req.user?.uid,
    });
  });

  app.post('/api/qr/verify', (req: Request, res: Response) => {
    const { tenantId, tableId, tokenId, signature } = req.body as {
      tenantId?: string;
      tableId?: string;
      tokenId?: string;
      signature?: string;
    };
    if (!tenantId || !tableId || !tokenId || !signature) {
      res.status(400).json({ valid: false, error: 'Missing token verification parameters.' });
      return;
    }
    const expected = tenantStore.signQrToken(tenantId, tableId, tokenId);
    const valid =
      expected.length === signature.length &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
    res.json({ valid });
  });

  app.post('/api/orders/validate', (req: Request, res: Response) => {
    pruneIdempotencyCache();
    const {
      tenantId,
      tableId,
      idempotencyKey,
      requestedItems,
      catalogItems,
      taxConfig,
    } = req.body as {
      tenantId?: string;
      tableId?: string;
      idempotencyKey?: string;
      requestedItems?: RequestedOrderItemInput[];
      catalogItems?: MenuItem[];
      taxConfig?: { cgstPct: number; sgstPct: number; serviceChargePct: number; discountInr?: number };
    };

    if (!tenantId || !tableId || !idempotencyKey) {
      res.status(400).json({ valid: false, error: 'Missing tenantId, tableId, or idempotencyKey.' });
      return;
    }

    const dedupeKey = `${tenantId}:${idempotencyKey}`;
    if (recentIdempotencyKeys.has(dedupeKey)) {
      res.status(409).json({
        valid: false,
        duplicate: true,
        error: 'Duplicate order submission detected. Please check your active order.',
      });
      return;
    }

    if (!Array.isArray(catalogItems)) {
      res.status(400).json({ valid: false, error: 'Catalog snapshot required for server calculation.' });
      return;
    }

    const scopedCatalog = catalogItems.filter((item) => item.tenantId === tenantId);
    const result = calculateValidatedOrderTotals(requestedItems || [], scopedCatalog, {
      cgstPct: Number(taxConfig?.cgstPct ?? 2.5),
      sgstPct: Number(taxConfig?.sgstPct ?? 2.5),
      serviceChargePct: Number(taxConfig?.serviceChargePct ?? 0),
      discountInr: Number(taxConfig?.discountInr ?? 0),
    });

    if (!result.valid) {
      res.status(422).json(result);
      return;
    }

    const orderHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({ tenantId, tableId, items: result.itemsSummary, total: result.totalInr }))
      .digest('hex')
      .slice(0, 16);

    recentIdempotencyKeys.set(dedupeKey, { createdAt: Date.now(), orderHash });

    res.json({
      ...result,
      serverValidated: true,
      validatedAtIso: new Date().toISOString(),
      orderHash,
    });
  });

  app.post('/api/payments/create-intent', requireAnyStaffAuth, async (req: AuthenticatedRequest, res: Response) => {
    const { orderId, tenantId, amountInr, customerName, customerEmail, customerPhone, purpose, planId } =
      req.body as {
        orderId?: string;
        tenantId?: string;
        amountInr?: number;
        customerName?: string;
        customerEmail?: string;
        customerPhone?: string;
        purpose?: 'order_bill' | 'saas_subscription';
        planId?: string;
      };

    const effectiveTenantId = req.hotelSession ? req.hotelSession.tenantId : tenantId;
    if (req.hotelSession && tenantId && tenantId !== req.hotelSession.tenantId) {
      res.status(403).json({ error: 'Cross-tenant payment intent denied.' });
      return;
    }

    if (!orderId || !effectiveTenantId || !Number.isFinite(Number(amountInr)) || Number(amountInr) <= 0) {
      res.status(400).json({ error: 'Valid orderId, tenantId, and positive amountInr are required.' });
      return;
    }

    const appUrl = resolveServerPublicUrl(req);
    const result = await paymentProvider.createPaymentIntent({
      orderId,
      tenantId: effectiveTenantId,
      amountInr: Number(amountInr),
      customerName: customerName || req.hotelSession?.ownerName || req.user?.name || 'DineOS Customer',
      customerEmail: customerEmail || req.hotelSession?.email || req.user?.email,
      customerPhone,
      purpose: purpose === 'saas_subscription' ? 'saas_subscription' : 'order_bill',
      planId,
      returnUrl: `${appUrl}/?payment_return=${encodeURIComponent(orderId)}`,
    });

    if (!result.configured) {
      res.status(503).json(result);
      return;
    }

    res.status(result.status === 'created' ? 200 : 502).json(result);
  });

  app.post('/api/payments/cashfree/webhook', (req: Request, res: Response) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf-8') : JSON.stringify(req.body || {});
    const signatureHeader = req.header('x-webhook-signature');
    const timestampHeader = req.header('x-webhook-timestamp');

    const verification = paymentProvider.verifyWebhookSignature(rawBody, signatureHeader, timestampHeader);
    if (!verification.valid) {
      res.status(401).json({ received: false, error: verification.reason });
      return;
    }

    res.status(200).json({
      received: true,
      verified: true,
      eventType: verification.eventType,
      gatewayOrderId: verification.gatewayOrderId,
      paymentStatus: verification.paymentStatus,
    });
  });

  app.post('/api/reports/export-csv', requireAnyStaffAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.hotelSession) {
      try {
        tenantStore.assertOperationalSubscription(req.hotelSession.tenantId);
      } catch (err) {
        handleApiError(res, err);
        return;
      }
    }
    const { tenantSlug, orders } = req.body as { tenantSlug?: string; orders?: OrderRecord[] };
    const safeOrders = req.hotelSession
      ? tenantStore.getTenantWorkspace(req.hotelSession.tenantId).orders
      : Array.isArray(orders)
      ? orders
      : null;

    if (!safeOrders) {
      res.status(400).json({ error: 'Orders array is required.' });
      return;
    }
    const safeSlug = (tenantSlug || req.hotelSession?.loginId || 'dineos')
      .replace(/[^a-z0-9-]/gi, '-')
      .slice(0, 48);
    const csv = buildOrdersCsv(safeOrders);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}-orders-report.csv"`);
    res.status(200).send(csv);
  });

  // Return structured JSON 404 for unknown API routes (never fall through to SPA HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // ---------------------------------------------------------------------------
  // VITE / PRODUCTION STATIC SPA SERVING
  // ---------------------------------------------------------------------------
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(distDir, {
        index: false,
      })
    );

    const sendSpaIndex = (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.status(200).sendFile(distIndexHtml);
    };

    // Public digital QR menu & portal login routes (public registration intentionally removed)
    app.get('/menu', sendSpaIndex);
    app.get('/menu/:restaurantSlug', sendSpaIndex);
    app.get('/menu/:restaurantSlug/:tableToken', sendSpaIndex);
    app.get('/super-admin-login', sendSpaIndex);
    app.get('/super-admin', sendSpaIndex);
    app.get('/owner-login', sendSpaIndex);
    app.get('/owner-dashboard', sendSpaIndex);
    app.get('/dashboard', sendSpaIndex);

    app.get('*', (req, res) => {
      if (path.extname(req.path)) {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
      sendSpaIndex(req, res);
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(
      `DineOS server (${isProd ? 'production' : 'development'}) listening on http://0.0.0.0:${port}`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start DineOS server:', err);
  process.exit(1);
});
