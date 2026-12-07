import React, { useEffect, useMemo, useState } from 'react';
import {
  deleteField,
  doc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Download,
  FileCheck2,
  Plus,
  Printer,
  QrCode,
  Receipt,
  ShieldCheck,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useAuth } from '../../contexts/AuthContext';
import {
  buildPrintableBillHtml,
  buildTestPrintBill,
  downloadEscPosFile,
  printHtmlViaHiddenIframe,
  type BillPrintFormat,
} from '../../lib/billPrint';
import {
  buildUpiPaymentUri,
  calculateValidatedOrderTotals,
  canTransitionOrderStatus,
  formatInr,
  formatIstDateTime,
  formatIstTime,
  roundInr,
  validateUpiId,
} from '../../lib/domainLogic';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { writeAuditLog } from '../../lib/seedData';
import type {
  BillRecord,
  DiningTable,
  MenuItem,
  OrderPaymentMethod,
  OrderRecord,
  OrderStatus,
  Restaurant,
  RestaurantSettings,
} from '../../types/domain';
import { DietaryIndicator, StatusText } from '../common/UiPrimitives';

interface OrdersAndBillingProps {
  restaurant: Restaurant;
  settings: RestaurantSettings | null;
  orders: OrderRecord[];
  bills?: BillRecord[];
  tables: DiningTable[];
  menuItems: MenuItem[];
  initialTab?: 'all' | 'active' | 'billing';
  hotelSessionToken?: string | null;
  onRefresh?: () => Promise<void>;
}

const NEXT_STATUS_ACTIONS: Record<OrderStatus, OrderStatus[]> = {
  Pending: ['Accepted', 'Preparing', 'Rejected'],
  Accepted: ['Preparing', 'Ready', 'Cancelled'],
  Preparing: ['Ready', 'Cancelled'],
  Ready: ['Served'],
  Served: ['Completed'],
  Completed: [],
  Rejected: [],
  Cancelled: [],
};

