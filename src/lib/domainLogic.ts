import type {
  MenuItem,
  OrderRecord,
  OrderStatus,
  OrderSummaryLine,
  PaymentRecord,
  PlanDefinition,
  PlanFeatureKey,
  PlanId,
  SubscriptionRecord,
  UserRole,
} from '../types/domain';

export const SUPER_ADMIN_EMAIL = 'jayeshkhandebharad3@gmail.com';

export const DEFAULT_FREE_TRIAL_DAYS = 5;

export const PLAN_DEFINITIONS: Record<string, PlanDefinition> = {
  free_trial: {
    id: 'free_trial',
    name: 'Free Trial (5 Days)',
    monthlyPriceInr: 0,
    durationDays: DEFAULT_FREE_TRIAL_DAYS,
    isTrial: true,
    tagline: 'Evaluate full QR menu, table ordering, KDS, and owner dashboard free for 5 days (one-time per hotel/owner).',
    audience: 'New hotels evaluating DineOS',
    maxTables: 15,
    maxStaff: 5,
    maxBranches: 1,
    features: [
      'qr_menu',
      'qr_ordering',
      'kds',
      'menu_management',
      'table_qr',
      'basic_dashboard',
      'table_management',
    ],
    featureLabels: [
      '5-day full digital QR menu & live table ordering',
      'Real-time Kitchen Display System (KDS)',
      'Up to 15 tables with downloadable QR standees',
      'One-time trial per verified hotel / owner',
    ],
    active: true,
  },
  starter: {
    id: 'starter',
    name: 'Starter',
    monthlyPriceInr: 499,
    durationDays: 30,
    isTrial: false,
    tagline:
      'Branded QR menu, table ordering, KDS, and Waiter Panel with live Call Waiter alerts & voice announcements.',
    audience: 'For cafes & food outlets',
    maxTables: 15,
    maxStaff: 5,
    maxBranches: 1,
    features: [
      'qr_menu',
      'qr_ordering',
      'kds',
      'waiter_calls',
      'menu_management',
      'table_qr',
      'basic_dashboard',
    ],
    featureLabels: [
      'Branded QR menu & customer table QR ordering',
      'Real-time Kitchen Display System (KDS)',
      'Menu categories & Veg/Non-Veg dietary tags',
      'Up to 15 tables with downloadable QR codes',
      'Waiter Panel & Customer Call Waiter button',
      'Real-time waiter notifications & table number voice announcements',
      'Waiter request status tracking (Pending, Accepted & Completed)',
    ],
    active: true,
  },
  professional: {
    id: 'professional',
    name: 'Professional',
    monthlyPriceInr: 999,
    durationDays: 30,
    isTrial: false,
    tagline:
      'Everything in Starter plus floor table management, order history, sales charts, CSV exports, and higher limits.',
    audience: 'For growing dine-in restaurants',
    maxTables: 60,
    maxStaff: 25,
    maxBranches: 1,
    features: [
      'qr_menu',
      'menu_management',
      'table_qr',
      'basic_dashboard',
      'qr_ordering',
      'kds',
      'waiter_calls',
      'table_management',
      'reports_csv',
    ],
    featureLabels: [
      'Everything in Starter',
      'Live table QR ordering & cart checkout',
      'Full-screen Kitchen Display System (KDS)',
      'Real-time waiter calls & table management',
      'Order history, sales charts & CSV exports',
    ],
    active: true,
  },
  premium: {
    id: 'premium',
    name: 'Premium',
    monthlyPriceInr: 1999,
    durationDays: 30,
    isTrial: false,
    tagline: 'Everything in Professional plus advanced staff permissions, GST invoicing, advanced analytics, and multiple branches.',
    audience: 'For hotels & multi-branch groups',
    maxTables: 250,
    maxStaff: 120,
    maxBranches: 10,
    features: [
      'qr_menu',
      'menu_management',
      'table_qr',
      'basic_dashboard',
      'qr_ordering',
      'kds',
      'waiter_calls',
      'table_management',
      'reports_csv',
      'advanced_staff',
      'gst_billing',
      'advanced_analytics',
      'multi_branch',
    ],
    featureLabels: [
      'Everything in Professional',
      'GST-compliant billing & printable invoices',
      'Advanced staff RBAC & table assignments',
      'Daily, weekly & monthly revenue analytics',
      'Up to 10 restaurant branches under one account',
    ],
    active: true,
  },
};

