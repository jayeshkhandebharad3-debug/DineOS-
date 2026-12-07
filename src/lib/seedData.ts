import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import type {
  MenuCategory,
  MenuItem,
  PlanId,
  Restaurant,
} from '../types/domain';
import { PLAN_DEFINITIONS } from './domainLogic';
import { db, handleFirestoreError, OperationType } from './firebase';

export const ASSET_IMAGES = {
  heroDining: '/src/assets/images/hero_restaurant_dining_1796402901735.jpg',
  paneerTikka: '/src/assets/images/dish_paneer_tikka_1796402890244.jpg',
  butterChicken: '/src/assets/images/dish_butter_chicken_1796402885568.jpg',
  masalaDosa: '/src/assets/images/dish_masala_dosa_1796402886770.jpg',
  filterCoffee: '/src/assets/images/dish_filter_coffee_1796402886373.jpg',
} as const;

export interface DemoRestaurantPreview {
  tenantId: string;
  slug: string;
  name: string;
  businessType: Restaurant['businessType'];
  city: string;
  address: string;
  phone: string;
  email: string;
  gstin?: string;
  openingHours: string;
  planId: PlanId;
  subscriptionStatus: 'active' | 'trial';
  cgstPct: number;
  sgstPct: number;
  serviceChargePct: number;
  wifiEnabled: boolean;
  wifiSsid?: string;
  wifiPassword?: string;
  googleReviewUrl: string;
  heroDishImage: string;
  sampleTokenId: string;
  sampleTableNumber: string;
}

export const APPROVED_LEGACY_DEMO_TENANT_IDS = [
  'tenant_spice_courtyard',
  'tenant_dakshin_filter',
  'tenant_konkan_coast',
] as const;

export type ApprovedLegacyDemoTenantId = (typeof APPROVED_LEGACY_DEMO_TENANT_IDS)[number];

export function isApprovedLegacyDemoTenantId(tenantId?: string | null): boolean {
  return Boolean(
    tenantId &&
      (APPROVED_LEGACY_DEMO_TENANT_IDS as readonly string[]).includes(String(tenantId).trim())
  );
}

/**
 * Demo hotel seeding is STRICTLY DISABLED in production builds.
 * It can only run in local development when VITE_ENABLE_DEMO_SEED=true is explicitly configured.
 */
export function isDemoSeedingAllowedClient(): boolean {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  return Boolean(env?.DEV === true && env?.VITE_ENABLE_DEMO_SEED === 'true');
}

export const DEMO_RESTAURANTS: DemoRestaurantPreview[] = [
  {
    tenantId: 'tenant_spice_courtyard',
    slug: 'spice-courtyard-pune',
    name: 'Spice Courtyard Pune',
    businessType: 'Restaurant',
    city: 'Pune',
    address: 'Lane 6, Koregaon Park, Pune, Maharashtra 411001',
    phone: '+91 20 2615 4820',
    email: 'hello@spicecourtyard.in',
    gstin: '27AABCS1429B1Z5',
    openingHours: '12:00 PM – 11:30 PM IST',
    planId: 'premium',
    subscriptionStatus: 'active',
    cgstPct: 2.5,
    sgstPct: 2.5,
    serviceChargePct: 5,
    wifiEnabled: true,
    wifiSsid: 'SpiceCourtyard_Guest',
    wifiPassword: 'Tandoor@2026',
    googleReviewUrl: 'https://g.page/r/spice-courtyard-pune/review',
    heroDishImage: ASSET_IMAGES.paneerTikka,
    sampleTokenId: 'qr_spice_t1',
    sampleTableNumber: 'T-01',
  },
  {
    tenantId: 'tenant_dakshin_filter',
    slug: 'dakshin-filter-house',
    name: 'Dakshin Filter House',
    businessType: 'Cafe',
    city: 'Bengaluru',
    address: '100 Feet Road, Indiranagar, Bengaluru, Karnataka 560038',
    phone: '+91 80 4123 7790',
    email: 'care@dakshinfilter.in',
    gstin: '29AABCD8821K1Z2',
    openingHours: '7:00 AM – 10:30 PM IST',
    planId: 'professional',
    subscriptionStatus: 'active',
    cgstPct: 2.5,
    sgstPct: 2.5,
    serviceChargePct: 0,
    wifiEnabled: true,
    wifiSsid: 'DakshinFilter_5G',
    wifiPassword: 'FilterKaapi88',
    googleReviewUrl: 'https://g.page/r/dakshin-filter-house/review',
    heroDishImage: ASSET_IMAGES.masalaDosa,
    sampleTokenId: 'qr_dakshin_t1',
    sampleTableNumber: 'C-01',
  },
  {
    tenantId: 'tenant_konkan_coast',
    slug: 'konkan-coast-kitchen',
    name: 'Konkan Coast Kitchen',
    businessType: 'Food Outlet',
    city: 'Mumbai',
    address: 'Pali Mala Road, Bandra West, Mumbai, Maharashtra 400050',
    phone: '+91 22 2640 9130',
    email: 'desk@konkancoast.in',
    openingHours: '11:30 AM – 11:00 PM IST',
    planId: 'starter',
    subscriptionStatus: 'trial',
    cgstPct: 2.5,
    sgstPct: 2.5,
    serviceChargePct: 0,
    wifiEnabled: false,
    googleReviewUrl: 'https://g.page/r/konkan-coast-kitchen/review',
    heroDishImage: ASSET_IMAGES.butterChicken,
    sampleTokenId: 'qr_konkan_t1',
    sampleTableNumber: 'K-01',
  },
];

