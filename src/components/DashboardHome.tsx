import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  CalendarClock,
  CheckCircle2,
  Megaphone,
  Settings,
  ShoppingBag,
  Tag,
  Thermometer,
  Truck,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { BOTG_DOCKETS_CHANGED_EVENT } from '../modules/delivery-dockets/services/botgSupabase';
import { POS_DIAGNOSTIC_EVENT } from '../modules/pos-orders/services/posApiClient';
import { collectLiveStoreActivity } from '../shared/activityFeed';
import { AU_TIMEZONE, formatCurrencyAUD } from '../shared/formatters';
import { KSBM_CLOUD_SYNC_EVENT } from '../shared/supabaseSync';
import {
  hasModuleAccess,
  type BusinessConfig,
  type ModuleId,
  type ModuleSummaryState,
  type StaffProfile,
} from '../types';

export type { ModuleSummaryState } from '../types';

interface DashboardHomeProps {
  currentUser: StaffProfile;
  businessConfig: BusinessConfig;
  onNavigate: (moduleId: ModuleId) => void;
  summaryState?: ModuleSummaryState;
}

interface StatusCardItem {
  moduleId: ModuleId;
  title: string;
  headlineMetric: string;
  breakdown: string;
  detailNote: string;
  statusLabel: string;
  statusTone: 'nominal' | 'warning' | 'neutral';
  icon: LucideIcon;
}

interface ActionableAlert {
  id: string;
  moduleId: ModuleId;
  title: string;
  detail: string;
  actionLabel: string;
  severity: 'critical' | 'warning';
}

function getSpanClass(index: number, totalVisible: number): string {
  if (totalVisible >= 7) return index < 3 ? 'xl:col-span-2' : 'xl:col-span-3';
  if (totalVisible === 6) return 'xl:col-span-2';
  if (totalVisible === 5) return index < 2 ? 'xl:col-span-3' : 'xl:col-span-2';
  if (totalVisible === 4) return 'xl:col-span-3';
  if (totalVisible === 3) return 'xl:col-span-2';
  if (totalVisible === 2) return 'xl:col-span-3';
  return 'xl:col-span-6';
}