export function normalizePlanId(planId?: PlanId | string | null): PlanId {
  const raw = String(planId ?? '').trim().toLowerCase();
  if (!raw) return 'starter';
  if (PLAN_DEFINITIONS[raw]) return raw as PlanId;
  if (raw === 'starter_499' || raw === 'starter_monthly' || raw === 'starter plan' || raw === 'basic') {
    return 'starter';
  }
  if (
    raw === 'professional_999' ||
    raw === 'professional_monthly' ||
    raw === 'professional plan' ||
    raw === 'pro'
  ) {
    return 'professional';
  }
  if (
    raw === 'premium_1999' ||
    raw === 'premium_monthly' ||
    raw === 'premium plan' ||
    raw === 'enterprise'
  ) {
    return 'premium';
  }
  if (raw === 'trial' || raw === 'free_demo' || raw === 'demo' || raw === 'free_5_day_demo') {
    return 'free_trial';
  }
  return 'starter';
}

export function getPlanDefinition(planId: PlanId | string | undefined): PlanDefinition {
  const normalized = normalizePlanId(planId);
  return PLAN_DEFINITIONS[normalized] ?? PLAN_DEFINITIONS.starter;
}

export function hasPlanFeature(planId: PlanId | string | undefined, feature: PlanFeatureKey): boolean {
  const plan = getPlanDefinition(planId);
  return Boolean(plan && plan.features.includes(feature));
}

export function parseSubscriptionExpiryMs(expiryDateIso?: string | null): number {
  if (!expiryDateIso) return Number.NaN;
  const trimmed = String(expiryDateIso).trim();
  if (!trimmed) return Number.NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return Date.parse(`${trimmed}T23:59:59.999+05:30`);
  }
  return Date.parse(trimmed);
}

export function isSubscriptionOperational(sub?: Pick<SubscriptionRecord, 'status' | 'expiryDateIso'> | null): boolean {
  if (!sub) return false;
  const normalizedStatus = String(sub.status || '').trim().toLowerCase();
  if (normalizedStatus !== 'active' && normalizedStatus !== 'trial') return false;
  const expiryMs = parseSubscriptionExpiryMs(sub.expiryDateIso);
  if (Number.isNaN(expiryMs)) return false;
  return expiryMs > Date.now();
}

