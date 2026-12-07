export type UserRole =
  | 'super_admin'
  | 'hotel_owner'
  | 'owner'
  | 'manager'
  | 'waiter'
  | 'kitchen_staff'
  | 'kitchen'
  | 'customer';
export type TenantRole =
  | 'hotel_owner'
  | 'owner'
  | 'manager'
  | 'waiter'
  | 'kitchen_staff'
  | 'kitchen';
export type CorePlanId = 'free_trial' | 'starter' | 'professional' | 'premium';
export type PlanId = CorePlanId | (string & {});
export type SupportedLocale = 'en' | 'mr' | 'hi';

export type RestaurantStatus =
  | 'active'
  | 'suspended'
  | 'trial'
  | 'pending_approval'
  | 'rejected';
export type BusinessType = 'Restaurant' | 'Cafe' | 'Hotel' | 'Food Outlet' | 'Cloud Kitchen' | 'QSR';
export type RestaurantFoodType = 'pure_veg' | 'non_veg' | 'both';

export type DietaryType = 'veg' | 'non_veg' | 'egg';
export type TableStatus = 'Available' | 'Occupied' | 'Reserved' | 'Bill Requested';

export type OrderSource = 'qr' | 'waiter' | 'owner';
export type OrderStatus =
  | 'Pending'
  | 'Accepted'
  | 'Preparing'
  | 'Ready'
  | 'Served'
  | 'Completed'
  | 'Rejected'
  | 'Cancelled';

export type OrderItemPrepStatus = 'Pending' | 'Preparing' | 'Ready' | 'Served';
export type OrderPaymentStatus = 'Unpaid' | 'Pending' | 'Paid' | 'Refunded';
export type OrderPaymentMethod = 'Unassigned' | 'Cash' | 'UPI' | 'Card' | 'Online';

export type SubscriptionStatus =
  | 'trial'
  | 'active'
  | 'pending_verification'
  | 'past_due'
  | 'expired'
  | 'suspended'
  | 'cancelled';
export type RenewalStatus = 'auto' | 'manual' | 'pending_verification' | 'expired';
export type PaymentRecordStatus =
  | 'Pending'
  | 'pending_verification'
  | 'Verified'
  | 'Approved'
  | 'Paid'
  | 'Failed'
  | 'Rejected'
  | 'Refunded';

export type WaiterCallReason =
  | 'Call Waiter'
  | 'Water Refill'
  | 'Request Bill'
  | 'Cutlery / Napkins'
  | 'Order Help';

export type WaiterCallStatus = 'Open' | 'Acknowledged' | 'Resolved';

export type PlanFeatureKey =
  | 'qr_menu'
  | 'menu_management'
  | 'table_qr'
  | 'basic_dashboard'
  | 'qr_ordering'
  | 'kds'
  | 'waiter_calls'
  | 'table_management'
  | 'reports_csv'
  | 'advanced_staff'
  | 'gst_billing'
  | 'advanced_analytics'
  | 'multi_branch';

