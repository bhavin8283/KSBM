import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  RefreshCw,
  Settings,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import { AU_TIMEZONE } from '../../shared/formatters';
import { KSBM_CLOUD_SYNC_EVENT } from '../../shared/supabaseSync';
import type { PosOrderSummary, StaffProfile } from '../../types';
import { ModuleEntry } from './ModuleEntry';
import {
  buildTunnelConnectPayloadFromConfig,
  clearPosAuthPause,
  fetchPosOrderDashboardSummary,
  getLastPosRemoteDiagnostic,
  getPosOrderDashboardSummary,
  isPosAuthPausedForConfig,
  normalizePosApiBaseUrl,
  POS_DIAGNOSTIC_EVENT,
  posFetch,
  probePosBackendConnection,
  setPosApiContext,
  type PosRemoteDiagnostic,
} from './services/posApiClient';
import type {
  KSBMBusinessConfig,
  KSBMCurrentUser,
  NavigationTab,
  SettingsSubTab,
  UserRole,
} from './types';

export { fetchPosOrderDashboardSummary, getPosOrderDashboardSummary };

interface PosOrderModuleProps {
  currentUser?: StaffProfile;
  onBackToDashboard?: () => void;
  onOpenMasterSettings?: () => void;
  onSummaryChange?: (summary: PosOrderSummary) => void;
}

function mapRole(role: string): UserRole {
  const lower = role.toLowerCase();
  if (lower.includes('admin') || lower.includes('owner')) return 'admin';
  if (lower.includes('manager') || lower.includes('supervisor')) return 'manager';
  return 'staff';
}

