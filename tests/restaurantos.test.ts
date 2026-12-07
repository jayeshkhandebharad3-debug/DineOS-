import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertTenantAccess,
  buildEmailLockKey,
  buildOrdersCsv,
  buildPhoneLockKey,
  buildUpiPaymentUri,
  calculateActiveMrr,
  calculateExpiryIso,
  calculateMonthlyExpiryIso,
  calculatePlanExpiryIso,
  calculateRemainingDays,
  calculateValidatedOrderTotals,
  calculateVerifiedRevenue,
  canAccessModule,
  canTransitionOrderStatus,
  DEFAULT_FREE_TRIAL_DAYS,
  evaluateHotelOwnerAccess,
  generateHotelLoginId,
  getPlanDefinition,
  hasPlanFeature,
  isSubscriptionOperational,
  normalizeIndianPhone,
  normalizePlanId,
  parseSubscriptionExpiryMs,
  validateExternalHttpUrl,
  validateSafeImageDataUrl,
  validateUpiId,
  validateUpiTransactionId,
} from '../src/lib/domainLogic';
import {
  buildEscPosPayloadBytes,
  buildEscPosReceiptText,
  buildPrintableBillHtml,
  buildTestPrintBill,
} from '../src/lib/billPrint';
import { buildStandalonePdfFromJpegDataUrl } from '../src/lib/brandedQrGenerator';
import os from 'node:os';
import { CashfreePaymentProvider } from '../src/lib/paymentProvider';
import {
  buildPublicMenuPath,
  buildPublicMenuUrl,
  parsePublicMenuLocation,
  toPublicAccessibleOrigin,
} from '../src/lib/publicUrl';
import {
  FOOD_TYPE_OPTIONS,
  MASTER_MENU_CATEGORIES,
  MASTER_MENU_DISHES,
} from '../src/lib/indianMenuLibrary';
import {
  CART_EXPIRY_MS,
  clearPersistedCart,
  clearPersistedOrderRef,
  getOrCreateCustomerDeviceSessionId,
  loadPersistedCart,
  loadPersistedOrderRef,
  purgeExpiredPersistedData,
  rehydrateCartFromLiveMenu,
  savePersistedCart,
  savePersistedOrderRef,
  type StorageLike,
} from '../src/lib/customerCartStorage';
import {
  CrossTenantAccessError,
  DineOsTenantStore,
  normalizeDobInput,
  StoreValidationError,
} from '../src/lib/tenantStore';
import {
  AnnouncementDedupeTracker,
  extractKdsNewOrderEvents,
  extractWaiterPanelEvents,
  formatSpokenTableNumber,
  formatVoiceAnnouncementText,
  loadVoiceSettings,
  saveVoiceSettings,
  VoiceAnnouncementQueue,
  type SpeechAdapter,
  type VoiceAnnouncementType,
  type VoiceStorageLike,
} from '../src/lib/voiceAnnouncementEngine';
import type { DiningTable, MenuItem, OrderRecord, WaiterCall } from '../src/types/domain';

const SAMPLE_CATALOG: MenuItem[] = [
  {
    id: 'item_paneer',
    tenantId: 'tenant_spice_courtyard',
    ownerUid: 'owner_a',
    memberUids: ['owner_a'],
    categoryId: 'cat_1',
    name: 'Smoked Paneer Tikka',
    description: 'Char-grilled cottage cheese',
    priceInr: 385,
    dietaryType: 'veg',
    isAvailable: true,
    isPublic: true,
    prepTimeMinutes: 14,
    variants: [
      { name: 'Regular', priceDeltaInr: 0 },
      { name: 'Family Platter', priceDeltaInr: 180 },
    ],
    addons: [
      { name: 'Extra Mint Chutney', priceInr: 35 },
      { name: 'Garlic Butter', priceInr: 45 },
    ],
  },
  {
    id: 'item_sold_out',
    tenantId: 'tenant_spice_courtyard',
    ownerUid: 'owner_a',
    memberUids: ['owner_a'],
    categoryId: 'cat_1',
    name: 'Sold Out Special',
    description: 'Unavailable dish',
    priceInr: 250,
    dietaryType: 'veg',
    isAvailable: false,
    isPublic: true,
    prepTimeMinutes: 10,
    variants: [],
    addons: [],
  },
];

describe('1. Multi-Tenant Isolation', () => {
  it('allows active member within their own tenant', () => {
    const res = assertTenantAccess(
      { uid: 'u1', role: 'owner', tenantId: 'tenant_a', membershipActive: true },
      'tenant_a'
    );
    expect(res.allowed).toBe(true);
  });

  it('denies cross-tenant access for owner or staff of another restaurant', () => {
    const res = assertTenantAccess(
      { uid: 'u1', role: 'owner', tenantId: 'tenant_a', membershipActive: true },
      'tenant_b'
    );
    expect(res.allowed).toBe(false);
    expect(res.reason).toContain('Cross-tenant');
  });

  it('denies revoked or inactive tenant memberships', () => {
    const res = assertTenantAccess(
      { uid: 'u2', role: 'waiter', tenantId: 'tenant_a', membershipActive: false },
      'tenant_a'
    );
    expect(res.allowed).toBe(false);
  });

  it('denies unauthenticated callers', () => {
    const res = assertTenantAccess(
      { uid: '', role: 'customer', tenantId: null, membershipActive: false },
      'tenant_a'
    );
    expect(res.allowed).toBe(false);
  });

  it('allows platform Super Admin across tenants', () => {
    const res = assertTenantAccess(
      { uid: 'admin_1', role: 'super_admin', tenantId: null, membershipActive: true },
      'tenant_b'
    );
    expect(res.allowed).toBe(true);
  });
});

describe('2. Role-Based Module Permissions', () => {
  it('restricts Super Admin console strictly to super_admin', () => {
    expect(canAccessModule('super_admin', 'super_admin')).toBe(true);
    expect(canAccessModule('owner', 'super_admin')).toBe(false);
    expect(canAccessModule('manager', 'super_admin')).toBe(false);
    expect(canAccessModule('waiter', 'super_admin')).toBe(false);
    expect(canAccessModule('kitchen', 'super_admin')).toBe(false);
  });

  it('scopes kitchen staff strictly to KDS', () => {
    expect(canAccessModule('kitchen', 'kds')).toBe(true);
    expect(canAccessModule('kitchen', 'owner_dashboard')).toBe(false);
    expect(canAccessModule('kitchen', 'billing')).toBe(false);
    expect(canAccessModule('kitchen', 'staff_management')).toBe(false);
  });

  it('scopes waiter to waiter_panel, table_management, and billing only', () => {
    expect(canAccessModule('waiter', 'waiter_panel')).toBe(true);
    expect(canAccessModule('waiter', 'table_management')).toBe(true);
    expect(canAccessModule('waiter', 'billing')).toBe(true);
    expect(canAccessModule('waiter', 'menu_management')).toBe(false);
    expect(canAccessModule('waiter', 'settings')).toBe(false);
  });

  it('blocks public customer role from all private operational modules', () => {
    expect(canAccessModule('customer', 'owner_dashboard')).toBe(false);
    expect(canAccessModule('customer', 'kds')).toBe(false);
    expect(canAccessModule('customer', 'reports')).toBe(false);
  });
});

describe('3. Server-Side Order Creation & GST Calculation', () => {
  it('accurately computes variants, add-ons, discount, CGST, SGST, and service charge', () => {
    const result = calculateValidatedOrderTotals(
      [
        {
          menuItemId: 'item_paneer',
          quantity: 2,
          variantName: 'Family Platter', // 385 + 180 = 565
          addonNames: ['Extra Mint Chutney'], // +35 => 600 per unit => 1200 subtotal
        },
      ],
      SAMPLE_CATALOG,
      { cgstPct: 2.5, sgstPct: 2.5, serviceChargePct: 5, discountInr: 100 }
    );

    expect(result.valid).toBe(true);
    expect(result.subtotalInr).toBe(1200);
    expect(result.discountInr).toBe(100);
    // Taxable base = 1100
    expect(result.cgstInr).toBe(27.5);
    expect(result.sgstInr).toBe(27.5);
    expect(result.serviceChargeInr).toBe(55);
    expect(result.totalInr).toBe(1210);
  });

  it('rejects items not belonging to the tenant catalog', () => {
    const result = calculateValidatedOrderTotals(
      [{ menuItemId: 'foreign_tenant_item', quantity: 1 }],
      SAMPLE_CATALOG,
      { cgstPct: 2.5, sgstPct: 2.5, serviceChargePct: 0 }
    );
    expect(result.valid).toBe(false);
    expect(result.error).toContain('does not belong');
  });

  it('rejects unavailable / sold-out items', () => {
    const result = calculateValidatedOrderTotals(
      [{ menuItemId: 'item_sold_out', quantity: 1 }],
      SAMPLE_CATALOG,
      { cgstPct: 2.5, sgstPct: 2.5, serviceChargePct: 0 }
    );
    expect(result.valid).toBe(false);
    expect(result.error).toContain('unavailable');
  });

  it('rejects tampered/invalid variant or add-on names', () => {
    const result = calculateValidatedOrderTotals(
      [{ menuItemId: 'item_paneer', quantity: 1, variantName: 'Free Dish Hack' }],
      SAMPLE_CATALOG,
      { cgstPct: 2.5, sgstPct: 2.5, serviceChargePct: 0 }
    );
    expect(result.valid).toBe(false);
  });

  it('preserves sanitized special instructions and quantities on validated QR order lines', () => {
    const result = calculateValidatedOrderTotals(
      [
        {
          menuItemId: 'item_paneer',
          quantity: 3,
          instructions: '  Less spicy, Jain preparation  ',
        },
      ],
      SAMPLE_CATALOG,
      { cgstPct: 2.5, sgstPct: 2.5, serviceChargePct: 0 }
    );
    expect(result.valid).toBe(true);
    expect(result.itemsSummary).toHaveLength(1);
    expect(result.itemsSummary[0].quantity).toBe(3);
    expect(result.itemsSummary[0].instructions).toBe('Less spicy, Jain preparation');
    expect(result.subtotalInr).toBe(1155);
  });
});

describe('4. Order Status Workflow & Role Transitions', () => {
  it('allows kitchen staff to move Pending -> Preparing -> Ready', () => {
    expect(canTransitionOrderStatus('kitchen', 'Pending', 'Preparing').allowed).toBe(true);
    expect(canTransitionOrderStatus('kitchen', 'Preparing', 'Ready').allowed).toBe(true);
  });

  it('blocks kitchen staff from marking orders Completed or Served', () => {
    expect(canTransitionOrderStatus('kitchen', 'Ready', 'Served').allowed).toBe(false);
    expect(canTransitionOrderStatus('kitchen', 'Ready', 'Completed').allowed).toBe(false);
  });

  it('allows waiter to mark Ready -> Served -> Completed', () => {
    expect(canTransitionOrderStatus('waiter', 'Ready', 'Served').allowed).toBe(true);
    expect(canTransitionOrderStatus('waiter', 'Served', 'Completed').allowed).toBe(true);
  });

  it('locks terminal statuses (Completed, Rejected, Cancelled) against reopening', () => {
    expect(canTransitionOrderStatus('owner', 'Completed', 'Preparing').allowed).toBe(false);
    expect(canTransitionOrderStatus('owner', 'Rejected', 'Accepted').allowed).toBe(false);
    expect(canTransitionOrderStatus('owner', 'Cancelled', 'Pending').allowed).toBe(false);
  });

  it('prevents public customers from mutating order status', () => {
    expect(canTransitionOrderStatus('customer', 'Pending', 'Accepted').allowed).toBe(false);
  });
});

describe('5. Honest Revenue, MRR & Subscription Feature Gating', () => {
  it('never counts Pending, Failed, or Refunded payments toward revenue', () => {
    const total = calculateVerifiedRevenue([
      { status: 'Verified', amountInr: 1999 },
      { status: 'Paid', amountInr: 999 },
      { status: 'Pending', amountInr: 499 },
      { status: 'Failed', amountInr: 1999 },
      { status: 'Refunded', amountInr: 999 },
    ]);
    expect(total).toBe(2998);
  });

  it('calculates active MRR strictly from non-expired active subscriptions', () => {
    const future = new Date(Date.now() + 86_400_000 * 15).toISOString();
    const past = new Date(Date.now() - 86_400_000 * 2).toISOString();
    const mrr = calculateActiveMrr([
      { status: 'active', monthlyAmountInr: 1999, expiryDateIso: future },
      { status: 'active', monthlyAmountInr: 999, expiryDateIso: past }, // expired
      { status: 'trial', monthlyAmountInr: 499, expiryDateIso: future }, // trial != MRR
      { status: 'expired', monthlyAmountInr: 999, expiryDateIso: past },
    ]);
    expect(mrr).toBe(1999);
  });

  it('enables QR ordering, KDS & waiter calls in Starter while gating Professional CSV/floor and Premium GST/multi-branch by tier', () => {
    expect(hasPlanFeature('starter', 'qr_menu')).toBe(true);
    expect(hasPlanFeature('starter', 'qr_ordering')).toBe(true);
    expect(hasPlanFeature('starter', 'kds')).toBe(true);
    expect(hasPlanFeature('starter', 'waiter_calls')).toBe(true);
    expect(hasPlanFeature('starter', 'reports_csv')).toBe(false);
    expect(hasPlanFeature('starter', 'table_management')).toBe(false);
    expect(hasPlanFeature('starter', 'gst_billing')).toBe(false);
    expect(hasPlanFeature('starter', 'multi_branch')).toBe(false);
    expect(hasPlanFeature('professional', 'waiter_calls')).toBe(true);
    expect(hasPlanFeature('professional', 'reports_csv')).toBe(true);
    expect(hasPlanFeature('professional', 'gst_billing')).toBe(false);
    expect(hasPlanFeature('premium', 'gst_billing')).toBe(true);
    expect(hasPlanFeature('premium', 'multi_branch')).toBe(true);
  });

  it('validates subscription operational status by status & expiry', () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    expect(isSubscriptionOperational({ status: 'active', expiryDateIso: future })).toBe(true);
    expect(isSubscriptionOperational({ status: 'active', expiryDateIso: past })).toBe(false);
    expect(isSubscriptionOperational({ status: 'expired', expiryDateIso: future })).toBe(false);
  });
});

describe('6. Cashfree Payment Provider & CSV Export Safety', () => {
  it('verifies valid Cashfree HMAC-SHA256 webhook signatures and rejects forged payloads', () => {
    const secret = 'test_cashfree_webhook_secret_2026';
    const prevSecret = process.env.CASHFREE_WEBHOOK_SECRET;
    process.env.CASHFREE_WEBHOOK_SECRET = secret;
    try {
      const provider = new CashfreePaymentProvider();

      const timestamp = '1760000000';
      const rawBody = JSON.stringify({
        type: 'PAYMENT_SUCCESS_WEBHOOK',
        data: {
          order: { order_id: 'ROS-1001' },
          payment: { payment_status: 'SUCCESS' },
        },
      });
      const validSig = crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}${rawBody}`)
        .digest('base64');

      const ok = provider.verifyWebhookSignature(rawBody, validSig, timestamp);
      expect(ok.valid).toBe(true);
      expect(ok.gatewayOrderId).toBe('ROS-1001');
      expect(ok.paymentStatus).toBe('SUCCESS');

      const forged = provider.verifyWebhookSignature(rawBody, 'forged_sig', timestamp);
      expect(forged.valid).toBe(false);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.CASHFREE_WEBHOOK_SECRET;
      } else {
        process.env.CASHFREE_WEBHOOK_SECRET = prevSecret;
      }
    }
  });

  it('neutralizes CSV formula injection in exported order reports', () => {
    const mockOrder: OrderRecord = {
      id: 'ord_1',
      orderNumber: 'ROS-001',
      tenantId: 't1',
      ownerUid: 'o1',
      memberUids: ['o1'],
      tableId: 'tbl_1',
      tableNumber: 'T-01',
      idempotencyKey: 'idem_1',
      orderSource: 'qr',
      status: 'Completed',
      paymentStatus: 'Paid',
      paymentMethod: 'UPI',
      customerName: '=CMD("calc")',
      itemsSummary: [],
      subtotalInr: 100,
      discountInr: 0,
      cgstInr: 2.5,
      sgstInr: 2.5,
      serviceChargeInr: 0,
      totalInr: 105,
    };
    const csv = buildOrdersCsv([mockOrder]);
    expect(csv).toContain("'=CMD");
  });
});

describe('7. Firestore Security Rules Structural Audit', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');

  it('enforces default-deny catch-all and email_verified checks', () => {
    expect(rulesText).toContain('match /{document=**}');
    expect(rulesText).toContain('allow read, write: if false;');
    expect(rulesText).toContain('request.auth.token.email_verified == true');
  });

  it('covers all 19 multi-tenant collections with explicit match blocks', () => {
    const collections = [
      'users',
      'admins',
      'plans',
      'restaurants',
      'restaurantSettings',
      'memberships',
      'subscriptions',
      'payments',
      'categories',
      'menuItems',
      'tables',
      'qrTokens',
      'orders',
      'orderItems',
      'waiterCalls',
      'staff',
      'reviews',
      'auditLogs',
      'supportTickets',
    ];
    for (const col of collections) {
      expect(rulesText).toContain(`match /${col}/`);
    }
  });

  it('enforces immutable auditLogs and terminal order state lock', () => {
    expect(rulesText).toMatch(/match \/auditLogs\/\{logId\}[\s\S]*allow update: if false;[\s\S]*allow delete: if false;/);
    expect(rulesText).toContain("!(existing().status in ['Completed', 'Rejected', 'Cancelled'])");
    expect(rulesText).toContain("incoming().status == 'Pending'");
    expect(rulesText).toContain("incoming().paymentStatus == 'Unpaid'");
  });
});

describe('8. Public QR Code URL & Route Parsing (No Restricted ais-dev 403 Links)', () => {
  it('converts restricted AI Studio ais-dev preview URLs to public ais-pre shared URLs', () => {
    expect(
      toPublicAccessibleOrigin(
        'https://ais-dev-yfu74flesfcfzhd5cwn3p6-476319847905.asia-southeast1.run.app'
      )
    ).toBe('https://ais-pre-yfu74flesfcfzhd5cwn3p6-476319847905.asia-southeast1.run.app');
  });

  it('preserves custom production domains unchanged', () => {
    expect(toPublicAccessibleOrigin('https://menu.spicecourtyard.in/dashboard')).toBe(
      'https://menu.spicecourtyard.in'
    );
  });

  it('builds canonical /menu/{restaurantSlug}/{tableToken} URLs', () => {
    expect(buildPublicMenuPath('spice-courtyard-pune', 'qr_spice_t1')).toBe(
      '/menu/spice-courtyard-pune/qr_spice_t1'
    );
    expect(
      buildPublicMenuUrl(
        'spice-courtyard-pune',
        'qr_spice_t1',
        'https://ais-dev-yfu74flesfcfzhd5cwn3p6-476319847905.asia-southeast1.run.app'
      )
    ).toBe(
      'https://ais-pre-yfu74flesfcfzhd5cwn3p6-476319847905.asia-southeast1.run.app/menu/spice-courtyard-pune/qr_spice_t1'
    );
  });

  it('parses both canonical /menu/{slug}/{token} and legacy /?menu={slug}&token={token} URLs', () => {
    expect(parsePublicMenuLocation('/menu/spice-courtyard-pune/qr_spice_t1', '')).toEqual({
      slug: 'spice-courtyard-pune',
      tokenId: 'qr_spice_t1',
    });
    expect(parsePublicMenuLocation('/menu/dakshin-filter-house/', '')).toEqual({
      slug: 'dakshin-filter-house',
      tokenId: undefined,
    });
    expect(
      parsePublicMenuLocation('/', '?menu=konkan-coast-kitchen&token=qr_konkan_t1')
    ).toEqual({
      slug: 'konkan-coast-kitchen',
      tokenId: 'qr_konkan_t1',
    });
    expect(parsePublicMenuLocation('/', '')).toBeNull();
  });
});

describe('9. Phase 1 Role-Based Security, Hotel Isolation & Portal Safety', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
  const loginPagesText = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/auth/PortalLoginPages.tsx'),
    'utf-8'
  );

  it('grants hotel_owner full hotel management modules while blocking super_admin console', () => {
    expect(canAccessModule('hotel_owner', 'super_admin')).toBe(false);
    expect(canAccessModule('hotel_owner', 'owner_dashboard')).toBe(true);
    expect(canAccessModule('hotel_owner', 'menu_management')).toBe(true);
    expect(canAccessModule('hotel_owner', 'table_management')).toBe(true);
    expect(canAccessModule('hotel_owner', 'billing')).toBe(true);
    expect(canAccessModule('hotel_owner', 'reports')).toBe(true);
    expect(canAccessModule('hotel_owner', 'kds')).toBe(true);
    expect(canAccessModule('hotel_owner', 'waiter_panel')).toBe(true);
  });

  it('scopes kitchen_staff strictly to KDS and limits order transitions to kitchen prep stages', () => {
    expect(canAccessModule('kitchen_staff', 'kds')).toBe(true);
    expect(canAccessModule('kitchen_staff', 'super_admin')).toBe(false);
    expect(canAccessModule('kitchen_staff', 'owner_dashboard')).toBe(false);
    expect(canAccessModule('kitchen_staff', 'menu_management')).toBe(false);
    expect(canTransitionOrderStatus('kitchen_staff', 'Pending', 'Preparing').allowed).toBe(true);
    expect(canTransitionOrderStatus('kitchen_staff', 'Preparing', 'Ready').allowed).toBe(true);
    expect(canTransitionOrderStatus('kitchen_staff', 'Ready', 'Served').allowed).toBe(false);
    expect(canTransitionOrderStatus('kitchen_staff', 'Ready', 'Completed').allowed).toBe(false);
  });

  it('enforces strict hotel-wise data isolation for hotel_owner while allowing super_admin cross-hotel oversight', () => {
    expect(
      assertTenantAccess(
        { uid: 'owner_hotel_a', role: 'hotel_owner', tenantId: 'hotel_a', membershipActive: true },
        'hotel_a'
      ).allowed
    ).toBe(true);
    expect(
      assertTenantAccess(
        { uid: 'owner_hotel_a', role: 'hotel_owner', tenantId: 'hotel_a', membershipActive: true },
        'hotel_b'
      ).allowed
    ).toBe(false);
    expect(
      assertTenantAccess(
        { uid: 'platform_owner', role: 'super_admin', tenantId: null, membershipActive: true },
        'hotel_b'
      ).allowed
    ).toBe(true);
  });

  it('validates Phase 1 roles and approval statuses in firestore.rules while keeping unapproved hotels private', () => {
    expect(rulesText).toContain("'hotel_owner'");
    expect(rulesText).toContain("'kitchen_staff'");
    expect(rulesText).toContain("'pending_approval'");
    expect(rulesText).toContain("'rejected'");
    // Public read of restaurants remains strictly limited to active or trial hotels
    expect(rulesText).toContain("existing().status in ['active', 'trial']");
    expect(rulesText).toContain("resource.data.status in ['active', 'trial']");
  });

  it('contains zero hardcoded passwords, zero OTP flows, and zero public registration links in portal login components', () => {
    expect(loginPagesText).not.toMatch(/password\s*[:=]\s*['"`][^'"`]+['"`]/i);
    expect(loginPagesText).not.toMatch(/admin123|secret123|superadmin123/i);
    expect(loginPagesText).not.toContain('/api/otp/');
    expect(loginPagesText).not.toContain('/register-hotel');
    expect(loginPagesText).toContain('signInWithGoogle');
    expect(loginPagesText).toContain('signInSuperAdminWithCredentials');
    expect(loginPagesText).toContain('/super-admin-recovery');
    expect(loginPagesText).toContain('signInHotelOwnerWithLoginId');
  });
});