export function DashboardHome({
  currentUser,
  businessConfig,
  onNavigate,
  summaryState,
}: DashboardHomeProps) {
  const [activityTick, setActivityTick] = useState(0);

  useEffect(() => {
    const bump = () => setActivityTick((t) => t + 1);
    window.addEventListener(KSBM_CLOUD_SYNC_EVENT, bump);
    window.addEventListener(BOTG_DOCKETS_CHANGED_EVENT, bump);
    window.addEventListener('ksbm-pos-data-changed', bump);
    window.addEventListener(POS_DIAGNOSTIC_EVENT, bump);
    return () => {
      window.removeEventListener(KSBM_CLOUD_SYNC_EVENT, bump);
      window.removeEventListener(BOTG_DOCKETS_CHANGED_EVENT, bump);
      window.removeEventListener('ksbm-pos-data-changed', bump);
      window.removeEventListener(POS_DIAGNOSTIC_EVENT, bump);
    };
  }, []);

  const formattedDate = new Intl.DateTimeFormat('en-AU', {
    timeZone: businessConfig.timezone || AU_TIMEZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date());

  const pos = summaryState?.posOrders;
  const temp = summaryState?.tempLogs;
  const atm = summaryState?.atmCash;
  const fb = summaryState?.fbPosts;
  const pm = summaryState?.pricematch;
  const assets = summaryState?.assets;
  const delivery = summaryState?.deliveryDockets;
  const isSqlLoginFailed = pos?.sqlErrorCode === 'ELOGIN';

  const allCards: StatusCardItem[] = [
    {
      moduleId: 'pos-orders',
      title: 'POS & Pending Orders',
      headlineMetric: pos
        ? `${formatCurrencyAUD(pos.todaySalesGross)} · ${pos.todayTransactions} txns`
        : '—',
      breakdown: pos
        ? `${pos.expiredBatchesCount} Expired · ${pos.expiringSoonCount} Expiring ≤7d`
        : 'Checking IdealPOS status...',
      detailNote: pos
        ? pos.sqlConnected
          ? 'IdealPOS Link: Live SQL Connected'
          : isSqlLoginFailed
            ? 'IdealPOS SQL login failed — auto-retry paused until fixed'
            : 'IdealPOS Link: Offline / Cached Mode'
        : 'Waiting for IdealPOS SQL status',
      statusLabel: pos
        ? pos.expiredBatchesCount > 0
          ? 'Expiry Alert'
          : isSqlLoginFailed
            ? 'SQL Login Failed'
            : pos.sqlConnected
              ? 'Live SQL'
              : 'Cached Mode'
        : 'Active Queue',
      statusTone: pos
        ? pos.expiredBatchesCount > 0 || !pos.sqlConnected
          ? 'warning'
          : 'nominal'
        : 'warning',
      icon: ShoppingBag,
    },
    {
      moduleId: 'temp-logs',
      title: 'Display Fridge & Freezer Temp',
      headlineMetric: temp
        ? `${temp.todayComplianceRate}% Compliant (${temp.compliantUnits}/${temp.totalUnits})`
        : '3.4°C / -18.2°C',
      breakdown:
        temp && (temp.latestFridgeTempC != null || temp.latestFreezerTempC != null)
          ? `Fridge ${temp.latestFridgeTempC != null ? `${temp.latestFridgeTempC.toFixed(1)}°C` : '—'} · Freezer ${temp.latestFreezerTempC != null ? `${temp.latestFreezerTempC.toFixed(1)}°C` : '—'}`
          : `Fridge ${businessConfig.fridgeTempRange.min}°–${businessConfig.fridgeTempRange.max}°C · Freezer ${businessConfig.freezerTempRange.min}°–${businessConfig.freezerTempRange.max}°C`,
      detailNote: temp
        ? `${temp.activeBreachAlerts} active breaches · ${temp.overdueCheckpointsCount} overdue checks${temp.lastLoggedAt ? ` · Last log ${temp.lastLoggedAt}` : ''}`
        : 'Last logged 14 min ago · Next check due 4:00 PM',
      statusLabel: temp
        ? temp.activeBreachAlerts > 0
          ? `${temp.activeBreachAlerts} Breach Alert`
          : temp.overdueCheckpointsCount > 0
            ? `${temp.overdueCheckpointsCount} Due`
            : 'In Safe Range'
        : 'In Safe Range',
      statusTone: temp
        ? temp.activeBreachAlerts > 0 || temp.overdueCheckpointsCount > 0
          ? 'warning'
          : 'nominal'
        : 'nominal',
      icon: Thermometer,
    },
    {
      moduleId: 'atm-cash',
      title: 'ATM Cash Balance',
      headlineMetric: atm ? formatCurrencyAUD(atm.expectedTotalAUD) : '$4,840.00',
      breakdown: atm
        ? `${atm.expectedNotes20} × $20 · ${atm.expectedNotes50} × $50${
            atm.estimatedRunwayDays !== null ? ` · ~${atm.estimatedRunwayDays.toFixed(1)}d left` : ''
          }`
        : '112 × $20 ($2,240) · 52 × $50 ($2,600)',
      detailNote: atm?.isLowCash
        ? atm.lowCashReasons.join(' · ')
        : `Low-cash alert threshold: ${formatCurrencyAUD(businessConfig.atmLowCashAlert, {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
          })}`,
      statusLabel: atm
        ? atm.isLowCash
          ? 'Low Cash Alert'
          : atm.lastCycleCountStatus === 'discrepancy'
            ? 'Audit Variance'
            : 'Healthy Reserve'
        : 'Healthy Reserve',
      statusTone: atm
        ? atm.isLowCash || atm.lastCycleCountStatus === 'discrepancy'
          ? 'warning'
          : 'nominal'
        : 'nominal',
      icon: Banknote,
    },
    {
      moduleId: 'fb-posts',
      title: 'Scheduled Facebook Posts',
      headlineMetric: fb ? `${fb.scheduledTodayCount} Scheduled Today` : '3 Scheduled',
      breakdown: fb
        ? `${fb.awaitingApprovalCount} Ready to Approve · ${fb.queuedBatchCount} Queued`
        : 'Next: Today 5:00 PM',
      detailNote: fb
        ? `${fb.nextScheduledLabel ? `Next: ${fb.nextScheduledLabel} · ` : ''}${fb.publishedCount} published · ${fb.totalProductsCount} studio items`
        : 'Weekend Cold Drinks & Ice Bundle promo queued',
      statusLabel: fb
        ? fb.awaitingApprovalCount > 0
          ? `${fb.awaitingApprovalCount} To Approve`
          : 'Queue Ready'
        : 'Queue Ready',
      statusTone: fb && fb.awaitingApprovalCount > 0 ? 'warning' : 'neutral',
      icon: Megaphone,
    },
    {
      moduleId: 'pricematch',
      title: 'Smoke Price Tracker',
      headlineMetric: pm ? `${pm.highSpreadAlertCount} High Spread` : '5 Price Updates',
      breakdown: pm
        ? `${pm.activeCatalogCount}/${pm.totalCatalogCount} SKUs · Avg ${formatCurrencyAUD(pm.averageSpread)}`
        : `${businessConfig.defaultSuppliers.length} tracked suppliers`,
      detailNote: pm?.maxSavingsOpportunity
        ? `Save ${formatCurrencyAUD(pm.maxSavingsOpportunity.amount)} on ${pm.maxSavingsOpportunity.productName} via ${pm.maxSavingsOpportunity.cheapestSupplier}${pm.lastScrapedTime ? ` · Synced ${pm.lastScrapedTime}` : ''}`
        : pm?.lastScrapedTime
          ? `Synced ${pm.lastScrapedTime} · Tobacco & smoke wholesale prices`
          : 'Tobacco & smoke SKU wholesale changes flagged for margin check',
      statusLabel: pm
        ? pm.highSpreadAlertCount > 0
          ? 'Spread Alerts'
          : 'Prices Synced'
        : 'Review Alerts',
      statusTone: pm ? (pm.highSpreadAlertCount > 0 ? 'warning' : 'nominal') : 'warning',
      icon: Tag,
    },
    {
      moduleId: 'assets',
      title: 'Asset Register',
      headlineMetric: assets ? `${assets.activeCount} Active / ${assets.totalAssets}` : '19 Active / 19',
      breakdown: assets
        ? `${assets.brokenOrInactiveCount} Broken/Inactive · ${assets.serviceDueCount} Service Due`
        : '0 Broken/Inactive · 0 Service Due',
      detailNote: assets
        ? `${assets.missingDocsCount} active units missing photo or invoice receipt`
        : 'Fridges, freezers, coffee equipment, LPG cooking & Hikvision CCTV',
      statusLabel: assets
        ? assets.brokenOrInactiveCount > 0
          ? `${assets.brokenOrInactiveCount} Unit Alert`
          : assets.serviceDueCount > 0
            ? `${assets.serviceDueCount} Service Due`
            : 'All Operational'
        : 'All Operational',
      statusTone: assets
        ? assets.brokenOrInactiveCount > 0 || assets.serviceDueCount > 0
          ? 'warning'
          : 'nominal'
        : 'nominal',
      icon: Wrench,
    },
    {
      moduleId: 'delivery-dockets',
      title: 'Delivery Dockets (BOTG)',
      headlineMetric: delivery
        ? `${delivery.draftCount} Drafts · ${delivery.deliveredTodayCount} Today`
        : '0 Drafts · 0 Today',
      breakdown: delivery
        ? `${delivery.deliveredMonthCount} This Month · ${delivery.totalDeliveredCount} Total Delivered`
        : '0 This Month · 0 Total Delivered',
      detailNote:
        'Boba On The Go 80mm packing slips, SOR deductions, POD signatures & A4 PDFs',
      statusLabel:
        delivery && delivery.draftCount > 0
          ? `${delivery.draftCount} Ready to Pack`
          : 'All Dispatched',
      statusTone: delivery && delivery.draftCount > 0 ? 'warning' : 'nominal',
      icon: Truck,
    },
  ];

  const visibleCards = allCards.filter((card) => hasModuleAccess(currentUser, card.moduleId));

  const visibleEvents = useMemo(() => {
    const allLive = collectLiveStoreActivity(businessConfig, 24);
    return allLive
      .filter((event) => hasModuleAccess(currentUser, event.moduleId))
      .slice(0, 10);
  }, [businessConfig, currentUser, activityTick, summaryState]);

  const actionableAlerts: ActionableAlert[] = [];
  if (hasModuleAccess(currentUser, 'temp-logs') && temp) {
    if (temp.activeBreachAlerts > 0) {
      actionableAlerts.push({
        id: 'alert-temp-breach',
        moduleId: 'temp-logs',
        title: `${temp.activeBreachAlerts} Temperature Breach Alert${temp.activeBreachAlerts > 1 ? 's' : ''}`,
        detail: `${temp.compliantUnits}/${temp.totalUnits} units compliant right now`,
        actionLabel: 'Inspect Units',
        severity: 'critical',
      });
    } else if (temp.overdueCheckpointsCount > 0) {
      actionableAlerts.push({
        id: 'alert-temp-due',
        moduleId: 'temp-logs',
        title: `${temp.overdueCheckpointsCount} Temperature Check${temp.overdueCheckpointsCount > 1 ? 's' : ''} Overdue`,
        detail: 'Record fridge/freezer reading to stay compliant',
        actionLabel: 'Log Temp',
        severity: 'warning',
      });
    }
  }
  if (hasModuleAccess(currentUser, 'atm-cash') && atm) {
    if (atm.isLowCash) {
      actionableAlerts.push({
        id: 'alert-atm-low',
        moduleId: 'atm-cash',
        title: 'ATM Low Cash Reserve',
        detail: atm.lowCashReasons.join(' · '),
        actionLabel: 'Open ATM',
        severity: 'critical',
      });
    }
    if (atm.lastCycleCountStatus === 'discrepancy') {
      actionableAlerts.push({
        id: 'alert-atm-var',
        moduleId: 'atm-cash',
        title: 'Last ATM Cycle Count Had Variance',
        detail: `Variance ${atm.lastCycleCountVarianceAUD != null && atm.lastCycleCountVarianceAUD >= 0 ? '+' : ''}${formatCurrencyAUD(atm.lastCycleCountVarianceAUD ?? 0)}`,
        actionLabel: 'Review Audit',
        severity: 'warning',
      });
    }
  }
  if (hasModuleAccess(currentUser, 'pos-orders') && pos) {
    if (isSqlLoginFailed) {
      actionableAlerts.push({
        id: 'alert-pos-elogin',
        moduleId: 'pos-orders',
        title: 'IdealPOS SQL Login Rejected (Paused)',
        detail: 'Auto-retry paused — check kwikorder password & Mixed Mode auth',
        actionLabel: 'View Setup',
        severity: 'critical',
      });
    }
    if (pos.expiredBatchesCount > 0) {
      actionableAlerts.push({
        id: 'alert-pos-expired',
        moduleId: 'pos-orders',
        title: `${pos.expiredBatchesCount} Expired Batch${pos.expiredBatchesCount > 1 ? 'es' : ''} Flagged`,
        detail: `${pos.expiringSoonCount} more expiring within 7 days`,
        actionLabel: 'Clear Stock',
        severity: 'warning',
      });
    }
  }
  if (hasModuleAccess(currentUser, 'assets') && assets && assets.brokenOrInactiveCount > 0) {
    actionableAlerts.push({
      id: 'alert-assets-broken',
      moduleId: 'assets',
      title: `${assets.brokenOrInactiveCount} Broken or Inactive Asset${assets.brokenOrInactiveCount > 1 ? 's' : ''}`,
      detail: `${assets.serviceDueCount} service due · Check register status`,
      actionLabel: 'View Assets',
      severity: 'warning',
    });
  }
  if (hasModuleAccess(currentUser, 'delivery-dockets') && delivery && delivery.draftCount > 0) {
    actionableAlerts.push({
      id: 'alert-botg-drafts',
      moduleId: 'delivery-dockets',
      title: `${delivery.draftCount} Draft Docket${delivery.draftCount > 1 ? 's' : ''} Ready to Pack`,
      detail: `${delivery.deliveredTodayCount} delivered today`,
      actionLabel: 'Open Dockets',
      severity: 'warning',
    });
  }
  if (hasModuleAccess(currentUser, 'fb-posts') && fb && fb.awaitingApprovalCount > 0) {
    actionableAlerts.push({
      id: 'alert-fb-approval',
      moduleId: 'fb-posts',
      title: `${fb.awaitingApprovalCount} Post${fb.awaitingApprovalCount > 1 ? 's' : ''} Awaiting Approval`,
      detail: `${fb.scheduledTodayCount} scheduled today`,
      actionLabel: 'Review Posts',
      severity: 'warning',
    });
  }

  const canOpenPos = hasModuleAccess(currentUser, 'pos-orders');
  const canOpenSettings = hasModuleAccess(currentUser, 'settings');

  return (
    <div className="space-y-5">
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Store Operations Overview
          </h2>
          <p className="text-sm text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              {businessConfig.storeName} — {businessConfig.address}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>
              Signed in as{' '}
              <strong className="font-semibold text-slate-900">{currentUser.name}</strong> (
              {currentUser.role})
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="font-mono tabular-nums text-xs text-slate-500">{formattedDate}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canOpenSettings && (
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Settings className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
              <span>Settings</span>
            </button>
          )}

          {canOpenPos && (
            <button
              type="button"
              onClick={() => onNavigate('pos-orders')}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Open POS Queue</span>
            </button>
          )}
        </div>
      </section>

      {actionableAlerts.length > 0 && (
        <section
          aria-label="Actionable store alerts"
          className="bg-white border border-amber-200 rounded-xl overflow-hidden"
        >
          <div className="px-4 py-2.5 bg-amber-50/90 border-b border-amber-200 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              <span>Needs Attention</span>
            </span>
            <span className="text-[11px] font-mono tabular-nums font-semibold text-amber-900">
              {actionableAlerts.length} active
            </span>
          </div>
          <div className="divide-y divide-amber-100">
            {actionableAlerts.map((alert) => (
              <div
                key={alert.id}
                className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-amber-50/40 transition-colors"
              >
                <div className="min-w-0">
                  <p
                    className={`text-xs font-bold ${
                      alert.severity === 'critical' ? 'text-red-800' : 'text-amber-950'
                    }`}
                  >
                    {alert.title}
                  </p>
                  <p className="text-[11px] text-slate-600 truncate">{alert.detail}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(alert.moduleId)}
                  className="self-start sm:self-center min-h-[38px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-xs font-bold text-amber-950 whitespace-nowrap shrink-0 transition-colors"
                >
                  {alert.actionLabel}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section aria-label="Live store module status">
        {visibleCards.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
            <h3 className="text-base font-semibold text-slate-900">
              No Operational Modules Assigned
            </h3>
            <p className="text-sm text-slate-600">
              Your account currently has no active module permissions. Contact your Store Admin
              to enable access.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3.5 sm:gap-4">
            {visibleCards.map((card, index) => {
              const Icon = card.icon;
              const statusColorClass =
                card.statusTone === 'nominal'
                  ? 'text-emerald-700'
                  : card.statusTone === 'warning'
                    ? 'text-amber-700'
                    : 'text-slate-700';

              return (
                <button
                  key={card.moduleId}
                  type="button"
                  onClick={() => onNavigate(card.moduleId)}
                  className={`${getSpanClass(index, visibleCards.length)} group bg-white border border-slate-200 hover:border-orange-500 rounded-xl p-4 sm:p-5 text-left flex flex-col justify-between gap-4 transition-colors focus-visible:outline-2 focus-visible:outline-orange-500`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-slate-100 group-hover:bg-orange-50 text-slate-700 group-hover:text-orange-600 flex items-center justify-center shrink-0 transition-colors">
                          <Icon className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <h3 className="text-sm font-semibold text-slate-900 truncate">
                          {card.title}
                        </h3>
                      </div>

                      <ArrowUpRight
                        className="w-4 h-4 text-slate-400 group-hover:text-orange-600 shrink-0 transition-colors"
                        aria-hidden="true"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                        {card.headlineMetric}
                      </div>
                      <div className="text-xs font-medium text-slate-700 font-mono tabular-nums">
                        {card.breakdown}
                      </div>
                      <p className="text-xs text-slate-500 leading-relaxed">{card.detailNote}</p>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                    <span className={`inline-flex items-center gap-1.5 font-semibold ${statusColorClass}`}>
                      {card.statusTone === 'nominal' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      ) : card.statusTone === 'warning' ? (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>{card.statusLabel}</span>
                    </span>

                    <span className="font-medium text-slate-500 group-hover:text-orange-600 transition-colors whitespace-nowrap">
                      Open Module
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Recent Store Activity</h3>
            <p className="text-[11px] sm:text-xs text-slate-500">
              Live operational log across your permitted modules
            </p>
          </div>
          <span className="text-[11px] sm:text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
            {visibleEvents.length} {visibleEvents.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>

        {visibleEvents.length === 0 ? (
          <div className="px-4 sm:px-5 py-6 text-xs text-slate-500">
            No recorded activity yet for your assigned modules. New ATM counts, temperature checks,
            orders, and dockets will appear here automatically.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] sm:text-xs font-semibold text-slate-600">
                  <th className="py-2 px-4 whitespace-nowrap">Time</th>
                  <th className="py-2 px-3 whitespace-nowrap">Module</th>
                  <th className="py-2 px-3">Activity Detail</th>
                  <th className="py-2 px-3 whitespace-nowrap">Logged By</th>
                  <th className="py-2 px-4 text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {visibleEvents.map((event) => (
                  <tr key={event.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {event.timeLabel}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap">
                      {event.area}
                    </td>
                    <td
                      className={`py-2 px-3 ${
                        event.tone === 'warning' ? 'text-amber-900 font-medium' : 'text-slate-600'
                      }`}
                    >
                      {event.summary}
                    </td>
                    <td className="py-2 px-3 text-slate-700 whitespace-nowrap">{event.staff}</td>
                    <td className="py-2 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onNavigate(event.moduleId)}
                        className="min-h-[34px] px-2.5 rounded-md font-semibold text-orange-600 hover:text-orange-700 hover:bg-orange-50 transition-colors"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