export function PosOrderModule({
  currentUser: propUser,
  onBackToDashboard,
  onOpenMasterSettings,
  onSummaryChange,
}: PosOrderModuleProps) {
  const { currentUser: authUser } = useAuth();
  const { businessConfig } = useStore();
  const activeUser = propUser ?? authUser;

  const normalizedApiBase = normalizePosApiBaseUrl(businessConfig.posIntegration.apiBaseUrl);

  // Set context synchronously before child useEffects run so initial /api/status & /api/pos/dashboard
  // requests immediately use the configured POS Backend API Base URL or built-in server.ts.
  setPosApiContext({
    apiBaseUrl: normalizedApiBase,
    businessConfig,
    currentUser: activeUser,
  });

  const [diagnostic, setDiagnostic] = useState<PosRemoteDiagnostic | null>(() =>
    getLastPosRemoteDiagnostic()
  );
  const [retryingTunnel, setRetryingTunnel] = useState(false);

  useEffect(() => {
    setPosApiContext({
      apiBaseUrl: normalizedApiBase,
      businessConfig,
      currentUser: activeUser,
    });
  }, [activeUser, businessConfig, normalizedApiBase]);

  // Auto-sync tunnel/SQL credentials to built-in Express backend if configured in Master Settings.
  // Skip automatic retry if SQL login failed (ELOGIN) for these exact credentials until changed or retried manually.
  useEffect(() => {
    const pi = businessConfig.posIntegration;
    if (pi.tunnelHostname?.trim() || (pi.sqlUser?.trim() && pi.sqlServerHost?.trim())) {
      if (isPosAuthPausedForConfig(businessConfig)) return;
      void probePosBackendConnection(
        normalizedApiBase,
        buildTunnelConnectPayloadFromConfig(businessConfig)
      );
    }
  }, [
    normalizedApiBase,
    businessConfig.posIntegration.tunnelHostname,
    businessConfig.posIntegration.localPort,
    businessConfig.posIntegration.sqlServerHost,
    businessConfig.posIntegration.sqlPort,
    businessConfig.posIntegration.sqlDatabase,
    businessConfig.posIntegration.sqlUser,
    businessConfig.posIntegration.sqlPassword,
    businessConfig.posIntegration.cloudflareTunnelEnabled,
  ]);

  useEffect(() => {
    const handleDiagnostic = (event: Event) => {
      const detail = (event as CustomEvent<PosRemoteDiagnostic>).detail;
      if (detail) setDiagnostic(detail);
    };
    window.addEventListener(POS_DIAGNOSTIC_EVENT, handleDiagnostic);
    return () => window.removeEventListener(POS_DIAGNOSTIC_EVENT, handleDiagnostic);
  }, []);

  useEffect(() => {
    let active = true;
    const syncSummary = async () => {
      const summary = await fetchPosOrderDashboardSummary(businessConfig);
      if (active) {
        onSummaryChange?.(summary);
        if (!summary.sqlConnected && getLastPosRemoteDiagnostic()?.sqlConnected) {
          void posFetch('/api/status');
        }
      }
    };

    void syncSummary();

    const handleLocalChange = () => {
      void syncSummary();
    };
    const handleCloudSync = (event: Event) => {
      const detail = (event as CustomEvent<{ target?: string }>).detail;
      if (detail?.target === 'pos_cache' || detail?.target === 'all') {
        void syncSummary();
      }
    };
    window.addEventListener('ksbm-pos-data-changed', handleLocalChange);
    window.addEventListener(KSBM_CLOUD_SYNC_EVENT, handleCloudSync);
    return () => {
      active = false;
      window.removeEventListener('ksbm-pos-data-changed', handleLocalChange);
      window.removeEventListener(KSBM_CLOUD_SYNC_EVENT, handleCloudSync);
    };
  }, [businessConfig, onSummaryChange]);

  const handleRetryTunnel = async () => {
    setRetryingTunnel(true);
    try {
      clearPosAuthPause();
      const diag = await probePosBackendConnection(
        normalizedApiBase,
        buildTunnelConnectPayloadFromConfig(businessConfig, { forceReconnect: true })
      );
      setDiagnostic(diag);
      const summary = await fetchPosOrderDashboardSummary(businessConfig);
      onSummaryChange?.(summary);
      window.dispatchEvent(new Event('ksbm-pos-data-changed'));
    } finally {
      setRetryingTunnel(false);
    }
  };

  const ksbmUser: KSBMCurrentUser = useMemo(() => {
    const role = mapRole(activeUser?.role || 'Floor Staff');
    const perms = activeUser?.permissions.posOrders ?? {
      access: true,
      canApproveOrders: false,
      canManageSuppliers: false,
      canViewFinancialRevenue: false,
      canViewCostPrices: false,
      canEditInventory: false,
      canAccessExplorer: false,
      canManageStores: false,
    };

    const allowedTabs: NavigationTab[] = ['dashboard', 'inventory'];
    if (perms.canApproveOrders) allowedTabs.push('orders');
    allowedTabs.push('sales');
    if (perms.canViewFinancialRevenue) allowedTabs.push('reports');
    if (perms.canAccessExplorer && businessConfig.posIntegration.enableDatabaseExplorer !== false) {
      allowedTabs.push('explorer');
    }
    if (perms.canManageStores) allowedTabs.push('stores');
    if (perms.canManageSuppliers || perms.canManageStores || perms.canEditInventory) {
      allowedTabs.push('settings');
    }

    const allowedSettings: SettingsSubTab[] = [];
    if (perms.canManageStores) allowedSettings.push('stores', 'operations');
    if (perms.canEditInventory || perms.canManageSuppliers || perms.canManageStores) {
      allowedSettings.push('departments');
    }
    if (perms.canManageSuppliers) allowedSettings.push('suppliers');

    return {
      id: activeUser?.id || 'ksbm-staff',
      name: activeUser?.name || 'Staff Member',
      role,
      allowedTabs,
      allowedSettings: allowedSettings.length > 0 ? allowedSettings : ['departments'],
      allowedStoreIds: [businessConfig.storeId],
      permissions: {
        canViewCostPrices: perms.canViewCostPrices,
        canEditInventory: perms.canEditInventory,
        canCreateOrders: perms.canApproveOrders,
        canViewFinancialRevenue: perms.canViewFinancialRevenue,
        canManageUsers: false,
      },
    };
  }, [activeUser, businessConfig.posIntegration.enableDatabaseExplorer, businessConfig.storeId]);

  const ksbmBusinessConfig: KSBMBusinessConfig = useMemo(
    () => ({
      storeId: businessConfig.storeId,
      storeName: businessConfig.storeName,
      storeCode: businessConfig.storeCode,
      abn: businessConfig.abn,
      address: businessConfig.address,
      phone: businessConfig.phone,
      email: businessConfig.email,
      currency: 'AUD',
      timezone: businessConfig.timezone || AU_TIMEZONE,
      dateFormat: businessConfig.dateFormat || 'DD/MM/YYYY',
      timeFormat: businessConfig.timeFormat || '12h',
      theme: businessConfig.theme || 'blue',
      apiBaseUrl: normalizedApiBase,
      features: {
        enableAIChatAssistant: businessConfig.posIntegration.enableAIChatAssistant,
        enableDatabaseExplorer: businessConfig.posIntegration.enableDatabaseExplorer,
        enableMultiStoreComparison: businessConfig.posIntegration.enableMultiStoreComparison,
      },
    }),
    [businessConfig, normalizedApiBase]
  );

  const canOpenMasterSettings = Boolean(activeUser?.permissions.adminSettings);
  const tunnelLabel =
    normalizedApiBase ||
    businessConfig.posIntegration.tunnelHostname ||
    'Built-in Express Server';
  const isLiveSqlConnected = Boolean(diagnostic?.sqlConnected === true && diagnostic?.ok === true);
  const isLoginRejected =
    !isLiveSqlConnected &&
    (diagnostic?.errorCode === 'ELOGIN' || /Login failed for user/i.test(diagnostic?.reason || ''));
  const sqlUserDisplay = businessConfig.posIntegration.sqlUser || 'kwikorder';
  const sqlDbDisplay = businessConfig.posIntegration.sqlDatabase || 'IPSTransaction';

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            POS &amp; Order Manager
          </h2>
          <p className="text-xs sm:text-sm text-slate-600">
            {businessConfig.storeName} — {businessConfig.address} · Operator:{' '}
            <span className="font-semibold text-slate-900">{ksbmUser.name}</span> (
            {activeUser?.role || 'Staff'})
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {isLiveSqlConnected ? (
            <span className="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>IdealPOS Tunnel Online ({tunnelLabel})</span>
            </span>
          ) : isLoginRejected ? (
            <span
              title={diagnostic?.reason}
              className="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold max-w-xl"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
              <span className="truncate">Tunnel Online · SQL Login Failed (ELOGIN)</span>
            </span>
          ) : (
            <span
              title={diagnostic?.reason}
              className="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium max-w-xl"
            >
              <WifiOff className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {diagnostic?.errorCode === 'MISSING_PASSWORD'
                  ? 'Missing saved SQL password — open Settings to enter it'
                  : diagnostic?.reason || 'IdealPOS Tunnel Offline — Viewing Cached/Local Data'}
              </span>
              <button
                type="button"
                onClick={() => void handleRetryTunnel()}
                disabled={retryingTunnel}
                className="inline-flex items-center gap-1 underline font-semibold text-amber-950 hover:text-amber-700 shrink-0 min-h-[32px] px-1"
              >
                <RefreshCw
                  className={`w-3 h-3 ${retryingTunnel ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Retry</span>
              </button>
              {canOpenMasterSettings && onOpenMasterSettings && (
                <button
                  type="button"
                  onClick={onOpenMasterSettings}
                  className="underline font-semibold text-amber-950 hover:text-amber-700 shrink-0 min-h-[32px] px-1"
                >
                  Settings
                </button>
              )}
            </span>
          )}

          {onBackToDashboard && (
            <button
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex items-center gap-2 min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-medium text-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Back to Overview</span>
            </button>
          )}
        </div>
      </div>

      {isLoginRejected && (
        <section
          role="alert"
          className="bg-amber-50 border border-amber-300 rounded-xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1 min-w-0">
                <h3 className="text-sm font-bold text-amber-950">
                  IdealPOS SQL Login Rejected — Auto-Retry Paused
                </h3>
                <p className="text-xs text-amber-900">
                  The Cloudflare tunnel is reachable, but SQL Server rejected user{' '}
                  <span className="font-mono font-semibold">{sqlUserDisplay}</span> on database{' '}
                  <span className="font-mono font-semibold">{sqlDbDisplay}</span>. Automatic
                  background retries are paused to avoid log spam while you use cached data.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleRetryTunnel()}
                disabled={retryingTunnel}
                className="min-h-[44px] px-3.5 py-2 rounded-lg border border-amber-400 bg-white hover:bg-amber-100 text-xs font-bold text-amber-950 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${retryingTunnel ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{retryingTunnel ? 'Testing...' : 'Retry Connection'}</span>
              </button>
              {canOpenMasterSettings && onOpenMasterSettings && (
                <button
                  type="button"
                  onClick={onOpenMasterSettings}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg bg-amber-900 hover:bg-amber-950 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Settings className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Fix in Settings</span>
                </button>
              )}
            </div>
          </div>

          <ol className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs text-amber-950 pt-1">
            <li className="bg-white/80 border border-amber-200 rounded-lg p-2.5">
              <span className="font-bold">1. Check SQL Server Auth</span>
              <p className="text-amber-900 mt-0.5">
                Confirm Mixed Mode auth is enabled on the store IdealPOS PC and the SQL service was
                restarted.
              </p>
            </li>
            <li className="bg-white/80 border border-amber-200 rounded-lg p-2.5">
              <span className="font-bold">2. Verify Login &amp; Role</span>
              <p className="text-amber-900 mt-0.5">
                Confirm <span className="font-mono">{sqlUserDisplay}</span> password matches and has{' '}
                <span className="font-mono">db_datareader</span> on{' '}
                <span className="font-mono">{sqlDbDisplay}</span>.
              </p>
            </li>
            <li className="bg-white/80 border border-amber-200 rounded-lg p-2.5">
              <span className="font-bold">3. Re-enter &amp; Test</span>
              <p className="text-amber-900 mt-0.5">
                If you updated the password on the store PC, re-save it in Store &amp; Staff
                Settings and click Retry Connection.
              </p>
            </li>
          </ol>
        </section>
      )}

      <ModuleEntry
        currentUser={ksbmUser}
        businessConfig={ksbmBusinessConfig}
        onOpenMasterSettings={onOpenMasterSettings}
        canOpenMasterSettings={canOpenMasterSettings}
      />
    </div>
  );
}

export default PosOrderModule;