describe('10. DineOS Super Admin Hotel Management, Login ID Auth & Strict Multi-Tenant Isolation', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
  const storageRulesText = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf-8');
  const marketingText = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/marketing/MarketingSite.tsx'),
    'utf-8'
  );
  const serverText = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');

  it('normalizes Indian phone numbers and generates unique DineOS Hotel Login IDs', () => {
    expect(normalizeIndianPhone('9876543210')).toBe('+919876543210');
    expect(normalizeIndianPhone('+91 98765 43210')).toBe('+919876543210');
    expect(normalizeIndianPhone('123')).toBeNull();

    expect(buildPhoneLockKey('+919876543210')).toBe('phone_919876543210');
    expect(buildEmailLockKey('Owner@Hotel.IN')).toMatch(/^email_/);

    const id1 = generateHotelLoginId('Royal Maratha Palace');
    const id2 = generateHotelLoginId('Royal Maratha Palace');
    expect(id1).toMatch(/^DOS-[A-Z0-9]{2,6}-\d{4}$/);
    expect(id2).toMatch(/^DOS-[A-Z0-9]{2,6}-\d{4}$/);
  });

  it('calculates subscription expiry and remaining days accurately', () => {
    expect(DEFAULT_FREE_TRIAL_DAYS).toBe(5);
    const freeTrial = getPlanDefinition('free_trial');
    expect(freeTrial.monthlyPriceInr).toBe(0);
    expect(freeTrial.durationDays).toBe(5);
    expect(freeTrial.isTrial).toBe(true);

    const start = new Date('2026-06-01T00:00:00.000Z');
    const expiry = calculateExpiryIso(5, start);
    expect(expiry).toBe('2026-06-06T00:00:00.000Z');
    expect(calculateRemainingDays(expiry, start.getTime())).toBe(5);
    expect(calculateRemainingDays(expiry, new Date('2026-06-07T00:00:00.000Z').getTime())).toBe(0);
  });

  it('enforces Hotel Owner access gate across active, trial, pending, suspended, rejected, and expired states', () => {
    const future = new Date(Date.now() + 86_400_000 * 4).toISOString();
    const past = new Date(Date.now() - 86_400_000 * 1).toISOString();

    expect(
      evaluateHotelOwnerAccess('active', { status: 'active', expiryDateIso: future }).allowed
    ).toBe(true);
    expect(
      evaluateHotelOwnerAccess('trial', { status: 'trial', expiryDateIso: future }).allowed
    ).toBe(true);
    expect(
      evaluateHotelOwnerAccess('suspended', { status: 'active', expiryDateIso: future }).allowed
    ).toBe(false);
    expect(
      evaluateHotelOwnerAccess('trial', { status: 'trial', expiryDateIso: past }).allowed
    ).toBe(false);
  });

  it('exposes Hotel Login & approval-gated Register Your Hotel on DineOS homepage with zero OTP endpoints', () => {
    // Public homepage has exact DineOS hero headings, Hotel Login, and approval-gated Register Your Hotel
    expect(marketingText).toContain('Transform Your Restaurant with DineOS');
    expect(marketingText).toContain('तुमच्या हॉटेलचे संपूर्ण व्यवस्थापन आता एका स्मार्ट डिजिटल प्लॅटफॉर्मवर.');
    expect(marketingText).toContain('Hotel Login');
    expect(marketingText).toContain('Register Your Hotel');
    expect(marketingText).toContain('onOpenRegistrationStatus');

    // Server has zero OTP or 2Factor endpoints
    expect(serverText).not.toContain('/api/otp/');
    expect(serverText).not.toContain('TWOFACTOR_API_KEY');
    expect(serverText).toContain('/api/auth/hotel-login');
    expect(serverText).toContain('/api/public/registrations');
    expect(serverText).toContain('/api/admin/registrations');
    expect(serverText).toContain('/api/admin/payment-settings');
    expect(serverText).toContain('/api/admin/hotels');
    expect(serverText).toContain('/api/tenant/workspace');
  });

  it('enforces end-to-end Super Admin Hotel Creation, Login ID + Password Auth, First-Login Password Change, Public QR Ordering, and STRICT Hotel A vs Hotel B Isolation', () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `dineos-isolation-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );

    try {
      const store = new DineOsTenantStore({
        filePath: tmpFile,
        sessionSecret: 'dineos_test_session_secret_2026',
      });
      const adminActor = { uid: 'super_admin_test', email: 'jayeshkhandebharad3@gmail.com' };

      // 1. Super Admin adds Hotel A and Hotel B with unique Login IDs and initial temp passwords
      const hotelA = store.createHotelByAdmin(
        {
          name: 'Hotel Sahyadri Grand',
          ownerName: 'Rajesh Patil',
          phone: '9822011111',
          email: 'rajesh@sahyadrigrand.in',
          address: 'FC Road, Shivajinagar',
          city: 'Pune',
          planId: 'professional',
          subscriptionStartDate: '2026-06-01',
          subscriptionExpiryDate: '2027-06-01',
          status: 'active',
          tempPassword: 'TempPassA#2026',
        },
        adminActor
      );

      const hotelB = store.createHotelByAdmin(
        {
          name: 'Hotel Konkan Spice',
          ownerName: 'Sneha Deshmukh',
          phone: '9822022222',
          email: 'sneha@konkanspice.in',
          address: 'Marine Drive, Ratnagiri',
          city: 'Ratnagiri',
          planId: 'premium',
          subscriptionStartDate: '2026-06-01',
          subscriptionExpiryDate: '2027-06-01',
          status: 'active',
          tempPassword: 'TempPassB#2026',
        },
        adminActor
      );

      const tenantIdA = hotelA.hotel.tenantId;
      const tenantIdB = hotelB.hotel.tenantId;

      expect(hotelA.loginId).toMatch(/^DOS-[A-Z0-9]+-\d{4}$/);
      expect(hotelB.loginId).toMatch(/^DOS-[A-Z0-9]+-\d{4}$/);
      expect(hotelA.loginId).not.toBe(hotelB.loginId);
      expect(tenantIdA).not.toBe(tenantIdB);

      // 2. Hotel A logs in with Unique Login ID + Password (NO OTP!)
      expect(() => store.authenticateHotelOwner(hotelA.loginId, 'WrongPass123')).toThrow(
        StoreValidationError
      );

      const loginA = store.authenticateHotelOwner(hotelA.loginId, 'TempPassA#2026');
      expect(loginA.session.tenantId).toBe(tenantIdA);
      expect(loginA.session.mustChangePassword).toBe(true);

      const loginB = store.authenticateHotelOwner(hotelB.loginId, 'TempPassB#2026');
      expect(loginB.session.tenantId).toBe(tenantIdB);

      // Verify signed session tokens decode cleanly and reject tampering
      const verifiedA = store.verifySessionToken(loginA.token);
      expect(verifiedA.valid).toBe(true);
      expect(verifiedA.payload?.tenantId).toBe(tenantIdA);
      expect(store.verifySessionToken(`${loginA.token}tamper`).valid).toBe(false);

      // 3. Hotel A changes temporary password after first login
      const changed = store.changeOwnPassword(
        tenantIdA,
        'TempPassA#2026',
        'NewPrivatePassA#99'
      );
      expect(changed.session.mustChangePassword).toBe(false);
      expect(() => store.authenticateHotelOwner(hotelA.loginId, 'TempPassA#2026')).toThrow(
        StoreValidationError
      );
      const loginA2 = store.authenticateHotelOwner(hotelA.loginId, 'NewPrivatePassA#99');
      expect(loginA2.session.mustChangePassword).toBe(false);

      // 4. Hotel A adds its own category & menu item; Hotel B adds its own category & menu item
      const catA = store.createCategory(tenantIdA, { name: 'Pune Specials' });
      const catB = store.createCategory(tenantIdB, { name: 'Konkan Seafood' });
      const dishA = store.createMenuItem(tenantIdA, {
        categoryId: catA.id,
        name: 'Sahyadri Special Misal',
        description: 'Authentic Pune spicy misal',
        priceInr: 180,
        dietaryType: 'veg',
      });
      const dishB = store.createMenuItem(tenantIdB, {
        categoryId: catB.id,
        name: 'Ratnagiri Surmai Thali',
        description: 'Fresh coastal fish thali',
        priceInr: 520,
        dietaryType: 'non_veg',
      });

      const wsA = store.getTenantWorkspace(tenantIdA);
      const wsB = store.getTenantWorkspace(tenantIdB);

      // Verify Hotel A workspace ONLY contains Hotel A dishes, NEVER Hotel B dishes
      expect(wsA.menuItems.some((m) => m.id === dishA.id)).toBe(true);
      expect(wsA.menuItems.some((m) => m.id === dishB.id)).toBe(false);
      // Verify Hotel B workspace ONLY contains Hotel B dishes, NEVER Hotel A dishes
      expect(wsB.menuItems.some((m) => m.id === dishB.id)).toBe(true);
      expect(wsB.menuItems.some((m) => m.id === dishA.id)).toBe(false);

      // 5. Public QR Menu & Customer Ordering routes strictly to owning hotel
      const tableA = wsA.tables[0];
      const pubMenuA = store.getPublicMenu(hotelA.hotel.slug, tableA.qrTokenId);
      expect(pubMenuA).not.toBeNull();
      expect(pubMenuA?.restaurant.tenantId).toBe(tenantIdA);
      expect(pubMenuA?.menuItems.some((m) => m.id === dishA.id)).toBe(true);
      expect(pubMenuA?.menuItems.some((m) => m.id === dishB.id)).toBe(false);

      const qrOrderA = store.createPublicQrOrder({
        restaurantSlug: hotelA.hotel.slug,
        tokenId: tableA.qrTokenId,
        customerName: 'Amit Kulkarni',
        requestedItems: [{ menuItemId: dishA.id, quantity: 2, instructions: 'Extra pav' }],
      });
      expect(qrOrderA.tenantId).toBe(tenantIdA);
      expect(qrOrderA.subtotalInr).toBe(360);

      // Hotel A settles its own QR order through valid order lifecycle; Hotel B settles its own staff order
      store.updateOrder(tenantIdA, qrOrderA.id, { status: 'Accepted' });
      store.updateOrder(tenantIdA, qrOrderA.id, { status: 'Preparing' });
      store.updateOrder(tenantIdA, qrOrderA.id, { status: 'Ready' });
      store.updateOrder(tenantIdA, qrOrderA.id, { status: 'Served' });
      store.updateOrder(tenantIdA, qrOrderA.id, {
        status: 'Completed',
        paymentStatus: 'Paid',
        paymentMethod: 'UPI',
      });

      const staffOrderB = store.createStaffOrder(tenantIdB, {
        tableId: wsB.tables[0].id,
        customerName: 'Coastal Guest',
        requestedItems: [{ menuItemId: dishB.id, quantity: 1 }],
      });
      store.updateOrder(tenantIdB, staffOrderB.id, { status: 'Preparing' });
      store.updateOrder(tenantIdB, staffOrderB.id, { status: 'Ready' });
      store.updateOrder(tenantIdB, staffOrderB.id, { status: 'Served' });
      store.updateOrder(tenantIdB, staffOrderB.id, {
        status: 'Completed',
        paymentStatus: 'Paid',
        paymentMethod: 'Cash',
      });

      // 6. STRICT CROSS-TENANT ISOLATION CHECKS (Hotel A <-> Hotel B MUST THROW 403)
      expect(() => store.assertTenantBoundary(tenantIdA, tenantIdB)).toThrow(
        CrossTenantAccessError
      );
      expect(() => store.assertTenantBoundary(tenantIdB, tenantIdA)).toThrow(
        CrossTenantAccessError
      );
      expect(() => store.updateMenuItem(tenantIdA, dishB.id, { priceInr: 1 })).toThrow(
        CrossTenantAccessError
      );
      expect(() => store.deleteMenuItem(tenantIdB, dishA.id)).toThrow(CrossTenantAccessError);
      expect(() =>
        store.updateOrder(tenantIdA, staffOrderB.id, { status: 'Cancelled' })
      ).toThrow(CrossTenantAccessError);
      expect(() => store.deleteTable(tenantIdB, tableA.id)).toThrow(CrossTenantAccessError);

      // Verify Hotel A orders/sales NEVER bleed into Hotel B and vice versa
      const reportA = store.getIsolatedHotelReportForAdmin(tenantIdA);
      const reportB = store.getIsolatedHotelReportForAdmin(tenantIdB);
      expect(reportA.summary.totalOrders).toBe(1);
      expect(reportB.summary.totalOrders).toBe(1);
      expect(reportA.summary.totalSalesInr).toBe(qrOrderA.totalInr);
      expect(reportB.summary.totalSalesInr).toBe(staffOrderB.totalInr);
      expect(reportA.orders.every((o) => o.tenantId === tenantIdA)).toBe(true);
      expect(reportB.orders.every((o) => o.tenantId === tenantIdB)).toBe(true);

      // 7. Super Admin suspends Hotel B -> Login DENIED immediately with HTTP 403
      store.updateHotelByAdmin(tenantIdB, { status: 'suspended' }, adminActor);
      try {
        store.authenticateHotelOwner(hotelB.loginId, 'TempPassB#2026');
        throw new Error('Expected suspended hotel login to throw');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(403);
      }

      // 8. Admin-Assisted Forgot Password & Super Admin Reset Password
      const resetReq = store.requestAdminAssistedPasswordReset(hotelA.loginId);
      expect(resetReq.accepted).toBe(true);
      store.resetHotelPasswordByAdmin(tenantIdA, 'AdminReset#2026', adminActor);
      const postResetLogin = store.authenticateHotelOwner(hotelA.loginId, 'AdminReset#2026');
      expect(postResetLogin.session.mustChangePassword).toBe(true);

      // 9. Super Admin deletes Hotel B (requires exact hotel name confirmation)
      expect(() => store.deleteHotelByAdmin(tenantIdB, 'Wrong Name', adminActor)).toThrow();
      store.deleteHotelByAdmin(tenantIdB, 'Hotel Konkan Spice', adminActor);
      expect(
        store.getPlatformOverviewForAdmin().hotels.some((h) => h.hotel.tenantId === tenantIdB)
      ).toBe(false);
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup error
      }
    }
  });

  it('hardens Firestore and Storage rules for tenant isolation and admin controls', () => {
    expect(rulesText).toContain('match /ownerLogins/{loginId}');
    expect(rulesText).toContain('allow list: if isSuperAdmin();');
    expect(rulesText).toContain('match /platformConfig/{configId}');
    expect(storageRulesText).toContain('match /payment-screenshots/{tenantId}/{ownerUid}/{fileName}');
    expect(storageRulesText).toContain('5 * 1024 * 1024');
  });
});

describe('11. Super Admin Authentication, DOB Recovery & Strict Access Isolation', () => {
  it('normalizes DOB inputs consistently across / and - separators and rejects invalid dates', () => {
    expect(normalizeDobInput('26/09/2003')).toBe('26/09/2003');
    expect(normalizeDobInput('26-09-2003')).toBe('26/09/2003');
    expect(normalizeDobInput('26/9/2003')).toBe('26/09/2003');
    expect(normalizeDobInput(' 26-9-2003 ')).toBe('26/09/2003');
    expect(normalizeDobInput('26.09.2003')).toBe('26/09/2003');
    expect(normalizeDobInput('31/02/2003')).toBeNull();
    expect(normalizeDobInput('invalid-date')).toBeNull();
    expect(normalizeDobInput('')).toBeNull();
  });

  it('verifies Super Admin login, DOB recovery (26/09/2003 & 26-09-2003), old session invalidation, lockout, and Hotel Owner isolation', () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `dineos-superadmin-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );
    const prevEnvPass = process.env.SUPER_ADMIN_PASSWORD;
    process.env.SUPER_ADMIN_PASSWORD = 'InitialOwnerPass#2026';

    try {
      const store = new DineOsTenantStore({
        filePath: tmpFile,
        sessionSecret: 'dineos_superadmin_test_secret_2026',
      });

      // 1. Existing credentials login succeeds with SUPER_ADMIN role
      const login1 = store.authenticateSuperAdmin(
        'jayeshkhandebharad3@gmail.com',
        'InitialOwnerPass#2026'
      );
      expect(login1.session.role).toBe('super_admin');
      expect(login1.session.canonicalRole).toBe('SUPER_ADMIN');
      expect(login1.session.email).toBe('jayeshkhandebharad3@gmail.com');
      expect(store.verifySuperAdminSessionToken(login1.token).valid).toBe(true);

      // Incorrect password rejected
      expect(() =>
        store.authenticateSuperAdmin('jayeshkhandebharad3@gmail.com', 'WrongAdminPass!')
      ).toThrow(StoreValidationError);

      // 2. Create a Hotel Owner account and verify strict session & recovery isolation
      const hotel = store.createHotelByAdmin(
        {
          name: 'Hotel Deccan Heritage',
          ownerName: 'Vikram Joshi',
          phone: '9822099999',
          email: 'vikram@deccanheritage.in',
          address: 'JM Road',
          city: 'Pune',
          planId: 'professional',
          subscriptionStartDate: '2026-06-01',
          subscriptionExpiryDate: '2027-06-01',
          status: 'active',
          tempPassword: 'HotelPass#2026',
        },
        { uid: login1.session.uid, email: login1.session.email }
      );
      const hotelLogin = store.authenticateHotelOwner(hotel.loginId, 'HotelPass#2026');

      // Hotel Owner token CANNOT verify as Super Admin; Super Admin token CANNOT verify as Hotel Owner
      expect(store.verifySuperAdminSessionToken(hotelLogin.token).valid).toBe(false);
      expect(store.verifySessionToken(login1.token).valid).toBe(false);

      // Hotel Owner Login ID and Hotel Owner email are BLOCKED from Super Admin recovery (403)
      try {
        store.verifySuperAdminRecoveryQuestion(hotel.loginId, '26/09/2003');
        throw new Error('Expected Hotel Login ID to be rejected');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(403);
      }

      try {
        store.verifySuperAdminRecoveryQuestion('vikram@deccanheritage.in', '26/09/2003');
        throw new Error('Expected Hotel Owner email to be rejected');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(403);
      }

      // 3. Incorrect DOB rejected without revealing the answer
      try {
        store.verifySuperAdminRecoveryQuestion('jayeshkhandebharad3@gmail.com', '15/08/1999');
        throw new Error('Expected wrong DOB to fail');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(401);
        expect((err as Error).message).not.toContain('26/09/2003');
        expect((err as Error).message).not.toContain('2003');
      }

      // 4. Correct DOB works with BOTH 26/09/2003 and 26-09-2003
      const verifiedSlash = store.verifySuperAdminRecoveryQuestion(
        'jayeshkhandebharad3@gmail.com',
        '26/09/2003'
      );
      expect(verifiedSlash.verified).toBe(true);
      expect(verifiedSlash.recoveryToken.startsWith('sar_v1.')).toBe(true);

      const verifiedDash = store.verifySuperAdminRecoveryQuestion(
        'jayeshkhandebharad3@gmail.com',
        '26-09-2003'
      );
      expect(verifiedDash.verified).toBe(true);

      // 5. Confirm New Password mismatch rejected
      expect(() =>
        store.resetSuperAdminPasswordWithRecoveryToken(
          verifiedDash.recoveryToken,
          'NewSuperPass#2026',
          'MismatchPass#2026'
        )
      ).toThrow(StoreValidationError);

      // 6. Save new password -> hashes with scrypt & INVALIDATES old Super Admin sessions
      const resetRes = store.resetSuperAdminPasswordWithRecoveryToken(
        verifiedDash.recoveryToken,
        'NewSuperPass#2026',
        'NewSuperPass#2026'
      );
      expect(resetRes.ok).toBe(true);
      expect(resetRes.sessionVersion).toBeGreaterThan(login1.session.sessionVersion);

      // Old session token is immediately invalidated
      expect(store.verifySuperAdminSessionToken(login1.token).valid).toBe(false);

      // Single-use recovery token cannot be replayed
      expect(() =>
        store.resetSuperAdminPasswordWithRecoveryToken(
          verifiedDash.recoveryToken,
          'AnotherPass#2026',
          'AnotherPass#2026'
        )
      ).toThrow(StoreValidationError);

      // Old password no longer works; new password succeeds
      expect(() =>
        store.authenticateSuperAdmin('jayeshkhandebharad3@gmail.com', 'InitialOwnerPass#2026')
      ).toThrow(StoreValidationError);

      const login2 = store.authenticateSuperAdmin(
        'jayeshkhandebharad3@gmail.com',
        'NewSuperPass#2026'
      );
      expect(login2.session.role).toBe('super_admin');
      expect(login2.session.canonicalRole).toBe('SUPER_ADMIN');
      expect(store.verifySuperAdminSessionToken(login2.token).valid).toBe(true);

      // Existing hotel account remains completely untouched & working
      expect(store.authenticateHotelOwner(hotel.loginId, 'HotelPass#2026').session.tenantId).toBe(
        hotel.hotel.tenantId
      );

      // 7. Repeated incorrect DOB attempts trigger temporary lockout (429)
      for (let i = 0; i < 4; i++) {
        expect(() =>
          store.verifySuperAdminRecoveryQuestion('jayeshkhandebharad3@gmail.com', '01/01/2000')
        ).toThrow(StoreValidationError);
      }
      try {
        store.verifySuperAdminRecoveryQuestion('jayeshkhandebharad3@gmail.com', '01/01/2000');
        throw new Error('Expected 5th failed attempt to lock recovery');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(429);
      }
    } finally {
      if (prevEnvPass === undefined) {
        delete process.env.SUPER_ADMIN_PASSWORD;
      } else {
        process.env.SUPER_ADMIN_PASSWORD = prevEnvPass;
      }
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup error
      }
    }
  });

  it('never exposes Super Admin DOB answer or credentials in frontend files and keeps Forgot Password Super Admin only', () => {
    const portalText = fs.readFileSync(
      path.resolve(__dirname, '../src/components/auth/PortalLoginPages.tsx'),
      'utf-8'
    );
    const recoveryText = fs.readFileSync(
      path.resolve(__dirname, '../src/components/auth/SuperAdminRecoveryPage.tsx'),
      'utf-8'
    );
    const authCtxText = fs.readFileSync(
      path.resolve(__dirname, '../src/contexts/AuthContext.tsx'),
      'utf-8'
    );

    for (const src of [portalText, recoveryText, authCtxText]) {
      expect(src).not.toContain('26/09/2003');
      expect(src).not.toContain('26-09-2003');
    }

    // Super Admin login links to /super-admin-recovery; Hotel Owner section does NOT
    expect(portalText).toContain('/super-admin-recovery');
    const hotelOwnerSection = portalText.slice(portalText.indexOf('export function HotelOwnerLoginPage'));
    expect(hotelOwnerSection).not.toContain('Forgot Password');
    expect(hotelOwnerSection).not.toContain('/super-admin-recovery');
    expect(hotelOwnerSection).not.toContain('What\'s your DOB');
  });
});