export interface PlanDefinition {
  id: PlanId;
  name: string;
  monthlyPriceInr: number;
  durationDays: number;
  isTrial?: boolean;
  tagline: string;
  audience: string;
  maxTables: number;
  maxStaff: number;
  maxBranches: number;
  features: PlanFeatureKey[];
  featureLabels: string[];
  active: boolean;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  loginId?: string;
  hotelName?: string;
  mobileVerified?: boolean;
  trialUsed?: boolean;
  locale: SupportedLocale;
  primaryRole: UserRole;
  defaultTenantId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Restaurant {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  businessType: BusinessType;
  foodType?: RestaurantFoodType;
  logoUrl?: string;
  address: string;
  city: string;
  phone: string;
  email?: string;
  ownerName?: string;
  loginId?: string;
  mobileVerified?: boolean;
  emailVerified?: boolean;
  trialUsed?: boolean;
  approvedAtIso?: string;
  rejectionReason?: string;
  gstin?: string;
  openingHours: string;
  currency: 'INR';
  timezone: 'Asia/Kolkata';
  status: RestaurantStatus;
  planId: PlanId;
  ownerUid: string;
  memberUids: string[];
  cgstPct: number;
  sgstPct: number;
  serviceChargePct: number;
  wifiEnabled: boolean;
  wifiSsid?: string;
  wifiPassword?: string;
  googleMapsUrl?: string;
  googleReviewUrl?: string;
  upiId?: string;
  upiQrImageUrl?: string;
  isDemo?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RestaurantSettings {
  id: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  gstin?: string;
  invoicePrefix: string;
  cgstPct: number;
  sgstPct: number;
  serviceChargePct: number;
  upiId?: string;
  upiQrImageUrl?: string;
  autoAcceptOrders: boolean;
  allowWaiterCalls: boolean;
  wifiEnabled: boolean;
  wifiSsid?: string;
  wifiPassword?: string;
  googleMapsUrl?: string;
  googleReviewUrl?: string;
  updatedAt?: unknown;
}

export interface Membership {
  id: string;
  tenantId: string;
  uid: string;
  ownerUid: string;
  role: TenantRole;
  status: 'active' | 'revoked';
  assignedTableIds?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SubscriptionRecord {
  id: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  planId: PlanId;
  planName?: string;
  monthlyAmountInr: number;
  durationDays?: number;
  isTrial?: boolean;
  status: SubscriptionStatus;
  startDateIso: string;
  expiryDateIso: string;
  renewalStatus: RenewalStatus;
  gatewayProvider: 'manual' | 'cashfree';
  approvedAtIso?: string;
  approvedByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PaymentRecord {
  id: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  paymentType: 'subscription' | 'order';
  referenceId: string;
  planId?: string;
  planName?: string;
  hotelName?: string;
  durationDays?: number;
  amountInr: number;
  method: 'Cash' | 'UPI' | 'Card' | 'Online' | 'BankTransfer';
  gatewayProvider: 'manual' | 'cashfree';
  gatewayReference?: string;
  screenshotUrl?: string;
  screenshotPath?: string;
  status: PaymentRecordStatus;
  verifiedByUid?: string;
  approvedAtIso?: string;
  rejectionReason?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OwnerLoginRecord {
  loginId: string;
  email: string;
  phone: string;
  tenantId: string;
  ownerUid: string;
  hotelName: string;
  status: RestaurantStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RegistrationLockRecord {
  lockKey: string;
  lockType: 'phone' | 'email';
  ownerUid: string;
  tenantId: string;
  trialUsed: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformBillingConfig {
  id: 'billing';
  upiId: string;
  payeeName: string;
  qrImageUrl?: string;
  paymentInstructions: string;
  freeTrialDays: number;
  updatedAt?: unknown;
}

export interface MenuCategory {
  id: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  name: string;
  description?: string;
  sortOrder: number;
  isActive: boolean;
  isPublic: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MenuVariant {
  name: string;
  priceDeltaInr: number;
}

export interface MenuAddon {
  name: string;
  priceInr: number;
}

export interface MenuItem {
  id: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  categoryId: string;
  name: string;
  description: string;
  priceInr: number;
  dietaryType: DietaryType;
  imageUrl?: string;
  isAvailable: boolean;
  isActive?: boolean;
  isDraft?: boolean;
  isPopular?: boolean;
  isTodaysSpecial?: boolean;
  libraryDishId?: string;
  isPublic: boolean;
  prepTimeMinutes: number;
  variants: MenuVariant[];
  addons: MenuAddon[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DiningTable {
  id: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  tableNumber: string;
  section?: string;
  capacity: number;
  status: TableStatus;
  activeOrderId?: string;
  assignedWaiterUid?: string;
  assignedWaiterName?: string;
  qrTokenId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QrToken {
  id: string;
  tokenId: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  restaurantSlug: string;
  tableId: string;
  tableNumber: string;
  signature?: string;
  active: boolean;
  createdAt?: unknown;
}

export interface OrderSummaryLine {
  menuItemId: string;
  name: string;
  dietaryType: DietaryType;
  variantName?: string;
  addonNames: string[];
  quantity: number;
  unitPriceInr: number;
  lineTotalInr: number;
  prepStatus: OrderItemPrepStatus;
  instructions?: string;
}

export type BillPaymentStatus = 'Unpaid' | 'Pending Verification' | 'Paid' | 'Refunded';

export interface BillRecord {
  id: string;
  billNumber: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  orderId: string;
  orderNumber: string;
  tableId: string;
  tableNumber: string;
  restaurantName: string;
  restaurantAddress: string;
  restaurantCity: string;
  restaurantPhone: string;
  restaurantGstin?: string;
  customerName: string;
  items: OrderSummaryLine[];
  subtotalInr: number;
  discountInr: number;
  cgstPct: number;
  sgstPct: number;
  serviceChargePct: number;
  cgstInr: number;
  sgstInr: number;
  serviceChargeInr: number;
  grandTotalInr: number;
  paymentStatus: BillPaymentStatus;
  paymentMethod?: OrderPaymentMethod;
  upiIdSnapshot?: string;
  upiQrImageUrlSnapshot?: string;
  customerSubmittedUtr?: string;
  customerSubmittedNote?: string;
  customerSubmittedAtIso?: string;
  paymentReference?: string;
  paidAtIso?: string;
  verifiedBy?: string;
  generatedAtIso: string;
  updatedAtIso: string;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  tableId: string;
  tableNumber: string;
  qrTokenId?: string;
  customerOrderRef?: string;
  customerSessionId?: string;
  idempotencyKey: string;
  orderSource: OrderSource;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  paymentMethod?: OrderPaymentMethod;
  paymentReference?: string;
  billId?: string;
  billNumber?: string;
  billGeneratedAtIso?: string;
  customerPaymentUtr?: string;
  customerPaymentSubmittedAtIso?: string;
  customerName: string;
  notes?: string;
  itemsSummary: OrderSummaryLine[];
  subtotalInr: number;
  discountInr: number;
  cgstInr: number;
  sgstInr: number;
  serviceChargeInr: number;
  totalInr: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WaiterCall {
  id: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  tableId: string;
  tableNumber: string;
  qrTokenId: string;
  reason: WaiterCallReason;
  notes?: string;
  status: WaiterCallStatus;
  handledByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StaffMember {
  id: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  uid?: string;
  name: string;
  email: string;
  phone?: string;
  role: TenantRole;
  status: 'active' | 'inactive';
  assignedTableNumbers: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReviewRecord {
  id: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  orderId?: string;
  tableNumber?: string;
  customerName: string;
  rating: number;
  comment: string;
  isPublic: boolean;
  createdAt?: unknown;
}

export interface AuditLogRecord {
  id: string;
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
  createdAt?: unknown;
}

export interface SupportTicket {
  id: string;
  tenantId: string;
  ownerUid: string;
  memberUids: string[];
  restaurantName: string;
  subject: string;
  message: string;
  priority: 'Low' | 'Medium' | 'High';
  status: 'Open' | 'In Progress' | 'Resolved' | 'Closed';
  adminResponse?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}
