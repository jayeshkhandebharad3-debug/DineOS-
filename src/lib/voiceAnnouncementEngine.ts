import type { DiningTable, OrderRecord, WaiterCall } from '../types/domain';
import { toDateFromFirestore } from './domainLogic';

export type VoiceChannel = 'kds' | 'waiter';
export type VoiceLanguage = 'en' | 'hi' | 'mr';
export type VoiceAnnouncementType = 'new_order' | 'waiter_call' | 'bill_request';

export interface VoiceSettings {
  enabled: boolean;
  language: VoiceLanguage;
  volume: number; // 0.1 to 1.0
  repeatCount: 1 | 2;
}

export interface VoiceEventPayload {
  eventKey: string;
  tenantId: string;
  channel: VoiceChannel;
  type: VoiceAnnouncementType;
  tableNumber: string;
  orderNumber?: string;
  reason?: string;
  createdAtMs: number;
}

export interface VoiceStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SpeechAdapter {
  isSupported(): boolean;
  speak(
    text: string,
    options: { lang: string; volume: number; language: VoiceLanguage }
  ): Promise<boolean>;
  cancel(): void;
}

export type ChimePlayer = (type: VoiceAnnouncementType, volume: number) => Promise<void>;

export const VOICE_LANGUAGE_LABELS: Record<VoiceLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी (Hindi)',
  mr: 'मराठी (Marathi)',
};

export const VOICE_BCP47_TAGS: Record<VoiceLanguage, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  mr: 'mr-IN',
};

export const DEFAULT_VOICE_SETTINGS: Record<VoiceChannel, VoiceSettings> = {
  kds: {
    enabled: true,
    language: 'en',
    volume: 1,
    repeatCount: 1,
  },
  waiter: {
    enabled: true,
    language: 'en',
    volume: 0.9,
    repeatCount: 1,
  },
};

const SETTINGS_KEY_PREFIX = 'dineos_voice_settings_v1::';
const SEEN_EVENTS_KEY_PREFIX = 'dineos_voice_seen_v1::';
const MAX_SEEN_EVENT_KEYS = 250;

function getBrowserStorage(): VoiceStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Private browsing or blocked storage
  }
  return null;
}

export function buildVoiceSettingsKey(tenantId: string, channel: VoiceChannel): string {
  return `${SETTINGS_KEY_PREFIX}${(tenantId || 'default').trim()}::${channel}`;
}

export function buildSeenEventsKey(tenantId: string, channel: VoiceChannel): string {
  return `${SEEN_EVENTS_KEY_PREFIX}${(tenantId || 'default').trim()}::${channel}`;
}

export function sanitizeVoiceSettings(
  input: Partial<VoiceSettings> | null | undefined,
  channel: VoiceChannel
): VoiceSettings {
  const defaults = DEFAULT_VOICE_SETTINGS[channel];
  const enabled = typeof input?.enabled === 'boolean' ? input.enabled : defaults.enabled;
  const language: VoiceLanguage =
    input?.language === 'en' || input?.language === 'hi' || input?.language === 'mr'
      ? input.language
      : defaults.language;
  const rawVol = typeof input?.volume === 'number' && !Number.isNaN(input.volume) ? input.volume : defaults.volume;
  const volume = Math.max(0.1, Math.min(1, Math.round(rawVol * 100) / 100));
  const repeatCount: 1 | 2 = input?.repeatCount === 2 ? 2 : 1;
  return { enabled, language, volume, repeatCount };
}

export function loadVoiceSettings(
  tenantId: string,
  channel: VoiceChannel,
  storage?: VoiceStorageLike | null
): VoiceSettings {
  const store = storage !== undefined ? storage : getBrowserStorage();
  if (!store || !tenantId) return { ...DEFAULT_VOICE_SETTINGS[channel] };
  try {
    const raw = store.getItem(buildVoiceSettingsKey(tenantId, channel));
    if (!raw) return { ...DEFAULT_VOICE_SETTINGS[channel] };
    return sanitizeVoiceSettings(JSON.parse(raw) as Partial<VoiceSettings>, channel);
  } catch {
    return { ...DEFAULT_VOICE_SETTINGS[channel] };
  }
}

export function saveVoiceSettings(
  tenantId: string,
  channel: VoiceChannel,
  settings: Partial<VoiceSettings>,
  storage?: VoiceStorageLike | null
): VoiceSettings {
  const normalized = sanitizeVoiceSettings(settings, channel);
  const store = storage !== undefined ? storage : getBrowserStorage();
  if (store && tenantId) {
    try {
      store.setItem(buildVoiceSettingsKey(tenantId, channel), JSON.stringify(normalized));
    } catch {
      // Ignore storage quota errors
    }
  }
  return normalized;
}