describe('12. Responsive Hotel Management Form, Registration Requests, 5-Day Free Demo & Payment QR Workflow', () => {
  const TINY_PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  it('uses mobile-first sticky-header, scrollable-body, sticky-footer dialogs in HotelManagementPanel with zero cutoff', () => {
    const panelText = fs.readFileSync(
      path.resolve(__dirname, '../src/components/admin/HotelManagementPanel.tsx'),
      'utf-8'
    );
    expect(panelText).toContain('max-h-[92dvh]');
    expect(panelText).toContain('flex-1 min-h-0 overflow-y-auto overscroll-contain');
    expect(panelText).toContain('Save & Generate Login ID');
    expect(panelText).toContain('grid-cols-1 sm:grid-cols-2');
    // Old broken centering + overflow-y-auto backdrop pattern must be gone
    expect(panelText).not.toContain('flex items-center justify-center p-4 overflow-y-auto');
  });

  it('verifies complete Free Demo, Decline, Paid Subscription QR, Payment Rejection/Approval, 5-Day Expiry, and Tenant Isolation lifecycle', () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `dineos-reg-qr-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );

    try {
      const store = new DineOsTenantStore({
        filePath: tmpFile,
        sessionSecret: 'dineos_reg_qr_secret_2026',
      });
      const adminActor = { uid: 'super_admin_test', email: 'jayeshkhandebharad3@gmail.com' };

      // 1. Public Registration: 5-Day Free Demo request (MUST NOT auto-create active hotel)
      const demoSubmission = store.submitHotelRegistrationRequest({
        hotelName: 'Hotel Deccan Heritage',
        ownerName: 'Prakash Joshi',
        phone: '9822100001',
        email: 'prakash@deccanheritage.in',
        address: 'JM Road, Deccan Gymkhana',
        city: 'Pune',
        businessType: 'Hotel',
        registrationType: 'free_demo',
        planId: 'free_trial',
      });

      expect(demoSubmission.request.approvalStatus).toBe('Pending Approval');
      expect(demoSubmission.request.paymentStatus).toBe('Not Required (5-Day Free Demo)');
      expect(demoSubmission.verificationCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
      // Zero auto-activated hotel yet
      expect(store.getPlatformOverviewForAdmin().totalRegisteredHotels).toBe(0);

      // 2. Super Admin receives instant notification
      const adminList1 = store.listRegistrationRequestsForAdmin();
      expect(adminList1.unreadNotificationsCount).toBe(1);
      expect(adminList1.notifications[0].type).toBe('new_registration');
      expect(adminList1.notifications[0].requestId).toBe(demoSubmission.request.requestId);

      // Wrong verification code cannot view registration status
      expect(() =>
        store.lookupHotelRegistrationStatus(
          demoSubmission.request.requestId,
          'prakash@deccanheritage.in',
          'WRONG-9999'
        )
      ).toThrow(StoreValidationError);

      // Valid lookup returns Pending Approval
      const demoStatusPending = store.lookupHotelRegistrationStatus(
        demoSubmission.request.requestId,
        'prakash@deccanheritage.in',
        demoSubmission.verificationCode
      );
      expect(demoStatusPending.approvalStatus).toBe('Pending Approval');

      // 3. Super Admin approves 5-Day Free Demo -> Activates 5-day trial without payment & generates Login ID
      const demoApproved = store.acceptRegistrationRequestByAdmin(
        demoSubmission.request.requestId,
        adminActor,
        'Welcome to DineOS 5-Day Free Demo!'
      );
      expect(demoApproved.request.approvalStatus).toBe('Active');
      expect(demoApproved.activated).toBe(true);
      expect(demoApproved.credentials).toBeDefined();
      const demoLoginId = demoApproved.credentials!.loginId;
      const demoTempPass = demoApproved.credentials!.tempPassword;
      const demoTenantId = demoApproved.credentials!.tenantId;
      expect(demoLoginId).toMatch(/^DOS-[A-Z0-9]+-\d{4}$/);
      const demoWsInitial = store.getTenantWorkspace(demoTenantId);
      expect(demoWsInitial.restaurant.status).toBe('trial');
      expect(demoWsInitial.subscription?.status).toBe('trial');

      // Hotel Owner logs in with generated Login ID + temp password and changes password
      const demoLogin = store.authenticateHotelOwner(demoLoginId, demoTempPass);
      expect(demoLogin.session.tenantId).toBe(demoTenantId);
      expect(demoLogin.session.mustChangePassword).toBe(true);
      store.changeOwnPassword(demoTenantId, demoTempPass, 'DeccanOwner#2026');

      // While within 5-day trial, operational writes work
      const demoCat = store.createCategory(demoTenantId, { name: 'Pune Thalis' });
      const demoDish = store.createMenuItem(demoTenantId, {
        categoryId: demoCat.id,
        name: 'Shahi Puran Poli Thali',
        description: 'Traditional festive thali',
        priceInr: 320,
        dietaryType: 'veg',
      });
      expect(demoDish.tenantId).toBe(demoTenantId);

      // 4. Test 5-Day Free Demo Auto-Expiry after 6 days -> operational features restricted with 403
      const sixDaysFutureMs = Date.now() + 6 * 86_400_000;
      const expiredCheck = store.syncSubscriptionExpiry(demoTenantId, sixDaysFutureMs);
      expect(expiredCheck.expired).toBe(true);
      expect(expiredCheck.remainingDays).toBe(0);
      expect(store.getTenantWorkspace(demoTenantId).subscription?.status).toBe('expired');
      // Paid operational actions blocked with 403 once expired
      try {
        store.createCategory(demoTenantId, { name: 'Blocked After Expiry' });
        throw new Error('Expected expired trial write to throw 403');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(403);
      }
      // Hotel owner can still authenticate to see renewal screen
      const expiredLogin = store.authenticateHotelOwner(demoLoginId, 'DeccanOwner#2026');
      expect(expiredLogin.session.tenantId).toBe(demoTenantId);

      // 5. Decline Request Flow with reason
      const declineSub = store.submitHotelRegistrationRequest({
        hotelName: 'Duplicate Test Cafe',
        ownerName: 'Test User',
        phone: '9822100002',
        email: 'dup@testcafe.in',
        address: 'Unknown Street',
        city: 'Nashik',
        businessType: 'Cafe',
        registrationType: 'free_demo',
        planId: 'free_trial',
      });
      const declined = store.declineRegistrationRequestByAdmin(
        declineSub.request.requestId,
        'Duplicate application from same outlet',
        adminActor
      );
      expect(declined.approvalStatus).toBe('Declined');
      expect(declined.declineReason).toContain('Duplicate application');

      // 6. Super Admin Payment Settings (blocks SVG/XSS, accepts valid PNG + UPI ID)
      expect(() =>
        store.updatePlatformPaymentSettings(
          {
            payeeName: 'DineOS Platform',
            upiId: 'dineos@okaxis',
            qrImageDataUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Pjwvc2NyaXB0Pjwvc3ZnPg==',
          },
          adminActor
        )
      ).toThrow(StoreValidationError);

      const savedSettings = store.updatePlatformPaymentSettings(
        {
          payeeName: 'DineOS Subscriptions',
          upiId: 'dineos@okaxis',
          qrImageDataUrl: TINY_PNG_DATA_URL,
          paymentInstructions: 'Scan and pay exact subscription amount via UPI.',
        },
        adminActor
      );
      expect(savedSettings.upiId).toBe('dineos@okaxis');
      expect(savedSettings.qrImageDataUrl).toBe(TINY_PNG_DATA_URL);

      // 7. Paid Subscription Registration -> Approve & Send QR -> Submit Proof (NO auto-approval!) -> Reject -> Re-submit -> Approve Payment
      const paidSub = store.submitHotelRegistrationRequest({
        hotelName: 'Hotel Konkan Pearl',
        ownerName: 'Ananya Sawant',
        phone: '9822100003',
        email: 'ananya@konkanpearl.in',
        address: 'Bhatye Beach Road',
        city: 'Ratnagiri',
        businessType: 'Restaurant',
        registrationType: 'paid_subscription',
        planId: 'professional',
      });
      expect(paidSub.request.approvalStatus).toBe('Pending Approval');
      expect(paidSub.request.amountInr).toBe(999);

      // Super Admin accepts paid request -> sends Platform Payment QR, hotel NOT activated yet
      const paidApprovedForQr = store.acceptRegistrationRequestByAdmin(
        paidSub.request.requestId,
        adminActor
      );
      expect(paidApprovedForQr.request.approvalStatus).toBe('Approved – Awaiting Payment');
      expect(paidApprovedForQr.request.paymentStatus).toBe('Payment QR Sent');
      expect(paidApprovedForQr.activated).toBe(false);
      expect(paidApprovedForQr.credentials).toBeUndefined();

      // Owner views Payment QR on Registration Status page
      const ownerQrView = store.lookupHotelRegistrationStatus(
        paidSub.request.requestId,
        'ananya@konkanpearl.in',
        paidSub.verificationCode
      );
      expect(ownerQrView.paymentQr?.upiId).toBe('dineos@okaxis');
      expect(ownerQrView.paymentQr?.qrImageDataUrl).toBe(TINY_PNG_DATA_URL);
      expect(ownerQrView.paymentQr?.amountInr).toBe(999);

      // Owner uploads payment screenshot + UPI Transaction ID -> MUST NOT auto-approve!
      const proofSubmitted = store.submitRegistrationPaymentProof({
        requestId: paidSub.request.requestId,
        email: 'ananya@konkanpearl.in',
        verificationCode: paidSub.verificationCode,
        upiTransactionId: 'UTR429800112233',
        screenshotDataUrl: TINY_PNG_DATA_URL,
        screenshotFileName: 'upi-receipt.png',
      });
      expect(proofSubmitted.approvalStatus).toBe('Payment Verification Pending');
      expect(proofSubmitted.paymentStatus).toBe('Submitted – Pending Verification');
      expect(proofSubmitted.activatedLoginId).toBeUndefined();

      // Super Admin rejects invalid payment proof -> stays inactive with rejection reason
      const rejectedPay = store.rejectRegistrationPaymentByAdmin(
        paidSub.request.requestId,
        'UTR reference not found in statement',
        adminActor
      );
      expect(rejectedPay.approvalStatus).toBe('Approved – Awaiting Payment');
      expect(rejectedPay.paymentStatus).toBe('Rejected');

      // Owner re-submits valid payment proof
      store.submitRegistrationPaymentProof({
        requestId: paidSub.request.requestId,
        email: 'ananya@konkanpearl.in',
        verificationCode: paidSub.verificationCode,
        upiTransactionId: 'UTR429899887766',
        screenshotDataUrl: TINY_PNG_DATA_URL,
        screenshotFileName: 'valid-upi-receipt.png',
      });

      // Super Admin verifies & approves payment -> activates paid subscription & generates unique Login ID
      const paidActivated = store.approveRegistrationPaymentByAdmin(
        paidSub.request.requestId,
        adminActor,
        'Verified ₹999 UTR429899887766'
      );
      expect(paidActivated.request.approvalStatus).toBe('Active');
      expect(paidActivated.request.paymentStatus).toBe('Approved');
      const paidLoginId = paidActivated.credentials.loginId;
      const paidTempPass = paidActivated.credentials.tempPassword;
      const paidTenantId = paidActivated.credentials.tenantId;
      expect(paidLoginId).not.toBe(demoLoginId);
      expect(paidTenantId).not.toBe(demoTenantId);

      // Paid hotel owner logs in cleanly and has strictly isolated workspace
      const paidLogin = store.authenticateHotelOwner(paidLoginId, paidTempPass);
      expect(paidLogin.session.tenantId).toBe(paidTenantId);
      const paidWs = store.getTenantWorkspace(paidTenantId);
      expect(paidWs.payments.some((p) => p.gatewayReference === 'UTR429899887766')).toBe(true);
      expect(paidWs.menuItems.some((m) => m.id === demoDish.id)).toBe(false);
      expect(() => store.assertTenantBoundary(paidTenantId, demoTenantId)).toThrow(
        CrossTenantAccessError
      );

      // Mark notifications read clears unread counter
      const marked = store.markAdminNotificationsRead();
      expect(marked.unreadNotificationsCount).toBe(0);
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup error
      }
    }
  });
});

describe('13. Ready-Made Indian Restaurant Menu Library, Food Type Seeding & Strict Custom Pricing', () => {
  const TINY_PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  it('ships exactly 8 Indian categories, 87 dishes with unique existing local food images, and zero default prices', () => {
    expect(MASTER_MENU_CATEGORIES.length).toBe(8);
    expect(MASTER_MENU_DISHES.length).toBe(87);
    expect(FOOD_TYPE_OPTIONS.length).toBe(3);

    const seenIds = new Set<string>();
    const seenImages = new Set<string>();
    for (const dish of MASTER_MENU_DISHES) {
      expect(seenIds.has(dish.id)).toBe(false);
      seenIds.add(dish.id);

      expect(seenImages.has(dish.imageUrl)).toBe(false);
      seenImages.add(dish.imageUrl);

      // No fixed default price property on library dishes
      expect('priceInr' in (dish as unknown as Record<string, unknown>)).toBe(false);

      // Local food image file exists on disk and is non-empty
      expect(dish.imageUrl.startsWith('/src/assets/images/menu/')).toBe(true);
      const diskPath = path.resolve(__dirname, '..', dish.imageUrl.slice(1));
      expect(fs.existsSync(diskPath)).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(1000);
    }

    // All 3 Food Type hero photos exist on disk
    for (const opt of FOOD_TYPE_OPTIONS) {
      const diskPath = path.resolve(__dirname, '..', opt.imageUrl.slice(1));
      expect(fs.existsSync(diskPath)).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(5000);
    }
  });

  it('seeds matching unpublished draft menus for Pure Veg, Non-Veg, and Both hotels, enforces custom pricing, and isolates hotels', () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `dineos-menu-library-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );

    try {
      const store = new DineOsTenantStore({
        filePath: tmpFile,
        sessionSecret: 'dineos_menu_lib_secret_2026',
      });
      const adminActor = { uid: 'super_admin_test', email: 'jayeshkhandebharad3@gmail.com' };

      // 1. PURE VEG hotel registration -> Super Admin approval -> Veg-only draft menu
      const vegReg = store.submitHotelRegistrationRequest({
        hotelName: 'Hotel Annapurna Pure Veg',
        ownerName: 'Suresh Patil',
        phone: '9822300001',
        email: 'suresh@annapurnaveg.in',
        address: 'FC Road',
        city: 'Pune',
        businessType: 'Restaurant',
        foodType: 'pure_veg',
        registrationType: 'free_demo',
        planId: 'free_trial',
      });
      expect(vegReg.request.foodType).toBe('pure_veg');

      const vegApproved = store.acceptRegistrationRequestByAdmin(
        vegReg.request.requestId,
        adminActor,
        'Approved Pure Veg demo'
      );
      const vegTenantId = vegApproved.credentials!.tenantId;
      const vegWs = store.getTenantWorkspace(vegTenantId);
      expect(vegWs.restaurant.foodType).toBe('pure_veg');
      expect(vegWs.menuItems.length).toBe(70);
      expect(vegWs.menuItems.every((m) => m.dietaryType === 'veg')).toBe(true);
      expect(
        vegWs.menuItems.every(
          (m) => m.isDraft === true && m.isActive === false && m.isPublic === false && m.priceInr === 0
        )
      ).toBe(true);

      // Customer live QR menu MUST show 0 items while all seeded dishes remain drafts
      const vegTable = store.createTable(vegTenantId, { tableNumber: 'T1', capacity: 4 });
      const vegPublicBefore = store.getPublicMenu(vegWs.restaurant.slug, vegTable.qrToken.tokenId);
      expect(vegPublicBefore).not.toBeNull();
      expect(vegPublicBefore!.menuItems.length).toBe(0);
      expect(vegPublicBefore!.categories.length).toBe(0);

      // Attempting to activate a draft dish with ₹0 MUST fail (400)
      const misalDraft = vegWs.menuItems.find((m) => m.name === 'Misal Pav')!;
      expect(misalDraft).toBeDefined();
      try {
        store.updateMenuItem(vegTenantId, misalDraft.id, {
          priceInr: 0,
          isDraft: false,
          isActive: true,
        });
        throw new Error('Expected zero-price activation to fail');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(400);
      }

      // Attempting to order an unpublished draft dish on public QR endpoint MUST fail (422)
      try {
        store.createPublicQrOrder({
          restaurantSlug: vegWs.restaurant.slug,
          tokenId: vegTable.qrToken.tokenId,
          customerName: 'Aarav',
          requestedItems: [{ menuItemId: misalDraft.id, quantity: 1 }],
        });
        throw new Error('Expected QR order on draft dish to fail');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(422);
      }

      // Blocking unsafe SVG data URL on dish photo upload (400)
      expect(() =>
        store.updateMenuItem(vegTenantId, misalDraft.id, {
          imageUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Pjwvc2NyaXB0Pjwvc3ZnPg==',
        })
      ).toThrow(StoreValidationError);

      // Hotel Owner enters custom price ₹140, uploads a valid PNG photo, marks Today's Special, and activates
      const activatedMisal = store.updateMenuItem(vegTenantId, misalDraft.id, {
        priceInr: 140,
        imageUrl: TINY_PNG_DATA_URL,
        isDraft: false,
        isActive: true,
        isAvailable: true,
        isPopular: true,
        isTodaysSpecial: true,
      });
      expect(activatedMisal.priceInr).toBe(140);
      expect(activatedMisal.isDraft).toBe(false);
      expect(activatedMisal.isActive).toBe(true);
      expect(activatedMisal.isPublic).toBe(true);
      expect(activatedMisal.isTodaysSpecial).toBe(true);
      expect(activatedMisal.imageUrl).toBe(TINY_PNG_DATA_URL);

      // Now Customer QR menu exposes ONLY that 1 activated dish and accepts real QR orders
      const vegPublicAfter = store.getPublicMenu(vegWs.restaurant.slug, vegTable.qrToken.tokenId)!;
      expect(vegPublicAfter.menuItems.length).toBe(1);
      expect(vegPublicAfter.menuItems[0].name).toBe('Misal Pav');
      expect(vegPublicAfter.menuItems[0].priceInr).toBe(140);
      expect(vegPublicAfter.categories.length).toBe(1);

      const qrOrder = store.createPublicQrOrder({
        restaurantSlug: vegWs.restaurant.slug,
        tokenId: vegTable.qrToken.tokenId,
        customerName: 'Aarav',
        requestedItems: [{ menuItemId: misalDraft.id, quantity: 2 }],
      });
      expect(qrOrder.subtotalInr).toBe(280);
      expect(qrOrder.itemsSummary[0].name).toBe('Misal Pav');

      // 2. NON-VEG hotel registration -> Super Admin approval -> Non-Veg mains + veg accompaniments
      const nonVegReg = store.submitHotelRegistrationRequest({
        hotelName: 'Kolhapuri Tambda Pandhra',
        ownerName: 'Mahesh Shinde',
        phone: '9822300002',
        email: 'mahesh@kolhapurifeast.in',
        address: 'Rajarampuri',
        city: 'Kolhapur',
        businessType: 'Hotel',
        foodType: 'non_veg',
        registrationType: 'free_demo',
        planId: 'free_trial',
      });
      const nonVegApproved = store.acceptRegistrationRequestByAdmin(
        nonVegReg.request.requestId,
        adminActor
      );
      const nonVegTenantId = nonVegApproved.credentials!.tenantId;
      const nonVegWs = store.getTenantWorkspace(nonVegTenantId);
      expect(nonVegWs.restaurant.foodType).toBe('non_veg');
      expect(nonVegWs.menuItems.some((m) => m.name === 'Chicken Kolhapuri')).toBe(true);
      expect(nonVegWs.menuItems.some((m) => m.name === 'Mutton Handi')).toBe(true);
      expect(nonVegWs.menuItems.some((m) => m.name === 'Butter Naan')).toBe(true);
      expect(nonVegWs.menuItems.some((m) => m.name === 'Jeera Rice')).toBe(true);
      expect(nonVegWs.menuItems.every((m) => m.isDraft === true && m.priceInr === 0)).toBe(true);

      // Multi-select library import into Non-Veg hotel with custom price + immediate publish
      const importRes = store.importLibraryDishes(nonVegTenantId, {
        dishIds: ['paneer-tikka-masala', 'misal-pav'],
        customPricesByDishId: { 'paneer-tikka-masala': 290 },
        activateImmediately: true,
      });
      expect(importRes.importedItems.length).toBe(2);
      const importedPaneer = importRes.importedItems.find((i) => i.libraryDishId === 'paneer-tikka-masala')!;
      const importedMisal = importRes.importedItems.find((i) => i.libraryDishId === 'misal-pav')!;
      expect(importedPaneer.priceInr).toBe(290);
      expect(importedPaneer.isActive).toBe(true);
      expect(importedPaneer.isDraft).toBe(false);
      // Unpriced imported dish stays a safe draft
      expect(importedMisal.priceInr).toBe(0);
      expect(importedMisal.isDraft).toBe(true);
      expect(importedMisal.isActive).toBe(false);

      // 3. BOTH VEG & NON-VEG hotel -> all 87 dishes across all 8 categories as drafts
      const bothReg = store.submitHotelRegistrationRequest({
        hotelName: 'Hotel Royal Maratha Family Dining',
        ownerName: 'Pravin Pawar',
        phone: '9822300003',
        email: 'pravin@royalmaratha.in',
        address: 'Baner Road',
        city: 'Pune',
        businessType: 'Hotel',
        foodType: 'both',
        registrationType: 'free_demo',
        planId: 'free_trial',
      });
      const bothApproved = store.acceptRegistrationRequestByAdmin(
        bothReg.request.requestId,
        adminActor
      );
      const bothTenantId = bothApproved.credentials!.tenantId;
      const bothWs = store.getTenantWorkspace(bothTenantId);
      expect(bothWs.categories.length).toBe(8);
      expect(bothWs.menuItems.length).toBe(87);
      expect(bothWs.menuItems.every((m) => m.isDraft === true && m.priceInr === 0)).toBe(true);

      // 4. STRICT CROSS-HOTEL ISOLATION:
      // Editing Misal Pav price/photo in Pure Veg Hotel A NEVER affects Both Hotel C or the master library!
      const bothMisal = bothWs.menuItems.find((m) => m.name === 'Misal Pav')!;
      expect(bothMisal.priceInr).toBe(0);
      expect(bothMisal.isDraft).toBe(true);
      expect(bothMisal.imageUrl).toBe('/src/assets/images/menu/misal-pav.jpg');
      // Hotel B cannot modify Hotel A's dish
      expect(() =>
        store.updateMenuItem(nonVegTenantId, misalDraft.id, { priceInr: 999 })
      ).toThrow(CrossTenantAccessError);
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup error
      }
    }
  });
});

