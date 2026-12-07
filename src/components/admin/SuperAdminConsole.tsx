import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bell,
  CalendarPlus,
  CheckCircle2,
  Database,
  ExternalLink,
  Eye,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Upload,
  UtensilsCrossed,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  calculateActiveMrr,
  calculateExpiryIso,
  calculateRemainingDays,
  calculateVerifiedRevenue,
  DEFAULT_FREE_TRIAL_DAYS,
  formatInr,
  formatIstDate,
  formatIstDateTime,
  getPlanDefinition,
  PLAN_DEFINITIONS,
} from '../../lib/domainLogic';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  buildUpiPaymentQrDataUrl,
  uploadPlatformQrImage,
  validateScreenshotFile,
} from '../../lib/paymentQrStorage';
import {
  cleanupAllExistingFirestoreTestHotels,
  exportAllExistingFirestoreHotelBackup,
  isDemoSeedingAllowedClient,
  writeAuditLog,
} from '../../lib/seedData';
import type {
  AuditLogRecord,
  BusinessType,
  MenuCategory,
  MenuItem,
  PaymentRecord,
  PlanId,
  PlatformBillingConfig,
  Restaurant,
  RestaurantStatus,
  SubscriptionRecord,
  SupportTicket,
} from '../../types/domain';
import { StatusText } from '../common/UiPrimitives';
import { MenuManagement } from '../owner/MenuManagement';
import { HotelManagementPanel } from './HotelManagementPanel';
import { RegistrationRequestsPanel } from './RegistrationRequestsPanel';

interface SuperAdminConsoleProps {
  onOpenOnboarding: () => void;
  onInspectTenant: (tenantId: string) => void;
  onOpenDemoMenu: (slug: string, tokenId: string) => void;
}

type AdminTab =
  | 'hotel_management'
  | 'registrations'
  | 'payment_settings'
  | 'restaurants'
  | 'payments'
  | 'subscriptions'
  | 'plans'
  | 'menus'
  | 'tickets'
  | 'audit';

type SubscriptionFilter =
  | 'all'
  | 'active'
  | 'trial'
  | 'pending_verification'
  | 'expired'
  | 'suspended';

const BUSINESS_TYPES: BusinessType[] = [
  'Hotel',
  'Restaurant',
  'Cafe',
  'Food Outlet',
  'Cloud Kitchen',
  'QSR',
];

interface FirestorePlanDoc {
  id: PlanId;
  name: string;
  monthlyPriceInr: number;
  durationDays?: number;
  isTrial?: boolean;
  tagline: string;
  maxTables: number;
  maxStaff: number;
  maxBranches: number;
  features: string[];
  active: boolean;
}

