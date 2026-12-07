import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  formatInr,
  formatIstDate,
  generateHotelLoginId,
  parseSubscriptionExpiryMs,
  PLAN_DEFINITIONS,
} from '../../lib/domainLogic';
import {
  FOOD_TYPE_OPTIONS,
  formatRestaurantFoodTypeLabel,
} from '../../lib/indianMenuLibrary';
import { isApprovedLegacyDemoTenantId } from '../../lib/seedData';
import type {
  BusinessType,
  DiningTable,
  MenuItem,
  OrderRecord,
  PlanId,
  Restaurant,
  RestaurantFoodType,
  RestaurantStatus,
  SubscriptionRecord,
} from '../../types/domain';
import { StatusText } from '../common/UiPrimitives';

interface AdminHotelSummary {
  hotel: Restaurant;
  loginId: string | null;
  mustChangePassword: boolean;
  lastLoginAtIso?: string;
  subscription: SubscriptionRecord | null;
  latestSubscriptionPaymentStatus?: string;
  renewalHistory?: Array<{
    id: string;
    planId?: string;
    planName?: string;
    amountInr: number;
    status: string;
    gatewayReference?: string;
    createdAtIso?: string;
    approvedAtIso?: string;
    rejectionReason?: string;
  }>;
  totalOrders: number;
  completedOrders: number;
  pendingOrders: number;
  totalSalesInr: number;
  todaySalesInr: number;
  menuItemsCount: number;
  tablesCount: number;
}

interface PasswordResetRequest {
  id: string;
  loginId: string;
  tenantId?: string;
  hotelName?: string;
  contactNote?: string;
  status: 'pending' | 'resolved';
  requestedAtIso: string;
}

interface AdminOverviewResponse {
  totalRegisteredHotels: number;
  activeHotels: number;
  suspendedHotels: number;
  totalOrdersAcrossPlatform: number;
  overallPlatformSalesInr: number;
  hotels: AdminHotelSummary[];
  pendingResetRequests: PasswordResetRequest[];
}

interface IsolatedHotelReport {
  restaurant: Restaurant;
  subscription: SubscriptionRecord | null;
  menuItems: MenuItem[];
  tables: DiningTable[];
  orders: OrderRecord[];
  loginId: string | null;
  lastLoginAtIso?: string;
  summary: {
    totalOrders: number;
    completedOrders: number;
    pendingOrders: number;
    totalSalesInr: number;
    todaySalesInr: number;
    paidOrdersCount: number;
  };
}

interface HotelManagementPanelProps {
  legacyFirestoreHotels: Restaurant[];
  onRefreshTrigger?: () => void;
}

const BUSINESS_TYPES: BusinessType[] = [
  'Hotel',
  'Restaurant',
  'Cafe',
  'Food Outlet',
  'Cloud Kitchen',
  'QSR',
];