// ============================================================================
// SUITE 14: QR TOKEN VALIDATION, ORDER SUBMISSION & MULTI-HOTEL ISOLATION
// ============================================================================
describe('Suite 14: QR Token Validation, Order Submission & Multi-Hotel Isolation', () => {
  it('validates permanent QR tokens across tables, enforces idempotency, delivers to KDS/Waiter, and blocks cross-hotel misuse', () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `dineos-qr-order-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );

    try {
      const store = new DineOsTenantStore({ filePath: tmpFile });
      const adminActor = { uid: 'super_admin_1', email: 'jayeshkhandebharad3@gmail.com' };

      // 1. Bootstrap demo showcase hotel (/menu/jk-multiservices-demo/qr_jkmultiserv_01_ejo5)
      const seed1 = store.ensureDemoShowcaseHotel();
      expect(seed1.created).toBe(true);
      const demoTenantId = seed1.tenantId;

      // Verify existing prices/menu/tokens are preserved if ensureDemoShowcaseHotel() runs again
      const demoWsBefore = store.getTenantWorkspace(demoTenantId);
      const paneerDish = demoWsBefore.menuItems.find((m) => m.name === 'Paneer Tikka Masala')!;
      expect(paneerDish).toBeDefined();
      store.updateMenuItem(demoTenantId, paneerDish.id, { priceInr: 310 });
      const seed2 = store.ensureDemoShowcaseHotel();
      expect(seed2.created).toBe(false);
      const demoWsAfter = store.getTenantWorkspace(demoTenantId);
      expect(demoWsAfter.menuItems.find((m) => m.id === paneerDish.id)!.priceInr).toBe(310);

      // 2. Repeated menu loads keep the permanent QR token unchanged
      const menuT1First = store.getPublicMenu('jk-multiservices-demo', 'qr_jkmultiserv_01_ejo5')!;
      const menuT1Second = store.getPublicMenu('jk-multiservices-demo', 'qr_jkmultiserv_01_ejo5')!;
      expect(menuT1First.qrToken?.tokenId).toBe('qr_jkmultiserv_01_ejo5');
      expect(menuT1Second.qrToken?.tokenId).toBe('qr_jkmultiserv_01_ejo5');
      expect(menuT1First.qrToken?.tableNumber).toBe('T1');
      expect(menuT1First.menuItems.length).toBeGreaterThanOrEqual(5);

      // 3. Submit order on Table T1 via canonical `tokenId` + idempotency key
      const orderT1 = store.createPublicQrOrder({
        restaurantSlug: 'jk-multiservices-demo',
        tokenId: 'qr_jkmultiserv_01_ejo5',
        customerName: 'Rohan Deshmukh',
        notes: 'Less spicy please',
        idempotencyKey: 'idem_t1_order_001',
        requestedItems: [{ menuItemId: paneerDish.id, quantity: 2 }],
      });
      expect(orderT1.tenantId).toBe(demoTenantId);
      expect(orderT1.tableNumber).toBe('T1');
      expect(orderT1.qrTokenId).toBe('qr_jkmultiserv_01_ejo5');
      expect(orderT1.subtotalInr).toBe(620); // 2 * 310
      expect(orderT1.cgstInr).toBe(15.5); // 2.5%
      expect(orderT1.sgstInr).toBe(15.5); // 2.5%
      expect(orderT1.totalInr).toBe(651);
      expect(orderT1.status).toBe('Pending');

      // Duplicate submission with same idempotencyKey returns existing order without duplicating
      const duplicateT1 = store.createPublicQrOrder({
        restaurantSlug: 'jk-multiservices-demo',
        tokenId: 'qr_jkmultiserv_01_ejo5',
        customerName: 'Rohan Deshmukh',
        idempotencyKey: 'idem_t1_order_001',
        requestedItems: [{ menuItemId: paneerDish.id, quantity: 2 }],
      });
      expect(duplicateT1.id).toBe(orderT1.id);

      // 4. Submit order on Table T2 via legacy `tableToken` alias (verifies backward compatibility)
      const misalDish = demoWsAfter.menuItems.find((m) => m.name === 'Misal Pav')!;
      const orderT2 = store.createPublicQrOrder({
        restaurantSlug: 'jk-multiservices-demo',
        tableToken: 'qr_jkmultiserv_02_demo',
        customerName: 'Sneha Kulkarni',
        requestedItems: [{ menuItemId: misalDish.id, quantity: 1 }],
      });
      expect(orderT2.tenantId).toBe(demoTenantId);
      expect(orderT2.tableNumber).toBe('T2');
      expect(orderT2.qrTokenId).toBe('qr_jkmultiserv_02_demo');

      // 5. Verify both orders appear in Hotel A workspace (KDS + Waiter Panel) and live status updates propagate
      const demoWsLive = store.getTenantWorkspace(demoTenantId);
      expect(demoWsLive.orders.length).toBe(2);
      expect(demoWsLive.orders.some((o) => o.id === orderT1.id && o.tableNumber === 'T1')).toBe(true);
      expect(demoWsLive.orders.some((o) => o.id === orderT2.id && o.tableNumber === 'T2')).toBe(true);

      // KDS updates order status -> live customer tracking reflects it strictly with valid Table T1 token + private customerOrderRef
      store.updateOrder(demoTenantId, orderT1.id, { status: 'Preparing' });
      store.updateOrder(demoTenantId, orderT1.id, { status: 'Ready' });
      expect(orderT1.customerOrderRef).toMatch(/^ordref_[a-f0-9]{32}$/);
      // Table token ALONE (without private orderReference) MUST NOT expose customer's order!
      expect(store.getPublicOrderStatus(orderT1.id, 'qr_jkmultiserv_01_ejo5')).toBeNull();
      const liveStatusT1 = store.getPublicOrderStatus(
        orderT1.id,
        'qr_jkmultiserv_01_ejo5',
        orderT1.customerOrderRef
      );
      expect(liveStatusT1?.status).toBe('Ready');
      // Table T2 token CANNOT read Table T1's order status even with ref
      expect(
        store.getPublicOrderStatus(orderT1.id, 'qr_jkmultiserv_02_demo', orderT1.customerOrderRef)
      ).toBeNull();

      // Waiter call with both tokenId and tableToken succeeds
      const wc = store.createPublicWaiterCall({
        restaurantSlug: 'jk-multiservices-demo',
        tableToken: 'qr_jkmultiserv_01_ejo5',
        reason: 'Water Refill',
      });
      expect(wc.tenantId).toBe(demoTenantId);
      expect(wc.tableNumber).toBe('T1');

      // 6. Create a second independent hotel (Hotel B) and verify STRICT cross-hotel isolation
      const hotelB = store.createHotelByAdmin(
        {
          name: 'Deccan Spice Kitchen',
          ownerName: 'Vikram Joshi',
          phone: '9822998877',
          email: 'vikram@deccanspice.in',
          address: 'Kothrud',
          city: 'Pune',
          businessType: 'Restaurant',
          foodType: 'pure_veg',
          planId: 'professional',
          status: 'active',
          subscriptionStartDate: new Date().toISOString().slice(0, 10),
          subscriptionExpiryDate: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
          tempPassword: 'DeccanPassword@123',
        },
        adminActor
      );
      const hotelBTenantId = hotelB.hotel.tenantId;
      const hotelBSlug = hotelB.hotel.slug;
      const hotelBTable = hotelB.qrTokens[0];
      const hotelBMenu = store.getTenantWorkspace(hotelBTenantId).menuItems;
      const hotelBPaneer = hotelBMenu.find((m) => m.name === 'Paneer Tikka Masala')!;
      store.updateMenuItem(hotelBTenantId, hotelBPaneer.id, {
        priceInr: 260,
        isDraft: false,
        isActive: true,
        isAvailable: true,
      });

      // Hotel A token submitted with Hotel B's restaurantSlug MUST be rejected (403)
      try {
        store.getPublicMenu(hotelBSlug, 'qr_jkmultiserv_01_ejo5');
        throw new Error('Expected cross-hotel menu load to fail');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(403);
      }

      try {
        store.createPublicQrOrder({
          restaurantSlug: hotelBSlug,
          tokenId: 'qr_jkmultiserv_01_ejo5',
          customerName: 'Cross Tenant Attacker',
          requestedItems: [{ menuItemId: hotelBPaneer.id, quantity: 1 }],
        });
        throw new Error('Expected cross-hotel QR order to fail');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(403);
      }

      try {
        store.createPublicWaiterCall({
          restaurantSlug: hotelBSlug,
          tokenId: 'qr_jkmultiserv_01_ejo5',
          reason: 'Call Waiter',
        });
        throw new Error('Expected cross-hotel waiter call to fail');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(403);
      }

      // Unknown / invalid QR token MUST fail with 404
      try {
        store.createPublicQrOrder({
          restaurantSlug: 'jk-multiservices-demo',
          tokenId: 'qr_fake_invalid_token_999',
          customerName: 'Invalid Token Guest',
          requestedItems: [{ menuItemId: paneerDish.id, quantity: 1 }],
        });
        throw new Error('Expected invalid token order to fail');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(404);
      }

      // Valid order on Hotel B succeeds and stays strictly isolated inside Hotel B
      const hotelBOrder = store.createPublicQrOrder({
        restaurantSlug: hotelBSlug,
        tokenId: hotelBTable.tokenId,
        customerName: 'Aditi Rao',
        requestedItems: [{ menuItemId: hotelBPaneer.id, quantity: 1 }],
      });
      expect(hotelBOrder.tenantId).toBe(hotelBTenantId);
      expect(store.getTenantWorkspace(hotelBTenantId).orders.length).toBe(1);
      expect(store.getTenantWorkspace(hotelBTenantId).orders[0].id).toBe(hotelBOrder.id);
      // Hotel A NEVER sees Hotel B's order
      expect(
        store.getTenantWorkspace(demoTenantId).orders.some((o) => o.id === hotelBOrder.id)
      ).toBe(false);

      // Verify frontend & server API contract alignment
      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
      const customerSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/customer/CustomerQrMenu.tsx'),
        'utf8'
      );
      expect(serverSrc).toContain('orderReference: customerOrderRef');
      expect(serverSrc).toContain('res.status(200).json({ ok: true, order: result.order, bill: result.bill })');
      expect(serverSrc).toContain('res.status(201).json({ ok: true, waiterCall: call })');
      expect(customerSrc).toContain('tokenId: qrToken.tokenId');
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup error
      }
    }
  });
});

// ============================================================================
// SUITE 15: CUSTOMER CART PERSISTENCE, 30-MIN EXPIRY, PRIVACY & ORDER SESSION
// ============================================================================
describe('Suite 15: Customer Cart Persistence, 30-Minute Expiry, Privacy & Order Session Restoration', () => {
  function createMockBrowserStorage(): StorageLike & { dump: () => Record<string, string> } {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      get length() {
        return map.size;
      },
      key: (index: number) => Array.from(map.keys())[index] ?? null,
      dump: () => Object.fromEntries(map.entries()),
    };
  }

  it('persists and restores cart across back/refresh/reopen/2-min re-scan, expires at 30 min, isolates devices/tables/hotels, re-validates live prices, and protects order submission', () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `dineos-cart-persist-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );

    try {
      const store = new DineOsTenantStore({ filePath: tmpFile });
      const adminActor = { uid: 'super_admin_1', email: 'jayeshkhandebharad3@gmail.com' };
      const { tenantId: demoTenantId } = store.ensureDemoShowcaseHotel();

      // Add Aloo Mutter to Demo Hotel so we test the exact Aloo Mutter + Jeera Rice scenario on Table T2
      const ws = store.getTenantWorkspace(demoTenantId);
      const paneerCat = ws.categories.find((c) => c.name.toLowerCase().includes('paneer')) || ws.categories[0];
      const alooMutter = store.createMenuItem(demoTenantId, {
        categoryId: paneerCat.id,
        name: 'Aloo Mutter',
        description: 'Spiced potato and green peas curry',
        priceInr: 190,
        dietaryType: 'veg',
        isAvailable: true,
        isDraft: false,
        isActive: true,
        prepTimeMinutes: 12,
      });
      const jeeraRice = ws.menuItems.find((m) => m.name === 'Jeera Rice')!;
      expect(jeeraRice).toBeDefined();

      const liveMenuT2 = store.getPublicMenu('jk-multiservices-demo', 'qr_jkmultiserv_02_demo')!;
      const deviceA = createMockBrowserStorage();
      const deviceB = createMockBrowserStorage();
      const t0 = 1_770_000_000_000;

      // 1. Customer on Device A scans Table T2 QR and adds Aloo Mutter + Jeera Rice with special instructions
      const saved = savePersistedCart(
        {
          restaurantSlug: 'jk-multiservices-demo',
          tableToken: 'qr_jkmultiserv_02_demo',
          customerName: 'Aarav',
          orderNotes: 'Serve hot together',
          items: [
            { dishId: alooMutter.id, quantity: 2, addonNames: [], instructions: 'Less spicy' },
            { dishId: jeeraRice.id, quantity: 1, addonNames: [], instructions: 'Extra ghee' },
          ],
        },
        { storage: deviceA, nowMs: t0 }
      )!;
      expect(saved).not.toBeNull();
      expect(saved.restaurantSlug).toBe('jk-multiservices-demo');
      expect(saved.tableToken).toBe('qr_jkmultiserv_02_demo');

      // Browser storage NEVER stores prices or totals
      const rawStoredJson = JSON.stringify(deviceA.dump());
      expect(rawStoredJson).not.toContain('priceInr');
      expect(rawStoredJson).not.toContain('totalInr');
      expect(rawStoredJson).not.toContain('subtotalInr');

      // 2. Back button / refresh / browser close & reopen / same QR scanned after 2 minutes -> FULL RESTORATION
      const t2Min = t0 + 2 * 60 * 1000;
      const after2Min = loadPersistedCart('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', {
        storage: deviceA,
        nowMs: t2Min,
      });
      expect(after2Min.status).toBe('found');
      const restored = rehydrateCartFromLiveMenu(after2Min.cart!, liveMenuT2.menuItems);
      expect(restored.hasValidItems).toBe(true);
      expect(restored.removedUnavailableCount).toBe(0);
      expect(restored.lines.length).toBe(2);
      expect(restored.lines[0].menuItem.name).toBe('Aloo Mutter');
      expect(restored.lines[0].quantity).toBe(2);
      expect(restored.lines[0].instructions).toBe('Less spicy');
      expect(restored.lines[1].menuItem.name).toBe('Jeera Rice');
      expect(restored.lines[1].quantity).toBe(1);
      expect(restored.lines[1].instructions).toBe('Extra ghee');
      expect(after2Min.cart!.orderNotes).toBe('Serve hot together');

      // Calculate restored cart total from LIVE menu prices (2*190 + 1*160 = 540 + 5% GST = 567)
      const restoredTotals = calculateValidatedOrderTotals(
        restored.lines.map((l) => ({
          menuItemId: l.menuItem.id,
          quantity: l.quantity,
          variantName: l.variantName,
          addonNames: l.addonNames,
          instructions: l.instructions,
        })),
        liveMenuT2.menuItems,
        { cgstPct: 2.5, sgstPct: 2.5, serviceChargePct: 0 }
      );
      expect(restoredTotals.valid).toBe(true);
      expect(restoredTotals.subtotalInr).toBe(540);
      expect(restoredTotals.totalInr).toBe(567);

      // 3. Different table QR (Table T1 on same device) -> MUST NOT show Table T2's cart
      const diffTable = loadPersistedCart('jk-multiservices-demo', 'qr_jkmultiserv_01_ejo5', {
        storage: deviceA,
        nowMs: t2Min,
      });
      expect(diffTable.status).toBe('none');
      expect(diffTable.cart).toBeNull();

      // 4. Different restaurant QR on same device -> MUST NOT show Demo Hotel's cart
      const diffHotel = loadPersistedCart('other-restaurant-slug', 'qr_jkmultiserv_02_demo', {
        storage: deviceA,
        nowMs: t2Min,
      });
      expect(diffHotel.status).toBe('none');
      expect(diffHotel.cart).toBeNull();

      // 5. Different device / browser (Device B) scanning the EXACT SAME Table T2 QR -> ZERO leakage
      const otherDeviceCart = loadPersistedCart('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', {
        storage: deviceB,
        nowMs: t2Min,
      });
      expect(otherDeviceCart.status).toBe('none');
      expect(otherDeviceCart.cart).toBeNull();

      // 6. Live price change & sold-out dish re-validation before checkout (never trusts browser prices)
      store.updateMenuItem(demoTenantId, jeeraRice.id, { priceInr: 180 });
      const freshMenuAfterPriceChange = store.getPublicMenu(
        'jk-multiservices-demo',
        'qr_jkmultiserv_02_demo'
      )!;
      const rehydratedNewPrice = rehydrateCartFromLiveMenu(
        after2Min.cart!,
        freshMenuAfterPriceChange.menuItems
      );
      expect(rehydratedNewPrice.lines.find((l) => l.menuItem.id === jeeraRice.id)!.menuItem.priceInr).toBe(180);

      // 7. Same QR scanned after 30 minutes -> AUTO-EXPIRED & cleared automatically
      const t30Min = t0 + CART_EXPIRY_MS;
      const expiredCheck = loadPersistedCart('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', {
        storage: deviceA,
        nowMs: t30Min,
      });
      expect(expiredCheck.status).toBe('expired');
      expect(expiredCheck.cart).toBeNull();
      // Subsequent read confirms expired record was automatically removed
      expect(
        loadPersistedCart('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', {
          storage: deviceA,
          nowMs: t30Min + 1000,
        }).status
      ).toBe('none');

      // 8. Manual Clear Cart resets saved cart immediately
      const cart2 = savePersistedCart(
        {
          restaurantSlug: 'jk-multiservices-demo',
          tableToken: 'qr_jkmultiserv_02_demo',
          items: [{ dishId: alooMutter.id, quantity: 1, addonNames: [] }],
        },
        { storage: deviceA, nowMs: t30Min + 2000 }
      )!;
      expect(cart2.items.length).toBe(1);
      clearPersistedCart('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', { storage: deviceA });
      expect(
        loadPersistedCart('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', {
          storage: deviceA,
          nowMs: t30Min + 3000,
        }).status
      ).toBe('none');

      // 9. Successful Order Placement -> clears pending cart, prevents duplicates, saves separate secure order reference
      const checkoutCart = savePersistedCart(
        {
          restaurantSlug: 'jk-multiservices-demo',
          tableToken: 'qr_jkmultiserv_02_demo',
          customerName: 'Aarav',
          items: [
            { dishId: alooMutter.id, quantity: 2, addonNames: [], instructions: 'Less spicy' },
            { dishId: jeeraRice.id, quantity: 1, addonNames: [], instructions: 'Extra ghee' },
          ],
        },
        { storage: deviceA, nowMs: t30Min + 5000 }
      )!;
      const deviceASessionId = getOrCreateCustomerDeviceSessionId({ storage: deviceA });

      const placedOrder = store.createPublicQrOrder({
        restaurantSlug: 'jk-multiservices-demo',
        tokenId: 'qr_jkmultiserv_02_demo',
        customerSessionId: deviceASessionId,
        customerName: 'Aarav',
        idempotencyKey: checkoutCart.draftIdempotencyKey,
        requestedItems: checkoutCart.items.map((i) => ({
          menuItemId: i.dishId,
          quantity: i.quantity,
          addonNames: i.addonNames,
          instructions: i.instructions,
        })),
      });
      // Backend used updated live price ₹180 for Jeera Rice (2*190 + 180 = 560, +5% GST = 588)
      expect(placedOrder.subtotalInr).toBe(560);
      expect(placedOrder.totalInr).toBe(588);
      expect(placedOrder.customerOrderRef).toBeDefined();
      expect(placedOrder.customerOrderRef).not.toBe('qr_jkmultiserv_02_demo');
      expect(placedOrder.customerOrderRef).not.toBe(deviceASessionId);

      // Duplicate order submission with same draftIdempotencyKey returns exact same order (no duplicate!)
      const retryOrder = store.createPublicQrOrder({
        restaurantSlug: 'jk-multiservices-demo',
        tokenId: 'qr_jkmultiserv_02_demo',
        customerSessionId: deviceASessionId,
        customerName: 'Aarav',
        idempotencyKey: checkoutCart.draftIdempotencyKey,
        requestedItems: checkoutCart.items.map((i) => ({
          menuItemId: i.dishId,
          quantity: i.quantity,
          addonNames: i.addonNames,
          instructions: i.instructions,
        })),
      });
      expect(retryOrder.id).toBe(placedOrder.id);
      expect(store.getTenantWorkspace(demoTenantId).orders.length).toBe(1);

      // Clear pending cart and store separate order confirmation ref on Device A
      clearPersistedCart('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', { storage: deviceA });
      savePersistedOrderRef(
        {
          restaurantSlug: 'jk-multiservices-demo',
          tableToken: 'qr_jkmultiserv_02_demo',
          orderId: placedOrder.id,
          orderNumber: placedOrder.orderNumber,
          orderReference: placedOrder.customerOrderRef!,
        },
        { storage: deviceA, nowMs: t30Min + 6000 }
      );

      // Re-scanning Table T2 on Device A after order placement:
      // - Submitted cart is NOT restored as a pending cart
      expect(
        loadPersistedCart('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', {
          storage: deviceA,
          nowMs: t30Min + 120_000,
        }).status
      ).toBe('none');
      // - Customer's own Order Confirmation & status ARE restored via secure orderReference
      const restoredRef = loadPersistedOrderRef('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', {
        storage: deviceA,
        nowMs: t30Min + 120_000,
      });
      expect(restoredRef?.orderId).toBe(placedOrder.id);
      expect(restoredRef?.orderNumber).toBe(placedOrder.orderNumber);
      const trackedOrder = store.getPublicOrderStatus(
        restoredRef!.orderId,
        'qr_jkmultiserv_02_demo',
        restoredRef!.orderReference
      );
      expect(trackedOrder?.id).toBe(placedOrder.id);
      expect(trackedOrder?.status).toBe('Pending');

      // Device B on the EXACT SAME Table T2 gets ZERO order reference and CANNOT read Device A's order using table token alone!
      expect(
        loadPersistedOrderRef('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', {
          storage: deviceB,
          nowMs: t30Min + 120_000,
        })
      ).toBeNull();
      expect(store.getPublicOrderStatus(placedOrder.id, 'qr_jkmultiserv_02_demo')).toBeNull();
      expect(
        store.getPublicOrderStatus(placedOrder.id, 'qr_jkmultiserv_02_demo', 'ordref_wrong_guess')
      ).toBeNull();

      // Dismissing order clears order ref cleanly, and purgeExpiredPersistedData cleans expired entries
      clearPersistedOrderRef('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', { storage: deviceA });
      expect(
        loadPersistedOrderRef('jk-multiservices-demo', 'qr_jkmultiserv_02_demo', {
          storage: deviceA,
          nowMs: t30Min + 121_000,
        })
      ).toBeNull();

      // Verify purgeExpiredPersistedData sweeps old records across multiple hotels
      const hotelB = store.createHotelByAdmin(
        {
          name: 'Konkan Bistro Persistence',
          ownerName: 'Sagar Sawant',
          phone: '9822776655',
          email: 'sagar@konkanbistro.in',
          address: 'Aundh',
          city: 'Pune',
          businessType: 'Restaurant',
          foodType: 'pure_veg',
          planId: 'professional',
          status: 'active',
          subscriptionStartDate: new Date().toISOString().slice(0, 10),
          subscriptionExpiryDate: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
          tempPassword: 'KonkanPassword@123',
        },
        adminActor
      );
      savePersistedCart(
        {
          restaurantSlug: hotelB.hotel.slug,
          tableToken: hotelB.qrTokens[0].tokenId,
          items: [{ dishId: 'dish_1', quantity: 1, addonNames: [] }],
        },
        { storage: deviceA, nowMs: t0 }
      );
      const purgedCount = purgeExpiredPersistedData({ storage: deviceA, nowMs: t0 + CART_EXPIRY_MS + 1000 });
      expect(purgedCount).toBe(1);
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup error
      }
    }
  });
});

