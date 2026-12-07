import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  Eye,
  FileCheck2,
  KeyRound,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_FREE_TRIAL_DAYS,
  formatInr,
  formatIstDate,
  PLAN_DEFINITIONS,
} from '../../lib/domainLogic';
import {
  FOOD_TYPE_OPTIONS,
  formatRestaurantFoodTypeLabel,
} from '../../lib/indianMenuLibrary';
import type { BusinessType, PlanId, RestaurantFoodType } from '../../types/domain';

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

export interface PublicRegistrationStatusView {
  requestId: string;
  hotelName: string;
  ownerName: string;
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

const BUSINESS_TYPES: BusinessType[] = [
  'Hotel',
  'Restaurant',
  'Cafe',
  'Food Outlet',
  'Cloud Kitchen',
  'QSR',
];

const PAID_PLAN_IDS: PlanId[] = ['starter', 'professional', 'premium'];

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024; // 2 MB

function statusBadgeStyle(status: RegistrationApprovalStatus): string {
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

function buildUpiPaymentUri(upiId: string, payeeName: string, amountInr: number, requestId: string): string {
  const params = new URLSearchParams({
    pa: upiId.trim(),
    pn: payeeName.trim() || 'DineOS Subscriptions',
    am: String(Math.max(1, Math.round(amountInr))),
    cu: 'INR',
    tn: `DineOS ${requestId}`,
  });
  return `upi://pay?${params.toString()}`;
}

export function HotelRegistrationPage() {
  const navigate = useNavigate();

  const [hotelName, setHotelName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [businessType, setBusinessType] = useState<BusinessType>('Hotel');
  const [foodType, setFoodType] = useState<RestaurantFoodType | ''>('');
  const [registrationType, setRegistrationType] = useState<'free_demo' | 'paid_subscription'>(
    'free_demo'
  );
  const [paidPlanId, setPaidPlanId] = useState<PlanId>('professional');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [submittedResult, setSubmittedResult] = useState<{
    request: PublicRegistrationStatusView;
    verificationCode: string;
    submittedEmail: string;
  } | null>(null);

  const copyText = (value: string, key: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!foodType) {
      setError('Please select your Restaurant Food Type (Pure Veg, Non-Veg, or Both Veg & Non-Veg) so DineOS can prepare your ready-made Indian menu template.');
      return;
    }
    setSubmitting(true);

    try {
      const selectedPlanId: PlanId = registrationType === 'free_demo' ? 'free_trial' : paidPlanId;
      const res = await fetch('/api/public/registrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hotelName: hotelName.trim(),
          ownerName: ownerName.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          city: city.trim(),
          businessType,
          foodType,
          registrationType,
          planId: selectedPlanId,
        }),
      });
      const data = (await res.json()) as {
        request?: PublicRegistrationStatusView;
        verificationCode?: string;
        error?: string;
      };
      if (!res.ok || !data.request || !data.verificationCode) {
        throw new Error(data.error || 'Could not submit hotel registration request.');
      }

      setSubmittedResult({
        request: data.request,
        verificationCode: data.verificationCode,
        submittedEmail: email.trim().toLowerCase(),
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit registration request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FBF7F0] text-[#1C1715] flex flex-col overflow-x-hidden">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-[#FBF7F0]/95 backdrop-blur-md border-b border-stone-200/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <Link to="/" className="min-w-0">
            <span className="font-display text-2xl font-semibold tracking-wide text-[#1C1715]">
              Dine<span className="text-[#6B1D2A]">OS</span>
            </span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <Link
              to="/registration-status"
              className="px-3 py-1.5 text-xs font-medium text-stone-700 hover:text-[#6B1D2A] border border-stone-300 rounded-lg bg-white transition-colors"
            >
              Check Status
            </Link>
            <Link
              to="/owner-login"
              className="px-3.5 py-1.5 text-xs font-semibold bg-[#1C1715] text-[#FBF7F0] rounded-lg hover:bg-[#322925] transition-colors"
            >
              Hotel Login
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <div className="mb-6">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-600 hover:text-[#6B1D2A]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to DineOS Homepage
          </Link>
        </div>

        {submittedResult ? (
          <div className="bg-white border border-stone-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6 text-emerald-700" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  Registration Request Submitted
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1C1715] mt-0.5">
                  Thank you, {submittedResult.request.ownerName}!
                </h1>
                <p className="text-xs sm:text-sm text-stone-600 mt-1.5 leading-relaxed">
                  Your request for{' '}
                  <span className="font-semibold text-[#1C1715]">
                    {submittedResult.request.hotelName}
                  </span>{' '}
                  has been sent to the DineOS Super Admin team for verification and approval. No
                  account is activated automatically.
                </p>
              </div>
            </div>

            {/* Request ID & Verification Code Box */}
            <div className="bg-[#1C1715] text-[#FBF7F0] rounded-2xl p-5 sm:p-6 space-y-4 border border-[#C6A15B]/40">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#E5C784]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                Save These Details to Track Approval & Payment Status
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="bg-[#141110] border border-white/10 rounded-xl p-4 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] text-stone-400">Request ID</p>
                    <p className="font-mono text-base sm:text-lg font-semibold text-[#E5C784] truncate mt-0.5">
                      {submittedResult.request.requestId}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(submittedResult.request.requestId, 'req-id')}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-[#C6A15B] text-[#141110] rounded-lg hover:bg-[#D8B774]"
                  >
                    {copiedField === 'req-id' ? (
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

                <div className="bg-[#141110] border border-white/10 rounded-xl p-4 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] text-stone-400">Status Verification Code</p>
                    <p className="font-mono text-base sm:text-lg font-semibold text-white truncate mt-0.5">
                      {submittedResult.verificationCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(submittedResult.verificationCode, 'ver-code')}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#FBF7F0] border border-white/20 rounded-lg hover:bg-white/10"
                  >
                    {copiedField === 'ver-code' ? (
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
              <p className="text-[11px] text-stone-300 leading-relaxed">
                Keep your Request ID, Registered Email ({submittedResult.submittedEmail}), and
                Verification Code handy. You will need them on the Registration Status page to view
                approval status, download the Payment QR (for paid plans), upload payment proof, or
                collect your Hotel Login ID once activated.
              </p>
            </div>

            {/* Summary Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-4 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                <p className="text-stone-500">Restaurant Food Type</p>
                <p className="font-semibold text-[#1C1715] mt-1">
                  {formatRestaurantFoodTypeLabel(submittedResult.request.foodType)}
                </p>
                <p className="text-stone-500 mt-0.5">Ready-made draft menu on approval</p>
              </div>
              <div className="p-4 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                <p className="text-stone-500">Selected Plan</p>
                <p className="font-semibold text-[#1C1715] mt-1">
                  {submittedResult.request.planName}
                </p>
                <p className="text-stone-500 mt-0.5">
                  {submittedResult.request.registrationType === 'free_demo'
                    ? `${DEFAULT_FREE_TRIAL_DAYS}-Day Free Trial · ₹0`
                    : `${formatInr(submittedResult.request.amountInr)} / month`}
                </p>
              </div>
              <div className="p-4 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                <p className="text-stone-500">Approval Status</p>
                <span
                  className={`inline-block mt-1 px-2.5 py-0.5 text-[11px] font-semibold border rounded-md ${statusBadgeStyle(
                    submittedResult.request.approvalStatus
                  )}`}
                >
                  {submittedResult.request.approvalStatus}
                </span>
              </div>
              <div className="p-4 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                <p className="text-stone-500">Payment Status</p>
                <p className="font-semibold text-[#1C1715] mt-1">
                  {submittedResult.request.paymentStatus}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 border-t border-stone-100">
              <button
                type="button"
                onClick={() =>
                  navigate('/registration-status', {
                    state: {
                      requestId: submittedResult.request.requestId,
                      email: submittedResult.submittedEmail,
                      verificationCode: submittedResult.verificationCode,
                    },
                  })
                }
                className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-xl hover:bg-[#7F2433] transition-colors"
              >
                Open Registration Status Page
                <ArrowRight className="w-4 h-4 text-[#E5C784]" />
              </button>
              <Link
                to="/"
                className="inline-flex items-center justify-center px-4 py-2.5 text-xs font-medium text-stone-600 border border-stone-300 rounded-xl hover:bg-stone-50"
              >
                Return to Home
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#6B1D2A]">
                DineOS Onboarding · Admin-Verified Activation
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#1C1715] mt-1">
                Register Your Hotel on DineOS
              </h1>
              <p className="text-sm text-stone-600 mt-2 max-w-2xl leading-relaxed">
                Start with a <strong className="text-[#1C1715]">5 Days Free Demo</strong> or select
                a monthly paid subscription plan. Every hotel request is verified by our Super Admin
                team before your isolated dashboard and unique Hotel Login ID are provisioned.
              </p>
            </div>

            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-8 shadow-sm space-y-6"
            >
              {error && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Hotel & Owner Details */}
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#1C1715] pb-2 border-b border-stone-100">
                  <Building2 className="w-4 h-4 text-[#6B1D2A]" />
                  Hotel & Owner Information
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="min-w-0">
                    <label className="block font-medium text-stone-700 mb-1">Hotel Name *</label>
                    <input
                      type="text"
                      required
                      value={hotelName}
                      onChange={(e) => setHotelName(e.target.value)}
                      placeholder="e.g. Hotel Sahyadri Courtyard"
                      className="w-full min-w-0 px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:border-[#6B1D2A]"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block font-medium text-stone-700 mb-1">Owner Name *</label>
                    <input
                      type="text"
                      required
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="e.g. Nilesh Kulkarni"
                      className="w-full min-w-0 px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:border-[#6B1D2A]"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block font-medium text-stone-700 mb-1">Mobile Number *</label>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98220 00000"
                      className="w-full min-w-0 px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:border-[#6B1D2A]"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block font-medium text-stone-700 mb-1">Email Address *</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@yourhotel.in"
                      className="w-full min-w-0 px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:border-[#6B1D2A]"
                    />
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <label className="block font-medium text-stone-700 mb-1">
                      Complete Hotel Address *
                    </label>
                    <input
                      type="text"
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Plot / Building Name, Street, Area, Landmark"
                      className="w-full min-w-0 px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:border-[#6B1D2A]"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block font-medium text-stone-700 mb-1">City *</label>
                    <input
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="e.g. Pune"
                      className="w-full min-w-0 px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:border-[#6B1D2A]"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block font-medium text-stone-700 mb-1">Business Type *</label>
                    <select
                      value={businessType}
                      onChange={(e) => setBusinessType(e.target.value as BusinessType)}
                      className="w-full min-w-0 px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl bg-white focus:outline-none focus:border-[#6B1D2A]"
                    >
                      {BUSINESS_TYPES.map((bt) => (
                        <option key={bt} value={bt}>
                          {bt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Mandatory Restaurant Food Type Visual Cards */}
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-stone-100">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1C1715]">
                    <Sparkles className="w-4 h-4 text-[#6B1D2A]" />
                    Restaurant Food Type *
                  </div>
                  <span className="text-[11px] text-stone-500">
                    Loads a matching ready-made Indian draft menu after approval
                  </span>
                </div>

                <div
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3.5"
                  role="radiogroup"
                  aria-label="Restaurant Food Type"
                >
                  {FOOD_TYPE_OPTIONS.map((option) => {
                    const selected = foodType === option.id;
                    const indicatorColor =
                      option.id === 'pure_veg'
                        ? 'border-emerald-700 bg-emerald-700'
                        : option.id === 'non_veg'
                          ? 'border-red-700 bg-red-700'
                          : 'border-[#6B1D2A] bg-[#6B1D2A]';
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setFoodType(option.id);
                          if (error.includes('Restaurant Food Type')) setError('');
                        }}
                        className={`group text-left rounded-2xl overflow-hidden border-2 transition-all flex flex-col bg-white ${
                          selected
                            ? 'border-[#6B1D2A] ring-2 ring-[#6B1D2A]/20 shadow-md'
                            : 'border-stone-200 hover:border-stone-300 hover:shadow-xs'
                        }`}
                      >
                        <div className="relative w-full aspect-[4/3] overflow-hidden bg-stone-100">
                          <img
                            src={option.imageUrl}
                            alt={option.label}
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-transparent" />
                          <div className="absolute top-2.5 right-2.5">
                            <span
                              className={`w-6 h-6 rounded-full flex items-center justify-center border transition-colors ${
                                selected
                                  ? 'bg-[#6B1D2A] border-[#E5C784] text-[#FBF7F0]'
                                  : 'bg-white/90 border-stone-300 text-transparent'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" />
                            </span>
                          </div>
                          <div className="absolute bottom-2.5 left-3 right-3 flex items-center gap-2">
                            <span
                              className={`w-3 h-3 rounded-[2px] border border-white/90 flex items-center justify-center bg-white/95 shrink-0`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${indicatorColor.split(' ')[1]}`}
                              />
                            </span>
                            <span className="font-display text-lg font-semibold text-white drop-shadow-xs">
                              {option.label}
                            </span>
                          </div>
                        </div>
                        <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                          <p className="text-xs text-stone-600 leading-relaxed">
                            {option.subtitle}
                          </p>
                          <p className="text-[11px] font-medium text-[#6B1D2A]">
                            {option.menuSummary}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-stone-500">
                  All ready-made dishes arrive as editable drafts without fixed prices — you enter
                  your own prices and activate only the dishes you serve on your live QR menu.
                </p>
              </div>

              {/* Subscription Plan Choice */}
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#1C1715] pb-2 border-b border-stone-100">
                  <Sparkles className="w-4 h-4 text-[#6B1D2A]" />
                  Choose Subscription Option
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <button
                    type="button"
                    onClick={() => setRegistrationType('free_demo')}
                    className={`text-left p-4 rounded-xl border-2 transition-all ${
                      registrationType === 'free_demo'
                        ? 'border-[#6B1D2A] bg-[#6B1D2A]/5 shadow-xs'
                        : 'border-stone-200 bg-white hover:border-stone-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#1C1715]">
                        A. 5 Days Free Demo
                      </span>
                      <span className="text-xs font-bold text-emerald-700">₹0 · Free Trial</span>
                    </div>
                    <p className="text-xs text-stone-600 mt-1.5 leading-relaxed">
                      Experience DineOS QR menus, KDS, and waiter alerts free for{' '}
                      {DEFAULT_FREE_TRIAL_DAYS} days. No payment required. Activated immediately
                      after Super Admin approval.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setRegistrationType('paid_subscription')}
                    className={`text-left p-4 rounded-xl border-2 transition-all ${
                      registrationType === 'paid_subscription'
                        ? 'border-[#6B1D2A] bg-[#6B1D2A]/5 shadow-xs'
                        : 'border-stone-200 bg-white hover:border-stone-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#1C1715]">
                        B. Paid Subscription Plans
                      </span>
                      <span className="text-xs font-bold text-[#6B1D2A]">From ₹499/mo</span>
                    </div>
                    <p className="text-xs text-stone-600 mt-1.5 leading-relaxed">
                      Submit request → Super Admin sends DineOS UPI Payment QR → Pay & upload
                      screenshot + UPI Transaction ID → Admin verifies & activates.
                    </p>
                  </button>
                </div>

                {registrationType === 'paid_subscription' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    {PAID_PLAN_IDS.map((pid) => {
                      const plan = PLAN_DEFINITIONS[pid];
                      const selected = paidPlanId === pid;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => setPaidPlanId(pid)}
                          className={`text-left p-4 rounded-xl border transition-all ${
                            selected
                              ? 'border-[#6B1D2A] bg-[#FBF7F0] ring-1 ring-[#6B1D2A]'
                              : 'border-stone-200 bg-white hover:border-stone-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold uppercase tracking-wider text-[#6B1D2A]">
                              {plan.name}
                            </span>
                            {selected && <CheckCircle2 className="w-4 h-4 text-[#6B1D2A]" />}
                          </div>
                          <p className="font-display text-2xl font-semibold text-[#1C1715] mt-1 tabular-nums">
                            {formatInr(plan.monthlyPriceInr)}
                            <span className="text-xs font-sans font-normal text-stone-500">
                              /mo
                            </span>
                          </p>
                          <ul className="mt-2.5 space-y-1 text-[11px] text-stone-600">
                            {plan.featureLabels.slice(0, 3).map((item) => (
                              <li key={item} className="flex items-start gap-1.5">
                                <Check className="w-3 h-3 text-emerald-600 shrink-0 mt-0.5" />
                                <span>{item}</span>
                              </li>
                            ))}
                          </ul>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="p-3.5 bg-[#FBF7F0] border border-stone-200 rounded-xl text-xs text-stone-600 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#6B1D2A] shrink-0 mt-0.5" />
                <span>
                  No SMS OTP required. Your request will be reviewed by the DineOS Super Admin
                  before your isolated hotel workspace and unique Login ID are issued.
                </span>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-stone-100">
                <Link
                  to="/registration-status"
                  className="text-xs font-medium text-[#6B1D2A] hover:underline"
                >
                  Already submitted a request? Track Registration Status →
                </Link>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-xl hover:bg-[#7F2433] disabled:opacity-60 transition-colors"
                >
                  {submitting
                    ? 'Submitting Registration Request...'
                    : registrationType === 'free_demo'
                      ? 'Submit 5-Day Free Demo Request'
                      : `Submit ${PLAN_DEFINITIONS[paidPlanId].name} Plan Request`}
                  <ArrowRight className="w-4 h-4 text-[#E5C784]" />
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}

interface StatusLocationState {
  requestId?: string;
  email?: string;
  verificationCode?: string;
}

export function HotelRegistrationStatusPage() {
  const location = useLocation();
  const initialState = (location.state || {}) as StatusLocationState;

  const [requestId, setRequestId] = useState(initialState.requestId || '');
  const [email, setEmail] = useState(initialState.email || '');
  const [verificationCode, setVerificationCode] = useState(initialState.verificationCode || '');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [statusRecord, setStatusRecord] = useState<PublicRegistrationStatusView | null>(null);

  // Payment QR & Proof states
  const [generatedQrDataUrl, setGeneratedQrDataUrl] = useState<string>('');
  const [showQrZoom, setShowQrZoom] = useState(false);
  const [upiTransactionId, setUpiTransactionId] = useState('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState('');
  const [screenshotFileName, setScreenshotFileName] = useState('');
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentMessage, setPaymentMessage] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = (val: string, key: string) => {
    void navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const fetchStatus = useCallback(
    async (reqId: string, reqEmail: string, reqCode: string) => {
      setError('');
      setLoading(true);
      try {
        const res = await fetch('/api/public/registrations/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestId: reqId.trim().toUpperCase(),
            email: reqEmail.trim().toLowerCase(),
            verificationCode: reqCode.trim().toUpperCase(),
          }),
        });
        const data = (await res.json()) as {
          request?: PublicRegistrationStatusView;
          error?: string;
        };
        if (!res.ok || !data.request) {
          throw new Error(data.error || 'Registration request not found.');
        }
        setStatusRecord(data.request);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to check status.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // Auto-load if navigated directly from Registration submission
  useEffect(() => {
    if (initialState.requestId && initialState.email && initialState.verificationCode) {
      void fetchStatus(initialState.requestId, initialState.email, initialState.verificationCode);
    }
  }, [fetchStatus, initialState.email, initialState.requestId, initialState.verificationCode]);

  // Generate UPI QR fallback via qrcode library if paymentQr has upiId but no uploaded image
  useEffect(() => {
    let cancelled = false;
    const qr = statusRecord?.paymentQr;
    if (!qr) {
      setGeneratedQrDataUrl('');
      return;
    }
    if (qr.qrImageDataUrl) {
      setGeneratedQrDataUrl(qr.qrImageDataUrl);
      return;
    }
    if (qr.upiId) {
      const uri = buildUpiPaymentUri(qr.upiId, qr.payeeName, qr.amountInr, statusRecord.requestId);
      void QRCode.toDataURL(uri, { width: 320, margin: 2 }).then((url) => {
        if (!cancelled) setGeneratedQrDataUrl(url);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [statusRecord]);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchStatus(requestId, email, verificationCode);
  };

  const handleScreenshotChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setPaymentError('');
    const file = e.target.files?.[0];
    if (!file) {
      setScreenshotDataUrl('');
      setScreenshotFileName('');
      return;
    }
    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.type.toLowerCase())) {
      setPaymentError('Please upload a PNG, JPG, or WEBP payment screenshot.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_SCREENSHOT_BYTES) {
      setPaymentError('Screenshot must be 2 MB or smaller.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setScreenshotDataUrl(reader.result);
        setScreenshotFileName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDownloadQr = () => {
    if (!generatedQrDataUrl || !statusRecord) return;
    const a = document.createElement('a');
    a.href = generatedQrDataUrl;
    a.download = `DineOS-Payment-QR-${statusRecord.requestId}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleSubmitPaymentProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusRecord) return;
    setPaymentError('');
    setPaymentMessage('');

    if (!screenshotDataUrl) {
      setPaymentError('Please upload your payment screenshot before submitting.');
      return;
    }

    setPaymentBusy(true);
    try {
      const res = await fetch('/api/public/registrations/payment-proof', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: requestId.trim().toUpperCase(),
          email: email.trim().toLowerCase(),
          verificationCode: verificationCode.trim().toUpperCase(),
          upiTransactionId: upiTransactionId.trim(),
          screenshotDataUrl,
          screenshotFileName: screenshotFileName || 'payment-proof.png',
        }),
      });
      const data = (await res.json()) as {
        request?: PublicRegistrationStatusView;
        error?: string;
      };
      if (!res.ok || !data.request) {
        throw new Error(data.error || 'Could not submit payment proof.');
      }
      setStatusRecord(data.request);
      setUpiTransactionId('');
      setScreenshotDataUrl('');
      setScreenshotFileName('');
      setPaymentMessage(
        'Payment proof submitted! Super Admin will verify your UPI transaction and activate your account.'
      );
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Failed to upload payment proof.');
    } finally {
      setPaymentBusy(false);
    }
  };

  const canUploadPaymentProof = Boolean(
    statusRecord &&
      statusRecord.registrationType === 'paid_subscription' &&
      statusRecord.paymentQr &&
      (statusRecord.approvalStatus === 'Approved – Awaiting Payment' ||
        statusRecord.paymentStatus === 'Rejected')
  );

  return (
    <div className="min-h-screen bg-[#FBF7F0] text-[#1C1715] flex flex-col overflow-x-hidden">
      <header className="sticky top-0 z-30 bg-[#FBF7F0]/95 backdrop-blur-md border-b border-stone-200/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <Link to="/" className="min-w-0">
            <span className="font-display text-2xl font-semibold tracking-wide text-[#1C1715]">
              Dine<span className="text-[#6B1D2A]">OS</span>
            </span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <Link
              to="/register-hotel"
              className="px-3 py-1.5 text-xs font-medium text-[#6B1D2A] border border-[#6B1D2A]/30 rounded-lg bg-white hover:bg-[#6B1D2A]/5 transition-colors"
            >
              Register Hotel
            </Link>
            <Link
              to="/owner-login"
              className="px-3.5 py-1.5 text-xs font-semibold bg-[#1C1715] text-[#FBF7F0] rounded-lg hover:bg-[#322925] transition-colors"
            >
              Hotel Login
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-6">
        <div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-600 hover:text-[#6B1D2A]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to DineOS Homepage
          </Link>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#1C1715] mt-3">
            Hotel Registration Status & Payment Portal
          </h1>
          <p className="text-sm text-stone-600 mt-1.5">
            Track your approval status, view & download the DineOS subscription Payment QR, and
            submit UPI payment proof securely.
          </p>
        </div>

        {/* Lookup Form */}
        <form
          onSubmit={handleLookupSubmit}
          className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 shadow-sm space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
            <div className="min-w-0">
              <label className="block font-medium text-stone-700 mb-1">Request ID *</label>
              <input
                type="text"
                required
                value={requestId}
                onChange={(e) => setRequestId(e.target.value.toUpperCase())}
                placeholder="REQ-2026-XXXX"
                className="w-full min-w-0 px-3 py-2.5 text-sm font-mono uppercase border border-stone-300 rounded-xl focus:outline-none focus:border-[#6B1D2A]"
              />
            </div>
            <div className="min-w-0">
              <label className="block font-medium text-stone-700 mb-1">Registered Email *</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@yourhotel.in"
                className="w-full min-w-0 px-3 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:border-[#6B1D2A]"
              />
            </div>
            <div className="min-w-0">
              <label className="block font-medium text-stone-700 mb-1">Verification Code *</label>
              <input
                type="text"
                required
                value={verificationCode}
                onChange={(e) => setVerificationCode(e.target.value.toUpperCase())}
                placeholder="e.g. A1B2C3D4"
                className="w-full min-w-0 px-3 py-2.5 text-sm font-mono uppercase border border-stone-300 rounded-xl focus:outline-none focus:border-[#6B1D2A]"
              />
            </div>
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-stone-500">
              Protected lookup: all three fields are required so your hotel request stays private.
            </p>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-xl hover:bg-[#7F2433] disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'Checking Status...' : 'Check Registration Status'}
            </button>
          </div>
        </form>

        {/* Status Result Card */}
        {statusRecord && (
          <div className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-7 shadow-sm space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-stone-100">
              <div className="min-w-0">
                <p className="text-xs font-mono font-semibold text-[#6B1D2A]">
                  {statusRecord.requestId}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#1C1715] mt-0.5">
                  {statusRecord.hotelName}
                </h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Owner: {statusRecord.ownerName} · {statusRecord.businessType} ·{' '}
                  {formatRestaurantFoodTypeLabel(statusRecord.foodType)} · {statusRecord.city} ·
                  Submitted {formatIstDate(statusRecord.createdAtIso)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void fetchStatus(requestId, email, verificationCode)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 border border-stone-300 rounded-lg hover:bg-stone-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh Status
              </button>
            </div>

            {/* Key Status Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
              <div className="p-4 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                <p className="text-stone-500">Selected Plan</p>
                <p className="font-semibold text-[#1C1715] mt-1">{statusRecord.planName}</p>
                <p className="text-stone-500 mt-0.5">
                  {statusRecord.registrationType === 'free_demo'
                    ? `${statusRecord.durationDays} Days Free Demo (₹0)`
                    : `${formatInr(statusRecord.amountInr)} / ${statusRecord.durationDays} days`}
                </p>
              </div>
              <div className="p-4 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                <p className="text-stone-500">Approval Status</p>
                <span
                  className={`inline-block mt-1 px-2.5 py-0.5 text-[11px] font-semibold border rounded-md ${statusBadgeStyle(
                    statusRecord.approvalStatus
                  )}`}
                >
                  {statusRecord.approvalStatus}
                </span>
              </div>
              <div className="p-4 bg-[#FBF7F0] border border-stone-200 rounded-xl">
                <p className="text-stone-500">Payment Status</p>
                <p className="font-semibold text-[#1C1715] mt-1">{statusRecord.paymentStatus}</p>
              </div>
            </div>

            {/* Admin Remarks / Decline Reason */}
            {statusRecord.adminRemarks && (
              <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-xl text-xs text-amber-950">
                <p className="font-semibold">Admin Remarks:</p>
                <p className="mt-1 leading-relaxed">{statusRecord.adminRemarks}</p>
              </div>
            )}

            {statusRecord.approvalStatus === 'Declined' && statusRecord.declineReason && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 space-y-1">
                <p className="font-semibold">Registration Declined</p>
                <p>{statusRecord.declineReason}</p>
              </div>
            )}

            {statusRecord.approvalStatus === 'Pending Approval' && (
              <div className="p-4 bg-stone-50 border border-stone-200 rounded-xl text-xs text-stone-700 flex items-start gap-2.5">
                <Clock className="w-4 h-4 text-[#6B1D2A] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-[#1C1715]">Awaiting Super Admin Review</p>
                  <p className="mt-0.5 leading-relaxed">
                    {statusRecord.registrationType === 'free_demo'
                      ? 'Once the Super Admin approves your 5-Day Free Demo request, your trial will activate and your unique Hotel Login ID will appear right here.'
                      : 'Once the Super Admin approves your request, the official DineOS Subscription Payment QR will appear on this page for payment and verification.'}
                  </p>
                </div>
              </div>
            )}

            {/* Payment Verification Pending Banner */}
            {(statusRecord.approvalStatus === 'Payment Verification Pending' ||
              statusRecord.approvalStatus === 'Payment Submitted') && (
              <div className="p-4 bg-sky-50 border border-sky-200 rounded-xl text-xs text-sky-900 flex items-start gap-2.5">
                <FileCheck2 className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    Payment Proof Received — Super Admin Verification Pending
                  </p>
                  {statusRecord.paymentSubmission && (
                    <p>
                      UPI Transaction ID:{' '}
                      <span className="font-mono font-semibold">
                        {statusRecord.paymentSubmission.upiTransactionId}
                      </span>{' '}
                      · Screenshot: {statusRecord.paymentSubmission.screenshotFileName}
                    </p>
                  )}
                  <p className="text-sky-800">
                    Payments are never auto-approved. Once Super Admin verifies your transaction,
                    your subscription and Hotel Login ID will be activated.
                  </p>
                </div>
              </div>
            )}

            {/* Payment QR + Proof Upload Section */}
            {canUploadPaymentProof && statusRecord.paymentQr && (
              <div className="border-2 border-[#C6A15B]/60 bg-[#FBF7F0] rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <QrCode className="w-5 h-5 text-[#6B1D2A]" />
                    <h3 className="font-display text-xl font-semibold text-[#1C1715]">
                      DineOS Subscription Payment QR
                    </h3>
                  </div>
                  <span className="text-sm font-bold text-[#6B1D2A] tabular-nums">
                    Amount Payable: {formatInr(statusRecord.paymentQr.amountInr)}
                  </span>
                </div>

                {statusRecord.paymentSubmission?.rejectionReason && (
                  <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
                    <span className="font-semibold">Previous Payment Rejected: </span>
                    {statusRecord.paymentSubmission.rejectionReason} — Please verify and re-submit
                    your payment proof below.
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
                  {/* QR Display & Download */}
                  <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col items-center text-center space-y-3">
                    {generatedQrDataUrl ? (
                      <img
                        src={generatedQrDataUrl}
                        alt="DineOS Platform Subscription Payment QR"
                        className="w-56 h-56 object-contain rounded-lg border border-stone-200 bg-white p-2"
                      />
                    ) : (
                      <div className="w-56 h-56 rounded-lg border border-dashed border-stone-300 flex items-center justify-center text-xs text-stone-500 p-4">
                        Platform UPI ID ready below. Scan or pay via UPI app.
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-center gap-2 w-full">
                      {generatedQrDataUrl && (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowQrZoom(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-lg hover:bg-stone-50"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View QR
                          </button>
                          <button
                            type="button"
                            onClick={handleDownloadQr}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#1C1715] text-[#FBF7F0] rounded-lg hover:bg-[#322925]"
                          >
                            <Download className="w-3.5 h-3.5 text-[#E5C784]" />
                            Download QR
                          </button>
                        </>
                      )}
                    </div>

                    <div className="w-full text-left text-xs bg-[#FBF7F0] border border-stone-200 rounded-lg p-3 space-y-1.5">
                      <p>
                        <span className="text-stone-500">Payee:</span>{' '}
                        <span className="font-semibold text-[#1C1715]">
                          {statusRecord.paymentQr.payeeName}
                        </span>
                      </p>
                      {statusRecord.paymentQr.upiId && (
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate">
                            <span className="text-stone-500">UPI ID:</span>{' '}
                            <span className="font-mono font-semibold text-[#6B1D2A]">
                              {statusRecord.paymentQr.upiId}
                            </span>
                          </p>
                          <button
                            type="button"
                            onClick={() => copyText(statusRecord.paymentQr!.upiId, 'upi-id')}
                            className="shrink-0 text-[11px] font-medium text-[#6B1D2A] hover:underline"
                          >
                            {copiedKey === 'upi-id' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      )}
                      {statusRecord.paymentQr.paymentInstructions && (
                        <p className="text-[11px] text-stone-600 pt-1 border-t border-stone-200/80">
                          {statusRecord.paymentQr.paymentInstructions}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Upload Proof & Enter UPI Transaction ID */}
                  <form
                    onSubmit={(e) => void handleSubmitPaymentProof(e)}
                    className="bg-white border border-stone-200 rounded-xl p-4 sm:p-5 space-y-4"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#1C1715]">
                      <CreditCard className="w-4 h-4 text-[#6B1D2A]" />
                      Submit Payment Confirmation
                    </div>

                    {paymentError && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                        {paymentError}
                      </div>
                    )}
                    {paymentMessage && (
                      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                        {paymentMessage}
                      </div>
                    )}

                    <div className="text-xs space-y-1.5">
                      <label className="block font-medium text-stone-700">
                        UPI Transaction ID / UTR Number *
                      </label>
                      <input
                        type="text"
                        required
                        minLength={6}
                        value={upiTransactionId}
                        onChange={(e) => setUpiTransactionId(e.target.value)}
                        placeholder="e.g. 429812345678 / UPI Ref No."
                        className="w-full min-w-0 px-3 py-2.5 text-sm font-mono border border-stone-300 rounded-lg focus:outline-none focus:border-[#6B1D2A]"
                      />
                    </div>

                    <div className="text-xs space-y-1.5">
                      <label className="block font-medium text-stone-700">
                        Upload Payment Screenshot (PNG / JPG / WEBP, max 2 MB) *
                      </label>
                      <label className="flex flex-col items-center justify-center gap-2 p-4 border-2 border-dashed border-stone-300 rounded-xl cursor-pointer hover:border-[#6B1D2A] bg-[#FBF7F0]/60 transition-colors">
                        <Upload className="w-5 h-5 text-[#6B1D2A]" />
                        <span className="text-xs font-medium text-stone-700 text-center">
                          {screenshotFileName || 'Tap to select payment screenshot'}
                        </span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleScreenshotChange}
                          className="sr-only"
                        />
                      </label>
                      {screenshotDataUrl && (
                        <div className="mt-2 p-2 border border-stone-200 rounded-lg bg-stone-50 flex items-center gap-3">
                          <img
                            src={screenshotDataUrl}
                            alt="Uploaded payment proof preview"
                            className="w-14 h-14 object-cover rounded border border-stone-200"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-[#1C1715] truncate">
                              {screenshotFileName}
                            </p>
                            <p className="text-[11px] text-emerald-700">Ready to submit</p>
                          </div>
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={paymentBusy}
                      className="w-full py-2.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-xl hover:bg-[#7F2433] disabled:opacity-60"
                    >
                      {paymentBusy
                        ? 'Submitting Payment Proof...'
                        : 'Submit Payment Proof for Verification'}
                    </button>
                  </form>
                </div>
              </div>
            )}

            {/* Activated Account Box */}
            {statusRecord.approvalStatus === 'Active' && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="font-display text-2xl font-semibold text-emerald-950">
                      Your DineOS Hotel Account Is Active!
                    </h3>
                    <p className="text-xs text-emerald-800 mt-1">
                      Use your unique Hotel Login ID below along with the temporary password shared
                      by the DineOS Super Admin to sign in and set your own password.
                    </p>
                  </div>
                </div>

                {statusRecord.activatedLoginId && (
                  <div className="bg-white border border-emerald-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] text-stone-500">Unique Hotel Login ID</p>
                      <p className="font-mono text-lg font-bold text-[#6B1D2A]">
                        {statusRecord.activatedLoginId}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(statusRecord.activatedLoginId!, 'active-login-id')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#1C1715] text-[#FBF7F0] rounded-lg"
                    >
                      {copiedKey === 'active-login-id' ? (
                        <>
                          <Check className="w-3.5 h-3.5" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> Copy Login ID
                        </>
                      )}
                    </button>
                  </div>
                )}

                {statusRecord.trialStartDateIso && statusRecord.trialExpiryDateIso && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="bg-white border border-emerald-200/80 rounded-lg p-3">
                      <span className="text-stone-500">
                        {statusRecord.registrationType === 'free_demo'
                          ? 'Trial Start Date'
                          : 'Subscription Start Date'}
                      </span>
                      <p className="font-semibold text-[#1C1715] mt-0.5">
                        {formatIstDate(statusRecord.trialStartDateIso)}
                      </p>
                    </div>
                    <div className="bg-white border border-emerald-200/80 rounded-lg p-3">
                      <span className="text-stone-500">
                        {statusRecord.registrationType === 'free_demo'
                          ? 'Trial Expiry Date'
                          : 'Subscription Expiry Date'}
                      </span>
                      <p className="font-semibold text-[#1C1715] mt-0.5">
                        {formatIstDate(statusRecord.trialExpiryDateIso)}
                      </p>
                    </div>
                  </div>
                )}

                <div>
                  <Link
                    to="/owner-login"
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-xl hover:bg-[#7F2433]"
                  >
                    <KeyRound className="w-4 h-4 text-[#E5C784]" />
                    Proceed to Hotel Owner Login
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* QR Lightbox Modal */}
      {showQrZoom && generatedQrDataUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setShowQrZoom(false)}
        >
          <div
            className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-4 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#1C1715]">Scan to Pay via UPI</span>
              <button type="button" onClick={() => setShowQrZoom(false)} className="p-1">
                <X className="w-5 h-5 text-stone-500" />
              </button>
            </div>
            <img
              src={generatedQrDataUrl}
              alt="DineOS Payment QR Code Full View"
              className="w-full max-w-[280px] mx-auto rounded-xl border border-stone-200"
            />
            {statusRecord?.paymentQr && (
              <p className="text-xs text-stone-600">
                {statusRecord.paymentQr.payeeName} ·{' '}
                <span className="font-semibold text-[#6B1D2A]">
                  {formatInr(statusRecord.paymentQr.amountInr)}
                </span>
              </p>
            )}
            <button
              type="button"
              onClick={handleDownloadQr}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-xl"
            >
              <Download className="w-4 h-4 text-[#E5C784]" />
              Download QR Code
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
