import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  IndianRupee,
  LayoutGrid,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  buildOrdersCsv,
  calculateRemainingDays,
  formatInr,
  formatIstDate,
  formatIstDateTime,
  formatIstTime,
  getPlanDefinition,
  hasPlanFeature,
  toDateFromFirestore,
} from '../../lib/domainLogic';
import type {
  DiningTable,
  OrderRecord,
  OrderStatus,
  PaymentRecord,
  Restaurant,
  SubscriptionRecord,
} from '../../types/domain';
import { DietaryIndicator, StatusText } from '../common/UiPrimitives';

interface OwnerOverviewAndReportsProps {
  restaurant: Restaurant;
  orders: OrderRecord[];
  tables: DiningTable[];
  subscription?: SubscriptionRecord | null;
  payments?: PaymentRecord[];
  mode: 'overview' | 'reports';
  onNavigateSection: (section: string) => void;
  hotelSessionToken?: string | null;
}

type ChartRange = 'daily' | 'weekly' | 'monthly';

function getIstDateKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function OwnerOverviewAndReports({
  restaurant,
  orders,
  tables,
  subscription,
  payments = [],
  mode,
  onNavigateSection,
  hotelSessionToken,
}: OwnerOverviewAndReportsProps) {
  const { firebaseUser } = useAuth();
  const [chartRange, setChartRange] = useState<ChartRange>('daily');
  const [statusFilter, setStatusFilter] = useState<OrderStatus | 'All'>('All');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'qr' | 'waiter' | 'owner'>('all');
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const canExportCsv = hasPlanFeature(restaurant.planId, 'reports_csv');
  const currentPlan = getPlanDefinition(restaurant.planId);
  const remainingDays = calculateRemainingDays(subscription?.expiryDateIso);
  const isTrialActive =
    subscription?.status === 'trial' ||
    restaurant.status === 'trial' ||
    Boolean(subscription?.isTrial);
  const latestSubscriptionPayment = useMemo(() => {
    const subPays = payments.filter((p) => p.paymentType === 'subscription');
    if (subPays.length === 0) return null;
    return [...subPays].sort(
      (a, b) =>
        toDateFromFirestore(b.createdAt).getTime() - toDateFromFirestore(a.createdAt).getTime()
    )[0];
  }, [payments]);

  const todayKey = useMemo(() => getIstDateKey(new Date()), []);

  const kpis = useMemo(() => {
    const todayOrders = orders.filter((o) => getIstDateKey(toDateFromFirestore(o.createdAt)) === todayKey);
    const paidToday = todayOrders.filter((o) => o.paymentStatus === 'Paid');
    const totalSalesToday = paidToday.reduce((sum, o) => sum + o.totalInr, 0);
    const totalPaidAllTime = orders
      .filter((o) => o.paymentStatus === 'Paid')
      .reduce((sum, o) => sum + o.totalInr, 0);
    const pendingOrders = orders.filter((o) =>
      ['Pending', 'Accepted', 'Preparing', 'Ready'].includes(o.status)
    ).length;
    const completedOrders = orders.filter((o) => o.status === 'Completed').length;
    const servedOrders = orders.filter((o) => o.status === 'Served').length;
    const availableTables = tables.filter((t) => t.status === 'Available').length;
    const occupiedTables = tables.filter((t) => t.status === 'Occupied').length;
    const reservedTables = tables.filter((t) => t.status === 'Reserved').length;
    const billRequestedTables = tables.filter((t) => t.status === 'Bill Requested').length;
    const activeTables = tables.length - availableTables;

    return {
      totalOrdersToday: todayOrders.length,
      totalSalesToday,
      totalPaidAllTime,
      pendingOrders,
      completedOrders,
      servedOrders,
      activeTables,
      availableTables,
      occupiedTables,
      reservedTables,
      billRequestedTables,
      totalTables: tables.length,
    };
  }, [orders, tables, todayKey]);

  const popularItems = useMemo(() => {
    const counts = new Map<
      string,
      { name: string; dietaryType: 'veg' | 'non_veg' | 'egg'; qty: number; revenueInr: number }
    >();
    for (const order of orders) {
      if (order.status === 'Cancelled' || order.status === 'Rejected') continue;
      for (const line of order.itemsSummary) {
        const existing = counts.get(line.menuItemId);
        if (existing) {
          existing.qty += line.quantity;
          existing.revenueInr += line.lineTotalInr;
        } else {
          counts.set(line.menuItemId, {
            name: line.name,
            dietaryType: line.dietaryType,
            qty: line.quantity,
            revenueInr: line.lineTotalInr,
          });
        }
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 6);
  }, [orders]);

  const chartData = useMemo((): { label: string; sales: number; orders: number }[] => {
    const now = new Date();
    const paidOrders = orders.filter((o) => o.paymentStatus === 'Paid');

    if (chartRange === 'daily') {
      const buckets: { key: string; label: string; sales: number; orders: number }[] = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
        const key = getIstDateKey(d);
        const label = new Intl.DateTimeFormat('en-IN', {
          timeZone: 'Asia/Kolkata',
          day: '2-digit',
          month: 'short',
        }).format(d);
        buckets.push({ key, label, sales: 0, orders: 0 });
      }
      for (const order of paidOrders) {
        const k = getIstDateKey(toDateFromFirestore(order.createdAt));
        const bucket = buckets.find((b) => b.key === k);
        if (bucket) {
          bucket.sales = Math.round((bucket.sales + order.totalInr) * 100) / 100;
          bucket.orders += 1;
        }
      }
      return buckets.map(({ label, sales, orders: count }) => ({ label, sales, orders: count }));
    }

    if (chartRange === 'weekly') {
      const buckets = [3, 2, 1, 0].map((weeksAgo) => {
        const end = now.getTime() - weeksAgo * 7 * 24 * 60 * 60 * 1000;
        const start = end - 7 * 24 * 60 * 60 * 1000;
        return {
          start,
          end,
          label: weeksAgo === 0 ? 'This Week' : `${weeksAgo}w ago`,
          sales: 0,
          orders: 0,
        };
      });
      for (const order of paidOrders) {
        const ts = toDateFromFirestore(order.createdAt).getTime();
        const bucket = buckets.find((b) => ts >= b.start && ts <= b.end);
        if (bucket) {
          bucket.sales = Math.round((bucket.sales + order.totalInr) * 100) / 100;
          bucket.orders += 1;
        }
      }
      return buckets.map(({ label, sales, orders: count }) => ({ label, sales, orders: count }));
    }

    const buckets: { yearMonth: string; label: string; sales: number; orders: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit' }).format(d);
      buckets.push({ yearMonth: ym, label, sales: 0, orders: 0 });
    }
    for (const order of paidOrders) {
      const d = toDateFromFirestore(order.createdAt);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const bucket = buckets.find((b) => b.yearMonth === ym);
      if (bucket) {
        bucket.sales = Math.round((bucket.sales + order.totalInr) * 100) / 100;
        bucket.orders += 1;
      }
    }
    return buckets.map(({ label, sales, orders: count }) => ({ label, sales, orders: count }));
  }, [orders, chartRange]);

  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      if (statusFilter !== 'All' && order.status !== statusFilter) return false;
      if (sourceFilter !== 'all' && order.orderSource !== sourceFilter) return false;
      return true;
    });
  }, [orders, statusFilter, sourceFilter]);

  const handleExportCsv = async () => {
    if (!canExportCsv) {
      setExportNotice('CSV report export requires the Professional or Premium plan.');
      return;
    }
    setExporting(true);
    setExportNotice(null);
    try {
      let csvText = '';
      if (hotelSessionToken || firebaseUser) {
        const token = hotelSessionToken || (firebaseUser ? await firebaseUser.getIdToken() : '');
        const res = await fetch('/api/reports/export-csv', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            tenantSlug: restaurant.slug,
            orders: filteredOrders,
          }),
        });
        if (res.ok) {
          csvText = await res.text();
        }
      }
      if (!csvText) {
        csvText = buildOrdersCsv(filteredOrders);
      }

      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${restaurant.slug}-orders-report.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setExportNotice(`Exported ${filteredOrders.length} orders to CSV.`);
    } catch {
      setExportNotice('Unable to generate CSV export right now.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            {mode === 'overview' ? `${restaurant.name} Overview` : 'Order History & Sales Reports'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {mode === 'overview'
              ? `${restaurant.city} · Live IST operations · Verified settled revenue only`
              : 'Filter completed and active orders, inspect GST totals, and export CSV reports.'}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {mode === 'overview' ? (
            <button
              type="button"
              onClick={() => onNavigateSection('orders')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] transition-colors whitespace-nowrap"
            >
              Manage Live Orders
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exporting || filteredOrders.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              {exporting ? 'Exporting...' : 'Export CSV Report'}
            </button>
          )}
        </div>
      </div>

      {exportNotice && (
        <div className="text-sm px-4 py-3 rounded-lg border border-cyan-200 bg-cyan-50/70 text-cyan-900">
          {exportNotice}
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider mb-2">
            <span>Today&apos;s Sales</span>
            <IndianRupee className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {formatInr(kpis.totalSalesToday)}
          </div>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            Settled paid orders · {formatInr(kpis.totalPaidAllTime)} all-time
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider mb-2">
            <span>Total Orders</span>
            <ShoppingBag className="w-4 h-4 text-cyan-700" />
          </div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {orders.length}
          </div>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {kpis.totalOrdersToday} placed today (IST)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider mb-2">
            <span>Pending Orders</span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="font-display text-2xl font-bold text-amber-700 tabular-nums">
            {kpis.pendingOrders}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Pending, accepted, preparing, or ready
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider mb-2">
            <span>Completed Orders</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums">
            {kpis.completedOrders}
          </div>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {kpis.servedOrders} served awaiting settlement
          </p>
        </div>
      </div>

      {/* Live Table Status + Subscription Status Strip (Overview Mode) */}
      {mode === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <LayoutGrid className="w-4 h-4 text-cyan-700" />
                  Live Table Status
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {kpis.activeTables} of {kpis.totalTables} tables active · {kpis.availableTables} available · {kpis.occupiedTables} occupied · {kpis.reservedTables} reserved · {kpis.billRequestedTables} bill requested
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateSection('tables')}
                className="text-xs font-semibold text-cyan-800 hover:text-cyan-950 whitespace-nowrap"
              >
                Manage Tables →
              </button>
            </div>

            {tables.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                No dining tables configured yet. Add tables to generate live table QR codes.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                {tables.slice(0, 8).map((tbl) => (
                  <button
                    key={tbl.id}
                    type="button"
                    onClick={() => onNavigateSection('tables')}
                    className={`text-left px-3 py-2.5 rounded-lg border transition-colors hover:bg-slate-50 ${
                      tbl.status === 'Bill Requested'
                        ? 'border-red-200 bg-red-50/40'
                        : tbl.status === 'Occupied'
                        ? 'border-amber-200 bg-amber-50/40'
                        : tbl.status === 'Reserved'
                        ? 'border-cyan-200 bg-cyan-50/40'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-display text-sm font-bold text-slate-900">
                        {tbl.tableNumber}
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {tbl.capacity}p
                      </span>
                    </div>
                    <div className="mt-1">
                      <StatusText status={tbl.status} />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-cyan-700" />
                  Hotel &amp; Subscription
                </h2>
                <StatusText status={subscription?.status || restaurant.status} />
              </div>

              {isTrialActive && (
                <div className="mb-3 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  <span className="font-semibold">
                    Free Trial: {remainingDays} day(s) remaining
                  </span>
                  <span className="block text-[11px] text-amber-800 mt-0.5">
                    Upgrade before expiry to avoid dashboard interruption.
                  </span>
                </div>
              )}

              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Hotel Name</span>
                  <span className="font-semibold text-slate-900 truncate max-w-[160px]">
                    {restaurant.name}
                  </span>
                </div>
                {restaurant.loginId && (
                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Hotel Login ID</span>
                    <span className="font-mono font-semibold text-cyan-800">
                      {restaurant.loginId}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Subscription Plan</span>
                  <span className="font-semibold text-slate-900">
                    {subscription?.planName || currentPlan.name} (
                    {currentPlan.isTrial ? 'Free' : `${formatInr(currentPlan.monthlyPriceInr)}/mo`})
                  </span>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Expiry Date</span>
                  <span className="font-mono font-medium text-slate-800">
                    {subscription ? formatIstDate(subscription.expiryDateIso) : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-500">Latest Payment</span>
                  {latestSubscriptionPayment ? (
                    <StatusText status={latestSubscriptionPayment.status} />
                  ) : (
                    <span className="text-slate-500">
                      {isTrialActive ? 'Free Trial (₹0)' : 'None submitted'}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between py-1">
                  <span className="text-slate-500">Table Limit</span>
                  <span className="font-mono text-slate-800 tabular-nums">
                    {kpis.totalTables} / {currentPlan.maxTables} tables
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigateSection('subscription')}
              className="mt-4 w-full py-2 text-xs font-semibold border border-slate-300 text-[#0B1933] rounded-lg hover:bg-slate-50 transition-colors"
            >
              {isTrialActive ? 'Upgrade Plan via Payment QR' : 'Manage Subscription & Renewal'}
            </button>
          </div>
        </div>
      )}

      {/* Sales Chart + Popular Items */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-cyan-700" />
                Verified Sales Revenue (INR)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Only paid and settled bills are included in revenue charts
              </p>
            </div>
            <div className="inline-flex items-center border border-slate-200 rounded-lg p-0.5 bg-slate-50 self-start">
              {(['daily', 'weekly', 'monthly'] as ChartRange[]).map((range) => (
                <button
                  key={range}
                  type="button"
                  onClick={() => setChartRange(range)}
                  className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors ${
                    chartRange === range
                      ? 'bg-[#0B1933] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {range}
                </button>
              ))}
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 12, fill: '#64748B' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 12, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => `₹${v}`}
                />
                <Tooltip
                  formatter={(value: unknown) => [formatInr(Number(value || 0)), 'Settled Sales']}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="sales" fill="#0B1933" radius={[6, 6, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Popular Food Items */}
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Popular Food Items
            </h2>
            <button
              type="button"
              onClick={() => onNavigateSection('menu')}
              className="text-xs font-medium text-cyan-800 hover:text-cyan-950"
            >
              Edit Menu
            </button>
          </div>
          {popularItems.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No order volume recorded yet. Place a table QR or waiter order to see top dishes.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {popularItems.map((item) => (
                <div key={item.name} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <DietaryIndicator type={item.dietaryType} />
                      <span className="text-sm font-medium text-slate-900 truncate">
                        {item.name}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {item.qty} portions ordered
                    </p>
                  </div>
                  <span className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                    {formatInr(item.revenueInr)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Orders / Order History Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              {mode === 'overview' ? 'Recent Orders' : 'Order History Ledger'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Showing {mode === 'overview' ? Math.min(8, filteredOrders.length) : filteredOrders.length} of {orders.length} orders
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as OrderStatus | 'All')}
              className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700"
              aria-label="Filter by status"
            >
              <option value="All">All Statuses</option>
              {(['Pending', 'Accepted', 'Preparing', 'Ready', 'Served', 'Completed', 'Rejected', 'Cancelled'] as OrderStatus[]).map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>

            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as 'all' | 'qr' | 'waiter' | 'owner')}
              className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700"
              aria-label="Filter by order source"
            >
              <option value="all">All Sources</option>
              <option value="qr">QR Menu</option>
              <option value="waiter">Waiter</option>
              <option value="owner">Owner</option>
            </select>

            {mode === 'overview' && (
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={exporting || filteredOrders.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            )}
          </div>
        </div>

        {filteredOrders.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No orders match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Table &amp; Source</th>
                  <th className="py-3 px-4">Customer &amp; Items</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Payment</th>
                  <th className="py-3 px-4 text-right">Total (INR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {(mode === 'overview' ? filteredOrders.slice(0, 8) : filteredOrders).map((order) => (
                  <tr key={order.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 align-top">
                      <div className="font-mono text-xs font-semibold text-slate-900">
                        {order.orderNumber}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {mode === 'overview'
                          ? formatIstTime(order.createdAt)
                          : formatIstDateTime(order.createdAt)}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <div className="font-medium text-slate-900">Table {order.tableNumber}</div>
                      <div className="text-xs text-slate-500 uppercase">{order.orderSource}</div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <div className="font-medium text-slate-900">{order.customerName}</div>
                      <div className="text-xs text-slate-500 line-clamp-1">
                        {order.itemsSummary.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <StatusText status={order.status} />
                    </td>
                    <td className="py-3 px-4 align-top">
                      <StatusText status={order.paymentStatus} />
                      <div className="text-xs text-slate-500 mt-0.5">
                        {order.paymentMethod || 'Unassigned'}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top text-right font-semibold text-slate-900 tabular-nums">
                      {formatInr(order.totalInr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
