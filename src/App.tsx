import React, { useEffect, useMemo, useState } from 'react';
import {
  BrowserRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import {
  BarChart3,
  BellRing,
  Building2,
  ChefHat,
  Clock,
  CreditCard,
  ExternalLink,
  Globe,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu as MenuIcon,
  Plus,
  QrCode,
  Receipt,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Star,
  Store,
  Upload,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { SuperAdminConsole } from './components/admin/SuperAdminConsole';
import { HotelOwnerLoginPage, SuperAdminLoginPage } from './components/auth/PortalLoginPages';
import { SuperAdminRecoveryPage } from './components/auth/SuperAdminRecoveryPage';
import { ErrorBoundary, StatusText } from './components/common/UiPrimitives';
import { CustomerQrMenu } from './components/customer/CustomerQrMenu';
import { KitchenDisplaySystem } from './components/kds/KitchenDisplaySystem';
import { MarketingSite } from './components/marketing/MarketingSite';
import { RestaurantOnboarding } from './components/onboarding/RestaurantOnboarding';
import { MenuManagement } from './components/owner/MenuManagement';
import { OrdersAndBilling } from './components/owner/OrdersAndBilling';
import { OwnerOverviewAndReports } from './components/owner/OwnerOverviewAndReports';
import { StaffReviewsSettings } from './components/owner/StaffReviewsSettings';
import { TableAndQrManagement } from './components/owner/TableAndQrManagement';
import { WaiterPanel } from './components/waiter/WaiterPanel';
import {
  HotelRegistrationPage,
  HotelRegistrationStatusPage,
} from './components/registration/HotelRegistrationPortal';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { useTenantData } from './hooks/useTenantData';
import {
  calculateRemainingDays,
  canAccessModule,
  evaluateHotelOwnerAccess,
  formatInr,
  formatIstDate,
  formatRoleLabel,
  getPlanDefinition,
  isKitchenRole,
  isOwnerRole,
  PLAN_DEFINITIONS,
  validateSafeImageDataUrl,
  validateUpiTransactionId,
} from './lib/domainLogic';
import { testFirestoreConnection } from './lib/firebase';
import { getTranslations, LOCALE_LABELS } from './lib/i18n';
import {
  buildUpiPaymentQrDataUrl,
  fetchPlatformBillingConfig,
  type PublicBillingDisplayConfig,
} from './lib/paymentQrStorage';
import { buildPublicMenuPath, parsePublicMenuLocation } from './lib/publicUrl';
import type { PlanId, Restaurant, SubscriptionRecord, SupportedLocale, UserRole } from './types/domain';

type AppRoute =
  | { view: 'marketing' }
  | { view: 'onboarding'; planId?: PlanId }
  | { view: 'dashboard' };

type DashboardSection =
  | 'super_admin'
  | 'overview'
  | 'orders'
  | 'kds'
  | 'waiter'
  | 'menu'
  | 'tables'
  | 'reports'
  | 'staff'
  | 'reviews'
  | 'subscription'
  | 'settings';

/** Inline Renewal Flow rendered inside the Expired Subscription lockout screen */
function ExpiredSubscriptionRenewalForm({
  restaurant,
  subscription,
  hotelSessionToken,
  onRenewSubmitted,
  onFallbackRegister,
}: {
  restaurant: Restaurant;
  subscription: SubscriptionRecord | null;
  hotelSessionToken: string | null;
  onRenewSubmitted: () => Promise<void>;
  onFallbackRegister: () => void;
}) {
  const [selectedPlanId, setSelectedPlanId] = useState<PlanId>(
    restaurant.planId === 'free_trial' ? 'starter' : restaurant.planId
  );
  const [platformQr, setPlatformQr] = useState<PublicBillingDisplayConfig | null>(null);
  const [dynamicQr, setDynamicQr] = useState('');
  const [utr, setUtr] = useState('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState('');
  const [screenshotName, setScreenshotName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const selectedPlan = getPlanDefinition(selectedPlanId);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch('/api/public/platform-payment-qr');
        if (res.ok) {
          const data = (await res.json()) as {
            paymentSettings?: {
              upiId?: string;
              payeeName?: string;
              qrImageDataUrl?: string;
              qrImageUrl?: string;
              paymentInstructions?: string;
            };
          };
          const ps = data.paymentSettings;
          const qrImg = ps?.qrImageDataUrl || ps?.qrImageUrl;
          if (active && ps && (qrImg || ps.upiId)) {
            setPlatformQr({
              id: 'billing',
              upiId: ps.upiId || '',
              payeeName: ps.payeeName || 'DineOS Platform',
              qrImageUrl: qrImg || undefined,
              paymentInstructions:
                ps.paymentInstructions ||
                'Scan the official DineOS QR code, pay the exact subscription amount, and submit your UTR / Transaction ID below.',
              freeTrialDays: 5,
              otpConfigured: false,
              otpProvider: 'none',
            });
            return;
          }
        }
      } catch {
        // Fallback to Firestore
      }
      const cfg = await fetchPlatformBillingConfig();
      if (active) setPlatformQr(cfg);
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (platformQr?.qrImageUrl || !platformQr?.upiId) {
      setDynamicQr('');
      return;
    }
    let active = true;
    void buildUpiPaymentQrDataUrl({
      upiId: platformQr.upiId,
      payeeName: platformQr.payeeName || 'DineOS Platform',
      amountInr: selectedPlan.monthlyPriceInr,
      transactionNote: `${selectedPlan.name} Renewal - ${restaurant.name}`,
    }).then((url) => {
      if (active) setDynamicQr(url);
    });
    return () => {
      active = false;
    };
  }, [platformQr, selectedPlan, restaurant.name]);

  const handleFileChange = (file: File | null) => {
    setFeedback(null);
    if (!file) {
      setScreenshotDataUrl('');
      setScreenshotName('');
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setFeedback({ type: 'error', text: 'Only PNG, JPG, or WebP screenshots are accepted.' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFeedback({ type: 'error', text: 'Screenshot must be smaller than 5 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const val = typeof reader.result === 'string' ? reader.result : '';
      const check = validateSafeImageDataUrl(val, 5 * 1024 * 1024);
      if (!check.valid || !check.normalized) {
        setFeedback({ type: 'error', text: check.error || 'Invalid screenshot file.' });
        return;
      }
      setScreenshotDataUrl(check.normalized);
      setScreenshotName(file.name);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitRenewal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hotelSessionToken) {
      onFallbackRegister();
      return;
    }
    const utrCheck = validateUpiTransactionId(utr);
    if (!utrCheck.valid || !utrCheck.normalized) {
      setFeedback({
        type: 'error',
        text:
          utrCheck.error ||
          'Please enter a valid UPI Transaction ID / UTR (6 to 80 characters).',
      });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/tenant/subscription/renew', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${hotelSessionToken}`,
        },
        body: JSON.stringify({
          hotelId: restaurant.tenantId,
          planId: selectedPlanId,
          amountInr: selectedPlan.monthlyPriceInr,
          upiTransactionId: utrCheck.normalized,
          screenshotDataUrl: screenshotDataUrl || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Unable to submit renewal payment.');
      setUtr('');
      setScreenshotDataUrl('');
      setScreenshotName('');
      setFeedback({
        type: 'success',
        text: 'Payment details submitted successfully. Waiting for Super Admin verification.',
      });
      await onRenewSubmitted();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to submit renewal payment.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmitRenewal} className="pt-4 border-t border-stone-200 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#6B1D2A] flex items-center gap-1.5">
          <QrCode className="w-4 h-4" />
          Renew Subscription via Official DineOS Payment QR
        </p>
        {subscription?.renewalStatus === 'pending_verification' && (
          <span className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-md">
            Payment Pending Super Admin Verification
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        {(['starter', 'professional', 'premium'] as const).map((pid) => {
          const plan = PLAN_DEFINITIONS[pid];
          const isSelected = selectedPlanId === pid;
          return (
            <button
              key={pid}
              type="button"
              onClick={() => setSelectedPlanId(pid)}
              className={`p-3.5 text-left rounded-xl border transition-colors ${
                isSelected
                  ? 'bg-[#6B1D2A]/5 border-[#6B1D2A] ring-1 ring-[#6B1D2A]'
                  : 'bg-[#FBF7F0] border-stone-200 hover:border-stone-300'
              }`}
            >
              <p className="font-semibold text-[#1C1715]">{plan.name}</p>
              <p className="font-display text-xl font-semibold text-[#6B1D2A] mt-0.5 tabular-nums">
                {formatInr(plan.monthlyPriceInr)}
                <span className="text-[11px] font-sans font-normal text-stone-500">/month</span>
              </p>
              <p className="text-[11px] text-stone-600 mt-1">{plan.tagline}</p>
            </button>
          );
        })}
      </div>

      {/* Platform QR Box */}
      <div className="p-4 rounded-xl bg-stone-50 border border-stone-200 flex flex-col sm:flex-row items-center gap-4">
        {platformQr?.qrImageUrl || dynamicQr ? (
          <img
            src={platformQr?.qrImageUrl || dynamicQr}
            alt="Official DineOS Subscription Payment QR"
            className="w-36 h-36 object-contain bg-white border border-stone-200 rounded-lg p-1.5 shrink-0"
          />
        ) : (
          <div className="w-36 h-36 rounded-lg border border-dashed border-stone-300 bg-white flex items-center justify-center text-[11px] text-stone-400 text-center p-3 shrink-0">
            Platform QR pending Super Admin setup
          </div>
        )}
        <div className="text-xs space-y-1.5">
          <p className="font-semibold text-stone-900">
            Payee: {platformQr?.payeeName || 'DineOS Platform'}
          </p>
          {platformQr?.upiId && (
            <p className="font-mono text-stone-800">UPI ID: {platformQr.upiId}</p>
          )}
          <p className="text-stone-800">
            Amount to Pay:{' '}
            <strong className="text-[#6B1D2A] text-sm">
              {formatInr(selectedPlan.monthlyPriceInr)}
            </strong>{' '}
            ({selectedPlan.name} · Monthly)
          </p>
          <p className="text-[11px] text-stone-500 leading-relaxed">
            {platformQr?.paymentInstructions ||
              'Scan the official DineOS QR, complete UPI payment, and submit your UTR below. Subscriptions activate only after Super Admin verification.'}
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg text-xs border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {hotelSessionToken ? (
        <div className="grid sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-stone-700 mb-1">
              UPI Transaction ID / UTR *
            </label>
            <input
              type="text"
              required
              minLength={6}
              value={utr}
              onChange={(e) => setUtr(e.target.value)}
              placeholder="e.g. UTR432901884210"
              className="w-full px-3 py-2 text-xs font-mono border border-stone-300 rounded-lg bg-white"
            />
          </div>
          <div>
            <label className="block font-semibold text-stone-700 mb-1">
              Payment Screenshot (Optional, PNG/JPG/WebP)
            </label>
            <label className="flex items-center justify-center gap-2 px-3 py-2 border border-dashed border-stone-300 rounded-lg cursor-pointer hover:bg-stone-50 bg-white text-stone-700">
              <Upload className="w-3.5 h-3.5 text-[#6B1D2A]" />
              <span className="truncate">{screenshotName || 'Upload Screenshot'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
              />
            </label>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-stone-600">
        <span>
          DineOS Billing Support: <span className="font-mono">+91 93228 21532</span> · support@dineos.in
        </span>
        <button
          type="submit"
          disabled={submitting}
          className="px-5 py-2.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] disabled:opacity-50 whitespace-nowrap"
        >
          {submitting
            ? 'Submitting Renewal Proof...'
            : hotelSessionToken
            ? 'Submit Renewal Payment for Verification'
            : 'Request Paid Plan Renewal'}
        </button>
      </div>
    </form>
  );
}

/** Public customer digital QR menu route (/menu/:restaurantSlug/:tableToken and /menu/:restaurantSlug) — zero login required */
function PublicMenuRouteView() {
  const { restaurantSlug = '', tableToken } = useParams<{
    restaurantSlug?: string;
    tableToken?: string;
  }>();
  const navigate = useNavigate();
  const { firebaseUser, isHotelOwnerAuthenticated, isSuperAdmin } = useAuth();

  return (
    <CustomerQrMenu
      restaurantSlug={restaurantSlug}
      tokenId={tableToken}
      onExit={() => {
        if (isSuperAdmin) {
          navigate('/super-admin', { replace: false });
        } else if (isHotelOwnerAuthenticated || firebaseUser) {
          navigate('/owner-dashboard', { replace: false });
        } else {
          navigate('/', { replace: false });
        }
      }}
    />
  );
}

function DineOsWorkspace({
  initialView,
  portalMode,
}: {
  initialView?: 'marketing' | 'dashboard';
  portalMode?: 'super_admin' | 'hotel_owner';
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    firebaseUser,
    authReady,
    isSuperAdmin,
    superAdminSession,
    hotelSessionToken,
    hotelSession,
    hotelSessionSubscription,
    isHotelOwnerAuthenticated,
    restaurants,
    activeTenantId,
    activeRestaurant,
    effectiveRole,
    activeViewRole,
    locale,
    setActiveTenantId,
    setActiveViewRole,
    setLocale,
    changeHotelOwnerPassword,
    logout,
    authError,
  } = useAuth();

  const isAnyAuthenticated = Boolean(firebaseUser || isHotelOwnerAuthenticated || isSuperAdmin);

  const [route, setRoute] = useState<AppRoute>(() => ({
    view:
      initialView ||
      (['/dashboard', '/super-admin', '/owner-dashboard'].includes(location.pathname)
        ? 'dashboard'
        : 'marketing'),
  }));
  const [section, setSection] = useState<DashboardSection>(() =>
    portalMode === 'super_admin' ? 'super_admin' : 'overview'
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // First-login / manual password change modal for Hotel Owner Login ID accounts
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [currentPasswordDraft, setCurrentPasswordDraft] = useState('');
  const [newPasswordDraft, setNewPasswordDraft] = useState('');
  const [confirmPasswordDraft, setConfirmPasswordDraft] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const t = useMemo(() => getTranslations(locale), [locale]);
  const legacyQueryMenu = useMemo(
    () => parsePublicMenuLocation('/', location.search),
    [location.search]
  );
  const tenantData = useTenantData(
    !legacyQueryMenu && route.view === 'dashboard' ? activeTenantId : null
  );

  useEffect(() => {
    const expectedView: AppRoute['view'] =
      initialView ||
      (['/dashboard', '/super-admin', '/owner-dashboard'].includes(location.pathname)
        ? 'dashboard'
        : 'marketing');
    setRoute((prev) => (prev.view === expectedView ? prev : { view: expectedView }));
  }, [initialView, location.pathname]);

  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  // Align view role & default section with explicit portal route (/super-admin vs /owner-dashboard)
  useEffect(() => {
    if ((!authReady && !isHotelOwnerAuthenticated && !isSuperAdmin) || !isAnyAuthenticated) return;
    if (portalMode === 'super_admin' && isSuperAdmin) {
      setActiveViewRole('super_admin');
      setSection('super_admin');
    } else if (portalMode === 'hotel_owner') {
      if (activeViewRole === 'super_admin') {
        setActiveViewRole('hotel_owner');
      }
      setSection((prev) => (prev === 'super_admin' ? 'overview' : prev));
    }
  }, [portalMode, authReady, isHotelOwnerAuthenticated, isAnyAuthenticated, isSuperAdmin]);

  // Automatically pick sensible default dashboard section when view role switches
  useEffect(() => {
    if (activeViewRole === 'super_admin' && isSuperAdmin) {
      setSection((prev) => (prev === 'super_admin' ? prev : 'super_admin'));
    } else if (isKitchenRole(activeViewRole)) {
      setSection('kds');
    } else if (activeViewRole === 'waiter') {
      setSection('waiter');
    } else if (section === 'super_admin') {
      setSection('overview');
    }
  }, [activeViewRole, isSuperAdmin]);

  const navigateToQrMenu = (slug: string, tokenId?: string) => {
    navigate(buildPublicMenuPath(slug, tokenId));
  };

  const handlePasswordChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);
    if (newPasswordDraft.length < 8) {
      setPasswordFeedback({
        type: 'error',
        text: 'New password must be at least 8 characters long.',
      });
      return;
    }
    if (newPasswordDraft !== confirmPasswordDraft) {
      setPasswordFeedback({
        type: 'error',
        text: 'New password and confirmation do not match.',
      });
      return;
    }
    setChangingPassword(true);
    try {
      await changeHotelOwnerPassword(currentPasswordDraft, newPasswordDraft);
      setPasswordFeedback({
        type: 'success',
        text: 'Your Hotel Owner password has been updated securely.',
      });
      setCurrentPasswordDraft('');
      setNewPasswordDraft('');
      setConfirmPasswordDraft('');
      window.setTimeout(() => {
        setChangePasswordOpen(false);
        setPasswordFeedback(null);
      }, 1200);
    } catch (err) {
      setPasswordFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update password.',
      });
    } finally {
      setChangingPassword(false);
    }
  };

  // Support legacy /?menu={slug}&token={token} links seamlessly without authentication
  if (legacyQueryMenu) {
    return (
      <CustomerQrMenu
        restaurantSlug={legacyQueryMenu.slug}
        tokenId={legacyQueryMenu.tokenId}
        onExit={() => {
          navigate('/', { replace: false });
          setRoute({ view: isAnyAuthenticated ? 'dashboard' : 'marketing' });
        }}
      />
    );
  }

  // 2. Public DineOS Website (Hotel Login & Admin-Approved Hotel Registration)
  if (route.view === 'marketing') {
    return (
      <MarketingSite
        isAuthenticated={isAnyAuthenticated}
        isSuperAdmin={isSuperAdmin}
        onOpenDashboard={() => {
          navigate(isSuperAdmin ? '/super-admin' : '/owner-dashboard');
        }}
        onOpenOwnerLogin={() => navigate('/owner-login')}
        onOpenRegisterHotel={() => navigate('/register-hotel')}
        onOpenRegistrationStatus={() => navigate('/registration-status')}
        onOpenSuperAdminLogin={() => navigate('/super-admin-login')}
        onOpenDemoMenu={(slug, tokenId) => navigateToQrMenu(slug, tokenId)}
      />
    );
  }

  // Loading auth state (never block server-authenticated Hotel Owner or Super Admin sessions on Firebase authReady)
  if (!authReady && !isHotelOwnerAuthenticated && !isSuperAdmin) {
    return (
      <div className="min-h-screen bg-[#FBF7F0] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#6B1D2A] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-stone-600">Loading DineOS workspace...</p>
        </div>
      </div>
    );
  }

  // Strict portal auth guards for /super-admin and /owner-dashboard
  if (portalMode === 'super_admin' && !isSuperAdmin) {
    return <SuperAdminLoginPage />;
  }

  if (portalMode === 'hotel_owner' && !isAnyAuthenticated) {
    return <HotelOwnerLoginPage />;
  }

  // Auth Guard for generic /dashboard
  if (!isAnyAuthenticated) {
    return (
      <div className="min-h-screen bg-[#141110] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#FBF7F0] border border-[#E5D9C5] rounded-2xl p-8 text-center space-y-5 shadow-2xl">
          <div className="w-12 h-12 rounded-xl bg-[#141110] text-[#C6A15B] flex items-center justify-center mx-auto">
            <Store className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#141110]">
              Sign in to DineOS
            </h1>
            <p className="text-sm text-stone-600 mt-1">
              Select your portal to access your isolated restaurant dashboard or platform console.
            </p>
          </div>
          {authError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
              {authError}
            </p>
          )}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => navigate('/owner-login')}
              className="w-full py-2.5 text-sm font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#521520] transition-colors"
            >
              Hotel Login
            </button>
            <button
              type="button"
              onClick={() => navigate('/super-admin-login')}
              className="w-full py-2.5 text-sm font-semibold border border-[#D8CBB6] text-[#141110] bg-white rounded-lg hover:bg-[#F5EDE0] transition-colors"
            >
              Super Admin Login
            </button>
          </div>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-xs font-medium text-stone-500 hover:text-[#141110]"
          >
            Back to DineOS Website
          </button>
        </div>
      </div>
    );
  }

  // 3. Super-Admin-only Firestore Restaurant Wizard (no public self-signup)
  if (route.view === 'onboarding' && isSuperAdmin) {
    return (
      <RestaurantOnboarding
        initialPlanId={route.planId}
        onBack={() => setRoute({ view: 'dashboard' })}
        onComplete={(tenantId) => {
          setActiveTenantId(tenantId);
          setSection('overview');
          setRoute({ view: 'dashboard' });
        }}
        onOpenMenu={(slug, tokenId) => navigateToQrMenu(slug, tokenId)}
      />
    );
  }

  // 4. Authenticated Multi-Tenant SaaS Dashboard Shell
  const allNavItems: {
    id: DashboardSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
    badge?: number;
  }[] = [
    {
      id: 'super_admin',
      label: t.navSuperAdmin,
      icon: ShieldCheck,
      visible: isSuperAdmin && activeViewRole === 'super_admin',
    },
    {
      id: 'overview',
      label: t.navOverview,
      icon: LayoutDashboard,
      visible: canAccessModule(activeViewRole, 'owner_dashboard'),
    },
    {
      id: 'orders',
      label: t.navOrders,
      icon: Receipt,
      visible: canAccessModule(activeViewRole, 'billing'),
      badge: tenantData.orders.filter((o) => o.status === 'Pending').length,
    },
    {
      id: 'kds',
      label: t.navKds,
      icon: ChefHat,
      visible: canAccessModule(activeViewRole, 'kds'),
      badge: tenantData.orders.filter((o) => ['Pending', 'Accepted', 'Preparing'].includes(o.status))
        .length,
    },
    {
      id: 'waiter',
      label: t.navWaiter,
      icon: BellRing,
      visible: canAccessModule(activeViewRole, 'waiter_panel'),
      badge: tenantData.waiterCalls.filter((c) => c.status !== 'Resolved').length,
    },
    {
      id: 'menu',
      label: t.navMenu,
      icon: UtensilsCrossed,
      visible: canAccessModule(activeViewRole, 'menu_management'),
    },
    {
      id: 'tables',
      label: t.navTables,
      icon: LayoutGrid,
      visible: canAccessModule(activeViewRole, 'table_management'),
    },
    {
      id: 'reports',
      label: t.navReports,
      icon: BarChart3,
      visible: canAccessModule(activeViewRole, 'reports'),
    },
    {
      id: 'staff',
      label: t.navStaff,
      icon: Users,
      visible: canAccessModule(activeViewRole, 'staff_management'),
    },
    {
      id: 'reviews',
      label: t.navReviews,
      icon: Star,
      visible: canAccessModule(activeViewRole, 'reviews'),
    },
    {
      id: 'subscription',
      label: t.navSubscription,
      icon: CreditCard,
      visible: canAccessModule(activeViewRole, 'settings'),
    },
    {
      id: 'settings',
      label: t.navSettings,
      icon: Settings,
      visible: canAccessModule(activeViewRole, 'settings'),
    },
  ];
  const effectiveOwnerSubscription = tenantData.subscription ?? hotelSessionSubscription;
  const ownerAccessDecision =
    !isSuperAdmin && activeRestaurant && (!tenantData.loading || Boolean(effectiveOwnerSubscription))
      ? evaluateHotelOwnerAccess(
          activeRestaurant.status,
          effectiveOwnerSubscription,
          activeRestaurant.rejectionReason
        )
      : null;
  const isOwnerSubscriptionLocked = Boolean(ownerAccessDecision && !ownerAccessDecision.allowed);

  // When a hotel subscription is expired or locked, disable ALL paid dashboard navigation modules
  const navItems = isOwnerSubscriptionLocked
    ? allNavItems.filter((item) => item.id === 'subscription')
    : allNavItems.filter((item) => item.visible);

  const availableRoleViews: UserRole[] = isSuperAdmin
    ? ['super_admin', 'hotel_owner', 'manager', 'waiter', 'kitchen_staff']
    : isOwnerRole(effectiveRole) || effectiveRole === 'manager'
    ? [effectiveRole, 'waiter', 'kitchen_staff']
    : [effectiveRole];

  const firstTableToken = tenantData.tables[0]?.qrTokenId;
  const accountIdentifier = isHotelOwnerAuthenticated
    ? hotelSession?.loginId || activeRestaurant?.loginId || 'Hotel Owner'
    : superAdminSession?.email || firebaseUser?.email || 'Super Admin';

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-white/10 flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="text-left"
        >
          <span className="font-display text-2xl font-semibold text-[#FBF7F0] tracking-tight block leading-none">
            Dine<span className="text-[#C6A15B]">OS</span>
          </span>
          <span className="text-[11px] text-[#B7AA99] mt-0.5 block">
            Smart Restaurant Management
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden text-stone-400 hover:text-white p-1"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Tenant Identity / Switcher (Strict single-hotel lock for Hotel Owners; Super Admin can inspect hotels) */}
      <div className="px-4 py-4 border-b border-white/10 space-y-2.5">
        <label className="text-[10px] font-semibold uppercase tracking-wider text-[#B7AA99] flex items-center gap-1.5">
          <Building2 className="w-3.5 h-3.5 text-[#C6A15B]" />
          {isHotelOwnerAuthenticated && !isSuperAdmin ? 'Assigned Hotel' : 'Active Hotel Tenant'}
        </label>

        {isHotelOwnerAuthenticated && !isSuperAdmin ? (
          <div className="px-3 py-2.5 rounded-lg bg-[#221C19] border border-white/10">
            <p className="text-xs font-semibold text-[#FBF7F0] truncate">
              {activeRestaurant?.name || hotelSession?.hotelName}
            </p>
            <p className="text-[11px] font-mono text-[#C6A15B] mt-0.5">
              {hotelSession?.loginId}
            </p>
          </div>
        ) : restaurants.length > 0 ? (
          <select
            value={activeTenantId || ''}
            onChange={(e) => setActiveTenantId(e.target.value)}
            className="w-full px-2.5 py-2 text-xs font-medium bg-[#221C19] text-[#FBF7F0] border border-white/15 rounded-lg"
          >
            {restaurants.map((r) => (
              <option key={r.tenantId} value={r.tenantId}>
                {r.name} ({r.planId})
              </option>
            ))}
          </select>
        ) : (
          <p className="text-xs text-[#B7AA99]">
            Manage hotels in Super Admin → Hotel Management.
          </p>
        )}

        {availableRoleViews.length > 1 && (
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-wider text-[#B7AA99] block mb-1">
              Workspace Role View
            </label>
            <select
              value={activeViewRole}
              onChange={(e) => setActiveViewRole(e.target.value as UserRole)}
              className="w-full px-2.5 py-1.5 text-xs bg-[#1C1715] text-[#F5EDE0] border border-white/10 rounded-lg"
            >
              {availableRoleViews.map((role) => (
                <option key={role} value={role}>
                  {formatRoleLabel(role)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                active
                  ? 'bg-[#6B1D2A] text-[#FBF7F0]'
                  : 'text-[#D6C9B8] hover:bg-white/5 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="font-mono text-[11px] font-bold text-[#C6A15B] tabular-nums">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer Actions */}
      <div className="p-4 border-t border-white/10 space-y-2">
        {isSuperAdmin && (
          <button
            type="button"
            onClick={() => {
              setActiveViewRole('super_admin');
              setSection('super_admin');
              setMobileNavOpen(false);
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium bg-[#6B1D2A]/80 hover:bg-[#6B1D2A] text-[#FBF7F0] rounded-lg transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Hotel Management
          </button>
        )}

        {isHotelOwnerAuthenticated && (
          <button
            type="button"
            onClick={() => {
              setPasswordFeedback(null);
              setChangePasswordOpen(true);
              setMobileNavOpen(false);
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium bg-white/10 hover:bg-white/15 text-[#F5EDE0] rounded-lg transition-colors"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#C6A15B]" />
            Change Password
          </button>
        )}

        <div className="flex items-center justify-between pt-2 text-xs text-[#B7AA99]">
          <span className="truncate max-w-[165px]" title={accountIdentifier}>
            {accountIdentifier}
          </span>
          <button
            type="button"
            onClick={() => {
              void logout().then(() => navigate('/'));
            }}
            className="p-1.5 text-[#B7AA99] hover:text-white rounded"
            title={t.signOut}
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8F5F0] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 bg-[#141110] text-white shrink-0 sticky top-0 h-screen no-print">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-72 bg-[#141110] text-white h-full shadow-2xl">
            {renderSidebarContent()}
          </div>
          <button
            type="button"
            aria-label="Close navigation"
            className="flex-1 bg-stone-950/60"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Contextual Top Bar */}
        <header className="h-16 bg-white border-b border-stone-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 text-stone-700 hover:bg-stone-100 rounded-lg"
              aria-label="Open menu"
            >
              <MenuIcon className="w-5 h-5" />
            </button>
            <div className="truncate">
              <span className="text-xs font-semibold text-[#141110]">
                {section === 'super_admin'
                  ? 'DineOS Super Admin Console'
                  : activeRestaurant?.name || 'DineOS Workspace'}
              </span>
              {activeRestaurant && section !== 'super_admin' && (
                <span className="text-xs text-stone-500 hidden sm:inline">
                  {' '}
                  · {(activeRestaurant.planId || 'starter').toUpperCase()}
                  {activeRestaurant.loginId ? ` · ${activeRestaurant.loginId}` : ''}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="inline-flex items-center gap-1 border border-stone-200 rounded-lg px-2 py-1 text-xs text-stone-700 bg-white">
              <Globe className="w-3.5 h-3.5 text-stone-400" />
              <select
                value={locale}
                onChange={(e) => setLocale(e.target.value as SupportedLocale)}
                className="bg-transparent focus:outline-none text-xs font-medium"
                aria-label="Select Language"
              >
                {(Object.keys(LOCALE_LABELS) as SupportedLocale[]).map((loc) => (
                  <option key={loc} value={loc}>
                    {LOCALE_LABELS[loc]}
                  </option>
                ))}
              </select>
            </div>

            {activeRestaurant && !isOwnerSubscriptionLocked && (
              <button
                type="button"
                onClick={() => navigateToQrMenu(activeRestaurant.slug, firstTableToken)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-[#E5D9C5] bg-[#FBF7F0] text-[#6B1D2A] rounded-lg hover:bg-[#F5EDE0] whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Live QR Menu
              </button>
            )}
          </div>
        </header>

        {/* First-Login Temporary Password Reminder Banner */}
        {isHotelOwnerAuthenticated && hotelSession?.mustChangePassword && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-2 text-xs text-amber-950">
              <KeyRound className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                You signed in with an initial temporary password assigned by the DineOS Super Admin. Please set your own private password now.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setPasswordFeedback(null);
                setChangePasswordOpen(true);
              }}
              className="px-3 py-1.5 text-xs font-semibold bg-[#6B1D2A] text-white rounded-md hover:bg-[#521520] whitespace-nowrap"
            >
              Change Password Now
            </button>
          </div>
        )}

        {/* Active 5-Day Free Demo Status Banner (Trial Start, Trial Expiry & Remaining Days) */}
        {section !== 'super_admin' &&
          tenantData.subscription &&
          tenantData.subscription.status === 'trial' &&
          calculateRemainingDays(tenantData.subscription.expiryDateIso) > 0 && (
            <div className="bg-[#1C1715] text-[#FBF7F0] border-b border-[#C6A15B]/30 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs no-print">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#E5C784]">
                  <Clock className="w-3.5 h-3.5" />
                  5-Day Free Demo Active
                </span>
                <span className="text-[#D6C7B2]">
                  Trial Start:{' '}
                  <strong className="text-white">
                    {formatIstDate(tenantData.subscription.startDateIso)}
                  </strong>
                </span>
                <span className="text-[#D6C7B2]">
                  Trial Expiry:{' '}
                  <strong className="text-white">
                    {formatIstDate(tenantData.subscription.expiryDateIso)}
                  </strong>
                </span>
                <span className="px-2 py-0.5 bg-[#6B1D2A] text-[#FBF7F0] rounded font-semibold tabular-nums">
                  {calculateRemainingDays(tenantData.subscription.expiryDateIso)} day(s) remaining
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSection('subscription')}
                className="text-[#E5C784] hover:text-white font-semibold underline underline-offset-4 whitespace-nowrap"
              >
                View Renewal Plans
              </button>
            </div>
          )}

        {/* Active Module Body */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {section === 'super_admin' && isSuperAdmin ? (
            <SuperAdminConsole
              onOpenOnboarding={() => setRoute({ view: 'onboarding' })}
              onInspectTenant={(tenantId) => {
                setActiveTenantId(tenantId);
                setActiveViewRole('hotel_owner');
                setSection('overview');
              }}
              onOpenDemoMenu={(slug, tokenId) => navigateToQrMenu(slug, tokenId)}
            />
          ) : !activeRestaurant ? (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 max-w-xl mx-auto text-center space-y-4 mt-8">
              <div className="w-12 h-12 rounded-xl bg-[#F5EDE0] text-[#6B1D2A] flex items-center justify-center mx-auto">
                <Store className="w-6 h-6" />
              </div>
              <h2 className="font-display text-2xl font-semibold text-[#141110]">
                No Hotel Assigned to This Account
              </h2>
              <p className="text-sm text-stone-600 leading-relaxed">
                Hotel accounts on DineOS are provisioned exclusively by the Platform Super Admin. Contact your DineOS administrator to receive your Unique Hotel Login ID and password.
              </p>
              <button
                type="button"
                onClick={() => navigate('/owner-login')}
                className="px-5 py-2.5 text-sm font-semibold bg-[#6B1D2A] text-white rounded-lg hover:bg-[#521520]"
              >
                Go to Hotel Login
              </button>
            </div>
          ) : tenantData.loading ? (
            <div className="py-16 text-center text-sm text-stone-500">
              Syncing live isolated data for {activeRestaurant.name}...
            </div>
          ) : isOwnerSubscriptionLocked && ownerAccessDecision ? (
            <div className="space-y-6 max-w-4xl mx-auto mt-4">
              <div className="bg-white border border-amber-200 rounded-2xl p-6 md:p-8 shadow-sm space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                      <ShieldAlert className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
                        Hotel Dashboard Access Restricted
                      </p>
                      <h2 className="font-display text-2xl font-semibold text-[#141110] mt-0.5">
                        {ownerAccessDecision.title}
                      </h2>
                      <p className="text-sm text-stone-600 mt-1 max-w-2xl leading-relaxed">
                        {ownerAccessDecision.message}
                      </p>
                    </div>
                  </div>
                  <StatusText
                    status={
                      ownerAccessDecision.reasonCode === 'expired'
                        ? 'expired'
                        : activeRestaurant.status
                    }
                  />
                </div>

                <div className="grid sm:grid-cols-4 gap-3 pt-3 border-t border-stone-100 text-xs">
                  <div>
                    <span className="text-stone-500">Hotel Name</span>
                    <p className="font-semibold text-stone-900 mt-0.5">{activeRestaurant.name}</p>
                  </div>
                  <div>
                    <span className="text-stone-500">Hotel Login ID</span>
                    <p className="font-mono font-semibold text-[#6B1D2A] mt-0.5">
                      {activeRestaurant.loginId || `/${activeRestaurant.slug}`}
                    </p>
                  </div>
                  <div>
                    <span className="text-stone-500">Selected Plan</span>
                    <p className="font-semibold text-stone-900 mt-0.5">
                      {tenantData.subscription?.planName ||
                        getPlanDefinition(activeRestaurant.planId).name}
                    </p>
                  </div>
                  <div>
                    <span className="text-stone-500">Subscription Expiry</span>
                    <p className="font-mono font-medium text-red-700 mt-0.5">
                      {tenantData.subscription
                        ? formatIstDate(tenantData.subscription.expiryDateIso)
                        : 'Expired / Inactive'}
                    </p>
                  </div>
                </div>

                <ExpiredSubscriptionRenewalForm
                  restaurant={activeRestaurant}
                  subscription={tenantData.subscription}
                  hotelSessionToken={tenantData.isApiBacked ? hotelSessionToken : null}
                  onRenewSubmitted={tenantData.refresh}
                  onFallbackRegister={() => navigate('/register-hotel')}
                />
              </div>
            </div>
          ) : section === 'overview' ? (
            <OwnerOverviewAndReports
              restaurant={activeRestaurant}
              orders={tenantData.orders}
              tables={tenantData.tables}
              subscription={tenantData.subscription}
              payments={tenantData.payments}
              mode="overview"
              onNavigateSection={(sec) => setSection(sec as DashboardSection)}
              hotelSessionToken={tenantData.isApiBacked ? hotelSessionToken : null}
            />
          ) : section === 'reports' ? (
            <OwnerOverviewAndReports
              restaurant={activeRestaurant}
              orders={tenantData.orders}
              tables={tenantData.tables}
              subscription={tenantData.subscription}
              payments={tenantData.payments}
              mode="reports"
              onNavigateSection={(sec) => setSection(sec as DashboardSection)}
              hotelSessionToken={tenantData.isApiBacked ? hotelSessionToken : null}
            />
          ) : section === 'menu' ? (
            <MenuManagement
              restaurant={activeRestaurant}
              categories={tenantData.categories}
              menuItems={tenantData.menuItems}
              hotelSessionToken={tenantData.isApiBacked ? hotelSessionToken : null}
              onRefresh={tenantData.refresh}
            />
          ) : section === 'tables' ? (
            <TableAndQrManagement
              restaurant={activeRestaurant}
              tables={tenantData.tables}
              orders={tenantData.orders}
              staff={tenantData.staff}
              onOpenMenu={(slug, tokenId) => navigateToQrMenu(slug, tokenId)}
              onNavigateOrders={() => setSection('orders')}
              hotelSessionToken={tenantData.isApiBacked ? hotelSessionToken : null}
              onRefresh={tenantData.refresh}
            />
          ) : section === 'orders' ? (
            <OrdersAndBilling
              restaurant={activeRestaurant}
              settings={tenantData.settings}
              orders={tenantData.orders}
              bills={tenantData.bills}
              tables={tenantData.tables}
              menuItems={tenantData.menuItems}
              hotelSessionToken={tenantData.isApiBacked ? hotelSessionToken : null}
              onRefresh={tenantData.refresh}
            />
          ) : section === 'kds' ? (
            <KitchenDisplaySystem
              restaurant={activeRestaurant}
              orders={tenantData.orders}
              onUpgradeClick={() => setSection('subscription')}
              hotelSessionToken={tenantData.isApiBacked ? hotelSessionToken : null}
              onRefresh={tenantData.refresh}
              dataLoading={tenantData.loading}
            />
          ) : section === 'waiter' ? (
            <WaiterPanel
              restaurant={activeRestaurant}
              tables={tenantData.tables}
              orders={tenantData.orders}
              waiterCalls={tenantData.waiterCalls}
              onOpenOrders={() => setSection('orders')}
              onUpgradeClick={() => setSection('subscription')}
              hotelSessionToken={tenantData.isApiBacked ? hotelSessionToken : null}
              onRefresh={tenantData.refresh}
              dataLoading={tenantData.loading}
            />
          ) : (
            <StaffReviewsSettings
              section={
                section === 'staff' ||
                section === 'reviews' ||
                section === 'settings' ||
                section === 'subscription'
                  ? section
                  : 'settings'
              }
              restaurant={activeRestaurant}
              settings={tenantData.settings}
              tables={tenantData.tables}
              staff={tenantData.staff}
              reviews={tenantData.reviews}
              payments={tenantData.payments}
              subscription={tenantData.subscription}
              supportTickets={tenantData.supportTickets}
              hotelSessionToken={tenantData.isApiBacked ? hotelSessionToken : null}
              onRefresh={tenantData.refresh}
              onOpenChangePassword={
                isHotelOwnerAuthenticated
                  ? () => {
                      setPasswordFeedback(null);
                      setChangePasswordOpen(true);
                    }
                  : undefined
              }
            />
          )}
        </main>
      </div>

      {/* Change Hotel Owner Password Modal */}
      {changePasswordOpen && isHotelOwnerAuthenticated && (
        <div className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-stone-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl font-semibold text-[#141110]">
                Change Hotel Password
              </h3>
              <button
                type="button"
                onClick={() => setChangePasswordOpen(false)}
                className="p-1 text-stone-400 hover:text-stone-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-stone-600">
              Update the password for Login ID{' '}
              <strong className="font-mono text-[#6B1D2A]">{hotelSession?.loginId}</strong>.
            </p>
            {passwordFeedback && (
              <div
                className={`p-3 rounded-lg text-xs border ${
                  passwordFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                {passwordFeedback.text}
              </div>
            )}
            <form onSubmit={handlePasswordChangeSubmit} className="space-y-3.5">
              <div>
                <label className="text-xs font-semibold text-stone-700 block mb-1">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currentPasswordDraft}
                  onChange={(e) => setCurrentPasswordDraft(e.target.value)}
                  placeholder="Enter current or temporary password"
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-stone-700 block mb-1">
                  New Password (min 8 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPasswordDraft}
                  onChange={(e) => setNewPasswordDraft(e.target.value)}
                  placeholder="Enter new strong password"
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-stone-700 block mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPasswordDraft}
                  onChange={(e) => setConfirmPasswordDraft(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setChangePasswordOpen(false)}
                  className="px-4 py-2 text-xs font-semibold border border-stone-300 rounded-lg text-stone-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={changingPassword}
                  className="px-4 py-2 text-xs font-semibold bg-[#6B1D2A] text-white rounded-lg hover:bg-[#521520] disabled:opacity-60"
                >
                  {changingPassword ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function resolveRouterBasename(): string | undefined {
  const rawBase = (import.meta.env.BASE_URL || '/').trim();
  if (!rawBase || rawBase === '/' || rawBase === './') {
    return undefined;
  }
  const normalized = rawBase.replace(/\/+$/, '');
  return normalized || undefined;
}

export default function App() {
  const routerBasename = resolveRouterBasename();

  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter basename={routerBasename}>
          <Routes>
            <Route
              path="/menu/:restaurantSlug/:tableToken"
              element={<PublicMenuRouteView />}
            />
            <Route
              path="/menu/:restaurantSlug"
              element={<PublicMenuRouteView />}
            />
            <Route path="/menu" element={<PublicMenuRouteView />} />
            <Route path="/register-hotel" element={<HotelRegistrationPage />} />
            <Route path="/registration-status" element={<HotelRegistrationStatusPage />} />
            <Route path="/super-admin-login" element={<SuperAdminLoginPage />} />
            <Route path="/super-admin-recovery" element={<SuperAdminRecoveryPage />} />
            <Route
              path="/super-admin"
              element={
                <DineOsWorkspace
                  key="portal-super-admin"
                  initialView="dashboard"
                  portalMode="super_admin"
                />
              }
            />
            <Route path="/owner-login" element={<HotelOwnerLoginPage />} />
            <Route
              path="/owner-dashboard"
              element={
                <DineOsWorkspace
                  key="portal-owner-dashboard"
                  initialView="dashboard"
                  portalMode="hotel_owner"
                />
              }
            />
            <Route
              path="/dashboard"
              element={<DineOsWorkspace key="portal-dashboard" initialView="dashboard" />}
            />
            <Route path="*" element={<DineOsWorkspace key="portal-marketing" />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