// ============================================================================
// SUITE 16: SMART VOICE ANNOUNCEMENT SYSTEM (KDS & WAITER PANEL)
// ============================================================================
describe('Suite 16: Smart Voice Announcement System (KDS & Waiter Panel)', () => {
  function createVoiceMockStorage(): VoiceStorageLike {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };
  }

  function makeOrder(overrides: Partial<OrderRecord> & { id: string; tenantId: string }): OrderRecord {
    return {
      id: overrides.id,
      tenantId: overrides.tenantId,
      ownerUid: overrides.ownerUid ?? 'owner_test',
      memberUids: overrides.memberUids ?? ['owner_test'],
      orderNumber: overrides.orderNumber ?? 'QR-1001',
      tableId: overrides.tableId ?? 'tbl_1',
      tableNumber: overrides.tableNumber ?? 'T1',
      orderSource: 'qr',
      customerName: 'Guest',
      status: overrides.status ?? 'Pending',
      paymentStatus: 'Unpaid',
      idempotencyKey: overrides.idempotencyKey ?? `idem_${overrides.id}`,
      itemsSummary: [],
      subtotalInr: 250,
      discountInr: 0,
      cgstInr: 6.25,
      sgstInr: 6.25,
      serviceChargeInr: 0,
      totalInr: 262.5,
      createdAt: overrides.createdAt ?? '2026-12-06T10:00:00.000Z',
      updatedAt: overrides.updatedAt ?? '2026-12-06T10:00:00.000Z',
    };
  }

  function makeWaiterCall(overrides: Partial<WaiterCall> & { id: string; tenantId: string }): WaiterCall {
    return {
      id: overrides.id,
      tenantId: overrides.tenantId,
      ownerUid: overrides.ownerUid ?? 'owner_test',
      memberUids: overrides.memberUids ?? ['owner_test'],
      tableId: overrides.tableId ?? 'tbl_3',
      tableNumber: overrides.tableNumber ?? 'T3',
      qrTokenId: overrides.qrTokenId ?? 'qr_tok_3',
      reason: overrides.reason ?? 'Call Waiter',
      status: overrides.status ?? 'Open',
      createdAt: overrides.createdAt ?? '2026-12-06T10:05:00.000Z',
      updatedAt: overrides.updatedAt ?? '2026-12-06T10:05:00.000Z',
    };
  }

  function makeTable(overrides: Partial<DiningTable> & { id: string; tenantId: string }): DiningTable {
    return {
      id: overrides.id,
      tenantId: overrides.tenantId,
      ownerUid: overrides.ownerUid ?? 'owner_test',
      memberUids: overrides.memberUids ?? ['owner_test'],
      tableNumber: overrides.tableNumber ?? 'T2',
      capacity: 4,
      status: overrides.status ?? 'Occupied',
      qrTokenId: 'qr_tok_2',
      activeOrderId: overrides.activeOrderId ?? 'ord_2',
      updatedAt: overrides.updatedAt ?? '2026-12-06T10:06:00.000Z',
    };
  }

  it('formats exact English, Hindi, and Marathi voice announcements for KDS orders, waiter calls, and bill requests', () => {
    expect(formatSpokenTableNumber('T-01')).toBe('1');
    expect(formatSpokenTableNumber('T3')).toBe('3');
    expect(formatSpokenTableNumber('Table 02')).toBe('2');
    expect(formatSpokenTableNumber('C-05')).toBe('C 5');

    // English exact phrasing
    expect(
      formatVoiceAnnouncementText(
        { type: 'new_order', tableNumber: 'T-01', orderNumber: 'QR-1042' },
        'en'
      )
    ).toBe('Attention! Table Number 1. New Order Received. Order Number QR-1042.');

    expect(
      formatVoiceAnnouncementText({ type: 'waiter_call', tableNumber: 'T3' }, 'en')
    ).toBe('Waiter, please come to Table Number 3.');

    expect(
      formatVoiceAnnouncementText({ type: 'bill_request', tableNumber: 'T2' }, 'en')
    ).toBe('Bill Requested! Table Number 2.');

    // Hindi localization
    const hiOrder = formatVoiceAnnouncementText(
      { type: 'new_order', tableNumber: 'T1', orderNumber: 'QR-1042' },
      'hi'
    );
    expect(hiOrder).toContain('टेबल नंबर 1');
    expect(hiOrder).toContain('QR-1042');
    expect(formatVoiceAnnouncementText({ type: 'waiter_call', tableNumber: 'T3' }, 'hi')).toContain(
      'टेबल नंबर 3'
    );
    expect(formatVoiceAnnouncementText({ type: 'bill_request', tableNumber: 'T2' }, 'hi')).toContain(
      'टेबल नंबर 2'
    );

    // Marathi localization
    const mrOrder = formatVoiceAnnouncementText(
      { type: 'new_order', tableNumber: 'T1', orderNumber: 'QR-1042' },
      'mr'
    );
    expect(mrOrder).toContain('टेबल क्रमांक 1');
    expect(mrOrder).toContain('QR-1042');
    expect(formatVoiceAnnouncementText({ type: 'waiter_call', tableNumber: 'T3' }, 'mr')).toContain(
      'टेबल क्रमांक 3'
    );
    expect(formatVoiceAnnouncementText({ type: 'bill_request', tableNumber: 'T2' }, 'mr')).toContain(
      'टेबल क्रमांक 2'
    );
  });

  it('keeps KDS and Waiter voice settings completely separate and strictly isolated per hotel', () => {
    const storage = createVoiceMockStorage();

    // Hotel A configures KDS in Marathi at 70% with 2x repeat
    saveVoiceSettings(
      'hotel_a',
      'kds',
      { enabled: true, language: 'mr', volume: 0.7, repeatCount: 2 },
      storage
    );
    // Hotel A configures Waiter Panel in Hindi at 100% with 1x repeat
    saveVoiceSettings(
      'hotel_a',
      'waiter',
      { enabled: false, language: 'hi', volume: 1.0, repeatCount: 1 },
      storage
    );

    const hotelAKds = loadVoiceSettings('hotel_a', 'kds', storage);
    const hotelAWaiter = loadVoiceSettings('hotel_a', 'waiter', storage);
    const hotelBKds = loadVoiceSettings('hotel_b', 'kds', storage);

    expect(hotelAKds).toEqual({ enabled: true, language: 'mr', volume: 0.7, repeatCount: 2 });
    expect(hotelAWaiter).toEqual({ enabled: false, language: 'hi', volume: 1, repeatCount: 1 });
    // Hotel B retains clean defaults (zero leakage from Hotel A)
    expect(hotelBKds).toEqual({ enabled: true, language: 'en', volume: 1, repeatCount: 1 });
  });

  it('announces only genuinely new orders/calls, prevents duplicates, ignores old items after page refresh, and enforces hotel isolation', () => {
    const storage = createVoiceMockStorage();

    const oldOrder = makeOrder({
      id: 'ord_old_1',
      tenantId: 'hotel_a',
      orderNumber: 'QR-0999',
      tableNumber: 'T1',
      createdAt: '2026-12-06T09:50:00.000Z',
    });
    const otherHotelOrder = makeOrder({
      id: 'ord_hotel_b',
      tenantId: 'hotel_b',
      orderNumber: 'QR-5555',
      tableNumber: 'T9',
      createdAt: '2026-12-06T10:01:00.000Z',
    });

    const kdsTracker = new AnnouncementDedupeTracker('hotel_a', 'kds', storage);

    // 1. While data is still loading (dataReady=false), nothing is announced and baseline is not captured yet
    expect(
      kdsTracker.collectNewEvents(extractKdsNewOrderEvents('hotel_a', [oldOrder]), false)
    ).toEqual([]);
    expect(kdsTracker.isBaselineCaptured()).toBe(false);

    // 2. Initial mount load completes -> captures existing pending orders as baseline WITHOUT announcing them
    expect(
      kdsTracker.collectNewEvents(
        extractKdsNewOrderEvents('hotel_a', [oldOrder, otherHotelOrder]),
        true
      )
    ).toEqual([]);
    expect(kdsTracker.isBaselineCaptured()).toBe(true);

    // 3. Genuinely new order arrives for Hotel A (plus a cross-tenant order from Hotel B)
    const newOrder1 = makeOrder({
      id: 'ord_new_1',
      tenantId: 'hotel_a',
      orderNumber: 'QR-1001',
      tableNumber: 'T1',
      createdAt: '2026-12-06T10:02:00.000Z',
    });
    const newEvents = kdsTracker.collectNewEvents(
      extractKdsNewOrderEvents('hotel_a', [oldOrder, newOrder1, otherHotelOrder]),
      true
    );
    expect(newEvents.length).toBe(1);
    expect(newEvents[0].tableNumber).toBe('T1');
    expect(newEvents[0].orderNumber).toBe('QR-1001');

    // 4. Subsequent poll with exact same orders -> ZERO duplicate announcements
    expect(
      kdsTracker.collectNewEvents(
        extractKdsNewOrderEvents('hotel_a', [oldOrder, newOrder1]),
        true
      )
    ).toEqual([]);

    // 5. Simulate FULL PAGE REFRESH (fresh tracker instance with same browser storage)
    const refreshedTracker = new AnnouncementDedupeTracker('hotel_a', 'kds', storage);
    expect(
      refreshedTracker.collectNewEvents(
        extractKdsNewOrderEvents('hotel_a', [oldOrder, newOrder1]),
        true
      )
    ).toEqual([]);

    // 6. Another brand-new order after page refresh DOES announce
    const newOrder2 = makeOrder({
      id: 'ord_new_2',
      tenantId: 'hotel_a',
      orderNumber: 'QR-1002',
      tableNumber: 'T4',
      createdAt: '2026-12-06T10:05:00.000Z',
    });
    const postRefreshEvents = refreshedTracker.collectNewEvents(
      extractKdsNewOrderEvents('hotel_a', [oldOrder, newOrder1, newOrder2]),
      true
    );
    expect(postRefreshEvents.length).toBe(1);
    expect(postRefreshEvents[0].orderNumber).toBe('QR-1002');

    // 7. Waiter Panel: Waiter Call + Bill Request deduplication (call + table status on same table triggers only ONCE)
    const waiterTracker = new AnnouncementDedupeTracker('hotel_a', 'waiter', storage);
    expect(waiterTracker.collectNewEvents([], true)).toEqual([]);

    const callWater = makeWaiterCall({
      id: 'wc_3',
      tenantId: 'hotel_a',
      tableId: 'tbl_3',
      tableNumber: 'T3',
      reason: 'Call Waiter',
      createdAt: '2026-12-06T10:06:00.000Z',
    });
    const callBill = makeWaiterCall({
      id: 'wc_bill_2',
      tenantId: 'hotel_a',
      tableId: 'tbl_2',
      tableNumber: 'T2',
      reason: 'Request Bill',
      createdAt: '2026-12-06T10:07:00.000Z',
    });
    const table2Bill = makeTable({
      id: 'tbl_2',
      tenantId: 'hotel_a',
      tableNumber: 'T2',
      status: 'Bill Requested',
      updatedAt: '2026-12-06T10:07:01.000Z',
    });
    const table5DirectBill = makeTable({
      id: 'tbl_5',
      tenantId: 'hotel_a',
      tableNumber: 'T5',
      status: 'Bill Requested',
      activeOrderId: 'ord_5',
      updatedAt: '2026-12-06T10:08:00.000Z',
    });

    const waiterBatch = waiterTracker.collectNewEvents(
      extractWaiterPanelEvents('hotel_a', [callWater, callBill], [table2Bill, table5DirectBill]),
      true
    );
    // Table 2 bill call & Table 2 table-status are deduplicated into ONE bill_request,
    // plus Table 3 waiter_call and Table 5 direct bill_request = 3 chronological events total
    expect(waiterBatch.map((e) => `${e.type}:${e.tableNumber}`)).toEqual([
      'waiter_call:T3',
      'bill_request:T2',
      'bill_request:T5',
    ]);
  });

  it('queues multiple simultaneous events sequentially without overlap, supports repeat 2x, and falls back to chime safely when speech fails', async () => {
    const spokenLog: Array<{ text: string; lang: string; volume: number }> = [];
    const chimeLog: Array<{ type: VoiceAnnouncementType; volume: number }> = [];
    let activeSpeakCount = 0;
    let maxConcurrentSpeaks = 0;

    const mockSpeech: SpeechAdapter = {
      isSupported: () => true,
      async speak(text, options) {
        activeSpeakCount += 1;
        maxConcurrentSpeaks = Math.max(maxConcurrentSpeaks, activeSpeakCount);
        spokenLog.push({ text, lang: options.lang, volume: options.volume });
        await new Promise((r) => setTimeout(r, 15));
        activeSpeakCount -= 1;
        return true;
      },
      cancel() {
        // no-op
      },
    };

    const queue = new VoiceAnnouncementQueue({
      speech: mockSpeech,
      playChime: async (type, volume) => {
        chimeLog.push({ type, volume });
      },
      pauseMs: 5,
    });

    // Enqueue 3 simultaneous events (Order + Waiter Call + Bill Request) with repeatCount=2
    const settingsRepeat2 = { enabled: true, language: 'en' as const, volume: 0.85, repeatCount: 2 as const };
    queue.enqueue(
      {
        eventKey: 'ev1',
        tenantId: 'hotel_a',
        channel: 'kds',
        type: 'new_order',
        tableNumber: 'T1',
        orderNumber: 'QR-2001',
        createdAtMs: 1000,
      },
      settingsRepeat2
    );
    queue.enqueue(
      {
        eventKey: 'ev2',
        tenantId: 'hotel_a',
        channel: 'waiter',
        type: 'waiter_call',
        tableNumber: 'T3',
        createdAtMs: 1001,
      },
      { enabled: true, language: 'en', volume: 0.85, repeatCount: 1 }
    );
    queue.enqueue(
      {
        eventKey: 'ev3',
        tenantId: 'hotel_a',
        channel: 'waiter',
        type: 'bill_request',
        tableNumber: 'T2',
        createdAtMs: 1002,
      },
      { enabled: true, language: 'en', volume: 0.85, repeatCount: 1 }
    );

    await queue.waitUntilIdle();

    // Strictly sequential — never overlapped!
    expect(maxConcurrentSpeaks).toBe(1);
    expect(spokenLog.map((s) => s.text)).toEqual([
      'Attention! Table Number 1. New Order Received. Order Number QR-2001.',
      'Attention! Table Number 1. New Order Received. Order Number QR-2001.',
      'Waiter, please come to Table Number 3.',
      'Bill Requested! Table Number 2.',
    ]);
    expect(chimeLog.length).toBe(4);

    // Disabled voice setting ignores auto events
    const acceptedWhenMuted = queue.enqueue(
      {
        eventKey: 'ev_muted',
        tenantId: 'hotel_a',
        channel: 'kds',
        type: 'new_order',
        tableNumber: 'T8',
        orderNumber: 'QR-2009',
        createdAtMs: 2000,
      },
      { enabled: false, language: 'en', volume: 0.8, repeatCount: 1 }
    );
    expect(acceptedWhenMuted).toBe(false);

    // Fallback chime when SpeechSynthesis is unavailable or throws — NEVER blocks or throws
    const fallbackChimes: VoiceAnnouncementType[] = [];
    let reportedFallback = false;
    const brokenSpeech: SpeechAdapter = {
      isSupported: () => true,
      async speak() {
        throw new Error('Speech engine crashed');
      },
      cancel() {},
    };
    const fallbackQueue = new VoiceAnnouncementQueue({
      speech: brokenSpeech,
      playChime: async (type) => {
        fallbackChimes.push(type);
      },
      pauseMs: 0,
      onStateChange: ({ usedFallbackChime }) => {
        if (usedFallbackChime) reportedFallback = true;
      },
    });

    fallbackQueue.enqueue(
      {
        eventKey: 'ev_fallback',
        tenantId: 'hotel_a',
        channel: 'kds',
        type: 'new_order',
        tableNumber: 'T6',
        orderNumber: 'QR-3001',
        createdAtMs: 3000,
      },
      { enabled: true, language: 'en', volume: 0.9, repeatCount: 1 }
    );
    await fallbackQueue.waitUntilIdle();

    expect(reportedFallback).toBe(true);
    // Pre-chime + error fallback chime played cleanly without throwing
    expect(fallbackChimes.length).toBe(2);
    expect(fallbackChimes[0]).toBe('new_order');
  });
});

