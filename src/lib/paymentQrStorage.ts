import QRCode from 'qrcode';
import { doc, getDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { DEFAULT_FREE_TRIAL_DAYS } from './domainLogic';
import { db, storage } from './firebase';
import type { PlatformBillingConfig } from '../types/domain';

const ALLOWED_SCREENSHOT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024; // 5 MB

export interface PublicBillingDisplayConfig extends PlatformBillingConfig {
  otpConfigured: boolean;
  otpProvider: string | null;
}

/**
 * Fetches Platform Payment QR & Free Trial configuration from Firestore `platformConfig/billing`,
 * falling back to non-secret `/api/public/config` environment defaults when unset.
 */
export async function fetchPlatformBillingConfig(): Promise<PublicBillingDisplayConfig> {
  let serverDefaults: {
    otp?: { configured?: boolean; provider?: string | null };
    paymentQr?: {
      upiId?: string;
      payeeName?: string;
      qrImageUrl?: string;
      configured?: boolean;
    };
  } = {};

  try {
    const res = await fetch('/api/public/config');
    if (res.ok) {
      serverDefaults = (await res.json()) as typeof serverDefaults;
    }
  } catch {
    // Fallback gracefully to Firestore-only config
  }

  let firestoreConfig: Partial<PlatformBillingConfig> = {};
  try {
    const snap = await getDoc(doc(db, 'platformConfig', 'billing'));
    if (snap.exists()) {
      firestoreConfig = snap.data() as Partial<PlatformBillingConfig>;
    }
  } catch {
    // Keep defaults if Firestore doc is not yet created
  }

  const upiId = (firestoreConfig.upiId || serverDefaults.paymentQr?.upiId || '').trim();
  const payeeName = (
    firestoreConfig.payeeName ||
    serverDefaults.paymentQr?.payeeName ||
    'DineOS Platform'
  ).trim();
  const qrImageUrl = (
    firestoreConfig.qrImageUrl ||
    serverDefaults.paymentQr?.qrImageUrl ||
    ''
  ).trim();

  return {
    id: 'billing',
    payeeName,
    upiId,
    qrImageUrl: qrImageUrl.startsWith('https://') ? qrImageUrl : undefined,
    paymentInstructions:
      firestoreConfig.paymentInstructions ||
      'Scan this official DineOS Payment QR using any UPI app (PhonePe, Google Pay, Paytm, BHIM), pay the exact plan amount, and upload your payment screenshot along with the Transaction ID / UTR below.',
    freeTrialDays:
      typeof firestoreConfig.freeTrialDays === 'number' && firestoreConfig.freeTrialDays >= 1
        ? firestoreConfig.freeTrialDays
        : DEFAULT_FREE_TRIAL_DAYS,
    otpConfigured: Boolean(serverDefaults.otp?.configured),
    otpProvider: serverDefaults.otp?.provider ?? null,
  };
}

/**
 * Builds a scannable UPI Payment QR code data URL using standard NPCI `upi://pay` URI format.
 */
export async function buildUpiPaymentQrDataUrl(params: {
  upiId: string;
  payeeName: string;
  amountInr: number;
  transactionNote: string;
}): Promise<string> {
  const query = new URLSearchParams({
    pa: params.upiId.trim(),
    pn: params.payeeName.trim().slice(0, 60),
    am: String(Math.max(1, Math.round(params.amountInr))),
    cu: 'INR',
    tn: params.transactionNote.trim().slice(0, 50),
  });
  const upiUri = `upi://pay?${query.toString()}`;
  return QRCode.toDataURL(upiUri, {
    width: 320,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0B1933', light: '#FFFFFF' },
  });
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'receipt.png';
}

export function validateScreenshotFile(file: File): string | null {
  if (!ALLOWED_SCREENSHOT_TYPES.has(file.type)) {
    return 'Only PNG, JPEG, or WebP payment screenshots are allowed.';
  }
  if (file.size <= 0 || file.size > MAX_SCREENSHOT_BYTES) {
    return 'Payment screenshot must be under 5 MB.';
  }
  return null;
}

/**
 * Uploads a hotel owner's payment screenshot to Firebase Storage under
 * `payment-screenshots/{tenantId}/{ownerUid}/{timestamp}_{filename}`.
 */
export async function uploadPaymentScreenshot(
  file: File,
  tenantId: string,
  ownerUid: string
): Promise<{ downloadUrl: string; storagePath: string }> {
  const err = validateScreenshotFile(file);
  if (err) throw new Error(err);

  const safeName = sanitizeFilename(file.name);
  const storagePath = `payment-screenshots/${tenantId}/${ownerUid}/${Date.now()}_${safeName}`;
  const storageRef = ref(storage, storagePath);

  await uploadBytes(storageRef, file, {
    contentType: file.type,
    customMetadata: {
      tenantId,
      ownerUid,
    },
  });

  const downloadUrl = await getDownloadURL(storageRef);
  return { downloadUrl, storagePath };
}

/**
 * Uploads the platform owner's Payment Gateway QR code image to Firebase Storage under
 * `platform-qr/{timestamp}_{filename}`. Restricted to Super Admin in storage.rules.
 */
export async function uploadPlatformQrImage(
  file: File
): Promise<{ downloadUrl: string; storagePath: string }> {
  const err = validateScreenshotFile(file);
  if (err) throw new Error(err);

  const safeName = sanitizeFilename(file.name);
  const storagePath = `platform-qr/${Date.now()}_${safeName}`;
  const storageRef = ref(storage, storagePath);

  await uploadBytes(storageRef, file, {
    contentType: file.type,
  });

  const downloadUrl = await getDownloadURL(storageRef);
  return { downloadUrl, storagePath };
}