/**
 * Formats table labels like "T-01", "T1", "Table 3", or "C-02" into clean spoken table identifiers
 * so SpeechSynthesis naturally reads "Table Number 1" instead of spelling punctuation.
 */
export function formatSpokenTableNumber(tableNumber: string): string {
  const clean = (tableNumber || '').trim();
  if (!clean) return 'Unknown';
  const tMatch = clean.match(/^(?:table\s*|t[-\s]*)?0*(\d+)$/i);
  if (tMatch) {
    return tMatch[1];
  }
  const prefixedMatch = clean.match(/^([A-Za-z]+)[-\s]*0*(\d+)$/);
  if (prefixedMatch) {
    return `${prefixedMatch[1].toUpperCase()} ${prefixedMatch[2]}`;
  }
  return clean.replace(/[-_]+/g, ' ');
}

/**
 * Builds the localized announcement text for KDS new orders, waiter calls, and bill requests.
 */
export function formatVoiceAnnouncementText(
  event: Pick<VoiceEventPayload, 'type' | 'tableNumber' | 'orderNumber' | 'reason'>,
  language: VoiceLanguage
): string {
  const tableLabel = formatSpokenTableNumber(event.tableNumber);
  const orderCode = (event.orderNumber || '').trim();

  if (event.type === 'new_order') {
    if (language === 'hi') {
      return orderCode
        ? `ध्यान दें! टेबल नंबर ${tableLabel}। नया ऑर्डर प्राप्त हुआ है। ऑर्डर नंबर ${orderCode}।`
        : `ध्यान दें! टेबल नंबर ${tableLabel}। नया ऑर्डर प्राप्त हुआ है।`;
    }
    if (language === 'mr') {
      return orderCode
        ? `लक्ष द्या! टेबल क्रमांक ${tableLabel}. नवीन ऑर्डर आली आहे. ऑर्डर क्रमांक ${orderCode}.`
        : `लक्ष द्या! टेबल क्रमांक ${tableLabel}. नवीन ऑर्डर आली आहे.`;
    }
    return orderCode
      ? `Attention! Table Number ${tableLabel}. New Order Received. Order Number ${orderCode}.`
      : `Attention! Table Number ${tableLabel}. New Order Received.`;
  }

  if (event.type === 'bill_request') {
    if (language === 'hi') {
      return `बिल का अनुरोध! टेबल नंबर ${tableLabel}।`;
    }
    if (language === 'mr') {
      return `बिलाची विनंती! टेबल क्रमांक ${tableLabel}.`;
    }
    return `Bill Requested! Table Number ${tableLabel}.`;
  }

  // waiter_call
  if (language === 'hi') {
    return `वेटर, कृपया टेबल नंबर ${tableLabel} पर आइए।`;
  }
  if (language === 'mr') {
    return `वेटर, कृपया टेबल क्रमांक ${tableLabel} वर या.`;
  }
  return `Waiter, please come to Table Number ${tableLabel}.`;
}

export function formatUnlockConfirmationText(
  channel: VoiceChannel,
  language: VoiceLanguage
): string {
  if (channel === 'kds') {
    if (language === 'hi') return 'किचन वॉयस अलर्ट चालू हो गया है।';
    if (language === 'mr') return 'किचन व्हॉइस अलर्ट सुरू झाले आहे.';
    return 'Kitchen voice alerts enabled.';
  }
  if (language === 'hi') return 'वेटर वॉयस अलर्ट चालू हो गया है।';
  if (language === 'mr') return 'वेटर व्हॉइस अलर्ट सुरू झाले आहे.';
  return 'Waiter voice alerts enabled.';
}

/**
 * Tracks announced/seen event keys strictly per (tenantId, channel) in memory and localStorage.
 * Prevents duplicate announcements and ensures old orders/calls are NEVER re-announced after page refresh.
 */
export class AnnouncementDedupeTracker {
  private readonly tenantId: string;
  private readonly channel: VoiceChannel;
  private readonly storage: VoiceStorageLike | null;
  private seenKeys: string[] = [];
  private seenSet = new Set<string>();
  private baselineCaptured = false;

  constructor(tenantId: string, channel: VoiceChannel, storage?: VoiceStorageLike | null) {
    this.tenantId = tenantId;
    this.channel = channel;
    this.storage = storage !== undefined ? storage : getBrowserStorage();
    this.loadSeenFromStorage();
  }