interface SeedMenuTemplate {
  categories: { id: string; name: string; description: string; sortOrder: number }[];
  items: {
    id: string;
    categoryId: string;
    name: string;
    description: string;
    priceInr: number;
    dietaryType: MenuItem['dietaryType'];
    imageUrl?: string;
    isPopular?: boolean;
    prepTimeMinutes: number;
    variants: { name: string; priceDeltaInr: number }[];
    addons: { name: string; priceInr: number }[];
  }[];
  tables: { id: string; tokenId: string; tableNumber: string; section: string; capacity: number }[];
}

const DEMO_CATALOGS: Record<string, SeedMenuTemplate> = {
  tenant_spice_courtyard: {
    categories: [
      { id: 'cat_sc_tandoor', name: 'Clay Oven Starters', description: 'Char-grilled over live charcoal', sortOrder: 1 },
      { id: 'cat_sc_mains', name: 'Signature Curries', description: 'Slow-simmered North Indian classics', sortOrder: 2 },
      { id: 'cat_sc_breads', name: 'Breads & Rice', description: 'Hand-stretched tandoori breads & biryani', sortOrder: 3 },
      { id: 'cat_sc_desserts', name: 'Desserts & Drinks', description: 'House-churned kulfi & coolers', sortOrder: 4 },
    ],
    items: [
      {
        id: 'item_sc_paneer',
        categoryId: 'cat_sc_tandoor',
        name: 'Smoked Paneer Tikka Masala',
        description: 'Malai cottage cheese charred with bell peppers, served with mint chutney and roasted tomato gravy.',
        priceInr: 385,
        dietaryType: 'veg',
        imageUrl: ASSET_IMAGES.paneerTikka,
        isPopular: true,
        prepTimeMinutes: 14,
        variants: [
          { name: 'Regular (6 pcs)', priceDeltaInr: 0 },
          { name: 'Family Platter (10 pcs)', priceDeltaInr: 180 },
        ],
        addons: [
          { name: 'Extra Mint Chutney', priceInr: 35 },
          { name: 'Garlic Butter Drizzle', priceInr: 45 },
        ],
      },
      {
        id: 'item_sc_butter_chicken',
        categoryId: 'cat_sc_mains',
        name: 'Old Delhi Murgh Makhani',
        description: 'Tandoori chicken simmered in velvety tomato-cashew makhani sauce finished with kasuri methi.',
        priceInr: 465,
        dietaryType: 'non_veg',
        imageUrl: ASSET_IMAGES.butterChicken,
        isPopular: true,
        prepTimeMinutes: 16,
        variants: [
          { name: 'Boneless', priceDeltaInr: 0 },
          { name: 'Half Portion', priceDeltaInr: -120 },
        ],
        addons: [
          { name: 'Butter Garlic Naan', priceInr: 95 },
          { name: 'Extra Makhani Gravy', priceInr: 80 },
        ],
      },
      {
        id: 'item_sc_dal_makhani',
        categoryId: 'cat_sc_mains',
        name: '24-Hour Dal Courtyard',
        description: 'Whole black urad lentils slow-cooked overnight with white butter and crushed ginger.',
        priceInr: 325,
        dietaryType: 'veg',
        isPopular: true,
        prepTimeMinutes: 10,
        variants: [{ name: 'Full Bowl', priceDeltaInr: 0 }],
        addons: [{ name: 'Laccha Paratha', priceInr: 85 }],
      },
      {
        id: 'item_sc_garlic_naan',
        categoryId: 'cat_sc_breads',
        name: 'Blistered Garlic Butter Naan',
        description: 'Refined flour flatbread brushed with roasted garlic and cultured Amul butter.',
        priceInr: 95,
        dietaryType: 'veg',
        prepTimeMinutes: 7,
        variants: [
          { name: 'Classic', priceDeltaInr: 0 },
          { name: 'Cheese Stuffed', priceDeltaInr: 55 },
        ],
        addons: [],
      },
      {
        id: 'item_sc_kulfi',
        categoryId: 'cat_sc_desserts',
        name: 'Saffron Pistachio Cheesecake & Coffee',
        description: 'Kesar-cardamom baked cheesecake paired with freshly brewed filter espresso.',
        priceInr: 260,
        dietaryType: 'veg',
        imageUrl: ASSET_IMAGES.filterCoffee,
        prepTimeMinutes: 6,
        variants: [],
        addons: [{ name: 'Warm Rabri Pour', priceInr: 65 }],
      },
    ],
    tables: [
      { id: 'tbl_sc_1', tokenId: 'qr_spice_t1', tableNumber: 'T-01', section: 'Main Courtyard', capacity: 4 },
      { id: 'tbl_sc_2', tokenId: 'qr_spice_t2', tableNumber: 'T-02', section: 'Main Courtyard', capacity: 2 },
      { id: 'tbl_sc_3', tokenId: 'qr_spice_t3', tableNumber: 'T-03', section: 'Garden Deck', capacity: 6 },
      { id: 'tbl_sc_4', tokenId: 'qr_spice_t4', tableNumber: 'T-04', section: 'Private Alcove', capacity: 8 },
    ],
  },
  tenant_dakshin_filter: {
    categories: [
      { id: 'cat_df_dosas', name: 'Crisp Dosas & Tiffin', description: 'Fermented heirloom rice-lentil crepes', sortOrder: 1 },
      { id: 'cat_df_coffee', name: 'Filter Coffee & Beverages', description: 'Chikmagalur estate brass-tumbler brews', sortOrder: 2 },
      { id: 'cat_df_meals', name: 'Meals & Rice Bowls', description: 'Comforting South Indian midday plates', sortOrder: 3 },
    ],
    items: [
      {
        id: 'item_df_masala_dosa',
        categoryId: 'cat_df_dosas',
        name: 'Ghee Roast Masala Dosa',
        description: 'Golden crisp fermented dosa stuffed with spiced potato palya, served with coconut chutney & sambar.',
        priceInr: 185,
        dietaryType: 'veg',
        imageUrl: ASSET_IMAGES.masalaDosa,
        isPopular: true,
        prepTimeMinutes: 9,
        variants: [
          { name: 'Classic Ghee', priceDeltaInr: 0 },
          { name: 'Podi Masala Upgrade', priceDeltaInr: 35 },
        ],
        addons: [
          { name: 'Extra Ghee', priceInr: 30 },
          { name: 'Medu Vada (1 pc)', priceInr: 55 },
        ],
      },
      {
        id: 'item_df_filter_coffee',
        categoryId: 'cat_df_coffee',
        name: 'Kumbakonam Brass Filter Coffee',
        description: 'Single-estate 80:20 Arabica-chicory decoction frothed with farm milk in a brass davara.',
        priceInr: 95,
        dietaryType: 'veg',
        imageUrl: ASSET_IMAGES.filterCoffee,
        isPopular: true,
        prepTimeMinutes: 4,
        variants: [
          { name: 'Regular Sugar', priceDeltaInr: 0 },
          { name: 'Jaggery Sweetened', priceDeltaInr: 15 },
          { name: 'No Sugar', priceDeltaInr: 0 },
        ],
        addons: [],
      },
      {
        id: 'item_df_bisi_bele',
        categoryId: 'cat_df_meals',
        name: 'Bisi Bele Bath with Boondi',
        description: 'Aromatic Karnataka lentil-rice medley tempered with curry leaves, cashews, and crispy khara boondi.',
        priceInr: 215,
        dietaryType: 'veg',
        prepTimeMinutes: 10,
        variants: [],
        addons: [{ name: 'Curd Raita', priceInr: 40 }],
      },
    ],
    tables: [
      { id: 'tbl_df_1', tokenId: 'qr_dakshin_t1', tableNumber: 'C-01', section: 'Verandah', capacity: 2 },
      { id: 'tbl_df_2', tokenId: 'qr_dakshin_t2', tableNumber: 'C-02', section: 'Verandah', capacity: 4 },
      { id: 'tbl_df_3', tokenId: 'qr_dakshin_t3', tableNumber: 'C-03', section: 'Coffee Bar', capacity: 4 },
    ],
  },
  tenant_konkan_coast: {
    categories: [
      { id: 'cat_kc_coastal', name: 'Malvani Coastal Plates', description: 'Fresh coconut, kokum & roasted spices', sortOrder: 1 },
      { id: 'cat_kc_coolers', name: 'Kokum & Solkadhi', description: 'Cooling coastal beverages', sortOrder: 2 },
    ],
    items: [
      {
        id: 'item_kc_chicken_sukha',
        categoryId: 'cat_kc_coastal',
        name: 'Malvani Chicken Sukha & Wade',
        description: 'Dry-roasted Malvani spiced chicken served with fluffy multigrain kombdi wade.',
        priceInr: 390,
        dietaryType: 'non_veg',
        imageUrl: ASSET_IMAGES.butterChicken,
        isPopular: true,
        prepTimeMinutes: 15,
        variants: [{ name: 'Regular Plate', priceDeltaInr: 0 }],
        addons: [{ name: 'Extra Wade (2 pcs)', priceInr: 70 }],
      },
      {
        id: 'item_kc_paneer_ghee',
        categoryId: 'cat_kc_coastal',
        name: 'Kundapur Paneer Ghee Roast',
        description: 'Cottage cheese tossed in roasted Byadagi chilli masala, curry leaves, and clarified butter.',
        priceInr: 340,
        dietaryType: 'veg',
        imageUrl: ASSET_IMAGES.paneerTikka,
        isPopular: true,
        prepTimeMinutes: 12,
        variants: [],
        addons: [{ name: 'Neer Dosa (3 pcs)', priceInr: 85 }],
      },
      {
        id: 'item_kc_solkadhi',
        categoryId: 'cat_kc_coolers',
        name: 'Chilled Ratnagiri Solkadhi',
        description: 'Fresh pressed coconut milk infused with Ratnagiri kokum petals, green chilli, and garlic.',
        priceInr: 110,
        dietaryType: 'veg',
        prepTimeMinutes: 3,
        variants: [],
        addons: [],
      },
    ],
    tables: [
      { id: 'tbl_kc_1', tokenId: 'qr_konkan_t1', tableNumber: 'K-01', section: 'Bistro Floor', capacity: 4 },
      { id: 'tbl_kc_2', tokenId: 'qr_konkan_t2', tableNumber: 'K-02', section: 'Bistro Floor', capacity: 2 },
    ],
  },
};