describe('17. DineOS Master Upgrade (Final Bill, UPI QR, Bill Printing/ESC-POS, Branded QR PDF, Google Links, Waiter Cooldown & Strict Subscription Expiry)', () => {
  const TINY_PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const TINY_JPEG_DATA_URL =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

  it('validates calendar-month subscription expiry, UPI IDs, non-SVG images, and Google Maps/Review URLs strictly', () => {
    // Calendar-month expiry: May 10 -> June 10, Jan 31 -> Feb 28 (non-leap) / Feb 29 (leap)
    const may10 = new Date('2026-05-10T06:30:00.000Z');
    const jun10 = calculateMonthlyExpiryIso(1, may10);
    expect(jun10.slice(0, 10)).toBe('2026-06-10');

    const jan31NonLeap = new Date('2026-01-31T06:30:00.000Z');
    expect(calculateMonthlyExpiryIso(1, jan31NonLeap).slice(0, 10)).toBe('2026-02-28');

    const jan31Leap = new Date('2028-01-31T06:30:00.000Z');
    expect(calculateMonthlyExpiryIso(1, jan31Leap).slice(0, 10)).toBe('2028-02-29');

    // Free trial uses exact 5 days; paid plans use calendar month
    expect(calculatePlanExpiryIso('free_trial', undefined, may10).slice(0, 10)).toBe('2026-05-15');
    expect(calculatePlanExpiryIso('professional', undefined, may10).slice(0, 10)).toBe('2026-06-10');

    // UPI ID validation & dynamic exact-amount URI
    expect(validateUpiId('royalspice@okaxis')).toEqual({ valid: true, normalized: 'royalspice@okaxis' });
    expect(validateUpiId('invalid upi')).toMatchObject({ valid: false });
    const upiUri = buildUpiPaymentUri({
      upiId: 'royalspice@okaxis',
      payeeName: 'Royal Spice',
      amountInr: 542.5,
      transactionNote: 'Bill BILL-ROY-2026-0001',
      transactionRef: 'BILL-ROY-2026-0001',
    });
    expect(upiUri).toContain('upi://pay?');
    expect(upiUri).toContain('pa=royalspice%40okaxis');
    expect(upiUri).toContain('am=542.50');
    expect(upiUri).toContain('cu=INR');

    // Safe image upload validator accepts PNG/JPEG and blocks SVG XSS
    expect(validateSafeImageDataUrl(TINY_PNG_DATA_URL).valid).toBe(true);
    expect(
      validateSafeImageDataUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+').valid
    ).toBe(false);

    // Google Maps & Review URL validation
    expect(
      validateExternalHttpUrl('https://maps.app.goo.gl/AbCdEf123', 'google_maps').valid
    ).toBe(true);
    expect(
      validateExternalHttpUrl('https://g.page/r/CYx123456789/review', 'google_review').valid
    ).toBe(true);
    expect(
      validateExternalHttpUrl('javascript:alert(1)', 'google_review').valid
    ).toBe(false);
    expect(
      validateExternalHttpUrl('data:text/html,<script>alert(1)</script>', 'google_maps').valid
    ).toBe(false);
    expect(
      validateExternalHttpUrl('https://evil.example.com/phish', 'google_review').valid
    ).toBe(false);
  });

  it('builds XSS-safe 58mm/80mm/A4 print HTML, non-mutating test bills, valid ESC/POS payloads, and valid PDF 1.4 standee bytes', () => {
    const testBill = buildTestPrintBill({
      tenantId: 'hotel_xss',
      name: 'Hotel <script>alert(1)</script> Grand',
      address: 'MG Road',
      city: 'Pune',
      phone: '+919822000111',
      gstin: '27AAAAA0000A1Z5',
      cgstPct: 2.5,
      sgstPct: 2.5,
      serviceChargePct: 0,
      upiId: 'grand@okicici',
    });
    expect(testBill.id).toBe('test_print_sample');
    expect(testBill.billNumber).toBe('TEST-PRINT-0001');
    expect(testBill.grandTotalInr).toBe(441);

    for (const fmt of ['58mm', '80mm', 'a4'] as const) {
      const html = buildPrintableBillHtml(testBill, fmt);
      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(html).toContain('TEST-PRINT-0001');
      if (fmt === '58mm') expect(html).toContain('size: 58mm auto');
      if (fmt === '80mm') expect(html).toContain('size: 80mm auto');
      if (fmt === 'a4') expect(html).toContain('size: A4 portrait');
    }

    const escText = buildEscPosReceiptText(testBill, '58mm');
    expect(escText).toContain('TEST-PRINT-0001');
    expect(escText).toContain('GRAND TOTAL');
    expect(escText).toContain('UPI ID: grand@okicici');

    const escBytes = buildEscPosPayloadBytes(testBill, '80mm');
    // Starts with ESC @ (0x1B 0x40) and ends with GS V A 3 (0x1D 0x56 0x41 0x03)
    expect(escBytes[0]).toBe(0x1b);
    expect(escBytes[1]).toBe(0x40);
    expect(escBytes.slice(-4)).toEqual(new Uint8Array([0x1d, 0x56, 0x41, 0x03]));

    // Pure-TS PDF 1.4 generator produces valid PDF structure with embedded DCTDecode JPEG
    const pdfBytes = buildStandalonePdfFromJpegDataUrl(TINY_JPEG_DATA_URL, 900, 1260);
    const pdfText = new TextDecoder('latin1').decode(pdfBytes);
    expect(pdfText.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdfText).toContain('/Filter /DCTDecode');
    expect(pdfText).toContain('xref\n');
    expect(pdfText).toContain('%%EOF');
  });

  it('enforces end-to-end Final Bill, UPI payment proof (never auto-Paid), waiter cooldown, Google links, subscription expiry lockout, Super Admin renewal verification, and strict cross-hotel isolation', () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `dineos-master-upgrade-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );

    try {
      const store = new DineOsTenantStore({
        filePath: tmpFile,
        sessionSecret: 'dineos_master_upgrade_secret_2026',
      });
      const adminActor = { uid: 'super_admin_test', email: 'jayeshkhandebharad3@gmail.com' };

      // Configure Super Admin platform payment QR
      store.updatePlatformPaymentSettings(
        {
          payeeName: 'DineOS Official',
          upiId: 'dineos.official@okhdfcbank',
          qrImageDataUrl: TINY_PNG_DATA_URL,
          paymentInstructions: 'Scan & pay monthly plan fee',
        },
        adminActor
      );
      const publicPlatformQr = store.getPublicPlatformPaymentSettings();
      expect(publicPlatformQr.upiId).toBe('dineos.official@okhdfcbank');
      expect(publicPlatformQr.qrImageDataUrl).toBe(TINY_PNG_DATA_URL);

      // Create two completely isolated hotels: Hotel Alpha & Hotel Beta
      const hotelAlpha = store.createHotelByAdmin(
        {
          name: 'Hotel Alpha Royal',
          ownerName: 'Aarav Kulkarni',
          phone: '9822300001',
          email: 'aarav@alpharoyal.in',
          address: 'Baner High Street',
          city: 'Pune',
          planId: 'premium',
          subscriptionStartDate: '2026-06-01',
          subscriptionExpiryDate: '2027-06-01',
          status: 'active',
          tempPassword: 'AlphaPass#2026',
        },
        adminActor
      );

      const hotelBeta = store.createHotelByAdmin(
        {
          name: 'Hotel Beta Coastal',
          ownerName: 'Meera Sawant',
          phone: '9822300002',
          email: 'meera@betacoastal.in',
          address: 'Juhu Tara Road',
          city: 'Mumbai',
          planId: 'professional',
          subscriptionStartDate: '2026-06-01',
          subscriptionExpiryDate: '2027-06-01',
          status: 'active',
          tempPassword: 'BetaPass#2026',
        },
        adminActor
      );

      const tidA = hotelAlpha.hotel.tenantId;
      const tidB = hotelBeta.hotel.tenantId;

      // 1. Hotel Alpha sets its own UPI QR + Google Maps & Google Review URLs; unsafe inputs are rejected
      expect(() =>
        store.updateTenantSettings(tidA, {
          googleReviewUrl: 'javascript:alert(1)',
        })
      ).toThrow(StoreValidationError);

      expect(() =>
        store.updateTenantSettings(tidA, {
          upiQrImageUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
        })
      ).toThrow(StoreValidationError);

      store.updateTenantSettings(tidA, {
        upiId: 'alpharoyal@okaxis',
        upiQrImageUrl: TINY_PNG_DATA_URL,
        googleMapsUrl: 'https://maps.app.goo.gl/AlphaRoyalPune',
        googleReviewUrl: 'https://g.page/r/AlphaRoyalPune/review',
      });

      // Verify Hotel Alpha public menu exposes ONLY Hotel Alpha's UPI & Google links; Hotel Beta has none
      const wsA = store.getTenantWorkspace(tidA);
      const wsB = store.getTenantWorkspace(tidB);
      const tableA = wsA.tables[0];
      const tableB = wsB.tables[0];

      const menuA = store.getPublicMenu(hotelAlpha.hotel.slug, tableA.qrTokenId);
      const menuB = store.getPublicMenu(hotelBeta.hotel.slug, tableB.qrTokenId);
      expect(menuA?.restaurant.upiId).toBe('alpharoyal@okaxis');
      expect(menuA?.restaurant.googleReviewUrl).toBe('https://g.page/r/AlphaRoyalPune/review');
      expect(menuB?.restaurant.upiId).toBeFalsy();
      expect(menuB?.restaurant.googleReviewUrl).toBeFalsy();

      // 2. Waiter Call 25s Anti-Spam Cooldown (Module 3)
      const call1 = store.createPublicWaiterCall({
        restaurantSlug: hotelAlpha.hotel.slug,
        tokenId: tableA.qrTokenId,
        reason: 'Call Waiter',
      });
      expect(call1.status).toBe('Open');
      expect(() =>
        store.createPublicWaiterCall({
          restaurantSlug: hotelAlpha.hotel.slug,
          tokenId: tableA.qrTokenId,
          reason: 'Call Waiter',
        })
      ).toThrow(StoreValidationError);

      // Waiter call on Hotel Beta succeeds independently (zero cross-hotel cooldown interference)
      const callBeta = store.createPublicWaiterCall({
        restaurantSlug: hotelBeta.hotel.slug,
        tokenId: tableB.qrTokenId,
        reason: 'Call Waiter',
      });
      expect(callBeta.tenantId).toBe(tidB);

      // 3. Customer places QR order on Hotel Alpha -> Final Bill generation -> Customer UTR Proof -> Owner Verification
      const catA = store.createCategory(tidA, { name: 'Main Course' });
      const dishA = store.createMenuItem(tidA, {
        categoryId: catA.id,
        name: 'Paneer Angara',
        description: 'Smoky cottage cheese',
        priceInr: 340,
        dietaryType: 'veg',
      });

      const qrOrder = store.createPublicQrOrder({
        restaurantSlug: hotelAlpha.hotel.slug,
        tokenId: tableA.qrTokenId,
        customerName: 'Rohan Joshi',
        requestedItems: [{ menuItemId: dishA.id, quantity: 2 }],
      });

      // Before bill generation, public order lookup returns bill: null
      const beforeBill = store.getPublicOrderWithBill(
        qrOrder.id,
        tableA.qrTokenId,
        qrOrder.customerOrderRef || ''
      );
      expect(beforeBill).not.toBeNull();
      expect(beforeBill?.bill).toBeNull();

      // Wrong orderReference cannot access customer order/bill
      expect(store.getPublicOrderWithBill(qrOrder.id, tableA.qrTokenId, 'WRONG_REF')).toBeNull();

      // Generate Final Bill (unique BILL-... number) and verify idempotency (2nd call does NOT create duplicate)
      const gen1 = store.generateFinalBill(tidA, qrOrder.id);
      expect(gen1.alreadyGenerated).toBe(false);
      expect(gen1.bill.billNumber).toMatch(/^BILL-[A-Z0-9]+-\d{4}-\d{4}$/);
      expect(gen1.bill.subtotalInr).toBe(680);
      expect(gen1.bill.grandTotalInr).toBe(qrOrder.totalInr);
      expect(gen1.bill.paymentStatus).toBe('Unpaid');

      const gen2 = store.generateFinalBill(tidA, qrOrder.id);
      expect(gen2.alreadyGenerated).toBe(true);
      expect(gen2.bill.id).toBe(gen1.bill.id);
      expect(gen2.bill.billNumber).toBe(gen1.bill.billNumber);

      // Customer sees Final Bill immediately via public order endpoint
      const afterBill = store.getPublicOrderWithBill(
        qrOrder.id,
        tableA.qrTokenId,
        qrOrder.customerOrderRef || ''
      );
      expect(afterBill?.bill?.billNumber).toBe(gen1.bill.billNumber);

      // Cross-tenant security: Hotel Beta CANNOT generate bill or confirm payment for Hotel Alpha
      expect(() => store.generateFinalBill(tidB, qrOrder.id)).toThrow(CrossTenantAccessError);
      expect(() => store.confirmBillPayment(tidB, gen1.bill.id, { verifiedBy: hotelBeta.loginId })).toThrow(
        CrossTenantAccessError
      );

      // Customer submits UPI UTR payment proof -> MUST enter 'Pending Verification', NEVER auto-Paid!
      const proofRes = store.submitCustomerBillPaymentProof({
        orderId: qrOrder.id,
        tokenId: tableA.qrTokenId,
        orderReference: qrOrder.customerOrderRef || '',
        upiTransactionId: '434098765432',
        note: 'Paid via GPay',
      });
      expect(proofRes.bill.paymentStatus).toBe('Pending Verification');
      expect(proofRes.bill.paymentStatus).not.toBe('Paid');
      expect(proofRes.order.paymentStatus).toBe('Pending');
      expect(proofRes.order.paymentStatus).not.toBe('Paid');
      expect(proofRes.bill.customerSubmittedUtr).toBe('434098765432');

      // Hotel Alpha Owner explicitly verifies & confirms payment -> marks Bill & Order Paid
      const confirmed = store.confirmBillPayment(tidA, gen1.bill.id, {
        paymentMethod: 'UPI',
        paymentReference: '434098765432',
        verifiedBy: hotelAlpha.loginId,
        completeOrder: true,
      });
      expect(confirmed.bill.paymentStatus).toBe('Paid');
      expect(confirmed.order.paymentStatus).toBe('Paid');
      expect(confirmed.order.status).toBe('Completed');

      // Hotel Beta workspace sees ZERO bills from Hotel Alpha
      expect(store.getTenantWorkspace(tidB).bills.length).toBe(0);
      expect(store.getTenantWorkspace(tidA).bills.length).toBe(1);

      // 4. Subscription Expiry Enforcement (Backend + Public Menu + Renewal + Super Admin Verification)
      const pastDate = '2025-01-01';
      store.updateHotelByAdmin(
        tidB,
        { status: 'active', subscriptionExpiryDate: pastDate },
        adminActor
      );

      // Exact required expired message is returned on HotelOwnerAccess check
      const wsBExpired = store.getTenantWorkspace(tidB);
      const accessCheck = evaluateHotelOwnerAccess(wsBExpired.restaurant.status, wsBExpired.subscription);
      expect(accessCheck.allowed).toBe(false);
      expect(accessCheck.title).toBe(
        'Your Subscription Has Expired. Please Renew Your Subscription to Continue.'
      );

      // ALL operational routes AND public menu/orders/waiter-calls are strictly blocked for expired Hotel Beta
      expect(() => store.assertOperationalSubscription(tidB)).toThrow(StoreValidationError);
      expect(() => store.createCategory(tidB, { name: 'Blocked Cat' })).toThrow(StoreValidationError);
      expect(() => store.updateTenantSettings(tidB, { upiId: 'blocked@okaxis' })).toThrow(
        StoreValidationError
      );
      expect(() => store.getPublicMenu(hotelBeta.hotel.slug, tableB.qrTokenId)).toThrow(
        StoreValidationError
      );
      expect(() =>
        store.createPublicWaiterCall({
          restaurantSlug: hotelBeta.hotel.slug,
          tokenId: tableB.qrTokenId,
          reason: 'Call Waiter',
        })
      ).toThrow(StoreValidationError);

      // Meanwhile active Hotel Alpha remains 100% unaffected
      expect(() => store.assertOperationalSubscription(tidA)).not.toThrow();

      // Expired Hotel Beta CAN submit a Subscription Renewal payment proof (MUST NOT auto-activate!)
      const renewal1 = store.submitTenantSubscriptionRenewal(tidB, {
        planId: 'professional',
        upiTransactionId: '509876543210',
        screenshotDataUrl: TINY_PNG_DATA_URL,
      });
      expect(renewal1.payment.status).toBe('pending_verification');
      expect(renewal1.subscription?.renewalStatus).toBe('pending_verification');
      // Still expired & locked until Super Admin verifies!
      expect(() => store.assertOperationalSubscription(tidB)).toThrow(StoreValidationError);

      // Super Admin sees the pending renewal payment
      const allAdminPayments = store.listAllSubscriptionPaymentsForAdmin();
      expect(
        allAdminPayments.some(
          (p) => p.id === renewal1.payment.id && p.status === 'pending_verification'
        )
      ).toBe(true);

      // Super Admin rejects invalid renewal -> Hotel Beta remains expired & locked
      store.rejectSubscriptionPaymentByAdmin(renewal1.payment.id, 'UTR not found in bank statement', adminActor);
      expect(() => store.assertOperationalSubscription(tidB)).toThrow(StoreValidationError);

      // Hotel Beta submits valid renewal proof -> Super Admin approves -> Subscription activates for 1 calendar month & unlocks
      const renewal2 = store.submitTenantSubscriptionRenewal(tidB, {
        planId: 'premium',
        upiTransactionId: '509876549999',
        screenshotDataUrl: TINY_PNG_DATA_URL,
      });
      const approved = store.approveSubscriptionPaymentByAdmin(renewal2.payment.id, adminActor);
      expect(approved.payment.status).toBe('Approved');
      expect(approved.subscription.status).toBe('active');
      expect(approved.subscription.planId).toBe('premium');
      expect(new Date(approved.subscription.expiryDateIso).getTime()).toBeGreaterThan(Date.now());

      // Operational endpoints & public menu immediately unlock for Hotel Beta
      expect(() => store.assertOperationalSubscription(tidB)).not.toThrow();
      const unlockedMenuB = store.getPublicMenu(hotelBeta.hotel.slug, tableB.qrTokenId);
      expect(unlockedMenuB?.restaurant.tenantId).toBe(tidB);

      // Admin hotel summary includes activation date, expiry date, payment status & renewal history
      const adminHotels = store.listHotelsForAdmin();
      const summaryB = adminHotels.find((h) => h.hotel.tenantId === tidB);
      expect(summaryB?.latestSubscriptionPaymentStatus).toBe('Approved');
      expect((summaryB?.renewalHistory || []).length).toBe(2);
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup
      }
    }
  });
});

describe('18. Subscription Payment Submission Fix (UPI Transaction ID Validation, Duplicate Prevention & End-to-End Verification)', () => {
  const TINY_PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  it('accepts valid bank/UPI references with trimming & case insensitivity and rejects invalid or empty Transaction IDs', () => {
    // Valid NPCI numeric UTR, alphanumeric GPay/PhonePe/Paytm refs, mixed case, leading/trailing spaces, separators
    expect(validateUpiTransactionId('  434198765432  ')).toEqual({
      valid: true,
      normalized: '434198765432',
      comparisonKey: '434198765432',
    });
    expect(validateUpiTransactionId('utr432901884210')).toEqual({
      valid: true,
      normalized: 'utr432901884210',
      comparisonKey: 'UTR432901884210',
    });
    expect(validateUpiTransactionId('T2412061830451234567890')).toMatchObject({ valid: true });
    expect(validateUpiTransactionId('UPI/434198765432')).toMatchObject({ valid: true });
    expect(validateUpiTransactionId('HDFC-2026_8899.11')).toMatchObject({ valid: true });

    // Invalid / empty / short / symbols-only / spaces / XSS
    expect(validateUpiTransactionId('')).toMatchObject({ valid: false });
    expect(validateUpiTransactionId('     ')).toMatchObject({ valid: false });
    expect(validateUpiTransactionId('12345')).toMatchObject({ valid: false });
    expect(validateUpiTransactionId('------')).toMatchObject({ valid: false });
    expect(validateUpiTransactionId('UTR 123456')).toMatchObject({ valid: false });
    expect(validateUpiTransactionId('<script>alert(1)</script>')).toMatchObject({ valid: false });
  });

  it('prevents duplicate Transaction IDs case-insensitively, preserves history, and activates subscription only after Super Admin approval', () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `dineos-sub-payment-fix-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );

    try {
      const store = new DineOsTenantStore({
        filePath: tmpFile,
        sessionSecret: 'dineos_sub_payment_fix_secret_2026',
      });
      const adminActor = { uid: 'super_admin_test', email: 'jayeshkhandebharad3@gmail.com' };

      // Create an expired Free Trial hotel owner account
      const created = store.createHotelByAdmin(
        {
          name: 'Hotel Sahyadri Plaza',
          ownerName: 'Mahesh Shinde',
          phone: '9822555111',
          email: 'mahesh@sahyadriplaza.in',
          address: 'Station Road',
          city: 'Nashik',
          planId: 'free_trial',
          subscriptionStartDate: '2025-01-01',
          subscriptionExpiryDate: '2025-01-06',
          status: 'trial',
          tempPassword: 'PlazaPass#2026',
        },
        adminActor
      );
      const tid = created.hotel.tenantId;

      // Verify hotel owner login works
      const ownerLogin = store.authenticateHotelOwner(created.loginId, 'PlazaPass#2026');
      expect(ownerLogin.session.tenantId).toBe(tid);

      // 1. Empty or invalid UTR rejected with 400
      expect(() =>
        store.submitTenantSubscriptionRenewal(tid, {
          planId: 'professional',
          upiTransactionId: '   ',
          screenshotDataUrl: TINY_PNG_DATA_URL,
        })
      ).toThrow(StoreValidationError);

      expect(() =>
        store.submitTenantSubscriptionRenewal(tid, {
          planId: 'professional',
          upiTransactionId: '123',
          screenshotDataUrl: TINY_PNG_DATA_URL,
        })
      ).toThrow(StoreValidationError);

      // 2. Valid UTR with surrounding whitespace & screenshot submits cleanly -> Pending Verification (NEVER auto-activates)
      const submitted = store.submitTenantSubscriptionRenewal(tid, {
        planId: 'professional',
        upiTransactionId: '  utr432901884210  ',
        screenshotDataUrl: TINY_PNG_DATA_URL,
      });
      expect(submitted.payment.gatewayReference).toBe('utr432901884210');
      expect(submitted.payment.status).toBe('pending_verification');
      expect(submitted.payment.amountInr).toBe(999);
      expect(submitted.payment.screenshotUrl).toBe(TINY_PNG_DATA_URL);
      expect(submitted.subscription?.renewalStatus).toBe('pending_verification');
      // Subscription MUST remain expired/locked before Super Admin approval
      expect(() => store.assertOperationalSubscription(tid)).toThrow(StoreValidationError);

      // 3. Duplicate Transaction ID (different casing + spaces) rejected with HTTP 409
      try {
        store.submitTenantSubscriptionRenewal(tid, {
          planId: 'professional',
          upiTransactionId: 'UTR432901884210',
          screenshotDataUrl: TINY_PNG_DATA_URL,
        });
        throw new Error('Expected duplicate Transaction ID to be rejected');
      } catch (err) {
        expect(err).toBeInstanceOf(StoreValidationError);
        expect((err as StoreValidationError).statusCode).toBe(409);
      }

      // 4. Super Admin sees submitted payment in verification list and approves it
      const adminQueue = store.listAllSubscriptionPaymentsForAdmin();
      const pendingItem = adminQueue.find((p) => p.id === submitted.payment.id);
      expect(pendingItem?.status).toBe('pending_verification');
      expect(pendingItem?.gatewayReference).toBe('utr432901884210');

      const approved = store.approveSubscriptionPaymentByAdmin(submitted.payment.id, adminActor);
      expect(approved.payment.status).toBe('Approved');
      expect(approved.subscription.status).toBe('active');
      expect(approved.subscription.planId).toBe('professional');
      expect(() => store.assertOperationalSubscription(tid)).not.toThrow();

      // Payment history preserved cleanly with exactly 1 record (no duplicates)
      const ws = store.getTenantWorkspace(tid);
      expect(ws.payments.filter((p) => p.paymentType === 'subscription').length).toBe(1);
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup
      }
    }
  });

  it('keeps frontend submission payloads strictly aligned with backend API field contracts', () => {
    const settingsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/owner/StaffReviewsSettings.tsx'),
      'utf8'
    );
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const adminSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/admin/SuperAdminConsole.tsx'),
      'utf8'
    );
    const customerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/customer/CustomerQrMenu.tsx'),
      'utf8'
    );

    expect(settingsSrc).toContain('upiTransactionId: cleanUtr');
    expect(settingsSrc).toContain('screenshotDataUrl');
    expect(settingsSrc).toContain(
      'Payment details submitted successfully. Waiting for Super Admin verification.'
    );
    expect(appSrc).toContain('upiTransactionId: utrCheck.normalized');
    expect(appSrc).toContain('screenshotDataUrl: screenshotDataUrl || undefined');
    expect(appSrc).toContain(
      'Payment details submitted successfully. Waiting for Super Admin verification.'
    );
    expect(adminSrc).toContain('reason: finalReason');
    expect(customerSrc).toContain('upiTransactionId: cleanUtr');
  });
});