  private loadSeenFromStorage(): void {
    if (!this.storage || !this.tenantId) return;
    try {
      const raw = this.storage.getItem(buildSeenEventsKey(this.tenantId, this.channel));
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const clean = parsed
          .filter((x): x is string => typeof x === 'string' && x.length > 0)
          .slice(-MAX_SEEN_EVENT_KEYS);
        this.seenKeys = clean;
        this.seenSet = new Set(clean);
      }
    } catch {
      // Ignore corrupt seen history
    }
  }

  private persistSeenToStorage(): void {
    if (!this.storage || !this.tenantId) return;
    try {
      const trimmed = this.seenKeys.slice(-MAX_SEEN_EVENT_KEYS);
      this.seenKeys = trimmed;
      this.storage.setItem(buildSeenEventsKey(this.tenantId, this.channel), JSON.stringify(trimmed));
    } catch {
      // Ignore storage errors
    }
  }

  public isBaselineCaptured(): boolean {
    return this.baselineCaptured;
  }

  public hasSeen(eventKey: string): boolean {
    return this.seenSet.has(eventKey);
  }

  public markSeen(eventKeys: string[]): void {
    let changed = false;
    for (const key of eventKeys) {
      if (!key || this.seenSet.has(key)) continue;
      this.seenSet.add(key);
      this.seenKeys.push(key);
      changed = true;
    }
    if (changed) {
      this.persistSeenToStorage();
    }
  }

  /**
   * Captures the initial snapshot of existing events on mount/refresh without announcing them.
   * Subsequent calls return ONLY genuinely new, unseen events strictly belonging to this tenant,
   * sorted chronologically so simultaneous events announce in arrival order.
   */
  public collectNewEvents(events: VoiceEventPayload[], dataReady: boolean): VoiceEventPayload[] {
    if (!dataReady) return [];

    // Enforce strict hotel isolation: never process events from another tenantId
    const tenantEvents = events.filter((e) => e.tenantId === this.tenantId);

    if (!this.baselineCaptured) {
      this.baselineCaptured = true;
      this.markSeen(tenantEvents.map((e) => e.eventKey));
      return [];
    }

    const fresh: VoiceEventPayload[] = [];
    for (const ev of tenantEvents) {
      if (this.seenSet.has(ev.eventKey)) continue;
      this.seenSet.add(ev.eventKey);
      this.seenKeys.push(ev.eventKey);
      fresh.push(ev);
    }

    if (fresh.length > 0) {
      this.persistSeenToStorage();
      fresh.sort((a, b) => a.createdAtMs - b.createdAtMs);
    }

    return fresh;
  }
}

/**
 * Extracts KDS incoming order events strictly for the authenticated hotel.
 */
export function extractKdsNewOrderEvents(
  tenantId: string,
  orders: OrderRecord[]
): VoiceEventPayload[] {
  return orders
    .filter((o) => o.tenantId === tenantId && o.status === 'Pending')
    .map((o) => ({
      eventKey: `kds_order:${o.id}`,
      tenantId: o.tenantId,
      channel: 'kds' as const,
      type: 'new_order' as const,
      tableNumber: o.tableNumber,
      orderNumber: o.orderNumber,
      createdAtMs: toDateFromFirestore(o.createdAt).getTime(),
    }));
}

/**
 * Extracts Waiter Call & Bill Request events strictly for the authenticated hotel.
 * Deduplicates Bill Requests if both a WaiterCall("Request Bill") and Table status="Bill Requested" exist.
 */
export function extractWaiterPanelEvents(
  tenantId: string,
  waiterCalls: WaiterCall[],
  tables: DiningTable[]
): VoiceEventPayload[] {
  const events: VoiceEventPayload[] = [];
  const tablesWithOpenBillCall = new Set<string>();

  for (const call of waiterCalls) {
    if (call.tenantId !== tenantId || call.status === 'Resolved') continue;
    const isBillRequest = call.reason === 'Request Bill';
    if (isBillRequest) {
      tablesWithOpenBillCall.add(call.tableId);
    }
    events.push({
      eventKey: isBillRequest ? `waiter_bill_call:${call.id}` : `waiter_call:${call.id}`,
      tenantId: call.tenantId,
      channel: 'waiter',
      type: isBillRequest ? 'bill_request' : 'waiter_call',
      tableNumber: call.tableNumber,
      reason: call.reason,
      createdAtMs: toDateFromFirestore(call.createdAt).getTime(),
    });
  }

  // Also detect tables moved to "Bill Requested" directly without an open WaiterCall record
  for (const table of tables) {
    if (table.tenantId !== tenantId || table.status !== 'Bill Requested') continue;
    if (tablesWithOpenBillCall.has(table.id)) continue;
    const orderPart = table.activeOrderId || 'table';
    events.push({
      eventKey: `waiter_table_bill:${table.id}:${orderPart}`,
      tenantId: table.tenantId,
      channel: 'waiter',
      type: 'bill_request',
      tableNumber: table.tableNumber,
      reason: 'Request Bill',
      createdAtMs: toDateFromFirestore(table.updatedAt).getTime(),
    });
  }

  return events;
}

