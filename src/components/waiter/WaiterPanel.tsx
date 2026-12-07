import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  BellRing,
  CheckCircle2,
  ClipboardList,
  Plus,
  Receipt,
  Utensils,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { formatInr, formatIstTime } from '../../lib/domainLogic';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  AnnouncementDedupeTracker,
  extractWaiterPanelEvents,
  formatUnlockConfirmationText,
  loadVoiceSettings,
  saveVoiceSettings,
  unlockBrowserAudio,
  VoiceAnnouncementQueue,
  type VoiceAnnouncementType,
  type VoiceSettings,
} from '../../lib/voiceAnnouncementEngine';
import type {
  DiningTable,
  OrderRecord,
  Restaurant,
  WaiterCall,
  WaiterCallStatus,
} from '../../types/domain';
import { PlanFeatureGate, StatusText } from '../common/UiPrimitives';
import { VoiceAlertControls } from '../common/VoiceAlertControls';

interface WaiterPanelProps {
  restaurant: Restaurant;
  tables: DiningTable[];
  orders: OrderRecord[];
  waiterCalls: WaiterCall[];
  onOpenOrders: () => void;
  onUpgradeClick: () => void;
  hotelSessionToken?: string | null;
  onRefresh?: () => Promise<void>;
  dataLoading?: boolean;
}

