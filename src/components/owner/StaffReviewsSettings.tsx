import React, { useEffect, useMemo, useState } from 'react';
import {
  arrayUnion,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Check,
  ExternalLink,
  LifeBuoy,
  Plus,
  QrCode,
  Save,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  UserCheck,
  Wifi,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  calculateRemainingDays,
  formatInr,
  formatIstDate,
  formatIstDateTime,
  formatRoleLabel,
  getPlanDefinition,
  PLAN_DEFINITIONS,
  toDateFromFirestore,
  validateExternalHttpUrl,
  validateSafeImageDataUrl,
  validateUpiId,
  validateUpiTransactionId,
} from '../../lib/domainLogic';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  buildUpiPaymentQrDataUrl,
  fetchPlatformBillingConfig,
  type PublicBillingDisplayConfig,
  uploadPaymentScreenshot,
  validateScreenshotFile,
} from '../../lib/paymentQrStorage';
import { writeAuditLog } from '../../lib/seedData';
import type {
  DiningTable,
  PaymentRecord,
  PlanId,
  Restaurant,
  RestaurantSettings,
  ReviewRecord,
  StaffMember,
  SubscriptionRecord,
  SupportTicket,
  TenantRole,
} from '../../types/domain';
import { StatusText } from '../common/UiPrimitives';

interface StaffReviewsSettingsProps {
  section: 'staff' | 'reviews' | 'settings' | 'subscription';
  restaurant: Restaurant;
  settings: RestaurantSettings | null;
  tables: DiningTable[];
  staff: StaffMember[];
  reviews: ReviewRecord[];
  payments: PaymentRecord[];
  subscription: SubscriptionRecord | null;
  supportTickets: SupportTicket[];
  hotelSessionToken?: string | null;
  onRefresh?: () => Promise<void>;
  onOpenChangePassword?: () => void;
}

