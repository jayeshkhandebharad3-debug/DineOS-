import React, { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Eye,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { formatInr, formatIstDate, formatIstDateTime } from '../../lib/domainLogic';
import { formatRestaurantFoodTypeLabel } from '../../lib/indianMenuLibrary';
import type { BusinessType, PlanId, RestaurantFoodType } from '../../types/domain';
import type {
  RegistrationApprovalStatus,
  RegistrationPaymentStatus,
} from '../registration/HotelRegistrationPortal';

export interface PlatformPaymentSettingsData {
  payeeName: string;
  upiId: string;
  qrImageDataUrl: string;
  paymentInstructions: string;
  updatedAtIso: string;
  updatedByEmail?: string;
}

export interface AdminRegistrationRequestItem {
  requestId: string;
  hotelName: string;
  ownerName: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  businessType: BusinessType;
  foodType?: RestaurantFoodType;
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

export interface AdminNotificationItem {
  id: string;
  type: 'new_registration' | 'payment_submitted';
  requestId: string;
  hotelName: string;
  title: string;
  message: string;
  read: boolean;
  createdAtIso: string;
}

interface AdminRegistrationsPayload {
  requests: AdminRegistrationRequestItem[];
  notifications: AdminNotificationItem[];
  unreadNotificationsCount: number;
  paymentSettings: PlatformPaymentSettingsData;
}

interface ProvisionedCredentialsModalData {
  hotelName: string;
  requestId: string;
  loginId: string;
  tempPassword: string;
  planName: string;
  startDateIso?: string;
  expiryDateIso?: string;
  isFreeDemo: boolean;
}

interface RegistrationRequestsPanelProps {
  mode: 'requests' | 'payment_settings';
  onSummaryChange?: (summary: { unreadCount: number; pendingActionCount: number }) => void;
  onHotelActivated?: () => void;
  onOpenPaymentSettings?: () => void;
}

const ALLOWED_QR_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const MAX_QR_BYTES = 2 * 1024 * 1024;

function approvalBadgeClasses(status: RegistrationApprovalStatus): string {
  switch (status) {
    case 'Active':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'Declined':
      return 'bg-red-50 text-red-800 border-red-200';
    case 'Approved – Awaiting Payment':
      return 'bg-amber-50 text-amber-900 border-amber-300';
    case 'Payment Submitted':
    case 'Payment Verification Pending':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    default:
      return 'bg-stone-100 text-stone-800 border-stone-300';
  }
}

export function RegistrationRequestsPanel({
  mode,
  onSummaryChange,
  onHotelActivated,
  onOpenPaymentSettings,
}: RegistrationRequestsPanelProps) {
  const { getSuperAdminAuthToken } = useAuth();

  const [requests, setRequests] = useState<AdminRegistrationRequestItem[]>([]);
  const [notifications, setNotifications] = useState<AdminNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [paymentSettings, setPaymentSettings] = useState<PlatformPaymentSettingsData>({
    payeeName: 'DineOS Subscriptions',
    upiId: '',
    qrImageDataUrl: '',
    paymentInstructions:
      'Scan this official DineOS Subscription Payment QR via PhonePe, Google Pay, Paytm, or BHIM, pay the exact plan amount, then upload your screenshot and UPI Transaction ID on your Registration Status page.',
    updatedAtIso: '',
  });

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'pending' | 'awaiting_payment' | 'payment_review' | 'active' | 'declined'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals
  const [viewingRequest, setViewingRequest] = useState<AdminRegistrationRequestItem | null>(null);
  const [declineTarget, setDeclineTarget] = useState<AdminRegistrationRequestItem | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [rejectPayTarget, setRejectPayTarget] = useState<AdminRegistrationRequestItem | null>(null);
  const [rejectPayReason, setRejectPayReason] = useState('');
  const [provisionedCreds, setProvisionedCreds] =
    useState<ProvisionedCredentialsModalData | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Payment settings form draft
  const [qrDraft, setQrDraft] = useState({
    payeeName: 'DineOS Subscriptions',
    upiId: '',
    qrImageDataUrl: '',
    paymentInstructions: '',
  });
  const [upiPreviewUrl, setUpiPreviewUrl] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const authFetch = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const token = await getSuperAdminAuthToken();
      if (!token) {
        throw new Error('Super Admin session token missing. Please re-sign in.');
      }
      const res = await fetch(url, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(init?.headers || {}),
        },
      });
      const data = (await res.json()) as T & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return data;
    },
    [getSuperAdminAuthToken]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await authFetch<AdminRegistrationsPayload>('/api/admin/registrations');
      setRequests(data.requests);
      setNotifications(data.notifications);
      setUnreadCount(data.unreadNotificationsCount || 0);
      setPaymentSettings(data.paymentSettings);
      setQrDraft({
        payeeName: data.paymentSettings.payeeName || 'DineOS Subscriptions',
        upiId: data.paymentSettings.upiId || '',
        qrImageDataUrl: data.paymentSettings.qrImageDataUrl || '',
        paymentInstructions: data.paymentSettings.paymentInstructions || '',
      });
      const pendingActionCount = data.requests.filter(
        (r) =>
          r.approvalStatus === 'Pending Approval' ||
          r.approvalStatus === 'Payment Verification Pending' ||
          r.approvalStatus === 'Payment Submitted'
      ).length;
      onSummaryChange?.({
        unreadCount: data.unreadNotificationsCount || 0,
        pendingActionCount,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load hotel registration requests.',
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, onSummaryChange]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Generate UPI QR preview when admin enters UPI ID without an uploaded QR image
  useEffect(() => {
    let active = true;
    if (qrDraft.qrImageDataUrl) {
      setUpiPreviewUrl('');
      return;
    }
    if (!qrDraft.upiId.trim()) {
      setUpiPreviewUrl('');
      return;
    }
    const uri = `upi://pay?pa=${encodeURIComponent(qrDraft.upiId.trim())}&pn=${encodeURIComponent(
      qrDraft.payeeName.trim() || 'DineOS Subscriptions'
    )}&cu=INR`;
    void QRCode.toDataURL(uri, { width: 240, margin: 2 }).then((url) => {
      if (active) setUpiPreviewUrl(url);
    });
    return () => {
      active = false;
    };
  }, [qrDraft.qrImageDataUrl, qrDraft.upiId, qrDraft.payeeName]);

  const copyText = (val: string, key: string) => {
    void navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleMarkNotificationsRead = async () => {
    setBusyId('mark-read');
    try {
      await authFetch('/api/admin/notifications/read', { method: 'POST' });
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not mark notifications read.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleAcceptRequest = async (reqItem: AdminRegistrationRequestItem) => {
    setBusyId(reqItem.requestId);
    setBanner(null);
    try {
      const res = await authFetch<{
        request: AdminRegistrationRequestItem;
        activated?: boolean;
        credentials?: {
          loginId: string;
          tempPassword: string;
          startDateIso?: string;
          expiryDateIso?: string;
        };
      }>(`/api/admin/registrations/${encodeURIComponent(reqItem.requestId)}/accept`, {
        method: 'POST',
        body: JSON.stringify({}),
      });

      if (res.credentials) {
        setProvisionedCreds({
          hotelName: res.request.hotelName,
          requestId: res.request.requestId,
          loginId: res.credentials.loginId,
          tempPassword: res.credentials.tempPassword,
          planName: res.request.planName,
          startDateIso: res.credentials.startDateIso || res.request.trialStartDateIso,
          expiryDateIso: res.credentials.expiryDateIso || res.request.trialExpiryDateIso,
          isFreeDemo: res.request.registrationType === 'free_demo',
        });
        setBanner({
          type: 'success',
          text: `Approved 5-Day Free Demo for ${res.request.hotelName} and generated Login ID ${res.credentials.loginId}.`,
        });
        onHotelActivated?.();
      } else {
        setBanner({
          type: 'success',
          text: `Approved ${res.request.hotelName} and sent official DineOS Payment QR to their Registration Status page.`,
        });
      }
      setViewingRequest(null);
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not accept registration request.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSendPaymentQr = async (reqItem: AdminRegistrationRequestItem) => {
    setBusyId(reqItem.requestId);
    setBanner(null);
    try {
      await authFetch(`/api/admin/registrations/${encodeURIComponent(reqItem.requestId)}/send-qr`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setBanner({
        type: 'success',
        text: `Sent official DineOS Payment QR to ${reqItem.hotelName} (${reqItem.requestId}).`,
      });
      setViewingRequest(null);
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to send Payment QR.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeclineSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!declineTarget) return;
    setBusyId(declineTarget.requestId);
    setBanner(null);
    try {
      await authFetch(
        `/api/admin/registrations/${encodeURIComponent(declineTarget.requestId)}/decline`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: declineReason.trim() }),
        }
      );
      setBanner({
        type: 'success',
        text: `Declined registration request ${declineTarget.requestId} (${declineTarget.hotelName}).`,
      });
      setDeclineTarget(null);
      setDeclineReason('');
      setViewingRequest(null);
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not decline request.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleApprovePayment = async (reqItem: AdminRegistrationRequestItem) => {
    setBusyId(reqItem.requestId);
    setBanner(null);
    try {
      const res = await authFetch<{
        request: AdminRegistrationRequestItem;
        credentials: {
          loginId: string;
          tempPassword: string;
          startDateIso?: string;
          expiryDateIso?: string;
        };
      }>(`/api/admin/registrations/${encodeURIComponent(reqItem.requestId)}/approve-payment`, {
        method: 'POST',
        body: JSON.stringify({}),
      });

      setProvisionedCreds({
        hotelName: res.request.hotelName,
        requestId: res.request.requestId,
        loginId: res.credentials.loginId,
        tempPassword: res.credentials.tempPassword,
        planName: res.request.planName,
        startDateIso: res.credentials.startDateIso || res.request.trialStartDateIso,
        expiryDateIso: res.credentials.expiryDateIso || res.request.trialExpiryDateIso,
        isFreeDemo: false,
      });
      setBanner({
        type: 'success',
        text: `Verified payment and activated ${res.request.hotelName} (${res.credentials.loginId}).`,
      });
      setViewingRequest(null);
      onHotelActivated?.();
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to approve payment.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectPaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectPayTarget) return;
    setBusyId(rejectPayTarget.requestId);
    setBanner(null);
    try {
      await authFetch(
        `/api/admin/registrations/${encodeURIComponent(rejectPayTarget.requestId)}/reject-payment`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: rejectPayReason.trim() }),
        }
      );
      setBanner({
        type: 'success',
        text: `Rejected payment proof for ${rejectPayTarget.hotelName}. Owner can re-submit valid UPI proof.`,
      });
      setRejectPayTarget(null);
      setRejectPayReason('');
      setViewingRequest(null);
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to reject payment.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleQrFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setBanner(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_QR_MIME.has(file.type.toLowerCase())) {
      setBanner({ type: 'error', text: 'Upload a PNG, JPG, or WEBP Payment QR image.' });
      e.target.value = '';
      return;
    }
    if (file.size > MAX_QR_BYTES) {
      setBanner({ type: 'error', text: 'Payment QR image must be 2 MB or smaller.' });
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setQrDraft((prev) => ({ ...prev, qrImageDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSavePaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setBanner(null);
    try {
      const res = await authFetch<{ paymentSettings: PlatformPaymentSettingsData }>(
        '/api/admin/payment-settings',
        {
          method: 'PUT',
          body: JSON.stringify({
            payeeName: qrDraft.payeeName.trim(),
            upiId: qrDraft.upiId.trim(),
            qrImageDataUrl: qrDraft.qrImageDataUrl,
            paymentInstructions: qrDraft.paymentInstructions.trim(),
          }),
        }
      );
      setPaymentSettings(res.paymentSettings);
      setBanner({
        type: 'success',
        text: 'Saved official DineOS Platform Subscription Payment QR settings.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save Payment QR settings.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((reqItem) => {
      if (statusFilter === 'pending' && reqItem.approvalStatus !== 'Pending Approval') return false;
      if (
        statusFilter === 'awaiting_payment' &&
        reqItem.approvalStatus !== 'Approved – Awaiting Payment'
      ) {
        return false;
      }
      if (
        statusFilter === 'payment_review' &&
        reqItem.approvalStatus !== 'Payment Verification Pending' &&
        reqItem.approvalStatus !== 'Payment Submitted'
      ) {
        return false;
      }
      if (statusFilter === 'active' && reqItem.approvalStatus !== 'Active') return false;
      if (statusFilter === 'declined' && reqItem.approvalStatus !== 'Declined') return false;

      if (!q) return true;
      return (
        reqItem.requestId.toLowerCase().includes(q) ||
        reqItem.hotelName.toLowerCase().includes(q) ||
        reqItem.ownerName.toLowerCase().includes(q) ||
        reqItem.email.toLowerCase().includes(q) ||
        reqItem.phone.toLowerCase().includes(q) ||
        reqItem.city.toLowerCase().includes(q)
      );
    });
  }, [requests, searchQuery, statusFilter]);

  const pendingPaidRequests = useMemo(
    () =>
      requests.filter(
        (r) =>
          r.registrationType === 'paid_subscription' &&
          r.approvalStatus !== 'Active' &&
          r.approvalStatus !== 'Declined'
      ),
    [requests]
  );

  const hasConfiguredPlatformQr = Boolean(
    paymentSettings.qrImageDataUrl?.trim() || paymentSettings.upiId?.trim()
  );

  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.read),
    [notifications]
  );

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="p-1 shrink-0">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* PAYMENT SETTINGS MODE */}
      {mode === 'payment_settings' ? (
        <div className="space-y-6">
          <div className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-7 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-stone-100">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#6B1D2A]">
                  Platform Subscription Collection QR
                </p>
                <h2 className="font-display text-2xl font-semibold text-[#1C1715] mt-0.5">
                  DineOS Payment Settings
                </h2>
                <p className="text-xs text-stone-600 mt-1">
                  Upload and manage the official DineOS subscription Payment QR shown to hotel
                  owners after you approve their paid plan registration request.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadData()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 border border-stone-300 rounded-lg hover:bg-stone-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSavePaymentSettings(e)}
              className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
            >
              <div className="lg:col-span-7 space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="min-w-0">
                    <label className="block font-medium text-stone-700 mb-1">
                      Payee / Account Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={qrDraft.payeeName}
                      onChange={(e) => setQrDraft({ ...qrDraft, payeeName: e.target.value })}
                      placeholder="e.g. DineOS Technologies"
                      className="w-full min-w-0 px-3 py-2.5 text-sm sm:text-xs border border-stone-300 rounded-lg"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block font-medium text-stone-700 mb-1">
                      Platform UPI ID
                    </label>
                    <input
                      type="text"
                      value={qrDraft.upiId}
                      onChange={(e) => setQrDraft({ ...qrDraft, upiId: e.target.value })}
                      placeholder="e.g. dineos@okaxis"
                      className="w-full min-w-0 px-3 py-2.5 text-sm sm:text-xs font-mono border border-stone-300 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-stone-700 mb-1">
                    Upload / Replace Payment QR Image (PNG, JPG, WEBP — max 2 MB)
                  </label>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#1C1715] text-[#FBF7F0] rounded-lg cursor-pointer hover:bg-[#322925]">
                      <Upload className="w-3.5 h-3.5 text-[#E5C784]" />
                      {qrDraft.qrImageDataUrl ? 'Replace Payment QR Image' : 'Upload Payment QR Image'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleQrFileUpload}
                        className="sr-only"
                      />
                    </label>
                    {qrDraft.qrImageDataUrl && (
                      <button
                        type="button"
                        onClick={() => setQrDraft((prev) => ({ ...prev, qrImageDataUrl: '' }))}
                        className="px-3 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50"
                      >
                        Remove Uploaded Image
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-stone-700 mb-1">
                    Payment Instructions Shown to Hotel Owners
                  </label>
                  <textarea
                    rows={3}
                    value={qrDraft.paymentInstructions}
                    onChange={(e) =>
                      setQrDraft({ ...qrDraft, paymentInstructions: e.target.value })
                    }
                    placeholder="Instructions for scanning QR and uploading payment screenshot + UPI Transaction ID"
                    className="w-full min-w-0 px-3 py-2.5 text-sm sm:text-xs border border-stone-300 rounded-lg"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#E5C784]" />
                    {savingSettings ? 'Saving Payment QR...' : 'Save Payment QR Settings'}
                  </button>
                  {paymentSettings.updatedAtIso && (
                    <span className="text-[11px] text-stone-500">
                      Last updated: {formatIstDateTime(paymentSettings.updatedAtIso)}
                    </span>
                  )}
                </div>
              </div>

              {/* Live QR Preview */}
              <div className="lg:col-span-5 bg-[#FBF7F0] border border-stone-200 rounded-xl p-5 flex flex-col items-center text-center space-y-3">
                <p className="text-xs font-semibold text-[#6B1D2A] flex items-center gap-1.5">
                  <QrCode className="w-4 h-4" />
                  Live Payment QR Preview
                </p>
                {qrDraft.qrImageDataUrl || upiPreviewUrl ? (
                  <img
                    src={qrDraft.qrImageDataUrl || upiPreviewUrl}
                    alt="DineOS Platform Payment QR Preview"
                    className="w-48 h-48 object-contain bg-white p-2 rounded-xl border border-stone-200"
                  />
                ) : (
                  <div className="w-48 h-48 rounded-xl border-2 border-dashed border-stone-300 flex items-center justify-center p-4 text-xs text-stone-500">
                    Upload a QR image or enter your Platform UPI ID to preview.
                  </div>
                )}
                <div className="text-xs text-stone-600 space-y-0.5">
                  <p className="font-semibold text-[#1C1715]">
                    {qrDraft.payeeName || 'DineOS Subscriptions'}
                  </p>
                  {qrDraft.upiId && <p className="font-mono text-[#6B1D2A]">{qrDraft.upiId}</p>}
                </div>
              </div>
            </form>
          </div>

          {/* Pending Paid Requests Queue inside Payment Settings */}
          <div className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-xl font-semibold text-[#1C1715]">
                  Pending Paid Registration Requests ({pendingPaidRequests.length})
                </h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  Send or resend your saved Platform Payment QR to paid hotel requests and verify
                  submitted UPI proofs.
                </p>
              </div>
            </div>

            {pendingPaidRequests.length === 0 ? (
              <p className="text-xs text-stone-500 py-6 text-center border border-dashed border-stone-200 rounded-xl">
                No pending paid subscription requests right now.
              </p>
            ) : (
              <div className="divide-y divide-stone-100 border border-stone-200 rounded-xl">
                {pendingPaidRequests.map((reqItem) => (
                  <div
                    key={reqItem.requestId}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-[#6B1D2A]">
                          {reqItem.requestId}
                        </span>
                        <span className="font-semibold text-[#1C1715]">{reqItem.hotelName}</span>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-medium border rounded ${approvalBadgeClasses(
                            reqItem.approvalStatus
                          )}`}
                        >
                          {reqItem.approvalStatus}
                        </span>
                      </div>
                      <p className="text-stone-500">
                        {reqItem.ownerName} · {reqItem.planName} ({formatInr(reqItem.amountInr)}) ·{' '}
                        {reqItem.paymentStatus}
                        {reqItem.paymentSubmission?.upiTransactionId && (
                          <span className="font-mono text-sky-800 ml-2">
                            UTR: {reqItem.paymentSubmission.upiTransactionId}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setViewingRequest(reqItem)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-700 border border-stone-300 rounded-lg hover:bg-stone-50"
                      >
                        <Eye className="w-3.5 h-3.5" /> Details
                      </button>
                      <button
                        type="button"
                        disabled={busyId === reqItem.requestId || !hasConfiguredPlatformQr}
                        onClick={() => void handleSendPaymentQr(reqItem)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#1C1715] text-[#FBF7F0] rounded-lg hover:bg-[#322925] disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5 text-[#E5C784]" />
                        {reqItem.paymentQrSentAtIso ? 'Resend QR' : 'Send Payment QR'}
                      </button>
                      {reqItem.paymentSubmission && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === reqItem.requestId}
                            onClick={() => void handleApprovePayment(reqItem)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approve Payment
                          </button>
                          <button
                            type="button"
                            disabled={busyId === reqItem.requestId}
                            onClick={() => {
                              setRejectPayTarget(reqItem);
                              setRejectPayReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* HOTEL REGISTRATION REQUESTS MODE */
        <div className="space-y-5">
          {/* Unread Super Admin Notifications Alert Strip */}
          {unreadNotifications.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                  <Bell className="w-4 h-4 text-[#6B1D2A]" />
                  {unreadCount} New Hotel Registration / Payment Notification
                  {unreadCount > 1 ? 's' : ''}
                </div>
                <button
                  type="button"
                  disabled={busyId === 'mark-read'}
                  onClick={() => void handleMarkNotificationsRead()}
                  className="px-3 py-1 text-[11px] font-semibold bg-white text-amber-950 border border-amber-300 rounded-lg hover:bg-amber-100"
                >
                  Mark All Read
                </button>
              </div>
              <div className="space-y-1.5">
                {unreadNotifications.slice(0, 4).map((note) => (
                  <div
                    key={note.id}
                    className="text-xs text-amber-900 bg-white/80 border border-amber-200/80 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-semibold">{note.title}</span> — {note.message}
                    </div>
                    <span className="text-[11px] text-amber-700 font-mono">{note.requestId}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!hasConfiguredPlatformQr && (
            <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" />
                <span>
                  Upload your DineOS Platform Payment QR or UPI ID in{' '}
                  <strong>Payment Settings</strong> before approving Paid Subscription requests.
                </span>
              </div>
              {onOpenPaymentSettings && (
                <button
                  type="button"
                  onClick={onOpenPaymentSettings}
                  className="px-3 py-1.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg"
                >
                  Open Payment Settings
                </button>
              )}
            </div>
          )}

          {/* Header & Filters */}
          <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#1C1715]">
                  Hotel Registration Requests ({requests.length})
                </h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Review incoming 5-Day Free Demo and Paid Subscription requests. No hotel is
                  activated until you approve it here.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadData()}
                className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-lg hover:bg-stone-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh Requests
              </button>
            </div>

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `All (${requests.length})` },
                    {
                      id: 'pending',
                      label: `Pending Approval (${
                        requests.filter((r) => r.approvalStatus === 'Pending Approval').length
                      })`,
                    },
                    {
                      id: 'awaiting_payment',
                      label: `Awaiting Payment (${
                        requests.filter((r) => r.approvalStatus === 'Approved – Awaiting Payment')
                          .length
                      })`,
                    },
                    {
                      id: 'payment_review',
                      label: `Payment Verification (${
                        requests.filter(
                          (r) =>
                            r.approvalStatus === 'Payment Verification Pending' ||
                            r.approvalStatus === 'Payment Submitted'
                        ).length
                      })`,
                    },
                    {
                      id: 'active',
                      label: `Active (${
                        requests.filter((r) => r.approvalStatus === 'Active').length
                      })`,
                    },
                    {
                      id: 'declined',
                      label: `Declined (${
                        requests.filter((r) => r.approvalStatus === 'Declined').length
                      })`,
                    },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      statusFilter === f.id
                        ? 'bg-[#6B1D2A] text-[#FBF7F0] border-[#6B1D2A]'
                        : 'bg-white text-stone-600 border-stone-200 hover:bg-stone-50'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full md:w-64">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search ID, hotel, owner..."
                  className="w-full pl-9 pr-3 py-2 text-xs border border-stone-300 rounded-lg"
                />
              </div>
            </div>

            {/* Responsive Table */}
            <div className="overflow-x-auto -mx-4 sm:mx-0">
              <table className="w-full text-left border-collapse min-w-[920px]">
                <thead>
                  <tr className="border-b border-stone-200 bg-[#FBF7F0] text-[11px] font-semibold uppercase tracking-wider text-stone-600">
                    <th className="py-3 px-3.5">Request ID / Date</th>
                    <th className="py-3 px-3.5">Hotel & Business Type</th>
                    <th className="py-3 px-3.5">Owner & Contact</th>
                    <th className="py-3 px-3.5">Selected Plan</th>
                    <th className="py-3 px-3.5">Payment Status</th>
                    <th className="py-3 px-3.5">Approval Status</th>
                    <th className="py-3 px-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-xs">
                  {filteredRequests.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-stone-500">
                        {loading
                          ? 'Loading registration requests...'
                          : 'No hotel registration requests match this filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredRequests.map((reqItem) => {
                      const isBusy = busyId === reqItem.requestId;
                      return (
                        <tr key={reqItem.requestId} className="hover:bg-stone-50/70 align-top">
                          <td className="py-3.5 px-3.5">
                            <p className="font-mono font-semibold text-[#6B1D2A]">
                              {reqItem.requestId}
                            </p>
                            <p className="text-[11px] text-stone-500 mt-0.5">
                              {formatIstDate(reqItem.createdAtIso)}
                            </p>
                          </td>
                          <td className="py-3.5 px-3.5">
                            <p className="font-semibold text-[#1C1715]">{reqItem.hotelName}</p>
                            <p className="text-[11px] text-stone-500 mt-0.5">
                              {reqItem.businessType} ·{' '}
                              <span className="font-medium text-[#6B1D2A]">
                                {formatRestaurantFoodTypeLabel(reqItem.foodType)}
                              </span>{' '}
                              · {reqItem.city}
                            </p>
                          </td>
                          <td className="py-3.5 px-3.5">
                            <p className="font-medium text-[#1C1715]">{reqItem.ownerName}</p>
                            <p className="text-[11px] text-stone-500">{reqItem.phone}</p>
                            <p className="text-[11px] text-stone-500">{reqItem.email}</p>
                          </td>
                          <td className="py-3.5 px-3.5">
                            <p className="font-semibold text-[#1C1715]">{reqItem.planName}</p>
                            <p className="text-[11px] text-stone-500">
                              {reqItem.registrationType === 'free_demo'
                                ? '5-Day Free Demo (₹0)'
                                : `${formatInr(reqItem.amountInr)} / mo`}
                            </p>
                          </td>
                          <td className="py-3.5 px-3.5">
                            <p className="font-medium text-stone-700">{reqItem.paymentStatus}</p>
                            {reqItem.paymentSubmission?.upiTransactionId && (
                              <p className="text-[11px] font-mono text-sky-800 mt-0.5">
                                UTR: {reqItem.paymentSubmission.upiTransactionId}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-3.5">
                            <span
                              className={`inline-block px-2 py-0.5 text-[11px] font-semibold border rounded ${approvalBadgeClasses(
                                reqItem.approvalStatus
                              )}`}
                            >
                              {reqItem.approvalStatus}
                            </span>
                            {reqItem.activatedLoginId && (
                              <p className="text-[11px] font-mono text-emerald-700 mt-1">
                                ID: {reqItem.activatedLoginId}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-3.5 text-right">
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setViewingRequest(reqItem)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-stone-700 border border-stone-300 rounded-lg hover:bg-stone-50"
                              >
                                <Eye className="w-3 h-3" /> View
                              </button>

                              {reqItem.approvalStatus === 'Pending Approval' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={
                                      isBusy ||
                                      (reqItem.registrationType === 'paid_subscription' &&
                                        !hasConfiguredPlatformQr)
                                    }
                                    onClick={() => void handleAcceptRequest(reqItem)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    {reqItem.registrationType === 'free_demo'
                                      ? 'Accept & Start Demo'
                                      : 'Accept & Send QR'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setDeclineTarget(reqItem);
                                      setDeclineReason('');
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50"
                                  >
                                    <XCircle className="w-3 h-3" /> Decline
                                  </button>
                                </>
                              )}

                              {reqItem.registrationType === 'paid_subscription' &&
                                reqItem.approvalStatus === 'Approved – Awaiting Payment' && (
                                  <button
                                    type="button"
                                    disabled={isBusy || !hasConfiguredPlatformQr}
                                    onClick={() => void handleSendPaymentQr(reqItem)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-[#1C1715] text-[#FBF7F0] rounded-lg hover:bg-[#322925] disabled:opacity-50"
                                  >
                                    <Send className="w-3 h-3 text-[#E5C784]" /> Send QR
                                  </button>
                                )}

                              {(reqItem.approvalStatus === 'Payment Verification Pending' ||
                                reqItem.approvalStatus === 'Payment Submitted') && (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleApprovePayment(reqItem)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="w-3 h-3" /> Approve Payment
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setRejectPayTarget(reqItem);
                                      setRejectPayReason('');
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50"
                                  >
                                    <XCircle className="w-3 h-3" /> Reject Payment
                                  </button>
                                </>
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

      {/* VIEW REQUEST DETAILS & PAYMENT PROOF MODAL (Mobile-Responsive Scrollable) */}
      {viewingRequest && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-stone-200 rounded-t-2xl sm:rounded-2xl max-w-2xl w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl">
            <div className="shrink-0 px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-mono font-semibold text-[#6B1D2A]">
                  {viewingRequest.requestId}
                </p>
                <h3 className="font-display text-xl sm:text-2xl font-semibold text-[#1C1715] truncate">
                  {viewingRequest.hotelName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setViewingRequest(null)}
                className="shrink-0 p-2 text-stone-500 hover:text-stone-800 rounded-lg hover:bg-stone-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 bg-[#FBF7F0] border border-stone-200 rounded-xl space-y-1">
                  <p className="text-stone-500">Owner & Contact</p>
                  <p className="font-semibold text-[#1C1715]">{viewingRequest.ownerName}</p>
                  <p className="text-stone-600">{viewingRequest.phone}</p>
                  <p className="text-stone-600 break-all">{viewingRequest.email}</p>
                </div>
                <div className="p-3.5 bg-[#FBF7F0] border border-stone-200 rounded-xl space-y-1">
                  <p className="text-stone-500">Hotel Details</p>
                  <p className="font-semibold text-[#1C1715]">
                    {viewingRequest.businessType} · {viewingRequest.city}
                  </p>
                  <p className="text-[#6B1D2A] font-medium">
                    Food Type: {formatRestaurantFoodTypeLabel(viewingRequest.foodType)}
                  </p>
                  <p className="text-stone-600">{viewingRequest.address}</p>
                </div>
                <div className="p-3.5 bg-[#FBF7F0] border border-stone-200 rounded-xl space-y-1">
                  <p className="text-stone-500">Selected Plan</p>
                  <p className="font-semibold text-[#1C1715]">{viewingRequest.planName}</p>
                  <p className="text-stone-600">
                    {viewingRequest.registrationType === 'free_demo'
                      ? `${viewingRequest.durationDays} Days Free Demo (₹0)`
                      : `${formatInr(viewingRequest.amountInr)} / ${viewingRequest.durationDays} days`}
                  </p>
                </div>
                <div className="p-3.5 bg-[#FBF7F0] border border-stone-200 rounded-xl space-y-1">
                  <p className="text-stone-500">Workflow Status</p>
                  <span
                    className={`inline-block px-2 py-0.5 text-[11px] font-semibold border rounded ${approvalBadgeClasses(
                      viewingRequest.approvalStatus
                    )}`}
                  >
                    {viewingRequest.approvalStatus}
                  </span>
                  <p className="text-stone-600 mt-1">Payment: {viewingRequest.paymentStatus}</p>
                </div>
              </div>

              {viewingRequest.paymentSubmission && (
                <div className="border border-sky-200 bg-sky-50/50 rounded-xl p-4 space-y-3">
                  <div className="flex items-center gap-2 font-semibold text-sky-900">
                    <CreditCard className="w-4 h-4" />
                    Submitted UPI Payment Proof
                  </div>
                  <p className="text-stone-700">
                    UPI Transaction ID:{' '}
                    <span className="font-mono font-bold text-[#1C1715]">
                      {viewingRequest.paymentSubmission.upiTransactionId}
                    </span>{' '}
                    · Submitted {formatIstDateTime(viewingRequest.paymentSubmission.submittedAtIso)}
                  </p>
                  {viewingRequest.paymentSubmission.screenshotDataUrl && (
                    <div className="bg-white p-2 rounded-xl border border-stone-200">
                      <img
                        src={viewingRequest.paymentSubmission.screenshotDataUrl}
                        alt="Hotel Owner Payment Proof Screenshot"
                        className="w-full max-h-80 object-contain rounded-lg"
                      />
                    </div>
                  )}
                </div>
              )}

              {viewingRequest.declineReason && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-red-800">
                  <span className="font-semibold">Decline Reason: </span>
                  {viewingRequest.declineReason}
                </div>
              )}
            </div>

            <div className="shrink-0 px-5 py-3.5 border-t border-stone-200 bg-[#FBF7F0] flex flex-wrap items-center justify-end gap-2">
              {viewingRequest.approvalStatus === 'Pending Approval' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setDeclineTarget(viewingRequest);
                      setDeclineReason('');
                    }}
                    className="px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg"
                  >
                    Decline Request
                  </button>
                  <button
                    type="button"
                    disabled={
                      busyId === viewingRequest.requestId ||
                      (viewingRequest.registrationType === 'paid_subscription' &&
                        !hasConfiguredPlatformQr)
                    }
                    onClick={() => void handleAcceptRequest(viewingRequest)}
                    className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {viewingRequest.registrationType === 'free_demo'
                      ? 'Approve & Activate 5-Day Demo'
                      : 'Approve & Send Payment QR'}
                  </button>
                </>
              )}
              {(viewingRequest.approvalStatus === 'Payment Verification Pending' ||
                viewingRequest.approvalStatus === 'Payment Submitted') && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setRejectPayTarget(viewingRequest);
                      setRejectPayReason('');
                    }}
                    className="px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg"
                  >
                    Reject Payment
                  </button>
                  <button
                    type="button"
                    disabled={busyId === viewingRequest.requestId}
                    onClick={() => void handleApprovePayment(viewingRequest)}
                    className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Verify & Approve Payment
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setViewingRequest(null)}
                className="px-3.5 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DECLINE REGISTRATION MODAL */}
      {declineTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleDeclineSubmit(e)}
            className="bg-white border border-red-200 rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 px-5 py-4 border-b border-red-100 flex items-center justify-between">
              <h3 className="font-display text-xl font-semibold text-red-800">
                Decline Registration Request
              </h3>
              <button type="button" onClick={() => setDeclineTarget(null)} className="p-1">
                <X className="w-4 h-4 text-stone-500" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3 text-xs">
              <p className="text-stone-600">
                Declining <span className="font-semibold text-[#1C1715]">{declineTarget.hotelName}</span>{' '}
                (<span className="font-mono">{declineTarget.requestId}</span>). Enter a clear reason
                shown on their status page.
              </p>
              <textarea
                required
                minLength={3}
                rows={3}
                value={declineReason}
                onChange={(e) => setDeclineReason(e.target.value)}
                placeholder="e.g. Incomplete business address or duplicate request"
                className="w-full min-w-0 px-3 py-2.5 text-sm sm:text-xs border border-stone-300 rounded-lg"
              />
            </div>
            <div className="shrink-0 px-5 py-3.5 border-t border-stone-200 bg-[#FBF7F0] flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeclineTarget(null)}
                className="w-full sm:w-auto px-3.5 py-2 text-xs text-stone-700 bg-white border border-stone-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === declineTarget.requestId}
                className="w-full sm:w-auto px-4 py-2 text-xs font-semibold bg-red-700 text-white rounded-lg hover:bg-red-800"
              >
                Confirm Decline
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REJECT PAYMENT MODAL */}
      {rejectPayTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleRejectPaymentSubmit(e)}
            className="bg-white border border-red-200 rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 px-5 py-4 border-b border-red-100 flex items-center justify-between">
              <h3 className="font-display text-xl font-semibold text-red-800">
                Reject Payment Proof
              </h3>
              <button type="button" onClick={() => setRejectPayTarget(null)} className="p-1">
                <X className="w-4 h-4 text-stone-500" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3 text-xs">
              <p className="text-stone-600">
                Rejecting payment proof for{' '}
                <span className="font-semibold text-[#1C1715]">{rejectPayTarget.hotelName}</span>.
                The owner will remain inactive and may re-upload valid payment proof.
              </p>
              <textarea
                required
                minLength={3}
                rows={3}
                value={rejectPayReason}
                onChange={(e) => setRejectPayReason(e.target.value)}
                placeholder="e.g. UPI Transaction ID does not match bank statement or amount mismatch"
                className="w-full min-w-0 px-3 py-2.5 text-sm sm:text-xs border border-stone-300 rounded-lg"
              />
            </div>
            <div className="shrink-0 px-5 py-3.5 border-t border-stone-200 bg-[#FBF7F0] flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectPayTarget(null)}
                className="w-full sm:w-auto px-3.5 py-2 text-xs text-stone-700 bg-white border border-stone-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === rejectPayTarget.requestId}
                className="w-full sm:w-auto px-4 py-2 text-xs font-semibold bg-red-700 text-white rounded-lg hover:bg-red-800"
              >
                Confirm Payment Rejection
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PROVISIONED CREDENTIALS MODAL */}
      {provisionedCreds && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#1C1715] text-[#FBF7F0] border border-[#C6A15B]/50 rounded-t-2xl sm:rounded-2xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl">
            <div className="shrink-0 px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#E5C784]">
                  {provisionedCreds.isFreeDemo
                    ? '5-Day Free Demo Activated'
                    : 'Paid Subscription Activated'}
                </p>
                <h3 className="font-display text-2xl font-semibold">
                  {provisionedCreds.hotelName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setProvisionedCreds(null)}
                className="p-1.5 text-stone-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4 text-xs">
              <p className="text-stone-300 leading-relaxed">
                Share these credentials securely with the hotel owner. They will be required to set
                a new personal password immediately on first login.
              </p>
              <div className="space-y-3">
                <div className="bg-[#141110] border border-white/10 rounded-xl p-3.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] text-stone-400">Unique Hotel Login ID</p>
                    <p className="font-mono text-lg font-semibold text-[#E5C784]">
                      {provisionedCreds.loginId}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(provisionedCreds.loginId, 'prov-id')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#C6A15B] text-[#141110] rounded-lg"
                  >
                    {copiedKey === 'prov-id' ? (
                      <>
                        <Check className="w-3.5 h-3.5" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" /> Copy
                      </>
                    )}
                  </button>
                </div>

                <div className="bg-[#141110] border border-white/10 rounded-xl p-3.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] text-stone-400">Initial Temporary Password</p>
                    <p className="font-mono text-lg font-semibold text-white">
                      {provisionedCreds.tempPassword}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(provisionedCreds.tempPassword, 'prov-pw')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#FBF7F0] border border-white/20 rounded-lg hover:bg-white/10"
                  >
                    {copiedKey === 'prov-pw' ? (
                      <>
                        <Check className="w-3.5 h-3.5" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" /> Copy
                      </>
                    )}
                  </button>
                </div>
              </div>

              {provisionedCreds.startDateIso && provisionedCreds.expiryDateIso && (
                <p className="text-stone-300">
                  Plan: <strong className="text-white">{provisionedCreds.planName}</strong> ·{' '}
                  {formatIstDate(provisionedCreds.startDateIso)} →{' '}
                  {formatIstDate(provisionedCreds.expiryDateIso)}
                </p>
              )}
            </div>
            <div className="shrink-0 px-5 py-3.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  copyText(
                    `DineOS Hotel Account Activated\nHotel: ${provisionedCreds.hotelName}\nPlan: ${provisionedCreds.planName}\nLogin ID: ${provisionedCreds.loginId}\nTemporary Password: ${provisionedCreds.tempPassword}\nLogin URL: ${window.location.origin}/owner-login`,
                    'prov-all'
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#C6A15B] text-[#141110] rounded-lg"
              >
                {copiedKey === 'prov-all' ? (
                  <>
                    <Check className="w-3.5 h-3.5" /> Copied Share Message
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> Copy Full Login Details
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setProvisionedCreds(null)}
                className="px-4 py-2 text-xs text-stone-300 border border-white/20 rounded-lg hover:bg-white/10"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
