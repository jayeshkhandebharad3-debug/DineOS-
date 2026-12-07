import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Printer,
  Store,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  formatInr,
  getPlanDefinition,
  PLAN_DEFINITIONS,
  slugifyRestaurantName,
} from '../../lib/domainLogic';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { fetchPublicAppOrigin, resolvePublicBaseUrl } from '../../lib/publicUrl';
import { ASSET_IMAGES, writeAuditLog } from '../../lib/seedData';
import type { BusinessType, PlanId } from '../../types/domain';
import { QrCodeCard } from '../common/UiPrimitives';

interface RestaurantOnboardingProps {
  initialPlanId?: PlanId;
  onBack: () => void;
  onComplete: (tenantId: string) => void;
  onOpenMenu: (slug: string, tokenId: string) => void;
}

interface CreatedQrPreview {
  tableNumber: string;
  tokenId: string;
}

export function RestaurantOnboarding({
  initialPlanId = 'professional',
  onBack,
  onComplete,
  onOpenMenu,
}: RestaurantOnboardingProps) {
  const { firebaseUser, setActiveTenantId } = useAuth();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [businessType, setBusinessType] = useState<BusinessType>('Restaurant');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('Pune');
  const [phone, setPhone] = useState('+91 ');
  const [email, setEmail] = useState(firebaseUser?.email || '');
  const [gstin, setGstin] = useState('');
  const [openingHours, setOpeningHours] = useState('11:00 AM – 11:00 PM IST');
  const [logoUrl, setLogoUrl] = useState('');

  const [tableCount, setTableCount] = useState(6);
  const [tablePrefix, setTablePrefix] = useState('T-');
  const [defaultCapacity, setDefaultCapacity] = useState(4);
  const [cgstPct, setCgstPct] = useState(2.5);
  const [sgstPct, setSgstPct] = useState(2.5);
  const [serviceChargePct, setServiceChargePct] = useState(0);
  const [upiId, setUpiId] = useState('');
  const [wifiEnabled, setWifiEnabled] = useState(false);
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [googleReviewUrl, setGoogleReviewUrl] = useState('');

  const [planId, setPlanId] = useState<PlanId>(initialPlanId);
  const [seedStarterMenu, setSeedStarterMenu] = useState(true);

  const [createdTenantId, setCreatedTenantId] = useState<string>('');
  const [createdSlug, setCreatedSlug] = useState<string>('');
  const [createdQrs, setCreatedQrs] = useState<CreatedQrPreview[]>([]);
  const [serverPublicUrl, setServerPublicUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchPublicAppOrigin().then((url) => {
      if (active) setServerPublicUrl(url);
    });
    return () => {
      active = false;
    };
  }, []);

  const publicOrigin = resolvePublicBaseUrl(serverPublicUrl);

  const handleNameChange = (value: string) => {
    setName(value);
    if (!slugEdited) {
      setSlug(slugifyRestaurantName(value));
    }
  };

  const validateStep1 = (): boolean => {
    setError(null);
    if (name.trim().length < 2) {
      setError('Restaurant name must be at least 2 characters.');
      return false;
    }
    const cleanSlug = slugifyRestaurantName(slug);
    if (cleanSlug.length < 3) {
      setError('Public menu slug must be at least 3 lowercase alphanumeric characters.');
      return false;
    }
    if (address.trim().length < 5) {
      setError('Please enter the full restaurant address.');
      return false;
    }
    if (city.trim().length < 2) {
      setError('Please enter your city.');
      return false;
    }
    if (phone.trim().length < 8) {
      setError('Please enter a valid contact phone number.');
      return false;
    }
    if (gstin.trim() && !/^[0-9A-Z]{15}$/.test(gstin.trim().toUpperCase())) {
      setError('GSTIN should be 15 alphanumeric characters (or leave blank if not registered).');
      return false;
    }
    return true;
  };

  const validateStep2 = (): boolean => {
    setError(null);
    const maxTables = getPlanDefinition(planId).maxTables;
    if (tableCount < 1 || tableCount > Math.min(40, maxTables)) {
      setError(`Choose between 1 and ${Math.min(40, maxTables)} tables during initial onboarding.`);
      return false;
    }
    if (cgstPct < 0 || cgstPct > 18 || sgstPct < 0 || sgstPct > 18) {
      setError('CGST and SGST must be between 0% and 18%.');
      return false;
    }
    if (wifiEnabled && !wifiSsid.trim()) {
      setError('Enter a Guest Wi-Fi network name (SSID) or disable Guest Wi-Fi.');
      return false;
    }
    return true;
  };

  const handleCompleteOnboarding = async () => {
    if (!firebaseUser) {
      setError('Please sign in first to create your restaurant workspace.');
      return;
    }
    if (!validateStep1() || !validateStep2()) return;

    setSubmitting(true);
    setError(null);
    const cleanSlug = slugifyRestaurantName(slug);

    let activeOperationPath = 'restaurants';
    let activeOperationType = OperationType.LIST;

    try {
      // Verify slug uniqueness (filtered by active/trial to satisfy Firestore query analyzer for non-admin owners)
      const slugCheck = await getDocs(
        query(
          collection(db, 'restaurants'),
          where('slug', '==', cleanSlug),
          where('status', 'in', ['active', 'trial'])
        )
      );
      if (!slugCheck.empty) {
        setError(`The public URL slug "${cleanSlug}" is already taken. Choose another slug.`);
        setStep(1);
        setSubmitting(false);
        return;
      }

      const tenantId = `tenant_${cleanSlug.replace(/-/g, '_').slice(0, 28)}_${Date.now().toString(36)}`;
      const uid = firebaseUser.uid;
      const memberUids = [uid];
      const selectedPlan = getPlanDefinition(planId);
      const safeOpeningHours =
        openingHours.trim().length >= 3
          ? openingHours.trim().slice(0, 120)
          : '11:00 AM – 11:00 PM IST';

      // 1. Create restaurant + owner membership first (satisfies Pillar 1 Master Gate)
      activeOperationType = OperationType.CREATE;
      activeOperationPath = `restaurants/${tenantId}`;
      await setDoc(doc(db, 'restaurants', tenantId), {
        tenantId,
        name: name.trim().slice(0, 120),
        slug: cleanSlug,
        businessType,
        ...(logoUrl.trim() ? { logoUrl: logoUrl.trim().slice(0, 500) } : {}),
        address: address.trim().slice(0, 240),
        city: city.trim().slice(0, 80),
        phone: phone.trim().slice(0, 24),
        ...(email.trim() ? { email: email.trim().slice(0, 160) } : {}),
        ...(gstin.trim() ? { gstin: gstin.trim().toUpperCase().slice(0, 20) } : {}),
        openingHours: safeOpeningHours,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        status: 'trial',
        planId,
        ownerUid: uid,
        memberUids,
        cgstPct: Number(cgstPct),
        sgstPct: Number(sgstPct),
        serviceChargePct: Number(serviceChargePct),
        wifiEnabled,
        ...(wifiEnabled && wifiSsid.trim() ? { wifiSsid: wifiSsid.trim().slice(0, 80) } : {}),
        ...(wifiEnabled && wifiPassword.trim() ? { wifiPassword: wifiPassword.trim().slice(0, 80) } : {}),
        ...(googleReviewUrl.trim() ? { googleReviewUrl: googleReviewUrl.trim().slice(0, 300) } : {}),
        isDemo: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      activeOperationPath = `memberships/${tenantId}_${uid}`;
      await setDoc(doc(db, 'memberships', `${tenantId}_${uid}`), {
        tenantId,
        uid,
        ownerUid: uid,
        role: 'owner',
        status: 'active',
        assignedTableIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 2. Settings, Subscription (trial + pending verification), and Pending payment entry
      const now = new Date();
      const trialExpiry = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
      const idToken = await firebaseUser.getIdToken();

      const setupBatch = writeBatch(db);
      setupBatch.set(doc(db, 'restaurantSettings', tenantId), {
        tenantId,
        ownerUid: uid,
        memberUids,
        ...(gstin.trim() ? { gstin: gstin.trim().toUpperCase().slice(0, 20) } : {}),
        invoicePrefix: cleanSlug.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, 'R'),
        cgstPct: Number(cgstPct),
        sgstPct: Number(sgstPct),
        serviceChargePct: Number(serviceChargePct),
        ...(upiId.trim() ? { upiId: upiId.trim().slice(0, 100) } : {}),
        autoAcceptOrders: false,
        allowWaiterCalls: true,
        wifiEnabled,
        ...(wifiEnabled && wifiSsid.trim() ? { wifiSsid: wifiSsid.trim().slice(0, 80) } : {}),
        ...(wifiEnabled && wifiPassword.trim() ? { wifiPassword: wifiPassword.trim().slice(0, 80) } : {}),
        ...(googleReviewUrl.trim() ? { googleReviewUrl: googleReviewUrl.trim().slice(0, 300) } : {}),
        updatedAt: serverTimestamp(),
      });

      const subId = `sub_${tenantId}`;
      setupBatch.set(doc(db, 'subscriptions', subId), {
        tenantId,
        ownerUid: uid,
        memberUids,
        planId,
        monthlyAmountInr: selectedPlan.monthlyPriceInr,
        status: 'trial',
        startDateIso: now.toISOString(),
        expiryDateIso: trialExpiry,
        renewalStatus: 'pending_verification',
        gatewayProvider: 'manual',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setupBatch.set(doc(db, 'payments', `pay_init_${tenantId}`), {
        tenantId,
        ownerUid: uid,
        memberUids,
        paymentType: 'subscription',
        referenceId: subId,
        planId,
        amountInr: selectedPlan.monthlyPriceInr,
        method: 'UPI',
        gatewayProvider: 'manual',
        status: 'Pending',
        notes: 'Initial subscription awaiting Super Admin verification',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 3. Generate Tables & Signed QR Tokens
      const qrList: CreatedQrPreview[] = [];
      for (let i = 1; i <= tableCount; i++) {
        const padded = String(i).padStart(2, '0');
        const tableNumber = `${tablePrefix.trim() || 'T-'}${padded}`;
        const tableId = `tbl_${tenantId}_${padded}`;
        const tokenId = `qr_${cleanSlug.slice(0, 12).replace(/-/g, '')}_${padded}_${Math.random().toString(36).slice(2, 6)}`;

        let signature: string | undefined;
        try {
          const signRes = await fetch('/api/qr/sign', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ tenantId, tableId, tokenId }),
          });
          if (signRes.ok) {
            const signed = (await signRes.json()) as { signature?: string };
            signature = signed.signature;
          }
        } catch {
          // Optional HMAC signature
        }

        setupBatch.set(doc(db, 'tables', tableId), {
          tenantId,
          ownerUid: uid,
          memberUids,
          tableNumber,
          section: 'Main Dining',
          capacity: Number(defaultCapacity),
          status: 'Available',
          qrTokenId: tokenId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        setupBatch.set(doc(db, 'qrTokens', tokenId), {
          tokenId,
          tenantId,
          ownerUid: uid,
          memberUids,
          restaurantSlug: cleanSlug,
          tableId,
          tableNumber,
          ...(signature ? { signature } : {}),
          active: true,
          createdAt: serverTimestamp(),
        });

        qrList.push({ tableNumber, tokenId });
      }

      // 4. Optional starter menu items so the new QR menu works immediately
      if (seedStarterMenu) {
        const catId = `cat_${tenantId}_sig`;
        setupBatch.set(doc(db, 'categories', catId), {
          tenantId,
          ownerUid: uid,
          memberUids,
          name: 'House Specialties',
          description: 'Chef recommended dishes',
          sortOrder: 1,
          isActive: true,
          isPublic: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        setupBatch.set(doc(db, 'menuItems', `item_${tenantId}_1`), {
          tenantId,
          ownerUid: uid,
          memberUids,
          categoryId: catId,
          name: 'Paneer Tikka Platter',
          description: 'Char-grilled cottage cheese marinated in spiced hung curd and served with mint chutney.',
          priceInr: 340,
          dietaryType: 'veg',
          imageUrl: ASSET_IMAGES.paneerTikka,
          isAvailable: true,
          isPopular: true,
          isPublic: true,
          prepTimeMinutes: 14,
          variants: [
            { name: 'Regular', priceDeltaInr: 0 },
            { name: 'Large', priceDeltaInr: 140 },
          ],
          addons: [{ name: 'Extra Mint Chutney', priceInr: 30 }],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        setupBatch.set(doc(db, 'menuItems', `item_${tenantId}_2`), {
          tenantId,
          ownerUid: uid,
          memberUids,
          categoryId: catId,
          name: 'Filter Coffee & Dessert Pairing',
          description: 'Freshly brewed brass-tumbler filter coffee served hot with house dessert.',
          priceInr: 180,
          dietaryType: 'veg',
          imageUrl: ASSET_IMAGES.filterCoffee,
          isAvailable: true,
          isPopular: false,
          isPublic: true,
          prepTimeMinutes: 6,
          variants: [],
          addons: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      activeOperationType = OperationType.WRITE;
      activeOperationPath = `onboarding_batch/${tenantId}`;
      await setupBatch.commit();

      activeOperationType = OperationType.CREATE;
      activeOperationPath = `auditLogs/${tenantId}`;
      await writeAuditLog({
        tenantId,
        ownerUid: uid,
        memberUids,
        actorUid: uid,
        actorEmail: firebaseUser.email || '',
        actorRole: 'owner',
        action: 'ONBOARD_RESTAURANT',
        targetCollection: 'restaurants',
        targetId: tenantId,
        summary: `Onboarded ${name.trim()} (/${cleanSlug}) with ${tableCount} tables on ${selectedPlan.name} trial.`,
      });

      setActiveTenantId(tenantId);
      setCreatedTenantId(tenantId);
      setCreatedSlug(cleanSlug);
      setCreatedQrs(qrList);
      setStep(4);
    } catch (err) {
      if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
        handleFirestoreError(err, activeOperationType, activeOperationPath);
      }
      setError(err instanceof Error ? err.message : 'Unable to complete restaurant onboarding.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-6">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-between gap-4 mb-8 no-print">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#0B1933] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </button>
          <div className="flex items-center gap-2 text-xs font-mono text-slate-500">
            <Store className="w-4 h-4 text-[#0B1933]" />
            <span>DineOS Setup · Step {step} of 4</span>
          </div>
        </div>

        {/* Step Indicator */}
        <div className="grid grid-cols-4 gap-3 mb-8 no-print">
          {[
            { num: 1, label: 'Restaurant Profile' },
            { num: 2, label: 'Tables & GST Tax' },
            { num: 3, label: 'Plan Selection' },
            { num: 4, label: 'Table QR Codes' },
          ].map((item) => (
            <div
              key={item.num}
              className={`border-t-2 pt-2.5 ${
                step >= item.num ? 'border-[#0B1933]' : 'border-slate-200'
              }`}
            >
              <p className="text-xs font-mono text-slate-500">0{item.num}</p>
              <p
                className={`text-xs sm:text-sm font-semibold ${
                  step >= item.num ? 'text-[#0B1933]' : 'text-slate-400'
                }`}
              >
                {item.label}
              </p>
            </div>
          ))}
        </div>

        {error && (
          <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 font-medium">
            {error}
          </div>
        )}

        {/* STEP 1 */}
        {step === 1 && (
          <div className="bg-white border border-slate-200 rounded-xl p-8">
            <h1 className="font-display text-2xl font-bold text-[#0B1933] mb-1">
              Create your isolated restaurant workspace
            </h1>
            <p className="text-sm text-slate-600 mb-6">
              Set up your outlet details, unique public menu URL, and optional Indian GSTIN.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Restaurant Name *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => handleNameChange(e.target.value)}
                  placeholder="e.g., Deccan Heritage Kitchen"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-cyan-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Business Type *
                </label>
                <select
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value as BusinessType)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-cyan-600"
                >
                  <option value="Restaurant">Restaurant</option>
                  <option value="Cafe">Cafe</option>
                  <option value="Hotel">Hotel Dining</option>
                  <option value="Food Outlet">Food Outlet</option>
                  <option value="Cloud Kitchen">Cloud Kitchen</option>
                  <option value="QSR">QSR</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Unique Restaurant Slug &amp; Public Menu URL *
                </label>
                <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden focus-within:border-cyan-600">
                  <span className="px-3 py-2.5 bg-slate-100 text-xs font-mono text-slate-500 border-r border-slate-200 whitespace-nowrap max-w-[260px] truncate" title={`${publicOrigin}/menu/`}>
                    {publicOrigin}/menu/
                  </span>
                  <input
                    type="text"
                    value={slug}
                    onChange={(e) => {
                      setSlugEdited(true);
                      setSlug(slugifyRestaurantName(e.target.value));
                    }}
                    placeholder="deccan-heritage-kitchen"
                    className="flex-1 px-3 py-2.5 text-sm font-mono focus:outline-none"
                  />
                </div>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Street Address *
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Shop 4, FC Road, Shivajinagar, Pune, Maharashtra 411004"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-cyan-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  City *
                </label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-cyan-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Phone Number *
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98220 12345"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-cyan-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Contact Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-cyan-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  GSTIN (Optional)
                </label>
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="27AABCS1429B1Z5"
                  maxLength={15}
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-cyan-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Opening Hours (IST) *
                </label>
                <input
                  type="text"
                  value={openingHours}
                  onChange={(e) => setOpeningHours(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-cyan-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Logo URL (Optional)
                </label>
                <input
                  type="url"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-cyan-600"
                />
              </div>
            </div>

            <div className="mt-8 pt-6 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  if (validateStep1()) setStep(2);
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] transition-colors"
              >
                Continue to Tables &amp; Tax
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 2 */}
        {step === 2 && (
          <div className="bg-white border border-slate-200 rounded-xl p-8">
            <h2 className="font-display text-2xl font-bold text-[#0B1933] mb-1">
              Tables, Indian GST tax &amp; guest experience
            </h2>
            <p className="text-sm text-slate-600 mb-6">
              Currency is set to INR (₹) and timezone to Asia/Kolkata (IST). Unique QR tokens will be created for each table.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-6">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Initial Number of Tables *
                </label>
                <input
                  type="number"
                  min={1}
                  max={40}
                  value={tableCount}
                  onChange={(e) => setTableCount(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Table Number Prefix
                </label>
                <input
                  type="text"
                  value={tablePrefix}
                  onChange={(e) => setTablePrefix(e.target.value)}
                  placeholder="T-"
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Default Seats / Table
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={defaultCapacity}
                  onChange={(e) => setDefaultCapacity(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-6 pt-6 border-t border-slate-200">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  CGST (%)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={18}
                  value={cgstPct}
                  onChange={(e) => setCgstPct(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  SGST (%)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={18}
                  value={sgstPct}
                  onChange={(e) => setSgstPct(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Service Charge (%)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={20}
                  value={serviceChargePct}
                  onChange={(e) => setServiceChargePct(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-6 border-t border-slate-200">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Restaurant UPI ID (Optional, shown on printed bills)
                </label>
                <input
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="restaurant@okaxis"
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Google Review URL (Optional)
                </label>
                <input
                  type="url"
                  value={googleReviewUrl}
                  onChange={(e) => setGoogleReviewUrl(e.target.value)}
                  placeholder="https://g.page/r/your-restaurant/review"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="mt-6 pt-6 border-t border-slate-200">
              <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wifiEnabled}
                  onChange={(e) => setWifiEnabled(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Show Guest Wi-Fi details on the public digital QR menu
              </label>
              {wifiEnabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                  <input
                    type="text"
                    value={wifiSsid}
                    onChange={(e) => setWifiSsid(e.target.value)}
                    placeholder="Wi-Fi Network Name (SSID)"
                    className="px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    value={wifiPassword}
                    onChange={(e) => setWifiPassword(e.target.value)}
                    placeholder="Wi-Fi Password"
                    className="px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              )}
            </div>

            <div className="mt-8 pt-6 border-t border-slate-200 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={() => {
                  if (validateStep2()) setStep(3);
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A]"
              >
                Select Plan
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3 */}
        {step === 3 && (
          <div className="bg-white border border-slate-200 rounded-xl p-8">
            <h2 className="font-display text-2xl font-bold text-[#0B1933] mb-1">
              Choose your monthly subscription plan
            </h2>
            <p className="text-sm text-slate-600 mb-6">
              New restaurants begin on a 14-day trial with pending subscription verification. Super Admin verifies payment before activating live paid billing.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
              {Object.values(PLAN_DEFINITIONS).map((plan) => {
                const selected = planId === plan.id;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => setPlanId(plan.id)}
                    className={`text-left p-5 rounded-xl border transition-colors ${
                      selected
                        ? 'border-[#0B1933] bg-[#0B1933] text-white'
                        : 'border-slate-200 bg-white text-slate-900 hover:border-slate-400'
                    }`}
                  >
                    <p
                      className={`text-xs font-semibold ${
                        selected ? 'text-cyan-300' : 'text-cyan-700'
                      }`}
                    >
                      {plan.audience}
                    </p>
                    <h3 className="font-display text-lg font-bold mt-1">{plan.name}</h3>
                    <p className="font-display text-2xl font-extrabold tabular-nums mt-2">
                      {formatInr(plan.monthlyPriceInr)}
                      <span className="text-xs font-normal opacity-80">/mo</span>
                    </p>
                    <p
                      className={`text-xs mt-2 leading-relaxed ${
                        selected ? 'text-slate-300' : 'text-slate-600'
                      }`}
                    >
                      Up to {plan.maxTables} tables · {plan.maxStaff} staff
                    </p>
                  </button>
                );
              })}
            </div>

            <label className="flex items-center gap-2.5 text-sm text-slate-700 mb-8 cursor-pointer">
              <input
                type="checkbox"
                checked={seedStarterMenu}
                onChange={(e) => setSeedStarterMenu(e.target.checked)}
                className="rounded border-slate-300"
              />
              Add 2 sample Indian dishes so my public QR menu can be tested right away
            </label>

            <div className="pt-6 border-t border-slate-200 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCompleteOnboarding}
                className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-60"
              >
                {submitting ? 'Creating Workspace & QR Codes...' : 'Launch Restaurant & Generate QRs'}
              </button>
            </div>
          </div>
        )}

        {/* STEP 4: GENERATED QR CODES */}
        {step === 4 && (
          <div className="space-y-6">
            <div className="bg-white border border-emerald-200 rounded-xl p-8 no-print">
              <div className="flex items-center gap-3 text-emerald-700 mb-2">
                <CheckCircle2 className="w-6 h-6" />
                <h2 className="font-display text-2xl font-bold text-[#0B1933]">
                  {name} is live on DineOS
                </h2>
              </div>
              <p className="text-sm text-slate-600 mb-6">
                Generated {createdQrs.length} unique signed table QR codes for{' '}
                <span className="font-mono text-slate-900 break-all">
                  {publicOrigin}/menu/{createdSlug}/&#123;tableToken&#125;
                </span>
                . Download individual PNGs or print the full sheet below.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onComplete(createdTenantId)}
                  className="px-5 py-2.5 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A]"
                >
                  Open Owner Dashboard
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50"
                >
                  <Printer className="w-4 h-4" />
                  Print All QR Standees
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {createdQrs.map((qr) => (
                <QrCodeCard
                  key={qr.tokenId}
                  restaurantName={name}
                  restaurantSlug={createdSlug}
                  tableNumber={qr.tableNumber}
                  tokenId={qr.tokenId}
                  onOpenMenu={onOpenMenu}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
