import type { MenuItem } from '../types/domain';

export const CART_EXPIRY_MS = 30 * 60 * 1000; // 30 minutes after last activity
export const ORDER_REF_EXPIRY_MS = 4 * 60 * 60 * 1000; // 4 hours for active dine-in order tracking

const CUSTOMER_DEVICE_SESSION_KEY = 'dineos_customer_session_v1';
const CART_KEY_PREFIX = 'dineos_qr_cart_v1::';
const ORDER_REF_KEY_PREFIX = 'dineos_qr_order_ref_v1::';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

/**
 * Persisted cart item stores ONLY dish identifiers, quantities, option names,
 * and customer instructions — NEVER prices or totals. Live prices and availability
 * are always recomputed from the fresh backend catalog on load and order submission.
 */
export interface PersistedCartItem {
  dishId: string;
  quantity: number;
  variantName?: string;
  addonNames: string[];
  instructions?: string;
}

export interface PersistedCartRecord {
  version: 1;
  customerSessionId: string;
  restaurantSlug: string;
  tableToken: string;
  draftIdempotencyKey: string;
  items: PersistedCartItem[];
  orderNotes?: string;
  customerName?: string;
  updatedAtMs: number;
  expiresAtMs: number;
}

export interface PersistedOrderReference {
  version: 1;
  customerSessionId: string;
  restaurantSlug: string;
  tableToken: string;
  orderId: string;
  orderNumber: string;
  orderReference: string;
  placedAtMs: number;
  expiresAtMs: number;
}

export interface RehydratedCartLine {
  key: string;
  menuItem: MenuItem;
  quantity: number;
  variantName?: string;
  addonNames: string[];
  instructions?: string;
}

export interface StorageOptions {
  storage?: StorageLike | null;
  nowMs?: number;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage blocked in restricted browser mode
  }
  return null;
}