describe('19. Starter Plan (₹499 / 30 Days) Waiter Panel, Call Waiter & Voice Announcement Access', () => {
  it('preserves Starter pricing (₹499/30d, 15 tables), unlocks Waiter Panel & Call Waiter, and keeps Professional/Premium features gated', () => {
    const starter = getPlanDefinition('starter');
    const pro = getPlanDefinition('professional');
    const prem = getPlanDefinition('premium');

    expect(starter.monthlyPriceInr).toBe(499);
    expect(starter.durationDays).toBe(30);
    expect(starter.maxTables).toBe(15);
    expect(pro.monthlyPriceInr).toBe(999);
    expect(prem.monthlyPriceInr).toBe(1999);

    expect(hasPlanFeature('starter', 'qr_menu')).toBe(true);
    expect(hasPlanFeature('starter', 'qr_ordering')).toBe(true);
    expect(hasPlanFeature('starter', 'kds')).toBe(true);
    expect(hasPlanFeature('starter', 'waiter_calls')).toBe(true);
    expect(hasPlanFeature('starter', 'menu_management')).toBe(true);
    expect(hasPlanFeature('starter', 'table_qr')).toBe(true);

    // Must NOT unlock Professional/Premium-only features in Starter
    expect(hasPlanFeature('starter', 'reports_csv')).toBe(false);
    expect(hasPlanFeature('starter', 'table_management')).toBe(false);
    expect(hasPlanFeature('starter', 'gst_billing')).toBe(false);
    expect(hasPlanFeature('starter', 'advanced_staff')).toBe(false);
    expect(hasPlanFeature('starter', 'advanced_analytics')).toBe(false);
    expect(hasPlanFeature('starter', 'multi_branch')).toBe(false);
  });

  it('allows active Starter hotel Call Waiter, Waiter Panel notifications, voice announcements, Accept/Complete workflow, and blocks expired Starter accounts', () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `dineos-starter-waiter-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );

    try {
      const store = new DineOsTenantStore({
        filePath: tmpFile,
        sessionSecret: 'dineos_starter_waiter_secret_2026',
      });
      const adminActor = { uid: 'super_admin_test', email: 'jayeshkhandebharad3@gmail.com' };

      const starterHotel = store.createHotelByAdmin(
        {
          name: 'Cafe Deccan Starter',
          ownerName: 'Sagar Kulkarni',
          phone: '9822666111',
          email: 'sagar@deccanstarter.in',
          address: 'Kothrud',
          city: 'Pune',
          planId: 'starter',
          subscriptionStartDate: '2026-06-01',
          subscriptionExpiryDate: '2027-06-01',
          status: 'active',
          tempPassword: 'StarterPass#2026',
        },
        adminActor
      );
      const tid = starterHotel.hotel.tenantId;

      // Owner logs in on active Starter plan
      const login = store.authenticateHotelOwner(starterHotel.loginId, 'StarterPass#2026');
      expect(login.session.tenantId).toBe(tid);

      const ws1 = store.getTenantWorkspace(tid);
      expect(ws1.restaurant.planId).toBe('starter');
      expect(canAccessModule('hotel_owner', 'waiter_panel')).toBe(true);
      expect(hasPlanFeature(ws1.restaurant.planId, 'waiter_calls')).toBe(true);
      expect(evaluateHotelOwnerAccess(ws1.restaurant.status, ws1.subscription).allowed).toBe(true);

      // Customer presses Call Waiter from Starter hotel's table QR menu
      const targetTable = ws1.tables[0];
      const call = store.createPublicWaiterCall({
        restaurantSlug: starterHotel.hotel.slug,
        tokenId: targetTable.qrTokenId,
        reason: 'Call Waiter',
      });
      expect(call.tenantId).toBe(tid);
      expect(call.tableNumber).toBe(targetTable.tableNumber);
      expect(call.status).toBe('Open');

      // Correct table number appears in Starter hotel's Waiter Panel workspace
      const ws2 = store.getTenantWorkspace(tid);
      expect(ws2.waiterCalls.some((c) => c.id === call.id && c.tableNumber === targetTable.tableNumber)).toBe(true);

      // Voice announcement engine extracts & formats the table number cleanly
      const voiceEvents = extractWaiterPanelEvents(tid, ws2.waiterCalls, ws2.tables);
      expect(voiceEvents.some((e) => e.type === 'waiter_call' && e.tableNumber === targetTable.tableNumber)).toBe(true);
      const spokenText = formatVoiceAnnouncementText(
        { type: 'waiter_call', tableNumber: targetTable.tableNumber },
        'en'
      );
      expect(spokenText).toContain('Waiter, please come to Table Number');
      expect(spokenText).toContain(formatSpokenTableNumber(targetTable.tableNumber));

      // Waiter / Owner accepts (Pending -> Accepted) and completes (Accepted -> Completed)
      const accepted = store.updateWaiterCall(tid, call.id, 'Acknowledged');
      expect(accepted.status).toBe('Acknowledged');
      const completed = store.updateWaiterCall(tid, call.id, 'Resolved');
      expect(completed.status).toBe('Resolved');

      // Expired Starter hotel is strictly blocked from Waiter Panel & Call Waiter
      store.updateHotelByAdmin(tid, { status: 'active', subscriptionExpiryDate: '2025-01-01' }, adminActor);
      const wsExpired = store.getTenantWorkspace(tid);
      expect(evaluateHotelOwnerAccess(wsExpired.restaurant.status, wsExpired.subscription).allowed).toBe(false);
      expect(() => store.updateWaiterCall(tid, call.id, 'Acknowledged')).toThrow(StoreValidationError);
      expect(() =>
        store.createPublicWaiterCall({
          restaurantSlug: starterHotel.hotel.slug,
          tokenId: targetTable.qrTokenId,
          reason: 'Call Waiter',
        })
      ).toThrow(StoreValidationError);
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
        if (fs.existsSync(`${tmpFile}.secrets.json`)) fs.unlinkSync(`${tmpFile}.secrets.json`);
      } catch {
        // ignore cleanup
      }
    }
  });
});

// ============================================================================
// SUITE 20: STARTER ₹499 LOGIN ACCESS, SESSION PERSISTENCE & ROUTING GUARDS
// ============================================================================
describe('Suite 20: Starter ₹499 Login Access, Session Secret Persistence & Routing Guards', () => {
  it('normalizes plan IDs case-insensitively and evaluates date-only expiry through end of day IST', () => {
    expect(normalizePlanId('Starter')).toBe('starter');
    expect(normalizePlanId('STARTER')).toBe('starter');
    expect(normalizePlanId('starter_499')).toBe('starter');
    expect(normalizePlanId('Professional')).toBe('professional');
    expect(normalizePlanId('pro')).toBe('professional');
    expect(normalizePlanId('Premium')).toBe('premium');
    expect(normalizePlanId('free_demo')).toBe('free_trial');

    expect(getPlanDefinition('STARTER').monthlyPriceInr).toBe(499);
    expect(hasPlanFeature('STARTER', 'waiter_calls')).toBe(true);
    expect(hasPlanFeature('Professional', 'reports_csv')).toBe(true);
    expect(hasPlanFeature('Premium', 'multi_branch')).toBe(true);

    // Date-only expiry '2026-08-15' must remain active at 12:00 PM IST on 2026-08-15
    const middayIstMs = Date.parse('2026-08-15T12:00:00.000+05:30');
    const expiryMs = parseSubscriptionExpiryMs('2026-08-15');
    expect(expiryMs).toBeGreaterThan(middayIstMs);
    expect(
      evaluateHotelOwnerAccess(
        'active',
        { status: 'active', expiryDateIso: '2026-08-15' },
        undefined,
        middayIstMs
      ).allowed
    ).toBe(true);

    // Next day morning after '2026-08-15' must expire properly
    const nextDayIstMs = Date.parse('2026-08-16T00:05:00.000+05:30');
    expect(
      evaluateHotelOwnerAccess(
        'active',
        { status: 'active', expiryDateIso: '2026-08-15' },
        undefined,
        nextDayIstMs
      ).allowed
    ).toBe(false);
  });

  it('allows active ₹499 Starter, ₹999 Professional, and ₹1,999 Premium login, persists session secrets across restart, and restores status on expiry extension', () => {
    const tmpFile = path.join(
      os.tmpdir(),
      `dineos-starter-login-regression-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );

    try {
      const store1 = new DineOsTenantStore({ filePath: tmpFile });
      const adminActor = { uid: 'super_admin_test', email: 'jayeshkhandebharad3@gmail.com' };

      // 1. Configure platform UPI QR, then register & approve a ₹499 Starter hotel via public registration + UPI payment flow
      const tinyPng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      store1.updatePlatformPaymentSettings(
        {
          upiId: 'dineos@okhdfcbank',
          payeeName: 'DineOS Technologies',
          qrImageDataUrl: tinyPng,
        },
        adminActor
      );
      const reg = store1.submitHotelRegistrationRequest({
        hotelName: 'Sahyadri Pure Veg',
        ownerName: 'Mahesh Patil',
        phone: '9822777123',
        email: 'mahesh@sahyadripureveg.in',
        address: 'Paud Road, Kothrud',
        city: 'Pune',
        businessType: 'Restaurant',
        foodType: 'pure_veg',
        registrationType: 'paid_subscription',
        planId: 'starter',
      });
      store1.acceptRegistrationRequestByAdmin(reg.request.requestId, adminActor);
      store1.submitRegistrationPaymentProof({
        requestId: reg.request.requestId,
        email: 'mahesh@sahyadripureveg.in',
        verificationCode: reg.verificationCode,
        upiTransactionId: 'UTR499STARTER2026001',
        screenshotDataUrl: tinyPng,
        screenshotFileName: 'utr-499.png',
      });
      const approved = store1.approveRegistrationPaymentByAdmin(reg.request.requestId, adminActor);
      const starterTenantId = approved.credentials.tenantId;

      // 2. Active ₹499 Starter owner logs in and opens workspace
      const starterLogin = store1.authenticateHotelOwner(
        approved.credentials.loginId,
        approved.credentials.tempPassword
      );
      expect(starterLogin.session.tenantId).toBe(starterTenantId);
      expect(starterLogin.restaurant.planId).toBe('starter');
      expect(starterLogin.restaurant.status).toBe('active');
      expect(starterLogin.subscription?.planId).toBe('starter');
      expect(starterLogin.subscription?.status).toBe('active');
      expect(starterLogin.subscription?.monthlyAmountInr).toBe(499);

      const accessDecision = evaluateHotelOwnerAccess(
        starterLogin.restaurant.status,
        starterLogin.subscription
      );
      expect(accessDecision.allowed).toBe(true);
      expect(accessDecision.reasonCode).toBe('ok');

      // Missing Pro/Premium features NEVER block Starter login or dashboard access
      expect(hasPlanFeature('starter', 'waiter_calls')).toBe(true);
      expect(hasPlanFeature('starter', 'reports_csv')).toBe(false);
      expect(hasPlanFeature('starter', 'gst_billing')).toBe(false);
      expect(hasPlanFeature('starter', 'multi_branch')).toBe(false);
      expect(() => store1.assertOperationalSubscription(starterTenantId)).not.toThrow();

      // 3. Simulate server restart (new DineOsTenantStore instance on same filePath, no explicit secret)
      const store2 = new DineOsTenantStore({ filePath: tmpFile });
      const verifiedAfterRestart = store2.verifySessionToken(starterLogin.token);
      expect(verifiedAfterRestart.valid).toBe(true);
      expect(verifiedAfterRestart.payload?.tenantId).toBe(starterTenantId);

      const wsAfterRestart = store2.getTenantWorkspace(starterTenantId);
      expect(wsAfterRestart.restaurant.planId).toBe('starter');
      expect(wsAfterRestart.subscription?.status).toBe('active');

      // 4. Extending an expired hotel's expiry date via Super Admin restores active subscription status
      store2.updateHotelByAdmin(
        starterTenantId,
        { subscriptionExpiryDate: '2025-01-01' },
        adminActor
      );
      expect(store2.syncSubscriptionExpiry(starterTenantId).expired).toBe(true);

      const futureDate = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
      const reactivated = store2.updateHotelByAdmin(
        starterTenantId,
        { subscriptionExpiryDate: futureDate },
        adminActor
      );
      expect(reactivated.subscription?.status).toBe('active');
      expect(
        evaluateHotelOwnerAccess(reactivated.hotel.status, reactivated.subscription).allowed
      ).toBe(true);

      // 5. Professional (₹999) and Premium (₹1,999) hotels continue logging in uninterrupted
      const proHotel = store2.createHotelByAdmin(
        {
          name: 'Deccan Pro Kitchen',
          ownerName: 'Ramesh Deshmukh',
          phone: '9822777456',
          email: 'ramesh@deccanpro.in',
          address: 'FC Road',
          city: 'Pune',
          planId: 'professional',
          subscriptionStartDate: new Date().toISOString().slice(0, 10),
          subscriptionExpiryDate: futureDate,
          status: 'active',
          tempPassword: 'ProLogin#2026',
        },
        adminActor
      );
      const premHotel = store2.createHotelByAdmin(
        {
          name: 'Royal Heritage Palace',
          ownerName: 'Vikram Pawar',
          phone: '9822777789',
          email: 'vikram@royalheritage.in',
          address: 'Koregaon Park',
          city: 'Pune',
          planId: 'premium',
          subscriptionStartDate: new Date().toISOString().slice(0, 10),
          subscriptionExpiryDate: futureDate,
          status: 'active',
          tempPassword: 'PremLogin#2026',
        },
        adminActor
      );

      const proLogin = store2.authenticateHotelOwner(proHotel.loginId, 'ProLogin#2026');
      expect(proLogin.restaurant.planId).toBe('professional');
      expect(evaluateHotelOwnerAccess(proLogin.restaurant.status, proLogin.subscription).allowed).toBe(true);

      const premLogin = store2.authenticateHotelOwner(premHotel.loginId, 'PremLogin#2026');
      expect(premLogin.restaurant.planId).toBe('premium');
      expect(evaluateHotelOwnerAccess(premLogin.restaurant.status, premLogin.subscription).allowed).toBe(true);

      // 6. Verify App.tsx routing & authReady guards prevent dashboard lockups
      const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
      expect(appSrc).toContain('if (!authReady && !isHotelOwnerAuthenticated && !isSuperAdmin)');
      expect(appSrc).toContain('key="portal-owner-dashboard"');
      expect(appSrc).toContain("(activeRestaurant.planId || 'starter').toUpperCase()");
      expect(appSrc).toContain('[initialView, location.pathname]');
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
        if (fs.existsSync(`${tmpFile}.secrets.json`)) fs.unlinkSync(`${tmpFile}.secrets.json`);
      } catch {
        // ignore cleanup
      }
    }
  });
});