export function calculateExpiryIso(durationDays: number, fromDate: Date = new Date()): string {
  const safeDays = Math.max(1, Math.min(3650, Math.floor(Number(durationDays) || 30)));
  return new Date(fromDate.getTime() + safeDays * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Adds whole calendar months in Asia/Kolkata (+05:30) with clean month-end clamping
 * (e.g., 10 May -> 10 June; 31 Jan -> 28/29 Feb), preserving the time of day.
 */
export function calculateMonthlyExpiryIso(months = 1, fromDate: Date = new Date()): string {
  const safeMonths = Math.max(1, Math.min(120, Math.floor(Number(months) || 1)));
  const IST_OFFSET_MS = 330 * 60 * 1000;
  const shifted = new Date(fromDate.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const hours = shifted.getUTCHours();
  const minutes = shifted.getUTCMinutes();
  const seconds = shifted.getUTCSeconds();
  const ms = shifted.getUTCMilliseconds();

  const targetMonthIndex = month + safeMonths;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  const targetIstMs = Date.UTC(
    targetYear,
    targetMonth,
    clampedDay,
    hours,
    minutes,
    seconds,
    ms
  );
  return new Date(targetIstMs - IST_OFFSET_MS).toISOString();
}

export function calculatePlanExpiryIso(
  planId: PlanId | string,
  durationDays?: number,
  fromDate: Date = new Date()
): string {
  const plan = getPlanDefinition(planId);
  const days = durationDays ?? plan.durationDays;
  if (plan.isTrial || planId === 'free_trial' || days < 28) {
    return calculateExpiryIso(days, fromDate);
  }
  if (days % 30 === 0) {
    return calculateMonthlyExpiryIso(Math.max(1, Math.round(days / 30)), fromDate);
  }
  if (days >= 28 && days <= 31) {
    return calculateMonthlyExpiryIso(1, fromDate);
  }
  return calculateExpiryIso(days, fromDate);
}

const ALLOWED_GOOGLE_HOSTS = [
  'google.com',
  'www.google.com',
  'maps.google.com',
  'search.google.com',
  'google.co.in',
  'www.google.co.in',
  'maps.google.co.in',
  'maps.app.goo.gl',
  'goo.gl',
  'g.page',
  'reviewthis.biz',
];

export function validateExternalHttpUrl(
  rawUrl: string,
  kind: 'google_review' | 'google_maps' | 'general' = 'general'
): { valid: boolean; normalizedUrl?: string; error?: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: true, normalizedUrl: undefined };
  }
  if (trimmed.length > 500) {
    return { valid: false, error: 'URL is too long (maximum 500 characters).' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Please enter a valid web link starting with https://.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only secure http:// or https:// links are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'URL must not contain embedded credentials.' };
  }
  if (kind === 'google_review' || kind === 'google_maps') {
    const host = parsed.hostname.toLowerCase();
    const isGoogleHost = ALLOWED_GOOGLE_HOSTS.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`)
    );
    if (!isGoogleHost) {
      return {
        valid: false,
        error:
          kind === 'google_review'
            ? 'Please enter a valid Google Review link (e.g., https://g.page/r/... or https://search.google.com/local/writereview?...).'
            : 'Please enter a valid Google Maps link (e.g., https://maps.app.goo.gl/... or https://maps.google.com/...).',
      };
    }
  }
  return { valid: true, normalizedUrl: parsed.toString() };
}

export function validateUpiId(rawUpiId: string): { valid: boolean; normalized?: string; error?: string } {
  const trimmed = (rawUpiId || '').trim().toLowerCase();
  if (!trimmed) {
    return { valid: true, normalized: undefined };
  }
  if (!/^[a-z0-9._-]{2,64}@[a-z0-9.-]{2,32}$/i.test(trimmed)) {
    return {
      valid: false,
      error: 'Enter a valid UPI ID (for example: yourhotel@upi or hotelname@okhdfcbank).',
    };
  }
  return { valid: true, normalized: trimmed };
}

export function validateUpiTransactionId(rawValue: string): {
  valid: boolean;
  normalized?: string;
  comparisonKey?: string;
  error?: string;
} {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      error: 'Please enter your UPI Transaction ID / UTR reference.',
    };
  }
  if (trimmed.length < 6 || trimmed.length > 80) {
    return {
      valid: false,
      error: 'Please enter a valid UPI Transaction ID / UTR (6 to 80 characters).',
    };
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(trimmed)) {
    return {
      valid: false,
      error:
        'UPI Transaction ID / UTR must contain only letters, numbers, or reference separators (-, _, /, .) without spaces.',
    };
  }
  const alnumCount = (trimmed.match(/[A-Za-z0-9]/g) || []).length;
  if (alnumCount < 4) {
    return {
      valid: false,
      error: 'Please enter a valid alphanumeric UPI Transaction ID / UTR reference.',
    };
  }
  return {
    valid: true,
    normalized: trimmed,
    comparisonKey: trimmed.toUpperCase(),
  };
}

export function buildUpiPaymentUri(input: {
  upiId: string;
  payeeName: string;
  amountInr: number;
  transactionNote?: string;
  transactionRef?: string;
}): string {
  const cleanUpi = input.upiId.trim();
  const cleanName = (input.payeeName || 'DineOS Restaurant').trim().slice(0, 50);
  const safeAmount = Math.max(0.01, roundInr(Number(input.amountInr) || 0)).toFixed(2);
  const params = new URLSearchParams();
  params.set('pa', cleanUpi);
  params.set('pn', cleanName);
  params.set('am', safeAmount);
  params.set('cu', 'INR');
  if (input.transactionNote?.trim()) {
    params.set('tn', input.transactionNote.trim().slice(0, 60));
  }
  if (input.transactionRef?.trim()) {
    params.set('tr', input.transactionRef.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 35));
  }
  return `upi://pay?${params.toString()}`;
}

export function validateSafeImageDataUrl(
  rawDataUrl: string,
  maxBytes = 2 * 1024 * 1024
): { valid: boolean; normalized?: string; error?: string } {
  const trimmed = (rawDataUrl || '').trim();
  if (!trimmed) {
    return { valid: true, normalized: undefined };
  }
  const match = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    return {
      valid: false,
      error: 'Only PNG, JPG, or WebP image files are supported (SVG files are not allowed).',
    };
  }
  const base64Body = match[2].replace(/\s+/g, '');
  const approxBytes = Math.floor((base64Body.length * 3) / 4);
  if (approxBytes > maxBytes) {
    return {
      valid: false,
      error: `Image is too large. Please upload an image smaller than ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    };
  }
  return { valid: true, normalized: `data:${match[1].toLowerCase()};base64,${base64Body}` };
}

export function calculateRemainingDays(expiryDateIso?: string | null, nowMs: number = Date.now()): number {
  if (!expiryDateIso) return 0;
  const expiryMs = parseSubscriptionExpiryMs(expiryDateIso);
  if (Number.isNaN(expiryMs) || expiryMs <= nowMs) return 0;
  return Math.ceil((expiryMs - nowMs) / (24 * 60 * 60 * 1000));
}

export function normalizeIndianPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    return `+${digits}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export function buildPhoneLockKey(normalizedPhone: string): string {
  const digits = normalizedPhone.replace(/\D/g, '');
  return `phone_${digits}`;
}

export function buildEmailLockKey(email: string): string {
  const clean = email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .slice(0, 96);
  return `email_${clean}`;
}

export function generateHotelLoginId(hotelName: string): string {
  const prefix = (hotelName || 'HTL')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4)
    .padEnd(3, 'X');
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `DOS-${prefix}-${suffix}`;
}

export interface HotelOwnerAccessDecision {
  allowed: boolean;
  reasonCode: 'ok' | 'pending_approval' | 'suspended' | 'rejected' | 'expired' | 'pending_payment';
  title: string;
  message: string;
  canRenew: boolean;
}

export function evaluateHotelOwnerAccess(
  restaurantStatus: string,
  subscription?: Pick<SubscriptionRecord, 'status' | 'expiryDateIso'> | null,
  rejectionReason?: string,
  nowMs: number = Date.now()
): HotelOwnerAccessDecision {
  const normalizedRestaurantStatus = String(restaurantStatus || '').trim().toLowerCase();

  if (normalizedRestaurantStatus === 'suspended') {
    return {
      allowed: false,
      reasonCode: 'suspended',
      title: 'Hotel Account Suspended',
      message:
        'Your hotel account has been suspended by the platform administrator. Please contact DineOS support to reactivate your workspace.',
      canRenew: false,
    };
  }
  if (normalizedRestaurantStatus === 'rejected') {
    return {
      allowed: false,
      reasonCode: 'rejected',
      title: 'Hotel Registration Rejected',
      message: rejectionReason
        ? `Registration could not be approved: ${rejectionReason}`
        : 'Your hotel registration was rejected by the platform administrator. Please contact support or submit a corrected payment.',
      canRenew: true,
    };
  }
  if (normalizedRestaurantStatus === 'pending_approval') {
    return {
      allowed: false,
      reasonCode: 'pending_approval',
      title: 'Account & Payment Pending Super Admin Approval',
      message:
        'Your registration has been received. Your Hotel Owner Dashboard will unlock immediately once the Super Admin approves your account or verifies your payment.',
      canRenew: true,
    };
  }

  if (subscription) {
    const normalizedSubStatus = String(subscription.status || '').trim().toLowerCase();
    if (normalizedSubStatus === 'suspended' || normalizedSubStatus === 'cancelled') {
      return {
        allowed: false,
        reasonCode: 'suspended',
        title: 'Subscription Suspended',
        message: 'Your subscription is currently suspended. Please renew or contact platform support.',
        canRenew: true,
      };
    }
    if (normalizedSubStatus === 'pending_verification') {
      return {
        allowed: false,
        reasonCode: 'pending_payment',
        title: 'Subscription Payment Under Verification',
        message:
          'Your manual payment submission is awaiting Super Admin approval. Dashboard access activates automatically once verified.',
        canRenew: false,
      };
    }
    const expiryMs = parseSubscriptionExpiryMs(subscription.expiryDateIso);
    if (
      normalizedSubStatus === 'expired' ||
      normalizedSubStatus === 'past_due' ||
      (!Number.isNaN(expiryMs) && expiryMs <= nowMs)
    ) {
      return {
        allowed: false,
        reasonCode: 'expired',
        title: 'Your Subscription Has Expired. Please Renew Your Subscription to Continue.',
        message:
          'Your subscription validity period has ended. Paid dashboard modules, KDS, waiter panel, billing, and menu management are paused until you renew your subscription and Super Admin verifies payment.',
        canRenew: true,
      };
    }
  }

  return {
    allowed: true,
    reasonCode: 'ok',
    title: 'Active',
    message: 'Workspace access active.',
    canRenew: true,
  };
}

export function formatInr(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: safe % 1 === 0 ? 0 : 2,
  }).format(safe);
}

export function toDateFromFirestore(value: unknown): Date {
  if (!value) return new Date();
  if (value instanceof Date) return value;
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

export function formatIstTime(value: unknown): string {
  const date = toDateFromFirestore(value);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatIstDateTime(value: unknown): string {
  const date = toDateFromFirestore(value);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatIstDate(value: unknown): string {
  const date = toDateFromFirestore(value);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function slugifyRestaurantName(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

export interface TenantAuthorizationContext {
  uid: string;
  role: UserRole;
  tenantId: string | null;
  membershipActive: boolean;
}

export function assertTenantAccess(
  actor: TenantAuthorizationContext,
  targetTenantId: string
): { allowed: boolean; reason?: string } {
  if (!actor.uid) {
    return { allowed: false, reason: 'Authentication required' };
  }
  if (actor.role === 'super_admin') {
    return { allowed: true };
  }
  if (!actor.membershipActive) {
    return { allowed: false, reason: 'Membership is revoked or inactive' };
  }
  if (!actor.tenantId || actor.tenantId !== targetTenantId) {
    return { allowed: false, reason: 'Cross-tenant access denied' };
  }
  return { allowed: true };
}

export type AppModule =
  | 'super_admin'
  | 'owner_dashboard'
  | 'menu_management'
  | 'table_management'
  | 'staff_management'
  | 'billing'
  | 'reports'
  | 'kds'
  | 'waiter_panel'
  | 'reviews'
  | 'settings';

export function isOwnerRole(role: UserRole): boolean {
  return role === 'owner' || role === 'hotel_owner';
}

export function isKitchenRole(role: UserRole): boolean {
  return role === 'kitchen' || role === 'kitchen_staff';
}

export function formatRoleLabel(role: UserRole | string): string {
  switch (role) {
    case 'super_admin':
      return 'Super Admin';
    case 'hotel_owner':
    case 'owner':
      return 'Hotel Owner';
    case 'manager':
      return 'Manager';
    case 'waiter':
      return 'Waiter';
    case 'kitchen_staff':
    case 'kitchen':
      return 'Kitchen Staff';
    case 'customer':
      return 'Customer';
    default:
      return role.replace(/_/g, ' ');
  }
}

const OWNER_MODULES: AppModule[] = [
  'owner_dashboard',
  'menu_management',
  'table_management',
  'staff_management',
  'billing',
  'reports',
  'kds',
  'waiter_panel',
  'reviews',
  'settings',
];

const ROLE_MODULE_MATRIX: Record<UserRole, AppModule[]> = {
  super_admin: ['super_admin', ...OWNER_MODULES],
  hotel_owner: OWNER_MODULES,
  owner: OWNER_MODULES,
  manager: OWNER_MODULES,
  waiter: ['waiter_panel', 'table_management', 'billing'],
  kitchen_staff: ['kds'],
  kitchen: ['kds'],
  customer: [],
};

export function canAccessModule(role: UserRole, module: AppModule): boolean {
  return ROLE_MODULE_MATRIX[role]?.includes(module) ?? false;
}

export const TERMINAL_ORDER_STATUSES: OrderStatus[] = ['Completed', 'Rejected', 'Cancelled'];

const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  Pending: ['Accepted', 'Preparing', 'Rejected', 'Cancelled'],
  Accepted: ['Preparing', 'Ready', 'Cancelled'],
  Preparing: ['Ready', 'Cancelled'],
  Ready: ['Served', 'Completed'],
  Served: ['Completed'],
  Completed: [],
  Rejected: [],
  Cancelled: [],
};

export function canTransitionOrderStatus(
  role: UserRole,
  currentStatus: OrderStatus,
  nextStatus: OrderStatus
): { allowed: boolean; reason?: string } {
  if (role === 'customer') {
    return { allowed: false, reason: 'Customers cannot modify order status' };
  }
  if (role === 'super_admin') {
    return { allowed: true };
  }
  if (TERMINAL_ORDER_STATUSES.includes(currentStatus)) {
    return { allowed: false, reason: `Order is already in terminal state (${currentStatus})` };
  }
  if (!ALLOWED_ORDER_TRANSITIONS[currentStatus]?.includes(nextStatus)) {
    return { allowed: false, reason: `Invalid transition from ${currentStatus} to ${nextStatus}` };
  }
  if (isKitchenRole(role)) {
    const kitchenAllowed: OrderStatus[] = ['Accepted', 'Preparing', 'Ready', 'Rejected'];
    if (!kitchenAllowed.includes(nextStatus)) {
      return { allowed: false, reason: 'Kitchen staff can only move orders to Accepted, Preparing, Ready, or Rejected' };
    }
  }
  if (role === 'waiter') {
    const waiterAllowed: OrderStatus[] = ['Accepted', 'Served', 'Completed', 'Cancelled'];
    if (!waiterAllowed.includes(nextStatus)) {
      return { allowed: false, reason: 'Waiters can only mark orders Accepted, Served, Completed, or Cancelled' };
    }
  }
  return { allowed: true };
}

export interface RequestedOrderItemInput {
  menuItemId: string;
  quantity: number;
  variantName?: string;
  addonNames?: string[];
  instructions?: string;
}

export interface OrderPricingResult {
  valid: boolean;
  error?: string;
  itemsSummary: OrderSummaryLine[];
  subtotalInr: number;
  discountInr: number;
  cgstInr: number;
  sgstInr: number;
  serviceChargeInr: number;
  totalInr: number;
}

export function calculateValidatedOrderTotals(
  requestedItems: RequestedOrderItemInput[],
  catalogItems: MenuItem[],
  taxConfig: { cgstPct: number; sgstPct: number; serviceChargePct: number; discountInr?: number }
): OrderPricingResult {
  if (!Array.isArray(requestedItems) || requestedItems.length === 0) {
    return {
      valid: false,
      error: 'Order must contain at least one menu item.',
      itemsSummary: [],
      subtotalInr: 0,
      discountInr: 0,
      cgstInr: 0,
      sgstInr: 0,
      serviceChargeInr: 0,
      totalInr: 0,
    };
  }

  const catalogById = new Map(catalogItems.map((item) => [item.id, item]));
  const itemsSummary: OrderSummaryLine[] = [];
  let subtotal = 0;

  for (const req of requestedItems) {
    const menuItem = catalogById.get(req.menuItemId);
    if (!menuItem) {
      return {
        valid: false,
        error: `Menu item (${req.menuItemId}) does not belong to this restaurant.`,
        itemsSummary: [],
        subtotalInr: 0,
        discountInr: 0,
        cgstInr: 0,
        sgstInr: 0,
        serviceChargeInr: 0,
        totalInr: 0,
      };
    }
    if (!menuItem.isAvailable) {
      return {
        valid: false,
        error: `${menuItem.name} is currently unavailable.`,
        itemsSummary: [],
        subtotalInr: 0,
        discountInr: 0,
        cgstInr: 0,
        sgstInr: 0,
        serviceChargeInr: 0,
        totalInr: 0,
      };
    }
    const qty = Math.floor(Number(req.quantity));
    if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
      return {
        valid: false,
        error: `Invalid quantity for ${menuItem.name}.`,
        itemsSummary: [],
        subtotalInr: 0,
        discountInr: 0,
        cgstInr: 0,
        sgstInr: 0,
        serviceChargeInr: 0,
        totalInr: 0,
      };
    }

    let unitPrice = menuItem.priceInr;
    let resolvedVariantName: string | undefined;

    if (req.variantName) {
      const variant = menuItem.variants.find((v) => v.name === req.variantName);
      if (!variant) {
        return {
          valid: false,
          error: `Variant "${req.variantName}" is not valid for ${menuItem.name}.`,
          itemsSummary: [],
          subtotalInr: 0,
          discountInr: 0,
          cgstInr: 0,
          sgstInr: 0,
          serviceChargeInr: 0,
          totalInr: 0,
        };
      }
      unitPrice += variant.priceDeltaInr;
      resolvedVariantName = variant.name;
    }

    const resolvedAddonNames: string[] = [];
    if (Array.isArray(req.addonNames)) {
      for (const addonName of req.addonNames) {
        const addon = menuItem.addons.find((a) => a.name === addonName);
        if (!addon) {
          return {
            valid: false,
            error: `Add-on "${addonName}" is not valid for ${menuItem.name}.`,
            itemsSummary: [],
            subtotalInr: 0,
            discountInr: 0,
            cgstInr: 0,
            sgstInr: 0,
            serviceChargeInr: 0,
            totalInr: 0,
          };
        }
        unitPrice += addon.priceInr;
        resolvedAddonNames.push(addon.name);
      }
    }

    const lineTotal = roundInr(unitPrice * qty);
    subtotal = roundInr(subtotal + lineTotal);

    itemsSummary.push({
      menuItemId: menuItem.id,
      name: menuItem.name,
      dietaryType: menuItem.dietaryType,
      ...(resolvedVariantName ? { variantName: resolvedVariantName } : {}),
      addonNames: resolvedAddonNames,
      quantity: qty,
      unitPriceInr: roundInr(unitPrice),
      lineTotalInr: lineTotal,
      prepStatus: 'Pending',
      ...(req.instructions?.trim() ? { instructions: req.instructions.trim().slice(0, 200) } : {}),
    });
  }

  const rawDiscount = Math.max(0, Number(taxConfig.discountInr || 0));
  const discountInr = roundInr(Math.min(rawDiscount, subtotal));
  const taxableBase = Math.max(0, roundInr(subtotal - discountInr));

  const cgstInr = roundInr((taxableBase * Math.max(0, taxConfig.cgstPct)) / 100);
  const sgstInr = roundInr((taxableBase * Math.max(0, taxConfig.sgstPct)) / 100);
  const serviceChargeInr = roundInr((taxableBase * Math.max(0, taxConfig.serviceChargePct)) / 100);
  const totalInr = roundInr(taxableBase + cgstInr + sgstInr + serviceChargeInr);

  return {
    valid: true,
    itemsSummary,
    subtotalInr: subtotal,
    discountInr,
    cgstInr,
    sgstInr,
    serviceChargeInr,
    totalInr,
  };
}

export function roundInr(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Strictly counts ONLY Verified, Approved, or Paid payments toward revenue.
 * Pending, pending_verification, Failed, Rejected, and Refunded transactions are NEVER counted as revenue.
 */
export function calculateVerifiedRevenue(payments: Pick<PaymentRecord, 'status' | 'amountInr'>[]): number {
  return roundInr(
    payments.reduce((sum, payment) => {
      if (payment.status === 'Verified' || payment.status === 'Approved' || payment.status === 'Paid') {
        return sum + Math.max(0, Number(payment.amountInr) || 0);
      }
      return sum;
    }, 0)
  );
}

/**
 * Counts MRR strictly from currently active paid subscriptions (not trial, past_due, or expired).
 */
export function calculateActiveMrr(subscriptions: Pick<SubscriptionRecord, 'status' | 'monthlyAmountInr' | 'expiryDateIso'>[]): number {
  const now = Date.now();
  return roundInr(
    subscriptions.reduce((sum, sub) => {
      const expiryMs = parseSubscriptionExpiryMs(sub.expiryDateIso);
      const normalizedStatus = String(sub.status || '').trim().toLowerCase();
      if (normalizedStatus === 'active' && !Number.isNaN(expiryMs) && expiryMs > now) {
        return sum + Math.max(0, Number(sub.monthlyAmountInr) || 0);
      }
      return sum;
    }, 0)
  );
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const sanitized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(sanitized)) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
}

export function buildOrdersCsv(orders: OrderRecord[]): string {
  const headers = [
    'Order Number',
    'Date & Time (IST)',
    'Table',
    'Source',
    'Customer',
    'Status',
    'Payment Status',
    'Payment Method',
    'Subtotal (INR)',
    'Discount (INR)',
    'CGST (INR)',
    'SGST (INR)',
    'Service Charge (INR)',
    'Total (INR)',
  ];

  const rows = orders.map((order) => [
    order.orderNumber,
    formatIstDateTime(order.createdAt),
    order.tableNumber,
    order.orderSource.toUpperCase(),
    order.customerName,
    order.status,
    order.paymentStatus,
    order.paymentMethod || 'Unassigned',
    order.subtotalInr.toFixed(2),
    order.discountInr.toFixed(2),
    order.cgstInr.toFixed(2),
    order.sgstInr.toFixed(2),
    order.serviceChargeInr.toFixed(2),
    order.totalInr.toFixed(2),
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}
