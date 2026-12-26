import React, { useEffect, useState } from 'react';
import {
  X,
  User,
  DollarSign,
  Receipt,
  ShoppingBag,
  Layers,
  Clock,
  RefreshCw,
  AlertTriangle,
  Percent,
  MinusCircle,
  Calendar,
  ChevronRight,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { posFetch } from '../services/posApiClient';

interface ClerkSummaryDetail {
  clerkId: number;
  clerkName: string;
  discontinued: boolean;
  periodText: string;
  totalSales: number;
  totalTxns: number;
  totalItems: number;
  avgBasket: number;
  totalDiscounts: number;
  totalVoids: number;
  dailyBreakdown: Array<{
    date: string;
    isoDate: string;
    txns: number;
    items: number;
    sales: number;
    discounts: number;
    voids: number;
  }>;
  hourlyBreakdown: Array<{
    hourLabel: string;
    txns: number;
    sales: number;
  }>;
  departments: Array<{
    departmentName: string;
    sales: number;
    items: number;
  }>;
  declarations: Array<{
    id: number;
    dateStr: string;
    countedCash: number;
    expectedCash: number;
    cashVariance: number;
    posNum: number;
  }>;
}

interface ClerkPerformanceDetailModalProps {
  clerkId: number;
  clerkName?: string;
  period: string;
  startDate: string;
  endDate: string;
  onClose: () => void;
  onOpenDeclaration?: (declarationId: number) => void;
}

export const ClerkPerformanceDetailModal: React.FC<ClerkPerformanceDetailModalProps> = ({
  clerkId,
  clerkName,
  period,
  startDate,
  endDate,
  onClose,
  onOpenDeclaration,
}) => {
  const [data, setData] = useState<ClerkSummaryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'daily' | 'hourly' | 'departments' | 'declarations'>('daily');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    const params = new URLSearchParams({ period, startDate, endDate });
    posFetch(`/api/pos/clerks/${clerkId}/summary?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (!active) return;
        if (json?.summary) {
          setData(json.summary);
        } else {
          setError(json?.error || 'Detailed clerk breakdown unavailable while offline.');
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Failed to load clerk summary.');
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [clerkId, period, startDate, endDate]);

  const titleName = data?.clerkName || clerkName || `Clerk #${clerkId}`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center font-bold text-base shrink-0">
              {titleName.charAt(0).toUpperCase()}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold">{titleName}</h2>
                <span className="text-[11px] font-mono bg-slate-800 px-2 py-0.5 rounded text-slate-300">
                  ID #{clerkId}
                </span>
                {data?.discontinued && (
                  <span className="text-[10px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/30 px-2 py-0.5 rounded">
                    Inactive
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Clerk Performance Breakdown • {data?.periodText || `${startDate} → ${endDate}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 bg-slate-50/40">
          {loading ? (
            <div className="py-16 text-center text-slate-500">
              <RefreshCw className="w-7 h-7 animate-spin mx-auto mb-2 text-blue-600" />
              <p className="text-sm font-semibold">Loading clerk performance metrics...</p>
            </div>
          ) : error || !data ? (
            <div className="py-14 text-center text-slate-500">
              <AlertTriangle className="w-7 h-7 mx-auto mb-2 text-amber-500" />
              <p className="text-sm font-semibold text-slate-800">{error || 'No clerk details found'}</p>
            </div>
          ) : (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                    <DollarSign className="w-3 h-3 text-blue-600" /> Gross Sales
                  </span>
                  <div className="text-lg font-black text-slate-900 font-mono mt-1">
                    ${data.totalSales.toFixed(2)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                    <Receipt className="w-3 h-3 text-indigo-600" /> Transactions
                  </span>
                  <div className="text-lg font-black text-slate-900 font-mono mt-1">
                    {data.totalTxns}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                    <ShoppingBag className="w-3 h-3 text-emerald-600" /> Items Sold
                  </span>
                  <div className="text-lg font-black text-slate-900 font-mono mt-1">
                    {data.totalItems}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                    <User className="w-3 h-3 text-slate-500" /> Avg Basket
                  </span>
                  <div className="text-lg font-black text-slate-900 font-mono mt-1">
                    ${data.avgBasket.toFixed(2)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                    <Percent className="w-3 h-3 text-amber-600" /> Discounts
                  </span>
                  <div className="text-lg font-black text-amber-700 font-mono mt-1">
                    ${data.totalDiscounts.toFixed(2)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                    <MinusCircle className="w-3 h-3 text-rose-600" /> Voids / Refunds
                  </span>
                  <div className="text-lg font-black text-rose-700 font-mono mt-1">
                    ${data.totalVoids.toFixed(2)}
                  </div>
                </div>
              </div>

              {/* Tabs */}
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
                {[
                  { id: 'daily', label: `Daily Sales (${data.dailyBreakdown.length})`, icon: Calendar },
                  { id: 'hourly', label: `Hourly Velocity (${data.hourlyBreakdown.length})`, icon: Clock },
                  { id: 'departments', label: `Departments (${data.departments.length})`, icon: Layers },
                  { id: 'declarations', label: `Cash Declarations (${data.declarations.length})`, icon: Receipt },
                ].map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id as any)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                        tab === t.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Tab Content */}
              {tab === 'daily' && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-4">Date</th>
                        <th className="py-2.5 px-4">Transactions</th>
                        <th className="py-2.5 px-4">Items Sold</th>
                        <th className="py-2.5 px-4">Gross Sales</th>
                        <th className="py-2.5 px-4">Avg Basket</th>
                        <th className="py-2.5 px-4">Discounts</th>
                        <th className="py-2.5 px-4">Voids / Refunds</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.dailyBreakdown.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-400">
                            No daily sales recorded in this period.
                          </td>
                        </tr>
                      ) : (
                        data.dailyBreakdown.map((d, i) => (
                          <tr key={i} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-semibold text-slate-900">{d.date}</td>
                            <td className="py-2.5 px-4">{d.txns}</td>
                            <td className="py-2.5 px-4">{d.items}</td>
                            <td className="py-2.5 px-4 font-mono font-bold text-slate-900">${d.sales.toFixed(2)}</td>
                            <td className="py-2.5 px-4 font-mono text-slate-700">
                              ${(d.txns > 0 ? d.sales / d.txns : 0).toFixed(2)}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-amber-700">${d.discounts.toFixed(2)}</td>
                            <td className="py-2.5 px-4 font-mono text-rose-700">${d.voids.toFixed(2)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'hourly' && (
                <div className="space-y-4">
                  {data.hourlyBreakdown.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-xl p-4 h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={data.hourlyBreakdown}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                          <XAxis dataKey="hourLabel" tick={{ fontSize: 11, fill: '#475569' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                          <Tooltip formatter={(v: any) => [`$${Number(v).toFixed(2)}`, 'Sales']} />
                          <Bar dataKey="sales" fill="#2563eb" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-4">Hour</th>
                          <th className="py-2.5 px-4">Transactions</th>
                          <th className="py-2.5 px-4">Sales</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.hourlyBreakdown.map((h, i) => (
                          <tr key={i} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-semibold">{h.hourLabel}</td>
                            <td className="py-2.5 px-4">{h.txns}</td>
                            <td className="py-2.5 px-4 font-mono font-bold">${h.sales.toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === 'departments' && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-4">Department</th>
                        <th className="py-2.5 px-4">Items Sold</th>
                        <th className="py-2.5 px-4">Sales</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.departments.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="py-8 text-center text-slate-400">
                            No department breakdown available for this clerk.
                          </td>
                        </tr>
                      ) : (
                        data.departments.map((d, i) => (
                          <tr key={i} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-semibold text-slate-900">{d.departmentName}</td>
                            <td className="py-2.5 px-4">{d.items}</td>
                            <td className="py-2.5 px-4 font-mono font-bold">${d.sales.toFixed(2)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'declarations' && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-4">Shift Date / Time</th>
                        <th className="py-2.5 px-4">Register</th>
                        <th className="py-2.5 px-4">Counted Cash</th>
                        <th className="py-2.5 px-4">Expected Cash</th>
                        <th className="py-2.5 px-4">Variance</th>
                        <th className="py-2.5 px-4"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.declarations.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-400">
                            No end-of-shift cash declarations recorded for this clerk in this period.
                          </td>
                        </tr>
                      ) : (
                        data.declarations.map((decl) => {
                          const v = decl.cashVariance;
                          return (
                            <tr
                              key={decl.id}
                              onClick={() => onOpenDeclaration?.(decl.id)}
                              className="hover:bg-blue-50/70 cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-4 font-semibold text-slate-900">{decl.dateStr}</td>
                              <td className="py-2.5 px-4">POS #{decl.posNum}</td>
                              <td className="py-2.5 px-4 font-mono font-bold">${decl.countedCash.toFixed(2)}</td>
                              <td className="py-2.5 px-4 font-mono">${decl.expectedCash.toFixed(2)}</td>
                              <td
                                className={`py-2.5 px-4 font-mono font-bold ${
                                  Math.abs(v) < 0.01
                                    ? 'text-emerald-700'
                                    : v > 0
                                      ? 'text-blue-700'
                                      : 'text-rose-700'
                                }`}
                              >
                                {Math.abs(v) < 0.01
                                  ? '$0.00'
                                  : v > 0
                                    ? `+$${v.toFixed(2)}`
                                    : `-$${Math.abs(v).toFixed(2)}`}
                              </td>
                              <td className="py-2.5 px-4 text-right text-blue-600 font-semibold">
                                <span className="inline-flex items-center gap-1">
                                  Details <ChevronRight className="w-3.5 h-3.5" />
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="bg-slate-50 px-6 py-3 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg text-xs"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
