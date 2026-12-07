import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  Maximize2,
  Minimize2,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  canTransitionOrderStatus,
  formatIstTime,
  toDateFromFirestore,
} from '../../lib/domainLogic';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  AnnouncementDedupeTracker,
  extractKdsNewOrderEvents,
  formatUnlockConfirmationText,
  loadVoiceSettings,
  saveVoiceSettings,
  unlockBrowserAudio,
  VoiceAnnouncementQueue,
  type VoiceSettings,
} from '../../lib/voiceAnnouncementEngine';
import type { OrderRecord, OrderStatus, Restaurant } from '../../types/domain';
import { DietaryIndicator, PlanFeatureGate } from '../common/UiPrimitives';
import { VoiceAlertControls } from '../common/VoiceAlertControls';

interface KitchenDisplaySystemProps {
  restaurant: Restaurant;
  orders: OrderRecord[];
  onUpgradeClick: () => void;
  hotelSessionToken?: string | null;
  onRefresh?: () => Promise<void>;
  dataLoading?: boolean;
}

function formatElapsed(createdAt: unknown, nowMs: number): { text: string; minutes: number } {
  const startMs = toDateFromFirestore(createdAt).getTime();
  const diffSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return {
    text: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    minutes: mins,
  };
}

export function KitchenDisplaySystem({
  restaurant,
  orders,
  onUpgradeClick,
  hotelSessionToken,
  onRefresh,
  dataLoading = false,
}: KitchenDisplaySystemProps) {
  const { activeViewRole } = useAuth();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expanded, setExpanded] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // KDS-specific Smart Voice Announcement state (strictly isolated per hotel & channel)
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() =>
    loadVoiceSettings(restaurant.tenantId, 'kds')
  );
  const [soundUnlocked, setSoundUnlocked] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [lastAnnouncementText, setLastAnnouncementText] = useState<string | null>(null);
  const [usedFallbackChime, setUsedFallbackChime] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);

  const voiceSettingsRef = useRef<VoiceSettings>(voiceSettings);
  voiceSettingsRef.current = voiceSettings;

  const trackerRef = useRef<{ tenantId: string; tracker: AnnouncementDedupeTracker } | null>(null);
  const queueRef = useRef<VoiceAnnouncementQueue | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Initialize sequential VoiceAnnouncementQueue and warm up browser voices
  useEffect(() => {
    const queue = new VoiceAnnouncementQueue({
      onStateChange: ({ speaking: isSpeaking, lastText, usedFallbackChime: fallback }) => {
        setSpeaking(isSpeaking);
        setLastAnnouncementText(lastText);
        if (fallback) {
          setUsedFallbackChime(true);
        }
      },
    });
    queueRef.current = queue;
    setSpeechSupported(queue.isSpeechSupported());

    const warmVoices = () => {
      try {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.getVoices();
        }
      } catch {
        // Non-fatal
      }
    };
    warmVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener?.('voiceschanged', warmVoices);
    }

    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.removeEventListener?.('voiceschanged', warmVoices);
      }
      queue.dispose();
      queueRef.current = null;
    };
  }, []);

  // Reload isolated KDS settings & dedupe tracker whenever hotel tenantId changes
  useEffect(() => {
    setVoiceSettings(loadVoiceSettings(restaurant.tenantId, 'kds'));
    trackerRef.current = {
      tenantId: restaurant.tenantId,
      tracker: new AnnouncementDedupeTracker(restaurant.tenantId, 'kds'),
    };
    queueRef.current?.clear();
  }, [restaurant.tenantId]);

  // Detect genuinely new incoming KDS orders (never announces old orders on load/refresh)
  useEffect(() => {
    if (
      !trackerRef.current ||
      trackerRef.current.tenantId !== restaurant.tenantId
    ) {
      trackerRef.current = {
        tenantId: restaurant.tenantId,
        tracker: new AnnouncementDedupeTracker(restaurant.tenantId, 'kds'),
      };
    }

    const events = extractKdsNewOrderEvents(restaurant.tenantId, orders);
    const freshEvents = trackerRef.current.tracker.collectNewEvents(events, !dataLoading);
    if (freshEvents.length === 0) return;

    const currentSettings = voiceSettingsRef.current;
    if (!currentSettings.enabled || !queueRef.current) return;

    for (const ev of freshEvents) {
      queueRef.current.enqueue(ev, currentSettings);
    }
  }, [orders, dataLoading, restaurant.tenantId]);

  const handleUpdateVoiceSettings = useCallback(
    (patch: Partial<VoiceSettings>) => {
      setVoiceSettings((prev) => {
        const next = saveVoiceSettings(restaurant.tenantId, 'kds', { ...prev, ...patch });
        if (!next.enabled) {
          queueRef.current?.clear();
          setSpeaking(false);
        }
        return next;
      });
    },
    [restaurant.tenantId]
  );

  const handleEnableSound = useCallback(async () => {
    await unlockBrowserAudio();
    setSoundUnlocked(true);
    const current = voiceSettingsRef.current;
    if (current.enabled && queueRef.current) {
      queueRef.current.enqueue(
        {
          eventKey: `kds_unlock:${Date.now()}`,
          tenantId: restaurant.tenantId,
          channel: 'kds',
          type: 'new_order',
          tableNumber: '1',
          createdAtMs: Date.now(),
        },
        { ...current, repeatCount: 1 },
        {
          force: true,
          textOverride: formatUnlockConfirmationText('kds', current.language),
        }
      );
    }
  }, [restaurant.tenantId]);

  const handleRepeatLast = useCallback(async () => {
    await unlockBrowserAudio();
    setSoundUnlocked(true);
    queueRef.current?.replayLast(voiceSettingsRef.current);
  }, []);

  const handleTestAnnouncement = useCallback(async () => {
    await unlockBrowserAudio();
    setSoundUnlocked(true);
    queueRef.current?.enqueue(
      {
        eventKey: `kds_test:${Date.now()}`,
        tenantId: restaurant.tenantId,
        channel: 'kds',
        type: 'new_order',
        tableNumber: '1',
        orderNumber: '101',
        createdAtMs: Date.now(),
      },
      voiceSettingsRef.current,
      { force: true }
    );
  }, [restaurant.tenantId]);

  const handleAnnounceTicket = useCallback(
    async (order: OrderRecord) => {
      await unlockBrowserAudio();
      setSoundUnlocked(true);
      queueRef.current?.enqueue(
        {
          eventKey: `kds_manual:${order.id}:${Date.now()}`,
          tenantId: order.tenantId,
          channel: 'kds',
          type: 'new_order',
          tableNumber: order.tableNumber,
          orderNumber: order.orderNumber,
          createdAtMs: Date.now(),
        },
        voiceSettingsRef.current,
        { force: true }
      );
    },
    []
  );

  const queues = useMemo(() => {
    const incoming = orders
      .filter((o) => o.status === 'Pending')
      .sort((a, b) => toDateFromFirestore(a.createdAt).getTime() - toDateFromFirestore(b.createdAt).getTime());
    const preparing = orders
      .filter((o) => o.status === 'Accepted' || o.status === 'Preparing')
      .sort((a, b) => toDateFromFirestore(a.createdAt).getTime() - toDateFromFirestore(b.createdAt).getTime());
    const ready = orders
      .filter((o) => o.status === 'Ready')
      .sort((a, b) => toDateFromFirestore(b.updatedAt).getTime() - toDateFromFirestore(a.updatedAt).getTime());
    return { incoming, preparing, ready };
  }, [orders]);

  const handleKitchenTransition = async (order: OrderRecord, nextStatus: OrderStatus) => {
    setErrorMsg(null);
    const check = canTransitionOrderStatus(activeViewRole, order.status, nextStatus);
    if (!check.allowed) {
      setErrorMsg(check.reason || 'Action not permitted.');
      return;
    }
    setBusyOrderId(order.id);
    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/orders/${encodeURIComponent(order.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({ status: nextStatus }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Unable to update kitchen order status.');
        if (onRefresh) await onRefresh();
        return;
      }

      // Strictly updates only status & updatedAt so Kitchen Staff role passes Firestore Tier 2 rules cleanly
      await updateDoc(doc(db, 'orders', order.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (hotelSessionToken) {
        setErrorMsg(error instanceof Error ? error.message : 'Unable to update kitchen status.');
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
      }
    } finally {
      setBusyOrderId(null);
    }
  };

  return (
    <PlanFeatureGate
      planId={restaurant.planId}
      feature="kds"
      requiredPlanName="Professional"
      featureTitle="Kitchen Display System (KDS)"
      onUpgradeClick={onUpgradeClick}
    >
      <div
        className={`${
          expanded
            ? 'fixed inset-0 z-50 overflow-y-auto p-4 sm:p-5 bg-[#071022]'
            : 'rounded-2xl p-4 sm:p-5 bg-[#071022]'
        } text-slate-100 space-y-5`}
      >
        {/* Top KDS Header */}
        <div className="space-y-4 border-b border-slate-800 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shrink-0">
                <ChefHat className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-lg sm:text-xl font-bold text-white tracking-tight truncate">
                  Kitchen Display System · {restaurant.name}
                </h1>
                <p className="text-xs text-slate-400">
                  {queues.incoming.length} incoming · {queues.preparing.length} cooking · {queues.ready.length} ready for pass
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono text-sm text-cyan-300 tabular-nums">
                {formatIstTime(new Date(nowMs))} IST
              </span>
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg border border-slate-700 transition-colors cursor-pointer"
              >
                {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                {expanded ? 'Exit Full Screen' : 'Full Screen KDS'}
              </button>
            </div>
          </div>

          {/* Smart Voice Announcement Controls (KDS-specific) */}
          <VoiceAlertControls
            channel="kds"
            theme="dark"
            settings={voiceSettings}
            onUpdateSettings={handleUpdateVoiceSettings}
            soundUnlocked={soundUnlocked}
            onEnableSound={handleEnableSound}
            speaking={speaking}
            speechSupported={speechSupported}
            usedFallbackChime={usedFallbackChime}
            lastAnnouncementText={lastAnnouncementText}
            onRepeatLast={handleRepeatLast}
            onTestAnnouncement={handleTestAnnouncement}
          />
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-red-950/60 border border-red-800 text-red-200 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* 3-Column Touch Queue */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {/* Column 1: Incoming */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="font-display text-sm font-bold uppercase tracking-wider text-amber-300 flex items-center gap-2">
                <Clock className="w-4 h-4" />
                New Incoming ({queues.incoming.length})
              </h2>
            </div>

            {queues.incoming.length === 0 ? (
              <div className="border border-dashed border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
                No pending tickets waiting for acceptance.
              </div>
            ) : (
              queues.incoming.map((order) => {
                const elapsed = formatElapsed(order.createdAt, nowMs);
                return (
                  <div
                    key={order.id}
                    className="bg-[#0F1E3A] border border-amber-500/40 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-display text-lg font-bold text-white">
                          Table {order.tableNumber}
                        </div>
                        <div className="font-mono text-xs text-slate-400">
                          {order.orderNumber} · {order.orderSource.toUpperCase()}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleAnnounceTicket(order)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 transition-colors cursor-pointer"
                          title={`Announce Table ${order.tableNumber} order`}
                          aria-label={`Announce Table ${order.tableNumber} order`}
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                        <span
                          className={`font-mono text-sm font-bold tabular-nums ${
                            elapsed.minutes >= 10 ? 'text-red-400' : 'text-amber-300'
                          }`}
                        >
                          {elapsed.text}
                        </span>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-800 border-t border-b border-slate-800 py-2 space-y-2">
                      {order.itemsSummary.map((line, i) => (
                        <div key={i} className="pt-2 first:pt-0 text-sm">
                          <div className="flex items-start gap-2">
                            <span className="font-mono font-bold text-cyan-300 shrink-0">
                              {line.quantity}×
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <DietaryIndicator type={line.dietaryType} />
                                <span className="font-semibold text-white">{line.name}</span>
                              </div>
                              {line.variantName && (
                                <p className="text-xs text-slate-300">{line.variantName}</p>
                              )}
                              {line.addonNames?.length > 0 && (
                                <p className="text-xs text-cyan-300">+ {line.addonNames.join(', ')}</p>
                              )}
                              {line.instructions && (
                                <p className="text-xs text-amber-300 mt-0.5 font-medium">
                                  Note: {line.instructions}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    {order.notes && (
                      <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                        Kitchen Note: {order.notes}
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyOrderId === order.id}
                        onClick={() => handleKitchenTransition(order, 'Preparing')}
                        className="col-span-2 py-3 text-sm font-bold bg-cyan-500 hover:bg-cyan-400 text-[#071022] rounded-lg transition-colors disabled:opacity-50"
                      >
                        Accept &amp; Cook
                      </button>
                      <button
                        type="button"
                        disabled={busyOrderId === order.id}
                        onClick={() => handleKitchenTransition(order, 'Rejected')}
                        className="py-3 text-xs font-semibold bg-red-950/70 hover:bg-red-900/80 text-red-200 border border-red-800 rounded-lg transition-colors disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Column 2: Preparing */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="font-display text-sm font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-2">
                <Flame className="w-4 h-4" />
                On The Fire / Preparing ({queues.preparing.length})
              </h2>
            </div>

            {queues.preparing.length === 0 ? (
              <div className="border border-dashed border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
                No dishes currently being prepared.
              </div>
            ) : (
              queues.preparing.map((order) => {
                const elapsed = formatElapsed(order.createdAt, nowMs);
                return (
                  <div
                    key={order.id}
                    className="bg-[#0F1E3A] border border-cyan-500/40 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-display text-lg font-bold text-white">
                          Table {order.tableNumber}
                        </div>
                        <div className="font-mono text-xs text-slate-400">
                          {order.orderNumber} · {order.status}
                        </div>
                      </div>
                      <span
                        className={`font-mono text-sm font-bold tabular-nums ${
                          elapsed.minutes >= 15 ? 'text-red-400' : 'text-cyan-300'
                        }`}
                      >
                        {elapsed.text}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-800 border-t border-b border-slate-800 py-2 space-y-2">
                      {order.itemsSummary.map((line, i) => (
                        <div key={i} className="pt-2 first:pt-0 text-sm">
                          <div className="flex items-start gap-2">
                            <span className="font-mono font-bold text-cyan-300 shrink-0">
                              {line.quantity}×
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <DietaryIndicator type={line.dietaryType} />
                                <span className="font-semibold text-white">{line.name}</span>
                              </div>
                              {line.variantName && (
                                <p className="text-xs text-slate-300">{line.variantName}</p>
                              )}
                              {line.addonNames?.length > 0 && (
                                <p className="text-xs text-cyan-300">+ {line.addonNames.join(', ')}</p>
                              )}
                              {line.instructions && (
                                <p className="text-xs text-amber-300 mt-0.5 font-medium">
                                  Note: {line.instructions}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    {order.notes && (
                      <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                        Kitchen Note: {order.notes}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={busyOrderId === order.id}
                      onClick={() => handleKitchenTransition(order, 'Ready')}
                      className="w-full py-3 text-sm font-bold bg-emerald-500 hover:bg-emerald-400 text-[#071022] rounded-lg transition-colors disabled:opacity-50"
                    >
                      Mark Ready for Service
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Column 3: Ready for Pickup */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="font-display text-sm font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" />
                Ready at Pass ({queues.ready.length})
              </h2>
            </div>

            {queues.ready.length === 0 ? (
              <div className="border border-dashed border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
                Completed dishes awaiting waiter pickup will appear here.
              </div>
            ) : (
              queues.ready.map((order) => (
                <div
                  key={order.id}
                  className="bg-[#0F1E3A] border border-emerald-500/40 rounded-xl p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-display text-lg font-bold text-white">
                        Table {order.tableNumber}
                      </div>
                      <div className="font-mono text-xs text-slate-400">
                        {order.orderNumber} · {order.customerName}
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-emerald-300">Ready</span>
                  </div>
                  <ul className="text-xs text-slate-300 space-y-1 border-t border-slate-800 pt-2">
                    {order.itemsSummary.map((line, i) => (
                      <li key={i}>
                        {line.quantity}× {line.name}
                      </li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-slate-400 pt-1">
                    Waiting for floor waiter to serve Table {order.tableNumber}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </PlanFeatureGate>
  );
}