// ---------------------------------------------------------------------------
// BROWSER SPEECH SYNTHESIS & WEB AUDIO CHIME FALLBACK
// ---------------------------------------------------------------------------
let sharedAudioContext: AudioContext | null = null;

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioContext) {
      sharedAudioContext = new AudioCtx();
    }
    return sharedAudioContext;
  } catch {
    return null;
  }
}

export async function unlockBrowserAudio(): Promise<boolean> {
  let unlocked = false;
  const ctx = getOrCreateAudioContext();
  if (ctx) {
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      // Emit silent 1-sample buffer to satisfy iOS Safari / Android Chrome autoplay policies
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      unlocked = ctx.state === 'running';
    } catch {
      // Non-fatal
    }
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.getVoices();
      unlocked = true;
    } catch {
      // Non-fatal
    }
  }
  return unlocked;
}

/**
 * Synthesizes a clean notification chime using Web Audio API.
 * Used as a brief attention pre-tone and as an automatic fallback when SpeechSynthesis is unavailable or fails.
 */
export async function playNotificationChime(
  type: VoiceAnnouncementType,
  volume = 0.9
): Promise<void> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') return;

    const safeVol = Math.max(0.05, Math.min(1, volume)) * 0.25;
    const now = ctx.currentTime;
    const notes: Array<{ freq: number; start: number; duration: number }> =
      type === 'new_order'
        ? [
            { freq: 880, start: 0, duration: 0.14 },
            { freq: 1174.66, start: 0.16, duration: 0.2 },
          ]
        : type === 'bill_request'
        ? [
            { freq: 659.25, start: 0, duration: 0.12 },
            { freq: 880, start: 0.14, duration: 0.12 },
            { freq: 1046.5, start: 0.28, duration: 0.2 },
          ]
        : [
            { freq: 783.99, start: 0, duration: 0.14 },
            { freq: 987.77, start: 0.16, duration: 0.18 },
          ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(safeVol, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }

    const totalMs = Math.ceil((notes[notes.length - 1].start + notes[notes.length - 1].duration) * 1000) + 40;
    await new Promise<void>((resolve) => setTimeout(resolve, totalMs));
  } catch {
    // Never block order workflow if audio fails
  }
}

export function selectBestBrowserVoice(
  voices: SpeechSynthesisVoice[],
  language: VoiceLanguage
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;
  const preferredLangs =
    language === 'mr'
      ? ['mr-in', 'mr', 'hi-in', 'hi']
      : language === 'hi'
      ? ['hi-in', 'hi']
      : ['en-in', 'en-gb', 'en-us', 'en'];

  for (const tag of preferredLangs) {
    const exact = voices.find((v) => v.lang.toLowerCase() === tag);
    if (exact) return exact;
    const prefix = voices.find((v) => v.lang.toLowerCase().startsWith(tag));
    if (prefix) return prefix;
  }
  return voices[0] || null;
}

export function createBrowserSpeechAdapter(): SpeechAdapter {
  return {
    isSupported(): boolean {
      return (
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        typeof window.SpeechSynthesisUtterance !== 'undefined'
      );
    },
    speak(text, options): Promise<boolean> {
      return new Promise<boolean>((resolve) => {
        if (!this.isSupported()) {
          resolve(false);
          return;
        }
        try {
          const synth = window.speechSynthesis;
          const utterance = new window.SpeechSynthesisUtterance(text);
          utterance.lang = options.lang;
          utterance.volume = Math.max(0.1, Math.min(1, options.volume));
          utterance.rate = 0.96;
          utterance.pitch = 1;

          const voices = synth.getVoices();
          const chosen = selectBestBrowserVoice(voices, options.language);
          if (chosen) {
            utterance.voice = chosen;
            utterance.lang = chosen.lang || options.lang;
          }

          let settled = false;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(watchdog);
            resolve(ok);
          };

          // Safety watchdog in case Android/Chrome SpeechSynthesis stalls without firing onend
          const watchdog = window.setTimeout(() => finish(true), 12_000);
          utterance.onend = () => finish(true);
          utterance.onerror = () => finish(false);

          // Resume if Chrome paused speech synthesis
          if (synth.paused) {
            synth.resume();
          }
          synth.speak(utterance);
        } catch {
          resolve(false);
        }
      });
    },
    cancel(): void {
      try {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
      } catch {
        // Ignore
      }
    },
  };
}