export function SuperAdminConsole({
  onOpenOnboarding,
  onInspectTenant,
  onOpenDemoMenu,
}: SuperAdminConsoleProps) {
  const { firebaseUser, isSuperAdmin, restaurants, triggerDemoSeed, getSuperAdminAuthToken } =
    useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>('hotel_management');
  const [registrationBadge, setRegistrationBadge] = useState({
    unreadCount: 0,
    pendingActionCount: 0,
  });
  const [hotelRefreshKey, setHotelRefreshKey] = useState(0);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [apiSubPayments, setApiSubPayments] = useState<PaymentRecord[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [plans, setPlans] = useState<FirestorePlanDoc[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [cleaningDemos, setCleaningDemos] = useState(false);
  const [confirmFirestorePurge, setConfirmFirestorePurge] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const demoSeedingEnabled = isDemoSeedingAllowedClient();
  const hasRemainingFirestoreTestData =
    restaurants.length > 0 ||
    subscriptions.length > 0 ||
    payments.length > 0 ||
    tickets.length > 0;
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});

  // Subscription filter
  const [subFilter, setSubFilter] = useState<SubscriptionFilter>('all');

  // Platform Payment QR & Free Trial Settings
  const [billingDraft, setBillingDraft] = useState({
    payeeName: 'DineOS Platform',
    upiId: '',
    qrImageUrl: '',
    paymentInstructions:
      'Scan this official DineOS Payment QR using any UPI app (PhonePe, Google Pay, Paytm, BHIM), pay the exact plan amount, and upload your payment screenshot along with the Transaction ID / UTR.',
    freeTrialDays: DEFAULT_FREE_TRIAL_DAYS,
  });
  const [qrPreviewDataUrl, setQrPreviewDataUrl] = useState('');
  const [savingBilling, setSavingBilling] = useState(false);
  const [uploadingPlatformQr, setUploadingPlatformQr] = useState(false);

  // Payment Screenshot Viewer & Reject Modal
  const [viewingPayment, setViewingPayment] = useState<PaymentRecord | null>(null);
  const [rejectingPayment, setRejectingPayment] = useState<PaymentRecord | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  // Edit Plan & Create Plan state
  const [editingPlanId, setEditingPlanId] = useState<PlanId | null>(null);
  const [planDraft, setPlanDraft] = useState({
    name: '',
    monthlyPriceInr: 499,
    durationDays: 30,
    isTrial: false,
    tagline: '',
    maxTables: 15,
    maxStaff: 5,
    maxBranches: 1,
    featuresText: '',
    active: true,
  });
  const [showCreatePlan, setShowCreatePlan] = useState(false);
  const [newPlanDraft, setNewPlanDraft] = useState({
    id: '',
    name: '',
    monthlyPriceInr: 1499,
    durationDays: 30,
    isTrial: false,
    tagline: 'Custom subscription tier',
    maxTables: 60,
    maxStaff: 25,
    maxBranches: 2,
    featuresText: 'Digital QR Menu\nLive Kitchen Display (KDS)\nGST Billing & Reports',
    active: true,
  });

  // Edit Hotel modal state
  const [editingHotel, setEditingHotel] = useState<Restaurant | null>(null);
  const [hotelDraft, setHotelDraft] = useState({
    name: '',
    businessType: 'Hotel' as BusinessType,
    address: '',
    city: '',
    phone: '',
    email: '',
    gstin: '',
    openingHours: '',
    planId: 'starter' as PlanId,
    status: 'active' as RestaurantStatus,
  });

  // Super Admin Cross-Hotel Menu Manager state
  const [menuTenantId, setMenuTenantId] = useState<string>('');
  const [selectedHotelCategories, setSelectedHotelCategories] = useState<MenuCategory[]>([]);
  const [selectedHotelItems, setSelectedHotelItems] = useState<MenuItem[]>([]);
  const [loadingHotelMenu, setLoadingHotelMenu] = useState(false);

  // Poll server registration requests & unread notifications for live Super Admin alert badge
  useEffect(() => {
    if (!isSuperAdmin) return;
    let cancelled = false;
    const pollRegistrations = async () => {
      try {
        const token = await getSuperAdminAuthToken();
        if (!token || cancelled) return;
        const res = await fetch('/api/admin/registrations', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          unreadNotificationsCount?: number;
          requests?: Array<{ approvalStatus?: string }>;
        };
        const pendingActionCount = (data.requests || []).filter(
          (r) =>
            r.approvalStatus === 'Pending Approval' ||
            r.approvalStatus === 'Payment Verification Pending' ||
            r.approvalStatus === 'Payment Submitted'
        ).length;
        if (!cancelled) {
          setRegistrationBadge({
            unreadCount: data.unreadNotificationsCount || 0,
            pendingActionCount,
          });
        }
        const payRes = await fetch('/api/admin/subscription-payments', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (payRes.ok && !cancelled) {
          const payData = (await payRes.json()) as { payments?: PaymentRecord[] };
          setApiSubPayments(payData.payments || []);
        }
      } catch {
        // Ignore transient network poll error
      }
    };
    void pollRegistrations();
    const timer = window.setInterval(() => {
      void pollRegistrations();
    }, 25000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isSuperAdmin, getSuperAdminAuthToken, hotelRefreshKey]);

  useEffect(() => {
    if (!isSuperAdmin || !firebaseUser) return;

    const unsubSubs = onSnapshot(
      collection(db, 'subscriptions'),
      (snap) => {
        setSubscriptions(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionRecord, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'subscriptions')
    );

    const unsubPay = onSnapshot(
      collection(db, 'payments'),
      (snap) => {
        setPayments(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRecord, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'payments')
    );

    const unsubTickets = onSnapshot(
      collection(db, 'supportTickets'),
      (snap) => {
        setTickets(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicket, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'supportTickets')
    );

    const unsubAudit = onSnapshot(
      collection(db, 'auditLogs'),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AuditLogRecord, 'id'>),
        }));
        setAuditLogs(list.slice(0, 80));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'auditLogs')
    );

    const unsubPlans = onSnapshot(
      collection(db, 'plans'),
      (snap) => {
        setPlans(snap.docs.map((d) => d.data() as FirestorePlanDoc));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'plans')
    );

    const unsubBilling = onSnapshot(
      doc(db, 'platformConfig', 'billing'),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as PlatformBillingConfig;
        setBillingDraft({
          payeeName: data.payeeName || 'DineOS Platform',
          upiId: data.upiId || '',
          qrImageUrl: data.qrImageUrl || '',
          paymentInstructions:
            data.paymentInstructions ||
            'Scan this official DineOS Payment QR using any UPI app, pay the exact plan amount, and upload your screenshot & Transaction ID.',
          freeTrialDays: data.freeTrialDays || DEFAULT_FREE_TRIAL_DAYS,
        });
      },
      () => {
        // Ignore if doc doesn't exist yet
      }
    );

    return () => {
      unsubSubs();
      unsubPay();
      unsubTickets();
      unsubAudit();
      unsubPlans();
      unsubBilling();
    };
  }, [isSuperAdmin, firebaseUser]);

  // Live QR preview for Platform Payment QR settings
  useEffect(() => {
    if (billingDraft.qrImageUrl.trim().startsWith('https://')) {
      setQrPreviewDataUrl('');
      return;
    }
    if (!billingDraft.upiId.trim()) {
      setQrPreviewDataUrl('');
      return;
    }
    let active = true;
    void buildUpiPaymentQrDataUrl({
      upiId: billingDraft.upiId.trim(),
      payeeName: billingDraft.payeeName.trim() || 'DineOS Platform',
      amountInr: 499,
      transactionNote: 'DineOS Subscription Preview',
    }).then((url) => {
      if (active) setQrPreviewDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [billingDraft.upiId, billingDraft.payeeName, billingDraft.qrImageUrl]);

  // Keep selected hotel for Menu Manager initialized
  useEffect(() => {
    if (restaurants.length > 0 && (!menuTenantId || !restaurants.some((r) => r.tenantId === menuTenantId))) {
      setMenuTenantId(restaurants[0].tenantId);
    }
  }, [restaurants, menuTenantId]);

  // Live Firestore listeners for selected hotel's menu when Super Admin uses "Hotel Menus" tab
  useEffect(() => {
    if (!isSuperAdmin || !firebaseUser || activeTab !== 'menus' || !menuTenantId) return;
    setLoadingHotelMenu(true);

    const catQ = query(collection(db, 'categories'), where('tenantId', '==', menuTenantId));
    const itemQ = query(collection(db, 'menuItems'), where('tenantId', '==', menuTenantId));

    const unsubCats = onSnapshot(
      catQ,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MenuCategory, 'id'>) }))
          .sort((a, b) => a.sortOrder - b.sortOrder);
        setSelectedHotelCategories(list);
        setLoadingHotelMenu(false);
      },
      (err) => {
        setLoadingHotelMenu(false);
        handleFirestoreError(err, OperationType.LIST, 'categories');
      }
    );

    const unsubItems = onSnapshot(
      itemQ,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MenuItem, 'id'>),
        }));
        setSelectedHotelItems(list);
        setLoadingHotelMenu(false);
      },
      (err) => {
        setLoadingHotelMenu(false);
        handleFirestoreError(err, OperationType.LIST, 'menuItems');
      }
    );

    return () => {
      unsubCats();
      unsubItems();
    };
  }, [isSuperAdmin, firebaseUser, activeTab, menuTenantId]);

  const effectivePlans: FirestorePlanDoc[] = useMemo(() => {
    const defaults: FirestorePlanDoc[] = Object.values(PLAN_DEFINITIONS).map((p) => ({
      id: p.id,
      name: p.name,
      monthlyPriceInr: p.monthlyPriceInr,
      durationDays: p.durationDays,
      isTrial: Boolean(p.isTrial),
      tagline: p.tagline,
      maxTables: p.maxTables,
      maxStaff: p.maxStaff,
      maxBranches: p.maxBranches,
      features: p.featureLabels,
      active: p.active,
    }));
    if (plans.length === 0) return defaults;
    const byId = new Map<string, FirestorePlanDoc>();
    for (const d of defaults) byId.set(d.id, d);
    for (const p of plans) byId.set(p.id, p);
    return Array.from(byId.values()).sort((a, b) => a.monthlyPriceInr - b.monthlyPriceInr);
  }, [plans]);

  const subscriptionByTenant = useMemo(() => {
    const map = new Map<string, SubscriptionRecord>();
    for (const sub of subscriptions) {
      map.set(sub.tenantId, sub);
    }
    return map;
  }, [subscriptions]);

  const selectedMenuHotel = useMemo(
    () => restaurants.find((r) => r.tenantId === menuTenantId) ?? null,
    [restaurants, menuTenantId]
  );

  const subscriptionPayments = useMemo(
    () => payments.filter((p) => p.paymentType === 'subscription'),
    [payments]
  );

  const pendingVerificationPayments = useMemo(
    () =>
      subscriptionPayments.filter(
        (p) => p.status === 'pending_verification' || p.status === 'Pending'
      ),
    [subscriptionPayments]
  );

  const pendingApiSubPayments = useMemo(
    () =>
      apiSubPayments.filter(
        (p) => p.status === 'pending_verification' || p.status === 'Pending'
      ),
    [apiSubPayments]
  );

  const totalPendingPaymentApprovals =
    pendingVerificationPayments.length + pendingApiSubPayments.length;

  const filteredSubscriptions = useMemo(() => {
    const now = Date.now();
    return subscriptions.filter((sub) => {
      if (subFilter === 'all') return true;
      const isExpiredDate = Date.parse(sub.expiryDateIso) <= now;
      if (subFilter === 'expired') {
        return sub.status === 'expired' || sub.status === 'past_due' || isExpiredDate;
      }
      if (subFilter === 'active') return sub.status === 'active' && !isExpiredDate;
      if (subFilter === 'trial') return sub.status === 'trial' && !isExpiredDate;
      if (subFilter === 'pending_verification') return sub.status === 'pending_verification';
      if (subFilter === 'suspended') return sub.status === 'suspended';
      return true;
    });
  }, [subscriptions, subFilter]);

  const metrics = useMemo(() => {
    const now = Date.now();
    const activeHotels = restaurants.filter((r) => r.status === 'active').length;
    const trialHotels = restaurants.filter((r) => r.status === 'trial').length;
    const pendingApprovalHotels = restaurants.filter((r) => r.status === 'pending_approval').length;
    const suspendedHotels = restaurants.filter((r) => r.status === 'suspended').length;
    const activeSubs = subscriptions.filter(
      (s) => s.status === 'active' && Date.parse(s.expiryDateIso) > now
    );
    const expiredSubs = subscriptions.filter(
      (s) => s.status === 'expired' || s.status === 'past_due' || Date.parse(s.expiryDateIso) <= now
    );
    const mrr = calculateActiveMrr(subscriptions);
    const verifiedSubRevenue = calculateVerifiedRevenue(subscriptionPayments);
    return {
      totalRestaurants: restaurants.length,
      activeHotels,
      trialHotels,
      pendingApprovalHotels,
      suspendedHotels,
      activeSubscriptions: activeSubs.length,
      expiredSubscriptions: expiredSubs.length,
      mrr,
      verifiedSubRevenue,
      pendingCount: totalPendingPaymentApprovals,
    };
  }, [restaurants, subscriptions, subscriptionPayments, totalPendingPaymentApprovals]);

  if (!isSuperAdmin) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-8 max-w-xl">
        <div className="flex items-center gap-2 text-red-700 font-semibold mb-2">
          <ShieldAlert className="w-5 h-5" />
          Super Admin Authorization Required
        </div>
        <p className="text-sm text-slate-600">
          Only verified platform Super Admin accounts can view multi-tenant platform billing, payment QR approvals, hotel suspension controls, and platform audit logs.
        </p>
      </div>
    );
  }

  const syncOwnerLoginStatus = async (loginId: string | undefined, status: RestaurantStatus) => {
    if (!loginId) return;
    try {
      await updateDoc(doc(db, 'ownerLogins', loginId), {
        status,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Legacy hotel without ownerLogins record — skip safely
    }
  };

  const handleUpdateRestaurantStatus = async (
    rest: Restaurant,
    nextStatus: RestaurantStatus,
    actionLabel: string
  ) => {
    if (!firebaseUser) return;
    setBusyId(rest.id);
    setBanner(null);
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const sub = subscriptionByTenant.get(rest.tenantId);
      const isFreeTrialApproval =
        actionLabel === 'APPROVE_HOTEL_REGISTRATION' &&
        (rest.planId === 'free_trial' || sub?.isTrial);

      const resolvedStatus: RestaurantStatus = isFreeTrialApproval ? 'trial' : nextStatus;

      await updateDoc(doc(db, 'restaurants', rest.tenantId), {
        status: resolvedStatus,
        ...(actionLabel === 'APPROVE_HOTEL_REGISTRATION' ? { approvedAtIso: nowIso } : {}),
        updatedAt: serverTimestamp(),
      });

      await syncOwnerLoginStatus(rest.loginId, resolvedStatus);

      if (isFreeTrialApproval && sub) {
        const trialDays = sub.durationDays || billingDraft.freeTrialDays || DEFAULT_FREE_TRIAL_DAYS;
        const trialExpiry = calculateExpiryIso(trialDays, now);
        await updateDoc(doc(db, 'subscriptions', sub.id), {
          status: 'trial',
          isTrial: true,
          durationDays: trialDays,
          startDateIso: nowIso,
          expiryDateIso: trialExpiry,
          renewalStatus: 'manual',
          approvedAtIso: nowIso,
          approvedByUid: firebaseUser.uid,
          updatedAt: serverTimestamp(),
        });
      }

      await writeAuditLog({
        tenantId: rest.tenantId,
        ownerUid: rest.ownerUid,
        memberUids: rest.memberUids,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        actorRole: 'super_admin',
        action: actionLabel,
        targetCollection: 'restaurants',
        targetId: rest.tenantId,
        summary: isFreeTrialApproval
          ? `Approved ${rest.name} and started ${billingDraft.freeTrialDays}-day Free Trial.`
          : `Changed ${rest.name} status from ${rest.status} to ${resolvedStatus}.`,
      });
      setBanner({
        type: 'success',
        text: isFreeTrialApproval
          ? `${rest.name} approved — Free Trial started (${billingDraft.freeTrialDays} days).`
          : `${rest.name} is now ${resolvedStatus.replace(/_/g, ' ')}.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `restaurants/${rest.tenantId}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleRestaurantStatus = async (rest: Restaurant) => {
    const nextStatus: RestaurantStatus =
      rest.status === 'suspended' || rest.status === 'rejected' ? 'active' : 'suspended';
    await handleUpdateRestaurantStatus(
      rest,
      nextStatus,
      nextStatus === 'suspended' ? 'SUSPEND_RESTAURANT' : 'ACTIVATE_RESTAURANT'
    );
  };

  const openEditHotelModal = (rest: Restaurant) => {
    setEditingHotel(rest);
    setHotelDraft({
      name: rest.name,
      businessType: rest.businessType,
      address: rest.address,
      city: rest.city,
      phone: rest.phone,
      email: rest.email || '',
      gstin: rest.gstin || '',
      openingHours: rest.openingHours,
      planId: rest.planId,
      status: rest.status,
    });
  };

  const handleSaveHotelDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !editingHotel) return;
    const cleanName = hotelDraft.name.trim();
    const cleanAddress = hotelDraft.address.trim();
    const cleanCity = hotelDraft.city.trim();
    const cleanPhone = hotelDraft.phone.trim();
    const cleanHours = hotelDraft.openingHours.trim();

    if (cleanName.length < 2 || cleanAddress.length < 3 || cleanCity.length < 2 || cleanPhone.length < 7) {
      setBanner({
        type: 'error',
        text: 'Please provide a valid hotel name, address, city, and phone number.',
      });
      return;
    }

    setBusyId(editingHotel.id);
    setBanner(null);
    try {
      const updatePayload: Record<string, unknown> = {
        name: cleanName.slice(0, 120),
        businessType: hotelDraft.businessType,
        address: cleanAddress.slice(0, 240),
        city: cleanCity.slice(0, 80),
        phone: cleanPhone.slice(0, 24),
        openingHours: (cleanHours || '08:00 AM - 11:00 PM').slice(0, 120),
        planId: hotelDraft.planId,
        status: hotelDraft.status,
        updatedAt: serverTimestamp(),
      };
      if (hotelDraft.email.trim()) {
        updatePayload.email = hotelDraft.email.trim().slice(0, 160);
      }
      if (hotelDraft.gstin.trim()) {
        updatePayload.gstin = hotelDraft.gstin.trim().toUpperCase().slice(0, 20);
      }

      await updateDoc(doc(db, 'restaurants', editingHotel.tenantId), updatePayload);
      await syncOwnerLoginStatus(editingHotel.loginId, hotelDraft.status);

      const matchingSub = subscriptionByTenant.get(editingHotel.tenantId);
      if (matchingSub && hotelDraft.planId !== editingHotel.planId) {
        const plan =
          effectivePlans.find((p) => p.id === hotelDraft.planId) ||
          getPlanDefinition(hotelDraft.planId);
        await updateDoc(doc(db, 'subscriptions', matchingSub.id), {
          planId: hotelDraft.planId,
          planName: plan.name,
          monthlyAmountInr: plan.monthlyPriceInr,
          durationDays: plan.durationDays || 30,
          updatedAt: serverTimestamp(),
        });
      }

      await writeAuditLog({
        tenantId: editingHotel.tenantId,
        ownerUid: editingHotel.ownerUid,
        memberUids: editingHotel.memberUids,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        actorRole: 'super_admin',
        action: 'EDIT_HOTEL_DETAILS',
        targetCollection: 'restaurants',
        targetId: editingHotel.tenantId,
        summary: `Updated hotel details for ${cleanName} (${cleanCity}, status: ${hotelDraft.status}, plan: ${hotelDraft.planId}).`,
      });

      setEditingHotel(null);
      setBanner({ type: 'success', text: `Saved updated details for ${cleanName}.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `restaurants/${editingHotel.tenantId}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleChangeRestaurantPlan = async (rest: Restaurant, newPlanId: PlanId) => {
    if (!firebaseUser) return;
    setBusyId(rest.id);
    setBanner(null);
    const plan =
      effectivePlans.find((p) => p.id === newPlanId) || getPlanDefinition(newPlanId);
    try {
      await updateDoc(doc(db, 'restaurants', rest.tenantId), {
        planId: newPlanId,
        updatedAt: serverTimestamp(),
      });
      const matchingSub = subscriptions.find((s) => s.tenantId === rest.tenantId);
      if (matchingSub) {
        await updateDoc(doc(db, 'subscriptions', matchingSub.id), {
          planId: newPlanId,
          planName: plan.name,
          monthlyAmountInr: plan.monthlyPriceInr,
          durationDays: plan.durationDays || 30,
          updatedAt: serverTimestamp(),
        });
      }
      await writeAuditLog({
        tenantId: rest.tenantId,
        ownerUid: rest.ownerUid,
        memberUids: rest.memberUids,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        actorRole: 'super_admin',
        action: 'UPDATE_TENANT_PLAN',
        targetCollection: 'restaurants',
        targetId: rest.tenantId,
        summary: `Updated ${rest.name} to ${plan.name} (${formatInr(plan.monthlyPriceInr)}).`,
      });
      setBanner({ type: 'success', text: `Updated ${rest.name} to ${plan.name} plan.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `restaurants/${rest.tenantId}`);
    } finally {
      setBusyId(null);
    }
  };

  // APPROVE PAYMENT (manual QR verification)
  const handleApprovePayment = async (payment: PaymentRecord) => {
    if (!firebaseUser) return;
    setBusyId(payment.id);
    setBanner(null);
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const targetPlan =
        effectivePlans.find((p) => p.id === payment.planId) ||
        (payment.planId ? getPlanDefinition(payment.planId) : undefined);
      const durationDays = payment.durationDays || targetPlan?.durationDays || 30;
      const nextExpiry = calculateExpiryIso(durationDays, now);

      await updateDoc(doc(db, 'payments', payment.id), {
        status: 'Approved',
        verifiedByUid: firebaseUser.uid,
        approvedAtIso: nowIso,
        notes: `Approved by Super Admin (${durationDays} days active)`,
        updatedAt: serverTimestamp(),
      });

      const rest = restaurants.find((r) => r.tenantId === payment.tenantId);
      const sub = subscriptions.find(
        (s) => s.id === payment.referenceId || s.tenantId === payment.tenantId
      );

      if (sub) {
        await updateDoc(doc(db, 'subscriptions', sub.id), {
          status: 'active',
          isTrial: false,
          durationDays,
          startDateIso: nowIso,
          expiryDateIso: nextExpiry,
          renewalStatus: 'manual',
          approvedAtIso: nowIso,
          approvedByUid: firebaseUser.uid,
          ...(payment.planId
            ? {
                planId: payment.planId,
                planName: payment.planName || targetPlan?.name || payment.planId,
                monthlyAmountInr: targetPlan?.monthlyPriceInr ?? payment.amountInr,
              }
            : {}),
          updatedAt: serverTimestamp(),
        });
      }

      if (rest) {
        await updateDoc(doc(db, 'restaurants', payment.tenantId), {
          status: 'active',
          approvedAtIso: nowIso,
          ...(payment.planId ? { planId: payment.planId } : {}),
          updatedAt: serverTimestamp(),
        });
        await syncOwnerLoginStatus(rest.loginId, 'active');
      }

      await writeAuditLog({
        tenantId: payment.tenantId,
        ownerUid: payment.ownerUid,
        memberUids: payment.memberUids,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        actorRole: 'super_admin',
        action: 'APPROVE_SUBSCRIPTION_PAYMENT',
        targetCollection: 'payments',
        targetId: payment.id,
        summary: `Approved ${formatInr(payment.amountInr)} payment (UTR: ${payment.gatewayReference || 'N/A'}) and activated ${durationDays}-day subscription for ${payment.hotelName || rest?.name || payment.tenantId}.`,
      });

      setViewingPayment(null);
      setBanner({
        type: 'success',
        text: `Approved ${formatInr(payment.amountInr)} payment and activated subscription for ${durationDays} days (expires ${formatIstDate(nextExpiry)}).`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `payments/${payment.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const isApiBackedSubPayment = (payment: PaymentRecord) =>
    payment.id.startsWith('subpay_') || apiSubPayments.some((p) => p.id === payment.id);

  // REJECT PAYMENT with mandatory reason
  const handleConfirmRejectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingPayment) return;
    const reason = rejectionReason.trim();
    if (reason.length < 3) {
      setBanner({ type: 'error', text: 'Enter a clear rejection reason for the hotel owner.' });
      return;
    }

    if (isApiBackedSubPayment(rejectingPayment)) {
      await handleRejectApiSubPayment(rejectingPayment, reason);
      setRejectingPayment(null);
      setRejectionReason('');
      return;
    }

    if (!firebaseUser) return;
    setBusyId(rejectingPayment.id);
    setBanner(null);
    try {
      await updateDoc(doc(db, 'payments', rejectingPayment.id), {
        status: 'Rejected',
        verifiedByUid: firebaseUser.uid,
        rejectionReason: reason.slice(0, 300),
        notes: reason.slice(0, 300),
        updatedAt: serverTimestamp(),
      });

      await writeAuditLog({
        tenantId: rejectingPayment.tenantId,
        ownerUid: rejectingPayment.ownerUid,
        memberUids: rejectingPayment.memberUids,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        actorRole: 'super_admin',
        action: 'REJECT_SUBSCRIPTION_PAYMENT',
        targetCollection: 'payments',
        targetId: rejectingPayment.id,
        summary: `Rejected ${formatInr(rejectingPayment.amountInr)} payment (${rejectingPayment.id}): ${reason}`,
      });

      setRejectingPayment(null);
      setRejectionReason('');
      setBanner({
        type: 'success',
        text: 'Payment rejected with reason (excluded from verified revenue; subscription remains inactive).',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `payments/${rejectingPayment.id}`);
    } finally {
      setBusyId(null);
    }
  };

  // APPROVE / REJECT API-BACKED HOTEL SUBSCRIPTION RENEWAL PAYMENT
  const handleApproveApiSubPayment = async (payment: PaymentRecord) => {
    setBusyId(payment.id);
    setBanner(null);
    try {
      const token = await getSuperAdminAuthToken();
      const res = await fetch(
        `/api/admin/subscription-payments/${encodeURIComponent(payment.id)}/approve`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        subscription?: SubscriptionRecord;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Unable to approve subscription renewal.');
      setViewingPayment((prev) => (prev?.id === payment.id ? null : prev));
      setHotelRefreshKey((k) => k + 1);
      setBanner({
        type: 'success',
        text: `Approved ${formatInr(payment.amountInr)} renewal for ${payment.hotelName || payment.tenantId}. Subscription activated until ${
          data.subscription ? formatIstDate(data.subscription.expiryDateIso) : 'next billing cycle'
        }.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to approve renewal payment.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectApiSubPayment = async (payment: PaymentRecord, customReason?: string) => {
    setBusyId(payment.id);
    setBanner(null);
    try {
      const token = await getSuperAdminAuthToken();
      const finalReason =
        (customReason || '').trim() ||
        'Payment proof could not be verified in bank/UPI statement.';
      const res = await fetch(
        `/api/admin/subscription-payments/${encodeURIComponent(payment.id)}/reject`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            reason: finalReason,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Unable to reject payment.');
      setViewingPayment((prev) => (prev?.id === payment.id ? null : prev));
      setHotelRefreshKey((k) => k + 1);
      setBanner({
        type: 'success',
        text: `Rejected renewal payment for ${payment.hotelName || payment.tenantId}. Subscription was NOT activated.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to reject renewal payment.',
      });
    } finally {
      setBusyId(null);
    }
  };

  // EXTEND SUBSCRIPTION (+days)
  const handleExtendSubscription = async (sub: SubscriptionRecord, addDays: number) => {
    if (!firebaseUser) return;
    setBusyId(sub.id);
    setBanner(null);
    try {
      const baseMs = Math.max(Date.now(), Date.parse(sub.expiryDateIso) || Date.now());
      const nextExpiry = calculateExpiryIso(addDays, new Date(baseMs));
      const nextStatus = sub.isTrial ? 'trial' : 'active';

      await updateDoc(doc(db, 'subscriptions', sub.id), {
        status: nextStatus,
        expiryDateIso: nextExpiry,
        renewalStatus: 'manual',
        updatedAt: serverTimestamp(),
      });

      const rest = restaurants.find((r) => r.tenantId === sub.tenantId);
      if (rest) {
        await updateDoc(doc(db, 'restaurants', rest.tenantId), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
        await syncOwnerLoginStatus(rest.loginId, nextStatus);
      }

      await writeAuditLog({
        tenantId: sub.tenantId,
        ownerUid: sub.ownerUid,
        memberUids: sub.memberUids,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        actorRole: 'super_admin',
        action: 'EXTEND_SUBSCRIPTION',
        targetCollection: 'subscriptions',
        targetId: sub.id,
        summary: `Extended subscription by +${addDays} days (new expiry: ${formatIstDate(nextExpiry)}).`,
      });

      setBanner({
        type: 'success',
        text: `Extended ${rest?.name || sub.tenantId} by +${addDays} days (expires ${formatIstDate(nextExpiry)}).`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `subscriptions/${sub.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleSubscriptionSuspend = async (sub: SubscriptionRecord) => {
    if (!firebaseUser) return;
    setBusyId(sub.id);
    setBanner(null);
    const nextSubStatus = sub.status === 'suspended' ? 'active' : 'suspended';
    try {
      await updateDoc(doc(db, 'subscriptions', sub.id), {
        status: nextSubStatus,
        updatedAt: serverTimestamp(),
      });
      const rest = restaurants.find((r) => r.tenantId === sub.tenantId);
      if (rest) {
        await updateDoc(doc(db, 'restaurants', rest.tenantId), {
          status: nextSubStatus,
          updatedAt: serverTimestamp(),
        });
        await syncOwnerLoginStatus(rest.loginId, nextSubStatus);
      }
      setBanner({
        type: 'success',
        text: `${rest?.name || sub.tenantId} subscription is now ${nextSubStatus}.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `subscriptions/${sub.id}`);
    } finally {
      setBusyId(null);
    }
  };

  // SAVE PLATFORM PAYMENT QR & TRIAL CONFIG
  const handleUploadPlatformQr = async (file: File | null) => {
    if (!file) return;
    const validationErr = validateScreenshotFile(file);
    if (validationErr) {
      setBanner({ type: 'error', text: validationErr });
      return;
    }
    setUploadingPlatformQr(true);
    setBanner(null);
    try {
      const uploaded = await uploadPlatformQrImage(file);
      setBillingDraft((prev) => ({ ...prev, qrImageUrl: uploaded.downloadUrl }));
      setBanner({
        type: 'success',
        text: 'Uploaded official Payment QR image. Click "Save Payment QR Settings" to publish it.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to upload QR image. Ensure Firebase Storage is enabled in Firebase Console.',
      });
    } finally {
      setUploadingPlatformQr(false);
    }
  };

  const handleSaveBillingConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSavingBilling(true);
    setBanner(null);
    try {
      const qrUrl = billingDraft.qrImageUrl.trim();
      if (qrUrl && !qrUrl.startsWith('https://')) {
        setBanner({ type: 'error', text: 'Payment QR Image URL must start with https://' });
        return;
      }
      const trialDays = Math.min(90, Math.max(1, Number(billingDraft.freeTrialDays) || 5));
      await setDoc(doc(db, 'platformConfig', 'billing'), {
        id: 'billing',
        payeeName: billingDraft.payeeName.trim().slice(0, 120) || 'DineOS Platform',
        upiId: billingDraft.upiId.trim().slice(0, 120),
        ...(qrUrl ? { qrImageUrl: qrUrl } : { qrImageUrl: '' }),
        paymentInstructions: billingDraft.paymentInstructions.trim().slice(0, 500),
        freeTrialDays: trialDays,
        updatedAt: serverTimestamp(),
      });
      setBanner({
        type: 'success',
        text: `Saved Platform Payment QR & ${trialDays}-day Free Trial settings.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'platformConfig/billing');
    } finally {
      setSavingBilling(false);
    }
  };

  // SAVE EDITED PLAN
  const handleSavePlanEdit = async (planId: PlanId) => {
    setBusyId(planId);
    setBanner(null);
    try {
      const features = planDraft.featuresText
        .split('\n')
        .map((f) => f.trim())
        .filter(Boolean);
      await setDoc(doc(db, 'plans', planId), {
        id: planId,
        name: planDraft.name.trim().slice(0, 60),
        monthlyPriceInr: Math.max(0, Number(planDraft.monthlyPriceInr)),
        durationDays: Math.min(3650, Math.max(1, Number(planDraft.durationDays) || 30)),
        isTrial: Boolean(planDraft.isTrial),
        tagline: planDraft.tagline.trim().slice(0, 200),
        maxTables: Math.max(1, Number(planDraft.maxTables)),
        maxStaff: Math.max(1, Number(planDraft.maxStaff)),
        maxBranches: Math.max(1, Number(planDraft.maxBranches)),
        features: features.length > 0 ? features.slice(0, 20) : ['Digital QR Menu'],
        active: planDraft.active,
        updatedAt: serverTimestamp(),
      });
      setEditingPlanId(null);
      setBanner({ type: 'success', text: `Saved ${planDraft.name} plan configuration.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `plans/${planId}`);
    } finally {
      setBusyId(null);
    }
  };

  // CREATE NEW PLAN
  const handleCreateNewPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = newPlanDraft.id
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_');
    if (cleanId.length < 2 || newPlanDraft.name.trim().length < 2) {
      setBanner({ type: 'error', text: 'Enter a valid Plan ID (e.g. enterprise_yearly) and Plan Name.' });
      return;
    }
    setBusyId('create-plan');
    setBanner(null);
    try {
      const features = newPlanDraft.featuresText
        .split('\n')
        .map((f) => f.trim())
        .filter(Boolean);
      await setDoc(doc(db, 'plans', cleanId), {
        id: cleanId,
        name: newPlanDraft.name.trim().slice(0, 60),
        monthlyPriceInr: Math.max(0, Number(newPlanDraft.monthlyPriceInr)),
        durationDays: Math.min(3650, Math.max(1, Number(newPlanDraft.durationDays) || 30)),
        isTrial: Boolean(newPlanDraft.isTrial),
        tagline: newPlanDraft.tagline.trim().slice(0, 200),
        maxTables: Math.max(1, Number(newPlanDraft.maxTables)),
        maxStaff: Math.max(1, Number(newPlanDraft.maxStaff)),
        maxBranches: Math.max(1, Number(newPlanDraft.maxBranches)),
        features: features.length > 0 ? features.slice(0, 20) : ['Digital QR Menu'],
        active: newPlanDraft.active,
        updatedAt: serverTimestamp(),
      });
      setShowCreatePlan(false);
      setNewPlanDraft({
        id: '',
        name: '',
        monthlyPriceInr: 1499,
        durationDays: 30,
        isTrial: false,
        tagline: 'Custom subscription tier',
        maxTables: 60,
        maxStaff: 25,
        maxBranches: 2,
        featuresText: 'Digital QR Menu\nLive Kitchen Display (KDS)\nGST Billing & Reports',
        active: true,
      });
      setBanner({ type: 'success', text: `Created new subscription plan "${newPlanDraft.name}".` });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `plans/${cleanId}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveTicket = async (ticket: SupportTicket, nextStatus: SupportTicket['status']) => {
    if (!firebaseUser) return;
    setBusyId(ticket.id);
    const reply = (ticketReplies[ticket.id] || ticket.adminResponse || 'Reviewed by DineOS support.').trim();
    try {
      await updateDoc(doc(db, 'supportTickets', ticket.id), {
        status: nextStatus,
        adminResponse: reply.slice(0, 1000),
        updatedAt: serverTimestamp(),
      });
      setBanner({ type: 'success', text: `Support ticket marked ${nextStatus}.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `supportTickets/${ticket.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleSeedDemos = async () => {
    if (!demoSeedingEnabled) {
      setBanner({
        type: 'error',
        text: 'Demo restaurant seeding is disabled in production.',
      });
      return;
    }
    setSeeding(true);
    setBanner(null);
    try {
      const res = await triggerDemoSeed();
      setBanner({
        type: 'success',
        text:
          res.seededCount > 0
            ? `Seeded ${res.seededCount} independent demo restaurants into Firestore.`
            : 'All 3 independent demo restaurants are already initialized in Firestore.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to seed demo data.',
      });
    } finally {
      setSeeding(false);
    }
  };

  const handleBackupAndRemoveAllFirestoreTestHotels = async () => {
    if (!firebaseUser) {
      setBanner({
        type: 'error',
        text: 'Sign in with Super Admin Google Auth to back up and remove remaining Firestore test/demo hotels.',
      });
      return;
    }
    if (!confirmFirestorePurge) {
      setBanner({
        type: 'error',
        text: 'Please tick the confirmation box before downloading the backup and removing Firestore test data.',
      });
      return;
    }
    setCleaningDemos(true);
    setBanner(null);
    try {
      // 1. Export & download complete JSON backup of ALL Firestore hotel/test collections BEFORE deleting
      const { backup } = await exportAllExistingFirestoreHotelBackup();
      if (backup.totalDocuments === 0) {
        setBanner({
          type: 'success',
          text: 'Firestore is already clean — zero hotel or demo documents remain.',
        });
        setConfirmFirestorePurge(false);
        return;
      }

      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dineos-firestore-final-prod-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      // 2. Delete ALL existing demo/test hotel records while preserving Super Admin, Plans, Payment Config & Audit Logs
      const result = await cleanupAllExistingFirestoreTestHotels(
        firebaseUser.uid,
        firebaseUser.email || ''
      );
      setConfirmFirestorePurge(false);
      setHotelRefreshKey((k) => k + 1);
      setBanner({
        type: 'success',
        text: `JSON backup downloaded and removed ${result.deletedRestaurants.length} demo/test hotel(s) (${result.deletedDocumentsCount} total Firestore documents). Super Admin, plans, and payment settings remain untouched.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to clean up Firestore demo/test hotels.',
      });
    } finally {
      setCleaningDemos(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#141110]">
            DineOS Super Admin Console
          </h1>
          <p className="text-sm text-slate-600">
            Hotel Management (Add Hotels &amp; Login IDs), isolated sales reports, subscription controls, menus &amp; audit trail
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {demoSeedingEnabled && (
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedDemos}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 whitespace-nowrap disabled:opacity-60"
            >
              <Database className="w-3.5 h-3.5 text-[#6B1D2A]" />
              {seeding ? 'Seeding...' : 'Seed 3 Demo Restaurants (Dev)'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('hotel_management')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#6B1D2A] text-white rounded-lg hover:bg-[#521520] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Hotel Management
          </button>
        </div>
      </div>

      {/* Authorized Final Production Cleanup Banner for Remaining Firestore Demo/Test Hotels */}
      {hasRemainingFirestoreTestData && firebaseUser && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-900">
                Remaining Firestore Test / Demo Hotel Data Detected ({restaurants.length} hotel(s) · {subscriptions.length} subscription(s) · {payments.length} payment(s))
              </p>
              {restaurants.length > 0 && (
                <p className="text-xs text-amber-950">
                  Existing Firestore hotels:{' '}
                  <span className="font-semibold">
                    {restaurants.map((h) => `${h.name} (${h.tenantId})`).join(', ')}
                  </span>
                </p>
              )}
              <p className="text-xs text-amber-900">
                This action automatically downloads a full JSON backup first, then deletes all existing Firestore hotel/demo/test records (menus, tables, QR codes, orders, subscriptions, payments, staff, tickets) while preserving Super Admin, subscription plans, platform payment settings, and audit logs.
              </p>
            </div>
            <button
              type="button"
              disabled={cleaningDemos || !confirmFirestorePurge}
              onClick={() => void handleBackupAndRemoveAllFirestoreTestHotels()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-[#6B1D2A] text-white rounded-lg hover:bg-[#521520] whitespace-nowrap disabled:opacity-50 shrink-0"
            >
              <Database className="w-3.5 h-3.5" />
              {cleaningDemos ? 'Backing Up & Clearing...' : 'Backup & Remove All Firestore Test Data'}
            </button>
          </div>
          <label className="flex items-start gap-2 text-xs text-amber-950 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={confirmFirestorePurge}
              onChange={(e) => setConfirmFirestorePurge(e.target.checked)}
              className="mt-0.5 rounded border-amber-400 text-[#6B1D2A] focus:ring-[#6B1D2A]"
            />
            <span>
              I confirm there are zero genuine customer hotels in Firestore and approve downloading the JSON backup and removing all listed test/demo hotel data.
            </span>
          </label>
        </div>
      )}

      {banner && (
        <div
          className={`p-3.5 rounded-lg border text-sm font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Registered Hotels</p>
          <p className="font-display text-3xl font-bold text-[#0B1933] tabular-nums mt-1">
            {metrics.totalRestaurants}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {metrics.pendingApprovalHotels} pending approval · {metrics.suspendedHotels} suspended
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Active &amp; Trial Hotels</p>
          <p className="font-display text-3xl font-bold text-emerald-700 tabular-nums mt-1">
            {metrics.activeHotels + metrics.trialHotels}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {metrics.activeHotels} paid active · {metrics.trialHotels} on free trial
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Pending Payment Approvals</p>
          <p className="font-display text-3xl font-bold text-amber-700 tabular-nums mt-1">
            {metrics.pendingCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {metrics.activeSubscriptions} active subs · {metrics.expiredSubscriptions} expired
          </p>
        </div>
        <div className="bg-[#0B1933] text-white rounded-xl p-5">
          <p className="text-xs font-medium text-cyan-300">Monthly Recurring Revenue</p>
          <p className="font-display text-3xl font-bold tabular-nums mt-1">
            {formatInr(metrics.mrr)}
          </p>
          <p className="text-xs text-slate-300 mt-1 tabular-nums">
            Verified collected: {formatInr(metrics.verifiedSubRevenue)}
          </p>
        </div>
      </div>

      {/* Live In-Dashboard Alert for New Hotel Registrations & Payment Submissions */}
      {(registrationBadge.unreadCount > 0 || registrationBadge.pendingActionCount > 0) &&
        activeTab !== 'registrations' && (
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-amber-950 font-medium">
              <Bell className="w-4 h-4 text-[#6B1D2A] shrink-0" />
              <span>
                {registrationBadge.unreadCount > 0
                  ? `${registrationBadge.unreadCount} new notification(s)`
                  : 'Action required'}
                {registrationBadge.pendingActionCount > 0
                  ? ` · ${registrationBadge.pendingActionCount} hotel registration / payment request(s) awaiting Super Admin review`
                  : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('registrations')}
              className="px-3 py-1.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433]"
            >
              Review Registration Requests
            </button>
          </div>
        )}

      {/* Segmented Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-full sm:w-fit">
        {(
          [
            { id: 'hotel_management', label: 'Hotel Management', badge: 0 },
            {
              id: 'registrations',
              label: 'Hotel Registration Requests',
              badge: registrationBadge.unreadCount || registrationBadge.pendingActionCount,
            },
            { id: 'payment_settings', label: 'Payment Settings', badge: 0 },
            { id: 'restaurants', label: `Firestore Hotels (${restaurants.length})`, badge: 0 },
            {
              id: 'payments',
              label:
                totalPendingPaymentApprovals > 0
                  ? `Payment Verification (${totalPendingPaymentApprovals} pending)`
                  : `Payment Verification (${subscriptionPayments.length + apiSubPayments.length})`,
              badge: totalPendingPaymentApprovals,
            },
            { id: 'subscriptions', label: `Subscriptions (${subscriptions.length})`, badge: 0 },
            { id: 'plans', label: `Plans (${effectivePlans.length})`, badge: 0 },
            { id: 'menus', label: 'Hotel Menus', badge: 0 },
            {
              id: 'tickets',
              label: `Tickets (${tickets.filter((t) => t.status !== 'Closed').length})`,
              badge: 0,
            },
            { id: 'audit', label: 'Audit Logs', badge: 0 },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-white text-[#141110] shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge > 0 && (
              <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 text-[10px] font-bold bg-[#6B1D2A] text-[#FBF7F0] rounded-full">
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* PRIMARY TAB: DINEOS HOTEL MANAGEMENT (ADD HOTELS, LOGIN IDS, PASSWORDS, ISOLATED REPORTS) */}
      {activeTab === 'hotel_management' && (
        <HotelManagementPanel key={hotelRefreshKey} legacyFirestoreHotels={restaurants} />
      )}

      {/* HOTEL REGISTRATION REQUESTS TAB */}
      {activeTab === 'registrations' && (
        <RegistrationRequestsPanel
          mode="requests"
          onSummaryChange={setRegistrationBadge}
          onHotelActivated={() => setHotelRefreshKey((k) => k + 1)}
          onOpenPaymentSettings={() => setActiveTab('payment_settings')}
        />
      )}

      {/* SUPER ADMIN PLATFORM PAYMENT QR SETTINGS TAB */}
      {activeTab === 'payment_settings' && (
        <RegistrationRequestsPanel
          mode="payment_settings"
          onSummaryChange={setRegistrationBadge}
          onHotelActivated={() => setHotelRefreshKey((k) => k + 1)}
        />
      )}

      {/* TAB 1: REGISTERED HOTELS & RESTAURANTS (FIRESTORE) */}
      {activeTab === 'restaurants' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Hotel / Login ID</th>
                  <th className="py-3 px-4">Slug / City</th>
                  <th className="py-3 px-4">Plan Tier</th>
                  <th className="py-3 px-4">Subscription</th>
                  <th className="py-3 px-4">Account Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {restaurants.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      No registered Firestore hotels found. Provision new hotels via Hotel Management.
                    </td>
                  </tr>
                ) : (
                  restaurants.map((rest) => {
                    const sub = subscriptionByTenant.get(rest.tenantId);
                    const isTrialReg =
                      rest.status === 'pending_approval' &&
                      (rest.planId === 'free_trial' || sub?.isTrial);
                    return (
                      <tr key={rest.tenantId} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-slate-900">{rest.name}</p>
                          <p className="text-xs text-slate-500">
                            {rest.phone}
                            {rest.email ? ` · ${rest.email}` : ''}
                          </p>
                          {rest.loginId && (
                            <p className="text-[11px] font-mono text-cyan-800 mt-0.5">
                              Login ID: {rest.loginId}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="text-xs font-mono text-slate-700">/{rest.slug}</p>
                          <p className="text-xs text-slate-500">
                            {rest.businessType} · {rest.city}
                          </p>
                        </td>
                        <td className="py-3.5 px-4">
                          <select
                            value={rest.planId}
                            disabled={busyId === rest.id}
                            onChange={(e) =>
                              handleChangeRestaurantPlan(rest, e.target.value as PlanId)
                            }
                            className="text-xs font-medium border border-slate-300 rounded-md px-2 py-1 bg-white"
                          >
                            {effectivePlans.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.isTrial ? 'Free' : formatInr(p.monthlyPriceInr)})
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3.5 px-4">
                          {sub ? (
                            <div>
                              <StatusText status={sub.status} />
                              <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                                Exp: {formatIstDate(sub.expiryDateIso)}
                              </p>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">No subscription</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusText status={rest.status} />
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {(rest.status === 'pending_approval' || rest.status === 'trial') && (
                              <button
                                type="button"
                                disabled={busyId === rest.id}
                                onClick={() =>
                                  handleUpdateRestaurantStatus(
                                    rest,
                                    'active',
                                    'APPROVE_HOTEL_REGISTRATION'
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-md hover:bg-emerald-700 whitespace-nowrap"
                                title={
                                  isTrialReg
                                    ? 'Approve registration & start Free Trial'
                                    : 'Approve hotel registration'
                                }
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {isTrialReg ? 'Start Trial' : 'Approve'}
                              </button>
                            )}
                            {rest.status === 'pending_approval' && (
                              <button
                                type="button"
                                disabled={busyId === rest.id}
                                onClick={() =>
                                  handleUpdateRestaurantStatus(
                                    rest,
                                    'rejected',
                                    'REJECT_HOTEL_REGISTRATION'
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-red-200 text-red-700 bg-red-50 rounded-md hover:bg-red-100 whitespace-nowrap"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditHotelModal(rest)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded-md hover:bg-slate-100 whitespace-nowrap"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMenuTenantId(rest.tenantId);
                                setActiveTab('menus');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-cyan-200 text-cyan-800 bg-cyan-50/70 rounded-md hover:bg-cyan-50 whitespace-nowrap"
                            >
                              <UtensilsCrossed className="w-3.5 h-3.5" />
                              Menu
                            </button>
                            <button
                              type="button"
                              onClick={() => onInspectTenant(rest.tenantId)}
                              className="px-2.5 py-1.5 text-xs font-semibold border border-slate-300 text-slate-700 rounded-md hover:bg-slate-100 whitespace-nowrap"
                            >
                              Dashboard
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenDemoMenu(rest.slug, '')}
                              className="p-1.5 text-slate-600 border border-slate-200 rounded-md hover:bg-slate-100"
                              title="Open Public QR Menu"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busyId === rest.id}
                              onClick={() => handleToggleRestaurantStatus(rest)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                                rest.status === 'suspended' || rest.status === 'rejected'
                                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                  : 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                              }`}
                            >
                              {rest.status === 'suspended' || rest.status === 'rejected' ? (
                                <>
                                  <PlayCircle className="w-3.5 h-3.5" /> Activate
                                </>
                              ) : (
                                <>
                                  <PauseCircle className="w-3.5 h-3.5" /> Suspend
                                </>
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: PAYMENT VERIFICATION & PLATFORM QR SETTINGS */}
      {activeTab === 'payments' && (
        <div className="space-y-6">
          {/* API-Backed Hotel Subscription Renewal Verifications */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-semibold text-[#0B1933]">
                  Hotel Subscription Renewal Payments ({pendingApiSubPayments.length} pending / {apiSubPayments.length} total)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Subscription renewal proofs submitted by hotels via the official DineOS Payment QR. Never auto-activates — approve only after verifying funds.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHotelRefreshKey((k) => k + 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </button>
            </div>

            {apiSubPayments.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No hotel subscription renewal proofs submitted yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {apiSubPayments.map((pay) => {
                  const isPending =
                    pay.status === 'pending_verification' || pay.status === 'Pending';
                  return (
                    <div
                      key={pay.id}
                      className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/50"
                    >
                      <div className="flex items-start gap-4">
                        {pay.screenshotUrl ? (
                          <button
                            type="button"
                            onClick={() => setViewingPayment(pay)}
                            className="w-16 h-16 rounded-lg border border-slate-200 overflow-hidden bg-slate-100 shrink-0 relative group"
                            title="View full payment screenshot"
                          >
                            <img
                              src={pay.screenshotUrl}
                              alt="Renewal payment proof"
                              className="w-full h-full object-cover"
                            />
                          </button>
                        ) : (
                          <div className="w-16 h-16 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-[10px] text-slate-400 text-center px-1 shrink-0">
                            UTR Only
                          </div>
                        )}
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-slate-900">
                              {pay.hotelName || pay.tenantId}
                            </p>
                            <StatusText status={pay.status} />
                          </div>
                          <p className="text-xs text-slate-600">
                            Plan:{' '}
                            <span className="font-semibold text-slate-900">
                              {pay.planName || pay.planId || 'Subscription'}
                            </span>{' '}
                            · Amount:{' '}
                            <span className="font-mono font-bold text-[#0B1933]">
                              {formatInr(pay.amountInr)}
                            </span>
                          </p>
                          <p className="text-xs text-slate-500">
                            UTR / Transaction Ref:{' '}
                            <span className="font-mono font-semibold text-slate-800">
                              {pay.gatewayReference || 'Not provided'}
                            </span>
                            {pay.createdAt ? ` · ${formatIstDateTime(pay.createdAt)}` : ''}
                          </p>
                          {pay.rejectionReason && (
                            <p className="text-xs text-red-700">Reason: {pay.rejectionReason}</p>
                          )}
                        </div>
                      </div>

                      {isPending && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {pay.screenshotUrl && (
                            <button
                              type="button"
                              onClick={() => setViewingPayment(pay)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View Proof
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === pay.id}
                            onClick={() => void handleApproveApiSubPayment(pay)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-60"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Verify &amp; Activate
                          </button>
                          <button
                            type="button"
                            disabled={busyId === pay.id}
                            onClick={() => void handleRejectApiSubPayment(pay)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-red-200 text-red-700 bg-red-50 rounded-lg hover:bg-red-100 disabled:opacity-60"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Pending Payment Requests Queue (Firestore) */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-semibold text-[#0B1933]">
                  Pending Manual Payment Verifications — Firestore ({pendingVerificationPayments.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Review each hotel&apos;s Transaction ID / UTR and uploaded payment screenshot before approving and activating their subscription.
                </p>
              </div>
              <span className="text-xs font-medium text-amber-700">
                Zero auto-activation — Super Admin approval required
              </span>
            </div>

            {pendingVerificationPayments.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No pending subscription payments awaiting verification right now.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {pendingVerificationPayments.map((pay) => {
                  const rest = restaurants.find((r) => r.tenantId === pay.tenantId);
                  return (
                    <div
                      key={pay.id}
                      className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/50"
                    >
                      <div className="flex items-start gap-4">
                        {pay.screenshotUrl ? (
                          <button
                            type="button"
                            onClick={() => setViewingPayment(pay)}
                            className="w-16 h-16 rounded-lg border border-slate-200 overflow-hidden bg-slate-100 shrink-0 relative group"
                            title="View full payment screenshot"
                          >
                            <img
                              src={pay.screenshotUrl}
                              alt="Payment proof"
                              className="w-full h-full object-cover"
                            />
                            <span className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                              <Eye className="w-4 h-4" />
                            </span>
                          </button>
                        ) : (
                          <div className="w-16 h-16 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-[10px] text-slate-400 text-center px-1 shrink-0">
                            No Screenshot
                          </div>
                        )}
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-slate-900">
                              {pay.hotelName || rest?.name || pay.tenantId}
                            </p>
                            <StatusText status={pay.status} />
                          </div>
                          <p className="text-xs text-slate-600">
                            Plan:{' '}
                            <span className="font-semibold text-slate-900">
                              {pay.planName || pay.planId || 'Subscription'}
                            </span>{' '}
                            ({pay.durationDays || 30} days) · Amount:{' '}
                            <span className="font-mono font-bold text-[#0B1933]">
                              {formatInr(pay.amountInr)}
                            </span>
                          </p>
                          <p className="text-xs text-slate-500">
                            Method: {pay.method} · Transaction ID / UTR:{' '}
                            <span className="font-mono font-semibold text-slate-800">
                              {pay.gatewayReference || 'Not provided'}
                            </span>
                            {rest?.loginId ? ` · Login ID: ${rest.loginId}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {pay.screenshotUrl && (
                          <button
                            type="button"
                            onClick={() => setViewingPayment(pay)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View Screenshot
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === pay.id}
                          onClick={() => void handleApprovePayment(pay)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Approve Payment
                        </button>
                        <button
                          type="button"
                          disabled={busyId === pay.id}
                          onClick={() => {
                            setRejectingPayment(pay);
                            setRejectionReason('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-red-200 text-red-700 bg-red-50 rounded-lg hover:bg-red-100 disabled:opacity-60"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Reject
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Platform Payment QR & Free Trial Settings */}
          <form
            onSubmit={(e) => void handleSaveBillingConfig(e)}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <QrCode className="w-5 h-5 text-[#0B1933]" />
                <div>
                  <h3 className="font-display font-semibold text-[#0B1933]">
                    Platform Payment Gateway QR &amp; Free Trial Configuration
                  </h3>
                  <p className="text-xs text-slate-500">
                    Shown to hotels during registration and subscription renewal. Upload your official payment QR image or set your UPI ID.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Platform Payee / Business Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={billingDraft.payeeName}
                      onChange={(e) =>
                        setBillingDraft((p) => ({ ...p, payeeName: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Official UPI ID (for dynamic QR generation)
                    </label>
                    <input
                      type="text"
                      value={billingDraft.upiId}
                      onChange={(e) =>
                        setBillingDraft((p) => ({ ...p, upiId: e.target.value }))
                      }
                      placeholder="merchant@upi"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Payment QR Image URL (HTTPS) or Upload Below
                    </label>
                    <input
                      type="url"
                      value={billingDraft.qrImageUrl}
                      onChange={(e) =>
                        setBillingDraft((p) => ({ ...p, qrImageUrl: e.target.value }))
                      }
                      placeholder="https://... (optional if UPI ID is set)"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Default Free Trial (Days)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={90}
                      value={billingDraft.freeTrialDays}
                      onChange={(e) =>
                        setBillingDraft((p) => ({
                          ...p,
                          freeTrialDays: Number(e.target.value) || 5,
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Payment Instructions Shown to Hotels
                  </label>
                  <textarea
                    rows={2}
                    value={billingDraft.paymentInstructions}
                    onChange={(e) =>
                      setBillingDraft((p) => ({ ...p, paymentInstructions: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-cyan-700" />
                    {uploadingPlatformQr ? 'Uploading QR...' : 'Upload Payment QR Image'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => void handleUploadPlatformQr(e.target.files?.[0] || null)}
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={savingBilling}
                    className="px-4 py-2 text-xs font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-60"
                  >
                    {savingBilling ? 'Saving...' : 'Save Payment QR Settings'}
                  </button>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col items-center justify-center text-center">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Live QR Preview
                </p>
                {billingDraft.qrImageUrl.trim().startsWith('https://') ? (
                  <img
                    src={billingDraft.qrImageUrl.trim()}
                    alt="Platform Payment QR"
                    className="w-40 h-40 object-contain bg-white border border-slate-200 rounded-lg p-2"
                  />
                ) : qrPreviewDataUrl ? (
                  <img
                    src={qrPreviewDataUrl}
                    alt="Generated UPI QR"
                    className="w-40 h-40 object-contain bg-white border border-slate-200 rounded-lg p-2"
                  />
                ) : (
                  <div className="w-40 h-40 rounded-lg border border-dashed border-slate-300 flex items-center justify-center text-xs text-slate-400 p-3">
                    Enter UPI ID or upload QR image
                  </div>
                )}
                <p className="text-xs font-semibold text-slate-800 mt-2">
                  {billingDraft.payeeName}
                </p>
                {billingDraft.upiId && (
                  <p className="text-[11px] font-mono text-slate-500">{billingDraft.upiId}</p>
                )}
              </div>
            </div>
          </form>

          {/* Complete Subscription Payment History */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="font-display font-semibold text-[#0B1933]">
                Complete Payment History ({subscriptionPayments.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Hotel / Payment ID</th>
                    <th className="py-3 px-4">Plan &amp; UTR</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {subscriptionPayments.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        No subscription payments recorded yet.
                      </td>
                    </tr>
                  ) : (
                    subscriptionPayments.map((pay) => {
                      const restName =
                        pay.hotelName ||
                        restaurants.find((r) => r.tenantId === pay.tenantId)?.name ||
                        pay.tenantId;
                      return (
                        <tr key={pay.id}>
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900">{restName}</p>
                            <p className="text-xs font-mono text-slate-500">{pay.id}</p>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            <p className="font-medium text-slate-800">
                              {pay.planName || pay.planId || 'Subscription'} ({pay.durationDays || 30}d)
                            </p>
                            <p className="font-mono text-slate-500">
                              {pay.method} · {pay.gatewayReference || 'No UTR'}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                            {formatInr(pay.amountInr)}
                          </td>
                          <td className="py-3 px-4">
                            <StatusText status={pay.status} />
                            {pay.approvedAtIso && (
                              <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                                {formatIstDate(pay.approvedAtIso)}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right text-xs">
                            <div className="inline-flex items-center gap-2">
                              {pay.screenshotUrl && (
                                <button
                                  type="button"
                                  onClick={() => setViewingPayment(pay)}
                                  className="text-cyan-700 font-semibold hover:underline"
                                >
                                  Screenshot
                                </button>
                              )}
                              {pay.rejectionReason ? (
                                <span className="text-red-600 max-w-[200px] truncate" title={pay.rejectionReason}>
                                  {pay.rejectionReason}
                                </span>
                              ) : (
                                <span className="text-slate-400">{pay.notes || '—'}</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SUBSCRIPTIONS LIFECYCLE */}
      {activeTab === 'subscriptions' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display font-semibold text-[#0B1933]">
              Subscription Lifecycle, Expiry &amp; Extensions
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Active' },
                  { id: 'trial', label: 'Free Trial' },
                  { id: 'pending_verification', label: 'Pending Payment' },
                  { id: 'expired', label: 'Expired' },
                  { id: 'suspended', label: 'Suspended' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSubFilter(f.id)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors ${
                    subFilter === f.id
                      ? 'bg-[#0B1933] text-white border-[#0B1933]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Hotel</th>
                  <th className="py-3 px-4">Plan</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Start → Expiry</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredSubscriptions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No subscriptions match the selected filter.
                    </td>
                  </tr>
                ) : (
                  filteredSubscriptions.map((sub) => {
                    const rest = restaurants.find((r) => r.tenantId === sub.tenantId);
                    const remaining = calculateRemainingDays(sub.expiryDateIso);
                    return (
                      <tr key={sub.id}>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">
                            {rest?.name || sub.tenantId}
                          </p>
                          {rest?.loginId && (
                            <p className="text-[11px] font-mono text-slate-500">{rest.loginId}</p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          <span className="font-medium">
                            {sub.planName || getPlanDefinition(sub.planId).name}
                          </span>
                          <span className="block text-[11px] text-slate-500">
                            {sub.durationDays || 30} days
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {formatInr(sub.monthlyAmountInr)}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono text-slate-600">
                          <p>
                            {formatIstDate(sub.startDateIso)} → {formatIstDate(sub.expiryDateIso)}
                          </p>
                          <p className={remaining <= 3 ? 'text-red-600 font-semibold' : 'text-slate-500'}>
                            {remaining > 0 ? `${remaining} day(s) remaining` : 'Expired'}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          <StatusText status={sub.status} />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={busyId === sub.id}
                              onClick={() => void handleExtendSubscription(sub, 5)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold border border-slate-200 text-slate-700 rounded hover:bg-slate-50"
                              title="Extend by 5 days"
                            >
                              <CalendarPlus className="w-3 h-3" /> +5d
                            </button>
                            <button
                              type="button"
                              disabled={busyId === sub.id}
                              onClick={() => void handleExtendSubscription(sub, 30)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold border border-cyan-200 text-cyan-800 bg-cyan-50/70 rounded hover:bg-cyan-100"
                              title="Extend by 30 days"
                            >
                              +30d
                            </button>
                            <button
                              type="button"
                              disabled={busyId === sub.id}
                              onClick={() => void handleToggleSubscriptionSuspend(sub)}
                              className={`px-2.5 py-1 text-xs font-semibold rounded ${
                                sub.status === 'suspended'
                                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                  : 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                              }`}
                            >
                              {sub.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: PLAN MANAGEMENT (CREATE & EDIT) */}
      {activeTab === 'plans' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="font-display font-semibold text-[#0B1933]">
                Subscription Plans &amp; Free Trial Configuration
              </h3>
              <p className="text-xs text-slate-500">
                Configure price, duration (days), table/staff limits, and features for Free Trial and Paid plans.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreatePlan((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A]"
            >
              <Plus className="w-3.5 h-3.5" />
              {showCreatePlan ? 'Close Form' : 'Create New Plan'}
            </button>
          </div>

          {showCreatePlan && (
            <form
              onSubmit={(e) => void handleCreateNewPlan(e)}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <h4 className="font-display font-semibold text-sm text-[#0B1933]">
                Create Subscription Plan
              </h4>
              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Plan ID (slug) *
                  </label>
                  <input
                    type="text"
                    required
                    value={newPlanDraft.id}
                    onChange={(e) => setNewPlanDraft((p) => ({ ...p, id: e.target.value }))}
                    placeholder="e.g. quarterly_pro"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Plan Display Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={newPlanDraft.name}
                    onChange={(e) => setNewPlanDraft((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Quarterly Pro"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Price (INR) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={newPlanDraft.monthlyPriceInr}
                    onChange={(e) =>
                      setNewPlanDraft((p) => ({ ...p, monthlyPriceInr: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Duration (Days) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    required
                    value={newPlanDraft.durationDays}
                    onChange={(e) =>
                      setNewPlanDraft((p) => ({ ...p, durationDays: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Max Tables
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={newPlanDraft.maxTables}
                    onChange={(e) =>
                      setNewPlanDraft((p) => ({ ...p, maxTables: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Max Staff
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={newPlanDraft.maxStaff}
                    onChange={(e) =>
                      setNewPlanDraft((p) => ({ ...p, maxStaff: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Max Branches
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={newPlanDraft.maxBranches}
                    onChange={(e) =>
                      setNewPlanDraft((p) => ({ ...p, maxBranches: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tagline
                  </label>
                  <input
                    type="text"
                    value={newPlanDraft.tagline}
                    onChange={(e) => setNewPlanDraft((p) => ({ ...p, tagline: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex items-end gap-4 pb-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={newPlanDraft.isTrial}
                      onChange={(e) =>
                        setNewPlanDraft((p) => ({ ...p, isTrial: e.target.checked }))
                      }
                    />
                    Free Trial Plan
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={newPlanDraft.active}
                      onChange={(e) =>
                        setNewPlanDraft((p) => ({ ...p, active: e.target.checked }))
                      }
                    />
                    Active on Registration Page
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Features (one per line)
                </label>
                <textarea
                  rows={3}
                  value={newPlanDraft.featuresText}
                  onChange={(e) =>
                    setNewPlanDraft((p) => ({ ...p, featuresText: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreatePlan(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'create-plan'}
                  className="px-4 py-2 text-xs font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A]"
                >
                  Create Plan
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {effectivePlans.map((plan) => {
              const isEditing = editingPlanId === plan.id;
              return (
                <div key={plan.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="font-display text-base font-bold text-[#0B1933]">
                        {plan.name}
                      </h3>
                      <StatusText status={plan.active ? 'Active' : 'Inactive'} />
                    </div>
                    {isEditing ? (
                      <div className="space-y-2.5 mt-3">
                        <input
                          type="text"
                          value={planDraft.name}
                          onChange={(e) => setPlanDraft((p) => ({ ...p, name: e.target.value }))}
                          placeholder="Plan Name"
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500">
                              Price (INR)
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={planDraft.monthlyPriceInr}
                              onChange={(e) =>
                                setPlanDraft((p) => ({
                                  ...p,
                                  monthlyPriceInr: Number(e.target.value),
                                }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500">
                              Duration (Days)
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={planDraft.durationDays}
                              onChange={(e) =>
                                setPlanDraft((p) => ({
                                  ...p,
                                  durationDays: Number(e.target.value),
                                }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500">
                              Max Tables
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={planDraft.maxTables}
                              onChange={(e) =>
                                setPlanDraft((p) => ({ ...p, maxTables: Number(e.target.value) }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500">
                              Max Staff
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={planDraft.maxStaff}
                              onChange={(e) =>
                                setPlanDraft((p) => ({ ...p, maxStaff: Number(e.target.value) }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                            />
                          </div>
                        </div>
                        <textarea
                          rows={3}
                          value={planDraft.featuresText}
                          onChange={(e) =>
                            setPlanDraft((p) => ({ ...p, featuresText: e.target.value }))
                          }
                          placeholder="Features (one per line)"
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                        />
                        <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={planDraft.active}
                            onChange={(e) =>
                              setPlanDraft((p) => ({ ...p, active: e.target.checked }))
                            }
                          />
                          Active
                        </label>
                        <div className="flex items-center gap-2 pt-2">
                          <button
                            type="button"
                            disabled={busyId === plan.id}
                            onClick={() => void handleSavePlanEdit(plan.id)}
                            className="px-3 py-1.5 text-xs font-semibold bg-[#0B1933] text-white rounded-md"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingPlanId(null)}
                            className="px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-md"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="font-display text-2xl font-extrabold text-[#0B1933] tabular-nums mt-2">
                          {plan.isTrial ? 'FREE' : formatInr(plan.monthlyPriceInr)}
                          <span className="text-xs font-normal text-slate-500">
                            {' '}
                            / {plan.durationDays || 30} days
                          </span>
                        </p>
                        <p className="text-xs text-slate-600 mt-2 mb-3">{plan.tagline}</p>
                        <p className="text-[11px] font-mono text-slate-500 mb-3">
                          Max {plan.maxTables} tables · {plan.maxStaff} staff · {plan.maxBranches} branch(es)
                        </p>
                      </>
                    )}
                  </div>

                  {!isEditing && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPlanId(plan.id);
                        setPlanDraft({
                          name: plan.name,
                          monthlyPriceInr: plan.monthlyPriceInr,
                          durationDays: plan.durationDays || (plan.isTrial ? 5 : 30),
                          isTrial: Boolean(plan.isTrial),
                          tagline: plan.tagline,
                          maxTables: plan.maxTables,
                          maxStaff: plan.maxStaff,
                          maxBranches: plan.maxBranches,
                          featuresText: (plan.features || []).join('\n'),
                          active: plan.active,
                        });
                      }}
                      className="text-left text-xs font-semibold text-cyan-700 hover:underline pt-3 border-t border-slate-100"
                    >
                      Edit Price, Duration &amp; Limits
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 5: CROSS-HOTEL MENUS */}
      {activeTab === 'menus' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-bold text-[#0B1933]">
                Cross-Hotel Menu Administration
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Select any registered hotel below to add, edit, remove, or toggle its live menu items and categories.
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <label className="text-xs font-semibold text-slate-600 whitespace-nowrap">
                Select Hotel:
              </label>
              <select
                value={menuTenantId}
                onChange={(e) => setMenuTenantId(e.target.value)}
                className="px-3 py-2 text-sm font-medium border border-slate-300 rounded-lg bg-white text-slate-900 min-w-[240px]"
              >
                {restaurants.map((r) => (
                  <option key={r.tenantId} value={r.tenantId}>
                    {r.name} ({r.city} · {r.status})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!selectedMenuHotel ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No registered hotels available to manage menus.
            </div>
          ) : loadingHotelMenu ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Loading menu categories and dishes for {selectedMenuHotel.name}...
            </div>
          ) : (
            <MenuManagement
              restaurant={selectedMenuHotel}
              categories={selectedHotelCategories}
              menuItems={selectedHotelItems}
            />
          )}
        </div>
      )}

      {/* TAB 6: SUPPORT TICKETS */}
      {activeTab === 'tickets' && (
        <div className="space-y-4">
          {tickets.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No support tickets open across tenants.
            </div>
          ) : (
            tickets.map((t) => (
              <div key={t.id} className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div>
                    <p className="text-xs text-slate-500">
                      {t.restaurantName} · Priority: {t.priority}
                    </p>
                    <h4 className="font-display font-semibold text-[#0B1933]">{t.subject}</h4>
                  </div>
                  <StatusText status={t.status} />
                </div>
                <p className="text-sm text-slate-600 mb-4">{t.message}</p>
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    value={ticketReplies[t.id] ?? t.adminResponse ?? ''}
                    onChange={(e) =>
                      setTicketReplies((prev) => ({ ...prev, [t.id]: e.target.value }))
                    }
                    placeholder="Write Super Admin resolution note..."
                    className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    disabled={busyId === t.id}
                    onClick={() => handleResolveTicket(t, 'Resolved')}
                    className="px-4 py-2 text-xs font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] whitespace-nowrap"
                  >
                    Mark Resolved
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 7: AUDIT LOGS */}
      {activeTab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display font-semibold text-[#0B1933]">
              Immutable Platform Audit Trail
            </h3>
            <RefreshCw className="w-4 h-4 text-slate-400" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Time (IST)</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500">
                      No audit events logged yet.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-3 px-4 font-mono text-slate-500 whitespace-nowrap">
                        {formatIstDateTime(log.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        {log.actorEmail} · <span className="font-mono">{log.actorRole}</span>
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-[#0B1933]">
                        {log.action}
                      </td>
                      <td className="py-3 px-4 text-slate-600">{log.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PAYMENT SCREENSHOT VIEWER MODAL */}
      {viewingPayment && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white">
              <div>
                <h3 className="font-display font-bold text-[#0B1933]">
                  Payment Proof — {viewingPayment.hotelName || viewingPayment.tenantId}
                </h3>
                <p className="text-xs font-mono text-slate-500">
                  UTR: {viewingPayment.gatewayReference || 'N/A'} · Amount:{' '}
                  {formatInr(viewingPayment.amountInr)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingPayment(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              {viewingPayment.screenshotUrl ? (
                <img
                  src={viewingPayment.screenshotUrl}
                  alt="Submitted Payment Proof"
                  className="max-h-[60vh] mx-auto rounded-xl border border-slate-200 object-contain"
                />
              ) : (
                <p className="text-sm text-slate-500 text-center py-8">
                  No screenshot image attached.
                </p>
              )}
              {(viewingPayment.status === 'pending_verification' ||
                viewingPayment.status === 'Pending') && (
                <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setRejectingPayment(viewingPayment);
                      setViewingPayment(null);
                      setRejectionReason('');
                    }}
                    className="px-4 py-2 text-xs font-semibold border border-red-200 text-red-700 bg-red-50 rounded-lg hover:bg-red-100"
                  >
                    Reject Payment
                  </button>
                  <button
                    type="button"
                    disabled={busyId === viewingPayment.id}
                    onClick={() =>
                      void (isApiBackedSubPayment(viewingPayment)
                        ? handleApproveApiSubPayment(viewingPayment)
                        : handleApprovePayment(viewingPayment))
                    }
                    className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700"
                  >
                    Approve &amp; Activate Subscription
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* REJECT PAYMENT REASON MODAL */}
      {rejectingPayment && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmRejectPayment(e)}
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-[#0B1933]">Reject Payment Proof</h3>
              <button
                type="button"
                onClick={() => setRejectingPayment(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Hotel:{' '}
              <span className="font-semibold text-slate-900">
                {rejectingPayment.hotelName || rejectingPayment.tenantId}
              </span>{' '}
              · UTR:{' '}
              <span className="font-mono">{rejectingPayment.gatewayReference || 'N/A'}</span>
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mandatory Rejection Reason *
              </label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="e.g. UTR number not found in bank statement, or paid amount does not match selected plan."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectingPayment(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === rejectingPayment.id}
                className="px-4 py-2 text-xs font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT HOTEL DETAILS MODAL */}
      {editingHotel && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0B1933]">
                  Edit Hotel Details
                </h3>
                <p className="text-xs font-mono text-slate-500">
                  {editingHotel.tenantId} · /{editingHotel.slug}
                  {editingHotel.loginId ? ` · Login ID: ${editingHotel.loginId}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingHotel(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveHotelDetails} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Hotel / Restaurant Name *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={hotelDraft.name}
                    onChange={(e) => setHotelDraft((p) => ({ ...p, name: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Business Type *
                  </label>
                  <select
                    value={hotelDraft.businessType}
                    onChange={(e) =>
                      setHotelDraft((p) => ({ ...p, businessType: e.target.value as BusinessType }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {BUSINESS_TYPES.map((bt) => (
                      <option key={bt} value={bt}>
                        {bt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Street Address *
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={240}
                  value={hotelDraft.address}
                  onChange={(e) => setHotelDraft((p) => ({ ...p, address: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    City *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={hotelDraft.city}
                    onChange={(e) => setHotelDraft((p) => ({ ...p, city: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={7}
                    maxLength={24}
                    value={hotelDraft.phone}
                    onChange={(e) => setHotelDraft((p) => ({ ...p, phone: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Contact Email
                  </label>
                  <input
                    type="email"
                    maxLength={160}
                    value={hotelDraft.email}
                    onChange={(e) => setHotelDraft((p) => ({ ...p, email: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Opening Hours *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={120}
                    value={hotelDraft.openingHours}
                    onChange={(e) => setHotelDraft((p) => ({ ...p, openingHours: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    GSTIN (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={20}
                    value={hotelDraft.gstin}
                    onChange={(e) => setHotelDraft((p) => ({ ...p, gstin: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg uppercase"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Subscription Plan
                  </label>
                  <select
                    value={hotelDraft.planId}
                    onChange={(e) =>
                      setHotelDraft((p) => ({ ...p, planId: e.target.value as PlanId }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {effectivePlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.isTrial ? 'Free' : formatInr(p.monthlyPriceInr)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Account / Registration Status
                  </label>
                  <select
                    value={hotelDraft.status}
                    onChange={(e) =>
                      setHotelDraft((p) => ({ ...p, status: e.target.value as RestaurantStatus }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="active">Active (Approved)</option>
                    <option value="trial">Trial</option>
                    <option value="pending_approval">Pending Approval</option>
                    <option value="suspended">Suspended</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingHotel(null)}
                  className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === editingHotel.id}
                  className="px-5 py-2 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50"
                >
                  {busyId === editingHotel.id ? 'Saving...' : 'Save Hotel Details'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