function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysDateStr(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

function generateTempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#$';
  let out = 'Dine';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function HotelManagementPanel({ legacyFirestoreHotels }: HotelManagementPanelProps) {
  const { isSuperAdmin, getSuperAdminAuthToken } = useAuth();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'trial' | 'expired' | 'suspended'>('all');
  const [expandedRenewalTenantId, setExpandedRenewalTenantId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Add New Hotel Modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newHotel, setNewHotel] = useState({
    name: '',
    ownerName: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    businessType: 'Hotel' as BusinessType,
    foodType: 'both' as RestaurantFoodType,
    planId: 'professional' as PlanId,
    subscriptionStartDate: todayDateStr(),
    subscriptionExpiryDate: addDaysDateStr(30),
    status: 'active' as RestaurantStatus,
    tempPassword: generateTempPassword(),
    customLoginId: '',
  });
  const [createdCredentials, setCreatedCredentials] = useState<{
    hotelName: string;
    loginId: string;
    tempPassword: string;
    slug: string;
  } | null>(null);

  // Edit Hotel Modal
  const [editingHotel, setEditingHotel] = useState<AdminHotelSummary | null>(null);
  const [editDraft, setEditDraft] = useState({
    name: '',
    ownerName: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    businessType: 'Hotel' as BusinessType,
    foodType: 'both' as RestaurantFoodType,
    planId: 'professional' as PlanId,
    subscriptionStartDate: todayDateStr(),
    subscriptionExpiryDate: addDaysDateStr(30),
    status: 'active' as RestaurantStatus,
  });

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<{
    tenantId: string;
    hotelName: string;
    loginId: string | null;
  } | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState('');

  // Migrate / Assign Login ID Modal for existing legacy Firestore hotels
  const [migrateTarget, setMigrateTarget] = useState<Restaurant | null>(null);
  const [migratePassword, setMigratePassword] = useState('');
  const [migrateLoginId, setMigrateLoginId] = useState('');

  // Delete Hotel Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<{ tenantId: string; hotelName: string } | null>(
    null
  );
  const [deleteConfirmName, setDeleteConfirmName] = useState('');

  // Individual Isolated Hotel Report Modal
  const [reportLoading, setReportLoading] = useState(false);
  const [isolatedReport, setIsolatedReport] = useState<IsolatedHotelReport | null>(null);

  const authHeaders = useCallback(async () => {
    if (!isSuperAdmin) throw new Error('Super Admin sign-in required.');
    const token = await getSuperAdminAuthToken();
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
  }, [isSuperAdmin, getSuperAdminAuthToken]);

  const loadOverview = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/admin/overview', { headers });
      const data = (await res.json()) as AdminOverviewResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to load DineOS hotel registry.');
      setOverview(data);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to fetch Hotel Management data.',
      });
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, authHeaders]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const copyText = (text: string, tag: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(tag);
    window.setTimeout(() => setCopiedId(null), 2000);
  };

  // Detect genuine existing Firestore hotels not yet assigned a Login ID (strictly excluding auto-seeded demo records)
  const unmigratedLegacyHotels = useMemo(() => {
    const managedIds = new Set((overview?.hotels || []).map((h) => h.hotel.tenantId));
    return legacyFirestoreHotels.filter(
      (r) => !managedIds.has(r.tenantId) && r.isDemo !== true && !isApprovedLegacyDemoTenantId(r.tenantId)
    );
  }, [overview, legacyFirestoreHotels]);

  const filteredHotels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    return (overview?.hotels || []).filter((row) => {
      const isSubExpired =
        row.subscription?.status === 'expired' ||
        (row.subscription?.expiryDateIso
          ? parseSubscriptionExpiryMs(row.subscription.expiryDateIso) <= now
          : false);
      if (statusFilter === 'expired') {
        if (!isSubExpired) return false;
      } else if (statusFilter !== 'all' && row.hotel.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.hotel.name.toLowerCase().includes(q) ||
        (row.loginId || '').toLowerCase().includes(q) ||
        row.hotel.city.toLowerCase().includes(q) ||
        (row.hotel.ownerName || '').toLowerCase().includes(q) ||
        (row.hotel.email || '').toLowerCase().includes(q)
      );
    });
  }, [overview, searchQuery, statusFilter]);

  const handleCreateHotel = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/admin/hotels', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...newHotel,
          customLoginId: newHotel.customLoginId.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        hotel?: Restaurant;
        loginId?: string;
        error?: string;
      };
      if (!res.ok || !data.hotel || !data.loginId) {
        throw new Error(data.error || 'Failed to create hotel account.');
      }

      setCreatedCredentials({
        hotelName: data.hotel.name,
        loginId: data.loginId,
        tempPassword: newHotel.tempPassword,
        slug: data.hotel.slug,
      });
      setShowAddModal(false);
      setNewHotel({
        name: '',
        ownerName: '',
        phone: '',
        email: '',
        address: '',
        city: '',
        businessType: 'Hotel',
        foodType: 'both',
        planId: 'professional',
        subscriptionStartDate: todayDateStr(),
        subscriptionExpiryDate: addDaysDateStr(30),
        status: 'active',
        tempPassword: generateTempPassword(),
        customLoginId: '',
      });
      await loadOverview();
      setBanner({
        type: 'success',
        text: `Hotel "${data.hotel.name}" created successfully with Unique Login ID ${data.loginId}. Ready-made draft menu seeded for ${formatRestaurantFoodTypeLabel(data.hotel.foodType)}.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to create hotel.',
      });
    } finally {
      setBusy(false);
    }
  };

  const openEditModal = (row: AdminHotelSummary) => {
    setEditingHotel(row);
    setEditDraft({
      name: row.hotel.name,
      ownerName: row.hotel.ownerName || '',
      phone: row.hotel.phone,
      email: row.hotel.email || '',
      address: row.hotel.address,
      city: row.hotel.city,
      businessType: row.hotel.businessType,
      foodType: row.hotel.foodType || 'both',
      planId: row.hotel.planId,
      subscriptionStartDate: (row.subscription?.startDateIso || todayDateStr()).slice(0, 10),
      subscriptionExpiryDate: (row.subscription?.expiryDateIso || addDaysDateStr(30)).slice(0, 10),
      status: row.hotel.status,
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHotel) return;
    setBusy(true);
    setBanner(null);
    try {
      const headers = await authHeaders();
      const res = await fetch(`/api/admin/hotels/${encodeURIComponent(editingHotel.hotel.tenantId)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(editDraft),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not update hotel details.');
      setEditingHotel(null);
      await loadOverview();
      setBanner({ type: 'success', text: `Updated hotel details for ${editDraft.name}.` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update hotel.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStatus = async (row: AdminHotelSummary) => {
    const nextStatus: RestaurantStatus = row.hotel.status === 'suspended' ? 'active' : 'suspended';
    setBusy(true);
    setBanner(null);
    try {
      const headers = await authHeaders();
      const res = await fetch(`/api/admin/hotels/${encodeURIComponent(row.hotel.tenantId)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not update status.');
      await loadOverview();
      setBanner({
        type: 'success',
        text: `${row.hotel.name} is now ${nextStatus === 'active' ? 'Active' : 'Suspended'}.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Status update failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setBusy(true);
    setBanner(null);
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/admin/hotels/${encodeURIComponent(resetTarget.tenantId)}/reset-password`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ newTempPassword: resetPasswordInput.trim() }),
        }
      );
      const data = (await res.json()) as { loginId?: string; hotelName?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Password reset failed.');
      setCreatedCredentials({
        hotelName: data.hotelName || resetTarget.hotelName,
        loginId: data.loginId || resetTarget.loginId || '',
        tempPassword: resetPasswordInput.trim(),
        slug: '',
      });
      setResetTarget(null);
      setResetPasswordInput('');
      await loadOverview();
      setBanner({
        type: 'success',
        text: `Temporary password reset for ${resetTarget.hotelName}. Owner will be prompted to set a personal password on next login.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Password reset failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAssignLegacyLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!migrateTarget) return;
    setBusy(true);
    setBanner(null);
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/admin/hotels/${encodeURIComponent(migrateTarget.tenantId)}/assign-login`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: migrateTarget.name,
            slug: migrateTarget.slug,
            ownerName: migrateTarget.ownerName || 'Hotel Owner',
            phone: migrateTarget.phone,
            email: migrateTarget.email || 'owner@dineos.in',
            address: migrateTarget.address,
            city: migrateTarget.city,
            businessType: migrateTarget.businessType,
            planId: migrateTarget.planId,
            status: migrateTarget.status,
            tempPassword: migratePassword.trim(),
            customLoginId: migrateLoginId.trim() || undefined,
          }),
        }
      );
      const data = (await res.json()) as { hotel?: Restaurant; loginId?: string; error?: string };
      if (!res.ok || !data.loginId) throw new Error(data.error || 'Migration failed.');
      setCreatedCredentials({
        hotelName: migrateTarget.name,
        loginId: data.loginId,
        tempPassword: migratePassword.trim(),
        slug: migrateTarget.slug,
      });
      setMigrateTarget(null);
      setMigratePassword('');
      setMigrateLoginId('');
      await loadOverview();
      setBanner({
        type: 'success',
        text: `Assigned Unique Login ID ${data.loginId} to existing hotel "${migrateTarget.name}".`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not assign Login ID.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteHotel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget) return;
    setBusy(true);
    setBanner(null);
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/admin/hotels/${encodeURIComponent(deleteTarget.tenantId)}`,
        {
          method: 'DELETE',
          headers,
          body: JSON.stringify({ confirmHotelName: deleteConfirmName.trim() }),
        }
      );
      const data = (await res.json()) as { deletedHotelName?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not delete hotel.');
      setDeleteTarget(null);
      setDeleteConfirmName('');
      await loadOverview();
      setBanner({
        type: 'success',
        text: `Permanently deleted hotel "${data.deletedHotelName}" and all of its isolated records.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Delete hotel failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleInspectHotelReport = async (tenantId: string) => {
    setReportLoading(true);
    setBanner(null);
    try {
      const headers = await authHeaders();
      const res = await fetch(`/api/admin/hotels/${encodeURIComponent(tenantId)}/report`, {
        headers,
      });
      const data = (await res.json()) as IsolatedHotelReport & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not load isolated hotel report.');
      setIsolatedReport(data);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to inspect hotel sales report.',
      });
    } finally {
      setReportLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Primary Action */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#6B1D2A]">
            Super Admin · Provisioning &amp; Isolation
          </p>
          <h2 className="font-display text-3xl font-semibold text-[#1C1715]">
            Hotel Management
          </h2>
          <p className="text-sm text-stone-600 mt-0.5">
            Add hotels, generate unique Login IDs, manage temporary passwords, activate or suspend accounts, and inspect isolated hotel sales.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-stone-700 bg-white border border-stone-200 rounded-lg hover:bg-stone-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setNewHotel((prev) => ({
                ...prev,
                tempPassword: generateTempPassword(),
                subscriptionStartDate: todayDateStr(),
                subscriptionExpiryDate: addDaysDateStr(30),
              }));
              setShowAddModal(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] transition-colors"
          >
            <Plus className="w-4 h-4 text-[#E5C784]" />
            Add New Hotel
          </button>
        </div>
      </div>

      {/* Platform KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-stone-200 rounded-xl p-4">
          <p className="text-xs text-stone-500">Total Registered Hotels</p>
          <p className="font-display text-3xl font-semibold text-[#1C1715] tabular-nums mt-1">
            {(overview?.totalRegisteredHotels || 0) + unmigratedLegacyHotels.length}
          </p>
        </div>
        <div className="bg-white border border-stone-200 rounded-xl p-4">
          <p className="text-xs text-stone-500">Active Hotels</p>
          <p className="font-display text-3xl font-semibold text-emerald-700 tabular-nums mt-1">
            {overview?.activeHotels ?? 0}
          </p>
        </div>
        <div className="bg-white border border-stone-200 rounded-xl p-4">
          <p className="text-xs text-stone-500">Suspended Hotels</p>
          <p className="font-display text-3xl font-semibold text-red-700 tabular-nums mt-1">
            {overview?.suspendedHotels ?? 0}
          </p>
        </div>
        <div className="bg-white border border-stone-200 rounded-xl p-4">
          <p className="text-xs text-stone-500">Total Platform Orders</p>
          <p className="font-display text-3xl font-semibold text-[#1C1715] tabular-nums mt-1">
            {overview?.totalOrdersAcrossPlatform ?? 0}
          </p>
        </div>
        <div className="bg-white border border-stone-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <p className="text-xs text-stone-500">Overall Platform Sales</p>
          <p className="font-display text-3xl font-semibold text-[#6B1D2A] tabular-nums mt-1">
            {formatInr(overview?.overallPlatformSalesInr ?? 0)}
          </p>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Newly Created / Reset Hotel Credentials Card with One-Click Copy */}
      {createdCredentials && (
        <div className="bg-[#1C1715] text-[#FBF7F0] border border-[#C6A15B]/40 rounded-2xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#C6A15B]">
                Hotel Credentials Ready — Share Securely with Hotel Owner
              </p>
              <h3 className="font-display text-2xl font-semibold">
                {createdCredentials.hotelName}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setCreatedCredentials(null)}
              className="p-1 text-stone-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="bg-[#141110] border border-white/10 rounded-xl p-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] text-stone-400">Unique Hotel Login ID</p>
                <p className="font-mono text-lg font-semibold text-[#E5C784] mt-0.5">
                  {createdCredentials.loginId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => copyText(createdCredentials.loginId, 'created-id')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#C6A15B] text-[#141110] rounded-lg hover:bg-[#D8B774]"
              >
                {copiedId === 'created-id' ? (
                  <>
                    <Check className="w-3.5 h-3.5" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> Copy ID
                  </>
                )}
              </button>
            </div>
            <div className="bg-[#141110] border border-white/10 rounded-xl p-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] text-stone-400">Temporary Password (Changeable on First Login)</p>
                <p className="font-mono text-lg font-semibold text-white mt-0.5">
                  {createdCredentials.tempPassword}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  copyText(
                    `DineOS Hotel Login\nHotel: ${createdCredentials.hotelName}\nLogin ID: ${createdCredentials.loginId}\nTemporary Password: ${createdCredentials.tempPassword}`,
                    'created-all'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#FBF7F0] border border-white/20 rounded-lg hover:bg-white/10"
              >
                {copiedId === 'created-all' ? (
                  <>
                    <Check className="w-3.5 h-3.5" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> Copy All
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pending Admin-Assisted Password Reset Requests */}
      {overview && overview.pendingResetRequests.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-amber-900 font-semibold text-sm">
            <KeyRound className="w-4 h-4" />
            Pending Hotel Password Reset Requests ({overview.pendingResetRequests.length})
          </div>
          <div className="divide-y divide-amber-200/70">
            {overview.pendingResetRequests.map((req) => (
              <div
                key={req.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-amber-950">{req.loginId}</span>
                  {req.hotelName && <span className="text-amber-800 ml-2">· {req.hotelName}</span>}
                  {req.contactNote && (
                    <span className="text-amber-700 ml-2">· Note: {req.contactNote}</span>
                  )}
                  <span className="text-amber-700 ml-2">
                    · {formatIstDate(req.requestedAtIso)}
                  </span>
                </div>
                {req.tenantId && (
                  <button
                    type="button"
                    onClick={() => {
                      setResetTarget({
                        tenantId: req.tenantId!,
                        hotelName: req.hotelName || req.loginId,
                        loginId: req.loginId,
                      });
                      setResetPasswordInput(generateTempPassword());
                    }}
                    className="px-3 py-1.5 text-xs font-semibold bg-[#6B1D2A] text-white rounded-lg hover:bg-[#7F2433]"
                  >
                    Set New Temp Password
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Legacy Existing Production Hotels Migration Banner */}
      {unmigratedLegacyHotels.length > 0 && (
        <div className="bg-white border border-[#C6A15B]/50 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-[#1C1715] font-semibold text-sm">
            <Building2 className="w-4 h-4 text-[#6B1D2A]" />
            Existing Production Hotels Ready for Unique Login ID Assignment (
            {unmigratedLegacyHotels.length})
          </div>
          <p className="text-xs text-stone-600">
            Preserve existing QR menus and assign a Unique Login ID &amp; temporary password so these hotels can sign in via the DineOS Hotel Login portal.
          </p>
          <div className="divide-y divide-stone-100">
            {unmigratedLegacyHotels.map((rest) => (
              <div
                key={rest.tenantId}
                className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-semibold text-[#1C1715]">{rest.name}</span>
                  <span className="text-stone-500 ml-2">
                    · {rest.city} · /{rest.slug}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMigrateTarget(rest);
                    setMigrateLoginId(generateHotelLoginId(rest.name));
                    setMigratePassword(generateTempPassword());
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#1C1715] text-[#FBF7F0] rounded-lg hover:bg-[#29221F]"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#C6A15B]" />
                  Assign Login ID &amp; Password
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by hotel name, Login ID, city, or owner..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-stone-200 rounded-lg focus:outline-none focus:border-[#6B1D2A]"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-stone-100 rounded-lg text-xs">
          {(['all', 'active', 'trial', 'expired', 'suspended'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1.5 rounded-md font-medium capitalize transition-colors ${
                statusFilter === status
                  ? 'bg-white text-[#1C1715] shadow-sm'
                  : 'text-stone-600 hover:text-[#1C1715]'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {/* Hotels Directory Table */}
      <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-stone-50 border-b border-stone-200 text-stone-600">
              <tr>
                <th className="py-3 px-4 font-semibold">Hotel &amp; Registration</th>
                <th className="py-3 px-4 font-semibold">Hotel / Login ID</th>
                <th className="py-3 px-4 font-semibold">Plan, Payment &amp; Expiry</th>
                <th className="py-3 px-4 font-semibold">Performance</th>
                <th className="py-3 px-4 font-semibold">Account Status</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {loading && !overview ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-stone-500">
                    Loading DineOS hotel registry...
                  </td>
                </tr>
              ) : filteredHotels.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-stone-500">
                    No hotels provisioned yet. Click <span className="font-semibold">Add New Hotel</span> to create your first isolated hotel account.
                  </td>
                </tr>
              ) : (
                filteredHotels.map((row) => {
                  const registrationDate = row.hotel.createdAt || row.hotel.approvedAtIso;
                  const paymentStatusLabel = row.latestSubscriptionPaymentStatus
                    ? row.latestSubscriptionPaymentStatus.replace(/_/g, ' ')
                    : row.subscription?.isTrial || row.subscription?.status === 'trial'
                    ? 'Free Trial'
                    : row.subscription?.status === 'pending_verification'
                    ? 'Pending Verification'
                    : 'Manual / Active';
                  return (
                  <tr key={row.hotel.tenantId} className="hover:bg-stone-50/70">
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-[#1C1715] text-sm">{row.hotel.name}</p>
                      <p className="text-stone-500">
                        {row.hotel.ownerName || 'Owner'} · {row.hotel.city} ·{' '}
                        {formatRestaurantFoodTypeLabel(row.hotel.foodType)} · {row.hotel.phone}
                      </p>
                      <p className="text-[11px] font-mono text-stone-500 mt-0.5">
                        Registered: {registrationDate ? formatIstDate(registrationDate) : 'N/A'}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      {row.loginId ? (
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#6B1D2A]">
                            {row.loginId}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(row.loginId!, row.hotel.tenantId)}
                            title="Copy Login ID"
                            className="p-1 text-stone-400 hover:text-[#1C1715]"
                          >
                            {copiedId === row.hotel.tenantId ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ) : (
                        <span className="text-stone-400">Not assigned</span>
                      )}
                      <p className="text-[10.5px] font-mono text-stone-400 mt-0.5 truncate max-w-[190px]" title={row.hotel.tenantId}>
                        ID: {row.hotel.tenantId}
                      </p>
                      {row.mustChangePassword && (
                        <p className="text-[11px] text-amber-700 mt-0.5">Temp password active</p>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-[#1C1715]">
                        {row.subscription?.planName || row.hotel.planId}
                      </p>
                      <p className="text-stone-500 font-mono text-[11px]">
                        Act:{' '}
                        {row.subscription?.startDateIso
                          ? formatIstDate(row.subscription.startDateIso)
                          : 'N/A'}
                      </p>
                      <p
                        className={`font-mono text-[11px] ${
                          row.subscription?.status === 'expired' ||
                          (row.subscription?.expiryDateIso &&
                            parseSubscriptionExpiryMs(row.subscription.expiryDateIso) <= Date.now())
                            ? 'text-red-700 font-semibold'
                            : 'text-stone-500'
                        }`}
                      >
                        Exp:{' '}
                        {row.subscription
                          ? formatIstDate(row.subscription.expiryDateIso)
                          : 'N/A'}
                      </p>
                      <p className="text-[11px] text-stone-600 mt-0.5">
                        Payment:{' '}
                        <span className="font-semibold capitalize">{paymentStatusLabel}</span>
                      </p>
                      {row.renewalHistory && row.renewalHistory.length > 0 && (
                        <div className="mt-1">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRenewalTenantId((prev) =>
                                prev === row.hotel.tenantId ? null : row.hotel.tenantId
                              )
                            }
                            className="text-[11px] font-semibold text-[#6B1D2A] hover:underline"
                          >
                            {expandedRenewalTenantId === row.hotel.tenantId
                              ? 'Hide Renewal History'
                              : `Renewal History (${row.renewalHistory.length})`}
                          </button>
                          {expandedRenewalTenantId === row.hotel.tenantId && (
                            <div className="mt-1.5 p-2 rounded-lg bg-stone-50 border border-stone-200 space-y-1 text-[10.5px]">
                              {row.renewalHistory.slice(0, 5).map((rh) => (
                                <div key={rh.id} className="flex items-center justify-between gap-2">
                                  <span className="truncate text-stone-700">
                                    {rh.planName || rh.planId} · {formatInr(rh.amountInr)}
                                    {rh.gatewayReference ? ` (${rh.gatewayReference})` : ''}
                                  </span>
                                  <span className="font-semibold capitalize text-stone-900 shrink-0">
                                    {rh.status.replace(/_/g, ' ')}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 tabular-nums">
                      <p className="font-semibold text-[#1C1715]">
                        {formatInr(row.totalSalesInr)}
                      </p>
                      <p className="text-stone-500">
                        {row.totalOrders} orders · {row.tablesCount} tables · {row.menuItemsCount}{' '}
                        items
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusText
                        status={
                          row.hotel.status === 'suspended'
                            ? 'suspended'
                            : row.subscription?.status === 'expired' ||
                              (row.subscription?.expiryDateIso &&
                                Date.parse(row.subscription.expiryDateIso) <= Date.now())
                            ? 'expired'
                            : row.hotel.status
                        }
                      />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center justify-end gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => void handleInspectHotelReport(row.hotel.tenantId)}
                          title="View Isolated Hotel Sales & Report"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-[#1C1715] bg-stone-100 rounded-md hover:bg-stone-200"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Report
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(row)}
                          title="Edit Hotel Details"
                          className="p-1.5 text-stone-600 hover:text-[#1C1715] hover:bg-stone-100 rounded-md"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget({
                              tenantId: row.hotel.tenantId,
                              hotelName: row.hotel.name,
                              loginId: row.loginId,
                            });
                            setResetPasswordInput(generateTempPassword());
                          }}
                          title="Set / Reset Password"
                          className="p-1.5 text-stone-600 hover:text-[#6B1D2A] hover:bg-stone-100 rounded-md"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleStatus(row)}
                          title={
                            row.hotel.status === 'suspended'
                              ? 'Activate Hotel Account'
                              : 'Suspend Hotel Account'
                          }
                          className={`p-1.5 rounded-md ${
                            row.hotel.status === 'suspended'
                              ? 'text-emerald-700 hover:bg-emerald-50'
                              : 'text-amber-700 hover:bg-amber-50'
                          }`}
                        >
                          {row.hotel.status === 'suspended' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <Ban className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteTarget({
                              tenantId: row.hotel.tenantId,
                              hotelName: row.hotel.name,
                            });
                            setDeleteConfirmName('');
                          }}
                          title="Delete Hotel Account"
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      {/* ADD NEW HOTEL MODAL — Mobile-First Scrollable Dialog with Sticky Header & Footer */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-hotel-modal-title"
        >
          <form
            onSubmit={(e) => void handleCreateHotel(e)}
            className="bg-white border border-stone-200 rounded-t-2xl sm:rounded-2xl max-w-2xl w-full max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            {/* Sticky Modal Header */}
            <div className="shrink-0 px-4 sm:px-7 py-4 border-b border-stone-200 bg-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#6B1D2A]">Super Admin Provisioning</p>
                <h3
                  id="add-hotel-modal-title"
                  className="font-display text-xl sm:text-2xl font-semibold text-[#1C1715] truncate"
                >
                  Add New Hotel
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close Add New Hotel dialog"
                className="shrink-0 p-2 text-stone-500 hover:text-stone-800 rounded-lg hover:bg-stone-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Independently Scrollable Form Body */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-7 py-4 sm:py-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4 text-xs">
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Hotel Name *</label>
                  <input
                    type="text"
                    required
                    value={newHotel.name}
                    onChange={(e) => setNewHotel({ ...newHotel, name: e.target.value })}
                    placeholder="e.g. Royal Maratha Palace"
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Owner Name *</label>
                  <input
                    type="text"
                    required
                    value={newHotel.ownerName}
                    onChange={(e) => setNewHotel({ ...newHotel, ownerName: e.target.value })}
                    placeholder="e.g. Rajesh Deshmukh"
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Mobile Number *</label>
                  <input
                    type="tel"
                    required
                    value={newHotel.phone}
                    onChange={(e) => setNewHotel({ ...newHotel, phone: e.target.value })}
                    placeholder="+91 98220 00000"
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    value={newHotel.email}
                    onChange={(e) => setNewHotel({ ...newHotel, email: e.target.value })}
                    placeholder="owner@hotel.in"
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <label className="block font-medium text-stone-700 mb-1">
                    Complete Hotel Address *
                  </label>
                  <input
                    type="text"
                    required
                    value={newHotel.address}
                    onChange={(e) => setNewHotel({ ...newHotel, address: e.target.value })}
                    placeholder="Building, Street, Landmark"
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">City *</label>
                  <input
                    type="text"
                    required
                    value={newHotel.city}
                    onChange={(e) => setNewHotel({ ...newHotel, city: e.target.value })}
                    placeholder="e.g. Pune"
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Business Type</label>
                  <select
                    value={newHotel.businessType}
                    onChange={(e) =>
                      setNewHotel({ ...newHotel, businessType: e.target.value as BusinessType })
                    }
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg bg-white"
                  >
                    {BUSINESS_TYPES.map((bt) => (
                      <option key={bt} value={bt}>
                        {bt}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <label className="block font-medium text-stone-700 mb-1">
                    Restaurant Food Type * (Seeds Matching Draft Menu)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {FOOD_TYPE_OPTIONS.map((opt) => {
                      const active = newHotel.foodType === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setNewHotel({ ...newHotel, foodType: opt.id })}
                          className={`flex items-center gap-2.5 p-2 rounded-lg border text-left transition-colors ${
                            active
                              ? 'border-[#6B1D2A] bg-[#6B1D2A]/5 ring-1 ring-[#6B1D2A]'
                              : 'border-stone-200 bg-white hover:border-stone-300'
                          }`}
                        >
                          <img
                            src={opt.imageUrl}
                            alt={opt.label}
                            className="w-11 h-9 rounded object-cover shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold text-[#1C1715] text-xs truncate">
                              {opt.label}
                            </p>
                            <p className="text-[10px] text-stone-500 truncate">
                              {opt.menuSummary}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Subscription Plan *</label>
                  <select
                    value={newHotel.planId}
                    onChange={(e) => setNewHotel({ ...newHotel, planId: e.target.value as PlanId })}
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg bg-white"
                  >
                    {Object.values(PLAN_DEFINITIONS).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatInr(p.monthlyPriceInr)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Account Status *</label>
                  <select
                    value={newHotel.status}
                    onChange={(e) =>
                      setNewHotel({ ...newHotel, status: e.target.value as RestaurantStatus })
                    }
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="trial">Trial (5 Days Free Demo)</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">
                    Subscription Start Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={newHotel.subscriptionStartDate}
                    onChange={(e) =>
                      setNewHotel({ ...newHotel, subscriptionStartDate: e.target.value })
                    }
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">
                    Subscription Expiry Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={newHotel.subscriptionExpiryDate}
                    onChange={(e) =>
                      setNewHotel({ ...newHotel, subscriptionExpiryDate: e.target.value })
                    }
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">
                    Unique Login ID (Auto if blank)
                  </label>
                  <div className="flex items-stretch gap-2 min-w-0">
                    <input
                      type="text"
                      value={newHotel.customLoginId}
                      onChange={(e) =>
                        setNewHotel({ ...newHotel, customLoginId: e.target.value.toUpperCase() })
                      }
                      placeholder="Auto: DOS-XXXX-1234"
                      className="flex-1 min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg font-mono uppercase"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setNewHotel({
                          ...newHotel,
                          customLoginId: generateHotelLoginId(newHotel.name || 'DineOS'),
                        })
                      }
                      className="shrink-0 px-3 py-2.5 sm:py-2 text-xs font-medium text-[#6B1D2A] border border-stone-300 rounded-lg hover:bg-stone-50 whitespace-nowrap"
                    >
                      Generate
                    </button>
                  </div>
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">
                    Initial Temporary Password (min 8 chars) *
                  </label>
                  <div className="flex items-stretch gap-2 min-w-0">
                    <input
                      type="text"
                      required
                      minLength={8}
                      value={newHotel.tempPassword}
                      onChange={(e) => setNewHotel({ ...newHotel, tempPassword: e.target.value })}
                      className="flex-1 min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg font-mono"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setNewHotel({ ...newHotel, tempPassword: generateTempPassword() })
                      }
                      className="shrink-0 px-3 py-2.5 sm:py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-lg hover:bg-stone-50 whitespace-nowrap"
                    >
                      Random
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Sticky Modal Footer — Always Accessible on Mobile, Tablet & Desktop */}
            <div className="shrink-0 px-4 sm:px-7 py-3.5 sm:py-4 border-t border-stone-200 bg-[#FBF7F0] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="w-full sm:w-auto px-5 py-2.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] disabled:opacity-60"
              >
                {busy ? 'Creating Isolated Hotel...' : 'Save & Generate Login ID'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT HOTEL MODAL */}
      {editingHotel && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSaveEdit(e)}
            className="bg-white border border-stone-200 rounded-t-2xl sm:rounded-2xl max-w-2xl w-full max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 px-4 sm:px-7 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
              <h3 className="font-display text-xl sm:text-2xl font-semibold text-[#1C1715] truncate">
                Edit Hotel — {editingHotel.hotel.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditingHotel(null)}
                className="shrink-0 p-2 text-stone-500 hover:text-stone-800 rounded-lg hover:bg-stone-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-7 py-4 sm:py-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4 text-xs">
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Hotel Name</label>
                  <input
                    type="text"
                    required
                    value={editDraft.name}
                    onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Owner Name</label>
                  <input
                    type="text"
                    required
                    value={editDraft.ownerName}
                    onChange={(e) => setEditDraft({ ...editDraft, ownerName: e.target.value })}
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Mobile Number</label>
                  <input
                    type="tel"
                    required
                    value={editDraft.phone}
                    onChange={(e) => setEditDraft({ ...editDraft, phone: e.target.value })}
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={editDraft.email}
                    onChange={(e) => setEditDraft({ ...editDraft, email: e.target.value })}
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <label className="block font-medium text-stone-700 mb-1">Address</label>
                  <input
                    type="text"
                    required
                    value={editDraft.address}
                    onChange={(e) => setEditDraft({ ...editDraft, address: e.target.value })}
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">City</label>
                  <input
                    type="text"
                    required
                    value={editDraft.city}
                    onChange={(e) => setEditDraft({ ...editDraft, city: e.target.value })}
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Account Status</label>
                  <select
                    value={editDraft.status}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, status: e.target.value as RestaurantStatus })
                    }
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="trial">Trial</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <label className="block font-medium text-stone-700 mb-1">
                    Restaurant Food Type
                  </label>
                  <select
                    value={editDraft.foodType}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, foodType: e.target.value as RestaurantFoodType })
                    }
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg bg-white"
                  >
                    {FOOD_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label} — {opt.menuSummary}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Subscription Plan</label>
                  <select
                    value={editDraft.planId}
                    onChange={(e) => setEditDraft({ ...editDraft, planId: e.target.value as PlanId })}
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg bg-white"
                  >
                    {Object.values(PLAN_DEFINITIONS).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatInr(p.monthlyPriceInr)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Expiry Date</label>
                  <input
                    type="date"
                    required
                    value={editDraft.subscriptionExpiryDate}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, subscriptionExpiryDate: e.target.value })
                    }
                    className="w-full min-w-0 px-3 py-2.5 sm:py-2 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>
              </div>
            </div>
            <div className="shrink-0 px-4 sm:px-7 py-3.5 sm:py-4 border-t border-stone-200 bg-[#FBF7F0] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setEditingHotel(null)}
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="w-full sm:w-auto px-5 py-2.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] disabled:opacity-60"
              >
                Save Hotel Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RESET PASSWORD MODAL */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleResetPassword(e)}
            className="bg-white border border-stone-200 rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
              <h3 className="font-display text-xl sm:text-2xl font-semibold text-[#1C1715]">
                Reset Hotel Password
              </h3>
              <button type="button" onClick={() => setResetTarget(null)} className="p-1.5">
                <X className="w-4 h-4 text-stone-500" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
              <p className="text-xs text-stone-600">
                Setting a new temporary password for{' '}
                <span className="font-semibold text-[#1C1715]">{resetTarget.hotelName}</span> (
                <span className="font-mono">{resetTarget.loginId}</span>).
              </p>
              <div className="min-w-0">
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  New Temporary Password (min 8 chars)
                </label>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={resetPasswordInput}
                  onChange={(e) => setResetPasswordInput(e.target.value)}
                  className="w-full min-w-0 px-3 py-2.5 text-sm font-mono border border-stone-300 rounded-lg"
                />
              </div>
            </div>
            <div className="shrink-0 px-5 py-3.5 border-t border-stone-200 bg-[#FBF7F0] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="w-full sm:w-auto px-3.5 py-2.5 sm:py-2 text-xs text-stone-700 bg-white border border-stone-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 text-xs font-semibold bg-[#6B1D2A] text-white rounded-lg hover:bg-[#7F2433]"
              >
                Save New Password
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ASSIGN LOGIN ID TO EXISTING FIRESTORE HOTEL MODAL */}
      {migrateTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleAssignLegacyLogin(e)}
            className="bg-white border border-stone-200 rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
              <h3 className="font-display text-xl sm:text-2xl font-semibold text-[#1C1715]">
                Assign Login ID
              </h3>
              <button type="button" onClick={() => setMigrateTarget(null)} className="p-1.5">
                <X className="w-4 h-4 text-stone-500" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
              <p className="text-xs text-stone-600">
                Migrating <span className="font-semibold text-[#1C1715]">{migrateTarget.name}</span>{' '}
                while preserving its existing tenant ID and QR menu links.
              </p>
              <div className="space-y-3 text-xs">
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">Unique Login ID</label>
                  <input
                    type="text"
                    required
                    value={migrateLoginId}
                    onChange={(e) => setMigrateLoginId(e.target.value.toUpperCase())}
                    className="w-full min-w-0 px-3 py-2.5 text-sm sm:text-xs font-mono uppercase border border-stone-300 rounded-lg"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block font-medium text-stone-700 mb-1">
                    Initial Temporary Password
                  </label>
                  <input
                    type="text"
                    required
                    minLength={8}
                    value={migratePassword}
                    onChange={(e) => setMigratePassword(e.target.value)}
                    className="w-full min-w-0 px-3 py-2.5 text-sm sm:text-xs font-mono border border-stone-300 rounded-lg"
                  />
                </div>
              </div>
            </div>
            <div className="shrink-0 px-5 py-3.5 border-t border-stone-200 bg-[#FBF7F0] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setMigrateTarget(null)}
                className="w-full sm:w-auto px-3.5 py-2.5 sm:py-2 text-xs text-stone-700 bg-white border border-stone-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 text-xs font-semibold bg-[#6B1D2A] text-white rounded-lg"
              >
                Assign Login ID
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DELETE HOTEL CONFIRMATION MODAL */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleDeleteHotel(e)}
            className="bg-white border border-red-200 rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 px-5 py-4 border-b border-red-100 flex items-center gap-2 text-red-700 font-semibold text-sm">
              <ShieldAlert className="w-5 h-5 shrink-0" />
              Confirm Permanent Hotel Deletion
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
              <p className="text-xs text-stone-600 leading-relaxed">
                This will permanently remove{' '}
                <span className="font-semibold text-[#1C1715]">{deleteTarget.hotelName}</span>, its
                Login ID credentials, menu items, tables, QR tokens, orders, and sales records. Type{' '}
                <span className="font-mono font-semibold text-red-700">{deleteTarget.hotelName}</span>{' '}
                below to confirm.
              </p>
              <input
                type="text"
                required
                value={deleteConfirmName}
                onChange={(e) => setDeleteConfirmName(e.target.value)}
                placeholder={`Type "${deleteTarget.hotelName}"`}
                className="w-full min-w-0 px-3 py-2.5 text-sm border border-red-300 rounded-lg"
              />
            </div>
            <div className="shrink-0 px-5 py-3.5 border-t border-stone-200 bg-[#FBF7F0] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="w-full sm:w-auto px-3.5 py-2.5 sm:py-2 text-xs text-stone-700 bg-white border border-stone-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  busy ||
                  deleteConfirmName.trim().toLowerCase() !==
                    deleteTarget.hotelName.trim().toLowerCase()
                }
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 text-xs font-semibold bg-red-700 text-white rounded-lg hover:bg-red-800 disabled:opacity-50"
              >
                Delete Hotel Permanently
              </button>
            </div>
          </form>
        </div>
      )}

      {/* INDIVIDUAL ISOLATED HOTEL REPORT MODAL */}
      {(reportLoading || isolatedReport) && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-stone-200 rounded-t-2xl sm:rounded-2xl max-w-3xl w-full max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl">
            {reportLoading && !isolatedReport ? (
              <p className="text-sm text-stone-500 text-center py-10 px-6">
                Loading isolated hotel sales report...
              </p>
            ) : (
              isolatedReport && (
                <>
                  <div className="shrink-0 px-4 sm:px-7 py-4 border-b border-stone-200 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#6B1D2A]">
                        Isolated Hotel Report · Login ID: {isolatedReport.loginId || 'N/A'}
                      </p>
                      <h3 className="font-display text-2xl sm:text-3xl font-semibold text-[#1C1715] truncate">
                        {isolatedReport.restaurant.name}
                      </h3>
                      <p className="text-xs text-stone-500 mt-0.5 break-words">
                        {isolatedReport.restaurant.address}, {isolatedReport.restaurant.city} ·{' '}
                        {isolatedReport.restaurant.phone}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsolatedReport(null)}
                      className="shrink-0 p-2 text-stone-500 hover:text-stone-800 rounded-lg hover:bg-stone-100"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-7 py-4 sm:py-5 space-y-5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div className="p-3.5 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                        <span className="text-stone-500">Today&apos;s Sales</span>
                        <p className="font-display text-xl sm:text-2xl font-semibold text-[#6B1D2A] tabular-nums mt-0.5">
                          {formatInr(isolatedReport.summary.todaySalesInr)}
                        </p>
                      </div>
                      <div className="p-3.5 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                        <span className="text-stone-500">Total Sales</span>
                        <p className="font-display text-xl sm:text-2xl font-semibold text-[#1C1715] tabular-nums mt-0.5">
                          {formatInr(isolatedReport.summary.totalSalesInr)}
                        </p>
                      </div>
                      <div className="p-3.5 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                        <span className="text-stone-500">Total Orders</span>
                        <p className="font-display text-xl sm:text-2xl font-semibold text-[#1C1715] tabular-nums mt-0.5">
                          {isolatedReport.summary.totalOrders}
                        </p>
                      </div>
                      <div className="p-3.5 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                        <span className="text-stone-500">Menu / Tables</span>
                        <p className="font-display text-xl sm:text-2xl font-semibold text-[#1C1715] tabular-nums mt-0.5">
                          {isolatedReport.menuItems.length} / {isolatedReport.tables.length}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                        Recent Isolated Orders ({isolatedReport.orders.length})
                      </h4>
                      {isolatedReport.orders.length === 0 ? (
                        <p className="text-xs text-stone-500 py-4 border border-dashed border-stone-200 rounded-lg text-center">
                          No orders recorded for this hotel yet.
                        </p>
                      ) : (
                        <div className="divide-y divide-stone-100 border border-stone-200 rounded-xl">
                          {isolatedReport.orders.slice(0, 15).map((ord) => (
                            <div
                              key={ord.id}
                              className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <span className="font-mono font-semibold text-[#1C1715]">
                                  {ord.orderNumber}
                                </span>
                                <span className="text-stone-500 ml-2">
                                  Table {ord.tableNumber} · {ord.customerName}
                                </span>
                              </div>
                              <div className="flex items-center gap-3 tabular-nums">
                                <StatusText status={ord.status} />
                                <span className="font-semibold text-[#1C1715]">
                                  {formatInr(ord.totalInr)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
