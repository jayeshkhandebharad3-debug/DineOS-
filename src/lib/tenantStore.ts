import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculatePlanExpiryIso,
  calculateRemainingDays,
  calculateValidatedOrderTotals,
  canTransitionOrderStatus,
  DEFAULT_FREE_TRIAL_DAYS,
  generateHotelLoginId,
  getPlanDefinition,
  hasPlanFeature,
  normalizePlanId,
  parseSubscriptionExpiryMs,
  slugifyRestaurantName,
  SUPER_ADMIN_EMAIL,
  validateExternalHttpUrl,
  validateSafeImageDataUrl,
  validateUpiId,
  validateUpiTransactionId,
  type RequestedOrderItemInput,
} from './domainLogic.ts';
import {
  buildDraftMenuTemplateForFoodType,
  formatRestaurantFoodTypeLabel,
  getMasterDishById,
  MASTER_MENU_CATEGORIES,
  normalizeRestaurantFoodType,
} from './indianMenuLibrary.ts';
import type {
  AuditLogRecord,
  BillRecord,
  BusinessType,
  DiningTable,
  MenuCategory,
  MenuItem,
  OrderPaymentMethod,
  OrderPaymentStatus,
  OrderRecord,
  OrderStatus,
  PaymentRecord,
  PlanId,
  QrToken,
  Restaurant,
  RestaurantFoodType,
  RestaurantSettings,
  RestaurantStatus,
  ReviewRecord,
  StaffMember,
  SubscriptionRecord,
  SubscriptionStatus,
  TableStatus,
  WaiterCall,
  WaiterCallReason,
  WaiterCallStatus,
} from '../types/domain.ts';

export class CrossTenantAccessError extends Error {
  public readonly statusCode = 403;
  constructor(message = 'Cross-tenant access denied. You can only access your authenticated hotel workspace.') {
    super(message);
    this.name = 'CrossTenantAccessError';
  }
}

export class StoreValidationError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'StoreValidationError';
    this.statusCode = statusCode;
  }
}

export interface HotelCredentialRecord {
  loginId: string;
  tenantId: string;
  ownerName: string;
  email: string;
  phone: string;
  passwordSalt: string;
  passwordHash: string;
  mustChangePassword: boolean;
  createdAtIso: string;
  updatedAtIso: string;
  lastLoginAtIso?: string;
}

export interface PasswordResetRequestRecord {
  id: string;
  loginId: string;
  tenantId?: string;
  hotelName?: string;
  contactNote?: string;
  status: 'pending' | 'resolved';
  requestedAtIso: string;
  resolvedAtIso?: string;
  resolvedByEmail?: string;
}

export interface HotelSessionPayload {
  sub: string;
  loginId: string;
  tenantId: string;
  role: 'hotel_owner';
  hotelName: string;
  ownerName: string;
  email: string;
  mustChangePassword: boolean;
  iat: number;
  exp: number;
}

export interface SuperAdminAccountRecord {
  uid: string;
  email: string;
  role: 'super_admin';
  canonicalRole: 'SUPER_ADMIN';
  passwordSalt?: string;
  passwordHash?: string;
  passwordResetOverride?: boolean;
  passwordUpdatedAtIso?: string;
  sessionVersion: number;
  failedLoginAttempts: number;
  loginLockedUntilMs?: number;
  failedRecoveryAttempts: number;
  recoveryLockedUntilMs?: number;
  activeRecoveryNonce?: string;
  activeRecoveryNonceExpiresAtMs?: number;
  createdAtIso: string;
  updatedAtIso: string;
  lastLoginAtIso?: string;
}

export interface SuperAdminSessionPayload {
  sub: string;
  uid: string;
  email: string;
  role: 'super_admin';
  canonicalRole: 'SUPER_ADMIN';
  sessionVersion: number;
  iat: number;
  exp: number;
}

interface SuperAdminRecoveryTokenPayload {
  purpose: 'super_admin_recovery';
  email: string;
  nonce: string;
  iat: number;
  exp: number;
}

export interface TenantWorkspaceSnapshot {
  restaurant: Restaurant;
  subscription: SubscriptionRecord | null;
  settings: RestaurantSettings | null;
  categories: MenuCategory[];
  menuItems: MenuItem[];
  tables: DiningTable[];
  qrTokens: QrToken[];
  orders: OrderRecord[];
  bills: BillRecord[];
  waiterCalls: WaiterCall[];
  staff: StaffMember[];
  reviews: ReviewRecord[];
  payments: PaymentRecord[];
  mustChangePassword: boolean;
}

export interface AdminCreateHotelInput {
  name: string;
  ownerName: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  businessType?: BusinessType;
  foodType?: RestaurantFoodType;
  openingHours?: string;
  gstin?: string;
  planId: PlanId;
  subscriptionStartDate: string;
  subscriptionExpiryDate: string;
  status: RestaurantStatus;
  tempPassword: string;
  customLoginId?: string;
  initialTablesCount?: number;
}

export interface AdminUpdateHotelInput {
  name?: string;
  ownerName?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  businessType?: BusinessType;
  foodType?: RestaurantFoodType;
  openingHours?: string;
  gstin?: string;
  planId?: PlanId;
  subscriptionStartDate?: string;
  subscriptionExpiryDate?: string;
  status?: RestaurantStatus;
}

export interface PlatformPaymentQrConfig {
  payeeName: string;
  upiId: string;
  qrImageDataUrl: string;
  paymentInstructions: string;
  updatedAtIso: string;
  updatedByEmail?: string;
}

export type RegistrationApprovalStatus =
  | 'Pending Approval'
  | 'Approved – Awaiting Payment'
  | 'Payment Submitted'
  | 'Payment Verification Pending'
  | 'Active'
  | 'Declined';

export type RegistrationPaymentStatus =
  | 'Not Required (5-Day Free Demo)'
  | 'Awaiting Admin Approval'
  | 'Payment QR Sent'
  | 'Submitted – Pending Verification'
  | 'Approved'
  | 'Rejected';

export interface HotelRegistrationRequestRecord {
  requestId: string;
  statusAccessCodeSalt: string;
  statusAccessCodeHash: string;
  hotelName: string;
  ownerName: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  businessType: BusinessType;
  foodType: RestaurantFoodType;
  registrationType: 'free_demo' | 'paid_subscription';
  planId: PlanId;
  planName: string;
  amountInr: number;
  durationDays: number;
  approvalStatus: RegistrationApprovalStatus;
  paymentStatus: RegistrationPaymentStatus;
  adminRemarks?: string;
  declineReason?: string;
  paymentQrSentAtIso?: string;
  paymentQrSnapshot?: {
    payeeName: string;
    upiId: string;
    qrImageDataUrl: string;
    paymentInstructions: string;
    amountInr: number;
  };
  paymentSubmission?: {
    upiTransactionId: string;
    screenshotDataUrl: string;
    screenshotFileName: string;
    submittedAtIso: string;
    rejectionReason?: string;
  };
  activatedTenantId?: string;
  activatedLoginId?: string;
  trialStartDateIso?: string;
  trialExpiryDateIso?: string;
  createdAtIso: string;
  updatedAtIso: string;
  reviewedAtIso?: string;
  reviewedByEmail?: string;
}

export interface PublicRegistrationStatusView {
  requestId: string;
  hotelName: string;
  ownerName: string;
  city: string;
  businessType: BusinessType;
  foodType: RestaurantFoodType;
  registrationType: 'free_demo' | 'paid_subscription';
  planId: PlanId;
  planName: string;
  amountInr: number;
  durationDays: number;
  approvalStatus: RegistrationApprovalStatus;
  paymentStatus: RegistrationPaymentStatus;
  adminRemarks?: string;
  declineReason?: string;
  paymentQrSentAtIso?: string;
  paymentQr?: {
    payeeName: string;
    upiId: string;
    qrImageDataUrl: string;
    paymentInstructions: string;
    amountInr: number;
  } | null;
  paymentSubmission?: {
    upiTransactionId: string;
    screenshotFileName: string;
    submittedAtIso: string;
    rejectionReason?: string;
  } | null;
  activatedLoginId?: string;
  trialStartDateIso?: string;
  trialExpiryDateIso?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface AdminNotificationRecord {
  id: string;
  type: 'new_registration' | 'payment_submitted';
  requestId: string;
  hotelName: string;
  title: string;
  message: string;
  read: boolean;
  createdAtIso: string;
}

export interface PublicSubmitRegistrationInput {
  hotelName: string;
  ownerName: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  businessType: BusinessType;
  foodType?: RestaurantFoodType;
  registrationType: 'free_demo' | 'paid_subscription';
  planId?: PlanId;
}

interface PersistedDineOsData {
  version: number;
  superAdmin?: SuperAdminAccountRecord;
  platformPaymentSettings?: PlatformPaymentQrConfig;
  registrationRequests: HotelRegistrationRequestRecord[];
  adminNotifications: AdminNotificationRecord[];
  credentials: Record<string, HotelCredentialRecord>; // keyed by tenantId
  restaurants: Record<string, Restaurant>; // keyed by tenantId
  subscriptions: Record<string, SubscriptionRecord>; // keyed by tenantId
  settings: Record<string, RestaurantSettings>; // keyed by tenantId
  categories: MenuCategory[];
  menuItems: MenuItem[];
  tables: DiningTable[];
  qrTokens: QrToken[];
  orders: OrderRecord[];
  bills: BillRecord[];
  waiterCalls: WaiterCall[];
  staff: StaffMember[];
  reviews: ReviewRecord[];
  payments: PaymentRecord[];
  passwordResetRequests: PasswordResetRequestRecord[];
  auditLogs: AuditLogRecord[];
}

export const SUPER_ADMIN_SECURITY_QUESTION = "What's your DOB?";
const SUPER_ADMIN_TOKEN_PREFIX = 'sa_v1.';
const SUPER_ADMIN_RECOVERY_PREFIX = 'sar_v1.';
const SUPER_ADMIN_MAX_FAILED_ATTEMPTS = 5;
const SUPER_ADMIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
const SUPER_ADMIN_RECOVERY_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const SCRYPT_KEYLEN = 64;

// Server-side salted scrypt digest of the canonicalized Super Admin DOB security answer (DD/MM/YYYY)
const DEFAULT_SUPER_ADMIN_DOB_SALT = 'dineos_sa_dob_v1_9f4b2c8e1a7d3056';
const DEFAULT_SUPER_ADMIN_DOB_HASH =
  'ac780b69c24ce9acb834a0002c953dce97f35b2bf27557b76cebd6a22261d8668f17031107436a4609e8a44b357cbf8759dd3b34d381efa4211f423d627cf36c';

function hashPasswordScrypt(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, SCRYPT_KEYLEN).toString('hex');
  return { salt: actualSalt, hash: derived };
}

function verifyPasswordScrypt(password: string, salt: string, expectedHash: string): boolean {
  if (!password || !salt || !expectedHash) return false;
  const candidate = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  if (candidate.length !== expectedHash.length) return false;
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(expectedHash, 'hex'));
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Normalizes DOB inputs so DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, and single-digit day/month
 * all resolve consistently to canonical "DD/MM/YYYY".
 */
export function normalizeDobInput(raw: string): string | null {
  const cleaned = (raw || '').trim();
  if (!cleaned) return null;
  const match = cleaned.match(/^(\d{1,2})\s*[/\-.\s]\s*(\d{1,2})\s*[/\-.\s]\s*(\d{4})$/);
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  // Validate real calendar date (e.g., reject 31/02/2003)
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }

  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  return `${dd}/${mm}/${year}`;
}

function verifySuperAdminDobAnswer(rawInput: string): boolean {
  const normalized = normalizeDobInput(rawInput);
  if (!normalized) return false;

  const envAnswer = (process.env.SUPER_ADMIN_SECURITY_ANSWER || '').trim();
  if (envAnswer) {
    const normalizedEnv = normalizeDobInput(envAnswer) || envAnswer;
    return timingSafeCompareStrings(normalized, normalizedEnv);
  }

  return verifyPasswordScrypt(normalized, DEFAULT_SUPER_ADMIN_DOB_SALT, DEFAULT_SUPER_ADMIN_DOB_HASH);
}

function createCanonicalSuperAdminRecord(): SuperAdminAccountRecord {
  const nowIso = new Date().toISOString();
  return {
    uid: 'super_admin_primary',
    email: SUPER_ADMIN_EMAIL.toLowerCase(),
    role: 'super_admin',
    canonicalRole: 'SUPER_ADMIN',
    sessionVersion: 1,
    failedLoginAttempts: 0,
    failedRecoveryAttempts: 0,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

function createDefaultPlatformPaymentSettings(): PlatformPaymentQrConfig {
  return {
    payeeName: (process.env.PLATFORM_PAYMENT_PAYEE_NAME || 'DineOS Smart Restaurant Management System').trim(),
    upiId: (process.env.PLATFORM_PAYMENT_UPI_ID || '').trim(),
    qrImageDataUrl: (process.env.PLATFORM_PAYMENT_QR_URL || '').trim(),
    paymentInstructions:
      'Scan this official DineOS platform subscription QR using any UPI app (Google Pay, PhonePe, Paytm, BHIM), pay the exact subscription plan amount, and upload your payment screenshot along with the UPI Transaction ID / UTR for Super Admin verification.',
    updatedAtIso: new Date().toISOString(),
  };
}

function validateSafeImageSource(raw: string, label: string, maxChars = 3_200_000): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.length > maxChars) {
    throw new StoreValidationError(`${label} image is too large. Please upload an image under 2 MB.`, 400);
  }
  const isSafeDataUrl = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed);
  if (isSafeDataUrl) return trimmed;
  if (/^https:\/\/[^\s"'<>]+$/i.test(trimmed)) return trimmed;
  if (
    !trimmed.includes('..') &&
    /^\/src\/assets\/images\/[a-zA-Z0-9/_-]+\.(jpg|jpeg|png|webp)$/i.test(trimmed)
  ) {
    return trimmed;
  }
  throw new StoreValidationError(
    `${label} must be a valid PNG, JPG, or WEBP image (or HTTPS image URL).`,
    400
  );
}

function generateSecureTempPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#';
  const bytes = crypto.randomBytes(8);
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `Dos#${suffix}`;
}

function generateRegistrationAccessCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += chars[bytes[i] % chars.length];
    if (i === 3) out += '-';
  }
  return out;
}

function createEmptyStore(): PersistedDineOsData {
  return {
    version: 4,
    superAdmin: createCanonicalSuperAdminRecord(),
    platformPaymentSettings: createDefaultPlatformPaymentSettings(),
    registrationRequests: [],
    adminNotifications: [],
    credentials: {},
    restaurants: {},
    subscriptions: {},
    settings: {},
    categories: [],
    menuItems: [],
    tables: [],
    qrTokens: [],
    orders: [],
    bills: [],
    waiterCalls: [],
    staff: [],
    reviews: [],
    payments: [],
    passwordResetRequests: [],
    auditLogs: [],
  };
}

function normalizeDateToIso(input: string, fallbackDaysOffset = 0, endOfDayIst = false): string {
  const trimmed = String(input || '').trim();
  if (endOfDayIst && /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const endOfDayMs = Date.parse(`${trimmed}T23:59:59.999+05:30`);
    if (!Number.isNaN(endOfDayMs)) {
      return new Date(endOfDayMs).toISOString();
    }
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString();
  }
  return new Date(Date.now() + fallbackDaysOffset * 86_400_000).toISOString();
}

function buildInvoicePrefix(name: string): string {
  const letters = name.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4);
  return letters || 'DINE';
}