export function getFallbackPublicMenu(tenantId: string): {
  restaurant: Restaurant | null;
  categories: MenuCategory[];
  items: MenuItem[];
} {
  const demo = DEMO_RESTAURANTS.find((r) => r.tenantId === tenantId);
  const catalog = DEMO_CATALOGS[tenantId];
  if (!demo || !catalog) {
    return { restaurant: null, categories: [], items: [] };
  }
  const restaurant: Restaurant = {
    id: demo.tenantId,
    tenantId: demo.tenantId,
    name: demo.name,
    slug: demo.slug,
    businessType: demo.businessType,
    address: demo.address,
    city: demo.city,
    phone: demo.phone,
    email: demo.email,
    gstin: demo.gstin,
    openingHours: demo.openingHours,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    status: demo.subscriptionStatus === 'active' ? 'active' : 'trial',
    planId: demo.planId,
    ownerUid: 'seed_owner',
    memberUids: ['seed_owner'],
    cgstPct: demo.cgstPct,
    sgstPct: demo.sgstPct,
    serviceChargePct: demo.serviceChargePct,
    wifiEnabled: demo.wifiEnabled,
    wifiSsid: demo.wifiSsid,
    wifiPassword: demo.wifiPassword,
    googleReviewUrl: demo.googleReviewUrl,
    isDemo: true,
  };
  const categories: MenuCategory[] = catalog.categories.map((c) => ({
    ...c,
    tenantId: demo.tenantId,
    ownerUid: 'seed_owner',
    memberUids: ['seed_owner'],
    isActive: true,
    isPublic: true,
  }));
  const items: MenuItem[] = catalog.items.map((item) => ({
    ...item,
    tenantId: demo.tenantId,
    ownerUid: 'seed_owner',
    memberUids: ['seed_owner'],
    isAvailable: true,
    isPublic: true,
  }));
  return { restaurant, categories, items };
}