/**
 * Sequential FIFO announcement queue that prevents overlapping speech when
 * multiple orders, waiter calls, or bill requests arrive simultaneously.
 * Falls back automatically to Web Audio notification chime if SpeechSynthesis is unavailable or fails.
 */
export class VoiceAnnouncementQueue {
  private readonly speech: SpeechAdapter;
  private readonly playChime: ChimePlayer;
  private readonly pauseMs: number;
  private queue: Array<{
    event: VoiceEventPayload;
    settings: VoiceSettings;
    textOverride?: string;
  }> = [];
  private processing = false;
  private disposed = false;
  private lastAnnounced: { event: VoiceEventPayload; text: string } | null = null;
  private readonly onStateChange?: (state: {
    speaking: boolean;
    lastText: string | null;
    usedFallbackChime: boolean;
  }) => void;

  constructor(options?: {
    speech?: SpeechAdapter;
    playChime?: ChimePlayer;
    pauseMs?: number;
    onStateChange?: (state: {
      speaking: boolean;
      lastText: string | null;
      usedFallbackChime: boolean;
    }) => void;
  }) {
    this.speech = options?.speech || createBrowserSpeechAdapter();
    this.playChime = options?.playChime || playNotificationChime;
    this.pauseMs = options?.pauseMs ?? 550;
    this.onStateChange = options?.onStateChange;
  }

  public isSpeechSupported(): boolean {
    return this.speech.isSupported();
  }

  public getLastAnnounced(): { event: VoiceEventPayload; text: string } | null {
    return this.lastAnnounced;
  }

  public enqueue(
    event: VoiceEventPayload,
    settings: VoiceSettings,
    options?: { force?: boolean; textOverride?: string }
  ): boolean {
    if (this.disposed) return false;
    if (!settings.enabled && !options?.force) return false;
    this.queue.push({ event, settings, textOverride: options?.textOverride });
    if (!this.processing) {
      void this.drain();
    }
    return true;
  }

  public replayLast(settings: VoiceSettings): boolean {
    if (!this.lastAnnounced) return false;
    const text = formatVoiceAnnouncementText(this.lastAnnounced.event, settings.language);
    return this.enqueue(this.lastAnnounced.event, settings, { force: true, textOverride: text });
  }

  public clear(): void {
    this.queue = [];
    this.speech.cancel();
  }

  public dispose(): void {
    this.disposed = true;
    this.clear();
  }

  public async waitUntilIdle(): Promise<void> {
    while (this.processing || this.queue.length > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;

    try {
      while (!this.disposed && this.queue.length > 0) {
        const next = this.queue.shift()!;
        const text =
          next.textOverride || formatVoiceAnnouncementText(next.event, next.settings.language);
        const lang = VOICE_BCP47_TAGS[next.settings.language];
        const repeats = next.settings.repeatCount === 2 ? 2 : 1;
        this.lastAnnounced = { event: next.event, text };

        let usedFallbackChime = false;
        this.onStateChange?.({ speaking: true, lastText: text, usedFallbackChime: false });

        for (let attempt = 0; attempt < repeats; attempt += 1) {
          if (this.disposed) break;
          // Soft chime before first announcement or on fallback
          await this.playChime(next.event.type, next.settings.volume).catch(() => undefined);

          if (this.speech.isSupported()) {
            const spoken = await this.speech
              .speak(text, {
                lang,
                volume: next.settings.volume,
                language: next.settings.language,
              })
              .catch(() => false);
            if (!spoken) {
              usedFallbackChime = true;
              await this.playChime(next.event.type, next.settings.volume).catch(() => undefined);
            }
          } else {
            usedFallbackChime = true;
          }

          if (attempt + 1 < repeats && this.pauseMs > 0 && !this.disposed) {
            await new Promise<void>((resolve) => setTimeout(resolve, this.pauseMs));
          }
        }

        if (!this.disposed && this.queue.length > 0 && this.pauseMs > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, Math.min(400, this.pauseMs)));
        }

        this.onStateChange?.({
          speaking: false,
          lastText: text,
          usedFallbackChime,
        });
      }
    } finally {
      this.processing = false;
    }
  }
}