export function StaffReviewsSettings({
  section,
  restaurant,
  settings,
  tables,
  staff,
  reviews,
  payments,
  subscription,
  supportTickets,
  hotelSessionToken,
  onRefresh,
  onOpenChangePassword,
}: StaffReviewsSettingsProps) {
  const { firebaseUser, activeViewRole } = useAuth();
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // --- STAFF STATE ---
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffRole, setStaffRole] = useState<TenantRole>('waiter');
  const [staffUid, setStaffUid] = useState('');
  const [staffTables, setStaffTables] = useState<string[]>([]);
  const [savingStaff, setSavingStaff] = useState(false);

  // --- SETTINGS STATE ---
  const [gstin, setGstin] = useState(settings?.gstin || restaurant.gstin || '');
  const [invoicePrefix, setInvoicePrefix] = useState(
    settings?.invoicePrefix || restaurant.slug.slice(0, 3).toUpperCase()
  );
  const [cgstPct, setCgstPct] = useState(String(settings?.cgstPct ?? restaurant.cgstPct));
  const [sgstPct, setSgstPct] = useState(String(settings?.sgstPct ?? restaurant.sgstPct));
  const [serviceChargePct, setServiceChargePct] = useState(
    String(settings?.serviceChargePct ?? restaurant.serviceChargePct)
  );
  const [upiId, setUpiId] = useState(settings?.upiId || restaurant.upiId || '');
  const [upiQrImageUrl, setUpiQrImageUrl] = useState(
    settings?.upiQrImageUrl || restaurant.upiQrImageUrl || ''
  );
  const [openingHours, setOpeningHours] = useState(restaurant.openingHours);
  const [autoAcceptOrders, setAutoAcceptOrders] = useState(Boolean(settings?.autoAcceptOrders));
  const [allowWaiterCalls, setAllowWaiterCalls] = useState(settings?.allowWaiterCalls ?? true);
  const [wifiEnabled, setWifiEnabled] = useState(restaurant.wifiEnabled);
  const [wifiSsid, setWifiSsid] = useState(restaurant.wifiSsid || '');
  const [wifiPassword, setWifiPassword] = useState(restaurant.wifiPassword || '');
  const [googleMapsUrl, setGoogleMapsUrl] = useState(
    settings?.googleMapsUrl || restaurant.googleMapsUrl || ''
  );
  const [googleReviewUrl, setGoogleReviewUrl] = useState(
    settings?.googleReviewUrl || restaurant.googleReviewUrl || ''
  );
  const [savingSettings, setSavingSettings] = useState(false);

  // --- SUBSCRIPTION & SUPPORT STATE ---
  const [requestedPlanId, setRequestedPlanId] = useState<PlanId>(
    restaurant.planId === 'free_trial' ? 'starter' : restaurant.planId
  );
  const [utrReference, setUtrReference] = useState('');
  const [renewalScreenshotFile, setRenewalScreenshotFile] = useState<File | null>(null);
  const [renewalScreenshotPreview, setRenewalScreenshotPreview] = useState<string | null>(null);
  const [billingConfig, setBillingConfig] = useState<PublicBillingDisplayConfig | null>(null);
  const [renewalQrDataUrl, setRenewalQrDataUrl] = useState('');
  const [submittingRenewal, setSubmittingRenewal] = useState(false);
  const [gatewayStatus, setGatewayStatus] = useState<{ configured: boolean; environment: string } | null>(null);

  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketPriority, setTicketPriority] = useState<'Low' | 'Medium' | 'High'>('Medium');
  const [submittingTicket, setSubmittingTicket] = useState(false);

  useEffect(() => {
    setGstin(settings?.gstin || restaurant.gstin || '');
    setInvoicePrefix(settings?.invoicePrefix || restaurant.slug.slice(0, 3).toUpperCase());
    setCgstPct(String(settings?.cgstPct ?? restaurant.cgstPct));
    setSgstPct(String(settings?.sgstPct ?? restaurant.sgstPct));
    setServiceChargePct(String(settings?.serviceChargePct ?? restaurant.serviceChargePct));
    setUpiId(settings?.upiId || restaurant.upiId || '');
    setUpiQrImageUrl(settings?.upiQrImageUrl || restaurant.upiQrImageUrl || '');
    setOpeningHours(restaurant.openingHours);
    setAutoAcceptOrders(Boolean(settings?.autoAcceptOrders));
    setAllowWaiterCalls(settings?.allowWaiterCalls ?? true);
    setWifiEnabled(restaurant.wifiEnabled);
    setWifiSsid(restaurant.wifiSsid || '');
    setWifiPassword(restaurant.wifiPassword || '');
    setGoogleMapsUrl(settings?.googleMapsUrl || restaurant.googleMapsUrl || '');
    setGoogleReviewUrl(settings?.googleReviewUrl || restaurant.googleReviewUrl || '');
    setRequestedPlanId(restaurant.planId === 'free_trial' ? 'starter' : restaurant.planId);
  }, [restaurant, settings]);

  useEffect(() => {
    if (section !== 'subscription') return;
    let active = true;
    const loadPlatformQr = async () => {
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
            setBillingConfig({
              id: 'billing',
              upiId: ps.upiId || '',
              payeeName: ps.payeeName || 'DineOS Platform',
              qrImageUrl: qrImg || undefined,
              paymentInstructions:
                ps.paymentInstructions ||
                'Scan the official QR code, pay the exact plan amount, enter the Transaction ID / UTR, and upload your payment screenshot.',
              freeTrialDays: 5,
              otpConfigured: false,
              otpProvider: 'none',
            });
            return;
          }
        }
      } catch {
        // Fall through to Firestore config
      }
      const cfg = await fetchPlatformBillingConfig();
      if (active) setBillingConfig(cfg);
    };
    void loadPlatformQr();

    fetch('/api/payments/status')
      .then((r) => r.json())
      .then((data: { configured?: boolean; environment?: string }) => {
        if (active) {
          setGatewayStatus({
            configured: Boolean(data.configured),
            environment: data.environment || 'sandbox',
          });
        }
      })
      .catch(() => {
        if (active) setGatewayStatus({ configured: false, environment: 'sandbox' });
      });
    return () => {
      active = false;
    };
  }, [section]);

  const plan = getPlanDefinition(restaurant.planId);
  const requestedPlan = getPlanDefinition(requestedPlanId);
  const remainingDays = calculateRemainingDays(subscription?.expiryDateIso);

  useEffect(() => {
    if (section !== 'subscription') return;
    if (billingConfig?.qrImageUrl) {
      setRenewalQrDataUrl('');
      return;
    }
    if (!billingConfig?.upiId) {
      setRenewalQrDataUrl('');
      return;
    }
    let active = true;
    void buildUpiPaymentQrDataUrl({
      upiId: billingConfig.upiId,
      payeeName: billingConfig.payeeName || 'DineOS Platform',
      amountInr: requestedPlan.monthlyPriceInr,
      transactionNote: `${requestedPlan.name} - ${restaurant.name}`,
    }).then((url) => {
      if (active) setRenewalQrDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [section, billingConfig, requestedPlan, restaurant.name]);

  // --- STAFF HANDLERS ---
  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!firebaseUser && !hotelSessionToken) || !staffName.trim() || !staffEmail.trim()) return;
    if (staff.length >= plan.maxStaff) {
      setNotice({
        type: 'error',
        text: `Your ${plan.name} plan allows up to ${plan.maxStaff} staff accounts.`,
      });
      return;
    }

    setSavingStaff(true);
    setNotice(null);
    const staffId = `stf_${restaurant.tenantId.slice(-6)}_${Date.now().toString(36)}`;
    const cleanUid = staffUid.trim();

    try {
      if (hotelSessionToken) {
        const res = await fetch('/api/tenant/staff', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            name: staffName.trim().slice(0, 100),
            email: staffEmail.trim().toLowerCase().slice(0, 160),
            phone: staffPhone.trim().slice(0, 24),
            role: staffRole,
            assignedTableNumbers: staffTables,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Unable to add staff member.');
        setStaffName('');
        setStaffEmail('');
        setStaffPhone('');
        setStaffUid('');
        setStaffTables([]);
        setNotice({ type: 'success', text: `Staff member ${staffName.trim()} added.` });
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      const batch = writeBatch(db);
      batch.set(doc(db, 'staff', staffId), {
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        ...(cleanUid ? { uid: cleanUid.slice(0, 128) } : {}),
        name: staffName.trim().slice(0, 100),
        email: staffEmail.trim().toLowerCase().slice(0, 160),
        ...(staffPhone.trim() ? { phone: staffPhone.trim().slice(0, 24) } : {}),
        role: staffRole,
        status: 'active',
        assignedTableNumbers: staffTables,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // If an authenticated Firebase UID is provided, grant tenant membership immediately
      if (cleanUid && /^[a-zA-Z0-9_-]{6,128}$/.test(cleanUid)) {
        batch.set(doc(db, 'memberships', `${restaurant.tenantId}_${cleanUid}`), {
          tenantId: restaurant.tenantId,
          uid: cleanUid,
          ownerUid: restaurant.ownerUid,
          role: staffRole,
          status: 'active',
          assignedTableIds: tables
            .filter((t) => staffTables.includes(t.tableNumber))
            .map((t) => t.id),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'restaurants', restaurant.tenantId), {
          memberUids: arrayUnion(cleanUid),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();

      await writeAuditLog({
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        actorRole: activeViewRole,
        action: 'CREATE_STAFF',
        targetCollection: 'staff',
        targetId: staffId,
        summary: `Added ${staffName.trim()} (${staffRole}) to ${restaurant.name}.`,
      });

      setStaffName('');
      setStaffEmail('');
      setStaffPhone('');
      setStaffUid('');
      setStaffTables([]);
      setNotice({ type: 'success', text: `Staff member ${staffName.trim()} added.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `staff/${staffId}`);
    } finally {
      setSavingStaff(false);
    }
  };

  const handleToggleStaffStatus = async (member: StaffMember) => {
    const nextStatus = member.status === 'active' ? 'inactive' : 'active';
    try {
      await updateDoc(doc(db, 'staff', member.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      setNotice({ type: 'success', text: `${member.name} marked ${nextStatus}.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `staff/${member.id}`);
    }
  };

  const handleDeleteStaff = async (member: StaffMember) => {
    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/staff/${encodeURIComponent(member.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${hotelSessionToken}` },
        });
        if (!res.ok) throw new Error('Unable to remove staff member.');
        setNotice({ type: 'success', text: `Removed ${member.name} from staff directory.` });
        if (onRefresh) await onRefresh();
        return;
      }

      await deleteDoc(doc(db, 'staff', member.id));
      setNotice({ type: 'success', text: `Removed ${member.name} from staff directory.` });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Delete failed.' });
      } else {
        handleFirestoreError(error, OperationType.DELETE, `staff/${member.id}`);
      }
    }
  };

  const handleHotelUpiQrUpload = (file: File | null) => {
    setNotice(null);
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setNotice({
        type: 'error',
        text: 'Only PNG, JPG, or WebP images are allowed for your Hotel UPI Payment QR (SVG is blocked for security).',
      });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setNotice({
        type: 'error',
        text: 'UPI QR image must be smaller than 2 MB.',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const check = validateSafeImageDataUrl(result);
      if (!check.valid) {
        setNotice({ type: 'error', text: check.error || 'Invalid QR image file.' });
        return;
      }
      setUpiQrImageUrl(result);
    };
    reader.readAsDataURL(file);
  };

  // --- SETTINGS HANDLER ---
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser && !hotelSessionToken) return;
    setNotice(null);

    if (upiId.trim()) {
      const upiCheck = validateUpiId(upiId.trim());
      if (!upiCheck.valid) {
        setNotice({ type: 'error', text: upiCheck.error || 'Invalid Merchant UPI ID.' });
        return;
      }
    }

    if (upiQrImageUrl.trim()) {
      const qrCheck = validateSafeImageDataUrl(upiQrImageUrl.trim());
      if (!qrCheck.valid) {
        setNotice({ type: 'error', text: qrCheck.error || 'Invalid UPI QR image.' });
        return;
      }
    }

    const mapsCheck = validateExternalHttpUrl(googleMapsUrl.trim(), 'google_maps');
    if (!mapsCheck.valid) {
      setNotice({ type: 'error', text: mapsCheck.error || 'Invalid Google Maps URL.' });
      return;
    }

    const reviewCheck = validateExternalHttpUrl(googleReviewUrl.trim(), 'google_review');
    if (!reviewCheck.valid) {
      setNotice({ type: 'error', text: reviewCheck.error || 'Invalid Google Review URL.' });
      return;
    }

    setSavingSettings(true);

    const parsedCgst = Math.max(0, Math.min(18, Number(cgstPct) || 0));
    const parsedSgst = Math.max(0, Math.min(18, Number(sgstPct) || 0));
    const parsedSvc = Math.max(0, Math.min(20, Number(serviceChargePct) || 0));

    try {
      if (hotelSessionToken) {
        const res = await fetch('/api/tenant/settings', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            gstin: gstin.trim().slice(0, 20),
            invoicePrefix: (invoicePrefix.trim() || 'DOS').slice(0, 16).toUpperCase(),
            cgstPct: parsedCgst,
            sgstPct: parsedSgst,
            serviceChargePct: parsedSvc,
            upiId: upiId.trim().slice(0, 100),
            upiQrImageUrl: upiQrImageUrl.trim(),
            openingHours: openingHours.trim().slice(0, 120) || restaurant.openingHours,
            autoAcceptOrders,
            allowWaiterCalls,
            wifiEnabled,
            wifiSsid: wifiSsid.trim().slice(0, 80),
            wifiPassword: wifiPassword.trim().slice(0, 80),
            googleMapsUrl: mapsCheck.normalizedUrl || '',
            googleReviewUrl: reviewCheck.normalizedUrl || '',
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Unable to save settings.');
        setNotice({
          type: 'success',
          text: 'Restaurant GST, UPI payment QR, Wi-Fi, Google Maps, and Google Review settings saved.',
        });
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      const batch = writeBatch(db);

      const restUpdate: Record<string, unknown> = {
        openingHours: openingHours.trim().slice(0, 120) || restaurant.openingHours,
        cgstPct: parsedCgst,
        sgstPct: parsedSgst,
        serviceChargePct: parsedSvc,
        wifiEnabled,
        updatedAt: serverTimestamp(),
      };
      if (gstin.trim()) restUpdate.gstin = gstin.trim().slice(0, 20);
      if (upiId.trim()) restUpdate.upiId = upiId.trim().slice(0, 100);
      if (upiQrImageUrl.trim()) restUpdate.upiQrImageUrl = upiQrImageUrl.trim();
      if (wifiSsid.trim()) restUpdate.wifiSsid = wifiSsid.trim().slice(0, 80);
      if (wifiPassword.trim()) restUpdate.wifiPassword = wifiPassword.trim().slice(0, 80);
      if (mapsCheck.normalizedUrl) restUpdate.googleMapsUrl = mapsCheck.normalizedUrl;
      if (reviewCheck.normalizedUrl) restUpdate.googleReviewUrl = reviewCheck.normalizedUrl;

      batch.update(doc(db, 'restaurants', restaurant.tenantId), restUpdate);

      const settingsPayload: Record<string, unknown> = {
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        invoicePrefix: (invoicePrefix.trim() || 'ROS').slice(0, 16).toUpperCase(),
        cgstPct: parsedCgst,
        sgstPct: parsedSgst,
        serviceChargePct: parsedSvc,
        autoAcceptOrders,
        allowWaiterCalls,
        wifiEnabled,
        updatedAt: serverTimestamp(),
      };
      if (gstin.trim()) settingsPayload.gstin = gstin.trim().slice(0, 20);
      if (upiId.trim()) settingsPayload.upiId = upiId.trim().slice(0, 100);
      if (upiQrImageUrl.trim()) settingsPayload.upiQrImageUrl = upiQrImageUrl.trim();
      if (wifiSsid.trim()) settingsPayload.wifiSsid = wifiSsid.trim().slice(0, 80);
      if (wifiPassword.trim()) settingsPayload.wifiPassword = wifiPassword.trim().slice(0, 80);
      if (mapsCheck.normalizedUrl) settingsPayload.googleMapsUrl = mapsCheck.normalizedUrl;
      if (reviewCheck.normalizedUrl) settingsPayload.googleReviewUrl = reviewCheck.normalizedUrl;

      batch.set(doc(db, 'restaurantSettings', restaurant.tenantId), settingsPayload, { merge: true });

      await batch.commit();

      await writeAuditLog({
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        actorRole: activeViewRole,
        action: 'UPDATE_SETTINGS',
        targetCollection: 'restaurantSettings',
        targetId: restaurant.tenantId,
        summary: `Updated GST (${parsedCgst}% + ${parsedSgst}%), UPI QR, Wi-Fi, and Google links for ${restaurant.name}.`,
      });

      setNotice({
        type: 'success',
        text: 'Restaurant GST, UPI payment QR, Wi-Fi, Google Maps, and Google Review settings saved.',
      });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({
          type: 'error',
          text: error instanceof Error ? error.message : 'Unable to save settings.',
        });
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `restaurantSettings/${restaurant.tenantId}`);
      }
    } finally {
      setSavingSettings(false);
    }
  };

  // --- SUBSCRIPTION MANUAL RENEWAL REQUEST ---
  const handleRenewalFileChange = (file: File | null) => {
    setNotice(null);
    if (!file) {
      setRenewalScreenshotFile(null);
      setRenewalScreenshotPreview(null);
      return;
    }
    const err = validateScreenshotFile(file);
    if (err) {
      setNotice({ type: 'error', text: err });
      return;
    }
    setRenewalScreenshotFile(file);
    setRenewalScreenshotPreview(URL.createObjectURL(file));
  };

  const handleRequestSubscriptionRenewal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser && !hotelSessionToken) return;
    const utrCheck = validateUpiTransactionId(utrReference);
    if (!utrCheck.valid || !utrCheck.normalized) {
      setNotice({
        type: 'error',
        text:
          utrCheck.error ||
          'Please enter a valid UPI Transaction ID / UTR (6 to 80 characters).',
      });
      return;
    }
    const cleanUtr = utrCheck.normalized;

    setSubmittingRenewal(true);
    setNotice(null);

    const targetPlan = getPlanDefinition(requestedPlanId);

    try {
      if (hotelSessionToken) {
        let screenshotDataUrl: string | undefined;
        if (renewalScreenshotFile) {
          screenshotDataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () => reject(new Error('Could not read payment screenshot.'));
            reader.readAsDataURL(renewalScreenshotFile);
          });
          const imgCheck = validateSafeImageDataUrl(screenshotDataUrl, 5 * 1024 * 1024);
          if (!imgCheck.valid) {
            throw new Error(imgCheck.error || 'Invalid payment screenshot format.');
          }
          screenshotDataUrl = imgCheck.normalized;
        }

        const res = await fetch('/api/tenant/subscription/renew', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            hotelId: restaurant.tenantId,
            planId: requestedPlanId,
            amountInr: targetPlan.monthlyPriceInr,
            upiTransactionId: cleanUtr,
            screenshotDataUrl,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Unable to submit subscription renewal.');
        }

        setUtrReference('');
        setRenewalScreenshotFile(null);
        setRenewalScreenshotPreview(null);
        setNotice({
          type: 'success',
          text: 'Payment details submitted successfully. Waiting for Super Admin verification.',
        });
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      if (!renewalScreenshotFile) {
        setNotice({
          type: 'error',
          text: 'Please upload your payment confirmation screenshot so Super Admin can verify the payment.',
        });
        return;
      }

      const paymentId = `pay_sub_${restaurant.tenantId.slice(-6)}_${Date.now().toString(36)}`;
      const duplicateLocal = subscriptionPayments.some(
        (p) => (p.gatewayReference || '').trim().toUpperCase() === utrCheck.comparisonKey
      );
      if (duplicateLocal) {
        setNotice({
          type: 'error',
          text: 'This UPI Transaction ID / UTR has already been submitted. Duplicate payment submissions are not allowed.',
        });
        return;
      }

      const uploaded = await uploadPaymentScreenshot(
        renewalScreenshotFile,
        restaurant.tenantId,
        firebaseUser.uid
      );

      const batch = writeBatch(db);
      batch.set(doc(db, 'payments', paymentId), {
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        paymentType: 'subscription',
        referenceId: subscription?.id || restaurant.tenantId,
        planId: requestedPlanId,
        planName: targetPlan.name,
        hotelName: restaurant.name,
        durationDays: targetPlan.durationDays || 30,
        amountInr: targetPlan.monthlyPriceInr,
        method: 'UPI',
        gatewayProvider: 'manual',
        gatewayReference: cleanUtr,
        screenshotUrl: uploaded.downloadUrl,
        screenshotPath: uploaded.storagePath,
        status: 'pending_verification',
        notes: `Owner submitted QR payment proof for ${targetPlan.name} plan`,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (subscription) {
        batch.update(doc(db, 'subscriptions', subscription.id), {
          renewalStatus: 'pending_verification',
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setUtrReference('');
      setRenewalScreenshotFile(null);
      setRenewalScreenshotPreview(null);
      setNotice({
        type: 'success',
        text: 'Payment details submitted successfully. Waiting for Super Admin verification.',
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to submit payment proof.';
      setNotice({ type: 'error', text: msg });
    } finally {
      setSubmittingRenewal(false);
    }
  };

  // --- SUPPORT TICKET HANDLER ---
  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !ticketSubject.trim() || !ticketMessage.trim()) return;
    setSubmittingTicket(true);
    setNotice(null);
    const ticketId = `tkt_${restaurant.tenantId.slice(-6)}_${Date.now().toString(36)}`;
    try {
      await setDoc(doc(db, 'supportTickets', ticketId), {
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        restaurantName: restaurant.name,
        subject: ticketSubject.trim().slice(0, 140),
        message: ticketMessage.trim().slice(0, 1000),
        priority: ticketPriority,
        status: 'Open',
        createdByUid: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTicketSubject('');
      setTicketMessage('');
      setNotice({ type: 'success', text: 'Support ticket submitted to the DineOS platform team.' });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `supportTickets/${ticketId}`);
    } finally {
      setSubmittingTicket(false);
    }
  };

  // --- REVIEW METRICS ---
  const reviewMetrics = useMemo(() => {
    if (reviews.length === 0) return { avg: 0, dist: [0, 0, 0, 0, 0] };
    const sum = reviews.reduce((acc, r) => acc + r.rating, 0);
    const dist = [5, 4, 3, 2, 1].map((star) => reviews.filter((r) => r.rating === star).length);
    return { avg: sum / reviews.length, dist };
  }, [reviews]);

  const subscriptionPayments = useMemo(
    () => payments.filter((p) => p.paymentType === 'subscription'),
    [payments]
  );

  // ===========================================================================
  // RENDER: STAFF MANAGEMENT
  // ===========================================================================
  if (section === 'staff') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            Staff &amp; Role Permissions
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {staff.length} / {plan.maxStaff} team members · Assign Managers, Waiters, and Kitchen Staff isolated to {restaurant.name}
          </p>
        </div>

        {notice && (
          <div
            className={`text-sm px-4 py-3 rounded-lg border ${
              notice.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {notice.text}
          </div>
        )}

        <form
          onSubmit={handleAddStaff}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
            <Plus className="w-4 h-4 text-cyan-700" />
            Add Restaurant Team Member
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                placeholder="e.g. Priya Deshpande"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
              <input
                type="email"
                required
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="priya@restaurant.in"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Role *</label>
              <select
                value={staffRole}
                onChange={(e) => setStaffRole(e.target.value as TenantRole)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="manager">Manager (Operations &amp; Billing)</option>
                <option value="waiter">Waiter (Tables, Orders &amp; Calls)</option>
                <option value="kitchen_staff">Kitchen Staff (KDS Queue Only)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="tel"
                value={staffPhone}
                onChange={(e) => setStaffPhone(e.target.value)}
                placeholder="+91 98220 00000"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Linked Firebase Account UID (Optional — grants direct login access)
              </label>
              <input
                type="text"
                value={staffUid}
                onChange={(e) => setStaffUid(e.target.value)}
                placeholder="Paste staff user's Firebase UID to link their membership"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
              />
            </div>
          </div>

          {tables.length > 0 && (staffRole === 'waiter' || staffRole === 'manager') && (
            <div>
              <span className="block text-xs font-medium text-slate-700 mb-2">
                Assigned Tables
              </span>
              <div className="flex flex-wrap gap-2">
                {tables.map((t) => {
                  const selected = staffTables.includes(t.tableNumber);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        setStaffTables((prev) =>
                          selected
                            ? prev.filter((n) => n !== t.tableNumber)
                            : [...prev, t.tableNumber]
                        )
                      }
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border ${
                        selected
                          ? 'bg-[#0B1933] text-white border-[#0B1933]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {t.tableNumber}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingStaff}
              className="px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50"
            >
              {savingStaff ? 'Saving...' : 'Add Team Member'}
            </button>
          </div>
        </form>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 px-4">Team Member</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Assigned Tables</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {staff.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500">
                      No staff members added yet.
                    </td>
                  </tr>
                ) : (
                  staff.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{m.name}</div>
                        <div className="text-xs text-slate-500">
                          {m.email}
                          {m.phone ? ` · ${m.phone}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-800">{formatRoleLabel(m.role)}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {m.assignedTableNumbers.length > 0 ? m.assignedTableNumbers.join(', ') : 'All / Kitchen'}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={m.status === 'active' ? 'Active' : 'Inactive'} />
                      </td>
                      <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleStaffStatus(m)}
                          className="text-xs font-medium text-cyan-800 hover:text-cyan-950"
                        >
                          {m.status === 'active' ? 'Deactivate' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteStaff(m)}
                          className="p-1 text-slate-400 hover:text-red-700 align-middle"
                          title="Remove staff"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // RENDER: CUSTOMER FEEDBACK & GOOGLE REVIEWS DASHBOARD
  // ===========================================================================
  if (section === 'reviews') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
              Guest Feedback &amp; Google Reviews
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Direct dining ratings submitted from table QR menus · External Google Review link uses your authentic Google Business URL
            </p>
          </div>
          {restaurant.googleReviewUrl && (
            <a
              href={restaurant.googleReviewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border border-slate-200 bg-white text-slate-800 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              Open Configured Google Review Link
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-center">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Average Dining Rating
            </span>
            <div className="flex items-baseline gap-2 mt-2">
              <span className="font-display text-4xl font-bold text-slate-900 tabular-nums">
                {reviews.length > 0 ? reviewMetrics.avg.toFixed(1) : '—'}
              </span>
              <span className="text-sm text-slate-500">/ 5.0</span>
            </div>
            <div className="flex items-center gap-1 mt-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <Star
                  key={n}
                  className={`w-4 h-4 ${
                    n <= Math.round(reviewMetrics.avg)
                      ? 'text-amber-500 fill-amber-500'
                      : 'text-slate-200'
                  }`}
                />
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-2">
              Based on {reviews.length} verified table QR review(s)
            </p>
          </div>

          <div className="md:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-2.5">
            <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">
              Rating Breakdown
            </h2>
            {[5, 4, 3, 2, 1].map((star, idx) => {
              const count = reviewMetrics.dist[idx];
              const pct = reviews.length > 0 ? Math.round((count / reviews.length) * 100) : 0;
              return (
                <div key={star} className="flex items-center gap-3 text-xs">
                  <span className="w-12 font-medium text-slate-700 tabular-nums">{star} Star</span>
                  <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0B1933] rounded-full"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="w-10 text-right text-slate-500 tabular-nums">{count}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {reviews.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              No guest reviews submitted yet. Customers can rate their meal directly from the table QR menu.
            </div>
          ) : (
            reviews.map((rev) => (
              <div key={rev.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-semibold text-sm text-slate-900">{rev.customerName}</span>
                    {rev.tableNumber && (
                      <span className="text-xs text-slate-500">· Table {rev.tableNumber}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 mt-1">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Star
                        key={n}
                        className={`w-3.5 h-3.5 ${
                          n <= rev.rating ? 'text-amber-500 fill-amber-500' : 'text-slate-200'
                        }`}
                      />
                    ))}
                  </div>
                  {rev.comment && (
                    <p className="text-sm text-slate-700 mt-2 leading-relaxed">{rev.comment}</p>
                  )}
                </div>
                <span className="text-xs text-slate-400 shrink-0">
                  {formatIstDateTime(rev.createdAt)}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  // ===========================================================================
  // RENDER: RESTAURANT & TAX SETTINGS
  // ===========================================================================
  if (section === 'settings') {
    return (
      <div className="space-y-6 max-w-4xl">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            Restaurant, GST Tax &amp; Guest Wi-Fi Settings
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Configure invoicing rates (INR), guest Wi-Fi visibility, and your official Google Review link
          </p>
        </div>

        {notice && (
          <div
            className={`text-sm px-4 py-3 rounded-lg border ${
              notice.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {notice.text}
          </div>
        )}

        {onOpenChangePassword && (
          <div className="bg-[#FBF7F0] border border-[#E5D9C5] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#141110]">
                Hotel Account Security
              </h2>
              <p className="text-xs text-stone-600 mt-0.5">
                Login ID: <strong className="font-mono text-[#6B1D2A]">{restaurant.loginId || restaurant.slug}</strong> · Update your temporary or existing login password anytime.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenChangePassword}
              className="px-4 py-2 text-xs font-semibold bg-[#6B1D2A] text-white rounded-lg hover:bg-[#521520] whitespace-nowrap"
            >
              Change Login Password
            </button>
          </div>
        )}

        <form onSubmit={handleSaveSettings} className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Indian GST &amp; Billing Configuration
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN (Optional)</label>
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value)}
                  placeholder="27AABCS1429B1Z5"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Prefix</label>
                <input
                  type="text"
                  required
                  value={invoicePrefix}
                  onChange={(e) => setInvoicePrefix(e.target.value)}
                  placeholder="SCP"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Hotel Merchant UPI ID (Dynamic Bill QR)
                </label>
                <input
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="yourrestaurant@okaxis"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                />
              </div>
            </div>

            {/* Hotel UPI Payment QR Image Upload */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <QrCode className="w-4 h-4 text-cyan-700" />
                  Hotel Customer Payment QR Image (Optional)
                </div>
                <p className="text-[11px] text-slate-500 max-w-md leading-relaxed">
                  Upload your restaurant&apos;s official UPI QR (PNG/JPG/WebP, max 2 MB) or rely on the dynamic exact-amount QR generated from your Merchant UPI ID above. Isolated strictly to {restaurant.name}.
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-100">
                    <Upload className="w-3.5 h-3.5 text-cyan-700" />
                    {upiQrImageUrl ? 'Replace UPI QR Image' : 'Upload UPI QR Image'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleHotelUpiQrUpload(e.target.files?.[0] || null)}
                    />
                  </label>
                  {upiQrImageUrl && (
                    <button
                      type="button"
                      onClick={() => setUpiQrImageUrl('')}
                      className="px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 bg-white rounded-lg hover:bg-red-50"
                    >
                      Remove QR
                    </button>
                  )}
                </div>
              </div>
              {upiQrImageUrl && (
                <img
                  src={upiQrImageUrl}
                  alt="Hotel UPI QR Preview"
                  className="w-28 h-28 object-contain bg-white border border-slate-200 rounded-lg p-1.5 shrink-0"
                />
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">CGST (%)</label>
                <input
                  type="number"
                  min={0}
                  max={18}
                  step="0.5"
                  value={cgstPct}
                  onChange={(e) => setCgstPct(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">SGST (%)</label>
                <input
                  type="number"
                  min={0}
                  max={18}
                  step="0.5"
                  value={sgstPct}
                  onChange={(e) => setSgstPct(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Service Charge (%)</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  step="0.5"
                  value={serviceChargePct}
                  onChange={(e) => setServiceChargePct(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Opening Hours (IST)</label>
              <input
                type="text"
                value={openingHours}
                onChange={(e) => setOpeningHours(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap gap-6 pt-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={allowWaiterCalls}
                  onChange={(e) => setAllowWaiterCalls(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Allow customers to request a waiter from QR menu
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={autoAcceptOrders}
                  onChange={(e) => setAutoAcceptOrders(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Show instant acceptance indicator on KDS
              </label>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                <Wifi className="w-4 h-4 text-cyan-700" />
                Guest Wi-Fi &amp; Google Reviews
              </h2>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={wifiEnabled}
                  onChange={(e) => setWifiEnabled(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Show Wi-Fi credentials on public QR menu
              </label>
            </div>

            {wifiEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Wi-Fi Network Name (SSID)</label>
                  <input
                    type="text"
                    value={wifiSsid}
                    onChange={(e) => setWifiSsid(e.target.value)}
                    placeholder="MyRestaurant_Guest"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Guest Wi-Fi Password</label>
                  <input
                    type="text"
                    value={wifiPassword}
                    onChange={(e) => setWifiPassword(e.target.value)}
                    placeholder="GuestPass2026"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Google Maps Location URL (Optional)
                </label>
                <input
                  type="url"
                  value={googleMapsUrl}
                  onChange={(e) => setGoogleMapsUrl(e.target.value)}
                  placeholder="https://maps.google.com/?q=Your+Restaurant"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Shown to customers on your public menu and bill screen when configured.
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Official Google Review URL (Rate Your Experience)
                </label>
                <input
                  type="url"
                  value={googleReviewUrl}
                  onChange={(e) => setGoogleReviewUrl(e.target.value)}
                  placeholder="https://g.page/r/your-restaurant-id/review"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Displays the &ldquo;Give Feedback on Google&rdquo; button after meal/bill completion.
                </p>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {savingSettings ? 'Saving Settings...' : 'Save Restaurant Settings'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // ===========================================================================
  // RENDER: SUBSCRIPTION, PAYMENTS & SUPPORT TICKETS
  // ===========================================================================
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
          Subscription Plan &amp; Platform Support
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Transparent INR monthly billing · Subscriptions activate only upon Super Admin payment verification or verified Cashfree webhook
        </p>
      </div>

      {notice && (
        <div
          className={`text-sm px-4 py-3 rounded-lg border ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Current Subscription Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-5">
        <div>
          <span className="text-xs text-slate-500 uppercase tracking-wider">Hotel &amp; Login ID</span>
          <div className="font-display text-base font-bold text-slate-900 mt-1 truncate">
            {restaurant.name}
          </div>
          <p className="text-xs font-mono text-cyan-800 mt-0.5">
            {restaurant.loginId || `/${restaurant.slug}`}
          </p>
        </div>
        <div>
          <span className="text-xs text-slate-500 uppercase tracking-wider">Current Plan</span>
          <div className="font-display text-lg font-bold text-slate-900 mt-1">
            {subscription?.planName || plan.name}
          </div>
          <p className="text-xs text-slate-600 tabular-nums mt-0.5">
            {plan.isTrial ? `Free (${subscription?.durationDays || 5} days)` : `${formatInr(plan.monthlyPriceInr)} / month`}
          </p>
        </div>
        <div>
          <span className="text-xs text-slate-500 uppercase tracking-wider">Subscription Status</span>
          <div className="mt-1.5">
            <StatusText status={subscription?.status || restaurant.status} />
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {subscription?.status === 'trial'
              ? `${remainingDays} trial day(s) left`
              : `Renewal: ${subscription?.renewalStatus || 'manual'}`}
          </p>
        </div>
        <div>
          <span className="text-xs text-slate-500 uppercase tracking-wider">Expiry Date</span>
          <div className="text-sm font-semibold text-slate-900 mt-1">
            {subscription ? formatIstDate(subscription.expiryDateIso) : '—'}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {remainingDays > 0 ? `${remainingDays} day(s) remaining` : 'Expired'}
          </p>
        </div>
        <div>
          <span className="text-xs text-slate-500 uppercase tracking-wider">Latest Payment</span>
          <div className="mt-1.5">
            {subscriptionPayments.length > 0 ? (
              <StatusText
                status={
                  [...subscriptionPayments].sort(
                    (a, b) =>
                      toDateFromFirestore(b.createdAt).getTime() -
                      toDateFromFirestore(a.createdAt).getTime()
                  )[0].status
                }
              />
            ) : (
              <span className="text-xs font-medium text-slate-500">
                {plan.isTrial ? 'Free Trial (₹0)' : 'No payment yet'}
              </span>
            )}
          </div>
          {subscriptionPayments.some((p) => p.rejectionReason) && (
            <p className="text-[11px] text-red-600 mt-1 line-clamp-2">
              {subscriptionPayments.find((p) => p.rejectionReason)?.rejectionReason}
            </p>
          )}
        </div>
      </div>

      {/* Paid Plan Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {Object.values(PLAN_DEFINITIONS)
          .filter((p) => !p.isTrial)
          .map((p) => {
            const isCurrent = p.id === restaurant.planId;
            return (
              <div
                key={p.id}
                className={`bg-white border rounded-xl p-5 flex flex-col justify-between ${
                  isCurrent ? 'border-[#0B1933] ring-1 ring-[#0B1933]/10' : 'border-slate-200'
                }`}
              >
                <div>
                  <div className="flex items-baseline justify-between mb-1">
                    <h3 className="font-display font-bold text-slate-900">{p.name}</h3>
                    {isCurrent && (
                      <span className="text-xs font-semibold text-cyan-800">Current Plan</span>
                    )}
                  </div>
                  <div className="font-display text-2xl font-bold text-slate-900 tabular-nums mb-2">
                    {formatInr(p.monthlyPriceInr)}
                    <span className="text-xs font-normal text-slate-500"> / {p.durationDays} days</span>
                  </div>
                  <p className="text-xs text-slate-500 mb-4">{p.audience}</p>
                  <ul className="space-y-1.5 text-xs text-slate-700">
                    {p.featureLabels.map((lbl) => (
                      <li key={lbl} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-cyan-700 shrink-0 mt-0.5" />
                        <span>{lbl}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => setRequestedPlanId(p.id)}
                  className={`mt-5 w-full py-2 text-xs font-medium rounded-lg border transition-colors ${
                    requestedPlanId === p.id
                      ? 'bg-[#0B1933] text-white border-[#0B1933]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {requestedPlanId === p.id ? 'Selected for Renewal / Upgrade' : `Select ${p.name}`}
                </button>
              </div>
            );
          })}
      </div>

      {/* Platform Payment QR & Manual Verification Submission */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleRequestSubscriptionRenewal}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
            <QrCode className="w-4 h-4 text-cyan-700" />
            Pay via Official DineOS QR &amp; Upload Proof
          </h2>

          {/* Platform Payment QR Box */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-center gap-4">
            {billingConfig?.qrImageUrl ? (
              <img
                src={billingConfig.qrImageUrl}
                alt="Official DineOS Payment QR"
                className="w-36 h-36 object-contain bg-white border border-slate-200 rounded-lg p-1.5 shrink-0"
              />
            ) : renewalQrDataUrl ? (
              <img
                src={renewalQrDataUrl}
                alt="DineOS UPI Payment QR"
                className="w-36 h-36 object-contain bg-white border border-slate-200 rounded-lg p-1.5 shrink-0"
              />
            ) : (
              <div className="w-36 h-36 rounded-lg border border-dashed border-slate-300 bg-white flex items-center justify-center text-[11px] text-slate-400 text-center p-3 shrink-0">
                Platform Payment QR pending Super Admin setup
              </div>
            )}
            <div className="text-xs space-y-1.5">
              <p className="font-semibold text-slate-900">
                Payee: {billingConfig?.payeeName || 'DineOS Platform'}
              </p>
              {billingConfig?.upiId && (
                <p className="font-mono text-slate-700">UPI ID: {billingConfig.upiId}</p>
              )}
              <p className="text-slate-700">
                Amount:{' '}
                <strong className="text-[#0B1933] text-sm">
                  {formatInr(requestedPlan.monthlyPriceInr)}
                </strong>{' '}
                ({requestedPlan.name} · {requestedPlan.durationDays} days)
              </p>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                {billingConfig?.paymentInstructions ||
                  'Scan the official QR code, pay the exact plan amount, enter the Transaction ID / UTR, and upload your payment screenshot.'}
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Selected Subscription Plan
            </label>
            <select
              value={requestedPlanId}
              onChange={(e) => setRequestedPlanId(e.target.value as PlanId)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              {Object.values(PLAN_DEFINITIONS)
                .filter((p) => !p.isTrial)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {formatInr(p.monthlyPriceInr)} ({p.durationDays} days)
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              UPI Transaction ID / UTR Reference *
            </label>
            <input
              type="text"
              required
              minLength={6}
              value={utrReference}
              onChange={(e) => setUtrReference(e.target.value)}
              placeholder="e.g. UTR432901884210"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Payment Screenshot (PNG / JPG / WebP, max 5 MB) *
            </label>
            <label className="flex items-center justify-center gap-2 px-4 py-3 border-2 border-dashed border-slate-300 rounded-lg cursor-pointer hover:border-[#0B1933] hover:bg-slate-50 text-xs font-medium text-slate-700">
              <Upload className="w-4 h-4 text-cyan-700" />
              <span>
                {renewalScreenshotFile
                  ? renewalScreenshotFile.name
                  : 'Upload Payment Confirmation Screenshot'}
              </span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => handleRenewalFileChange(e.target.files?.[0] || null)}
              />
            </label>
            {renewalScreenshotPreview && (
              <div className="mt-2 p-2 border border-slate-200 rounded-lg bg-slate-50">
                <img
                  src={renewalScreenshotPreview}
                  alt="Payment screenshot preview"
                  className="max-h-32 mx-auto rounded object-contain"
                />
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={submittingRenewal}
            className="w-full px-4 py-2.5 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50"
          >
            {submittingRenewal
              ? 'Uploading Proof & Submitting...'
              : 'Submit Payment for Super Admin Verification'}
          </button>

          <div className="pt-3 border-t border-slate-100 text-xs text-slate-500 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-cyan-700 shrink-0 mt-0.5" />
            <span>
              Paid plans never auto-activate. Automated Cashfree status:{' '}
              <strong>
                {gatewayStatus?.configured
                  ? `Configured (${gatewayStatus.environment})`
                  : 'Manual Super Admin QR Verification Active'}
              </strong>
              .
            </span>
          </div>
        </form>

        {/* Raise Platform Support Ticket */}
        <form
          onSubmit={handleCreateTicket}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-cyan-700" />
            Platform Support Ticket
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Subject *</label>
              <input
                type="text"
                required
                minLength={3}
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                placeholder="e.g. Upgrade to Premium or GST invoice question"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
              <select
                value={ticketPriority}
                onChange={(e) => setTicketPriority(e.target.value as 'Low' | 'Medium' | 'High')}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Details *</label>
            <textarea
              rows={3}
              required
              minLength={5}
              value={ticketMessage}
              onChange={(e) => setTicketMessage(e.target.value)}
              placeholder="Describe how our team can help..."
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>

          <button
            type="submit"
            disabled={submittingTicket}
            className="px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50"
          >
            {submittingTicket ? 'Submitting...' : 'Submit Support Ticket'}
          </button>

          {supportTickets.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <span className="text-xs font-semibold text-slate-700">Recent Tickets</span>
              {supportTickets.slice(0, 3).map((t) => (
                <div key={t.id} className="text-xs border border-slate-200 rounded-lg p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{t.subject}</span>
                    <StatusText status={t.status} />
                  </div>
                  {t.adminResponse && (
                    <p className="text-cyan-900 mt-1 bg-cyan-50/70 p-2 rounded">
                      Reply: {t.adminResponse}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </form>
      </div>

      {/* Subscription Payment History */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-cyan-700" />
            Subscription Payment History
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-4">Date (IST)</th>
                <th className="py-3 px-4">Plan</th>
                <th className="py-3 px-4">Reference / UTR</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Amount (INR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {subscriptionPayments.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No subscription transactions recorded yet.
                  </td>
                </tr>
              ) : (
                subscriptionPayments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {formatIstDateTime(p.createdAt)}
                    </td>
                    <td className="py-3 px-4 capitalize font-medium text-slate-900">
                      {p.planId || restaurant.planId}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">
                      {p.gatewayReference || '—'}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={p.status} />
                    </td>
                    <td className="py-3 px-4 text-right font-semibold tabular-nums text-slate-900">
                      {formatInr(p.amountInr)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