export function WaiterPanel({
  restaurant,
  tables,
  orders,
  waiterCalls,
  onOpenOrders,
  onUpgradeClick,
  hotelSessionToken,
  onRefresh,
  dataLoading = false,
}: WaiterPanelProps) {
  const { firebaseUser } = useAuth();
  const [notice, setNotice] = useState<string | null>(null);

  // Waiter-specific Smart Voice Announcement state (strictly separate from KDS and isolated per hotel)
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() =>
    loadVoiceSettings(restaurant.tenantId, 'waiter')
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

  useEffect(() => {
    setVoiceSettings(loadVoiceSettings(restaurant.tenantId, 'waiter'));
    trackerRef.current = {
      tenantId: restaurant.tenantId,
      tracker: new AnnouncementDedupeTracker(restaurant.tenantId, 'waiter'),
    };
    queueRef.current?.clear();
  }, [restaurant.tenantId]);

  // Detect genuinely new Waiter Calls & Bill Requests (never re-announces old calls after page refresh)
  useEffect(() => {
    if (!trackerRef.current || trackerRef.current.tenantId !== restaurant.tenantId) {
      trackerRef.current = {
        tenantId: restaurant.tenantId,
        tracker: new AnnouncementDedupeTracker(restaurant.tenantId, 'waiter'),
      };
    }

    const events = extractWaiterPanelEvents(restaurant.tenantId, waiterCalls, tables);
    const freshEvents = trackerRef.current.tracker.collectNewEvents(events, !dataLoading);
    if (freshEvents.length === 0) return;

    const currentSettings = voiceSettingsRef.current;
    if (!currentSettings.enabled || !queueRef.current) return;

    for (const ev of freshEvents) {
      queueRef.current.enqueue(ev, currentSettings);
    }
  }, [waiterCalls, tables, dataLoading, restaurant.tenantId]);

  const handleUpdateVoiceSettings = useCallback(
    (patch: Partial<VoiceSettings>) => {
      setVoiceSettings((prev) => {
        const next = saveVoiceSettings(restaurant.tenantId, 'waiter', { ...prev, ...patch });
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
          eventKey: `waiter_unlock:${Date.now()}`,
          tenantId: restaurant.tenantId,
          channel: 'waiter',
          type: 'waiter_call',
          tableNumber: '1',
          createdAtMs: Date.now(),
        },
        { ...current, repeatCount: 1 },
        {
          force: true,
          textOverride: formatUnlockConfirmationText('waiter', current.language),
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
    const now = Date.now();
    queueRef.current?.enqueue(
      {
        eventKey: `waiter_test_call:${now}`,
        tenantId: restaurant.tenantId,
        channel: 'waiter',
        type: 'waiter_call',
        tableNumber: '3',
        createdAtMs: now,
      },
      voiceSettingsRef.current,
      { force: true }
    );
    queueRef.current?.enqueue(
      {
        eventKey: `waiter_test_bill:${now + 1}`,
        tenantId: restaurant.tenantId,
        channel: 'waiter',
        type: 'bill_request',
        tableNumber: '2',
        createdAtMs: now + 1,
      },
      voiceSettingsRef.current,
      { force: true }
    );
  }, [restaurant.tenantId]);

  const handleTriggerStaffAnnouncement = useCallback(
    async (tableNumber: string, type: Extract<VoiceAnnouncementType, 'waiter_call' | 'bill_request'>) => {
      await unlockBrowserAudio();
      setSoundUnlocked(true);
      queueRef.current?.enqueue(
        {
          eventKey: `staff_${type}:${tableNumber}:${Date.now()}`,
          tenantId: restaurant.tenantId,
          channel: 'waiter',
          type,
          tableNumber,
          createdAtMs: Date.now(),
        },
        voiceSettingsRef.current,
        { force: true }
      );
      setNotice(
        type === 'bill_request'
          ? `Announced Bill Request for Table ${tableNumber}.`
          : `Announced Waiter Call for Table ${tableNumber}.`
      );
    },
    [restaurant.tenantId]
  );

  const openCalls = useMemo(
    () => waiterCalls.filter((c) => c.status !== 'Resolved'),
    [waiterCalls]
  );

  const serviceOrders = useMemo(
    () =>
      orders.filter((o) =>
        ['Pending', 'Accepted', 'Preparing', 'Ready', 'Served'].includes(o.status)
      ),
    [orders]
  );

  const handleUpdateCall = async (call: WaiterCall, nextStatus: WaiterCallStatus) => {
    if (!firebaseUser && !hotelSessionToken) return;
    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/waiter-calls/${encodeURIComponent(call.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({ status: nextStatus }),
        });
        if (!res.ok) throw new Error('Unable to update waiter call.');
        setNotice(`Table ${call.tableNumber} request marked ${nextStatus}.`);
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      await updateDoc(doc(db, 'waiterCalls', call.id), {
        status: nextStatus,
        handledByUid: firebaseUser.uid,
        updatedAt: serverTimestamp(),
      });
      setNotice(`Table ${call.tableNumber} request marked ${nextStatus}.`);
    } catch (error) {
      if (hotelSessionToken) {
        setNotice(error instanceof Error ? error.message : 'Unable to update waiter call.');
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `waiterCalls/${call.id}`);
      }
    }
  };

  const handleMarkServed = async (order: OrderRecord) => {
    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/orders/${encodeURIComponent(order.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({ status: 'Served' }),
        });
        if (!res.ok) throw new Error('Unable to mark order served.');
        setNotice(`Order ${order.orderNumber} marked Served at Table ${order.tableNumber}.`);
        if (onRefresh) await onRefresh();
        return;
      }

      await updateDoc(doc(db, 'orders', order.id), {
        status: 'Served',
        updatedAt: serverTimestamp(),
      });
      setNotice(`Order ${order.orderNumber} marked Served at Table ${order.tableNumber}.`);
    } catch (error) {
      if (hotelSessionToken) {
        setNotice(error instanceof Error ? error.message : 'Unable to mark served.');
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
      }
    }
  };

  const formatCallStatusLabel = (status: WaiterCallStatus): string => {
    if (status === 'Open') return 'Pending';
    if (status === 'Acknowledged') return 'Accepted';
    return 'Completed';
  };

  return (
    <PlanFeatureGate
      planId={restaurant.planId}
      feature="waiter_calls"
      requiredPlanName="Professional"
      featureTitle="Waiter Panel & Live Table Calls"
      onUpgradeClick={onUpgradeClick}
    >
      <div className="space-y-6">
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
                Waiter Service Panel
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                {openCalls.length} active table call(s) · {serviceOrders.length} active dine-in order(s)
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenOrders}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Create Order / Settle Bill
            </button>
          </div>

          {/* Smart Voice Announcement Controls (Waiter-specific) */}
          <VoiceAlertControls
            channel="waiter"
            theme="light"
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

        {notice && (
          <div className="text-sm px-4 py-3 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900">
            {notice}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Live Waiter Calls */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                <BellRing className="w-4 h-4 text-amber-600" />
                Live Waiter Calls ({openCalls.length})
              </h2>
            </div>

            {openCalls.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                All dining tables are attended. New guest calls appear here live.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {openCalls.map((call) => {
                  const callAnnouncementType =
                    call.reason === 'Request Bill' ? 'bill_request' : 'waiter_call';
                  const displayStatus = formatCallStatusLabel(call.status);
                  return (
                    <div key={call.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="font-display font-bold text-slate-900">
                            Table {call.tableNumber}
                          </span>
                          <span className="text-xs text-slate-500 ml-2">
                            · {formatIstTime(call.createdAt)}
                          </span>
                          <p className="text-sm font-medium text-amber-800 mt-0.5">
                            {call.reason}
                          </p>
                          {call.notes && (
                            <p className="text-xs text-slate-600 mt-0.5">{call.notes}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              handleTriggerStaffAnnouncement(call.tableNumber, callAnnouncementType)
                            }
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-[#0B1933] transition-colors cursor-pointer"
                            title={`Announce Table ${call.tableNumber} ${call.reason}`}
                            aria-label={`Announce Table ${call.tableNumber} ${call.reason}`}
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                          </button>
                          <StatusText status={displayStatus} />
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        {call.status === 'Open' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateCall(call, 'Acknowledged')}
                            className="flex-1 py-1.5 text-xs font-medium border border-slate-200 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
                          >
                            Accept
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleUpdateCall(call, 'Resolved')}
                          className="flex-1 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Completed
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Ready & Active Floor Orders */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-cyan-700" />
                  Active Floor Orders ({serviceOrders.length})
                </h2>
              </div>
              {serviceOrders.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No active floor orders right now.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {serviceOrders.map((order) => (
                    <div
                      key={order.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-display font-bold text-slate-900">
                            Table {order.tableNumber}
                          </span>
                          <span className="font-mono text-xs text-slate-500">
                            {order.orderNumber}
                          </span>
                          <StatusText status={order.status} />
                        </div>
                        <p className="text-xs text-slate-600 mt-1">
                          {order.itemsSummary.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-semibold tabular-nums text-slate-900">
                          {formatInr(order.totalInr)}
                        </span>
                        {order.status === 'Ready' && (
                          <button
                            type="button"
                            onClick={() => handleMarkServed(order)}
                            className="px-3 py-1.5 text-xs font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] cursor-pointer"
                          >
                            Mark Served
                          </button>
                        )}
                        {order.status === 'Served' && (
                          <button
                            type="button"
                            onClick={onOpenOrders}
                            className="px-3 py-1.5 text-xs font-medium border border-slate-200 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
                          >
                            Collect Bill
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Assigned Floor Tables Snapshot with Staff-Triggered Voice Alerts */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-4">
                <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Utensils className="w-4 h-4 text-[#0B1933]" />
                  Floor Tables ({tables.length})
                </h2>
                <span className="text-xs text-slate-500">
                  Tap Call or Bill to trigger a floor voice announcement
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {tables.map((t) => (
                  <div
                    key={t.id}
                    className="border border-slate-200 rounded-lg p-3 flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display font-semibold text-slate-900">
                          {t.tableNumber}
                        </span>
                        <StatusText status={t.status} />
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1 truncate">
                        {t.assignedWaiterName || 'Unassigned'} · {t.capacity} seats
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => handleTriggerStaffAnnouncement(t.tableNumber, 'waiter_call')}
                        className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-semibold rounded-md bg-slate-100 hover:bg-amber-50 hover:text-amber-800 text-slate-700 transition-colors cursor-pointer"
                        title={`Announce waiter call for ${t.tableNumber}`}
                      >
                        <BellRing className="w-3 h-3 shrink-0" />
                        Call Waiter
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTriggerStaffAnnouncement(t.tableNumber, 'bill_request')}
                        className="inline-flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-semibold rounded-md bg-slate-100 hover:bg-cyan-50 hover:text-cyan-800 text-slate-700 transition-colors cursor-pointer"
                        title={`Announce bill request for ${t.tableNumber}`}
                      >
                        <Receipt className="w-3 h-3 shrink-0" />
                        Bill
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </PlanFeatureGate>
  );
}