export function OrdersAndBilling({
  restaurant,
  settings,
  orders,
  bills = [],
  tables,
  menuItems,
  initialTab = 'active',
  hotelSessionToken,
  onRefresh,
}: OrdersAndBillingProps) {
  const { firebaseUser, activeViewRole } = useAuth();
  const [filterTab, setFilterTab] = useState<'active' | 'all' | 'unpaid' | 'completed'>(
    initialTab === 'billing' ? 'unpaid' : initialTab === 'all' ? 'all' : 'active'
  );
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Billing drawer state
  const [discountInput, setDiscountInput] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<OrderPaymentMethod>('UPI');
  const [paymentRef, setPaymentRef] = useState('');
  const [settling, setSettling] = useState(false);
  const [generatingBill, setGeneratingBill] = useState(false);
  const [confirmingBillPayment, setConfirmingBillPayment] = useState(false);
  const [printFormat, setPrintFormat] = useState<BillPrintFormat>('80mm');
  const [dynamicUpiQrUrl, setDynamicUpiQrUrl] = useState('');
  const [localGeneratedBills, setLocalGeneratedBills] = useState<Record<string, BillRecord>>({});
  const [cashfreeMessage, setCashfreeMessage] = useState<string | null>(null);
  const [initiatingCashfree, setInitiatingCashfree] = useState(false);

  // Manual order modal state
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualTableId, setManualTableId] = useState('');
  const [manualCustomerName, setManualCustomerName] = useState('Walk-in Guest');
  const [manualNotes, setManualNotes] = useState('');
  const [manualCart, setManualCart] = useState<Record<string, number>>({});
  const [submittingManual, setSubmittingManual] = useState(false);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) ?? null,
    [orders, selectedOrderId]
  );

  const linkedBill = useMemo(() => {
    if (!selectedOrder) return null;
    return (
      bills.find((b) => b.orderId === selectedOrder.id) ||
      localGeneratedBills[selectedOrder.id] ||
      null
    );
  }, [bills, localGeneratedBills, selectedOrder]);

  const activeUpiId = (settings?.upiId || restaurant.upiId || '').trim();
  const uploadedUpiQrUrl = (settings?.upiQrImageUrl || restaurant.upiQrImageUrl || '').trim();

  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      if (filterTab === 'active') {
        return ['Pending', 'Accepted', 'Preparing', 'Ready', 'Served'].includes(order.status);
      }
      if (filterTab === 'unpaid') {
        return order.paymentStatus !== 'Paid' && !['Cancelled', 'Rejected'].includes(order.status);
      }
      if (filterTab === 'completed') {
        return ['Completed', 'Cancelled', 'Rejected'].includes(order.status);
      }
      return true;
    });
  }, [orders, filterTab]);

  const handleOpenBill = (order: OrderRecord) => {
    setSelectedOrderId(order.id);
    setDiscountInput(String(order.discountInr || 0));
    setPaymentMethod(order.paymentMethod && order.paymentMethod !== 'Unassigned' ? order.paymentMethod : 'UPI');
    setPaymentRef(order.paymentReference || order.customerPaymentUtr || '');
    setCashfreeMessage(null);
  };

  const handleStatusTransition = async (order: OrderRecord, nextStatus: OrderStatus) => {
    if (!firebaseUser && !hotelSessionToken) return;
    const check = canTransitionOrderStatus(activeViewRole, order.status, nextStatus);
    if (!check.allowed) {
      setNotice({ type: 'error', text: check.reason || 'Status change not permitted.' });
      return;
    }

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
        if (!res.ok) throw new Error(data.error || 'Unable to update order status.');
        setNotice({ type: 'success', text: `Order ${order.orderNumber} updated to ${nextStatus}.` });
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', order.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });

      const tableExists = tables.some((t) => t.id === order.tableId);

      // When accepting or starting prep on a QR order, reflect table occupancy automatically
      if (tableExists && (nextStatus === 'Accepted' || nextStatus === 'Preparing')) {
        batch.update(doc(db, 'tables', order.tableId), {
          status: 'Occupied',
          activeOrderId: order.id,
          updatedAt: serverTimestamp(),
        });
      }

      // If closing/rejecting/cancelling and no other open order exists for this table, release table cleanly
      if (tableExists && ['Completed', 'Rejected', 'Cancelled'].includes(nextStatus)) {
        const otherActive = orders.some(
          (o) =>
            o.id !== order.id &&
            o.tableId === order.tableId &&
            ['Pending', 'Accepted', 'Preparing', 'Ready', 'Served'].includes(o.status)
        );
        if (!otherActive) {
          batch.update(doc(db, 'tables', order.tableId), {
            status: 'Available',
            activeOrderId: deleteField(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      setNotice({ type: 'success', text: `Order ${order.orderNumber} updated to ${nextStatus}.` });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Status update failed.' });
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
      }
    }
  };

  // Compute live bill preview if owner/manager adjusts discount
  const billPreview = useMemo(() => {
    if (!selectedOrder) return null;
    const rawDiscount = Math.max(0, Number(discountInput) || 0);
    const discountInr = roundInr(Math.min(rawDiscount, selectedOrder.subtotalInr));
    const taxable = Math.max(0, roundInr(selectedOrder.subtotalInr - discountInr));
    const cgstPct = settings?.cgstPct ?? restaurant.cgstPct;
    const sgstPct = settings?.sgstPct ?? restaurant.sgstPct;
    const svcPct = settings?.serviceChargePct ?? restaurant.serviceChargePct;
    const cgstInr = roundInr((taxable * cgstPct) / 100);
    const sgstInr = roundInr((taxable * sgstPct) / 100);
    const serviceChargeInr = roundInr((taxable * svcPct) / 100);
    const totalInr = roundInr(taxable + cgstInr + sgstInr + serviceChargeInr);
    return {
      discountInr,
      cgstPct,
      sgstPct,
      svcPct,
      cgstInr,
      sgstInr,
      serviceChargeInr,
      totalInr,
    };
  }, [selectedOrder, discountInput, settings, restaurant]);

  const effectiveBillForPrint = useMemo<BillRecord | null>(() => {
    if (!selectedOrder || !billPreview) return null;
    if (linkedBill) return linkedBill;
    const nowIso = new Date().toISOString();
    const prefix = (settings?.invoicePrefix || restaurant.slug.slice(0, 3)).toUpperCase();
    return {
      id: `preview_${selectedOrder.id}`,
      billNumber: selectedOrder.billNumber || `${prefix}-${selectedOrder.orderNumber}`,
      tenantId: restaurant.tenantId,
      ownerUid: restaurant.ownerUid,
      memberUids: restaurant.memberUids,
      orderId: selectedOrder.id,
      orderNumber: selectedOrder.orderNumber,
      tableId: selectedOrder.tableId,
      tableNumber: selectedOrder.tableNumber,
      restaurantName: restaurant.name,
      restaurantAddress: restaurant.address,
      restaurantCity: restaurant.city,
      restaurantPhone: restaurant.phone,
      restaurantGstin: settings?.gstin || restaurant.gstin,
      customerName: selectedOrder.customerName,
      items: selectedOrder.itemsSummary,
      subtotalInr: selectedOrder.subtotalInr,
      discountInr: billPreview.discountInr,
      cgstPct: billPreview.cgstPct,
      sgstPct: billPreview.sgstPct,
      serviceChargePct: billPreview.svcPct,
      cgstInr: billPreview.cgstInr,
      sgstInr: billPreview.sgstInr,
      serviceChargeInr: billPreview.serviceChargeInr,
      grandTotalInr: billPreview.totalInr,
      paymentStatus:
        selectedOrder.paymentStatus === 'Paid'
          ? 'Paid'
          : selectedOrder.customerPaymentUtr
          ? 'Pending Verification'
          : 'Unpaid',
      paymentMethod: selectedOrder.paymentMethod,
      paymentReference: selectedOrder.paymentReference,
      customerSubmittedUtr: selectedOrder.customerPaymentUtr,
      upiIdSnapshot: activeUpiId || undefined,
      upiQrImageUrlSnapshot: uploadedUpiQrUrl || undefined,
      generatedAtIso: selectedOrder.billGeneratedAtIso || nowIso,
      updatedAtIso: nowIso,
    };
  }, [selectedOrder, billPreview, linkedBill, settings, restaurant, activeUpiId, uploadedUpiQrUrl]);

  useEffect(() => {
    let active = true;
    const targetAmount = linkedBill?.grandTotalInr ?? billPreview?.totalInr ?? 0;
    const targetBillNum = linkedBill?.billNumber ?? selectedOrder?.orderNumber ?? '';
    if (!selectedOrder || !activeUpiId || targetAmount <= 0 || !validateUpiId(activeUpiId).valid) {
      setDynamicUpiQrUrl('');
      return;
    }
    const uri = buildUpiPaymentUri({
      upiId: activeUpiId,
      payeeName: restaurant.name,
      amountInr: targetAmount,
      transactionNote: `${targetBillNum} Table ${selectedOrder.tableNumber}`,
    });
    if (!uri) {
      setDynamicUpiQrUrl('');
      return;
    }
    void QRCode.toDataURL(uri, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
      color: { dark: '#0B1933', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setDynamicUpiQrUrl(url);
      })
      .catch(() => {
        if (active) setDynamicUpiQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [selectedOrder, linkedBill, billPreview, activeUpiId, restaurant.name]);

  const handleGenerateFinalBill = async () => {
    if (!selectedOrder || !billPreview || (!firebaseUser && !hotelSessionToken)) return;
    setGeneratingBill(true);
    setNotice(null);
    try {
      if (hotelSessionToken) {
        const res = await fetch(
          `/api/tenant/orders/${encodeURIComponent(selectedOrder.id)}/bill`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${hotelSessionToken}`,
            },
            body: JSON.stringify({
              discountInr: billPreview.discountInr,
            }),
          }
        );
        const data = (await res.json().catch(() => ({}))) as {
          bill?: BillRecord;
          created?: boolean;
          error?: string;
        };
        if (!res.ok || !data.bill) {
          throw new Error(data.error || 'Unable to generate final bill.');
        }
        setLocalGeneratedBills((prev) => ({ ...prev, [selectedOrder.id]: data.bill! }));
        setNotice({
          type: 'success',
          text: data.created
            ? `Final bill ${data.bill.billNumber} generated (${formatInr(data.bill.grandTotalInr)}) and published to Table ${selectedOrder.tableNumber}.`
            : `Existing final bill ${data.bill.billNumber} loaded (duplicate billing prevented).`,
        });
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      const nowIso = new Date().toISOString();
      const prefix = (settings?.invoicePrefix || restaurant.slug.slice(0, 3)).toUpperCase();
      const billNumber =
        selectedOrder.billNumber ||
        `BILL-${prefix}-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;
      await updateDoc(doc(db, 'orders', selectedOrder.id), {
        billNumber,
        billGeneratedAtIso: selectedOrder.billGeneratedAtIso || nowIso,
        discountInr: billPreview.discountInr,
        totalInr: billPreview.totalInr,
        updatedAt: serverTimestamp(),
      });
      if (effectiveBillForPrint) {
        setLocalGeneratedBills((prev) => ({
          ...prev,
          [selectedOrder.id]: {
            ...effectiveBillForPrint,
            billNumber,
            generatedAtIso: selectedOrder.billGeneratedAtIso || nowIso,
          },
        }));
      }
      setNotice({
        type: 'success',
        text: `Final bill ${billNumber} generated for Table ${selectedOrder.tableNumber}.`,
      });
    } catch (error) {
      setNotice({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to generate final bill.',
      });
    } finally {
      setGeneratingBill(false);
    }
  };

  const handleConfirmBillPayment = async () => {
    if (!selectedOrder || !linkedBill || !hotelSessionToken) return;
    setConfirmingBillPayment(true);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/tenant/bills/${encodeURIComponent(linkedBill.id)}/confirm-payment`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            paymentMethod: paymentMethod === 'Unassigned' || paymentMethod === 'Online' ? 'UPI' : paymentMethod,
            paymentReference: (
              paymentRef.trim() ||
              linkedBill.customerSubmittedUtr ||
              `${paymentMethod.toUpperCase()}-${Date.now().toString().slice(-6)}`
            ).slice(0, 120),
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        bill?: BillRecord;
        error?: string;
      };
      if (!res.ok || !data.bill) {
        throw new Error(data.error || 'Unable to confirm payment.');
      }
      setLocalGeneratedBills((prev) => ({ ...prev, [selectedOrder.id]: data.bill! }));
      setNotice({
        type: 'success',
        text: `Payment verified for ${data.bill.billNumber} via ${data.bill.paymentMethod || paymentMethod}. Table ${selectedOrder.tableNumber} released.`,
      });
      if (onRefresh) await onRefresh();
    } catch (error) {
      setNotice({
        type: 'error',
        text: error instanceof Error ? error.message : 'Payment confirmation failed.',
      });
    } finally {
      setConfirmingBillPayment(false);
    }
  };

  const handlePrintActiveBill = () => {
    if (!effectiveBillForPrint) return;
    const qrForBill = dynamicUpiQrUrl || uploadedUpiQrUrl || undefined;
    const html = buildPrintableBillHtml(effectiveBillForPrint, printFormat, {
      qrDataUrl: qrForBill,
    });
    const ok = printHtmlViaHiddenIframe(html);
    if (!ok) {
      setNotice({
        type: 'error',
        text: 'Unable to open browser print frame. Check browser print permissions.',
      });
    }
  };

  const handleTestPrint = () => {
    const sample = buildTestPrintBill(restaurant);
    const html = buildPrintableBillHtml(sample, printFormat);
    printHtmlViaHiddenIframe(html);
    setNotice({
      type: 'info',
      text: `Sent non-persisted ${printFormat.toUpperCase()} printer alignment test receipt. No real bill was created.`,
    });
  };

  const handleSettleOfflinePayment = async () => {
    if (!selectedOrder || !billPreview || (!firebaseUser && !hotelSessionToken)) return;
    if (paymentMethod === 'Online' || paymentMethod === 'Unassigned') {
      setNotice({
        type: 'error',
        text: 'Select Cash, UPI, or Card to record offline settlement. Online payments require verified Cashfree webhook.',
      });
      return;
    }

    setSettling(true);
    setNotice(null);
    const paymentId = `pay_ord_${selectedOrder.id}_${Date.now().toString(36)}`;

    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/orders/${encodeURIComponent(selectedOrder.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            status: 'Completed',
            paymentStatus: 'Paid',
            paymentMethod,
            paymentReference: (
              paymentRef.trim() || `${paymentMethod.toUpperCase()}-${Date.now().toString().slice(-6)}`
            ).slice(0, 120),
            discountInr: billPreview.discountInr,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Unable to settle bill.');
        setNotice({
          type: 'success',
          text: `Bill settled via ${paymentMethod}. Order ${selectedOrder.orderNumber} closed and Table ${selectedOrder.tableNumber} released.`,
        });
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      const batch = writeBatch(db);
      const isManagerOrOwner = ['super_admin', 'owner', 'hotel_owner', 'manager'].includes(activeViewRole);

      const orderUpdate: Record<string, unknown> = {
        status: 'Completed',
        paymentStatus: 'Paid',
        paymentMethod,
        paymentReference: (paymentRef.trim() || `${paymentMethod.toUpperCase()}-${Date.now().toString().slice(-6)}`).slice(0, 120),
        updatedAt: serverTimestamp(),
      };
      if (isManagerOrOwner) {
        orderUpdate.discountInr = billPreview.discountInr;
        orderUpdate.totalInr = billPreview.totalInr;
      }

      batch.update(doc(db, 'orders', selectedOrder.id), orderUpdate);

      batch.set(doc(db, 'payments', paymentId), {
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        paymentType: 'order',
        referenceId: selectedOrder.id,
        amountInr: isManagerOrOwner ? billPreview.totalInr : selectedOrder.totalInr,
        method: paymentMethod,
        gatewayProvider: 'manual',
        gatewayReference: (paymentRef.trim() || `${paymentMethod.toUpperCase()}-SETTLED`).slice(0, 120),
        status: 'Paid',
        notes: `Bill settled for ${selectedOrder.orderNumber} (Table ${selectedOrder.tableNumber})`,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Release table session cleanly once billed & completed
      const otherActive = orders.some(
        (o) =>
          o.id !== selectedOrder.id &&
          o.tableId === selectedOrder.tableId &&
          ['Pending', 'Accepted', 'Preparing', 'Ready', 'Served'].includes(o.status)
      );
      if (!otherActive) {
        batch.update(doc(db, 'tables', selectedOrder.tableId), {
          status: 'Available',
          activeOrderId: deleteField(),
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
        action: 'SETTLE_ORDER_BILL',
        targetCollection: 'orders',
        targetId: selectedOrder.id,
        summary: `Settled ${selectedOrder.orderNumber} via ${paymentMethod} for ${formatInr(
          isManagerOrOwner ? billPreview.totalInr : selectedOrder.totalInr
        )}.`,
      });

      setNotice({
        type: 'success',
        text: `Bill settled via ${paymentMethod}. Order ${selectedOrder.orderNumber} closed and Table ${selectedOrder.tableNumber} released.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `orders/${selectedOrder.id}`);
    } finally {
      setSettling(false);
    }
  };

  const handleRequestCashfreeOnline = async () => {
    if (!selectedOrder || !billPreview || (!firebaseUser && !hotelSessionToken)) return;
    setInitiatingCashfree(true);
    setCashfreeMessage(null);
    try {
      const bearer = hotelSessionToken || (firebaseUser ? await firebaseUser.getIdToken() : '');
      const res = await fetch('/api/payments/create-intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify({
          orderId: selectedOrder.orderNumber,
          tenantId: restaurant.tenantId,
          amountInr: billPreview.totalInr,
          customerName: selectedOrder.customerName,
          purpose: 'order_bill',
        }),
      });
      const data = (await res.json()) as {
        configured?: boolean;
        status?: string;
        message?: string;
        gatewayOrderId?: string;
      };
      if (!data.configured) {
        setCashfreeMessage(
          data.message ||
            'Cashfree gateway credentials are not configured on the server. Record Cash, UPI, or Card settlement instead — DineOS never simulates online payment success.'
        );
      } else if (data.status === 'created') {
        setCashfreeMessage(
          `Cashfree payment session created (${data.gatewayOrderId}). Order remains Pending until the verified Cashfree webhook confirms payment.`
        );
      } else {
        setCashfreeMessage(data.message || 'Unable to initiate Cashfree checkout.');
      }
    } catch {
      setCashfreeMessage('Could not reach server payment route.');
    } finally {
      setInitiatingCashfree(false);
    }
  };

  const handleCreateManualOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser && !hotelSessionToken) return;
    const table = tables.find((t) => t.id === manualTableId);
    if (!table) {
      setNotice({ type: 'error', text: 'Select a dining table for this order.' });
      return;
    }

    const requestedItems = Object.entries(manualCart)
      .filter(([, qty]) => qty > 0)
      .map(([menuItemId, quantity]) => ({ menuItemId, quantity }));

    if (requestedItems.length === 0) {
      setNotice({ type: 'error', text: 'Add at least one available dish to create the order.' });
      return;
    }

    setSubmittingManual(true);
    setNotice(null);
    const idempotencyKey = `idem_staff_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    try {
      if (hotelSessionToken) {
        const res = await fetch('/api/tenant/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            tableId: table.id,
            customerName: (manualCustomerName.trim() || `Table ${table.tableNumber} Guest`).slice(0, 80),
            notes: manualNotes.trim().slice(0, 300),
            orderSource: activeViewRole === 'waiter' ? 'waiter' : 'owner',
            requestedItems,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          order?: OrderRecord;
          error?: string;
        };
        if (!res.ok || !data.order) {
          throw new Error(data.error || 'Unable to create manual order.');
        }
        setManualCart({});
        setManualNotes('');
        setManualModalOpen(false);
        setNotice({
          type: 'success',
          text: `Order ${data.order.orderNumber} created for Table ${table.tableNumber} and sent to kitchen.`,
        });
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      const taxConfig = {
        cgstPct: settings?.cgstPct ?? restaurant.cgstPct,
        sgstPct: settings?.sgstPct ?? restaurant.sgstPct,
        serviceChargePct: settings?.serviceChargePct ?? restaurant.serviceChargePct,
        discountInr: 0,
      };

      // Validate pricing through server endpoint
      let pricing = calculateValidatedOrderTotals(requestedItems, menuItems, taxConfig);
      try {
        const res = await fetch('/api/orders/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenantId: restaurant.tenantId,
            tableId: table.id,
            idempotencyKey,
            requestedItems,
            catalogItems: menuItems,
            taxConfig,
          }),
        });
        if (res.ok) {
          pricing = await res.json();
        } else if (res.status === 409 || res.status === 422) {
          const errData = (await res.json()) as { error?: string };
          setNotice({ type: 'error', text: errData.error || 'Order validation failed.' });
          setSubmittingManual(false);
          return;
        }
      } catch {
        // Local validation already applied
      }

      if (!pricing.valid) {
        setNotice({ type: 'error', text: pricing.error || 'Invalid order items.' });
        setSubmittingManual(false);
        return;
      }

      const orderId = `ord_${restaurant.tenantId.slice(-6)}_${Date.now().toString(36)}`;
      const orderNumber = `ROS-${restaurant.slug.slice(0, 2).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const source = activeViewRole === 'waiter' ? 'waiter' : 'owner';

      const batch = writeBatch(db);
      batch.set(doc(db, 'orders', orderId), {
        orderNumber,
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        tableId: table.id,
        tableNumber: table.tableNumber,
        qrTokenId: table.qrTokenId,
        idempotencyKey,
        orderSource: source,
        status: 'Accepted',
        paymentStatus: 'Unpaid',
        paymentMethod: 'Unassigned',
        customerName: (manualCustomerName.trim() || `Table ${table.tableNumber} Guest`).slice(0, 80),
        ...(manualNotes.trim() ? { notes: manualNotes.trim().slice(0, 300) } : {}),
        itemsSummary: pricing.itemsSummary,
        subtotalInr: pricing.subtotalInr,
        discountInr: pricing.discountInr,
        cgstInr: pricing.cgstInr,
        sgstInr: pricing.sgstInr,
        serviceChargeInr: pricing.serviceChargeInr,
        totalInr: pricing.totalInr,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      pricing.itemsSummary.forEach((line, idx) => {
        batch.set(doc(db, 'orderItems', `oi_${orderId}_${idx + 1}`), {
          orderId,
          tenantId: restaurant.tenantId,
          ownerUid: restaurant.ownerUid,
          memberUids: restaurant.memberUids,
          menuItemId: line.menuItemId,
          name: line.name,
          dietaryType: line.dietaryType,
          addonNames: line.addonNames,
          quantity: line.quantity,
          unitPriceInr: line.unitPriceInr,
          lineTotalInr: line.lineTotalInr,
          prepStatus: 'Pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      batch.update(doc(db, 'tables', table.id), {
        status: 'Occupied',
        activeOrderId: orderId,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();

      setManualCart({});
      setManualNotes('');
      setManualModalOpen(false);
      setNotice({ type: 'success', text: `Order ${orderNumber} created for Table ${table.tableNumber} and sent to kitchen.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'orders');
    } finally {
      setSubmittingManual(false);
    }
  };

  const availableItems = useMemo(() => menuItems.filter((m) => m.isAvailable), [menuItems]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            Orders, GST Billing &amp; Settlement
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Live QR, waiter, and counter orders · Itemized CGST/SGST invoicing &amp; honest payment tracking
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setManualTableId(tables[0]?.id || '');
            setManualModalOpen(true);
          }}
          disabled={tables.length === 0 || availableItems.length === 0}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50 transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          New Manual Order
        </button>
      </div>

      {notice && (
        <div
          className={`text-sm px-4 py-3 rounded-lg border no-print ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : notice.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-cyan-200 bg-cyan-50 text-cyan-900'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 no-print">
        {[
          { id: 'active', label: 'Active Queue' },
          { id: 'unpaid', label: 'Unpaid Bills' },
          { id: 'completed', label: 'Completed / Closed' },
          { id: 'all', label: 'All Orders' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilterTab(tab.id as typeof filterTab)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              filterTab === tab.id
                ? 'bg-[#0B1933] text-white border-[#0B1933]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Main Split: Orders List + Bill / Settlement Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className={`${selectedOrder ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3 no-print`}>
          {filteredOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
              No orders in this queue right now.
            </div>
          ) : (
            filteredOrders.map((order) => {
              const allowedNext = NEXT_STATUS_ACTIONS[order.status].filter(
                (next) => canTransitionOrderStatus(activeViewRole, order.status, next).allowed
              );
              const isSelected = selectedOrder?.id === order.id;

              return (
                <div
                  key={order.id}
                  className={`bg-white border rounded-xl p-5 transition-colors ${
                    isSelected ? 'border-[#0B1933] ring-1 ring-[#0B1933]/10' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                    <div>
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {order.orderNumber}
                        </span>
                        <span className="text-xs text-slate-500">
                          Table {order.tableNumber} · {order.orderSource.toUpperCase()} · {formatIstTime(order.createdAt)}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-slate-800 mt-0.5">
                        {order.customerName}
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="font-display text-lg font-bold text-slate-900 tabular-nums">
                        {formatInr(order.totalInr)}
                      </div>
                      <div className="flex items-center justify-end gap-2 mt-0.5">
                        <StatusText status={order.status} />
                        <span className="text-slate-300">·</span>
                        <StatusText status={order.paymentStatus} />
                      </div>
                    </div>
                  </div>

                  {/* Line Items */}
                  <div className="border-t border-b border-slate-100 py-2.5 my-3 space-y-1.5">
                    {order.itemsSummary.map((line, idx) => (
                      <div key={idx} className="flex items-start justify-between gap-3 text-xs">
                        <div className="flex items-start gap-2 min-w-0">
                          <DietaryIndicator type={line.dietaryType} />
                          <div>
                            <span className="font-medium text-slate-800">
                              {line.quantity} × {line.name}
                            </span>
                            {line.variantName && (
                              <span className="text-slate-500"> ({line.variantName})</span>
                            )}
                            {line.addonNames?.length > 0 && (
                              <span className="text-slate-500"> + {line.addonNames.join(', ')}</span>
                            )}
                            {line.instructions && (
                              <p className="text-amber-800 mt-0.5">Note: {line.instructions}</p>
                            )}
                          </div>
                        </div>
                        <span className="font-medium text-slate-700 tabular-nums shrink-0">
                          {formatInr(line.lineTotalInr)}
                        </span>
                      </div>
                    ))}
                    {order.notes && (
                      <p className="text-xs text-amber-800 pt-1">
                        Order instructions: {order.notes}
                      </p>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {allowedNext.map((next) => (
                        <button
                          key={next}
                          type="button"
                          onClick={() => handleStatusTransition(order, next)}
                          className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                            next === 'Rejected' || next === 'Cancelled'
                              ? 'border border-red-200 text-red-700 hover:bg-red-50'
                              : 'bg-[#0B1933] text-white hover:bg-[#12264A]'
                          }`}
                        >
                          Mark {next}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenBill(order)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 text-slate-800 rounded-lg hover:bg-slate-50"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      {order.paymentStatus === 'Paid' ? 'View GST Invoice' : 'Bill & Settle'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* GST Bill & Settlement Drawer */}
        {selectedOrder && billPreview && effectiveBillForPrint && (
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden sticky top-20 print-bill-sheet">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70 no-print">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[#0B1933]" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Final Bill, UPI &amp; Print
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrderId(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
                aria-label="Close bill panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Final Bill Generation Status Bar */}
              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 no-print">
                <div className="text-xs">
                  {linkedBill || selectedOrder.billNumber ? (
                    <>
                      <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <FileCheck2 className="w-3.5 h-3.5 text-emerald-700" />
                        Bill #{linkedBill?.billNumber || selectedOrder.billNumber}
                      </span>
                      <span className="text-[11px] text-slate-500 block mt-0.5">
                        Status:{' '}
                        <strong className="text-slate-800">
                          {linkedBill?.paymentStatus ||
                            (selectedOrder.paymentStatus === 'Paid'
                              ? 'Paid'
                              : selectedOrder.customerPaymentUtr
                              ? 'Pending Verification'
                              : 'Unpaid')}
                        </strong>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-slate-900 block">
                        Final Bill Not Generated Yet
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Review items &amp; discount, then generate the official customer bill.
                      </span>
                    </>
                  )}
                </div>
                {!(linkedBill || selectedOrder.billNumber) &&
                  !['Cancelled', 'Rejected'].includes(selectedOrder.status) && (
                    <button
                      type="button"
                      onClick={handleGenerateFinalBill}
                      disabled={generatingBill}
                      className="px-3 py-1.5 text-xs font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50 whitespace-nowrap"
                    >
                      {generatingBill ? 'Generating...' : 'Generate Final Bill'}
                    </button>
                  )}
              </div>

              {/* Customer UPI Proof Pending Verification Banner */}
              {(linkedBill?.paymentStatus === 'Pending Verification' ||
                (selectedOrder.customerPaymentUtr && selectedOrder.paymentStatus !== 'Paid')) && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-2 no-print">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">
                        Customer Submitted UPI Payment Proof — Pending Verification
                      </p>
                      <p className="mt-0.5">
                        UTR / Ref:{' '}
                        <span className="font-mono font-bold text-slate-900">
                          {linkedBill?.customerSubmittedUtr || selectedOrder.customerPaymentUtr}
                        </span>
                      </p>
                      <p className="text-[11px] text-amber-800 mt-0.5">
                        Verify credit in your bank/UPI app before confirming payment below.
                      </p>
                    </div>
                  </div>
                  {linkedBill && hotelSessionToken && (
                    <button
                      type="button"
                      onClick={handleConfirmBillPayment}
                      disabled={confirmingBillPayment}
                      className="w-full py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {confirmingBillPayment
                        ? 'Confirming Payment...'
                        : 'Verify & Confirm Payment Received'}
                    </button>
                  )}
                </div>
              )}

              {/* Printable Invoice Header */}
              <div className="text-center border-b border-dashed border-slate-300 pb-4">
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {restaurant.name}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">{restaurant.address}</p>
                <p className="text-xs text-slate-600">Phone: {restaurant.phone}</p>
                {(settings?.gstin || restaurant.gstin) && (
                  <p className="text-xs font-mono font-semibold text-slate-800 mt-1">
                    GSTIN: {settings?.gstin || restaurant.gstin}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                <div>
                  <span className="text-slate-400 block">Bill / Order</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {linkedBill?.billNumber ||
                      selectedOrder.billNumber ||
                      `${settings?.invoicePrefix ? `${settings.invoicePrefix}-` : ''}${selectedOrder.orderNumber}`}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-400 block">Date &amp; Time (IST)</span>
                  <span className="font-medium text-slate-800">
                    {formatIstDateTime(linkedBill?.generatedAtIso || selectedOrder.createdAt)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Table</span>
                  <span className="font-medium text-slate-900">Table {selectedOrder.tableNumber}</span>
                </div>
                <div className="text-right">
                  <span className="text-slate-400 block">Guest</span>
                  <span className="font-medium text-slate-900">{selectedOrder.customerName}</span>
                </div>
              </div>

              {/* Itemized Breakdown */}
              <div className="border-t border-b border-dashed border-slate-300 py-3 space-y-2 text-xs">
                {selectedOrder.itemsSummary.map((line, i) => (
                  <div key={i} className="flex justify-between gap-2">
                    <span className="text-slate-800">
                      {line.quantity} × {line.name}
                      {line.variantName ? ` (${line.variantName})` : ''}
                    </span>
                    <span className="font-medium text-slate-900 tabular-nums shrink-0">
                      {formatInr(line.lineTotalInr)}
                    </span>
                  </div>
                ))}
              </div>

              {/* Totals */}
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="tabular-nums">{formatInr(selectedOrder.subtotalInr)}</span>
                </div>

                {selectedOrder.paymentStatus !== 'Paid' &&
                  !linkedBill &&
                  ['super_admin', 'owner', 'hotel_owner', 'manager'].includes(activeViewRole) && (
                    <div className="flex items-center justify-between gap-2 no-print">
                      <label className="text-slate-600">Discount (INR)</label>
                      <input
                        type="number"
                        min={0}
                        max={selectedOrder.subtotalInr}
                        value={discountInput}
                        onChange={(e) => setDiscountInput(e.target.value)}
                        className="w-24 px-2 py-1 text-right text-xs border border-slate-200 rounded tabular-nums"
                      />
                    </div>
                  )}

                {effectiveBillForPrint.discountInr > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span className="tabular-nums">− {formatInr(effectiveBillForPrint.discountInr)}</span>
                  </div>
                )}

                <div className="flex justify-between text-slate-600">
                  <span>CGST ({effectiveBillForPrint.cgstPct}%)</span>
                  <span className="tabular-nums">{formatInr(effectiveBillForPrint.cgstInr)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>SGST ({effectiveBillForPrint.sgstPct}%)</span>
                  <span className="tabular-nums">{formatInr(effectiveBillForPrint.sgstInr)}</span>
                </div>
                {effectiveBillForPrint.serviceChargeInr > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Service Charge ({effectiveBillForPrint.serviceChargePct}%)</span>
                    <span className="tabular-nums">{formatInr(effectiveBillForPrint.serviceChargeInr)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
                  <span>Grand Total</span>
                  <span className="tabular-nums">{formatInr(effectiveBillForPrint.grandTotalInr)}</span>
                </div>
              </div>

              {/* Hotel UPI Payment QR Preview (when unpaid) */}
              {selectedOrder.paymentStatus !== 'Paid' && (dynamicUpiQrUrl || uploadedUpiQrUrl || activeUpiId) && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-center space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700 flex items-center justify-center gap-1">
                    <QrCode className="w-3.5 h-3.5 text-cyan-700" />
                    {restaurant.name} UPI Payment QR
                  </div>
                  {(dynamicUpiQrUrl || uploadedUpiQrUrl) && (
                    <img
                      src={dynamicUpiQrUrl || uploadedUpiQrUrl}
                      alt="Hotel UPI Payment QR"
                      className="w-32 h-32 mx-auto object-contain bg-white border border-slate-200 rounded p-1"
                    />
                  )}
                  {activeUpiId && (
                    <div className="text-xs font-mono font-semibold text-slate-900">
                      {activeUpiId}
                    </div>
                  )}
                  <p className="text-[11px] text-slate-500">
                    {dynamicUpiQrUrl
                      ? `Dynamic UPI QR pre-filled for ${formatInr(effectiveBillForPrint.grandTotalInr)}`
                      : `Customer pays ${formatInr(effectiveBillForPrint.grandTotalInr)} and staff confirms below`}
                  </p>
                </div>
              )}

              {/* Thermal & A4 Bill Printing Controls */}
              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/80 space-y-2.5 no-print">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Printer className="w-3.5 h-3.5 text-[#0B1933]" />
                    Bill Printing Format
                  </span>
                  <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
                    {(
                      [
                        { id: '58mm', label: '58mm' },
                        { id: '80mm', label: '80mm' },
                        { id: 'a4', label: 'A4' },
                      ] as Array<{ id: BillPrintFormat; label: string }>
                    ).map((fmt) => (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => setPrintFormat(fmt.id)}
                        className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors ${
                          printFormat === fmt.id
                            ? 'bg-[#0B1933] text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handlePrintActiveBill}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A]"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print Bill ({printFormat.toUpperCase()})
                  </button>
                  <button
                    type="button"
                    onClick={handleTestPrint}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50"
                  >
                    Test Print
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() =>
                      downloadEscPosFile(
                        effectiveBillForPrint,
                        printFormat === '58mm' ? '58mm' : '80mm',
                        false
                      )
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-800 hover:underline"
                  >
                    <Download className="w-3 h-3" />
                    ESC/POS Text (.txt)
                  </button>
                  <span className="text-slate-300">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      downloadEscPosFile(
                        effectiveBillForPrint,
                        printFormat === '58mm' ? '58mm' : '80mm',
                        true
                      )
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-800 hover:underline"
                  >
                    <Download className="w-3 h-3" />
                    Raw ESC/POS (.bin)
                  </button>
                </div>
                <p className="text-[10.5px] text-slate-500 leading-relaxed">
                  Uses browser/OS print dialog for USB, Wi-Fi, or AirPrint/Android printers. For direct Bluetooth/USB ESC/POS thermal cutting, send the exported ESC/POS file via RawBT (Android) or QZ Tray (Desktop).
                </p>
              </div>

              {/* Settlement Controls */}
              {selectedOrder.paymentStatus === 'Paid' ? (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                  <div>
                    <span className="font-semibold">Settled via {selectedOrder.paymentMethod}</span>
                    {selectedOrder.paymentReference && (
                      <span className="block font-mono text-[11px] text-emerald-800">
                        Ref: {selectedOrder.paymentReference}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3 pt-2 border-t border-slate-200 no-print">
                  <div className="grid grid-cols-3 gap-2">
                    {(['UPI', 'Cash', 'Card'] as OrderPaymentMethod[]).map((method) => (
                      <button
                        key={method}
                        type="button"
                        onClick={() => setPaymentMethod(method)}
                        className={`py-2 text-xs font-medium rounded-lg border transition-colors ${
                          paymentMethod === method
                            ? 'bg-[#0B1933] text-white border-[#0B1933]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {method}
                      </button>
                    ))}
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      UTR / Receipt Reference (Never enter raw card numbers)
                    </label>
                    <input
                      type="text"
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      placeholder="e.g. UPI-UTR-92841 or POS Slip #"
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={
                      linkedBill && hotelSessionToken
                        ? handleConfirmBillPayment
                        : handleSettleOfflinePayment
                    }
                    disabled={settling || confirmingBillPayment}
                    className="w-full py-2.5 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50 transition-colors"
                  >
                    {settling || confirmingBillPayment
                      ? 'Confirming Payment...'
                      : `Confirm Payment (${paymentMethod}) & Close Table`}
                  </button>

                  <div className="pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={handleRequestCashfreeOnline}
                      disabled={initiatingCashfree}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      {initiatingCashfree
                        ? 'Checking Cashfree Server...'
                        : 'Request Online Checkout (Cashfree Server API)'}
                    </button>
                    {cashfreeMessage && (
                      <div className="mt-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                        <span>{cashfreeMessage}</span>
                      </div>
                    )}
                    <p className="mt-2 text-[11px] text-slate-500 flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-cyan-700 shrink-0" />
                      Card numbers are never stored in DineOS. Payment marks Paid only after staff verification.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Create Manual Order Modal */}
      {manualModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[88vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-slate-900">
                Create Manual Table Order
              </h3>
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateManualOrder} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Table *
                  </label>
                  <select
                    required
                    value={manualTableId}
                    onChange={(e) => setManualTableId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {tables.map((t) => (
                      <option key={t.id} value={t.id}>
                        Table {t.tableNumber} ({t.status})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Guest Name
                  </label>
                  <input
                    type="text"
                    value={manualCustomerName}
                    onChange={(e) => setManualCustomerName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">
                  Select Available Dishes
                </label>
                <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {availableItems.map((item) => {
                    const qty = manualCart[item.id] || 0;
                    return (
                      <div key={item.id} className="px-3 py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <DietaryIndicator type={item.dietaryType} />
                            <span className="text-sm font-medium text-slate-900 truncate">
                              {item.name}
                            </span>
                          </div>
                          <span className="text-xs text-slate-500 tabular-nums">
                            {formatInr(item.priceInr)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setManualCart((prev) => ({
                                ...prev,
                                [item.id]: Math.max(0, (prev[item.id] || 0) - 1),
                              }))
                            }
                            className="w-7 h-7 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            −
                          </button>
                          <span className="w-6 text-center text-xs font-semibold tabular-nums">
                            {qty}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setManualCart((prev) => ({
                                ...prev,
                                [item.id]: (prev[item.id] || 0) + 1,
                              }))
                            }
                            className="w-7 h-7 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kitchen Notes (Optional)
                </label>
                <input
                  type="text"
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                  placeholder="Jain preparation, less oil, serve starters first..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setManualModalOpen(false)}
                  className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingManual}
                  className="px-5 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50"
                >
                  {submittingManual ? 'Validating & Sending...' : 'Send Order to Kitchen'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