// ============================================================================
// SUITE 21: FINAL ZERO-DEMO PRODUCTION CLEANUP & AUTO-SEED DISABLEMENT
// ============================================================================
describe('Suite 21: Final Production Zero-Demo Cleanup & Auto-Seed Disablement', () => {
  it('disables automatic demo seeding and fallback demo menus across backend and frontend in production', () => {
    const authSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx'), 'utf8');
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const adminSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/admin/SuperAdminConsole.tsx'),
      'utf8'
    );
    const hotelMgmtSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/admin/HotelManagementPanel.tsx'),
      'utf8'
    );
    const qrMenuSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/customer/CustomerQrMenu.tsx'),
      'utf8'
    );
    const marketingSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/marketing/MarketingSite.tsx'),
      'utf8'
    );
    const seedSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/seedData.ts'), 'utf8');

    // 1. AuthContext NEVER auto-seeds demo hotels on Super Admin login
    expect(authSrc).not.toContain("doc(db, 'restaurants', 'tenant_spice_courtyard')");
    expect(authSrc).toContain('isDemoSeedingAllowedClient()');

    // 2. server.ts NEVER runs ensureDemoShowcaseHotel unconditionally in production
    expect(serverSrc).toContain("if (process.env.ENABLE_DEMO_SEED === 'true' && !isProd)");
    expect(serverSrc).toContain('tenantStore.ensureDemoShowcaseHotel()');

    // 3. SuperAdminConsole hides Seed button unless dev/demo flag is explicitly enabled
    //    and provides the verified Firestore backup + full test-hotel cleanup tool
    expect(adminSrc).toContain('demoSeedingEnabled && (');
    expect(adminSrc).toContain('cleanupAllExistingFirestoreTestHotels');
    expect(adminSrc).toContain('exportAllExistingFirestoreHotelBackup');

    // 4. CustomerQrMenu guards hardcoded DEMO_RESTAURANTS fallbacks behind isDemoSeedingAllowedClient()
    expect(qrMenuSrc).toContain('const demoTokenMatch = isDemoSeedingAllowedClient()');
    expect(qrMenuSrc).toContain('const demoMatch = isDemoSeedingAllowedClient()');

    // 5. MarketingSite contains no hardcoded links to deleted demo hotel slugs
    expect(marketingSrc).not.toContain('jk-multiservices-demo');

    // 6. HotelManagementPanel excludes demo tenants & renders required production columns
    expect(hotelMgmtSrc).toContain('!isApprovedLegacyDemoTenantId(r.tenantId)');
    expect(hotelMgmtSrc).toContain('Registered:');
    expect(hotelMgmtSrc).toContain('Hotel / Login ID');
    expect(hotelMgmtSrc).toContain('Plan, Payment &amp; Expiry');
    expect(hotelMgmtSrc).not.toContain('Retained Demo');

    // 7. seedData includes full Firestore backup & cleanup helpers while protecting platform collections
    expect(seedSrc).toContain('export async function exportAllExistingFirestoreHotelBackup');
    expect(seedSrc).toContain('export async function cleanupAllExistingFirestoreTestHotels');
    expect(seedSrc).toContain("'tenant_spice_courtyard'");
    expect(seedSrc).toContain("'tenant_dakshin_filter'");
    expect(seedSrc).toContain("'tenant_konkan_coast'");
  });

  it('confirms production server store has zero demo/test hotels while preserving Super Admin and platform config', () => {
    const prodFile = path.resolve(process.cwd(), 'data', 'dineos-tenants.json');
    expect(fs.existsSync(prodFile)).toBe(true);
    const prodData = JSON.parse(fs.readFileSync(prodFile, 'utf8')) as {
      superAdmin: { email: string; role: string; passwordHash: string };
      platformPaymentSettings: { upiId: string; isConfigured: boolean };
      restaurants: Record<string, unknown>;
      credentials: Record<string, unknown>;
      subscriptions: Record<string, unknown>;
      settings: Record<string, unknown>;
      categories: unknown[];
      menuItems: unknown[];
      tables: unknown[];
      qrTokens: unknown[];
      orders: unknown[];
      bills: unknown[];
      waiterCalls: unknown[];
      staff: unknown[];
      reviews: unknown[];
      payments: unknown[];
      registrationRequests: unknown[];
      passwordResetRequests: unknown[];
      adminNotifications: unknown[];
      auditLogs: unknown[];
    };

    // Zero demo/test hotels and zero residual hotel/test data in production server store
    expect(Object.keys(prodData.restaurants)).toHaveLength(0);
    expect(Object.keys(prodData.credentials)).toHaveLength(0);
    expect(Object.keys(prodData.subscriptions)).toHaveLength(0);
    expect(Object.keys(prodData.settings)).toHaveLength(0);
    expect(prodData.categories).toHaveLength(0);
    expect(prodData.menuItems).toHaveLength(0);
    expect(prodData.tables).toHaveLength(0);
    expect(prodData.qrTokens).toHaveLength(0);
    expect(prodData.orders).toHaveLength(0);
    expect(prodData.bills).toHaveLength(0);
    expect(prodData.waiterCalls).toHaveLength(0);
    expect(prodData.staff).toHaveLength(0);
    expect(prodData.reviews).toHaveLength(0);
    expect(prodData.payments).toHaveLength(0);
    expect(prodData.registrationRequests).toHaveLength(0);
    expect(prodData.passwordResetRequests).toHaveLength(0);
    expect(prodData.adminNotifications).toHaveLength(0);

    // Super Admin, platform payment settings, and audit logs remain intact
    expect(prodData.superAdmin).toBeDefined();
    expect(prodData.superAdmin.role).toBe('super_admin');
    expect(typeof prodData.superAdmin.email).toBe('string');
    expect(prodData.superAdmin.email.length).toBeGreaterThan(3);
    expect(prodData.platformPaymentSettings).toBeDefined();
    expect(Array.isArray(prodData.auditLogs)).toBe(true);
    expect(prodData.auditLogs.length).toBeGreaterThan(0);
  });
});