function resolvePersistedRuntimeSecrets(
  dataFilePath: string | null,
  explicitSessionSecret: string,
  explicitQrSecret: string
): { sessionSecret: string; qrSecret: string } {
  if (explicitSessionSecret && explicitQrSecret) {
    return { sessionSecret: explicitSessionSecret, qrSecret: explicitQrSecret };
  }

  let persistedSessionSecret = '';
  let persistedQrSecret = '';
  const secretsPath = dataFilePath ? `${dataFilePath}.secrets.json` : null;

  if (secretsPath) {
    try {
      if (fs.existsSync(secretsPath)) {
        const raw = fs.readFileSync(secretsPath, 'utf-8');
        const parsed = JSON.parse(raw) as { sessionSecret?: unknown; qrSecret?: unknown };
        if (typeof parsed.sessionSecret === 'string' && parsed.sessionSecret.trim().length >= 32) {
          persistedSessionSecret = parsed.sessionSecret.trim();
        }
        if (typeof parsed.qrSecret === 'string' && parsed.qrSecret.trim().length >= 32) {
          persistedQrSecret = parsed.qrSecret.trim();
        }
      }
    } catch {
      // Ignore unreadable sidecar secrets file and regenerate cleanly below
    }
  }

  const finalSessionSecret =
    explicitSessionSecret || persistedSessionSecret || crypto.randomBytes(32).toString('hex');
  const finalQrSecret =
    explicitQrSecret || persistedQrSecret || crypto.randomBytes(32).toString('hex');

  if (
    secretsPath &&
    (finalSessionSecret !== persistedSessionSecret || finalQrSecret !== persistedQrSecret)
  ) {
    try {
      const dir = path.dirname(secretsPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${secretsPath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(
        tmpPath,
        JSON.stringify(
          {
            sessionSecret: finalSessionSecret,
            qrSecret: finalQrSecret,
            updatedAtIso: new Date().toISOString(),
          },
          null,
          2
        ),
        { encoding: 'utf-8', mode: 0o600 }
      );
      fs.renameSync(tmpPath, secretsPath);
    } catch {
      // Non-fatal on read-only filesystems; in-memory secrets still work for current process
    }
  }

  return { sessionSecret: finalSessionSecret, qrSecret: finalQrSecret };
}

export class DineOsTenantStore {
  private readonly filePath: string | null;
  private readonly sessionSecret: string;
  private readonly qrSecret: string;
  private data: PersistedDineOsData;

  constructor(options?: { filePath?: string | null; sessionSecret?: string; qrSecret?: string }) {
    const envDataFile = (process.env.DINEOS_DATA_FILE || '').trim();
    this.filePath =
      options?.filePath === null
        ? null
        : options?.filePath ||
          (envDataFile
            ? path.resolve(envDataFile)
            : path.resolve(process.cwd(), 'data', 'dineos-tenants.json'));
    const resolvedSecrets = resolvePersistedRuntimeSecrets(
      this.filePath,
      (options?.sessionSecret || process.env.DINEOS_SESSION_SECRET || '').trim(),
      (options?.qrSecret || process.env.QR_SIGNING_SECRET || '').trim()
    );
    this.sessionSecret = resolvedSecrets.sessionSecret;
    this.qrSecret = resolvedSecrets.qrSecret;
    this.data = this.loadFromDisk();
    this.ensureSuperAdminRecord();
  }

  private ensureSuperAdminRecord(): SuperAdminAccountRecord {
    const canonicalEmail = SUPER_ADMIN_EMAIL.toLowerCase();
    if (!this.data.superAdmin) {
      this.data.superAdmin = createCanonicalSuperAdminRecord();
    } else {
      // Guarantee single canonical Super Admin identity & role without creating duplicates
      this.data.superAdmin.uid = 'super_admin_primary';
      this.data.superAdmin.email = canonicalEmail;
      this.data.superAdmin.role = 'super_admin';
      this.data.superAdmin.canonicalRole = 'SUPER_ADMIN';
      if (typeof this.data.superAdmin.sessionVersion !== 'number' || this.data.superAdmin.sessionVersion < 1) {
        this.data.superAdmin.sessionVersion = 1;
      }
      if (typeof this.data.superAdmin.failedLoginAttempts !== 'number') {
        this.data.superAdmin.failedLoginAttempts = 0;
      }
      if (typeof this.data.superAdmin.failedRecoveryAttempts !== 'number') {
        this.data.superAdmin.failedRecoveryAttempts = 0;
      }
    }
    return this.data.superAdmin;
  }

  private loadFromDisk(): PersistedDineOsData {
    if (!this.filePath) return createEmptyStore();
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedDineOsData>;
        return {
          ...createEmptyStore(),
          ...parsed,
          platformPaymentSettings: parsed.platformPaymentSettings
            ? {
                ...createDefaultPlatformPaymentSettings(),
                ...parsed.platformPaymentSettings,
              }
            : createDefaultPlatformPaymentSettings(),
          registrationRequests: Array.isArray(parsed.registrationRequests)
            ? parsed.registrationRequests
            : [],
          adminNotifications: Array.isArray(parsed.adminNotifications)
            ? parsed.adminNotifications
            : [],
          bills: Array.isArray(parsed.bills) ? parsed.bills : [],
          superAdmin: parsed.superAdmin
            ? {
                ...createCanonicalSuperAdminRecord(),
                ...parsed.superAdmin,
                email: SUPER_ADMIN_EMAIL.toLowerCase(),
                role: 'super_admin',
                canonicalRole: 'SUPER_ADMIN',
              }
            : createCanonicalSuperAdminRecord(),
        };
      }
    } catch (err) {
      console.warn('[DineOS Store] Could not read persisted store, starting fresh:', err);
    }
    return createEmptyStore();
  }

  private saveToDisk(): void {
    if (!this.filePath) return;
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.filePath);
  }

  public signQrToken(tenantId: string, tableId: string, tokenId: string): string {
    return crypto
      .createHmac('sha256', this.qrSecret)
      .update(`${tenantId}:${tableId}:${tokenId}`)
      .digest('hex')
      .slice(0, 32);
  }

  private signSessionToken(payload: HotelSessionPayload): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  public verifySessionToken(token: string): {
    valid: boolean;
    payload?: HotelSessionPayload;
    reason?: string;
  } {
    if (
      !token ||
      typeof token !== 'string' ||
      token.startsWith(SUPER_ADMIN_TOKEN_PREFIX) ||
      token.startsWith(SUPER_ADMIN_RECOVERY_PREFIX) ||
      !token.includes('.')
    ) {
      return { valid: false, reason: 'Invalid session token format.' };
    }
    const parts = token.split('.');
    if (parts.length !== 2) {
      return { valid: false, reason: 'Malformed session token.' };
    }
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(encoded)
      .digest('base64url');
    if (
      expectedSig.length !== sig.length ||
      !crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(sig))
    ) {
      return { valid: false, reason: 'Session signature verification failed.' };
    }
    try {
      const payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8')
      ) as HotelSessionPayload;
      if (!payload || payload.role !== 'hotel_owner' || !payload.tenantId || !payload.loginId) {
        return { valid: false, reason: 'Invalid session payload.' };
      }
      if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
        return { valid: false, reason: 'Session expired. Please sign in again.' };
      }
      const hotel = this.data.restaurants[payload.tenantId];
      const cred = this.data.credentials[payload.tenantId];
      if (!hotel || !cred || cred.loginId !== payload.loginId) {
        return { valid: false, reason: 'Hotel account no longer exists or credentials changed.' };
      }
      const hotelStatus = String(hotel.status || '').trim().toLowerCase();
      if (hotelStatus === 'suspended') {
        return {
          valid: false,
          reason: 'This hotel account has been suspended by DineOS Super Admin.',
        };
      }
      if (hotelStatus === 'rejected' || hotelStatus === 'pending_approval') {
        return {
          valid: false,
          reason: 'This hotel account is not active. Contact DineOS Super Admin.',
        };
      }
      return {
        valid: true,
        payload: {
          ...payload,
          mustChangePassword: cred.mustChangePassword,
          hotelName: hotel.name,
        },
      };
    } catch {
      return { valid: false, reason: 'Unable to decode session token.' };
    }
  }

  private recordAudit(entry: Omit<AuditLogRecord, 'id' | 'createdAt'>): void {
    const record: AuditLogRecord = {
      ...entry,
      id: `audit_${crypto.randomBytes(8).toString('hex')}`,
      createdAt: new Date().toISOString(),
    };
    this.data.auditLogs.unshift(record);
    if (this.data.auditLogs.length > 500) {
      this.data.auditLogs.length = 500;
    }
  }

  /**
   * Ensures any frontend-supplied tenantId NEVER overrides or accesses another tenant.
   */
  public assertTenantBoundary(authenticatedTenantId: string, suppliedTenantId?: string | null): void {
    if (suppliedTenantId && suppliedTenantId.trim() && suppliedTenantId.trim() !== authenticatedTenantId) {
      this.recordAudit({
        tenantId: authenticatedTenantId,
        ownerUid: `owner_${authenticatedTenantId}`,
        memberUids: [`owner_${authenticatedTenantId}`],
        actorUid: `owner_${authenticatedTenantId}`,
        actorEmail: this.data.credentials[authenticatedTenantId]?.email || '',
        actorRole: 'hotel_owner',
        action: 'CROSS_TENANT_ACCESS_BLOCKED',
        targetCollection: 'tenant_boundary',
        targetId: suppliedTenantId,
        summary: `Blocked cross-tenant attempt from ${authenticatedTenantId} targeting ${suppliedTenantId}.`,
      });
      this.saveToDisk();
      throw new CrossTenantAccessError();
    }
  }

  private generateUniqueLoginId(hotelName: string, preferred?: string): string {
    const existingIds = new Set(
      Object.values(this.data.credentials).map((c) => c.loginId.toUpperCase())
    );
    if (preferred && preferred.trim()) {
      const cleaned = preferred.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (cleaned.length < 5 || cleaned.length > 24) {
        throw new StoreValidationError('Custom Login ID must be 5–24 alphanumeric characters.');
      }
      if (existingIds.has(cleaned)) {
        throw new StoreValidationError(`Login ID "${cleaned}" is already assigned to another hotel.`, 409);
      }
      return cleaned;
    }

    for (let i = 0; i < 40; i++) {
      const candidate = generateHotelLoginId(hotelName);
      if (!existingIds.has(candidate)) return candidate;
    }
    return `DOS-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  private generateUniqueSlug(hotelName: string): string {
    const base = slugifyRestaurantName(hotelName);
    const existingSlugs = new Set(
      Object.values(this.data.restaurants).map((r) => r.slug.toLowerCase())
    );
    if (!existingSlugs.has(base)) return base;
    for (let i = 0; i < 20; i++) {
      const candidate = `${base}-${crypto.randomBytes(2).toString('hex')}`;
      if (!existingSlugs.has(candidate)) return candidate;
    }
    return `${base}-${Date.now().toString(36).slice(-4)}`;
  }

  // ---------------------------------------------------------------------------
  // AUTHENTICATION (LOGIN ID + PASSWORD ONLY — ZERO OTP)
  // ---------------------------------------------------------------------------
  public authenticateHotelOwner(loginIdRaw: string, password: string): {
    token: string;
    session: HotelSessionPayload;
    restaurant: Restaurant;
    subscription: SubscriptionRecord | null;
  } {
    const normalizedLoginId = (loginIdRaw || '').trim().toUpperCase();
    if (!normalizedLoginId || !password) {
      throw new StoreValidationError('Enter your unique Hotel Login ID and password.', 400);
    }

    const cred = Object.values(this.data.credentials).find(
      (c) => c.loginId.toUpperCase() === normalizedLoginId
    );
    if (!cred) {
      throw new StoreValidationError('Invalid Hotel Login ID or password.', 401);
    }

    const passwordOk = verifyPasswordScrypt(password, cred.passwordSalt, cred.passwordHash);
    if (!passwordOk) {
      throw new StoreValidationError('Invalid Hotel Login ID or password.', 401);
    }

    const hotel = this.data.restaurants[cred.tenantId];
    if (!hotel) {
      throw new StoreValidationError('Hotel profile not found. Contact DineOS Super Admin.', 404);
    }

    const hotelStatus = String(hotel.status || '').trim().toLowerCase();
    if (hotelStatus === 'suspended') {
      throw new StoreValidationError(
        'Your hotel account is currently suspended. Please contact DineOS Super Admin to reactivate access.',
        403
      );
    }

    if (hotelStatus === 'pending_approval' || hotelStatus === 'rejected') {
      throw new StoreValidationError(
        'Your hotel account is inactive. Please contact DineOS Super Admin for activation.',
        403
      );
    }

    const now = Date.now();
    this.syncSubscriptionExpiry(hotel.tenantId, now);
    cred.lastLoginAtIso = new Date(now).toISOString();
    cred.updatedAtIso = cred.lastLoginAtIso;
    this.saveToDisk();

    const session: HotelSessionPayload = {
      sub: `owner_${hotel.tenantId}`,
      loginId: cred.loginId,
      tenantId: hotel.tenantId,
      role: 'hotel_owner',
      hotelName: hotel.name,
      ownerName: cred.ownerName,
      email: cred.email,
      mustChangePassword: cred.mustChangePassword,
      iat: now,
      exp: now + SESSION_TTL_MS,
    };

    const token = this.signSessionToken(session);
    return {
      token,
      session,
      restaurant: hotel,
      subscription: this.data.subscriptions[hotel.tenantId] || null,
    };
  }

  /**
   * Automatically expires any trial or subscription whose expiryDateIso has passed.
   */
  public syncSubscriptionExpiry(
    tenantId: string,
    nowMs: number = Date.now()
  ): { expired: boolean; remainingDays: number } {
    const sub = this.data.subscriptions[tenantId];
    if (!sub) return { expired: false, remainingDays: 0 };
    const subStatus = String(sub.status || '').trim().toLowerCase();
    const expiryMs = parseSubscriptionExpiryMs(sub.expiryDateIso);
    const remainingDays = calculateRemainingDays(sub.expiryDateIso, nowMs);

    if (
      (subStatus === 'trial' || subStatus === 'active') &&
      !Number.isNaN(expiryMs) &&
      expiryMs <= nowMs
    ) {
      sub.status = 'expired';
      sub.updatedAt = new Date(nowMs).toISOString();
      this.saveToDisk();
      return { expired: true, remainingDays: 0 };
    }
    return { expired: subStatus === 'expired', remainingDays };
  }

  public assertOperationalSubscription(tenantId: string, nowMs: number = Date.now()): void {
    const restaurant = this.data.restaurants[tenantId];
    if (!restaurant) {
      throw new StoreValidationError('Hotel workspace not found.', 404);
    }
    const restaurantStatus = String(restaurant.status || '').trim().toLowerCase();
    if (
      restaurantStatus === 'suspended' ||
      restaurantStatus === 'rejected' ||
      restaurantStatus === 'pending_approval'
    ) {
      throw new StoreValidationError(
        'Your hotel account is not active. Please contact DineOS Super Admin or complete verification.',
        403
      );
    }
    const check = this.syncSubscriptionExpiry(tenantId, nowMs);
    const sub = this.data.subscriptions[tenantId];
    const subStatus = String(sub?.status || '').trim().toLowerCase();
    if (subStatus === 'pending_verification') {
      throw new StoreValidationError(
        'Your subscription payment is pending Super Admin verification. Access unlocks once approved.',
        403
      );
    }
    if (
      check.expired ||
      subStatus === 'past_due' ||
      subStatus === 'suspended' ||
      subStatus === 'cancelled'
    ) {
      throw new StoreValidationError(
        'Your Subscription Has Expired. Please Renew Your Subscription to Continue.',
        403
      );
    }
  }

  public changeOwnPassword(
    authenticatedTenantId: string,
    currentPassword: string,
    newPassword: string
  ): { token: string; session: HotelSessionPayload } {
    const cred = this.data.credentials[authenticatedTenantId];
    const hotel = this.data.restaurants[authenticatedTenantId];
    if (!cred || !hotel) {
      throw new StoreValidationError('Hotel account not found.', 404);
    }
    if (!verifyPasswordScrypt(currentPassword, cred.passwordSalt, cred.passwordHash)) {
      throw new StoreValidationError('Current password is incorrect.', 401);
    }
    const trimmedNew = (newPassword || '').trim();
    if (trimmedNew.length < 8) {
      throw new StoreValidationError('New password must be at least 8 characters long.', 400);
    }
    if (trimmedNew === currentPassword) {
      throw new StoreValidationError('New password must be different from your current password.', 400);
    }

    const { salt, hash } = hashPasswordScrypt(trimmedNew);
    const now = Date.now();
    cred.passwordSalt = salt;
    cred.passwordHash = hash;
    cred.mustChangePassword = false;
    cred.updatedAtIso = new Date(now).toISOString();

    this.recordAudit({
      tenantId: authenticatedTenantId,
      ownerUid: hotel.ownerUid,
      memberUids: hotel.memberUids,
      actorUid: hotel.ownerUid,
      actorEmail: cred.email,
      actorRole: 'hotel_owner',
      action: 'HOTEL_OWNER_PASSWORD_CHANGED',
      targetCollection: 'credentials',
      targetId: cred.loginId,
      summary: `${hotel.name} (${cred.loginId}) updated its password.`,
    });
    this.saveToDisk();

    const session: HotelSessionPayload = {
      sub: `owner_${hotel.tenantId}`,
      loginId: cred.loginId,
      tenantId: hotel.tenantId,
      role: 'hotel_owner',
      hotelName: hotel.name,
      ownerName: cred.ownerName,
      email: cred.email,
      mustChangePassword: false,
      iat: now,
      exp: now + SESSION_TTL_MS,
    };
    return { token: this.signSessionToken(session), session };
  }

  public requestAdminAssistedPasswordReset(loginIdRaw: string, contactNote?: string): {
    accepted: boolean;
    message: string;
  } {
    const normalizedLoginId = (loginIdRaw || '').trim().toUpperCase();
    if (!normalizedLoginId || normalizedLoginId.length < 4) {
      throw new StoreValidationError('Please enter your assigned Hotel Login ID.', 400);
    }

    const matchedCred = Object.values(this.data.credentials).find(
      (c) => c.loginId.toUpperCase() === normalizedLoginId
    );
    const matchedHotel = matchedCred ? this.data.restaurants[matchedCred.tenantId] : undefined;

    const reqRecord: PasswordResetRequestRecord = {
      id: `pwr_${crypto.randomBytes(6).toString('hex')}`,
      loginId: normalizedLoginId,
      tenantId: matchedCred?.tenantId,
      hotelName: matchedHotel?.name,
      contactNote: (contactNote || '').trim().slice(0, 160) || undefined,
      status: 'pending',
      requestedAtIso: new Date().toISOString(),
    };

    this.data.passwordResetRequests.unshift(reqRecord);
    if (this.data.passwordResetRequests.length > 200) {
      this.data.passwordResetRequests.length = 200;
    }
    this.saveToDisk();

    return {
      accepted: true,
      message:
        'Your password reset request has been logged for the DineOS Super Admin. Contact your DineOS administrator to receive your new temporary password.',
    };
  }

  // ---------------------------------------------------------------------------
  // SUPER ADMIN: HOTEL MANAGEMENT (ONLY SUPER ADMIN CAN CREATE/MANAGE HOTELS)
  // ---------------------------------------------------------------------------
  public createHotelByAdmin(
    input: AdminCreateHotelInput,
    adminActor: { uid: string; email: string }
  ): {
    hotel: Restaurant;
    loginId: string;
    subscription: SubscriptionRecord;
    tables: DiningTable[];
    qrTokens: QrToken[];
  } {
    const cleanName = (input.name || '').trim();
    const cleanOwner = (input.ownerName || '').trim();
    const cleanPhone = (input.phone || '').trim();
    const cleanEmail = (input.email || '').trim().toLowerCase();
    const cleanAddress = (input.address || '').trim();
    const cleanCity = (input.city || '').trim();
    const tempPassword = (input.tempPassword || '').trim();

    if (cleanName.length < 2) throw new StoreValidationError('Hotel Name is required (min 2 characters).');
    if (cleanOwner.length < 2) throw new StoreValidationError('Owner Name is required.');
    if (cleanPhone.length < 7) throw new StoreValidationError('Valid Mobile Number is required.');
    if (!cleanEmail.includes('@')) throw new StoreValidationError('Valid Email Address is required.');
    if (cleanAddress.length < 3) throw new StoreValidationError('Complete Hotel Address is required.');
    if (cleanCity.length < 2) throw new StoreValidationError('City is required.');
    if (tempPassword.length < 8) {
      throw new StoreValidationError('Initial Temporary Password must be at least 8 characters.');
    }

    const loginId = this.generateUniqueLoginId(cleanName, input.customLoginId);
    const slug = this.generateUniqueSlug(cleanName);
    const tenantId = `tenant_${slug.replace(/-/g, '_')}_${crypto.randomBytes(3).toString('hex')}`;
    const ownerUid = `owner_${tenantId}`;
    const nowIso = new Date().toISOString();

    const plan = getPlanDefinition(input.planId || 'professional');
    const startDateIso = normalizeDateToIso(input.subscriptionStartDate, 0);
    const expiryDateIso = normalizeDateToIso(
      input.subscriptionExpiryDate,
      plan.durationDays || 30,
      true
    );
    const status: RestaurantStatus = input.status || 'active';

    const resolvedFoodType: RestaurantFoodType =
      normalizeRestaurantFoodType(input.foodType) || 'both';

    const hotel: Restaurant = {
      id: tenantId,
      tenantId,
      name: cleanName.slice(0, 120),
      slug,
      businessType: input.businessType || 'Hotel',
      foodType: resolvedFoodType,
      address: cleanAddress.slice(0, 240),
      city: cleanCity.slice(0, 80),
      phone: cleanPhone.slice(0, 24),
      email: cleanEmail.slice(0, 160),
      ownerName: cleanOwner.slice(0, 100),
      loginId,
      gstin: (input.gstin || '').trim().toUpperCase().slice(0, 20) || undefined,
      openingHours: (input.openingHours || '08:00 AM - 11:00 PM').trim().slice(0, 120),
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      status,
      planId: plan.id,
      ownerUid,
      memberUids: [ownerUid],
      cgstPct: 2.5,
      sgstPct: 2.5,
      serviceChargePct: 0,
      wifiEnabled: false,
      approvedAtIso: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const { salt, hash } = hashPasswordScrypt(tempPassword);
    const credential: HotelCredentialRecord = {
      loginId,
      tenantId,
      ownerName: cleanOwner.slice(0, 100),
      email: cleanEmail.slice(0, 160),
      phone: cleanPhone.slice(0, 24),
      passwordSalt: salt,
      passwordHash: hash,
      mustChangePassword: true,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    const subStatus: SubscriptionStatus =
      status === 'suspended' ? 'suspended' : status === 'trial' ? 'trial' : 'active';
    const durationDays = Math.max(
      1,
      Math.round((Date.parse(expiryDateIso) - Date.parse(startDateIso)) / 86_400_000)
    );

    const subscription: SubscriptionRecord = {
      id: `sub_${tenantId}`,
      tenantId,
      ownerUid,
      memberUids: [ownerUid],
      planId: plan.id,
      planName: plan.name,
      monthlyAmountInr: plan.monthlyPriceInr,
      durationDays,
      isTrial: Boolean(plan.isTrial || status === 'trial'),
      status: subStatus,
      startDateIso,
      expiryDateIso,
      renewalStatus: 'manual',
      gatewayProvider: 'manual',
      approvedAtIso: nowIso,
      approvedByUid: adminActor.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const settings: RestaurantSettings = {
      id: tenantId,
      tenantId,
      ownerUid,
      memberUids: [ownerUid],
      gstin: hotel.gstin,
      invoicePrefix: buildInvoicePrefix(cleanName),
      cgstPct: 2.5,
      sgstPct: 2.5,
      serviceChargePct: 0,
      autoAcceptOrders: false,
      allowWaiterCalls: true,
      wifiEnabled: false,
      updatedAt: nowIso,
    };

    this.data.restaurants[tenantId] = hotel;
    this.data.credentials[tenantId] = credential;
    this.data.subscriptions[tenantId] = subscription;
    this.data.settings[tenantId] = settings;

    // Seed initial dining tables with signed QR tokens so QR ordering works immediately
    const tablesCount = Math.min(Math.max(Number(input.initialTablesCount ?? 4), 0), 20);
    const createdTables: DiningTable[] = [];
    const createdTokens: QrToken[] = [];
    for (let i = 1; i <= tablesCount; i++) {
      const tableNum = `T${i}`;
      const tableId = `tbl_${tenantId}_${i}`;
      const tokenId = `qr_${slug.replace(/-/g, '').slice(0, 12)}_${String(i).padStart(2, '0')}_${crypto.randomBytes(2).toString('hex')}`;
      const signature = this.signQrToken(tenantId, tableId, tokenId);
      const table: DiningTable = {
        id: tableId,
        tenantId,
        ownerUid,
        memberUids: [ownerUid],
        tableNumber: tableNum,
        section: 'Main Dining',
        capacity: 4,
        status: 'Available',
        qrTokenId: tokenId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const qrToken: QrToken = {
        id: tokenId,
        tokenId,
        tenantId,
        ownerUid,
        memberUids: [ownerUid],
        restaurantSlug: slug,
        tableId,
        tableNumber: tableNum,
        signature,
        active: true,
        createdAt: nowIso,
      };
      this.data.tables.push(table);
      this.data.qrTokens.push(qrToken);
      createdTables.push(table);
      createdTokens.push(qrToken);
    }

    // Automatically seed isolated draft Indian menu template matching hotel's Food Type.
    // Draft items NEVER carry default prices and NEVER publish to live customer QR menu until priced & activated.
    this.seedDraftMenuTemplateForTenant(hotel);

    this.recordAudit({
      tenantId,
      ownerUid,
      memberUids: [ownerUid],
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'CREATE_HOTEL_ACCOUNT',
      targetCollection: 'restaurants',
      targetId: tenantId,
      summary: `Created hotel ${hotel.name} (${hotel.city}, ${formatRestaurantFoodTypeLabel(
        hotel.foodType
      )}) with Login ID ${loginId} and ${plan.name} plan.`,
    });

    this.saveToDisk();
    return { hotel, loginId, subscription, tables: createdTables, qrTokens: createdTokens };
  }

  private seedDraftMenuTemplateForTenant(hotel: Restaurant): void {
    const foodType: RestaurantFoodType = hotel.foodType || 'both';
    const template = buildDraftMenuTemplateForFoodType(foodType);
    const nowIso = new Date().toISOString();
    const categoryIdMap = new Map<string, string>();

    for (const tplCat of template.categories) {
      const catId = `cat_${crypto.randomBytes(6).toString('hex')}`;
      categoryIdMap.set(tplCat.id, catId);
      const cat: MenuCategory = {
        id: catId,
        tenantId: hotel.tenantId,
        ownerUid: hotel.ownerUid,
        memberUids: hotel.memberUids,
        name: tplCat.name,
        description: tplCat.description,
        sortOrder: tplCat.sortOrder,
        isActive: true,
        isPublic: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.data.categories.push(cat);
    }

    for (const dish of template.dishes) {
      const mappedCatId = categoryIdMap.get(dish.categoryId);
      if (!mappedCatId) continue;
      const item: MenuItem = {
        id: `item_${crypto.randomBytes(6).toString('hex')}`,
        tenantId: hotel.tenantId,
        ownerUid: hotel.ownerUid,
        memberUids: hotel.memberUids,
        categoryId: mappedCatId,
        name: dish.name,
        description: dish.description,
        priceInr: 0,
        dietaryType: dish.dietaryType,
        imageUrl: dish.imageUrl,
        isAvailable: false,
        isActive: false,
        isDraft: true,
        isPopular: false,
        isTodaysSpecial: false,
        libraryDishId: dish.id,
        isPublic: false,
        prepTimeMinutes: dish.prepTimeMinutes,
        variants: [],
        addons: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.data.menuItems.push(item);
    }
  }

  /**
   * Safely migrates an existing Firestore hotel into the Login ID + Password system
   * while preserving its exact tenantId and slug.
   */
  public assignLoginToExistingHotel(
    input: {
      tenantId: string;
      name: string;
      slug: string;
      ownerName?: string;
      phone?: string;
      email?: string;
      address?: string;
      city?: string;
      businessType?: BusinessType;
      planId?: PlanId;
      status?: RestaurantStatus;
      tempPassword: string;
      customLoginId?: string;
    },
    adminActor: { uid: string; email: string }
  ): { hotel: Restaurant; loginId: string } {
    const tenantId = (input.tenantId || '').trim();
    const tempPassword = (input.tempPassword || '').trim();
    if (!tenantId) throw new StoreValidationError('tenantId is required.');
    if (tempPassword.length < 8) {
      throw new StoreValidationError('Temporary password must be at least 8 characters.');
    }

    const nowIso = new Date().toISOString();
    const existingCred = this.data.credentials[tenantId];
    const loginId = existingCred
      ? existingCred.loginId
      : this.generateUniqueLoginId(input.name || 'Hotel', input.customLoginId);

    const existingHotel = this.data.restaurants[tenantId];
    const ownerUid = existingHotel?.ownerUid || `owner_${tenantId}`;
    const plan = getPlanDefinition(input.planId || existingHotel?.planId || 'professional');

    const hotel: Restaurant = existingHotel
      ? {
          ...existingHotel,
          name: (input.name || existingHotel.name).trim(),
          loginId,
          ownerName: (input.ownerName || existingHotel.ownerName || 'Hotel Owner').trim(),
          email: (input.email || existingHotel.email || '').trim().toLowerCase() || undefined,
          phone: (input.phone || existingHotel.phone || '').trim(),
          updatedAt: nowIso,
        }
      : {
          id: tenantId,
          tenantId,
          name: (input.name || 'DineOS Hotel').trim(),
          slug: (input.slug || slugifyRestaurantName(input.name || 'hotel')).trim(),
          businessType: input.businessType || 'Hotel',
          address: (input.address || 'Main Road').trim(),
          city: (input.city || 'India').trim(),
          phone: (input.phone || '+91 9000000000').trim(),
          email: (input.email || 'owner@dineos.in').trim().toLowerCase(),
          ownerName: (input.ownerName || 'Hotel Owner').trim(),
          loginId,
          openingHours: '08:00 AM - 11:00 PM',
          currency: 'INR',
          timezone: 'Asia/Kolkata',
          status: input.status || 'active',
          planId: plan.id,
          ownerUid,
          memberUids: [ownerUid],
          cgstPct: 2.5,
          sgstPct: 2.5,
          serviceChargePct: 0,
          wifiEnabled: false,
          approvedAtIso: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

    const { salt, hash } = hashPasswordScrypt(tempPassword);
    this.data.restaurants[tenantId] = hotel;
    this.data.credentials[tenantId] = {
      loginId,
      tenantId,
      ownerName: hotel.ownerName || 'Hotel Owner',
      email: hotel.email || 'owner@dineos.in',
      phone: hotel.phone,
      passwordSalt: salt,
      passwordHash: hash,
      mustChangePassword: true,
      createdAtIso: existingCred?.createdAtIso || nowIso,
      updatedAtIso: nowIso,
    };

    if (!this.data.subscriptions[tenantId]) {
      this.data.subscriptions[tenantId] = {
        id: `sub_${tenantId}`,
        tenantId,
        ownerUid,
        memberUids: [ownerUid],
        planId: plan.id,
        planName: plan.name,
        monthlyAmountInr: plan.monthlyPriceInr,
        durationDays: plan.durationDays || 30,
        status: hotel.status === 'suspended' ? 'suspended' : 'active',
        startDateIso: nowIso,
        expiryDateIso: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        renewalStatus: 'manual',
        gatewayProvider: 'manual',
        approvedAtIso: nowIso,
        approvedByUid: adminActor.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }

    if (!this.data.settings[tenantId]) {
      this.data.settings[tenantId] = {
        id: tenantId,
        tenantId,
        ownerUid,
        memberUids: [ownerUid],
        invoicePrefix: buildInvoicePrefix(hotel.name),
        cgstPct: 2.5,
        sgstPct: 2.5,
        serviceChargePct: 0,
        autoAcceptOrders: false,
        allowWaiterCalls: true,
        wifiEnabled: false,
        updatedAt: nowIso,
      };
    }

    this.recordAudit({
      tenantId,
      ownerUid,
      memberUids: hotel.memberUids,
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'ASSIGN_HOTEL_LOGIN_ID',
      targetCollection: 'credentials',
      targetId: loginId,
      summary: `Assigned Login ID ${loginId} and temporary password to ${hotel.name}.`,
    });
    this.saveToDisk();

    return { hotel, loginId };
  }

  public updateHotelByAdmin(
    tenantId: string,
    patch: AdminUpdateHotelInput,
    adminActor: { uid: string; email: string }
  ): { hotel: Restaurant; subscription: SubscriptionRecord | null } {
    const hotel = this.data.restaurants[tenantId];
    if (!hotel) throw new StoreValidationError('Hotel not found.', 404);

    const nowIso = new Date().toISOString();
    if (patch.name !== undefined && patch.name.trim().length >= 2) {
      hotel.name = patch.name.trim().slice(0, 120);
    }
    if (patch.ownerName !== undefined && patch.ownerName.trim().length >= 2) {
      hotel.ownerName = patch.ownerName.trim().slice(0, 100);
    }
    if (patch.phone !== undefined && patch.phone.trim().length >= 7) {
      hotel.phone = patch.phone.trim().slice(0, 24);
    }
    if (patch.email !== undefined && patch.email.trim().includes('@')) {
      hotel.email = patch.email.trim().toLowerCase().slice(0, 160);
    }
    if (patch.address !== undefined && patch.address.trim().length >= 3) {
      hotel.address = patch.address.trim().slice(0, 240);
    }
    if (patch.city !== undefined && patch.city.trim().length >= 2) {
      hotel.city = patch.city.trim().slice(0, 80);
    }
    if (patch.businessType) hotel.businessType = patch.businessType;
    if (patch.foodType) {
      const normalized = normalizeRestaurantFoodType(patch.foodType);
      if (!normalized) {
        throw new StoreValidationError('Invalid Restaurant Food Type. Choose Pure Veg, Non-Veg, or Both Veg & Non-Veg.');
      }
      hotel.foodType = normalized;
    }
    if (patch.openingHours !== undefined) {
      hotel.openingHours = patch.openingHours.trim().slice(0, 120) || hotel.openingHours;
    }
    if (patch.gstin !== undefined) {
      hotel.gstin = patch.gstin.trim().toUpperCase().slice(0, 20) || undefined;
    }
    if (patch.status) hotel.status = patch.status;
    if (patch.planId) hotel.planId = normalizePlanId(patch.planId);
    hotel.updatedAt = nowIso;

    const cred = this.data.credentials[tenantId];
    if (cred) {
      if (hotel.ownerName) cred.ownerName = hotel.ownerName;
      if (hotel.email) cred.email = hotel.email;
      if (hotel.phone) cred.phone = hotel.phone;
      cred.updatedAtIso = nowIso;
    }

    const sub = this.data.subscriptions[tenantId];
    if (sub) {
      if (patch.planId) {
        const plan = getPlanDefinition(patch.planId);
        sub.planId = plan.id;
        sub.planName = plan.name;
        sub.monthlyAmountInr = plan.monthlyPriceInr;
      }
      if (patch.subscriptionStartDate) {
        sub.startDateIso = normalizeDateToIso(patch.subscriptionStartDate, 0);
      }
      if (patch.subscriptionExpiryDate) {
        sub.expiryDateIso = normalizeDateToIso(patch.subscriptionExpiryDate, 30, true);
      }
      if (patch.status === 'suspended') {
        sub.status = 'suspended';
      } else if (patch.status === 'active') {
        sub.status = 'active';
      } else if (patch.status === 'trial') {
        sub.status = 'trial';
      } else if (
        patch.subscriptionExpiryDate &&
        (sub.status === 'expired' || sub.status === 'past_due') &&
        (hotel.status === 'active' || hotel.status === 'trial')
      ) {
        const newExpiryMs = parseSubscriptionExpiryMs(sub.expiryDateIso);
        if (!Number.isNaN(newExpiryMs) && newExpiryMs > Date.now()) {
          sub.status = hotel.status === 'trial' ? 'trial' : 'active';
        }
      }
      sub.updatedAt = nowIso;
    }

    this.recordAudit({
      tenantId,
      ownerUid: hotel.ownerUid,
      memberUids: hotel.memberUids,
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'UPDATE_HOTEL_ACCOUNT',
      targetCollection: 'restaurants',
      targetId: tenantId,
      summary: `Updated hotel ${hotel.name} (status: ${hotel.status}, plan: ${hotel.planId}).`,
    });

    this.saveToDisk();
    return { hotel, subscription: sub || null };
  }

  public resetHotelPasswordByAdmin(
    tenantId: string,
    newTempPassword: string,
    adminActor: { uid: string; email: string }
  ): { loginId: string; hotelName: string } {
    const hotel = this.data.restaurants[tenantId];
    const cred = this.data.credentials[tenantId];
    if (!hotel || !cred) {
      throw new StoreValidationError('Hotel credentials not found. Assign a Login ID first.', 404);
    }
    const cleanPassword = (newTempPassword || '').trim();
    if (cleanPassword.length < 8) {
      throw new StoreValidationError('Temporary password must be at least 8 characters.', 400);
    }

    const nowIso = new Date().toISOString();
    const { salt, hash } = hashPasswordScrypt(cleanPassword);
    cred.passwordSalt = salt;
    cred.passwordHash = hash;
    cred.mustChangePassword = true;
    cred.updatedAtIso = nowIso;

    // Resolve any pending admin-assisted password reset requests for this hotel/loginId
    for (const req of this.data.passwordResetRequests) {
      if (
        req.status === 'pending' &&
        (req.tenantId === tenantId || req.loginId.toUpperCase() === cred.loginId.toUpperCase())
      ) {
        req.status = 'resolved';
        req.resolvedAtIso = nowIso;
        req.resolvedByEmail = adminActor.email;
      }
    }

    this.recordAudit({
      tenantId,
      ownerUid: hotel.ownerUid,
      memberUids: hotel.memberUids,
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'RESET_HOTEL_PASSWORD',
      targetCollection: 'credentials',
      targetId: cred.loginId,
      summary: `Super Admin reset temporary password for ${hotel.name} (${cred.loginId}).`,
    });
    this.saveToDisk();

    return { loginId: cred.loginId, hotelName: hotel.name };
  }

  public deleteHotelByAdmin(
    tenantId: string,
    confirmHotelName: string,
    adminActor: { uid: string; email: string }
  ): { deletedTenantId: string; deletedHotelName: string } {
    const hotel = this.data.restaurants[tenantId];
    if (!hotel) throw new StoreValidationError('Hotel not found.', 404);
    if ((confirmHotelName || '').trim().toLowerCase() !== hotel.name.trim().toLowerCase()) {
      throw new StoreValidationError(
        `Confirmation mismatch. Type "${hotel.name}" exactly to permanently delete this hotel.`,
        400
      );
    }

    const deletedHotelName = hotel.name;
    delete this.data.restaurants[tenantId];
    delete this.data.credentials[tenantId];
    delete this.data.subscriptions[tenantId];
    delete this.data.settings[tenantId];
    this.data.categories = this.data.categories.filter((x) => x.tenantId !== tenantId);
    this.data.menuItems = this.data.menuItems.filter((x) => x.tenantId !== tenantId);
    this.data.tables = this.data.tables.filter((x) => x.tenantId !== tenantId);
    this.data.qrTokens = this.data.qrTokens.filter((x) => x.tenantId !== tenantId);
    this.data.orders = this.data.orders.filter((x) => x.tenantId !== tenantId);
    this.data.bills = this.data.bills.filter((x) => x.tenantId !== tenantId);
    this.data.waiterCalls = this.data.waiterCalls.filter((x) => x.tenantId !== tenantId);
    this.data.staff = this.data.staff.filter((x) => x.tenantId !== tenantId);
    this.data.reviews = this.data.reviews.filter((x) => x.tenantId !== tenantId);
    this.data.payments = this.data.payments.filter((x) => x.tenantId !== tenantId);

    this.recordAudit({
      tenantId,
      ownerUid: adminActor.uid,
      memberUids: [adminActor.uid],
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'DELETE_HOTEL_ACCOUNT',
      targetCollection: 'restaurants',
      targetId: tenantId,
      summary: `Permanently deleted hotel ${deletedHotelName} and all isolated tenant records.`,
    });
    this.saveToDisk();

    return { deletedTenantId: tenantId, deletedHotelName };
  }

  public listHotelsForAdmin(): Array<{
    hotel: Restaurant;
    loginId: string | null;
    mustChangePassword: boolean;
    lastLoginAtIso?: string;
    subscription: SubscriptionRecord | null;
    totalOrders: number;
    completedOrders: number;
    pendingOrders: number;
    totalSalesInr: number;
    todaySalesInr: number;
    menuItemsCount: number;
    tablesCount: number;
    latestSubscriptionPaymentStatus: string;
    renewalHistory: PaymentRecord[];
  }> {
    const todayKey = new Date().toISOString().slice(0, 10);
    return Object.values(this.data.restaurants)
      .map((hotel) => {
        this.syncSubscriptionExpiry(hotel.tenantId);
        const cred = this.data.credentials[hotel.tenantId];
        const sub = this.data.subscriptions[hotel.tenantId] || null;
        const orders = this.data.orders.filter((o) => o.tenantId === hotel.tenantId);
        const nonCancelled = orders.filter((o) => o.status !== 'Cancelled' && o.status !== 'Rejected');
        const totalSalesInr = nonCancelled.reduce((sum, o) => sum + (Number(o.totalInr) || 0), 0);
        const todaySalesInr = nonCancelled
          .filter((o) => String(o.createdAt || '').startsWith(todayKey))
          .reduce((sum, o) => sum + (Number(o.totalInr) || 0), 0);
        const completedOrders = orders.filter((o) => o.status === 'Completed' || o.status === 'Served').length;
        const pendingOrders = orders.filter((o) =>
          ['Pending', 'Accepted', 'Preparing', 'Ready'].includes(o.status)
        ).length;
        const renewalHistory = this.data.payments
          .filter((p) => p.tenantId === hotel.tenantId && p.paymentType === 'subscription')
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const latestSubscriptionPaymentStatus = renewalHistory[0]?.status
          ? renewalHistory[0].status
          : sub?.isTrial
          ? 'Free Demo'
          : sub?.status === 'active'
          ? 'Active (Admin Provisioned)'
          : 'Unpaid';
        return {
          hotel,
          loginId: cred?.loginId || hotel.loginId || null,
          mustChangePassword: cred?.mustChangePassword ?? false,
          lastLoginAtIso: cred?.lastLoginAtIso,
          subscription: sub,
          totalOrders: orders.length,
          completedOrders,
          pendingOrders,
          totalSalesInr,
          todaySalesInr,
          menuItemsCount: this.data.menuItems.filter((m) => m.tenantId === hotel.tenantId).length,
          tablesCount: this.data.tables.filter((t) => t.tenantId === hotel.tenantId).length,
          latestSubscriptionPaymentStatus,
          renewalHistory,
        };
      })
      .sort((a, b) => String(b.hotel.createdAt || '').localeCompare(String(a.hotel.createdAt || '')));
  }

  public getPlatformOverviewForAdmin() {
    const hotels = this.listHotelsForAdmin();
    const totalRegisteredHotels = hotels.length;
    const activeHotels = hotels.filter(
      (h) => h.hotel.status === 'active' || h.hotel.status === 'trial'
    ).length;
    const suspendedHotels = hotels.filter((h) => h.hotel.status === 'suspended').length;
    const totalOrdersAcrossPlatform = hotels.reduce((sum, h) => sum + h.totalOrders, 0);
    const overallPlatformSalesInr = hotels.reduce((sum, h) => sum + h.totalSalesInr, 0);
    const pendingResetRequests = this.data.passwordResetRequests.filter(
      (r) => r.status === 'pending'
    );

    return {
      totalRegisteredHotels,
      activeHotels,
      suspendedHotels,
      totalOrdersAcrossPlatform,
      overallPlatformSalesInr,
      hotels,
      pendingResetRequests,
      auditLogs: this.data.auditLogs.slice(0, 60),
    };
  }

  public getIsolatedHotelReportForAdmin(tenantId: string): TenantWorkspaceSnapshot & {
    summary: {
      totalOrders: number;
      completedOrders: number;
      pendingOrders: number;
      totalSalesInr: number;
      todaySalesInr: number;
      paidOrdersCount: number;
    };
    loginId: string | null;
    lastLoginAtIso?: string;
  } {
    const hotel = this.data.restaurants[tenantId];
    if (!hotel) throw new StoreValidationError('Hotel not found.', 404);

    const snapshot = this.getTenantWorkspace(tenantId);
    const todayKey = new Date().toISOString().slice(0, 10);
    const validOrders = snapshot.orders.filter(
      (o) => o.status !== 'Cancelled' && o.status !== 'Rejected'
    );
    const totalSalesInr = validOrders.reduce((s, o) => s + (Number(o.totalInr) || 0), 0);
    const todaySalesInr = validOrders
      .filter((o) => String(o.createdAt || '').startsWith(todayKey))
      .reduce((s, o) => s + (Number(o.totalInr) || 0), 0);
    const cred = this.data.credentials[tenantId];

    return {
      ...snapshot,
      loginId: cred?.loginId || hotel.loginId || null,
      lastLoginAtIso: cred?.lastLoginAtIso,
      summary: {
        totalOrders: snapshot.orders.length,
        completedOrders: snapshot.orders.filter(
          (o) => o.status === 'Completed' || o.status === 'Served'
        ).length,
        pendingOrders: snapshot.orders.filter((o) =>
          ['Pending', 'Accepted', 'Preparing', 'Ready'].includes(o.status)
        ).length,
        totalSalesInr,
        todaySalesInr,
        paidOrdersCount: snapshot.orders.filter((o) => o.paymentStatus === 'Paid').length,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // STRICTLY ISOLATED TENANT WORKSPACE OPERATIONS
  // Every method accepts authenticatedTenantId derived strictly from server session.
  // ---------------------------------------------------------------------------
  public getTenantWorkspace(authenticatedTenantId: string): TenantWorkspaceSnapshot {
    const restaurant = this.data.restaurants[authenticatedTenantId];
    if (!restaurant) {
      throw new StoreValidationError('Authenticated hotel workspace not found.', 404);
    }
    this.syncSubscriptionExpiry(authenticatedTenantId);
    const cred = this.data.credentials[authenticatedTenantId];
    return {
      restaurant,
      subscription: this.data.subscriptions[authenticatedTenantId] || null,
      settings: this.data.settings[authenticatedTenantId] || null,
      categories: this.data.categories
        .filter((c) => c.tenantId === authenticatedTenantId)
        .sort((a, b) => a.sortOrder - b.sortOrder),
      menuItems: this.data.menuItems
        .filter((m) => m.tenantId === authenticatedTenantId)
        .sort((a, b) => a.name.localeCompare(b.name)),
      tables: this.data.tables
        .filter((t) => t.tenantId === authenticatedTenantId)
        .sort((a, b) =>
          a.tableNumber.localeCompare(b.tableNumber, undefined, { numeric: true })
        ),
      qrTokens: this.data.qrTokens.filter((q) => q.tenantId === authenticatedTenantId),
      orders: this.data.orders
        .filter((o) => o.tenantId === authenticatedTenantId)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
      bills: this.data.bills
        .filter((b) => b.tenantId === authenticatedTenantId)
        .sort((a, b) => String(b.generatedAtIso || '').localeCompare(String(a.generatedAtIso || ''))),
      waiterCalls: this.data.waiterCalls
        .filter((w) => w.tenantId === authenticatedTenantId)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
      staff: this.data.staff
        .filter((s) => s.tenantId === authenticatedTenantId)
        .sort((a, b) => a.name.localeCompare(b.name)),
      reviews: this.data.reviews
        .filter((r) => r.tenantId === authenticatedTenantId)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
      payments: this.data.payments
        .filter((p) => p.tenantId === authenticatedTenantId)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
      mustChangePassword: cred?.mustChangePassword ?? false,
    };
  }

  public createCategory(
    authenticatedTenantId: string,
    input: { name: string; description?: string; sortOrder?: number }
  ): MenuCategory {
    const restaurant = this.data.restaurants[authenticatedTenantId];
    if (!restaurant) throw new StoreValidationError('Hotel not found.', 404);
    this.assertOperationalSubscription(authenticatedTenantId);
    const name = (input.name || '').trim();
    if (name.length < 2) throw new StoreValidationError('Category name is required.');

    const nowIso = new Date().toISOString();
    const existingCount = this.data.categories.filter(
      (c) => c.tenantId === authenticatedTenantId
    ).length;
    const cat: MenuCategory = {
      id: `cat_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: authenticatedTenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      name: name.slice(0, 80),
      description: (input.description || '').trim().slice(0, 200) || undefined,
      sortOrder: Number.isFinite(input.sortOrder) ? Number(input.sortOrder) : existingCount + 1,
      isActive: true,
      isPublic: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.data.categories.push(cat);
    this.saveToDisk();
    return cat;
  }

  public deleteCategory(authenticatedTenantId: string, categoryId: string): void {
    this.assertOperationalSubscription(authenticatedTenantId);
    const idx = this.data.categories.findIndex((c) => c.id === categoryId);
    if (idx === -1) throw new StoreValidationError('Category not found.', 404);
    if (this.data.categories[idx].tenantId !== authenticatedTenantId) {
      throw new CrossTenantAccessError();
    }
    this.data.categories.splice(idx, 1);
    this.saveToDisk();
  }

  public createMenuItem(
    authenticatedTenantId: string,
    input: Partial<MenuItem> & { name: string; categoryId: string; priceInr: number }
  ): MenuItem {
    const restaurant = this.data.restaurants[authenticatedTenantId];
    if (!restaurant) throw new StoreValidationError('Hotel not found.', 404);
    this.assertOperationalSubscription(authenticatedTenantId);

    const cat = this.data.categories.find((c) => c.id === input.categoryId);
    if (!cat || cat.tenantId !== authenticatedTenantId) {
      throw new CrossTenantAccessError('Selected category does not belong to your hotel.');
    }

    const name = (input.name || '').trim();
    const priceInr = Number(input.priceInr);
    const isDraft = Boolean(input.isDraft);
    const isActive = input.isActive !== undefined ? Boolean(input.isActive) : !isDraft;

    if (name.length < 2 || !Number.isFinite(priceInr) || priceInr < 0) {
      throw new StoreValidationError('Valid dish name and non-negative price are required.');
    }
    if (isActive && !isDraft && priceInr <= 0) {
      throw new StoreValidationError(
        'Please enter a custom price greater than ₹0 before activating this dish on your live QR menu.',
        400
      );
    }

    const safeImageUrl = input.imageUrl
      ? validateSafeImageSource(input.imageUrl, 'Dish Photo')
      : undefined;

    const nowIso = new Date().toISOString();
    const isPublished = isActive && !isDraft && priceInr > 0;
    const item: MenuItem = {
      id: `item_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: authenticatedTenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      categoryId: cat.id,
      name: name.slice(0, 120),
      description: (input.description || '').trim().slice(0, 400),
      priceInr: Math.round(priceInr),
      dietaryType: input.dietaryType || 'veg',
      imageUrl: safeImageUrl || undefined,
      isAvailable: isPublished ? (input.isAvailable ?? true) : Boolean(input.isAvailable ?? false),
      isActive: isPublished,
      isDraft: !isPublished && isDraft,
      isPopular: Boolean(input.isPopular),
      isTodaysSpecial: Boolean(input.isTodaysSpecial),
      libraryDishId: input.libraryDishId?.trim().slice(0, 80) || undefined,
      isPublic: isPublished,
      prepTimeMinutes: Math.max(1, Number(input.prepTimeMinutes ?? 15)),
      variants: Array.isArray(input.variants) ? input.variants : [],
      addons: Array.isArray(input.addons) ? input.addons : [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.data.menuItems.push(item);
    this.saveToDisk();
    return item;
  }

  public updateMenuItem(
    authenticatedTenantId: string,
    itemId: string,
    patch: Partial<MenuItem>
  ): MenuItem {
    const item = this.data.menuItems.find((m) => m.id === itemId);
    if (!item) throw new StoreValidationError('Menu item not found.', 404);
    if (item.tenantId !== authenticatedTenantId) {
      throw new CrossTenantAccessError();
    }
    this.assertOperationalSubscription(authenticatedTenantId);

    if (patch.categoryId && patch.categoryId !== item.categoryId) {
      const cat = this.data.categories.find((c) => c.id === patch.categoryId);
      if (!cat || cat.tenantId !== authenticatedTenantId) {
        throw new CrossTenantAccessError('Target category does not belong to your hotel.');
      }
      item.categoryId = cat.id;
    }

    const nextPrice =
      patch.priceInr !== undefined && Number.isFinite(Number(patch.priceInr))
        ? Math.round(Number(patch.priceInr))
        : item.priceInr;
    if (nextPrice < 0) {
      throw new StoreValidationError('Dish price cannot be negative.', 400);
    }

    const wasDraft = Boolean(item.isDraft);
    const wasActive = item.isActive !== undefined ? item.isActive : !wasDraft;
    let nextIsDraft = patch.isDraft !== undefined ? Boolean(patch.isDraft) : wasDraft;
    let nextIsActive = patch.isActive !== undefined ? Boolean(patch.isActive) : wasActive;

    // Activating a dish clears its draft state; deactivating hides it from public QR menu
    if (patch.isActive === true || patch.isDraft === false) {
      nextIsDraft = false;
      nextIsActive = true;
    } else if (patch.isActive === false) {
      nextIsActive = false;
    }

    if (nextIsActive && nextPrice <= 0) {
      throw new StoreValidationError(
        'Please set a custom price greater than ₹0 before activating this dish on your live Customer QR Menu.',
        400
      );
    }

    if (patch.imageUrl !== undefined) {
      const safeImg = validateSafeImageSource(patch.imageUrl, 'Dish Photo');
      item.imageUrl = safeImg || undefined;
    }

    if (patch.name !== undefined && patch.name.trim()) item.name = patch.name.trim().slice(0, 120);
    if (patch.description !== undefined) item.description = patch.description.trim().slice(0, 400);
    item.priceInr = nextPrice;
    if (patch.dietaryType) item.dietaryType = patch.dietaryType;
    if (typeof patch.isAvailable === 'boolean') {
      item.isAvailable = patch.isAvailable;
    } else if (wasDraft && nextIsActive) {
      // Newly activated draft dish automatically becomes available unless owner opted Sold Out
      item.isAvailable = true;
    }
    if (typeof patch.isPopular === 'boolean') item.isPopular = patch.isPopular;
    if (typeof patch.isTodaysSpecial === 'boolean') item.isTodaysSpecial = patch.isTodaysSpecial;
    if (patch.prepTimeMinutes !== undefined) {
      item.prepTimeMinutes = Math.max(1, Number(patch.prepTimeMinutes));
    }
    if (Array.isArray(patch.variants)) item.variants = patch.variants;
    if (Array.isArray(patch.addons)) item.addons = patch.addons;

    item.isDraft = nextIsDraft;
    item.isActive = nextIsActive;
    item.isPublic = nextIsActive && !nextIsDraft && item.priceInr > 0;
    item.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return item;
  }

  /**
   * Imports one or multiple dishes from the shared Ready-Made Indian Menu Library strictly into
   * the authenticated hotel's own isolated categories & menu items.
   * Imported dishes NEVER carry fixed default prices — they enter as unpublished drafts (priceInr: 0)
   * unless the hotel owner explicitly provides a custom price (> 0) and requests immediate activation.
   */
  public importLibraryDishes(
    authenticatedTenantId: string,
    input: {
      dishIds: string[];
      customPricesByDishId?: Record<string, number>;
      activateImmediately?: boolean;
    }
  ): {
    importedItems: MenuItem[];
    skippedCount: number;
    createdCategories: MenuCategory[];
  } {
    const restaurant = this.data.restaurants[authenticatedTenantId];
    if (!restaurant) throw new StoreValidationError('Hotel not found.', 404);
    this.assertOperationalSubscription(authenticatedTenantId);

    const rawIds = Array.isArray(input.dishIds) ? input.dishIds : [];
    const uniqueDishIds = Array.from(
      new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))
    );
    if (uniqueDishIds.length === 0) {
      throw new StoreValidationError('Select at least one dish from the Ready-Made Menu Library.', 400);
    }
    if (uniqueDishIds.length > 100) {
      throw new StoreValidationError('You can import up to 100 dishes at once.', 400);
    }

    const nowIso = new Date().toISOString();
    const tenantCats = this.data.categories.filter((c) => c.tenantId === authenticatedTenantId);
    const tenantItems = this.data.menuItems.filter((m) => m.tenantId === authenticatedTenantId);
    const catByLowerName = new Map(tenantCats.map((c) => [c.name.trim().toLowerCase(), c]));
    const existingLibraryIds = new Set(
      tenantItems.map((m) => m.libraryDishId).filter((v): v is string => Boolean(v))
    );
    const existingNameKeys = new Set(
      tenantItems.map((m) => `${m.categoryId}::${m.name.trim().toLowerCase()}`)
    );

    const createdCategories: MenuCategory[] = [];
    const importedItems: MenuItem[] = [];
    let skippedCount = 0;

    for (const dishId of uniqueDishIds) {
      const masterDish = getMasterDishById(dishId);
      if (!masterDish) {
        skippedCount += 1;
        continue;
      }
      if (existingLibraryIds.has(masterDish.id)) {
        skippedCount += 1;
        continue;
      }

      const masterCat = MASTER_MENU_CATEGORIES.find((c) => c.id === masterDish.categoryId);
      const catName = masterCat?.name || 'Indian Specials';
      let targetCat = catByLowerName.get(catName.toLowerCase());
      if (!targetCat) {
        targetCat = {
          id: `cat_${crypto.randomBytes(6).toString('hex')}`,
          tenantId: authenticatedTenantId,
          ownerUid: restaurant.ownerUid,
          memberUids: restaurant.memberUids,
          name: catName,
          description: masterCat?.description,
          sortOrder: masterCat?.sortOrder ?? tenantCats.length + createdCategories.length + 1,
          isActive: true,
          isPublic: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        this.data.categories.push(targetCat);
        createdCategories.push(targetCat);
        catByLowerName.set(catName.toLowerCase(), targetCat);
      }

      const nameKey = `${targetCat.id}::${masterDish.name.trim().toLowerCase()}`;
      if (existingNameKeys.has(nameKey)) {
        skippedCount += 1;
        continue;
      }

      const rawCustomPrice = input.customPricesByDishId?.[masterDish.id];
      const parsedPrice =
        rawCustomPrice !== undefined && Number.isFinite(Number(rawCustomPrice))
          ? Math.max(0, Math.round(Number(rawCustomPrice)))
          : 0;
      const shouldActivate = Boolean(input.activateImmediately && parsedPrice > 0);

      const item: MenuItem = {
        id: `item_${crypto.randomBytes(6).toString('hex')}`,
        tenantId: authenticatedTenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        categoryId: targetCat.id,
        name: masterDish.name,
        description: masterDish.description,
        priceInr: parsedPrice,
        dietaryType: masterDish.dietaryType,
        imageUrl: masterDish.imageUrl,
        isAvailable: shouldActivate,
        isActive: shouldActivate,
        isDraft: !shouldActivate,
        isPopular: false,
        isTodaysSpecial: false,
        libraryDishId: masterDish.id,
        isPublic: shouldActivate,
        prepTimeMinutes: masterDish.prepTimeMinutes,
        variants: [],
        addons: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.data.menuItems.push(item);
      importedItems.push(item);
      existingLibraryIds.add(masterDish.id);
      existingNameKeys.add(nameKey);
    }

    if (importedItems.length > 0 || createdCategories.length > 0) {
      this.saveToDisk();
    }
    return { importedItems, skippedCount, createdCategories };
  }

  public deleteMenuItem(authenticatedTenantId: string, itemId: string): void {
    const idx = this.data.menuItems.findIndex((m) => m.id === itemId);
    if (idx === -1) throw new StoreValidationError('Menu item not found.', 404);
    if (this.data.menuItems[idx].tenantId !== authenticatedTenantId) {
      throw new CrossTenantAccessError();
    }
    this.data.menuItems.splice(idx, 1);
    this.saveToDisk();
  }

  public createTable(
    authenticatedTenantId: string,
    input: { tableNumber: string; section?: string; capacity?: number }
  ): { table: DiningTable; qrToken: QrToken } {
    const restaurant = this.data.restaurants[authenticatedTenantId];
    if (!restaurant) throw new StoreValidationError('Hotel not found.', 404);
    this.assertOperationalSubscription(authenticatedTenantId);
    const tableNumber = (input.tableNumber || '').trim();
    if (!tableNumber) throw new StoreValidationError('Table number is required.');

    const nowIso = new Date().toISOString();
    const tableId = `tbl_${crypto.randomBytes(6).toString('hex')}`;
    const tokenId = `qr_${restaurant.slug.replace(/-/g, '').slice(0, 12)}_${tableNumber.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}_${crypto.randomBytes(2).toString('hex')}`;
    const signature = this.signQrToken(authenticatedTenantId, tableId, tokenId);

    const table: DiningTable = {
      id: tableId,
      tenantId: authenticatedTenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      tableNumber: tableNumber.slice(0, 24),
      section: (input.section || 'Main Dining').trim().slice(0, 60),
      capacity: Math.max(1, Math.min(30, Number(input.capacity ?? 4))),
      status: 'Available',
      qrTokenId: tokenId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const qrToken: QrToken = {
      id: tokenId,
      tokenId,
      tenantId: authenticatedTenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      restaurantSlug: restaurant.slug,
      tableId,
      tableNumber: table.tableNumber,
      signature,
      active: true,
      createdAt: nowIso,
    };

    this.data.tables.push(table);
    this.data.qrTokens.push(qrToken);
    this.saveToDisk();
    return { table, qrToken };
  }

  public updateTable(
    authenticatedTenantId: string,
    tableId: string,
    patch: { tableNumber?: string; section?: string; capacity?: number; status?: TableStatus }
  ): DiningTable {
    this.assertOperationalSubscription(authenticatedTenantId);
    const table = this.data.tables.find((t) => t.id === tableId);
    if (!table) throw new StoreValidationError('Table not found.', 404);
    if (table.tenantId !== authenticatedTenantId) throw new CrossTenantAccessError();

    if (patch.tableNumber && patch.tableNumber.trim()) {
      table.tableNumber = patch.tableNumber.trim().slice(0, 24);
      const token = this.data.qrTokens.find((q) => q.tableId === table.id && q.active);
      if (token) token.tableNumber = table.tableNumber;
    }
    if (patch.section !== undefined) table.section = patch.section.trim().slice(0, 60);
    if (patch.capacity !== undefined) {
      table.capacity = Math.max(1, Math.min(30, Number(patch.capacity)));
    }
    if (patch.status) table.status = patch.status;
    table.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return table;
  }

  public deleteTable(authenticatedTenantId: string, tableId: string): void {
    this.assertOperationalSubscription(authenticatedTenantId);
    const idx = this.data.tables.findIndex((t) => t.id === tableId);
    if (idx === -1) throw new StoreValidationError('Table not found.', 404);
    if (this.data.tables[idx].tenantId !== authenticatedTenantId) throw new CrossTenantAccessError();
    this.data.tables.splice(idx, 1);
    this.data.qrTokens = this.data.qrTokens.filter((q) => q.tableId !== tableId);
    this.saveToDisk();
  }

  public createStaffOrder(
    authenticatedTenantId: string,
    input: {
      tableId: string;
      customerName?: string;
      notes?: string;
      orderSource?: 'waiter' | 'owner';
      requestedItems: RequestedOrderItemInput[];
    }
  ): OrderRecord {
    const restaurant = this.data.restaurants[authenticatedTenantId];
    if (!restaurant) throw new StoreValidationError('Hotel not found.', 404);
    this.assertOperationalSubscription(authenticatedTenantId);
    const table = this.data.tables.find((t) => t.id === input.tableId);
    if (!table || table.tenantId !== authenticatedTenantId) {
      throw new CrossTenantAccessError('Selected table does not belong to your hotel.');
    }

    const catalog = this.data.menuItems.filter(
      (m) => m.tenantId === authenticatedTenantId && !m.isDraft && m.isActive !== false && m.priceInr > 0
    );
    const calc = calculateValidatedOrderTotals(input.requestedItems || [], catalog, {
      cgstPct: restaurant.cgstPct,
      sgstPct: restaurant.sgstPct,
      serviceChargePct: restaurant.serviceChargePct,
    });
    if (!calc.valid) {
      throw new StoreValidationError(calc.error || 'Order validation failed.', 422);
    }

    const nowIso = new Date().toISOString();
    const orderNumber = `ORD-${Date.now().toString(36).toUpperCase().slice(-5)}`;
    const order: OrderRecord = {
      id: `ord_${crypto.randomBytes(6).toString('hex')}`,
      orderNumber,
      tenantId: authenticatedTenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      tableId: table.id,
      tableNumber: table.tableNumber,
      qrTokenId: table.qrTokenId,
      idempotencyKey: `staff_${crypto.randomBytes(6).toString('hex')}`,
      orderSource: input.orderSource === 'waiter' ? 'waiter' : 'owner',
      status: 'Accepted',
      paymentStatus: 'Unpaid',
      paymentMethod: 'Unassigned',
      customerName: (input.customerName || `Table ${table.tableNumber} Guest`).trim().slice(0, 80),
      notes: (input.notes || '').trim().slice(0, 300) || undefined,
      itemsSummary: calc.itemsSummary,
      subtotalInr: calc.subtotalInr,
      discountInr: calc.discountInr,
      cgstInr: calc.cgstInr,
      sgstInr: calc.sgstInr,
      serviceChargeInr: calc.serviceChargeInr,
      totalInr: calc.totalInr,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    table.status = 'Occupied';
    table.activeOrderId = order.id;
    table.updatedAt = nowIso;
    this.data.orders.unshift(order);
    this.saveToDisk();
    return order;
  }

  public updateOrder(
    authenticatedTenantId: string,
    orderId: string,
    patch: {
      status?: OrderStatus;
      paymentStatus?: OrderPaymentStatus;
      paymentMethod?: OrderPaymentMethod;
      paymentReference?: string;
    }
  ): OrderRecord {
    this.assertOperationalSubscription(authenticatedTenantId);
    const order = this.data.orders.find((o) => o.id === orderId);
    if (!order) throw new StoreValidationError('Order not found.', 404);
    if (order.tenantId !== authenticatedTenantId) throw new CrossTenantAccessError();

    const nowIso = new Date().toISOString();
    if (patch.status && patch.status !== order.status) {
      const transition = canTransitionOrderStatus('hotel_owner', order.status, patch.status);
      if (!transition.allowed) {
        throw new StoreValidationError(
          transition.reason || `Cannot transition order from ${order.status} to ${patch.status}.`,
          400
        );
      }
      order.status = patch.status;
    }
    if (patch.paymentStatus) order.paymentStatus = patch.paymentStatus;
    if (patch.paymentMethod) order.paymentMethod = patch.paymentMethod;
    if (patch.paymentReference !== undefined) {
      order.paymentReference = patch.paymentReference.trim().slice(0, 80) || undefined;
    }
    order.updatedAt = nowIso;

    // Sync any linked Final Bill payment status
    const linkedBill = this.data.bills.find(
      (b) => b.tenantId === authenticatedTenantId && b.orderId === order.id
    );
    if (linkedBill) {
      if (patch.paymentStatus === 'Paid') {
        linkedBill.paymentStatus = 'Paid';
        linkedBill.paidAtIso = linkedBill.paidAtIso || nowIso;
      } else if (patch.paymentStatus === 'Pending') {
        linkedBill.paymentStatus = 'Pending Verification';
      } else if (patch.paymentStatus === 'Refunded') {
        linkedBill.paymentStatus = 'Refunded';
      } else if (patch.paymentStatus === 'Unpaid') {
        linkedBill.paymentStatus = 'Unpaid';
      }
      if (patch.paymentMethod) linkedBill.paymentMethod = patch.paymentMethod;
      if (patch.paymentReference !== undefined) {
        linkedBill.paymentReference = order.paymentReference;
      }
      linkedBill.updatedAtIso = nowIso;
    }

    // Record payment settlement if marked Paid
    if (patch.paymentStatus === 'Paid') {
      const existingPay = this.data.payments.find(
        (p) => p.tenantId === authenticatedTenantId && p.referenceId === order.id
      );
      if (!existingPay) {
        this.data.payments.unshift({
          id: `pay_${crypto.randomBytes(6).toString('hex')}`,
          tenantId: authenticatedTenantId,
          ownerUid: order.ownerUid,
          memberUids: order.memberUids,
          paymentType: 'order',
          referenceId: order.id,
          amountInr: order.totalInr,
          method:
            order.paymentMethod && order.paymentMethod !== 'Unassigned'
              ? order.paymentMethod
              : 'Cash',
          gatewayProvider: 'manual',
          gatewayReference: order.paymentReference,
          status: 'Paid',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    // Free table on Completed/Cancelled
    if (order.status === 'Completed' || order.status === 'Cancelled' || order.status === 'Rejected') {
      const tbl = this.data.tables.find(
        (t) => t.id === order.tableId && t.tenantId === authenticatedTenantId
      );
      if (tbl && tbl.activeOrderId === order.id) {
        tbl.status = 'Available';
        tbl.activeOrderId = undefined;
        tbl.updatedAt = nowIso;
      }
    }

    this.saveToDisk();
    return order;
  }

  /**
   * Generates a unique immutable Final Bill for an order strictly within the authenticated hotel.
   * Idempotent: if a final bill already exists for this order, returns it without duplicating.
   */
  public generateFinalBill(
    authenticatedTenantId: string,
    orderId: string
  ): { bill: BillRecord; order: OrderRecord; alreadyGenerated: boolean } {
    this.assertOperationalSubscription(authenticatedTenantId);
    const restaurant = this.data.restaurants[authenticatedTenantId];
    if (!restaurant) throw new StoreValidationError('Hotel not found.', 404);
    const settings = this.data.settings[authenticatedTenantId];
    const order = this.data.orders.find((o) => o.id === orderId);
    if (!order) throw new StoreValidationError('Order not found.', 404);
    if (order.tenantId !== authenticatedTenantId) throw new CrossTenantAccessError();
    if (order.status === 'Cancelled' || order.status === 'Rejected') {
      throw new StoreValidationError(
        `Cannot generate a final bill for a ${order.status.toLowerCase()} order.`,
        400
      );
    }

    const existing = this.data.bills.find(
      (b) => b.tenantId === authenticatedTenantId && b.orderId === order.id
    );
    if (existing) {
      return { bill: existing, order, alreadyGenerated: true };
    }

    const nowIso = new Date().toISOString();
    const year = new Date().getFullYear();
    const prefix = (settings?.invoicePrefix || buildInvoicePrefix(restaurant.name)).toUpperCase();
    const tenantBillCount =
      this.data.bills.filter((b) => b.tenantId === authenticatedTenantId).length + 1;
    const seq = String(tenantBillCount).padStart(4, '0');
    const billNumber = `BILL-${prefix}-${year}-${seq}`;

    const initialPaymentStatus: BillRecord['paymentStatus'] =
      order.paymentStatus === 'Paid'
        ? 'Paid'
        : order.paymentStatus === 'Pending'
        ? 'Pending Verification'
        : order.paymentStatus === 'Refunded'
        ? 'Refunded'
        : 'Unpaid';

    const bill: BillRecord = {
      id: `bill_${crypto.randomBytes(6).toString('hex')}`,
      billNumber,
      tenantId: authenticatedTenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      orderId: order.id,
      orderNumber: order.orderNumber,
      tableId: order.tableId,
      tableNumber: order.tableNumber,
      restaurantName: restaurant.name,
      restaurantAddress: restaurant.address,
      restaurantCity: restaurant.city,
      restaurantPhone: restaurant.phone,
      restaurantGstin: settings?.gstin || restaurant.gstin,
      customerName: order.customerName,
      items: order.itemsSummary.map((line) => ({ ...line, addonNames: [...line.addonNames] })),
      subtotalInr: order.subtotalInr,
      discountInr: order.discountInr,
      cgstPct: restaurant.cgstPct,
      sgstPct: restaurant.sgstPct,
      serviceChargePct: restaurant.serviceChargePct,
      cgstInr: order.cgstInr,
      sgstInr: order.sgstInr,
      serviceChargeInr: order.serviceChargeInr,
      grandTotalInr: order.totalInr,
      paymentStatus: initialPaymentStatus,
      paymentMethod: order.paymentMethod,
      upiIdSnapshot: settings?.upiId || restaurant.upiId,
      upiQrImageUrlSnapshot: settings?.upiQrImageUrl || restaurant.upiQrImageUrl,
      paymentReference: order.paymentReference,
      paidAtIso: initialPaymentStatus === 'Paid' ? nowIso : undefined,
      generatedAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    order.billId = bill.id;
    order.billNumber = bill.billNumber;
    order.billGeneratedAtIso = nowIso;
    order.updatedAt = nowIso;

    this.data.bills.unshift(bill);
    this.saveToDisk();
    return { bill, order, alreadyGenerated: false };
  }

  /**
   * Authorized Hotel Owner/Staff manually confirms payment for a generated Final Bill.
   * Only this verified action (or a verified gateway webhook) marks a bill Paid.
   */
  public confirmBillPayment(
    authenticatedTenantId: string,
    billId: string,
    input: {
      paymentMethod?: OrderPaymentMethod;
      paymentReference?: string;
      completeOrder?: boolean;
      verifiedBy?: string;
    }
  ): { bill: BillRecord; order: OrderRecord } {
    this.assertOperationalSubscription(authenticatedTenantId);
    const bill = this.data.bills.find((b) => b.id === billId);
    if (!bill) throw new StoreValidationError('Bill not found.', 404);
    if (bill.tenantId !== authenticatedTenantId) throw new CrossTenantAccessError();

    const order = this.data.orders.find(
      (o) => o.id === bill.orderId && o.tenantId === authenticatedTenantId
    );
    if (!order) throw new StoreValidationError('Linked order not found.', 404);

    const nowIso = new Date().toISOString();
    const method: OrderPaymentMethod =
      input.paymentMethod && input.paymentMethod !== 'Unassigned'
        ? input.paymentMethod
        : bill.paymentMethod && bill.paymentMethod !== 'Unassigned'
        ? bill.paymentMethod
        : bill.customerSubmittedUtr
        ? 'UPI'
        : 'Cash';
    const ref =
      (input.paymentReference || bill.customerSubmittedUtr || bill.paymentReference || '')
        .trim()
        .slice(0, 80) || undefined;

    bill.paymentStatus = 'Paid';
    bill.paymentMethod = method;
    bill.paymentReference = ref;
    bill.paidAtIso = nowIso;
    bill.verifiedBy = (input.verifiedBy || 'hotel_owner').trim().slice(0, 80);
    bill.updatedAtIso = nowIso;

    order.paymentStatus = 'Paid';
    order.paymentMethod = method;
    order.paymentReference = ref;
    if (input.completeOrder !== false && order.status !== 'Completed' && order.status !== 'Cancelled' && order.status !== 'Rejected') {
      order.status = 'Completed';
    }
    order.updatedAt = nowIso;

    const existingPay = this.data.payments.find(
      (p) => p.tenantId === authenticatedTenantId && p.referenceId === order.id
    );
    if (!existingPay) {
      this.data.payments.unshift({
        id: `pay_${crypto.randomBytes(6).toString('hex')}`,
        tenantId: authenticatedTenantId,
        ownerUid: order.ownerUid,
        memberUids: order.memberUids,
        paymentType: 'order',
        referenceId: order.id,
        amountInr: bill.grandTotalInr,
        method,
        gatewayProvider: 'manual',
        gatewayReference: ref,
        status: 'Paid',
        notes: `Bill ${bill.billNumber} settled (${method}).`,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    if (order.status === 'Completed') {
      const tbl = this.data.tables.find(
        (t) => t.id === order.tableId && t.tenantId === authenticatedTenantId
      );
      if (tbl && tbl.activeOrderId === order.id) {
        tbl.status = 'Available';
        tbl.activeOrderId = undefined;
        tbl.updatedAt = nowIso;
      }
    }

    this.saveToDisk();
    return { bill, order };
  }

  public updateWaiterCall(
    authenticatedTenantId: string,
    callId: string,
    status: WaiterCallStatus
  ): WaiterCall {
    this.assertOperationalSubscription(authenticatedTenantId);
    const restaurant = this.data.restaurants[authenticatedTenantId];
    const sub = this.data.subscriptions[authenticatedTenantId];
    const effectivePlanId = (sub?.planId || restaurant?.planId || 'starter') as PlanId;
    if (!hasPlanFeature(effectivePlanId, 'waiter_calls')) {
      throw new StoreValidationError(
        'Waiter Panel & Live Table Calls requires the Starter plan or higher.',
        403
      );
    }
    const call = this.data.waiterCalls.find((w) => w.id === callId);
    if (!call) throw new StoreValidationError('Waiter call not found.', 404);
    if (call.tenantId !== authenticatedTenantId) throw new CrossTenantAccessError();
    call.status = status;
    call.updatedAt = new Date().toISOString();
    this.saveToDisk();
    return call;
  }

  public createStaffMember(
    authenticatedTenantId: string,
    input: { name: string; email: string; phone?: string; role: StaffMember['role'] }
  ): StaffMember {
    this.assertOperationalSubscription(authenticatedTenantId);
    const restaurant = this.data.restaurants[authenticatedTenantId];
    if (!restaurant) throw new StoreValidationError('Hotel not found.', 404);
    const name = (input.name || '').trim();
    const email = (input.email || '').trim().toLowerCase();
    if (name.length < 2 || !email.includes('@')) {
      throw new StoreValidationError('Valid staff name and email are required.');
    }
    const nowIso = new Date().toISOString();
    const member: StaffMember = {
      id: `stf_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: authenticatedTenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      name: name.slice(0, 80),
      email: email.slice(0, 140),
      phone: (input.phone || '').trim().slice(0, 24) || undefined,
      role: input.role || 'waiter',
      status: 'active',
      assignedTableNumbers: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.data.staff.push(member);
    this.saveToDisk();
    return member;
  }

  public deleteStaffMember(authenticatedTenantId: string, staffId: string): void {
    this.assertOperationalSubscription(authenticatedTenantId);
    const idx = this.data.staff.findIndex((s) => s.id === staffId);
    if (idx === -1) throw new StoreValidationError('Staff member not found.', 404);
    if (this.data.staff[idx].tenantId !== authenticatedTenantId) throw new CrossTenantAccessError();
    this.data.staff.splice(idx, 1);
    this.saveToDisk();
  }

  public updateTenantSettings(
    authenticatedTenantId: string,
    patch: Partial<RestaurantSettings> & { openingHours?: string; phone?: string; address?: string }
  ): { restaurant: Restaurant; settings: RestaurantSettings } {
    this.assertOperationalSubscription(authenticatedTenantId);
    const restaurant = this.data.restaurants[authenticatedTenantId];
    const settings = this.data.settings[authenticatedTenantId];
    if (!restaurant || !settings) throw new StoreValidationError('Hotel settings not found.', 404);
    const nowIso = new Date().toISOString();

    if (patch.gstin !== undefined) {
      settings.gstin = patch.gstin.trim().toUpperCase().slice(0, 20) || undefined;
      restaurant.gstin = settings.gstin;
    }
    if (patch.invoicePrefix && patch.invoicePrefix.trim()) {
      settings.invoicePrefix = patch.invoicePrefix.trim().toUpperCase().slice(0, 12);
    }
    if (patch.cgstPct !== undefined && Number.isFinite(Number(patch.cgstPct))) {
      settings.cgstPct = Math.max(0, Math.min(18, Number(patch.cgstPct)));
      restaurant.cgstPct = settings.cgstPct;
    }
    if (patch.sgstPct !== undefined && Number.isFinite(Number(patch.sgstPct))) {
      settings.sgstPct = Math.max(0, Math.min(18, Number(patch.sgstPct)));
      restaurant.sgstPct = settings.sgstPct;
    }
    if (patch.serviceChargePct !== undefined && Number.isFinite(Number(patch.serviceChargePct))) {
      settings.serviceChargePct = Math.max(0, Math.min(20, Number(patch.serviceChargePct)));
      restaurant.serviceChargePct = settings.serviceChargePct;
    }
    if (patch.upiId !== undefined) {
      const upiCheck = validateUpiId(patch.upiId);
      if (!upiCheck.valid) {
        throw new StoreValidationError(upiCheck.error || 'Invalid UPI ID format.', 400);
      }
      settings.upiId = upiCheck.normalized;
      restaurant.upiId = upiCheck.normalized;
    }
    if (patch.upiQrImageUrl !== undefined) {
      const qrCheck = validateSafeImageDataUrl(patch.upiQrImageUrl, 2 * 1024 * 1024);
      if (!qrCheck.valid) {
        throw new StoreValidationError(qrCheck.error || 'Invalid UPI QR image.', 400);
      }
      settings.upiQrImageUrl = qrCheck.normalized;
      restaurant.upiQrImageUrl = qrCheck.normalized;
    }
    if (typeof patch.wifiEnabled === 'boolean') {
      settings.wifiEnabled = patch.wifiEnabled;
      restaurant.wifiEnabled = patch.wifiEnabled;
    }
    if (patch.wifiSsid !== undefined) {
      settings.wifiSsid = patch.wifiSsid.trim().slice(0, 80) || undefined;
      restaurant.wifiSsid = settings.wifiSsid;
    }
    if (patch.wifiPassword !== undefined) {
      settings.wifiPassword = patch.wifiPassword.trim().slice(0, 80) || undefined;
      restaurant.wifiPassword = settings.wifiPassword;
    }
    if (patch.googleMapsUrl !== undefined) {
      const mapsCheck = validateExternalHttpUrl(patch.googleMapsUrl, 'google_maps');
      if (!mapsCheck.valid) {
        throw new StoreValidationError(mapsCheck.error || 'Invalid Google Maps link.', 400);
      }
      settings.googleMapsUrl = mapsCheck.normalizedUrl;
      restaurant.googleMapsUrl = mapsCheck.normalizedUrl;
    }
    if (patch.googleReviewUrl !== undefined) {
      const reviewCheck = validateExternalHttpUrl(patch.googleReviewUrl, 'google_review');
      if (!reviewCheck.valid) {
        throw new StoreValidationError(reviewCheck.error || 'Invalid Google Review link.', 400);
      }
      settings.googleReviewUrl = reviewCheck.normalizedUrl;
      restaurant.googleReviewUrl = reviewCheck.normalizedUrl;
    }
    if (patch.openingHours !== undefined && patch.openingHours.trim()) {
      restaurant.openingHours = patch.openingHours.trim().slice(0, 120);
    }
    if (patch.phone !== undefined && patch.phone.trim()) {
      restaurant.phone = patch.phone.trim().slice(0, 24);
    }
    if (patch.address !== undefined && patch.address.trim()) {
      restaurant.address = patch.address.trim().slice(0, 240);
    }
    settings.updatedAt = nowIso;
    restaurant.updatedAt = nowIso;
    this.saveToDisk();
    return { restaurant, settings };
  }

  // ---------------------------------------------------------------------------
  // PUBLIC QR MENU & CUSTOMER ORDERING (DERIVES TENANT STRICTLY FROM QR TOKEN)
  // ---------------------------------------------------------------------------
  private resolveValidatedQrToken(
    rawTokenId: string | undefined,
    rawRestaurantSlug?: string | undefined
  ): { token: QrToken; restaurant: Restaurant; table: DiningTable } {
    const tokenId = (rawTokenId || '').trim();
    if (!tokenId || !/^[a-zA-Z0-9_-]{2,128}$/.test(tokenId)) {
      throw new StoreValidationError('Invalid or expired table QR token.', 404);
    }

    const token = this.data.qrTokens.find((q) => q.tokenId === tokenId && q.active);
    if (!token) {
      throw new StoreValidationError('Invalid or expired table QR token.', 404);
    }

    // Derive tenantId EXCLUSIVELY from the validated QR token on the backend
    const restaurant = this.data.restaurants[token.tenantId];
    if (!restaurant) {
      throw new StoreValidationError('Invalid or expired table QR token.', 404);
    }

    // Verify requested restaurant slug matches the token's actual restaurant (blocks cross-hotel misuse)
    const cleanSlug = (rawRestaurantSlug || '').trim().toLowerCase();
    if (cleanSlug && restaurant.slug.toLowerCase() !== cleanSlug) {
      throw new StoreValidationError(
        'This table QR code belongs to a different restaurant. Please scan the QR code on your table.',
        403
      );
    }

    // Verify table still exists, belongs to the same restaurant, and is bound to this exact permanent token
    const table = this.data.tables.find(
      (t) =>
        t.id === token.tableId &&
        t.tenantId === restaurant.tenantId &&
        t.qrTokenId === token.tokenId
    );
    if (!table) {
      throw new StoreValidationError('Invalid or expired table QR token.', 404);
    }

    return { token, restaurant, table };
  }

  /**
   * Opt-in startup bootstrap for the showcase demo restaurant
   * (`/menu/jk-multiservices-demo/qr_jkmultiserv_01_ejo5`).
   * Never overwrites or modifies an existing restaurant, menu, table, or QR token.
   */
  public ensureDemoShowcaseHotel(): { created: boolean; tenantId: string } {
    const existingBySlug = Object.values(this.data.restaurants).find(
      (r) => r.slug.toLowerCase() === 'jk-multiservices-demo'
    );
    const existingByToken = this.data.qrTokens.find(
      (q) => q.tokenId === 'qr_jkmultiserv_01_ejo5'
    );
    if (existingBySlug || existingByToken) {
      return {
        created: false,
        tenantId: existingBySlug?.tenantId || existingByToken?.tenantId || 'tenant_jk_multiservices_demo',
      };
    }

    const nowIso = new Date().toISOString();
    const tenantId = 'tenant_jk_multiservices_demo';
    const ownerUid = `owner_${tenantId}`;
    const slug = 'jk-multiservices-demo';
    const plan = getPlanDefinition('premium');
    const loginId = this.generateUniqueLoginId('JK Multiservices Demo', 'jkdemo');

    const restaurant: Restaurant = {
      id: tenantId,
      tenantId,
      name: 'JK Multiservices Demo',
      slug,
      businessType: 'Restaurant',
      foodType: 'both',
      address: 'FC Road, Shivajinagar, Pune, Maharashtra 411004',
      city: 'Pune',
      phone: '+91 98220 11223',
      email: 'demo@jkmultiservices.in',
      ownerName: 'JK Hospitality Demo',
      loginId,
      openingHours: '11:00 AM – 11:30 PM IST',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      status: 'active',
      planId: plan.id,
      ownerUid,
      memberUids: [ownerUid],
      cgstPct: 2.5,
      sgstPct: 2.5,
      serviceChargePct: 0,
      wifiEnabled: true,
      wifiSsid: 'JK_DineOS_Guest',
      wifiPassword: 'DineOS2026',
      approvedAtIso: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const { salt, hash } = hashPasswordScrypt(
      (process.env.DINEOS_DEMO_OWNER_PASSWORD || '').trim() || `JkDemo@${crypto.randomBytes(8).toString('hex')}`
    );

    this.data.restaurants[tenantId] = restaurant;
    this.data.credentials[tenantId] = {
      loginId,
      tenantId,
      ownerName: restaurant.ownerName || 'JK Hospitality Demo',
      email: restaurant.email || 'demo@jkmultiservices.in',
      phone: restaurant.phone,
      passwordSalt: salt,
      passwordHash: hash,
      mustChangePassword: false,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    this.data.subscriptions[tenantId] = {
      id: `sub_${tenantId}`,
      tenantId,
      ownerUid,
      memberUids: [ownerUid],
      planId: plan.id,
      planName: plan.name,
      monthlyAmountInr: plan.monthlyPriceInr,
      durationDays: 365,
      status: 'active',
      startDateIso: nowIso,
      expiryDateIso: new Date(Date.now() + 365 * 86_400_000).toISOString(),
      renewalStatus: 'manual',
      gatewayProvider: 'manual',
      approvedAtIso: nowIso,
      approvedByUid: 'system_demo_seed',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.data.settings[tenantId] = {
      id: tenantId,
      tenantId,
      ownerUid,
      memberUids: [ownerUid],
      invoicePrefix: buildInvoicePrefix(restaurant.name),
      cgstPct: restaurant.cgstPct,
      sgstPct: restaurant.sgstPct,
      serviceChargePct: restaurant.serviceChargePct,
      autoAcceptOrders: false,
      allowWaiterCalls: true,
      wifiEnabled: true,
      wifiSsid: restaurant.wifiSsid,
      wifiPassword: restaurant.wifiPassword,
      updatedAt: nowIso,
    };

    // Permanent QR tables (preserving exact public demo URL token qr_jkmultiserv_01_ejo5)
    const demoTables: Array<{ id: string; tokenId: string; tableNumber: string; section: string; capacity: number }> = [
      {
        id: 'tbl_jkmultiserv_01',
        tokenId: 'qr_jkmultiserv_01_ejo5',
        tableNumber: 'T1',
        section: 'Main Dining',
        capacity: 4,
      },
      {
        id: 'tbl_jkmultiserv_02',
        tokenId: 'qr_jkmultiserv_02_demo',
        tableNumber: 'T2',
        section: 'Main Dining',
        capacity: 4,
      },
      {
        id: 'tbl_jkmultiserv_03',
        tokenId: 'qr_jkmultiserv_03_demo',
        tableNumber: 'T3',
        section: 'Family Lounge',
        capacity: 6,
      },
    ];

    for (const def of demoTables) {
      this.data.tables.push({
        id: def.id,
        tenantId,
        ownerUid,
        memberUids: [ownerUid],
        tableNumber: def.tableNumber,
        section: def.section,
        capacity: def.capacity,
        status: 'Available',
        qrTokenId: def.tokenId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      this.data.qrTokens.push({
        id: def.tokenId,
        tokenId: def.tokenId,
        tenantId,
        ownerUid,
        memberUids: [ownerUid],
        restaurantSlug: slug,
        tableId: def.id,
        tableNumber: def.tableNumber,
        signature: this.signQrToken(tenantId, def.id, def.tokenId),
        active: true,
        createdAt: nowIso,
      });
    }

    // Curated active Indian menu items with local food photos & prices from the master library
    const demoDishPricing: Array<{ dishId: string; priceInr: number; isPopular?: boolean; isTodaysSpecial?: boolean }> = [
      { dishId: 'misal-pav', priceInr: 140, isPopular: true, isTodaysSpecial: true },
      { dishId: 'paneer-tikka-masala', priceInr: 320, isPopular: true },
      { dishId: 'paneer-butter-masala', priceInr: 310, isPopular: true },
      { dishId: 'dal-tadka', priceInr: 210 },
      { dishId: 'chicken-tandoori', priceInr: 380, isPopular: true, isTodaysSpecial: true },
      { dishId: 'chicken-kolhapuri', priceInr: 360, isPopular: true },
      { dishId: 'chicken-biryani', priceInr: 340, isPopular: true },
      { dishId: 'butter-naan', priceInr: 65 },
      { dishId: 'jeera-rice', priceInr: 160 },
      { dishId: 'gulab-jamun', priceInr: 95 },
    ];

    const categoryMap = new Map<string, string>();
    for (const entry of demoDishPricing) {
      const master = getMasterDishById(entry.dishId);
      if (!master) continue;
      let categoryId = categoryMap.get(master.categoryId);
      if (!categoryId) {
        const catMeta = MASTER_MENU_CATEGORIES.find((c) => c.id === master.categoryId);
        categoryId = `cat_jk_${master.categoryId}`;
        categoryMap.set(master.categoryId, categoryId);
        this.data.categories.push({
          id: categoryId,
          tenantId,
          ownerUid,
          memberUids: [ownerUid],
          name: catMeta?.name || 'Specials',
          description: catMeta?.description || '',
          sortOrder: catMeta?.sortOrder ?? 99,
          isActive: true,
          isPublic: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      this.data.menuItems.push({
        id: `item_jk_${master.id}`,
        tenantId,
        ownerUid,
        memberUids: [ownerUid],
        categoryId,
        name: master.name,
        description: master.description,
        priceInr: entry.priceInr,
        dietaryType: master.dietaryType,
        imageUrl: master.imageUrl,
        libraryDishId: master.id,
        isAvailable: true,
        isPopular: Boolean(entry.isPopular),
        isTodaysSpecial: Boolean(entry.isTodaysSpecial),
        isDraft: false,
        isActive: true,
        prepTimeMinutes: master.prepTimeMinutes,
        variants: [],
        addons: [],
        isPublic: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    this.saveToDisk();
    return { created: true, tenantId };
  }

  public getPublicMenu(slugRaw: string, tokenIdRaw?: string): {
    restaurant: Restaurant;
    qrToken: QrToken | null;
    categories: MenuCategory[];
    menuItems: MenuItem[];
  } | null {
    const slug = (slugRaw || '').trim().toLowerCase();
    const restaurant = Object.values(this.data.restaurants).find(
      (r) => r.slug.toLowerCase() === slug
    );
    if (!restaurant) return null;

    if (restaurant.status !== 'active' && restaurant.status !== 'trial') {
      throw new StoreValidationError('This restaurant menu is currently unavailable.', 403);
    }
    this.assertOperationalSubscription(restaurant.tenantId);

    const settings = this.data.settings[restaurant.tenantId];
    const safePublicRestaurant: Restaurant = {
      ...restaurant,
      upiId: settings?.upiId || restaurant.upiId,
      upiQrImageUrl: settings?.upiQrImageUrl || restaurant.upiQrImageUrl,
      googleMapsUrl: settings?.googleMapsUrl || restaurant.googleMapsUrl,
      googleReviewUrl: settings?.googleReviewUrl || restaurant.googleReviewUrl,
    };

    let qrToken: QrToken | null = null;
    if (tokenIdRaw) {
      const cleanTokenId = tokenIdRaw.trim();
      const found = this.data.qrTokens.find((q) => q.tokenId === cleanTokenId && q.active);
      if (!found) {
        throw new StoreValidationError(
          'Invalid or expired table QR token for this restaurant. Please scan the QR code on your table again.',
          404
        );
      }
      if (found.tenantId !== restaurant.tenantId) {
        throw new StoreValidationError(
          'This table QR code belongs to a different restaurant. Please scan the QR code on your table.',
          403
        );
      }
      const table = this.data.tables.find(
        (t) =>
          t.id === found.tableId &&
          t.tenantId === restaurant.tenantId &&
          t.qrTokenId === found.tokenId
      );
      if (!table) {
        throw new StoreValidationError(
          'Invalid or expired table QR token for this restaurant. Please scan the QR code on your table again.',
          404
        );
      }
      qrToken = {
        ...found,
        restaurantSlug: restaurant.slug,
        tableNumber: table.tableNumber,
      };
    }

    const menuItems = this.data.menuItems
      .filter(
        (m) =>
          m.tenantId === restaurant.tenantId &&
          m.isPublic &&
          !m.isDraft &&
          m.isActive !== false &&
          m.priceInr > 0
      )
      .sort((a, b) => a.name.localeCompare(b.name));
    const publishedCategoryIds = new Set(menuItems.map((m) => m.categoryId));
    const categories = this.data.categories
      .filter(
        (c) =>
          c.tenantId === restaurant.tenantId &&
          c.isActive &&
          c.isPublic &&
          publishedCategoryIds.has(c.id)
      )
      .sort((a, b) => a.sortOrder - b.sortOrder);

    return { restaurant: safePublicRestaurant, qrToken, categories, menuItems };
  }

  public createPublicQrOrder(input: {
    tokenId?: string;
    tableToken?: string;
    restaurantSlug?: string;
    customerName?: string;
    customerSessionId?: string;
    notes?: string;
    idempotencyKey?: string;
    requestedItems: RequestedOrderItemInput[];
  }): OrderRecord {
    const rawTokenId = (input.tokenId || input.tableToken || '').trim();
    const { token, restaurant, table } = this.resolveValidatedQrToken(
      rawTokenId,
      input.restaurantSlug
    );

    // Tenant ID & Table ID derived EXCLUSIVELY from verified QR token on server
    const tenantId = restaurant.tenantId;
    if (restaurant.status !== 'active' && restaurant.status !== 'trial') {
      throw new StoreValidationError('Restaurant is not accepting online orders right now.', 403);
    }
    this.assertOperationalSubscription(tenantId);

    const rawCustomerSessionId = (input.customerSessionId || '').trim();
    const cleanCustomerSessionId =
      rawCustomerSessionId && /^[a-zA-Z0-9_-]{8,64}$/.test(rawCustomerSessionId)
        ? rawCustomerSessionId
        : undefined;

    // Idempotency protection scoped strictly to (tenantId, tokenId, idempotencyKey)
    // Prevents accidental duplicate order submissions without leaking orders across devices
    const cleanIdempotencyKey = (input.idempotencyKey || '').trim().slice(0, 64);
    if (cleanIdempotencyKey) {
      const existingOrder = this.data.orders.find(
        (o) =>
          o.tenantId === tenantId &&
          o.qrTokenId === token.tokenId &&
          o.idempotencyKey === cleanIdempotencyKey
      );
      if (existingOrder) {
        if (
          existingOrder.customerSessionId &&
          cleanCustomerSessionId &&
          existingOrder.customerSessionId !== cleanCustomerSessionId
        ) {
          throw new StoreValidationError(
            'This order request key belongs to a different customer session.',
            409
          );
        }
        if (!existingOrder.customerOrderRef) {
          existingOrder.customerOrderRef = `ordref_${crypto.randomBytes(16).toString('hex')}`;
          this.saveToDisk();
        }
        return existingOrder;
      }
    }

    // Re-validate dish availability and current live prices strictly from backend database
    const catalog = this.data.menuItems.filter(
      (m) =>
        m.tenantId === tenantId &&
        m.isPublic &&
        !m.isDraft &&
        m.isActive !== false &&
        m.priceInr > 0
    );
    const calc = calculateValidatedOrderTotals(input.requestedItems || [], catalog, {
      cgstPct: restaurant.cgstPct,
      sgstPct: restaurant.sgstPct,
      serviceChargePct: restaurant.serviceChargePct,
    });
    if (!calc.valid) {
      throw new StoreValidationError(calc.error || 'Order validation failed.', 422);
    }

    const nowIso = new Date().toISOString();
    const order: OrderRecord = {
      id: `ord_${crypto.randomBytes(6).toString('hex')}`,
      orderNumber: `QR-${Date.now().toString(36).toUpperCase().slice(-5)}`,
      tenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      tableId: table.id,
      tableNumber: table.tableNumber,
      qrTokenId: token.tokenId,
      // Cryptographically random per-order reference kept strictly separate from tableToken & customerSessionId
      customerOrderRef: `ordref_${crypto.randomBytes(16).toString('hex')}`,
      ...(cleanCustomerSessionId ? { customerSessionId: cleanCustomerSessionId } : {}),
      idempotencyKey: cleanIdempotencyKey || `qr_${crypto.randomBytes(6).toString('hex')}`,
      orderSource: 'qr',
      status: 'Pending',
      paymentStatus: 'Unpaid',
      paymentMethod: 'Unassigned',
      customerName: (input.customerName || `Table ${table.tableNumber} Guest`).trim().slice(0, 80),
      notes: (input.notes || '').trim().slice(0, 300) || undefined,
      itemsSummary: calc.itemsSummary,
      subtotalInr: calc.subtotalInr,
      discountInr: calc.discountInr,
      cgstInr: calc.cgstInr,
      sgstInr: calc.sgstInr,
      serviceChargeInr: calc.serviceChargeInr,
      totalInr: calc.totalInr,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    table.status = 'Occupied';
    table.activeOrderId = order.id;
    table.updatedAt = nowIso;

    this.data.orders.unshift(order);
    this.saveToDisk();
    return order;
  }

  public getPublicOrderStatus(
    orderId: string,
    tokenId: string,
    orderReference?: string
  ): OrderRecord | null {
    const cleanTokenId = (tokenId || '').trim();
    const token = this.data.qrTokens.find((q) => q.tokenId === cleanTokenId && q.active);
    if (!token) return null;
    const table = this.data.tables.find(
      (t) => t.id === token.tableId && t.tenantId === token.tenantId && t.qrTokenId === token.tokenId
    );
    if (!table) return null;
    const order = this.data.orders.find(
      (o) => o.id === orderId && o.tenantId === token.tenantId && o.qrTokenId === token.tokenId
    );
    if (!order) return null;

    // Never allow table QR token alone to act as customer identity: require matching private orderReference
    if (order.customerOrderRef) {
      const providedRef = (orderReference || '').trim();
      const expectedBuf = Buffer.from(order.customerOrderRef, 'utf8');
      const providedBuf = Buffer.from(providedRef, 'utf8');
      if (
        !providedRef ||
        expectedBuf.length !== providedBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, providedBuf)
      ) {
        return null;
      }
    }

    // Omit internal private reference fields on public status reads
    const { customerOrderRef: _omitRef, customerSessionId: _omitSess, ...safePublicOrder } = order;
    return safePublicOrder;
  }

  public getPublicOrderWithBill(
    orderId: string,
    tokenId: string,
    orderReference?: string
  ): { order: OrderRecord; bill: BillRecord | null } | null {
    const safeOrder = this.getPublicOrderStatus(orderId, tokenId, orderReference);
    if (!safeOrder) return null;
    const bill =
      this.data.bills.find(
        (b) => b.tenantId === safeOrder.tenantId && b.orderId === safeOrder.id
      ) || null;
    if (bill) {
      const settings = this.data.settings[safeOrder.tenantId];
      const restaurant = this.data.restaurants[safeOrder.tenantId];
      // Reflect latest hotel payment QR if hotel owner configured it after bill creation
      const hydratedBill: BillRecord = {
        ...bill,
        upiIdSnapshot: bill.upiIdSnapshot || settings?.upiId || restaurant?.upiId,
        upiQrImageUrlSnapshot:
          bill.upiQrImageUrlSnapshot || settings?.upiQrImageUrl || restaurant?.upiQrImageUrl,
      };
      return { order: safeOrder, bill: hydratedBill };
    }
    return { order: safeOrder, bill: null };
  }

  /**
   * Customer submits UPI UTR / payment confirmation for their own Final Bill.
   * Strictly sets status to "Pending Verification" — NEVER auto-marks a bill as Paid.
   */
  public submitCustomerBillPaymentProof(input: {
    orderId: string;
    tokenId: string;
    orderReference?: string;
    upiTransactionId: string;
    note?: string;
  }): { order: OrderRecord; bill: BillRecord } {
    const safeOrder = this.getPublicOrderStatus(
      input.orderId,
      input.tokenId,
      input.orderReference
    );
    if (!safeOrder) {
      throw new StoreValidationError('Order not found for this customer session.', 404);
    }

    const order = this.data.orders.find(
      (o) => o.id === safeOrder.id && o.tenantId === safeOrder.tenantId
    );
    if (!order) {
      throw new StoreValidationError('Order not found.', 404);
    }

    const bill = this.data.bills.find(
      (b) => b.tenantId === order.tenantId && b.orderId === order.id
    );
    if (!bill) {
      throw new StoreValidationError(
        'Final bill has not been generated by the restaurant yet.',
        400
      );
    }
    if (bill.paymentStatus === 'Paid') {
      throw new StoreValidationError('This bill is already marked Paid.', 400);
    }

    const utrCheck = validateUpiTransactionId(input.upiTransactionId || '');
    if (!utrCheck.valid || !utrCheck.normalized) {
      throw new StoreValidationError(
        utrCheck.error || 'Please enter a valid UPI Transaction ID / UTR (6 to 80 characters).',
        400
      );
    }
    const cleanUtr = utrCheck.normalized;

    const nowIso = new Date().toISOString();
    bill.paymentStatus = 'Pending Verification';
    bill.paymentMethod = 'UPI';
    bill.customerSubmittedUtr = cleanUtr;
    bill.customerSubmittedNote = (input.note || '').trim().slice(0, 160) || undefined;
    bill.customerSubmittedAtIso = nowIso;
    bill.updatedAtIso = nowIso;

    order.paymentStatus = 'Pending';
    order.paymentMethod = 'UPI';
    order.customerPaymentUtr = cleanUtr;
    order.customerPaymentSubmittedAtIso = nowIso;
    order.updatedAt = nowIso;

    this.saveToDisk();
    const { customerOrderRef: _omitRef, customerSessionId: _omitSess, ...publicOrder } = order;
    return { order: publicOrder, bill };
  }

  public createPublicWaiterCall(input: {
    tokenId?: string;
    tableToken?: string;
    restaurantSlug?: string;
    reason: WaiterCallReason;
    notes?: string;
  }): WaiterCall {
    const rawTokenId = (input.tokenId || input.tableToken || '').trim();
    const { token, restaurant, table } = this.resolveValidatedQrToken(
      rawTokenId,
      input.restaurantSlug
    );
    if (restaurant.status !== 'active' && restaurant.status !== 'trial') {
      throw new StoreValidationError('Restaurant is not accepting table requests right now.', 403);
    }
    this.assertOperationalSubscription(restaurant.tenantId);
    const activeSub = this.data.subscriptions[restaurant.tenantId];
    const effectivePlanId = (activeSub?.planId || restaurant.planId || 'starter') as PlanId;
    if (!hasPlanFeature(effectivePlanId, 'waiter_calls')) {
      throw new StoreValidationError(
        'Live Call Waiter requests require the Starter plan or higher.',
        403
      );
    }

    const safeReason: WaiterCallReason = input.reason || 'Call Waiter';
    // Prevent rapid spam taps for the same table & reason within 25 seconds
    const nowMs = Date.now();
    const recentDuplicate = this.data.waiterCalls.find((w) => {
      if (
        w.tenantId !== restaurant.tenantId ||
        w.tableId !== table.id ||
        w.reason !== safeReason ||
        w.status === 'Resolved'
      ) {
        return false;
      }
      const createdMs = Date.parse(String(w.createdAt || ''));
      return !Number.isNaN(createdMs) && nowMs - createdMs < 25_000;
    });
    if (recentDuplicate) {
      throw new StoreValidationError(
        'Waiter has already been notified for this table. Please wait a few seconds before sending again.',
        429
      );
    }

    const nowIso = new Date(nowMs).toISOString();
    const call: WaiterCall = {
      id: `wc_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: restaurant.tenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      tableId: table.id,
      tableNumber: table.tableNumber,
      qrTokenId: token.tokenId,
      reason: safeReason,
      notes: (input.notes || '').trim().slice(0, 200) || undefined,
      status: 'Open',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.data.waiterCalls.unshift(call);
    if (safeReason === 'Request Bill') {
      table.status = 'Bill Requested';
      table.updatedAt = nowIso;
    }
    this.saveToDisk();
    return call;
  }

  // ---------------------------------------------------------------------------
  // SUPER ADMIN AUTHENTICATION & SECURITY-QUESTION PASSWORD RECOVERY
  // Strictly isolated from Hotel Owner login and Hotel Owner password resets
  // ---------------------------------------------------------------------------
  private signSuperAdminToken(payload: SuperAdminSessionPayload): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(`${SUPER_ADMIN_TOKEN_PREFIX}${encoded}`)
      .digest('base64url');
    return `${SUPER_ADMIN_TOKEN_PREFIX}${encoded}.${sig}`;
  }

  private signSuperAdminRecoveryToken(payload: SuperAdminRecoveryTokenPayload): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(`${SUPER_ADMIN_RECOVERY_PREFIX}${encoded}`)
      .digest('base64url');
    return `${SUPER_ADMIN_RECOVERY_PREFIX}${encoded}.${sig}`;
  }

  public getSuperAdminAuthStatus(): {
    hasPasswordConfigured: boolean;
    securityQuestion: string;
    sessionVersion: number;
  } {
    const sa = this.ensureSuperAdminRecord();
    const envPassword = (process.env.SUPER_ADMIN_PASSWORD || '').trim();
    const hasPasswordConfigured = Boolean(
      (sa.passwordHash && sa.passwordSalt) || envPassword.length > 0
    );
    return {
      hasPasswordConfigured,
      securityQuestion: SUPER_ADMIN_SECURITY_QUESTION,
      sessionVersion: sa.sessionVersion,
    };
  }

  public authenticateSuperAdmin(
    loginIdRaw: string,
    password: string
  ): {
    token: string;
    session: SuperAdminSessionPayload;
  } {
    const sa = this.ensureSuperAdminRecord();
    const now = Date.now();

    if (sa.loginLockedUntilMs && sa.loginLockedUntilMs > now) {
      const waitMinutes = Math.max(1, Math.ceil((sa.loginLockedUntilMs - now) / 60_000));
      throw new StoreValidationError(
        `Too many failed Super Admin login attempts. Account temporarily locked for ${waitMinutes} minute(s).`,
        429
      );
    }

    const normalizedLoginId = (loginIdRaw || '').trim().toLowerCase();
    if (!normalizedLoginId || !password) {
      throw new StoreValidationError('Super Admin Login ID and password are required.', 400);
    }

    // Reject Hotel Login IDs and any non-Super-Admin email without leaking account internals
    if (normalizedLoginId !== sa.email.toLowerCase()) {
      sa.failedLoginAttempts += 1;
      if (sa.failedLoginAttempts >= SUPER_ADMIN_MAX_FAILED_ATTEMPTS) {
        sa.loginLockedUntilMs = now + SUPER_ADMIN_LOCKOUT_MS;
        sa.failedLoginAttempts = 0;
      }
      this.saveToDisk();
      throw new StoreValidationError('Invalid Super Admin Login ID or password.', 401);
    }

    const envPassword = (process.env.SUPER_ADMIN_PASSWORD || '').trim();
    const hasStoredHash = Boolean(sa.passwordHash && sa.passwordSalt);

    if (!hasStoredHash && !envPassword) {
      throw new StoreValidationError(
        'Super Admin password has not been set yet. Use "Forgot Password?" on the Super Admin Login page to verify your identity and set your password.',
        400
      );
    }

    let passwordValid = false;
    if (sa.passwordResetOverride && hasStoredHash) {
      passwordValid = verifyPasswordScrypt(password, sa.passwordSalt!, sa.passwordHash!);
    } else if (envPassword) {
      passwordValid = timingSafeCompareStrings(password, envPassword);
      // Also allow stored hash if previously initialized without override
      if (!passwordValid && hasStoredHash) {
        passwordValid = verifyPasswordScrypt(password, sa.passwordSalt!, sa.passwordHash!);
      }
    } else if (hasStoredHash) {
      passwordValid = verifyPasswordScrypt(password, sa.passwordSalt!, sa.passwordHash!);
    }

    if (!passwordValid) {
      sa.failedLoginAttempts += 1;
      const remaining = SUPER_ADMIN_MAX_FAILED_ATTEMPTS - sa.failedLoginAttempts;
      if (sa.failedLoginAttempts >= SUPER_ADMIN_MAX_FAILED_ATTEMPTS) {
        sa.loginLockedUntilMs = now + SUPER_ADMIN_LOCKOUT_MS;
        sa.failedLoginAttempts = 0;
        this.recordAudit({
          tenantId: 'platform',
          ownerUid: sa.uid,
          memberUids: [sa.uid],
          actorUid: sa.uid,
          actorEmail: sa.email,
          actorRole: 'super_admin',
          action: 'SUPER_ADMIN_LOGIN_LOCKED',
          targetCollection: 'super_admin',
          targetId: sa.uid,
          summary: 'Super Admin login temporarily locked after repeated incorrect password attempts.',
        });
        this.saveToDisk();
        throw new StoreValidationError(
          'Too many failed Super Admin login attempts. Please wait 15 minutes or use Forgot Password.',
          429
        );
      }
      this.saveToDisk();
      throw new StoreValidationError(
        remaining <= 2
          ? `Invalid Super Admin Login ID or password. ${remaining} attempt(s) remaining before temporary lockout.`
          : 'Invalid Super Admin Login ID or password.',
        401
      );
    }

    // Success: reset failure counters and issue signed Super Admin session token
    sa.failedLoginAttempts = 0;
    sa.loginLockedUntilMs = undefined;
    sa.lastLoginAtIso = new Date(now).toISOString();
    sa.updatedAtIso = sa.lastLoginAtIso;

    this.recordAudit({
      tenantId: 'platform',
      ownerUid: sa.uid,
      memberUids: [sa.uid],
      actorUid: sa.uid,
      actorEmail: sa.email,
      actorRole: 'super_admin',
      action: 'SUPER_ADMIN_LOGIN_SUCCESS',
      targetCollection: 'super_admin',
      targetId: sa.uid,
      summary: 'Super Admin authenticated with verified Login ID and password.',
    });
    this.saveToDisk();

    const session: SuperAdminSessionPayload = {
      sub: sa.uid,
      uid: sa.uid,
      email: sa.email,
      role: 'super_admin',
      canonicalRole: 'SUPER_ADMIN',
      sessionVersion: sa.sessionVersion,
      iat: now,
      exp: now + SESSION_TTL_MS,
    };

    return {
      token: this.signSuperAdminToken(session),
      session,
    };
  }

  public verifySuperAdminSessionToken(token: string): {
    valid: boolean;
    payload?: SuperAdminSessionPayload;
    reason?: string;
  } {
    if (!token || typeof token !== 'string' || !token.startsWith(SUPER_ADMIN_TOKEN_PREFIX)) {
      return { valid: false, reason: 'Invalid Super Admin session token.' };
    }
    const body = token.slice(SUPER_ADMIN_TOKEN_PREFIX.length);
    const parts = body.split('.');
    if (parts.length !== 2) {
      return { valid: false, reason: 'Malformed Super Admin session token.' };
    }
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(`${SUPER_ADMIN_TOKEN_PREFIX}${encoded}`)
      .digest('base64url');
    if (
      expectedSig.length !== sig.length ||
      !crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(sig))
    ) {
      return { valid: false, reason: 'Super Admin session signature verification failed.' };
    }

    try {
      const payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8')
      ) as SuperAdminSessionPayload;
      const sa = this.ensureSuperAdminRecord();
      if (
        !payload ||
        payload.role !== 'super_admin' ||
        payload.canonicalRole !== 'SUPER_ADMIN' ||
        payload.email?.toLowerCase() !== sa.email.toLowerCase()
      ) {
        return { valid: false, reason: 'Unauthorized Super Admin role payload.' };
      }
      if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
        return { valid: false, reason: 'Super Admin session expired. Please sign in again.' };
      }
      if (payload.sessionVersion !== sa.sessionVersion) {
        return {
          valid: false,
          reason: 'This Super Admin session has been invalidated after a password reset. Please sign in again.',
        };
      }
      return { valid: true, payload };
    } catch {
      return { valid: false, reason: 'Unable to decode Super Admin session token.' };
    }
  }

  public invalidateSuperAdminSessions(): number {
    const sa = this.ensureSuperAdminRecord();
    sa.sessionVersion += 1;
    sa.updatedAtIso = new Date().toISOString();
    this.saveToDisk();
    return sa.sessionVersion;
  }

  /**
   * Step 1 of Super Admin-Only Forgot Password recovery.
   * Verifies registered Super Admin Login ID and DOB security question on the server,
   * with strict rate limiting & lockout. Never reveals the answer.
   */
  public verifySuperAdminRecoveryQuestion(
    loginIdRaw: string,
    dobAnswerRaw: string
  ): {
    verified: boolean;
    recoveryToken: string;
    expiresInSeconds: number;
  } {
    const sa = this.ensureSuperAdminRecord();
    const now = Date.now();

    if (sa.recoveryLockedUntilMs && sa.recoveryLockedUntilMs > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((sa.recoveryLockedUntilMs - now) / 1000));
      const waitMinutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
      throw new StoreValidationError(
        `Super Admin recovery is temporarily locked after repeated incorrect answers. Try again in ${waitMinutes} minute(s).`,
        429
      );
    }

    const normalizedLoginId = (loginIdRaw || '').trim().toLowerCase();
    if (!normalizedLoginId) {
      throw new StoreValidationError('Enter the registered Super Admin Login ID.', 400);
    }

    // Explicitly block Hotel Owner Login IDs and non-Super-Admin accounts
    const isHotelLoginId = /^dos-/i.test(normalizedLoginId);
    const matchesHotelEmail = Object.values(this.data.credentials).some(
      (c) => c.email.toLowerCase() === normalizedLoginId
    );
    if (isHotelLoginId || (matchesHotelEmail && normalizedLoginId !== sa.email.toLowerCase())) {
      throw new StoreValidationError(
        'Access denied. Super Admin recovery cannot be used for Hotel Owner accounts.',
        403
      );
    }

    const loginIdMatches = normalizedLoginId === sa.email.toLowerCase();
    const answerMatches = loginIdMatches && verifySuperAdminDobAnswer(dobAnswerRaw);

    if (!loginIdMatches || !answerMatches) {
      sa.failedRecoveryAttempts += 1;
      const remaining = SUPER_ADMIN_MAX_FAILED_ATTEMPTS - sa.failedRecoveryAttempts;
      if (sa.failedRecoveryAttempts >= SUPER_ADMIN_MAX_FAILED_ATTEMPTS) {
        sa.recoveryLockedUntilMs = now + SUPER_ADMIN_LOCKOUT_MS;
        sa.failedRecoveryAttempts = 0;
        this.recordAudit({
          tenantId: 'platform',
          ownerUid: sa.uid,
          memberUids: [sa.uid],
          actorUid: sa.uid,
          actorEmail: sa.email,
          actorRole: 'super_admin',
          action: 'SUPER_ADMIN_RECOVERY_LOCKED',
          targetCollection: 'super_admin',
          targetId: sa.uid,
          summary: 'Super Admin recovery temporarily locked after repeated incorrect security answers.',
        });
        this.saveToDisk();
        throw new StoreValidationError(
          'Too many incorrect recovery attempts. Super Admin recovery is locked for 15 minutes.',
          429
        );
      }
      this.saveToDisk();
      throw new StoreValidationError(
        remaining <= 2
          ? `Verification failed. Check your Super Admin Login ID and DOB answer (DD/MM/YYYY or DD-MM-YYYY). ${remaining} attempt(s) left before lockout.`
          : 'Verification failed. Check your Super Admin Login ID and DOB answer (DD/MM/YYYY or DD-MM-YYYY).',
        401
      );
    }

    // Success: issue single-use recovery token valid for 10 minutes
    const nonce = crypto.randomBytes(20).toString('hex');
    sa.failedRecoveryAttempts = 0;
    sa.recoveryLockedUntilMs = undefined;
    sa.activeRecoveryNonce = nonce;
    sa.activeRecoveryNonceExpiresAtMs = now + SUPER_ADMIN_RECOVERY_TTL_MS;
    sa.updatedAtIso = new Date(now).toISOString();

    this.recordAudit({
      tenantId: 'platform',
      ownerUid: sa.uid,
      memberUids: [sa.uid],
      actorUid: sa.uid,
      actorEmail: sa.email,
      actorRole: 'super_admin',
      action: 'SUPER_ADMIN_RECOVERY_VERIFIED',
      targetCollection: 'super_admin',
      targetId: sa.uid,
      summary: 'Super Admin security question verified; single-use password reset token issued.',
    });
    this.saveToDisk();

    const recoveryToken = this.signSuperAdminRecoveryToken({
      purpose: 'super_admin_recovery',
      email: sa.email,
      nonce,
      iat: now,
      exp: now + SUPER_ADMIN_RECOVERY_TTL_MS,
    });

    return {
      verified: true,
      recoveryToken,
      expiresInSeconds: Math.floor(SUPER_ADMIN_RECOVERY_TTL_MS / 1000),
    };
  }

  /**
   * Step 2 of Super Admin-Only Forgot Password recovery.
   * Consumes single-use recovery token, hashes and stores new password,
   * and increments sessionVersion to invalidate all previous Super Admin sessions.
   */
  public resetSuperAdminPasswordWithRecoveryToken(
    recoveryToken: string,
    newPassword: string,
    confirmPassword: string
  ): {
    ok: boolean;
    sessionVersion: number;
    message: string;
  } {
    if (
      !recoveryToken ||
      typeof recoveryToken !== 'string' ||
      !recoveryToken.startsWith(SUPER_ADMIN_RECOVERY_PREFIX)
    ) {
      throw new StoreValidationError('Invalid or missing Super Admin recovery token.', 401);
    }

    const body = recoveryToken.slice(SUPER_ADMIN_RECOVERY_PREFIX.length);
    const parts = body.split('.');
    if (parts.length !== 2) {
      throw new StoreValidationError('Malformed Super Admin recovery token.', 401);
    }
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(`${SUPER_ADMIN_RECOVERY_PREFIX}${encoded}`)
      .digest('base64url');
    if (
      expectedSig.length !== sig.length ||
      !crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(sig))
    ) {
      throw new StoreValidationError('Recovery token signature verification failed.', 401);
    }

    let payload: SuperAdminRecoveryTokenPayload;
    try {
      payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8')
      ) as SuperAdminRecoveryTokenPayload;
    } catch {
      throw new StoreValidationError('Unable to decode recovery token.', 401);
    }

    const sa = this.ensureSuperAdminRecord();
    const now = Date.now();
    if (
      !payload ||
      payload.purpose !== 'super_admin_recovery' ||
      payload.email?.toLowerCase() !== sa.email.toLowerCase() ||
      typeof payload.exp !== 'number' ||
      payload.exp <= now
    ) {
      throw new StoreValidationError('Recovery session expired. Please verify your security question again.', 401);
    }

    if (
      !sa.activeRecoveryNonce ||
      !sa.activeRecoveryNonceExpiresAtMs ||
      sa.activeRecoveryNonceExpiresAtMs <= now ||
      !timingSafeCompareStrings(payload.nonce || '', sa.activeRecoveryNonce)
    ) {
      throw new StoreValidationError(
        'This recovery token has already been used or expired. Please restart recovery.',
        401
      );
    }

    const trimmedNew = (newPassword || '').trim();
    const trimmedConfirm = (confirmPassword || '').trim();
    if (trimmedNew.length < 8) {
      throw new StoreValidationError('New password must be at least 8 characters long.', 400);
    }
    if (trimmedNew !== trimmedConfirm) {
      throw new StoreValidationError('New password and Confirm New Password do not match.', 400);
    }

    const { salt, hash } = hashPasswordScrypt(trimmedNew);
    const nowIso = new Date(now).toISOString();

    sa.passwordSalt = salt;
    sa.passwordHash = hash;
    sa.passwordResetOverride = true;
    sa.passwordUpdatedAtIso = nowIso;
    sa.sessionVersion += 1; // Immediately invalidates ALL previous Super Admin sessions
    sa.activeRecoveryNonce = undefined;
    sa.activeRecoveryNonceExpiresAtMs = undefined;
    sa.failedLoginAttempts = 0;
    sa.loginLockedUntilMs = undefined;
    sa.failedRecoveryAttempts = 0;
    sa.recoveryLockedUntilMs = undefined;
    sa.updatedAtIso = nowIso;

    this.recordAudit({
      tenantId: 'platform',
      ownerUid: sa.uid,
      memberUids: [sa.uid],
      actorUid: sa.uid,
      actorEmail: sa.email,
      actorRole: 'super_admin',
      action: 'SUPER_ADMIN_PASSWORD_RESET',
      targetCollection: 'super_admin',
      targetId: sa.uid,
      summary: `Super Admin password updated securely; previous sessions invalidated (v${sa.sessionVersion}).`,
    });
    this.saveToDisk();

    return {
      ok: true,
      sessionVersion: sa.sessionVersion,
      message:
        'Super Admin password has been reset securely. All previous Super Admin sessions have been signed out.',
    };
  }

  // ---------------------------------------------------------------------------
  // PLATFORM PAYMENT QR SETTINGS (SUPER ADMIN ONLY)
  // ---------------------------------------------------------------------------
  public getPlatformPaymentSettings(): PlatformPaymentQrConfig {
    if (!this.data.platformPaymentSettings) {
      this.data.platformPaymentSettings = createDefaultPlatformPaymentSettings();
    }
    return { ...this.data.platformPaymentSettings };
  }

  public updatePlatformPaymentSettings(
    input: {
      payeeName?: string;
      upiId?: string;
      qrImageDataUrl?: string;
      paymentInstructions?: string;
    },
    adminActor: { uid: string; email: string }
  ): PlatformPaymentQrConfig {
    const current = this.getPlatformPaymentSettings();
    const payeeName = (input.payeeName ?? current.payeeName).trim().slice(0, 120);
    const upiId = (input.upiId ?? current.upiId).trim().slice(0, 100);
    const paymentInstructions = (input.paymentInstructions ?? current.paymentInstructions)
      .trim()
      .slice(0, 600);
    const qrImageDataUrl =
      input.qrImageDataUrl !== undefined
        ? validateSafeImageSource(input.qrImageDataUrl, 'Platform Payment QR')
        : current.qrImageDataUrl;

    if (!payeeName) {
      throw new StoreValidationError('Payee name is required.', 400);
    }
    if (!qrImageDataUrl && !upiId) {
      throw new StoreValidationError(
        'Upload a Payment QR image or enter a valid platform UPI ID.',
        400
      );
    }

    const updated: PlatformPaymentQrConfig = {
      payeeName,
      upiId,
      qrImageDataUrl,
      paymentInstructions:
        paymentInstructions || createDefaultPlatformPaymentSettings().paymentInstructions,
      updatedAtIso: new Date().toISOString(),
      updatedByEmail: adminActor.email,
    };

    this.data.platformPaymentSettings = updated;
    this.recordAudit({
      tenantId: 'platform',
      ownerUid: adminActor.uid,
      memberUids: [adminActor.uid],
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'PLATFORM_PAYMENT_QR_UPDATED',
      targetCollection: 'platform_payment_settings',
      targetId: 'default',
      summary: `Updated DineOS platform subscription Payment QR (${updated.payeeName}).`,
    });
    this.saveToDisk();
    return { ...updated };
  }

  // ---------------------------------------------------------------------------
  // PUBLIC HOTEL REGISTRATION REQUESTS, 5-DAY FREE DEMO & PAID QR APPROVAL FLOW
  // ---------------------------------------------------------------------------
  private toPublicRegistrationStatusView(
    req: HotelRegistrationRequestRecord
  ): PublicRegistrationStatusView {
    return {
      requestId: req.requestId,
      hotelName: req.hotelName,
      ownerName: req.ownerName,
      city: req.city,
      businessType: req.businessType,
      foodType: req.foodType || 'both',
      registrationType: req.registrationType,
      planId: req.planId,
      planName: req.planName,
      amountInr: req.amountInr,
      durationDays: req.durationDays,
      approvalStatus: req.approvalStatus,
      paymentStatus: req.paymentStatus,
      adminRemarks: req.adminRemarks,
      declineReason: req.declineReason,
      paymentQrSentAtIso: req.paymentQrSentAtIso,
      paymentQr: req.paymentQrSnapshot ? { ...req.paymentQrSnapshot } : null,
      paymentSubmission: req.paymentSubmission
        ? {
            upiTransactionId: req.paymentSubmission.upiTransactionId,
            screenshotFileName: req.paymentSubmission.screenshotFileName,
            submittedAtIso: req.paymentSubmission.submittedAtIso,
            rejectionReason: req.paymentSubmission.rejectionReason,
          }
        : null,
      activatedLoginId: req.activatedLoginId,
      trialStartDateIso: req.trialStartDateIso,
      trialExpiryDateIso: req.trialExpiryDateIso,
      createdAtIso: req.createdAtIso,
      updatedAtIso: req.updatedAtIso,
    };
  }

  private generateUniqueRequestId(): string {
    const existing = new Set(this.data.registrationRequests.map((r) => r.requestId));
    const year = new Date().getFullYear();
    for (let i = 0; i < 40; i++) {
      const num = 1000 + (crypto.randomBytes(2).readUInt16BE(0) % 9000);
      const candidate = `REQ-${year}-${num}`;
      if (!existing.has(candidate)) return candidate;
    }
    return `REQ-${year}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  private pushAdminNotification(input: {
    type: 'new_registration' | 'payment_submitted';
    requestId: string;
    hotelName: string;
    title: string;
    message: string;
  }): AdminNotificationRecord {
    const record: AdminNotificationRecord = {
      id: `ntf_${crypto.randomBytes(6).toString('hex')}`,
      type: input.type,
      requestId: input.requestId,
      hotelName: input.hotelName,
      title: input.title,
      message: input.message,
      read: false,
      createdAtIso: new Date().toISOString(),
    };
    this.data.adminNotifications.unshift(record);
    if (this.data.adminNotifications.length > 200) {
      this.data.adminNotifications.length = 200;
    }
    return record;
  }

  /**
   * Public Hotel Registration Submission.
   * NEVER creates an active hotel account automatically. Always routes to Super Admin for approval.
   */
  public submitHotelRegistrationRequest(input: PublicSubmitRegistrationInput): {
    request: PublicRegistrationStatusView;
    verificationCode: string;
    notification: AdminNotificationRecord;
  } {
    const hotelName = (input.hotelName || '').trim().slice(0, 100);
    const ownerName = (input.ownerName || '').trim().slice(0, 80);
    const phone = (input.phone || '').trim().slice(0, 24);
    const email = (input.email || '').trim().toLowerCase().slice(0, 120);
    const address = (input.address || '').trim().slice(0, 240);
    const city = (input.city || '').trim().slice(0, 60);
    const businessType = (input.businessType || 'Hotel') as BusinessType;
    const rawFoodType = input.foodType;
    let foodType: RestaurantFoodType = 'both';
    if (rawFoodType !== undefined && rawFoodType !== null && String(rawFoodType).trim() !== '') {
      const normalized = normalizeRestaurantFoodType(String(rawFoodType));
      if (!normalized) {
        throw new StoreValidationError(
          'Select a valid Restaurant Food Type: Pure Veg, Non-Veg, or Both Veg & Non-Veg.'
        );
      }
      foodType = normalized;
    }
    const registrationType =
      input.registrationType === 'paid_subscription' ? 'paid_subscription' : 'free_demo';

    if (hotelName.length < 2) throw new StoreValidationError('Hotel Name is required.');
    if (ownerName.length < 2) throw new StoreValidationError('Owner Name is required.');
    if (phone.replace(/\D/g, '').length < 10) {
      throw new StoreValidationError('Enter a valid 10-digit Mobile Number.');
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new StoreValidationError('Enter a valid Email Address.');
    }
    if (address.length < 4) throw new StoreValidationError('Complete Hotel Address is required.');
    if (city.length < 2) throw new StoreValidationError('City is required.');

    let planId: PlanId = 'free_trial';
    let durationDays = DEFAULT_FREE_TRIAL_DAYS; // 5 days
    let amountInr = 0;
    let planName = '5 Days Free Demo';
    let paymentStatus: RegistrationPaymentStatus = 'Not Required (5-Day Free Demo)';

    if (registrationType === 'paid_subscription') {
      const requestedPlan = input.planId && input.planId !== 'free_trial' ? input.planId : 'professional';
      const def = getPlanDefinition(requestedPlan);
      if (def.isTrial) {
        throw new StoreValidationError('Please select a paid subscription plan (Starter, Professional, or Premium).');
      }
      planId = def.id;
      planName = `${def.name} Plan`;
      amountInr = def.monthlyPriceInr;
      durationDays = def.durationDays || 30;
      paymentStatus = 'Awaiting Admin Approval';
    }

    const requestId = this.generateUniqueRequestId();
    const verificationCode = generateRegistrationAccessCode();
    const { salt, hash } = hashPasswordScrypt(verificationCode.toUpperCase());
    const nowIso = new Date().toISOString();

    const record: HotelRegistrationRequestRecord = {
      requestId,
      statusAccessCodeSalt: salt,
      statusAccessCodeHash: hash,
      hotelName,
      ownerName,
      phone,
      email,
      address,
      city,
      businessType,
      foodType,
      registrationType,
      planId,
      planName,
      amountInr,
      durationDays,
      approvalStatus: 'Pending Approval',
      paymentStatus,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    this.data.registrationRequests.unshift(record);
    const notification = this.pushAdminNotification({
      type: 'new_registration',
      requestId,
      hotelName,
      title: `New Hotel Registration Request (${requestId})`,
      message: `${hotelName} (${city}) requested ${planName} — Owner: ${ownerName} (${phone}).`,
    });
    this.saveToDisk();

    return {
      request: this.toPublicRegistrationStatusView(record),
      verificationCode,
      notification,
    };
  }

  private verifyRegistrationLookupCredentials(
    requestIdRaw: string,
    emailRaw: string,
    verificationCodeRaw: string
  ): HotelRegistrationRequestRecord {
    const requestId = (requestIdRaw || '').trim().toUpperCase();
    const email = (emailRaw || '').trim().toLowerCase();
    const code = (verificationCodeRaw || '').trim().toUpperCase();

    if (!requestId || !email || !code) {
      throw new StoreValidationError(
        'Enter your Request ID, Registered Email Address, and Verification Code.',
        400
      );
    }

    const record = this.data.registrationRequests.find(
      (r) => r.requestId.toUpperCase() === requestId
    );
    if (!record || record.email.toLowerCase() !== email) {
      throw new StoreValidationError(
        'No matching registration request found for the provided Request ID, email, and verification code.',
        401
      );
    }

    const ok = verifyPasswordScrypt(code, record.statusAccessCodeSalt, record.statusAccessCodeHash);
    if (!ok) {
      throw new StoreValidationError(
        'No matching registration request found for the provided Request ID, email, and verification code.',
        401
      );
    }
    return record;
  }

  public lookupHotelRegistrationStatus(
    requestIdRaw: string,
    emailRaw: string,
    verificationCodeRaw: string
  ): PublicRegistrationStatusView {
    const record = this.verifyRegistrationLookupCredentials(
      requestIdRaw,
      emailRaw,
      verificationCodeRaw
    );
    return this.toPublicRegistrationStatusView(record);
  }

  /**
   * Hotel Owner submits UPI Transaction ID + Payment Screenshot after Super Admin sends Payment QR.
   * NEVER auto-approves payment or activates account — requires Super Admin verification.
   */
  public submitRegistrationPaymentProof(input: {
    requestId: string;
    email: string;
    verificationCode: string;
    upiTransactionId: string;
    screenshotDataUrl: string;
    screenshotFileName?: string;
  }): PublicRegistrationStatusView {
    const record = this.verifyRegistrationLookupCredentials(
      input.requestId,
      input.email,
      input.verificationCode
    );

    if (record.registrationType !== 'paid_subscription') {
      throw new StoreValidationError(
        'No payment is required for 5 Days Free Demo requests.',
        400
      );
    }
    if (record.approvalStatus === 'Pending Approval') {
      throw new StoreValidationError(
        'Your registration request is awaiting Super Admin approval before payment can be submitted.',
        400
      );
    }
    if (record.approvalStatus === 'Declined') {
      throw new StoreValidationError('This registration request was declined by Super Admin.', 400);
    }
    if (record.approvalStatus === 'Active') {
      throw new StoreValidationError('This hotel subscription is already active.', 400);
    }
    if (!record.paymentQrSnapshot) {
      throw new StoreValidationError(
        'Platform Payment QR has not been issued for this request yet. Please wait for Super Admin.',
        400
      );
    }

    const upiTxnId = (input.upiTransactionId || '').trim();
    if (!/^[A-Za-z0-9\-_]{6,50}$/.test(upiTxnId)) {
      throw new StoreValidationError(
        'Enter a valid UPI Transaction ID / UTR (6–50 alphanumeric characters).',
        400
      );
    }

    const screenshotDataUrl = validateSafeImageSource(
      input.screenshotDataUrl,
      'Payment Screenshot'
    );
    if (!screenshotDataUrl) {
      throw new StoreValidationError('Please upload your UPI payment screenshot.', 400);
    }

    const nowIso = new Date().toISOString();
    record.paymentSubmission = {
      upiTransactionId: upiTxnId,
      screenshotDataUrl,
      screenshotFileName: (input.screenshotFileName || 'payment-screenshot.png').slice(0, 120),
      submittedAtIso: nowIso,
    };
    record.approvalStatus = 'Payment Verification Pending';
    record.paymentStatus = 'Submitted – Pending Verification';
    record.updatedAtIso = nowIso;

    this.pushAdminNotification({
      type: 'payment_submitted',
      requestId: record.requestId,
      hotelName: record.hotelName,
      title: `Payment Proof Submitted (${record.requestId})`,
      message: `${record.hotelName} submitted UPI Txn ID ${upiTxnId} for ${record.planName} (₹${record.amountInr}). Verification required.`,
    });
    this.saveToDisk();

    return this.toPublicRegistrationStatusView(record);
  }

  public listRegistrationRequestsForAdmin(): {
    requests: Omit<HotelRegistrationRequestRecord, 'statusAccessCodeHash' | 'statusAccessCodeSalt'>[];
    notifications: AdminNotificationRecord[];
    unreadNotificationsCount: number;
    pendingApprovalCount: number;
    pendingPaymentVerificationCount: number;
    awaitingPaymentCount: number;
    paymentSettings: PlatformPaymentQrConfig;
  } {
    const requests = this.data.registrationRequests.map(
      ({ statusAccessCodeHash: _h, statusAccessCodeSalt: _s, ...rest }) => rest
    );
    const notifications = [...this.data.adminNotifications];
    const unreadNotificationsCount = notifications.filter((n) => !n.read).length;
    const pendingApprovalCount = requests.filter(
      (r) => r.approvalStatus === 'Pending Approval'
    ).length;
    const pendingPaymentVerificationCount = requests.filter(
      (r) =>
        r.approvalStatus === 'Payment Verification Pending' ||
        r.approvalStatus === 'Payment Submitted'
    ).length;
    const awaitingPaymentCount = requests.filter(
      (r) => r.approvalStatus === 'Approved – Awaiting Payment'
    ).length;

    return {
      requests,
      notifications,
      unreadNotificationsCount,
      pendingApprovalCount,
      pendingPaymentVerificationCount,
      awaitingPaymentCount,
      paymentSettings: this.getPlatformPaymentSettings(),
    };
  }

  public markAdminNotificationsRead(): { unreadNotificationsCount: number } {
    for (const n of this.data.adminNotifications) {
      n.read = true;
    }
    this.saveToDisk();
    return { unreadNotificationsCount: 0 };
  }

  public acceptRegistrationRequestByAdmin(
    requestIdRaw: string,
    adminActor: { uid: string; email: string },
    adminRemarks?: string
  ): {
    request: Omit<HotelRegistrationRequestRecord, 'statusAccessCodeHash' | 'statusAccessCodeSalt'>;
    activated: boolean;
    credentials?: {
      hotelName: string;
      loginId: string;
      tempPassword: string;
      slug: string;
      tenantId: string;
      startDateIso: string;
      expiryDateIso: string;
      durationDays: number;
    };
  } {
    const record = this.data.registrationRequests.find(
      (r) => r.requestId.toUpperCase() === (requestIdRaw || '').trim().toUpperCase()
    );
    if (!record) {
      throw new StoreValidationError('Registration request not found.', 404);
    }
    if (record.approvalStatus === 'Active') {
      throw new StoreValidationError('This hotel request has already been activated.', 400);
    }
    if (record.approvalStatus === 'Declined') {
      throw new StoreValidationError('Cannot accept a declined registration request.', 400);
    }

    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    if (record.registrationType === 'free_demo') {
      // 5 Days Free Demo: activate immediately upon Super Admin approval (no payment required)
      const trialDays = DEFAULT_FREE_TRIAL_DAYS; // 5 days
      const expiryIso = new Date(now + trialDays * 86_400_000).toISOString();
      const tempPassword = generateSecureTempPassword();

      const created = this.createHotelByAdmin(
        {
          name: record.hotelName,
          ownerName: record.ownerName,
          phone: record.phone,
          email: record.email,
          address: record.address,
          city: record.city,
          businessType: record.businessType,
          foodType: record.foodType || 'both',
          planId: 'free_trial',
          subscriptionStartDate: nowIso,
          subscriptionExpiryDate: expiryIso,
          status: 'trial',
          tempPassword,
        },
        adminActor
      );

      record.approvalStatus = 'Active';
      record.paymentStatus = 'Not Required (5-Day Free Demo)';
      record.activatedTenantId = created.hotel.tenantId;
      record.activatedLoginId = created.loginId;
      record.trialStartDateIso = nowIso;
      record.trialExpiryDateIso = expiryIso;
      record.adminRemarks =
        (adminRemarks || '').trim().slice(0, 300) ||
        `5-Day Free Demo approved and activated. Login ID: ${created.loginId}.`;
      record.reviewedAtIso = nowIso;
      record.reviewedByEmail = adminActor.email;
      record.updatedAtIso = nowIso;

      this.recordAudit({
        tenantId: created.hotel.tenantId,
        ownerUid: created.hotel.ownerUid,
        memberUids: created.hotel.memberUids,
        actorUid: adminActor.uid,
        actorEmail: adminActor.email,
        actorRole: 'super_admin',
        action: 'REGISTRATION_FREE_DEMO_ACTIVATED',
        targetCollection: 'registration_requests',
        targetId: record.requestId,
        summary: `Approved 5-Day Free Demo for ${record.hotelName} (${created.loginId}).`,
      });
      this.saveToDisk();

      const { statusAccessCodeHash: _h, statusAccessCodeSalt: _s, ...sanitized } = record;
      return {
        request: sanitized,
        activated: true,
        credentials: {
          hotelName: record.hotelName,
          loginId: created.loginId,
          tempPassword,
          slug: created.hotel.slug,
          tenantId: created.hotel.tenantId,
          startDateIso: nowIso,
          expiryDateIso: expiryIso,
          durationDays: trialDays,
        },
      };
    }

    // Paid Subscription: approve request and attach Platform Payment QR (NO activation before payment approval)
    const paySettings = this.getPlatformPaymentSettings();
    if (!paySettings.qrImageDataUrl && !paySettings.upiId) {
      throw new StoreValidationError(
        'Please upload your Platform Payment QR (or configure your platform UPI ID) in Payment Settings before approving paid registration requests.',
        400
      );
    }

    record.approvalStatus = 'Approved – Awaiting Payment';
    record.paymentStatus = 'Payment QR Sent';
    record.paymentQrSentAtIso = nowIso;
    record.paymentQrSnapshot = {
      payeeName: paySettings.payeeName,
      upiId: paySettings.upiId,
      qrImageDataUrl: paySettings.qrImageDataUrl,
      paymentInstructions: paySettings.paymentInstructions,
      amountInr: record.amountInr,
    };
    record.adminRemarks =
      (adminRemarks || '').trim().slice(0, 300) ||
      `Registration approved. Please pay ₹${record.amountInr} using the DineOS Platform Payment QR and upload your screenshot with UPI Transaction ID.`;
    record.reviewedAtIso = nowIso;
    record.reviewedByEmail = adminActor.email;
    record.updatedAtIso = nowIso;

    this.recordAudit({
      tenantId: 'platform',
      ownerUid: adminActor.uid,
      memberUids: [adminActor.uid],
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'REGISTRATION_APPROVED_QR_SENT',
      targetCollection: 'registration_requests',
      targetId: record.requestId,
      summary: `Approved paid registration ${record.requestId} (${record.hotelName}) and issued Platform Payment QR.`,
    });
    this.saveToDisk();

    const { statusAccessCodeHash: _h, statusAccessCodeSalt: _s, ...sanitized } = record;
    return {
      request: sanitized,
      activated: false,
    };
  }

  public sendPaymentQrToRequestByAdmin(
    requestIdRaw: string,
    adminActor: { uid: string; email: string },
    adminRemarks?: string
  ): Omit<HotelRegistrationRequestRecord, 'statusAccessCodeHash' | 'statusAccessCodeSalt'> {
    const record = this.data.registrationRequests.find(
      (r) => r.requestId.toUpperCase() === (requestIdRaw || '').trim().toUpperCase()
    );
    if (!record) throw new StoreValidationError('Registration request not found.', 404);
    if (record.registrationType !== 'paid_subscription') {
      throw new StoreValidationError('Payment QR is only applicable to paid subscription requests.', 400);
    }
    if (record.approvalStatus === 'Declined' || record.approvalStatus === 'Active') {
      throw new StoreValidationError(`Cannot send Payment QR when status is ${record.approvalStatus}.`, 400);
    }

    const paySettings = this.getPlatformPaymentSettings();
    if (!paySettings.qrImageDataUrl && !paySettings.upiId) {
      throw new StoreValidationError(
        'Upload your Platform Payment QR in Payment Settings first.',
        400
      );
    }

    const nowIso = new Date().toISOString();
    record.approvalStatus = 'Approved – Awaiting Payment';
    record.paymentStatus = 'Payment QR Sent';
    record.paymentQrSentAtIso = nowIso;
    record.paymentQrSnapshot = {
      payeeName: paySettings.payeeName,
      upiId: paySettings.upiId,
      qrImageDataUrl: paySettings.qrImageDataUrl,
      paymentInstructions: paySettings.paymentInstructions,
      amountInr: record.amountInr,
    };
    if (adminRemarks && adminRemarks.trim()) {
      record.adminRemarks = adminRemarks.trim().slice(0, 300);
    }
    record.updatedAtIso = nowIso;

    this.recordAudit({
      tenantId: 'platform',
      ownerUid: adminActor.uid,
      memberUids: [adminActor.uid],
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'PAYMENT_QR_SENT_TO_REQUEST',
      targetCollection: 'registration_requests',
      targetId: record.requestId,
      summary: `Sent Platform Payment QR to ${record.hotelName} (${record.requestId}).`,
    });
    this.saveToDisk();

    const { statusAccessCodeHash: _h, statusAccessCodeSalt: _s, ...sanitized } = record;
    return sanitized;
  }

  public declineRegistrationRequestByAdmin(
    requestIdRaw: string,
    reason: string,
    adminActor: { uid: string; email: string }
  ): Omit<HotelRegistrationRequestRecord, 'statusAccessCodeHash' | 'statusAccessCodeSalt'> {
    const record = this.data.registrationRequests.find(
      (r) => r.requestId.toUpperCase() === (requestIdRaw || '').trim().toUpperCase()
    );
    if (!record) throw new StoreValidationError('Registration request not found.', 404);
    if (record.approvalStatus === 'Active') {
      throw new StoreValidationError('Cannot decline an already active hotel account.', 400);
    }

    const trimmedReason = (reason || '').trim();
    if (trimmedReason.length < 3) {
      throw new StoreValidationError('Please enter a decline reason for the hotel owner.', 400);
    }

    const nowIso = new Date().toISOString();
    record.approvalStatus = 'Declined';
    record.declineReason = trimmedReason.slice(0, 300);
    record.adminRemarks = trimmedReason.slice(0, 300);
    record.reviewedAtIso = nowIso;
    record.reviewedByEmail = adminActor.email;
    record.updatedAtIso = nowIso;

    this.recordAudit({
      tenantId: 'platform',
      ownerUid: adminActor.uid,
      memberUids: [adminActor.uid],
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'REGISTRATION_DECLINED',
      targetCollection: 'registration_requests',
      targetId: record.requestId,
      summary: `Declined registration ${record.requestId} (${record.hotelName}): ${record.declineReason}`,
    });
    this.saveToDisk();

    const { statusAccessCodeHash: _h, statusAccessCodeSalt: _s, ...sanitized } = record;
    return sanitized;
  }

  public approveRegistrationPaymentByAdmin(
    requestIdRaw: string,
    adminActor: { uid: string; email: string },
    adminRemarks?: string
  ): {
    request: Omit<HotelRegistrationRequestRecord, 'statusAccessCodeHash' | 'statusAccessCodeSalt'>;
    credentials: {
      hotelName: string;
      loginId: string;
      tempPassword: string;
      slug: string;
      tenantId: string;
      startDateIso: string;
      expiryDateIso: string;
      durationDays: number;
    };
  } {
    const record = this.data.registrationRequests.find(
      (r) => r.requestId.toUpperCase() === (requestIdRaw || '').trim().toUpperCase()
    );
    if (!record) throw new StoreValidationError('Registration request not found.', 404);
    if (record.registrationType !== 'paid_subscription') {
      throw new StoreValidationError('This request is a 5-Day Free Demo, not a paid subscription.', 400);
    }
    if (record.approvalStatus === 'Active') {
      throw new StoreValidationError('This hotel subscription is already active.', 400);
    }
    if (!record.paymentSubmission) {
      throw new StoreValidationError(
        'Cannot approve payment before the hotel owner submits a UPI Transaction ID and screenshot.',
        400
      );
    }

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const durationDays = record.durationDays || 30;
    const expiryIso = calculatePlanExpiryIso(record.planId, durationDays, new Date(now));
    const tempPassword = generateSecureTempPassword();

    const created = this.createHotelByAdmin(
      {
        name: record.hotelName,
        ownerName: record.ownerName,
        phone: record.phone,
        email: record.email,
        address: record.address,
        city: record.city,
        businessType: record.businessType,
        foodType: record.foodType || 'both',
        planId: record.planId,
        subscriptionStartDate: nowIso,
        subscriptionExpiryDate: expiryIso,
        status: 'active',
        tempPassword,
      },
      adminActor
    );

    // Record verified payment associated strictly with this request and tenant
    const paymentRecord: PaymentRecord = {
      id: `pay_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: created.hotel.tenantId,
      ownerUid: created.hotel.ownerUid,
      memberUids: created.hotel.memberUids,
      paymentType: 'subscription',
      referenceId: record.requestId,
      planId: record.planId,
      planName: record.planName,
      hotelName: record.hotelName,
      durationDays,
      amountInr: record.amountInr,
      method: 'UPI',
      gatewayProvider: 'manual',
      gatewayReference: record.paymentSubmission.upiTransactionId,
      screenshotUrl: record.paymentSubmission.screenshotDataUrl,
      status: 'Approved',
      verifiedByUid: adminActor.uid,
      approvedAtIso: nowIso,
      notes: `Verified UPI subscription payment (${record.paymentSubmission.upiTransactionId}) for ${record.requestId}.`,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.data.payments.unshift(paymentRecord);

    record.approvalStatus = 'Active';
    record.paymentStatus = 'Approved';
    record.activatedTenantId = created.hotel.tenantId;
    record.activatedLoginId = created.loginId;
    record.trialStartDateIso = nowIso;
    record.trialExpiryDateIso = expiryIso;
    record.adminRemarks =
      (adminRemarks || '').trim().slice(0, 300) ||
      `Payment verified (UPI Txn: ${record.paymentSubmission.upiTransactionId}). Subscription activated for ${durationDays} days. Login ID: ${created.loginId}.`;
    record.reviewedAtIso = nowIso;
    record.reviewedByEmail = adminActor.email;
    record.updatedAtIso = nowIso;

    this.recordAudit({
      tenantId: created.hotel.tenantId,
      ownerUid: created.hotel.ownerUid,
      memberUids: created.hotel.memberUids,
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'REGISTRATION_PAYMENT_APPROVED_ACTIVATED',
      targetCollection: 'registration_requests',
      targetId: record.requestId,
      summary: `Verified payment ${record.paymentSubmission.upiTransactionId} (₹${record.amountInr}) and activated ${record.hotelName} (${created.loginId}).`,
    });
    this.saveToDisk();

    const { statusAccessCodeHash: _h, statusAccessCodeSalt: _s, ...sanitized } = record;
    return {
      request: sanitized,
      credentials: {
        hotelName: record.hotelName,
        loginId: created.loginId,
        tempPassword,
        slug: created.hotel.slug,
        tenantId: created.hotel.tenantId,
        startDateIso: nowIso,
        expiryDateIso: expiryIso,
        durationDays,
      },
    };
  }

  public rejectRegistrationPaymentByAdmin(
    requestIdRaw: string,
    reason: string,
    adminActor: { uid: string; email: string }
  ): Omit<HotelRegistrationRequestRecord, 'statusAccessCodeHash' | 'statusAccessCodeSalt'> {
    const record = this.data.registrationRequests.find(
      (r) => r.requestId.toUpperCase() === (requestIdRaw || '').trim().toUpperCase()
    );
    if (!record) throw new StoreValidationError('Registration request not found.', 404);
    if (!record.paymentSubmission) {
      throw new StoreValidationError('No payment proof has been submitted for this request.', 400);
    }

    const trimmedReason = (reason || '').trim();
    if (trimmedReason.length < 3) {
      throw new StoreValidationError('Please enter a reason for rejecting this payment.', 400);
    }

    const nowIso = new Date().toISOString();
    record.approvalStatus = 'Approved – Awaiting Payment';
    record.paymentStatus = 'Rejected';
    record.paymentSubmission.rejectionReason = trimmedReason.slice(0, 300);
    record.adminRemarks = `Payment rejected: ${trimmedReason.slice(0, 260)}. Please re-verify and submit a valid screenshot & UPI Transaction ID.`;
    record.reviewedAtIso = nowIso;
    record.reviewedByEmail = adminActor.email;
    record.updatedAtIso = nowIso;

    this.recordAudit({
      tenantId: 'platform',
      ownerUid: adminActor.uid,
      memberUids: [adminActor.uid],
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'REGISTRATION_PAYMENT_REJECTED',
      targetCollection: 'registration_requests',
      targetId: record.requestId,
      summary: `Rejected payment proof for ${record.requestId} (${record.hotelName}): ${trimmedReason}`,
    });
    this.saveToDisk();

    const { statusAccessCodeHash: _h, statusAccessCodeSalt: _s, ...sanitized } = record;
    return sanitized;
  }

  // ---------------------------------------------------------------------------
  // SUBSCRIPTION RENEWAL (HOTEL OWNER) & VERIFICATION (SUPER ADMIN)
  // Always available to authenticated hotel owners even after subscription expiry.
  // Never auto-activates — strictly waits for Super Admin verification.
  // ---------------------------------------------------------------------------
  public getPublicPlatformPaymentSettings(): {
    payeeName: string;
    upiId: string;
    qrImageDataUrl: string;
    paymentInstructions: string;
    updatedAtIso: string;
  } {
    const cfg = this.getPlatformPaymentSettings();
    return {
      payeeName: cfg.payeeName,
      upiId: cfg.upiId,
      qrImageDataUrl: cfg.qrImageDataUrl,
      paymentInstructions: cfg.paymentInstructions,
      updatedAtIso: cfg.updatedAtIso,
    };
  }

  public submitTenantSubscriptionRenewal(
    authenticatedTenantId: string,
    input: {
      planId: PlanId;
      upiTransactionId: string;
      screenshotDataUrl?: string;
      notes?: string;
    }
  ): { payment: PaymentRecord; subscription: SubscriptionRecord | null } {
    const restaurant = this.data.restaurants[authenticatedTenantId];
    if (!restaurant) throw new StoreValidationError('Hotel account not found.', 404);
    if (restaurant.status === 'suspended' || restaurant.status === 'rejected') {
      throw new StoreValidationError(
        'Suspended or rejected hotel accounts cannot self-renew. Please contact DineOS Super Admin.',
        403
      );
    }

    const plan = getPlanDefinition(input.planId);
    if (plan.isTrial || plan.id === 'free_trial' || plan.monthlyPriceInr <= 0) {
      throw new StoreValidationError(
        'Please select a paid subscription plan (Starter, Professional, or Premium) for renewal.',
        400
      );
    }

    const utrCheck = validateUpiTransactionId(input.upiTransactionId || '');
    if (!utrCheck.valid || !utrCheck.normalized || !utrCheck.comparisonKey) {
      throw new StoreValidationError(
        utrCheck.error || 'Please enter a valid UPI Transaction ID / UTR (6 to 80 characters).',
        400
      );
    }
    const cleanUtr = utrCheck.normalized;
    const normalizedUtrKey = utrCheck.comparisonKey;

    const duplicatePayment = this.data.payments.find(
      (p) =>
        p.paymentType === 'subscription' &&
        (p.gatewayReference || '').trim().toUpperCase() === normalizedUtrKey
    );
    const duplicateRegPayment = this.data.registrationRequests.find(
      (r) =>
        (r.paymentSubmission?.upiTransactionId || '').trim().toUpperCase() === normalizedUtrKey
    );
    if (duplicatePayment || duplicateRegPayment) {
      throw new StoreValidationError(
        'This UPI Transaction ID / UTR has already been submitted. Duplicate payment submissions are not allowed.',
        409
      );
    }

    let safeScreenshot: string | undefined;
    if (input.screenshotDataUrl && input.screenshotDataUrl.trim()) {
      const check = validateSafeImageDataUrl(input.screenshotDataUrl, 5 * 1024 * 1024);
      if (!check.valid) {
        throw new StoreValidationError(check.error || 'Invalid payment screenshot image.', 400);
      }
      safeScreenshot = check.normalized;
    }

    const nowIso = new Date().toISOString();
    const payment: PaymentRecord = {
      id: `subpay_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: authenticatedTenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      paymentType: 'subscription',
      referenceId: `REN-${Date.now().toString(36).toUpperCase()}`,
      planId: plan.id,
      planName: plan.name,
      hotelName: restaurant.name,
      durationDays: plan.durationDays,
      amountInr: plan.monthlyPriceInr,
      method: 'UPI',
      gatewayProvider: 'manual',
      gatewayReference: cleanUtr,
      screenshotUrl: safeScreenshot,
      status: 'pending_verification',
      notes:
        (input.notes || '').trim().slice(0, 220) ||
        `Renewal request for ${plan.name} (₹${plan.monthlyPriceInr}). UTR: ${cleanUtr}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.data.payments.unshift(payment);

    const sub = this.data.subscriptions[authenticatedTenantId] || null;
    if (sub) {
      sub.renewalStatus = 'pending_verification';
      sub.updatedAt = nowIso;
    }

    this.data.adminNotifications.unshift({
      id: `notif_${crypto.randomBytes(5).toString('hex')}`,
      type: 'payment_submitted',
      requestId: payment.referenceId,
      hotelName: restaurant.name,
      title: `Subscription Renewal Submitted: ${restaurant.name}`,
      message: `${restaurant.name} submitted ₹${plan.monthlyPriceInr} for ${plan.name} renewal (UTR: ${cleanUtr}). Verify to activate.`,
      read: false,
      createdAtIso: nowIso,
    });

    this.recordAudit({
      tenantId: authenticatedTenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      actorUid: restaurant.ownerUid,
      actorEmail: restaurant.email || restaurant.loginId || 'hotel_owner',
      actorRole: 'hotel_owner',
      action: 'SUBSCRIPTION_RENEWAL_SUBMITTED',
      targetCollection: 'payments',
      targetId: payment.id,
      summary: `${restaurant.name} submitted renewal proof for ${plan.name} (₹${plan.monthlyPriceInr}, UTR: ${cleanUtr}).`,
    });

    this.saveToDisk();
    return { payment, subscription: sub };
  }

  public listAllSubscriptionPaymentsForAdmin(): Array<
    PaymentRecord & {
      loginId: string | null;
      restaurantStatus: RestaurantStatus | 'unknown';
      subscriptionStatus: SubscriptionStatus | 'none';
      subscriptionExpiryIso?: string;
    }
  > {
    return this.data.payments
      .filter((p) => p.paymentType === 'subscription')
      .map((p) => {
        const hotel = this.data.restaurants[p.tenantId];
        const cred = this.data.credentials[p.tenantId];
        const sub = this.data.subscriptions[p.tenantId];
        return {
          ...p,
          hotelName: p.hotelName || hotel?.name || p.tenantId,
          loginId: cred?.loginId || hotel?.loginId || null,
          restaurantStatus: hotel?.status || 'unknown',
          subscriptionStatus: sub?.status || 'none',
          subscriptionExpiryIso: sub?.expiryDateIso,
        };
      })
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  public approveSubscriptionPaymentByAdmin(
    paymentId: string,
    adminActor: { uid: string; email: string }
  ): { payment: PaymentRecord; subscription: SubscriptionRecord; restaurant: Restaurant } {
    const payment = this.data.payments.find(
      (p) => p.id === paymentId && p.paymentType === 'subscription'
    );
    if (!payment) throw new StoreValidationError('Subscription payment record not found.', 404);
    if (payment.status === 'Approved' || payment.status === 'Verified' || payment.status === 'Paid') {
      throw new StoreValidationError('This subscription payment has already been approved.', 400);
    }

    const restaurant = this.data.restaurants[payment.tenantId];
    if (!restaurant) throw new StoreValidationError('Hotel account not found.', 404);

    const plan = getPlanDefinition(payment.planId || restaurant.planId);
    const durationDays = payment.durationDays || plan.durationDays || 30;
    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    const existingSub = this.data.subscriptions[payment.tenantId];
    const existingExpiryMs = existingSub ? Date.parse(existingSub.expiryDateIso) : NaN;
    const isStillActivePaid =
      existingSub &&
      existingSub.status === 'active' &&
      !Number.isNaN(existingExpiryMs) &&
      existingExpiryMs > now;
    const renewalBaseDate = isStillActivePaid ? new Date(existingExpiryMs) : new Date(now);
    const nextExpiryIso = calculatePlanExpiryIso(plan.id, durationDays, renewalBaseDate);

    const updatedSub: SubscriptionRecord = {
      id: existingSub?.id || `sub_${payment.tenantId}`,
      tenantId: payment.tenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      planId: plan.id,
      planName: plan.name,
      monthlyAmountInr: plan.monthlyPriceInr,
      durationDays,
      isTrial: false,
      status: 'active',
      startDateIso: isStillActivePaid ? existingSub.startDateIso : nowIso,
      expiryDateIso: nextExpiryIso,
      renewalStatus: 'manual',
      gatewayProvider: payment.gatewayProvider,
      approvedAtIso: nowIso,
      approvedByUid: adminActor.uid,
      createdAt: existingSub?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    this.data.subscriptions[payment.tenantId] = updatedSub;
    restaurant.status = 'active';
    restaurant.planId = plan.id;
    restaurant.updatedAt = nowIso;

    payment.status = 'Approved';
    payment.verifiedByUid = adminActor.uid;
    payment.approvedAtIso = nowIso;
    payment.rejectionReason = undefined;
    payment.updatedAt = nowIso;

    this.recordAudit({
      tenantId: payment.tenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'SUBSCRIPTION_RENEWAL_APPROVED',
      targetCollection: 'payments',
      targetId: payment.id,
      summary: `Approved ₹${payment.amountInr} renewal for ${restaurant.name} (${plan.name}); valid until ${nextExpiryIso.slice(0, 10)}.`,
    });

    this.saveToDisk();
    return { payment, subscription: updatedSub, restaurant };
  }

  public rejectSubscriptionPaymentByAdmin(
    paymentId: string,
    reason: string,
    adminActor: { uid: string; email: string }
  ): PaymentRecord {
    const payment = this.data.payments.find(
      (p) => p.id === paymentId && p.paymentType === 'subscription'
    );
    if (!payment) throw new StoreValidationError('Subscription payment record not found.', 404);
    const trimmedReason = (reason || '').trim();
    if (trimmedReason.length < 3) {
      throw new StoreValidationError('Please enter a reason for rejecting this payment.', 400);
    }

    const nowIso = new Date().toISOString();
    payment.status = 'Rejected';
    payment.rejectionReason = trimmedReason.slice(0, 300);
    payment.verifiedByUid = adminActor.uid;
    payment.updatedAt = nowIso;

    const sub = this.data.subscriptions[payment.tenantId];
    if (sub && sub.renewalStatus === 'pending_verification') {
      sub.renewalStatus = sub.status === 'expired' ? 'expired' : 'manual';
      sub.updatedAt = nowIso;
    }

    this.recordAudit({
      tenantId: payment.tenantId,
      ownerUid: payment.ownerUid,
      memberUids: payment.memberUids,
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: 'super_admin',
      action: 'SUBSCRIPTION_RENEWAL_REJECTED',
      targetCollection: 'payments',
      targetId: payment.id,
      summary: `Rejected renewal payment ${payment.id} (${payment.hotelName || payment.tenantId}): ${trimmedReason}`,
    });

    this.saveToDisk();
    return payment;
  }
}

export const tenantStore = new DineOsTenantStore();
