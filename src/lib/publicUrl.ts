/**
 * Public URL resolution and canonical route builder for customer QR menus.
 *
 * Root cause protection:
 * Google AI Studio development previews run on restricted `ais-dev-*.run.app` origins
 * that require the developer's Google session and return HTTP 403 Forbidden to external
 * mobile browsers and incognito sessions. Publicly accessible deployments run on
 * `ais-pre-*.run.app` (AI Studio Shared App URL) or a custom deployed domain.
 */

const CUSTOM_DOMAIN_STORAGE_KEY = 'restaurantos_public_base_url';

export function normalizeOrigin(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.origin.replace(/\/$/, '');
  } catch {
    return '';
  }
}

/**
 * Converts a restricted Google AI Studio dev preview origin (`ais-dev-*`)
 * into its publicly accessible shared origin (`ais-pre-*`).
 * Non-AI-Studio origins (custom domains, Cloud Run prod URLs, localhost) pass through unchanged.
 */
export function toPublicAccessibleOrigin(rawUrl: string): string {
  const normalized = normalizeOrigin(rawUrl);
  if (!normalized) return '';
  try {
    const url = new URL(normalized);
    if (url.hostname.startsWith('ais-dev-') && url.hostname.endsWith('.run.app')) {
      url.hostname = url.hostname.replace(/^ais-dev-/, 'ais-pre-');
    }
    return url.origin.replace(/\/$/, '');
  } catch {
    return normalized;
  }
}

export function isRestrictedDevPreviewOrigin(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.hostname.startsWith('ais-dev-') && url.hostname.endsWith('.run.app');
  } catch {
    return false;
  }
}

export function isLocalhostOrigin(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export function getSavedPublicBaseUrlOverride(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeOrigin(window.localStorage.getItem(CUSTOM_DOMAIN_STORAGE_KEY) || '');
  } catch {
    return '';
  }
}

export function setSavedPublicBaseUrlOverride(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = normalizeOrigin(url);
    if (normalized) {
      window.localStorage.setItem(CUSTOM_DOMAIN_STORAGE_KEY, normalized);
    } else {
      window.localStorage.removeItem(CUSTOM_DOMAIN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

/**
 * Resolves the best publicly accessible base URL for generated QR codes.
 * Priority:
 *  1. Owner-configured public domain override (if valid https/http origin)
 *  2. Build-time VITE_PUBLIC_APP_URL (explicit production domain)
 *  3. Server-provided publicAppUrl (from /api/public/config)
 *  4. Current browser origin with `ais-dev-*` automatically converted to `ais-pre-*`
 */
export function resolvePublicBaseUrl(serverPublicUrl?: string | null): string {
  const override = getSavedPublicBaseUrlOverride();
  if (override) return toPublicAccessibleOrigin(override);

  const vitePublicUrl =
    typeof import.meta !== 'undefined' &&
    typeof (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_PUBLIC_APP_URL === 'string'
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_PUBLIC_APP_URL || ''
      : '';
  if (vitePublicUrl) {
    const cleaned = toPublicAccessibleOrigin(vitePublicUrl);
    if (cleaned) return cleaned;
  }

  if (serverPublicUrl) {
    const cleaned = toPublicAccessibleOrigin(serverPublicUrl);
    if (cleaned) return cleaned;
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    return toPublicAccessibleOrigin(window.location.origin);
  }

  return '';
}

let cachedServerPublicOrigin: string | null | undefined;
let serverPublicOriginPromise: Promise<string | null> | null = null;

/**
 * Fetches the server-resolved public application origin from `/api/public/config` once per session.
 * Ensures QR codes encode the publicly accessible deployed URL (e.g. `ais-pre-*.run.app` or custom domain)
 * rather than restricted `ais-dev-*` preview URLs or `localhost`.
 */
export function fetchPublicAppOrigin(): Promise<string | null> {
  if (cachedServerPublicOrigin !== undefined) {
    return Promise.resolve(cachedServerPublicOrigin);
  }
  if (!serverPublicOriginPromise) {
    serverPublicOriginPromise = fetch('/api/public/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { publicAppUrl?: string } | null) => {
        const cleaned = data?.publicAppUrl ? toPublicAccessibleOrigin(data.publicAppUrl) : '';
        cachedServerPublicOrigin = cleaned || null;
        return cachedServerPublicOrigin;
      })
      .catch(() => {
        cachedServerPublicOrigin = null;
        return null;
      });
  }
  return serverPublicOriginPromise;
}

/**
 * Builds the canonical public path `/menu/{restaurantSlug}/{tableToken}` (or `/menu/{restaurantSlug}`).
 */
export function buildPublicMenuPath(restaurantSlug: string, tableToken?: string): string {
  const safeSlug = encodeURIComponent(restaurantSlug.trim());
  if (tableToken && tableToken.trim()) {
    return `/menu/${safeSlug}/${encodeURIComponent(tableToken.trim())}`;
  }
  return `/menu/${safeSlug}`;
}

/**
 * Builds the full publicly scannable QR code URL.
 */
export function buildPublicMenuUrl(
  restaurantSlug: string,
  tableToken?: string,
  serverPublicUrl?: string | null
): string {
  const base = resolvePublicBaseUrl(serverPublicUrl);
  const path = buildPublicMenuPath(restaurantSlug, tableToken);
  return base ? `${base}${path}` : path;
}

export interface ParsedMenuRoute {
  slug: string;
  tokenId?: string;
}

/**
 * Parses both canonical path routes (`/menu/:slug/:token` and `/menu/:slug`)
 * and legacy query routes (`/?menu=:slug&token=:token`).
 */
export function parsePublicMenuLocation(pathname: string, search: string): ParsedMenuRoute | null {
  const cleanPath = pathname.replace(/\/+$/, '');
  const match = cleanPath.match(/^\/menu\/([^/]+)(?:\/([^/]+))?$/i);
  if (match) {
    try {
      const slug = decodeURIComponent(match[1]).trim();
      const tokenId = match[2] ? decodeURIComponent(match[2]).trim() : undefined;
      if (slug) {
        return { slug, tokenId };
      }
    } catch {
      return null;
    }
  }

  const params = new URLSearchParams(search);
  const querySlug = params.get('menu')?.trim();
  const queryToken = params.get('token')?.trim() || undefined;
  if (querySlug) {
    return { slug: querySlug, tokenId: queryToken };
  }

  return null;
}
