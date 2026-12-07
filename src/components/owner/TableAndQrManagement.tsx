import React, { useEffect, useMemo, useState } from 'react';
import {
  deleteDoc,
  deleteField,
  doc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  Globe,
  LayoutGrid,
  Palette,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  downloadBrandedQrPdf,
  downloadBrandedQrPng,
  generateBrandedQrPngDataUrl,
  printBrandedQrStandees,
  QR_CARD_THEMES,
  type BrandedQrOptions,
  type QrCardThemeId,
} from '../../lib/brandedQrGenerator';
import { getPlanDefinition } from '../../lib/domainLogic';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  buildPublicMenuUrl,
  fetchPublicAppOrigin,
  getSavedPublicBaseUrlOverride,
  resolvePublicBaseUrl,
  setSavedPublicBaseUrlOverride,
} from '../../lib/publicUrl';
import { writeAuditLog } from '../../lib/seedData';
import type {
  DiningTable,
  OrderRecord,
  Restaurant,
  StaffMember,
  TableStatus,
} from '../../types/domain';
import { StatusText } from '../common/UiPrimitives';

function BrandedTableQrTile({
  table,
  restaurant,
  publicBaseUrl,
  themeId,
  showCenterBadge,
  onOpenMenu,
}: {
  table: DiningTable;
  restaurant: Restaurant;
  publicBaseUrl?: string;
  themeId: QrCardThemeId;
  showCenterBadge: boolean;
  onOpenMenu: (slug: string, tokenId: string) => void;
}) {
  const [previewUrl, setPreviewUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [busyPdf, setBusyPdf] = useState(false);

  const menuUrl = useMemo(
    () => buildPublicMenuUrl(restaurant.slug, table.qrTokenId, publicBaseUrl),
    [restaurant.slug, table.qrTokenId, publicBaseUrl]
  );

  const qrOptions = useMemo<BrandedQrOptions>(
    () => ({
      url: menuUrl,
      restaurantName: restaurant.name,
      tableNumber: table.tableNumber,
      section: table.section,
      themeId,
      logoUrl: restaurant.logoUrl,
      showCenterBadge,
    }),
    [menuUrl, restaurant.name, restaurant.logoUrl, table.tableNumber, table.section, themeId, showCenterBadge]
  );

  useEffect(() => {
    let active = true;
    void generateBrandedQrPngDataUrl(qrOptions).then((url) => {
      if (active) setPreviewUrl(url);
    });
    return () => {
      active = false;
    };
  }, [qrOptions]);

  const fileBase = `${restaurant.slug}-table-${table.tableNumber.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
      <div className="w-full aspect-[4/5] rounded-lg bg-slate-50 border border-slate-200 overflow-hidden flex items-center justify-center">
        {previewUrl ? (
          <img
            src={previewUrl}
            alt={`Branded QR Card for Table ${table.tableNumber}`}
            className="w-full h-full object-contain"
          />
        ) : (
          <span className="text-xs text-slate-400">Rendering QR...</span>
        )}
      </div>

      <div className="text-[11px] font-mono text-slate-500 truncate" title={menuUrl}>
        /menu/{restaurant.slug}/{table.qrTokenId}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => void downloadBrandedQrPng(qrOptions, fileBase)}
          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A]"
        >
          <Download className="w-3.5 h-3.5" />
          PNG
        </button>
        <button
          type="button"
          disabled={busyPdf}
          onClick={async () => {
            setBusyPdf(true);
            try {
              await downloadBrandedQrPdf(qrOptions, fileBase);
            } finally {
              setBusyPdf(false);
            }
          }}
          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 text-slate-800 bg-white rounded-lg hover:bg-slate-50 disabled:opacity-50"
        >
          <FileDown className="w-3.5 h-3.5" />
          {busyPdf ? 'PDF...' : 'PDF'}
        </button>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(menuUrl);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
          }}
          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 text-slate-700 bg-white rounded-lg hover:bg-slate-50"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copied' : 'Copy Link'}
        </button>
        <button
          type="button"
          onClick={() => onOpenMenu(restaurant.slug, table.qrTokenId)}
          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 text-cyan-800 bg-white rounded-lg hover:bg-slate-50"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Open
        </button>
      </div>
    </div>
  );
}

interface TableAndQrManagementProps {
  restaurant: Restaurant;
  tables: DiningTable[];
  orders: OrderRecord[];
  staff: StaffMember[];
  onOpenMenu: (slug: string, tokenId: string) => void;
  onNavigateOrders: () => void;
  hotelSessionToken?: string | null;
  onRefresh?: () => Promise<void>;
}

const ACTIVE_ORDER_STATUSES = ['Pending', 'Accepted', 'Preparing', 'Ready', 'Served'];

export function TableAndQrManagement({
  restaurant,
  tables,
  orders,
  staff,
  onOpenMenu,
  onNavigateOrders,
  hotelSessionToken,
  onRefresh,
}: TableAndQrManagementProps) {
  const { firebaseUser, activeViewRole } = useAuth();
  const [viewMode, setViewMode] = useState<'floor' | 'qr'>('floor');
  const [showAddForm, setShowAddForm] = useState(false);
  const [tableNumber, setTableNumber] = useState('');
  const [section, setSection] = useState('Main Hall');
  const [capacity, setCapacity] = useState('4');
  const [assignedWaiterName, setAssignedWaiterName] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [editingTable, setEditingTable] = useState<DiningTable | null>(null);
  const [editTableNumber, setEditTableNumber] = useState('');
  const [editSection, setEditSection] = useState('');
  const [editCapacity, setEditCapacity] = useState('4');
  const [editWaiterName, setEditWaiterName] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [customBaseUrl, setCustomBaseUrl] = useState(() => getSavedPublicBaseUrlOverride());
  const [appliedOverride, setAppliedOverride] = useState(() => getSavedPublicBaseUrlOverride());
  const [serverPublicUrl, setServerPublicUrl] = useState<string | null>(null);
  const [qrThemeId, setQrThemeId] = useState<QrCardThemeId>('classic_navy');
  const [showCenterBadge, setShowCenterBadge] = useState(true);
  const [printingStandees, setPrintingStandees] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchPublicAppOrigin().then((url) => {
      if (active) setServerPublicUrl(url);
    });
    return () => {
      active = false;
    };
  }, []);

  const resolvedQrBaseUrl = resolvePublicBaseUrl(appliedOverride || serverPublicUrl);

  const plan = getPlanDefinition(restaurant.planId);
  const waiters = useMemo(
    () => staff.filter((s) => s.status === 'active' && (s.role === 'waiter' || s.role === 'manager')),
    [staff]
  );

  // Map tableId -> active unclosed order (prevents premature table clearing)
  const activeOrderByTable = useMemo(() => {
    const map = new Map<string, OrderRecord>();
    for (const order of orders) {
      if (ACTIVE_ORDER_STATUSES.includes(order.status) && !map.has(order.tableId)) {
        map.set(order.tableId, order);
      }
    }
    return map;
  }, [orders]);

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!firebaseUser && !hotelSessionToken) || !tableNumber.trim()) return;
    if (tables.length >= plan.maxTables) {
      setNotice({
        type: 'error',
        text: `Your ${plan.name} plan allows up to ${plan.maxTables} tables. Upgrade to add more.`,
      });
      return;
    }

    const cleanNum = tableNumber.trim().slice(0, 24);
    if (tables.some((t) => t.tableNumber.toLowerCase() === cleanNum.toLowerCase())) {
      setNotice({ type: 'error', text: `Table ${cleanNum} already exists.` });
      return;
    }

    setSaving(true);
    setNotice(null);
    const suffix = Date.now().toString(36);
    const tableId = `tbl_${restaurant.tenantId.slice(-6)}_${suffix}`;
    const tokenId = `qr_${restaurant.slug.replace(/-/g, '').slice(0, 8)}_${suffix}`;

    try {
      if (hotelSessionToken) {
        const res = await fetch('/api/tenant/tables', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            tableNumber: cleanNum,
            section: section.trim().slice(0, 60) || 'Main Hall',
            capacity: Math.max(1, Math.min(30, Math.floor(Number(capacity) || 4))),
            assignedWaiterName: assignedWaiterName.trim().slice(0, 100) || undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to create table.');
        setTableNumber('');
        setShowAddForm(false);
        setNotice({ type: 'success', text: `Table ${cleanNum} created with unique QR code.` });
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      let signature: string | undefined;
      try {
        const idToken = await firebaseUser.getIdToken();
        const sigRes = await fetch('/api/qr/sign', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            tenantId: restaurant.tenantId,
            tableId,
            tokenId,
          }),
        });
        if (sigRes.ok) {
          const data = (await sigRes.json()) as { signature?: string };
          signature = data.signature;
        }
      } catch {
        // Fallback unsigned token if offline
      }

      const batch = writeBatch(db);
      batch.set(doc(db, 'tables', tableId), {
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        tableNumber: cleanNum,
        section: section.trim().slice(0, 60) || 'Main Hall',
        capacity: Math.max(1, Math.min(30, Math.floor(Number(capacity) || 4))),
        status: 'Available',
        ...(assignedWaiterName.trim() ? { assignedWaiterName: assignedWaiterName.trim().slice(0, 100) } : {}),
        qrTokenId: tokenId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'qrTokens', tokenId), {
        tokenId,
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        restaurantSlug: restaurant.slug,
        tableId,
        tableNumber: cleanNum,
        ...(signature ? { signature } : {}),
        active: true,
        createdAt: serverTimestamp(),
      });

      await batch.commit();

      await writeAuditLog({
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        actorRole: activeViewRole,
        action: 'CREATE_TABLE_QR',
        targetCollection: 'tables',
        targetId: tableId,
        summary: `Created Table ${cleanNum} with unique signed QR token ${tokenId}.`,
      });

      setTableNumber('');
      setShowAddForm(false);
      setNotice({ type: 'success', text: `Table ${cleanNum} created with unique QR code.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `tables/${tableId}`);
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (table: DiningTable, nextStatus: TableStatus) => {
    setNotice(null);
    const activeOrder = activeOrderByTable.get(table.id);

    // Explicit session closure guard: tables do not auto-free while an active dine-in order is open
    if (nextStatus === 'Available' && activeOrder) {
      setNotice({
        type: 'error',
        text: `Table ${table.tableNumber} has active order ${activeOrder.orderNumber} (${activeOrder.status}). Close or settle that order session before marking the table Available.`,
      });
      return;
    }

    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/tables/${encodeURIComponent(table.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({ status: nextStatus }),
        });
        if (!res.ok) throw new Error('Unable to update table status.');
        setNotice({ type: 'success', text: `Table ${table.tableNumber} marked ${nextStatus}.` });
        if (onRefresh) await onRefresh();
        return;
      }

      await updateDoc(doc(db, 'tables', table.id), {
        status: nextStatus,
        ...(nextStatus === 'Available' ? { activeOrderId: deleteField() } : {}),
        updatedAt: serverTimestamp(),
      });
      setNotice({ type: 'success', text: `Table ${table.tableNumber} marked ${nextStatus}.` });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Update failed.' });
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `tables/${table.id}`);
      }
    }
  };

  const handleAssignWaiter = async (table: DiningTable, waiterName: string) => {
    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/tables/${encodeURIComponent(table.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({ assignedWaiterName: waiterName }),
        });
        if (!res.ok) throw new Error('Unable to assign waiter.');
        if (onRefresh) await onRefresh();
        return;
      }

      await updateDoc(doc(db, 'tables', table.id), {
        assignedWaiterName: waiterName || deleteField(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Assign waiter failed.' });
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `tables/${table.id}`);
      }
    }
  };

  const openEditTableModal = (table: DiningTable) => {
    setEditingTable(table);
    setEditTableNumber(table.tableNumber);
    setEditSection(table.section || 'Main Hall');
    setEditCapacity(String(table.capacity));
    setEditWaiterName(table.assignedWaiterName || '');
    setNotice(null);
  };

  const handleSaveTableEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!firebaseUser && !hotelSessionToken) || !editingTable) return;
    const cleanNum = editTableNumber.trim().slice(0, 24);
    if (!cleanNum) {
      setNotice({ type: 'error', text: 'Table number is required.' });
      return;
    }
    const duplicate = tables.some(
      (t) => t.id !== editingTable.id && t.tableNumber.toLowerCase() === cleanNum.toLowerCase()
    );
    if (duplicate) {
      setNotice({ type: 'error', text: `Table ${cleanNum} already exists.` });
      return;
    }

    setSavingEdit(true);
    setNotice(null);
    const parsedCapacity = Math.max(1, Math.min(30, Math.floor(Number(editCapacity) || 4)));
    const cleanSection = editSection.trim().slice(0, 60) || 'Main Hall';
    const cleanWaiter = editWaiterName.trim().slice(0, 100);

    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/tables/${encodeURIComponent(editingTable.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            tableNumber: cleanNum,
            section: cleanSection,
            capacity: parsedCapacity,
            assignedWaiterName: cleanWaiter,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Unable to update table.');
        setEditingTable(null);
        setNotice({ type: 'success', text: `Saved changes for Table ${cleanNum}.` });
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      const batch = writeBatch(db);
      batch.update(doc(db, 'tables', editingTable.id), {
        tableNumber: cleanNum,
        section: cleanSection,
        capacity: parsedCapacity,
        assignedWaiterName: cleanWaiter || deleteField(),
        updatedAt: serverTimestamp(),
      });

      if (editingTable.qrTokenId && cleanNum !== editingTable.tableNumber) {
        batch.update(doc(db, 'qrTokens', editingTable.qrTokenId), {
          tableNumber: cleanNum,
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
        action: 'UPDATE_TABLE',
        targetCollection: 'tables',
        targetId: editingTable.id,
        summary: `Updated Table ${editingTable.tableNumber} -> ${cleanNum} (${cleanSection}, ${parsedCapacity} seats).`,
      });

      setEditingTable(null);
      setNotice({ type: 'success', text: `Saved changes for Table ${cleanNum}.` });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Unable to save table.' });
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `tables/${editingTable.id}`);
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteTable = async (table: DiningTable) => {
    if (activeOrderByTable.has(table.id)) {
      setNotice({
        type: 'error',
        text: `Cannot delete Table ${table.tableNumber} while it has an active order.`,
      });
      return;
    }
    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/tables/${encodeURIComponent(table.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${hotelSessionToken}` },
        });
        if (!res.ok) throw new Error('Unable to delete table.');
        setNotice({ type: 'success', text: `Removed Table ${table.tableNumber} and revoked its QR token.` });
        if (onRefresh) await onRefresh();
        return;
      }

      await deleteDoc(doc(db, 'tables', table.id));
      if (table.qrTokenId) {
        await deleteDoc(doc(db, 'qrTokens', table.qrTokenId));
      }
      setNotice({ type: 'success', text: `Removed Table ${table.tableNumber} and revoked its QR token.` });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Delete failed.' });
      } else {
        handleFirestoreError(error, OperationType.DELETE, `tables/${table.id}`);
      }
    }
  };

  const canManageTables = ['super_admin', 'owner', 'hotel_owner', 'manager'].includes(activeViewRole);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            Floor Tables &amp; QR Codes
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {tables.length} / {plan.maxTables} tables configured · Tables stay occupied until their dining session is settled
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center border border-slate-200 rounded-lg p-0.5 bg-slate-50">
            <button
              type="button"
              onClick={() => setViewMode('floor')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'floor'
                  ? 'bg-[#0B1933] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Floor Layout
            </button>
            <button
              type="button"
              onClick={() => setViewMode('qr')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'qr'
                  ? 'bg-[#0B1933] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <QrCode className="w-3.5 h-3.5" />
              QR Print Studio
            </button>
          </div>

          {viewMode === 'qr' && tables.length > 0 && (
            <button
              type="button"
              disabled={printingStandees}
              onClick={async () => {
                setPrintingStandees(true);
                try {
                  const cards: BrandedQrOptions[] = tables.map((table) => ({
                    url: buildPublicMenuUrl(
                      restaurant.slug,
                      table.qrTokenId,
                      appliedOverride || serverPublicUrl || undefined
                    ),
                    restaurantName: restaurant.name,
                    tableNumber: table.tableNumber,
                    section: table.section,
                    themeId: qrThemeId,
                    logoUrl: restaurant.logoUrl,
                    showCenterBadge,
                  }));
                  await printBrandedQrStandees(cards);
                } finally {
                  setPrintingStandees(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-200 bg-white text-slate-800 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              {printingStandees ? 'Preparing Standees...' : 'Print Table Standees (A4)'}
            </button>
          )}

          {canManageTables && (
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Table
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`text-sm px-4 py-3 rounded-lg border flex items-start justify-between gap-3 no-print ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.type === 'error' && <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
            <span>{notice.text}</span>
          </div>
          {notice.type === 'error' && (
            <button
              type="button"
              onClick={onNavigateOrders}
              className="text-xs font-semibold underline shrink-0"
            >
              Open Orders
            </button>
          )}
        </div>
      )}

      {showAddForm && canManageTables && (
        <form
          onSubmit={handleAddTable}
          className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end no-print"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Table Number *
            </label>
            <input
              type="text"
              required
              value={tableNumber}
              onChange={(e) => setTableNumber(e.target.value)}
              placeholder="e.g. T-05"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Floor Section
            </label>
            <input
              type="text"
              value={section}
              onChange={(e) => setSection(e.target.value)}
              placeholder="Main Hall / Patio"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Seats
            </label>
            <input
              type="number"
              min={1}
              max={30}
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Assigned Waiter
            </label>
            <select
              value={assignedWaiterName}
              onChange={(e) => setAssignedWaiterName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="">Unassigned</option>
              {waiters.map((w) => (
                <option key={w.id} value={w.name}>{w.name}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50"
            >
              {saving ? 'Generating...' : 'Create + QR'}
            </button>
          </div>
        </form>
      )}

      {tables.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
          No tables created yet. Add your dining tables to generate unique customer QR codes.
        </div>
      ) : viewMode === 'floor' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {tables.map((table) => {
            const activeOrder = activeOrderByTable.get(table.id);
            const borderHighlight =
              table.status === 'Bill Requested'
                ? 'border-red-300'
                : table.status === 'Occupied'
                ? 'border-amber-300'
                : table.status === 'Reserved'
                ? 'border-cyan-300'
                : 'border-slate-200';

            return (
              <div
                key={table.id}
                className={`bg-white border ${borderHighlight} rounded-xl p-5 flex flex-col justify-between gap-4`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <div>
                      <h3 className="font-display text-lg font-bold text-slate-900">
                        Table {table.tableNumber}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {table.section || 'Main Floor'} · {table.capacity} seats
                      </p>
                    </div>
                    <StatusText status={table.status} />
                  </div>

                  {activeOrder ? (
                    <div className="mt-3 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-slate-900">
                          {activeOrder.orderNumber}
                        </span>
                        <StatusText status={activeOrder.status} />
                      </div>
                      <p className="text-slate-600 truncate">
                        {activeOrder.customerName} · {activeOrder.itemsSummary.length} item(s)
                      </p>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-slate-400">
                      No active open order
                    </p>
                  )}
                </div>

                <div className="space-y-2.5 pt-3 border-t border-slate-100">
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-medium text-slate-500 w-14 shrink-0">
                      Status
                    </label>
                    <select
                      value={table.status}
                      onChange={(e) => handleStatusChange(table, e.target.value as TableStatus)}
                      className="flex-1 text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white text-slate-800"
                    >
                      <option value="Available">Available</option>
                      <option value="Occupied">Occupied</option>
                      <option value="Reserved">Reserved</option>
                      <option value="Bill Requested">Bill Requested</option>
                    </select>
                  </div>

                  {canManageTables && (
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] font-medium text-slate-500 w-14 shrink-0 flex items-center gap-1">
                        <Users className="w-3 h-3" />
                        Staff
                      </label>
                      <select
                        value={table.assignedWaiterName || ''}
                        onChange={(e) => handleAssignWaiter(table, e.target.value)}
                        className="flex-1 text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white text-slate-800"
                      >
                        <option value="">Unassigned</option>
                        {waiters.map((w) => (
                          <option key={w.id} value={w.name}>{w.name}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenMenu(restaurant.slug, table.qrTokenId)}
                      className="text-xs font-medium text-cyan-800 hover:text-cyan-950 inline-flex items-center gap-1"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      Open Live QR Menu
                    </button>
                    {canManageTables && (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditTableModal(table)}
                          className="p-1 text-slate-500 hover:text-[#0B1933] rounded"
                          title="Edit table"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTable(table)}
                          className="p-1 text-slate-400 hover:text-red-700 rounded"
                          title="Remove table"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 no-print">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-cyan-700" />
                Public Customer QR Menu Base URL
              </div>
              <p className="text-xs text-slate-500 mt-0.5 break-all">
                Active origin:{' '}
                <span className="font-mono font-medium text-slate-800">
                  {resolvedQrBaseUrl || 'Resolving public URL...'}
                </span>
                {' · '}Path:{' '}
                <span className="font-mono text-slate-700">/menu/{restaurant.slug}/&#123;tableToken&#125;</span>
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                type="url"
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder={resolvedQrBaseUrl || 'https://your-domain.com'}
                className="w-64 px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                aria-label="Custom Public Domain Override"
              />
              <button
                type="button"
                onClick={() => {
                  setSavedPublicBaseUrlOverride(customBaseUrl);
                  const saved = getSavedPublicBaseUrlOverride();
                  setAppliedOverride(saved);
                  const resolved = resolvePublicBaseUrl(saved || serverPublicUrl);
                  setNotice({
                    type: 'success',
                    text: saved
                      ? `Updated QR base URL to ${resolved}.`
                      : `Reset QR base URL to automatic public origin (${resolved}).`,
                  });
                }}
                className="px-3 py-1.5 text-xs font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] whitespace-nowrap"
              >
                Apply Domain
              </button>
            </div>
          </div>

          {/* Branded Table QR Theme & Logo Studio Controls */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-cyan-700" />
                Branded Table Standee Theme (High-Contrast Error Correction H)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {Object.values(QR_CARD_THEMES).map((theme) => (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => setQrThemeId(theme.id)}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      qrThemeId === theme.id
                        ? 'border-[#0B1933] bg-[#0B1933] text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full border border-white/50 shrink-0"
                      style={{ backgroundColor: theme.headerBg }}
                    />
                    {theme.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 shrink-0">
              <input
                type="checkbox"
                checked={showCenterBadge}
                onChange={(e) => setShowCenterBadge(e.target.checked)}
                className="rounded border-slate-300"
              />
              Center hotel logo / monogram (safe 16% badge)
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {tables.map((table) => (
              <BrandedTableQrTile
                key={table.id}
                table={table}
                restaurant={restaurant}
                publicBaseUrl={appliedOverride || serverPublicUrl || undefined}
                themeId={qrThemeId}
                showCenterBadge={showCenterBadge}
                onOpenMenu={onOpenMenu}
              />
            ))}
          </div>
        </div>
      )}

      {/* Edit Table Modal */}
      {editingTable && canManageTables && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0B1933]">
                  Edit Table {editingTable.tableNumber}
                </h3>
                <p className="text-xs font-mono text-slate-500">
                  QR Token: {editingTable.qrTokenId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTable(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTableEdit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Table Number *
                </label>
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={editTableNumber}
                  onChange={(e) => setEditTableNumber(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Floor Section
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={editSection}
                    onChange={(e) => setEditSection(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Seats *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    required
                    value={editCapacity}
                    onChange={(e) => setEditCapacity(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Assigned Waiter
                </label>
                <select
                  value={editWaiterName}
                  onChange={(e) => setEditWaiterName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Unassigned</option>
                  {waiters.map((w) => (
                    <option key={w.id} value={w.name}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingTable(null)}
                  className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-5 py-2 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50"
                >
                  {savingEdit ? 'Saving...' : 'Save Table'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