function generateSecureOpaqueId(prefix: string): string {
  try {
    if (typeof globalThis.crypto !== 'undefined') {
      if (typeof globalThis.crypto.randomUUID === 'function') {
        return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '')}`;
      }
      if (typeof globalThis.crypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(16);
        globalThis.crypto.getRandomValues(bytes);
        const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        return `${prefix}_${hex}`;
      }
    }
  } catch {
    // Fallback below if Web Crypto is unavailable
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function normalizeSlug(slug: string): string {
  return (slug || '').trim().toLowerCase();
}

export function normalizeToken(token: string): string {
  return (token || '').trim();
}

export function buildCartStorageKey(restaurantSlug: string, tableToken: string): string {
  return `${CART_KEY_PREFIX}${normalizeSlug(restaurantSlug)}::${normalizeToken(tableToken)}`;
}

export function buildOrderRefStorageKey(restaurantSlug: string, tableToken: string): string {
  return `${ORDER_REF_KEY_PREFIX}${normalizeSlug(restaurantSlug)}::${normalizeToken(tableToken)}`;
}

export function buildCartLineKey(
  dishId: string,
  variantName?: string,
  addonNames: string[] = [],
  instructions?: string
): string {
  const cleanNote = (instructions || '').trim().slice(0, 200);
  return `${dishId}::${variantName || ''}::${[...addonNames].sort().join(',')}::${cleanNote}`;
}

export function generateDraftIdempotencyKey(restaurantSlug: string, tableToken: string): string {
  const slugPart = normalizeSlug(restaurantSlug)
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  const tokenPart = normalizeToken(tableToken)
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-6);
  const rand = generateSecureOpaqueId('d').slice(2, 14);
  return `idem_${slugPart || 'dine'}_${tokenPart || 'tbl'}_${rand}`.slice(0, 64);
}

/**
 * Returns a persistent anonymous customer device session identifier stored strictly
 * in the customer's own browser. Kept separate from table QR tokens and order references.
 */
export function getOrCreateCustomerDeviceSessionId(options: StorageOptions = {}): string {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  if (!storage) {
    return generateSecureOpaqueId('csess');
  }
  try {
    const existing = storage.getItem(CUSTOMER_DEVICE_SESSION_KEY);
    if (existing && /^csess_[a-zA-Z0-9_-]{12,64}$/.test(existing)) {
      return existing;
    }
    const created = generateSecureOpaqueId('csess');
    storage.setItem(CUSTOMER_DEVICE_SESSION_KEY, created);
    return created;
  } catch {
    return generateSecureOpaqueId('csess');
  }
}

export function savePersistedCart(
  input: {
    restaurantSlug: string;
    tableToken: string;
    items: PersistedCartItem[];
    orderNotes?: string;
    customerName?: string;
    draftIdempotencyKey?: string;
  },
  options: StorageOptions = {}
): PersistedCartRecord | null {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const slug = normalizeSlug(input.restaurantSlug);
  const token = normalizeToken(input.tableToken);
  if (!storage || !slug || !token) return null;

  const key = buildCartStorageKey(slug, token);
  const sanitizedItems: PersistedCartItem[] = [];
  for (const raw of input.items || []) {
    const dishId = typeof raw.dishId === 'string' ? raw.dishId.trim() : '';
    const quantity = Math.floor(Number(raw.quantity || 0));
    if (!dishId || quantity < 1) continue;
    const clampedQty = Math.min(20, quantity);
    const variantName =
      typeof raw.variantName === 'string' && raw.variantName.trim()
        ? raw.variantName.trim().slice(0, 80)
        : undefined;
    const addonNames = Array.isArray(raw.addonNames)
      ? raw.addonNames
          .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
          .map((a) => a.trim().slice(0, 80))
      : [];
    const instructions =
      typeof raw.instructions === 'string' && raw.instructions.trim()
        ? raw.instructions.trim().slice(0, 200)
        : undefined;

    sanitizedItems.push({
      dishId,
      quantity: clampedQty,
      ...(variantName ? { variantName } : {}),
      addonNames,
      ...(instructions ? { instructions } : {}),
    });
  }

  // When the cart becomes empty, remove the persisted record cleanly
  if (sanitizedItems.length === 0) {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore storage removal errors
    }
    return null;
  }

  const nowMs = options.nowMs ?? Date.now();
  const customerSessionId = getOrCreateCustomerDeviceSessionId({ storage });
  const draftIdempotencyKey =
    (input.draftIdempotencyKey || '').trim().slice(0, 64) ||
    generateDraftIdempotencyKey(slug, token);

  const record: PersistedCartRecord = {
    version: 1,
    customerSessionId,
    restaurantSlug: slug,
    tableToken: token,
    draftIdempotencyKey,
    items: sanitizedItems,
    ...(input.orderNotes && input.orderNotes.trim()
      ? { orderNotes: input.orderNotes.trim().slice(0, 300) }
      : {}),
    ...(input.customerName && input.customerName.trim()
      ? { customerName: input.customerName.trim().slice(0, 80) }
      : {}),
    updatedAtMs: nowMs,
    expiresAtMs: nowMs + CART_EXPIRY_MS,
  };

  try {
    storage.setItem(key, JSON.stringify(record));
  } catch {
    // Ignore quota or privacy mode errors
  }

  return record;
}

export function loadPersistedCart(
  restaurantSlug: string,
  tableToken: string,
  options: StorageOptions = {}
): { status: 'none' | 'expired' | 'found'; cart: PersistedCartRecord | null } {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const slug = normalizeSlug(restaurantSlug);
  const token = normalizeToken(tableToken);
  if (!storage || !slug || !token) {
    return { status: 'none', cart: null };
  }

  const key = buildCartStorageKey(slug, token);
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return { status: 'none', cart: null };
  }
  if (!raw) {
    return { status: 'none', cart: null };
  }

  try {
    const parsed = JSON.parse(raw) as Partial<PersistedCartRecord>;
    if (
      parsed.version !== 1 ||
      normalizeSlug(parsed.restaurantSlug || '') !== slug ||
      normalizeToken(parsed.tableToken || '') !== token ||
      !Array.isArray(parsed.items) ||
      typeof parsed.expiresAtMs !== 'number' ||
      typeof parsed.updatedAtMs !== 'number'
    ) {
      storage.removeItem(key);
      return { status: 'none', cart: null };
    }

    // Ensure cart belongs to this device's anonymous customer session
    const currentDeviceSession = getOrCreateCustomerDeviceSessionId({ storage });
    if (parsed.customerSessionId !== currentDeviceSession) {
      storage.removeItem(key);
      return { status: 'none', cart: null };
    }

    const nowMs = options.nowMs ?? Date.now();
    if (nowMs >= parsed.expiresAtMs || nowMs - parsed.updatedAtMs >= CART_EXPIRY_MS) {
      storage.removeItem(key);
      return { status: 'expired', cart: null };
    }

    if (parsed.items.length === 0) {
      storage.removeItem(key);
      return { status: 'none', cart: null };
    }

    return { status: 'found', cart: parsed as PersistedCartRecord };
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // ignore
    }
    return { status: 'none', cart: null };
  }
}

export function clearPersistedCart(
  restaurantSlug: string,
  tableToken: string,
  options: StorageOptions = {}
): void {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const slug = normalizeSlug(restaurantSlug);
  const token = normalizeToken(tableToken);
  if (!storage || !slug || !token) return;
  try {
    storage.removeItem(buildCartStorageKey(slug, token));
  } catch {
    // ignore
  }
}

/**
 * Rebuilds live cart lines strictly from the fresh backend menu catalog.
 * Never trusts any price or availability information from browser storage.
 */
export function rehydrateCartFromLiveMenu(
  persisted: PersistedCartRecord,
  liveMenuItems: MenuItem[]
): {
  lines: RehydratedCartLine[];
  removedUnavailableCount: number;
  hasValidItems: boolean;
} {
  const menuById = new Map<string, MenuItem>();
  for (const item of liveMenuItems) {
    if (!item.isDraft && item.isActive !== false && item.priceInr > 0 && item.isAvailable) {
      menuById.set(item.id, item);
    }
  }

  const linesByKey = new Map<string, RehydratedCartLine>();
  let removedUnavailableCount = 0;

  for (const saved of persisted.items) {
    const liveItem = menuById.get(saved.dishId);
    if (!liveItem) {
      removedUnavailableCount += 1;
      continue;
    }

    // Validate saved variant against live item variants
    let validVariant: string | undefined;
    if (saved.variantName && liveItem.variants.length > 0) {
      const matchedVariant = liveItem.variants.find((v) => v.name === saved.variantName);
      validVariant = matchedVariant ? matchedVariant.name : liveItem.variants[0]?.name;
    } else if (liveItem.variants.length > 0) {
      validVariant = liveItem.variants[0]?.name;
    }

    // Validate saved add-ons against live item add-ons
    const liveAddonNames = new Set(liveItem.addons.map((a) => a.name));
    const validAddons = (saved.addonNames || []).filter((name) => liveAddonNames.has(name));

    const cleanNote = (saved.instructions || '').trim().slice(0, 200) || undefined;
    const qty = Math.max(1, Math.min(20, Math.floor(saved.quantity)));
    const key = buildCartLineKey(liveItem.id, validVariant, validAddons, cleanNote);

    const existing = linesByKey.get(key);
    if (existing) {
      existing.quantity = Math.min(20, existing.quantity + qty);
    } else {
      linesByKey.set(key, {
        key,
        menuItem: liveItem,
        quantity: qty,
        ...(validVariant ? { variantName: validVariant } : {}),
        addonNames: validAddons,
        ...(cleanNote ? { instructions: cleanNote } : {}),
      });
    }
  }

  const lines = Array.from(linesByKey.values());
  return {
    lines,
    removedUnavailableCount,
    hasValidItems: lines.length > 0,
  };
}

/**
 * Stores a customer's own submitted order confirmation reference on this device,
 * kept completely separate from unsubmitted carts and table tokens.
 */
export function savePersistedOrderRef(
  input: {
    restaurantSlug: string;
    tableToken: string;
    orderId: string;
    orderNumber: string;
    orderReference: string;
  },
  options: StorageOptions = {}
): PersistedOrderReference | null {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const slug = normalizeSlug(input.restaurantSlug);
  const token = normalizeToken(input.tableToken);
  if (!storage || !slug || !token || !input.orderId || !input.orderReference) return null;

  const nowMs = options.nowMs ?? Date.now();
  const customerSessionId = getOrCreateCustomerDeviceSessionId({ storage });
  const record: PersistedOrderReference = {
    version: 1,
    customerSessionId,
    restaurantSlug: slug,
    tableToken: token,
    orderId: input.orderId.trim(),
    orderNumber: input.orderNumber.trim(),
    orderReference: input.orderReference.trim(),
    placedAtMs: nowMs,
    expiresAtMs: nowMs + ORDER_REF_EXPIRY_MS,
  };

  try {
    storage.setItem(buildOrderRefStorageKey(slug, token), JSON.stringify(record));
  } catch {
    // ignore
  }
  return record;
}

export function loadPersistedOrderRef(
  restaurantSlug: string,
  tableToken: string,
  options: StorageOptions = {}
): PersistedOrderReference | null {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const slug = normalizeSlug(restaurantSlug);
  const token = normalizeToken(tableToken);
  if (!storage || !slug || !token) return null;

  const key = buildOrderRefStorageKey(slug, token);
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<PersistedOrderReference>;
    const currentDeviceSession = getOrCreateCustomerDeviceSessionId({ storage });
    const nowMs = options.nowMs ?? Date.now();
    if (
      parsed.version !== 1 ||
      normalizeSlug(parsed.restaurantSlug || '') !== slug ||
      normalizeToken(parsed.tableToken || '') !== token ||
      parsed.customerSessionId !== currentDeviceSession ||
      !parsed.orderId ||
      !parsed.orderReference ||
      typeof parsed.expiresAtMs !== 'number' ||
      nowMs >= parsed.expiresAtMs
    ) {
      storage.removeItem(key);
      return null;
    }
    return parsed as PersistedOrderReference;
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // ignore
    }
    return null;
  }
}

export function clearPersistedOrderRef(
  restaurantSlug: string,
  tableToken: string,
  options: StorageOptions = {}
): void {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const slug = normalizeSlug(restaurantSlug);
  const token = normalizeToken(tableToken);
  if (!storage || !slug || !token) return;
  try {
    storage.removeItem(buildOrderRefStorageKey(slug, token));
  } catch {
    // ignore
  }
}

/**
 * Cleans up any expired persisted carts or order references stored on this browser.
 */
export function purgeExpiredPersistedData(options: StorageOptions = {}): number {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  if (!storage) return 0;
  const nowMs = options.nowMs ?? Date.now();
  const keysToRemove: string[] = [];

  try {
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (!k) continue;
      if (!k.startsWith(CART_KEY_PREFIX) && !k.startsWith(ORDER_REF_KEY_PREFIX)) continue;
      const raw = storage.getItem(k);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as { expiresAtMs?: number };
        if (typeof parsed.expiresAtMs !== 'number' || nowMs >= parsed.expiresAtMs) {
          keysToRemove.push(k);
        }
      } catch {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
  } catch {
    // ignore
  }

  return keysToRemove.length;
}
