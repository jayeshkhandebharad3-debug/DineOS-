import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  type QueryConstraint,
} from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { toDateFromFirestore } from '../lib/domainLogic';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  BillRecord,
  DiningTable,
  MenuCategory,
  MenuItem,
  OrderRecord,
  PaymentRecord,
  QrToken,
  Restaurant,
  RestaurantSettings,
  ReviewRecord,
  StaffMember,
  SubscriptionRecord,
  SupportTicket,
  WaiterCall,
} from '../types/domain';

export interface TenantDataState {
  categories: MenuCategory[];
  menuItems: MenuItem[];
  tables: DiningTable[];
  qrTokens: QrToken[];
  orders: OrderRecord[];
  bills: BillRecord[];
  waiterCalls: WaiterCall[];
  staff: StaffMember[];
  reviews: ReviewRecord[];
  payments: PaymentRecord[];
  subscription: SubscriptionRecord | null;
  settings: RestaurantSettings | null;
  supportTickets: SupportTicket[];
  loading: boolean;
  isApiBacked: boolean;
  refresh: () => Promise<void>;
}

export function useTenantData(tenantId: string | null): TenantDataState {
  const {
    firebaseUser,
    isSuperAdmin,
    hotelSessionToken,
    hotelSessionSubscription,
    isHotelOwnerAuthenticated,
    refreshHotelSession,
    syncHotelSessionWorkspace,
  } = useAuth();
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [qrTokens, setQrTokens] = useState<QrToken[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [bills, setBills] = useState<BillRecord[]>([]);
  const [waiterCalls, setWaiterCalls] = useState<WaiterCall[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(
    () => hotelSessionSubscription
  );
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);

  const isApiBacked = Boolean(isHotelOwnerAuthenticated && hotelSessionToken);

  useEffect(() => {
    if (isApiBacked && hotelSessionSubscription) {
      setSubscription((prev) => prev ?? hotelSessionSubscription);
    }
  }, [isApiBacked, hotelSessionSubscription]);

  const fetchApiWorkspace = useCallback(
    async (signal?: AbortSignal) => {
      if (!hotelSessionToken) return;
      try {
        const res = await fetch('/api/tenant/workspace', {
          headers: { Authorization: `Bearer ${hotelSessionToken}` },
          cache: 'no-store',
          signal,
        });
        if (signal?.aborted) return;
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            void refreshHotelSession();
          }
          return;
        }
        const data = (await res.json()) as {
          restaurant?: Restaurant;
          categories: MenuCategory[];
          menuItems: MenuItem[];
          tables: DiningTable[];
          qrTokens: QrToken[];
          orders: OrderRecord[];
          bills?: BillRecord[];
          waiterCalls: WaiterCall[];
          staff: StaffMember[];
          reviews: ReviewRecord[];
          payments: PaymentRecord[];
          subscription: SubscriptionRecord | null;
          settings: RestaurantSettings | null;
        };
        if (signal?.aborted) return;
        setCategories(data.categories || []);
        setMenuItems(data.menuItems || []);
        setTables(data.tables || []);
        setQrTokens(data.qrTokens || []);
        setOrders(data.orders || []);
        setBills(data.bills || []);
        setWaiterCalls(data.waiterCalls || []);
        setStaff(data.staff || []);
        setReviews(data.reviews || []);
        setPayments(data.payments || []);
        setSubscription(data.subscription || null);
        setSettings(data.settings || null);
        setSupportTickets([]);
        if (data.restaurant) {
          syncHotelSessionWorkspace(data.restaurant, data.subscription || null);
        }
      } catch {
        // Ignore transient network errors, aborts, or server reloads during background polling
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [hotelSessionToken, refreshHotelSession, syncHotelSessionWorkspace]
  );

  // Mode A: Strictly isolated server-backed Hotel Owner session (Login ID + Password)
  useEffect(() => {
    if (!isApiBacked || !tenantId) return;
    let active = true;
    let currentController = new AbortController();

    const runSync = () => {
      if (!active) return;
      currentController.abort();
      currentController = new AbortController();
      void fetchApiWorkspace(currentController.signal);
    };

    setLoading(true);
    runSync();
    const timer = window.setInterval(runSync, 5000);
    return () => {
      active = false;
      currentController.abort();
      window.clearInterval(timer);
    };
  }, [isApiBacked, tenantId, fetchApiWorkspace]);

  // Mode B: Firestore-backed real-time listeners (Super Admin or Firebase-authenticated workspace)
  useEffect(() => {
    if (isApiBacked) return;

    if (!tenantId || !firebaseUser) {
      setCategories([]);
      setMenuItems([]);
      setTables([]);
      setQrTokens([]);
      setOrders([]);
      setBills([]);
      setWaiterCalls([]);
      setStaff([]);
      setReviews([]);
      setPayments([]);
      setSubscription(null);
      setSettings(null);
      setSupportTickets([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    const privateConstraints = (): QueryConstraint[] => {
      const base: QueryConstraint[] = [where('tenantId', '==', tenantId)];
      if (!isSuperAdmin) {
        base.push(where('memberUids', 'array-contains', firebaseUser.uid));
      }
      return base;
    };

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        query(collection(db, 'categories'), ...privateConstraints()),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<MenuCategory, 'id'>) }))
            .sort((a, b) => a.sortOrder - b.sortOrder);
          setCategories(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'categories')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'menuItems'), ...privateConstraints()),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<MenuItem, 'id'>) }))
            .sort((a, b) => a.name.localeCompare(b.name));
          setMenuItems(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'menuItems')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tables'), ...privateConstraints()),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<DiningTable, 'id'>) }))
            .sort((a, b) =>
              a.tableNumber.localeCompare(b.tableNumber, undefined, { numeric: true })
            );
          setTables(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'tables')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'orders'), ...privateConstraints()),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<OrderRecord, 'id'>) }))
            .sort(
              (a, b) =>
                toDateFromFirestore(b.createdAt).getTime() -
                toDateFromFirestore(a.createdAt).getTime()
            );
          setOrders(list);
          setLoading(false);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'orders')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'waiterCalls'), ...privateConstraints()),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<WaiterCall, 'id'>) }))
            .sort(
              (a, b) =>
                toDateFromFirestore(b.createdAt).getTime() -
                toDateFromFirestore(a.createdAt).getTime()
            );
          setWaiterCalls(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'waiterCalls')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'staff'), ...privateConstraints()),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
            .sort((a, b) => a.name.localeCompare(b.name));
          setStaff(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'staff')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'reviews'), ...privateConstraints()),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<ReviewRecord, 'id'>) }))
            .sort(
              (a, b) =>
                toDateFromFirestore(b.createdAt).getTime() -
                toDateFromFirestore(a.createdAt).getTime()
            );
          setReviews(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'reviews')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'payments'), ...privateConstraints()),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRecord, 'id'>) }))
            .sort(
              (a, b) =>
                toDateFromFirestore(b.createdAt).getTime() -
                toDateFromFirestore(a.createdAt).getTime()
            );
          setPayments(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'payments')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'subscriptions'), ...privateConstraints()),
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SubscriptionRecord, 'id'>),
          }));
          setSubscription(list[0] ?? null);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'subscriptions')
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'restaurantSettings', tenantId),
        (snap) => {
          if (snap.exists()) {
            setSettings({ id: snap.id, ...(snap.data() as Omit<RestaurantSettings, 'id'>) });
          } else {
            setSettings(null);
          }
        },
        (error) => handleFirestoreError(error, OperationType.GET, `restaurantSettings/${tenantId}`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'supportTickets'), ...privateConstraints()),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicket, 'id'>) }))
            .sort(
              (a, b) =>
                toDateFromFirestore(b.createdAt).getTime() -
                toDateFromFirestore(a.createdAt).getTime()
            );
          setSupportTickets(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'supportTickets')
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [isApiBacked, tenantId, firebaseUser, isSuperAdmin]);

  return {
    categories,
    menuItems,
    tables,
    qrTokens,
    orders,
    bills,
    waiterCalls,
    staff,
    reviews,
    payments,
    subscription,
    settings,
    supportTickets,
    loading,
    isApiBacked,
    refresh: () => fetchApiWorkspace(),
  };
}