export async function writeAuditLog(params: {
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetCollection: string;
  targetId: string;
  summary: string;
}): Promise<void> {
  const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      tenantId: params.tenantId,
      ownerUid: params.ownerUid,
      memberUids: params.memberUids.length ? params.memberUids : [params.actorUid],
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: params.action.slice(0, 80),
      targetCollection: params.targetCollection.slice(0, 60),
      targetId: params.targetId.slice(0, 128),
      summary: params.summary.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `auditLogs/${logId}`);
  }
}

/**
 * Seeds all 3 independent demo restaurants, plans, menus, tables, QR tokens,
 * staff, sample orders, waiter calls, reviews, subscriptions, payments, and support tickets.
 * Safe and idempotent when executed by a signed-in Super Admin.
 */
export async function seedDemoEcosystem(actorUid: string, actorEmail: string): Promise<{ seededCount: number }> {
  if (!isDemoSeedingAllowedClient()) {
    throw new Error(
      'Demo hotel seeding is disabled in production. Set VITE_ENABLE_DEMO_SEED=true in development to enable.'
    );
  }
  const now = new Date();
  const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const startIso = now.toISOString();

  try {
    // 1. Seed Plans (including 5-day Free Trial + paid tiers)
    const planBatch = writeBatch(db);
    for (const plan of Object.values(PLAN_DEFINITIONS)) {
      planBatch.set(doc(db, 'plans', plan.id), {
        id: plan.id,
        name: plan.name,
        monthlyPriceInr: plan.monthlyPriceInr,
        durationDays: plan.durationDays,
        isTrial: Boolean(plan.isTrial),
        tagline: plan.tagline,
        maxTables: plan.maxTables,
        maxStaff: plan.maxStaff,
        maxBranches: plan.maxBranches,
        features: plan.featureLabels,
        active: true,
        updatedAt: serverTimestamp(),
      });
    }
    await planBatch.commit();

    let seededCount = 0;

    // 2. Seed each of the 3 independent restaurants
    for (const demo of DEMO_RESTAURANTS) {
      const existingSnap = await getDoc(doc(db, 'restaurants', demo.tenantId));
      const catalog = DEMO_CATALOGS[demo.tenantId];
      if (!catalog) continue;

      const memberUids = [actorUid];

      // Create restaurant + membership first so downstream checks pass cleanly
      const coreBatch = writeBatch(db);
      if (!existingSnap.exists()) {
        coreBatch.set(doc(db, 'restaurants', demo.tenantId), {
          tenantId: demo.tenantId,
          name: demo.name,
          slug: demo.slug,
          businessType: demo.businessType,
          address: demo.address,
          city: demo.city,
          phone: demo.phone,
          email: demo.email,
          ...(demo.gstin ? { gstin: demo.gstin } : {}),
          openingHours: demo.openingHours,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
          status: demo.subscriptionStatus === 'active' ? 'active' : 'trial',
          planId: demo.planId,
          ownerUid: actorUid,
          memberUids,
          cgstPct: demo.cgstPct,
          sgstPct: demo.sgstPct,
          serviceChargePct: demo.serviceChargePct,
          wifiEnabled: demo.wifiEnabled,
          ...(demo.wifiSsid ? { wifiSsid: demo.wifiSsid } : {}),
          ...(demo.wifiPassword ? { wifiPassword: demo.wifiPassword } : {}),
          googleReviewUrl: demo.googleReviewUrl,
          isDemo: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        coreBatch.set(doc(db, 'memberships', `${demo.tenantId}_${actorUid}`), {
          tenantId: demo.tenantId,
          uid: actorUid,
          ownerUid: actorUid,
          role: 'owner',
          status: 'active',
          assignedTableIds: catalog.tables.map((t) => t.id),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        coreBatch.set(doc(db, 'restaurantSettings', demo.tenantId), {
          tenantId: demo.tenantId,
          ownerUid: actorUid,
          memberUids,
          ...(demo.gstin ? { gstin: demo.gstin } : {}),
          invoicePrefix: demo.slug.slice(0, 3).toUpperCase(),
          cgstPct: demo.cgstPct,
          sgstPct: demo.sgstPct,
          serviceChargePct: demo.serviceChargePct,
          upiId: `${demo.slug.replace(/-/g, '')}@okaxis`,
          autoAcceptOrders: false,
          allowWaiterCalls: true,
          wifiEnabled: demo.wifiEnabled,
          ...(demo.wifiSsid ? { wifiSsid: demo.wifiSsid } : {}),
          ...(demo.wifiPassword ? { wifiPassword: demo.wifiPassword } : {}),
          googleReviewUrl: demo.googleReviewUrl,
          updatedAt: serverTimestamp(),
        });

        const planDef = PLAN_DEFINITIONS[demo.planId];
        coreBatch.set(doc(db, 'subscriptions', `sub_${demo.tenantId}`), {
          tenantId: demo.tenantId,
          ownerUid: actorUid,
          memberUids,
          planId: demo.planId,
          monthlyAmountInr: planDef.monthlyPriceInr,
          status: demo.subscriptionStatus,
          startDateIso: startIso,
          expiryDateIso: demo.subscriptionStatus === 'active' ? in30Days : in7Days,
          renewalStatus: demo.subscriptionStatus === 'active' ? 'manual' : 'pending_verification',
          gatewayProvider: 'manual',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        coreBatch.set(doc(db, 'payments', `pay_sub_${demo.tenantId}`), {
          tenantId: demo.tenantId,
          ownerUid: actorUid,
          memberUids,
          paymentType: 'subscription',
          referenceId: `sub_${demo.tenantId}`,
          planId: demo.planId,
          amountInr: planDef.monthlyPriceInr,
          method: 'UPI',
          gatewayProvider: 'manual',
          gatewayReference: demo.subscriptionStatus === 'active' ? `UTR2026${demo.tenantId.slice(-4).toUpperCase()}` : 'UTR_PENDING_CHECK',
          status: demo.subscriptionStatus === 'active' ? 'Verified' : 'Pending',
          ...(demo.subscriptionStatus === 'active' ? { verifiedByUid: actorUid } : {}),
          notes: demo.subscriptionStatus === 'active' ? 'Verified monthly SaaS billing' : 'Awaiting Super Admin payment verification',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await coreBatch.commit();

        // Now seed isolated tenant catalog, tables, QR tokens, staff, sample order, review, ticket
        const tenantBatch = writeBatch(db);

        for (const cat of catalog.categories) {
          tenantBatch.set(doc(db, 'categories', cat.id), {
            tenantId: demo.tenantId,
            ownerUid: actorUid,
            memberUids,
            name: cat.name,
            description: cat.description,
            sortOrder: cat.sortOrder,
            isActive: true,
            isPublic: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        for (const item of catalog.items) {
          tenantBatch.set(doc(db, 'menuItems', item.id), {
            tenantId: demo.tenantId,
            ownerUid: actorUid,
            memberUids,
            categoryId: item.categoryId,
            name: item.name,
            description: item.description,
            priceInr: item.priceInr,
            dietaryType: item.dietaryType,
            ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
            isAvailable: true,
            isPopular: Boolean(item.isPopular),
            isPublic: true,
            prepTimeMinutes: item.prepTimeMinutes,
            variants: item.variants,
            addons: item.addons,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        catalog.tables.forEach((tbl, idx) => {
          tenantBatch.set(doc(db, 'tables', tbl.id), {
            tenantId: demo.tenantId,
            ownerUid: actorUid,
            memberUids,
            tableNumber: tbl.tableNumber,
            section: tbl.section,
            capacity: tbl.capacity,
            status: idx === 0 ? 'Occupied' : idx === 1 ? 'Reserved' : 'Available',
            ...(idx === 0 ? { activeOrderId: `ord_seed_${demo.tenantId}_1` } : {}),
            assignedWaiterName: idx % 2 === 0 ? 'Rohan Kulkarni' : 'Sneha Nair',
            qrTokenId: tbl.tokenId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          tenantBatch.set(doc(db, 'qrTokens', tbl.tokenId), {
            tokenId: tbl.tokenId,
            tenantId: demo.tenantId,
            ownerUid: actorUid,
            memberUids,
            restaurantSlug: demo.slug,
            tableId: tbl.id,
            tableNumber: tbl.tableNumber,
            active: true,
            createdAt: serverTimestamp(),
          });
        });

        // Staff directory entries
        const demoStaff = [
          { id: `stf_${demo.tenantId}_mgr`, name: 'Aarav Deshmukh', email: `manager@${demo.slug}.in`, phone: '+91 98220 11201', role: 'manager' as const, tables: catalog.tables.map((t) => t.tableNumber) },
          { id: `stf_${demo.tenantId}_wtr`, name: 'Rohan Kulkarni', email: `waiter@${demo.slug}.in`, phone: '+91 98220 11202', role: 'waiter' as const, tables: catalog.tables.slice(0, 2).map((t) => t.tableNumber) },
          { id: `stf_${demo.tenantId}_ktn`, name: 'Chef Vikram Joshi', email: `kitchen@${demo.slug}.in`, phone: '+91 98220 11203', role: 'kitchen' as const, tables: [] },
        ];
        for (const s of demoStaff) {
          tenantBatch.set(doc(db, 'staff', s.id), {
            tenantId: demo.tenantId,
            ownerUid: actorUid,
            memberUids,
            name: s.name,
            email: s.email,
            phone: s.phone,
            role: s.role,
            status: 'active',
            assignedTableNumbers: s.tables,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        // Seed 2 realistic orders per restaurant (1 active Preparing, 1 Completed Paid for analytics)
        const firstItem = catalog.items[0];
        const secondItem = catalog.items[1] || catalog.items[0];
        const firstTable = catalog.tables[0];

        const activeSubtotal = firstItem.priceInr * 2 + secondItem.priceInr;
        const activeCgst = Math.round(activeSubtotal * (demo.cgstPct / 100) * 100) / 100;
        const activeSgst = Math.round(activeSubtotal * (demo.sgstPct / 100) * 100) / 100;
        const activeSvc = Math.round(activeSubtotal * (demo.serviceChargePct / 100) * 100) / 100;
        const activeTotal = Math.round((activeSubtotal + activeCgst + activeSgst + activeSvc) * 100) / 100;

        const order1Id = `ord_seed_${demo.tenantId}_1`;
        tenantBatch.set(doc(db, 'orders', order1Id), {
          orderNumber: `ROS-${demo.slug.slice(0, 2).toUpperCase()}-1042`,
          tenantId: demo.tenantId,
          ownerUid: actorUid,
          memberUids,
          tableId: firstTable.id,
          tableNumber: firstTable.tableNumber,
          qrTokenId: firstTable.tokenId,
          idempotencyKey: `idem_${order1Id}`,
          orderSource: 'qr',
          status: 'Preparing',
          paymentStatus: 'Unpaid',
          paymentMethod: 'Unassigned',
          customerName: 'Meera & Friends',
          notes: 'Less spicy on starter please',
          itemsSummary: [
            {
              menuItemId: firstItem.id,
              name: firstItem.name,
              dietaryType: firstItem.dietaryType,
              addonNames: [],
              quantity: 2,
              unitPriceInr: firstItem.priceInr,
              lineTotalInr: firstItem.priceInr * 2,
              prepStatus: 'Preparing',
            },
            {
              menuItemId: secondItem.id,
              name: secondItem.name,
              dietaryType: secondItem.dietaryType,
              addonNames: [],
              quantity: 1,
              unitPriceInr: secondItem.priceInr,
              lineTotalInr: secondItem.priceInr,
              prepStatus: 'Pending',
            },
          ],
          subtotalInr: activeSubtotal,
          discountInr: 0,
          cgstInr: activeCgst,
          sgstInr: activeSgst,
          serviceChargeInr: activeSvc,
          totalInr: activeTotal,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        tenantBatch.set(doc(db, 'orderItems', `oi_${order1Id}_1`), {
          orderId: order1Id,
          tenantId: demo.tenantId,
          ownerUid: actorUid,
          memberUids,
          menuItemId: firstItem.id,
          name: firstItem.name,
          dietaryType: firstItem.dietaryType,
          addonNames: [],
          quantity: 2,
          unitPriceInr: firstItem.priceInr,
          lineTotalInr: firstItem.priceInr * 2,
          prepStatus: 'Preparing',
          instructions: 'Less spicy',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const order2Id = `ord_seed_${demo.tenantId}_2`;
        const paidSubtotal = firstItem.priceInr + secondItem.priceInr * 2;
        const paidCgst = Math.round(paidSubtotal * (demo.cgstPct / 100) * 100) / 100;
        const paidSgst = Math.round(paidSubtotal * (demo.sgstPct / 100) * 100) / 100;
        const paidSvc = Math.round(paidSubtotal * (demo.serviceChargePct / 100) * 100) / 100;
        const paidTotal = Math.round((paidSubtotal + paidCgst + paidSgst + paidSvc) * 100) / 100;

        tenantBatch.set(doc(db, 'orders', order2Id), {
          orderNumber: `ROS-${demo.slug.slice(0, 2).toUpperCase()}-1041`,
          tenantId: demo.tenantId,
          ownerUid: actorUid,
          memberUids,
          tableId: catalog.tables[1].id,
          tableNumber: catalog.tables[1].tableNumber,
          qrTokenId: catalog.tables[1].tokenId,
          idempotencyKey: `idem_${order2Id}`,
          orderSource: 'waiter',
          status: 'Completed',
          paymentStatus: 'Paid',
          paymentMethod: 'UPI',
          paymentReference: `UPI-4091-${demo.slug.slice(0, 3).toUpperCase()}`,
          customerName: 'Siddharth Rao',
          itemsSummary: [
            {
              menuItemId: firstItem.id,
              name: firstItem.name,
              dietaryType: firstItem.dietaryType,
              addonNames: [],
              quantity: 1,
              unitPriceInr: firstItem.priceInr,
              lineTotalInr: firstItem.priceInr,
              prepStatus: 'Served',
            },
            {
              menuItemId: secondItem.id,
              name: secondItem.name,
              dietaryType: secondItem.dietaryType,
              addonNames: [],
              quantity: 2,
              unitPriceInr: secondItem.priceInr,
              lineTotalInr: secondItem.priceInr * 2,
              prepStatus: 'Served',
            },
          ],
          subtotalInr: paidSubtotal,
          discountInr: 0,
          cgstInr: paidCgst,
          sgstInr: paidSgst,
          serviceChargeInr: paidSvc,
          totalInr: paidTotal,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        tenantBatch.set(doc(db, 'payments', `pay_${order2Id}`), {
          tenantId: demo.tenantId,
          ownerUid: actorUid,
          memberUids,
          paymentType: 'order',
          referenceId: order2Id,
          amountInr: paidTotal,
          method: 'UPI',
          gatewayProvider: 'manual',
          gatewayReference: `UPI-4091-${demo.slug.slice(0, 3).toUpperCase()}`,
          status: 'Paid',
          notes: 'Table UPI QR settlement',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        // Open Waiter Call
        tenantBatch.set(doc(db, 'waiterCalls', `wc_${demo.tenantId}_1`), {
          tenantId: demo.tenantId,
          ownerUid: actorUid,
          memberUids,
          tableId: firstTable.id,
          tableNumber: firstTable.tableNumber,
          qrTokenId: firstTable.tokenId,
          reason: 'Water Refill',
          notes: '2 warm water glasses please',
          status: 'Open',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        // Customer Review
        tenantBatch.set(doc(db, 'reviews', `rev_${demo.tenantId}_1`), {
          tenantId: demo.tenantId,
          ownerUid: actorUid,
          memberUids,
          orderId: order2Id,
          tableNumber: catalog.tables[1].tableNumber,
          customerName: 'Siddharth Rao',
          rating: 5,
          comment: `Ordering directly from the table QR at ${demo.name} was effortless and food arrived piping hot.`,
          isPublic: true,
          createdAt: serverTimestamp(),
        });

        // Support Ticket
        if (demo.tenantId === 'tenant_konkan_coast') {
          tenantBatch.set(doc(db, 'supportTickets', `tkt_${demo.tenantId}_1`), {
            tenantId: demo.tenantId,
            ownerUid: actorUid,
            memberUids,
            restaurantName: demo.name,
            subject: 'Verify UPI transfer for Starter plan activation',
            message: 'We transferred ₹499 via UPI for our monthly Starter subscription. Please verify and activate our live QR ordering.',
            priority: 'High',
            status: 'Open',
            createdByUid: actorUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        await tenantBatch.commit();
        seededCount += 1;
      }
    }

    if (seededCount > 0) {
      await writeAuditLog({
        tenantId: 'platform',
        ownerUid: actorUid,
        memberUids: [actorUid],
        actorUid,
        actorEmail,
        actorRole: 'super_admin',
        action: 'SEED_DEMO_RESTAURANTS',
        targetCollection: 'restaurants',
        targetId: 'demo_ecosystem',
        summary: `Initialized ${seededCount} independent demo restaurants with isolated menus, tables, QR tokens, orders, and subscriptions.`,
      });
    }

    return { seededCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'seedDemoEcosystem');
  }
}

const FIRESTORE_DEMO_SUBCOLLECTIONS = [
  'categories',
  'menuItems',
  'tables',
  'qrTokens',
  'orders',
  'orderItems',
  'waiterCalls',
  'staff',
  'reviews',
  'payments',
  'subscriptions',
  'memberships',
  'supportTickets',
] as const;

export interface FirestoreDemoBackupSnapshot {
  generatedAtIso: string;
  approvedDemoTenantIds: string[];
  verifiedTenantsFound: Array<{ tenantId: string; name: string; isDemo: boolean }>;
  totalDocuments: number;
  documentsByCollection: Record<string, Array<{ id: string; data: Record<string, unknown> }>>;
}

function serializeFirestoreValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (Array.isArray(value)) return value.map(serializeFirestoreValue);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return value;
}

/**
 * Reads ONLY the 3 explicitly approved isDemo:true Firestore demo tenants and their exclusive sub-records
 * to produce a verifiable JSON backup prior to cleanup. Never touches genuine customer hotels.
 */
export async function exportApprovedFirestoreDemoBackup(): Promise<{
  backup: FirestoreDemoBackupSnapshot;
  refsToDelete: DocumentReference[];
}> {
  const verifiedTenantsFound: Array<{ tenantId: string; name: string; isDemo: boolean }> = [];
  const documentsByCollection: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};
  const refsToDelete: DocumentReference[] = [];
  let totalDocuments = 0;

  const pushDoc = (colName: string, id: string, data: Record<string, unknown>, ref: DocumentReference) => {
    if (!documentsByCollection[colName]) documentsByCollection[colName] = [];
    documentsByCollection[colName].push({
      id,
      data: serializeFirestoreValue(data) as Record<string, unknown>,
    });
    refsToDelete.push(ref);
    totalDocuments += 1;
  };

  for (const tenantId of APPROVED_LEGACY_DEMO_TENANT_IDS) {
    const restRef = doc(db, 'restaurants', tenantId);
    const restSnap = await getDoc(restRef);
    if (!restSnap.exists()) continue;
    const restData = restSnap.data() as Record<string, unknown>;

    // Strict safety check: ONLY allow backup/cleanup if explicitly flagged isDemo === true
    if (restData.isDemo !== true) continue;

    verifiedTenantsFound.push({
      tenantId,
      name: String(restData.name || tenantId),
      isDemo: true,
    });

    // Sub-records verified strictly by tenantId == approved demo tenantId
    for (const colName of FIRESTORE_DEMO_SUBCOLLECTIONS) {
      const q = query(collection(db, colName), where('tenantId', '==', tenantId));
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        const subData = d.data() as Record<string, unknown>;
        if (subData.tenantId === tenantId) {
          pushDoc(colName, d.id, subData, d.ref);
        }
      }
    }

    const settingsRef = doc(db, 'restaurantSettings', tenantId);
    const settingsSnap = await getDoc(settingsRef);
    if (settingsSnap.exists() && settingsSnap.data()?.tenantId === tenantId) {
      pushDoc('restaurantSettings', settingsSnap.id, settingsSnap.data() as Record<string, unknown>, settingsRef);
    }

    pushDoc('restaurants', restSnap.id, restData, restRef);
  }

  return {
    backup: {
      generatedAtIso: new Date().toISOString(),
      approvedDemoTenantIds: [...APPROVED_LEGACY_DEMO_TENANT_IDS],
      verifiedTenantsFound,
      totalDocuments,
      documentsByCollection,
    },
    refsToDelete,
  };
}

/**
 * Safely deletes ONLY the 3 explicitly approved isDemo:true Firestore demo tenants and their exclusive sub-records.
 * Preserves all genuine customer hotels, subscriptions, payments, orders, and immutable audit logs.
 */
export async function cleanupApprovedFirestoreDemoHotels(
  actorUid: string,
  actorEmail: string
): Promise<{
  deletedTenants: string[];
  deletedDocumentsCount: number;
  backup: FirestoreDemoBackupSnapshot;
}> {
  try {
    const { backup, refsToDelete } = await exportApprovedFirestoreDemoBackup();
    if (backup.verifiedTenantsFound.length === 0 || refsToDelete.length === 0) {
      return {
        deletedTenants: [],
        deletedDocumentsCount: 0,
        backup,
      };
    }

    // Commit deletions in safe chunks (max 400 ops per Firestore writeBatch)
    const CHUNK_SIZE = 400;
    for (let i = 0; i < refsToDelete.length; i += CHUNK_SIZE) {
      const chunk = refsToDelete.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    const deletedTenants = backup.verifiedTenantsFound.map((t) => t.tenantId);
    await writeAuditLog({
      tenantId: 'platform',
      ownerUid: actorUid,
      memberUids: [actorUid],
      actorUid,
      actorEmail,
      actorRole: 'super_admin',
      action: 'CLEANUP_APPROVED_DEMO_RESTAURANTS',
      targetCollection: 'restaurants',
      targetId: deletedTenants.join(','),
      summary: `Safely removed ${deletedTenants.length} verified isDemo:true demo restaurant(s) (${deletedTenants.join(', ')}) and ${refsToDelete.length} exclusive demo documents after JSON backup.`,
    });

    return {
      deletedTenants,
      deletedDocumentsCount: refsToDelete.length,
      backup,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'cleanupApprovedFirestoreDemoHotels');
  }
}

const FIRESTORE_ALL_HOTEL_BUSINESS_COLLECTIONS = [
  'categories',
  'menuItems',
  'tables',
  'qrTokens',
  'orders',
  'orderItems',
  'waiterCalls',
  'staff',
  'reviews',
  'payments',
  'subscriptions',
  'memberships',
  'supportTickets',
  'hotelLoginDirectory',
  'trialLocks',
  'restaurantSettings',
  'restaurants',
] as const;

export interface FullFirestoreHotelBackupSnapshot {
  generatedAtIso: string;
  scope: 'all_existing_hotel_demo_and_test_data';
  preservedCollections: string[];
  restaurantsFound: Array<{ tenantId: string; name: string; slug?: string; isDemo?: boolean }>;
  totalDocuments: number;
  documentsByCollection: Record<string, Array<{ id: string; data: Record<string, unknown> }>>;
}

/**
 * Exports a complete JSON backup of ALL existing hotel/demo/test business documents in Firestore.
 * NEVER reads or modifies users, admins, plans, platformConfig, or auditLogs.
 */
export async function exportAllExistingFirestoreHotelBackup(): Promise<{
  backup: FullFirestoreHotelBackupSnapshot;
  refsToDelete: DocumentReference[];
}> {
  const restaurantsFound: Array<{ tenantId: string; name: string; slug?: string; isDemo?: boolean }> = [];
  const documentsByCollection: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};
  const refsToDelete: DocumentReference[] = [];
  let totalDocuments = 0;

  for (const colName of FIRESTORE_ALL_HOTEL_BUSINESS_COLLECTIONS) {
    const snap = await getDocs(collection(db, colName));
    if (snap.empty) continue;
    documentsByCollection[colName] = [];
    for (const d of snap.docs) {
      const docData = d.data() as Record<string, unknown>;
      documentsByCollection[colName].push({
        id: d.id,
        data: serializeFirestoreValue(docData) as Record<string, unknown>,
      });
      refsToDelete.push(d.ref);
      totalDocuments += 1;
      if (colName === 'restaurants') {
        restaurantsFound.push({
          tenantId: String(docData.tenantId || d.id),
          name: String(docData.name || d.id),
          slug: typeof docData.slug === 'string' ? docData.slug : undefined,
          isDemo: docData.isDemo === true,
        });
      }
    }
  }

  return {
    backup: {
      generatedAtIso: new Date().toISOString(),
      scope: 'all_existing_hotel_demo_and_test_data',
      preservedCollections: ['users', 'admins', 'plans', 'platformConfig', 'auditLogs'],
      restaurantsFound,
      totalDocuments,
      documentsByCollection,
    },
    refsToDelete,
  };
}

/**
 * Authorized final production cleanup: deletes ALL existing demo/test hotel accounts and associated
 * business sub-records in Firestore while strictly preserving Super Admin accounts (users/admins),
 * subscription plans (plans), platform payment settings (platformConfig), and immutable auditLogs.
 */
export async function cleanupAllExistingFirestoreTestHotels(
  actorUid: string,
  actorEmail: string
): Promise<{
  deletedRestaurants: Array<{ tenantId: string; name: string }>;
  deletedDocumentsCount: number;
  backup: FullFirestoreHotelBackupSnapshot;
}> {
  try {
    const { backup, refsToDelete } = await exportAllExistingFirestoreHotelBackup();
    if (refsToDelete.length === 0) {
      return {
        deletedRestaurants: [],
        deletedDocumentsCount: 0,
        backup,
      };
    }

    const CHUNK_SIZE = 400;
    for (let i = 0; i < refsToDelete.length; i += CHUNK_SIZE) {
      const chunk = refsToDelete.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    const deletedRestaurants = backup.restaurantsFound.map((r) => ({
      tenantId: r.tenantId,
      name: r.name,
    }));

    await writeAuditLog({
      tenantId: 'platform',
      ownerUid: actorUid,
      memberUids: [actorUid],
      actorUid,
      actorEmail,
      actorRole: 'super_admin',
      action: 'FINAL_PRODUCTION_FIRESTORE_CLEANUP',
      targetCollection: 'restaurants',
      targetId: deletedRestaurants.map((r) => r.tenantId).join(',').slice(0, 128) || 'all_test_data',
      summary: `Removed ${deletedRestaurants.length} demo/test hotel(s) and ${refsToDelete.length} associated Firestore documents after JSON backup. Preserved Super Admin, plans, payment config, and auditLogs.`,
    });

    return {
      deletedRestaurants,
      deletedDocumentsCount: refsToDelete.length,
      backup,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'cleanupAllExistingFirestoreTestHotels');
  }
}


