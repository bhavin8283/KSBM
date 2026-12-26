import { useCallback, useEffect, useRef, useState } from 'react';
import { DashboardHome } from './components/DashboardHome';
import { Header } from './components/Header';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PinLoginScreen } from './components/PinLoginScreen';
import { Sidebar } from './components/Sidebar';
import { AuthProvider, useAuth } from './context/AuthContext';
import { StoreProvider, useStore } from './context/StoreContext';
import {
  AssetRegisterModule,
  getAssetRegisterDashboardSummary,
} from './modules/assets/AssetRegisterModule';
import {
  AtmCashModule,
  getAtmCashDashboardSummary,
} from './modules/atm-cash/AtmCashModule';
import {
  DeliveryDocketsModule,
  fetchDeliveryDocketsDashboardSummary,
  getDeliveryDocketsDashboardSummary,
} from './modules/delivery-dockets/DeliveryDocketsModule';
import { BOTG_DOCKETS_CHANGED_EVENT } from './modules/delivery-dockets/services/botgSupabase';
import {
  FbPostModule,
  getFbPostDashboardSummary,
} from './modules/fb-posts/FbPostModule';
import {
  PosOrderModule,
  fetchPosOrderDashboardSummary,
  getPosOrderDashboardSummary,
} from './modules/pos-orders/PosOrderModule';
import {
  buildTunnelConnectPayloadFromConfig,
  isPosAuthPausedForConfig,
  normalizePosApiBaseUrl,
  probePosBackendConnection,
} from './modules/pos-orders/services/posApiClient';
import {
  PricematchModule,
  getPricematchDashboardSummary,
} from './modules/pricematch/PricematchModule';
import { SettingsModule } from './modules/settings/SettingsModule';
import {
  TempLogModule,
  getTempLogDashboardSummary,
} from './modules/temp-logs/TempLogModule';
import { initKsbmModuleCloudSync } from './shared/ksbmCloudBootstrap';
import { KSBM_CLOUD_SYNC_EVENT } from './shared/supabaseSync';
import {
  hasModuleAccess,
  type BusinessConfig,
  type ModuleId,
  type ModuleSummaryState,
} from './types';

function computeAllModuleSummaries(businessConfig: BusinessConfig): ModuleSummaryState {
  return {
    posOrders: getPosOrderDashboardSummary(businessConfig),
    tempLogs: getTempLogDashboardSummary(businessConfig),
    atmCash: getAtmCashDashboardSummary(businessConfig),
    fbPosts: getFbPostDashboardSummary(businessConfig),
    pricematch: getPricematchDashboardSummary(businessConfig),
    assets: getAssetRegisterDashboardSummary(),
    deliveryDockets: getDeliveryDocketsDashboardSummary(businessConfig.timezone),
  };
}

function KsbmShell() {
  const { currentUser, isAuthenticated, logout } = useAuth();
  const { businessConfig } = useStore();

  const [activeModule, setActiveModule] = useState<ModuleId>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [moduleSummaries, setModuleSummaries] = useState<ModuleSummaryState>(() =>
    computeAllModuleSummaries(businessConfig)
  );

  useEffect(() => {
    const cleanupSync = initKsbmModuleCloudSync(businessConfig);
    return cleanupSync;
  }, [businessConfig]);

  const lastSyncedPosKeyRef = useRef<string>('');

  useEffect(() => {
    let active = true;

    const refreshAllSummaries = async () => {
      if (!active) return;
      setModuleSummaries(computeAllModuleSummaries(businessConfig));

      void fetchDeliveryDocketsDashboardSummary(
        businessConfig.supabaseConfig?.url,
        businessConfig.timezone
      ).then((deliveryDockets) => {
        if (!active) return;
        setModuleSummaries((prev) => ({ ...prev, deliveryDockets }));
      });

      const pi = businessConfig.posIntegration;
      const apiBase = normalizePosApiBaseUrl(pi.apiBaseUrl);
      const hasPosCredentials = Boolean(
        pi.tunnelHostname?.trim() || (pi.sqlUser?.trim() && pi.sqlServerHost?.trim())
      );
      if (hasPosCredentials && !isPosAuthPausedForConfig(businessConfig)) {
        const syncKey = [
          apiBase,
          businessConfig.storeId || '',
          pi.tunnelHostname || '',
          pi.localPort || '',
          pi.sqlServerHost || '',
          pi.sqlPort || '',
          pi.sqlDatabase || '',
          pi.sqlUser || '',
          pi.sqlPassword ? `pw:${pi.sqlPassword.length}` : 'pw:0',
          pi.sqlPassword || '',
          Boolean(pi.cloudflareTunnelEnabled),
        ].join('|');
        if (lastSyncedPosKeyRef.current !== syncKey) {
          lastSyncedPosKeyRef.current = syncKey;
          await probePosBackendConnection(
            apiBase,
            buildTunnelConnectPayloadFromConfig(businessConfig)
          );
          if (!active) return;
        }
      }

      void fetchPosOrderDashboardSummary(businessConfig).then((posOrders) => {
        if (!active) return;
        setModuleSummaries((prev) => ({ ...prev, posOrders }));
      });
    };

    void refreshAllSummaries();

    window.addEventListener(KSBM_CLOUD_SYNC_EVENT, refreshAllSummaries);
    window.addEventListener(BOTG_DOCKETS_CHANGED_EVENT, refreshAllSummaries);

    return () => {
      active = false;
      window.removeEventListener(KSBM_CLOUD_SYNC_EVENT, refreshAllSummaries);
      window.removeEventListener(BOTG_DOCKETS_CHANGED_EVENT, refreshAllSummaries);
    };
  }, [businessConfig]);

  const effectiveModule: ModuleId =
    currentUser && hasModuleAccess(currentUser, activeModule)
      ? activeModule
      : 'dashboard';

  const updateSummaryField = useCallback(
    <K extends keyof ModuleSummaryState>(key: K, nextValue: ModuleSummaryState[K]) => {
      setModuleSummaries((prev) => {
        const prevVal = prev[key];
        if (prevVal === nextValue) return prev;
        if (prevVal && nextValue && JSON.stringify(prevVal) === JSON.stringify(nextValue)) {
          return prev;
        }
        return { ...prev, [key]: nextValue };
      });
    },
    []
  );

  const handlePosSummaryChange = useCallback(
    (summary: NonNullable<ModuleSummaryState['posOrders']>) =>
      updateSummaryField('posOrders', summary),
    [updateSummaryField]
  );
  const handleTempSummaryChange = useCallback(
    (summary: NonNullable<ModuleSummaryState['tempLogs']>) =>
      updateSummaryField('tempLogs', summary),
    [updateSummaryField]
  );
  const handleAtmSummaryChange = useCallback(
    (summary: NonNullable<ModuleSummaryState['atmCash']>) =>
      updateSummaryField('atmCash', summary),
    [updateSummaryField]
  );
  const handleFbSummaryChange = useCallback(
    (summary: NonNullable<ModuleSummaryState['fbPosts']>) =>
      updateSummaryField('fbPosts', summary),
    [updateSummaryField]
  );
  const handlePricematchSummaryChange = useCallback(
    (summary: NonNullable<ModuleSummaryState['pricematch']>) =>
      updateSummaryField('pricematch', summary),
    [updateSummaryField]
  );
  const handleAssetsSummaryChange = useCallback(
    (summary: NonNullable<ModuleSummaryState['assets']>) =>
      updateSummaryField('assets', summary),
    [updateSummaryField]
  );
  const handleDeliverySummaryChange = useCallback(
    (summary: NonNullable<ModuleSummaryState['deliveryDockets']>) =>
      updateSummaryField('deliveryDockets', summary),
    [updateSummaryField]
  );

  const handleBackToDashboard = useCallback(() => {
    setActiveModule('dashboard');
  }, []);

  const handleOpenMasterSettings = useCallback(() => {
    if (currentUser && hasModuleAccess(currentUser, 'settings')) {
      setActiveModule('settings');
    }
  }, [currentUser]);

  if (!isAuthenticated || !currentUser) {
    return <PinLoginScreen />;
  }

  return (
    <div className="ksbm-app-shell min-h-screen bg-slate-50 text-slate-900 flex">
      <Sidebar
        activeModule={effectiveModule}
        currentUser={currentUser}
        businessConfig={businessConfig}
        onSelectModule={setActiveModule}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onLockTerminal={logout}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <Header
          activeModule={effectiveModule}
          currentUser={currentUser}
          businessConfig={businessConfig}
          onOpenSidebar={() => setSidebarOpen(true)}
          onLockSwitchStaff={logout}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {effectiveModule === 'dashboard' && (
            <DashboardHome
              currentUser={currentUser}
              businessConfig={businessConfig}
              onNavigate={setActiveModule}
              summaryState={moduleSummaries}
            />
          )}

          {effectiveModule === 'pos-orders' && (
            <PosOrderModule
              currentUser={currentUser}
              onBackToDashboard={handleBackToDashboard}
              onOpenMasterSettings={handleOpenMasterSettings}
              onSummaryChange={handlePosSummaryChange}
            />
          )}

          {effectiveModule === 'temp-logs' && (
            <TempLogModule
              onBackToDashboard={handleBackToDashboard}
              onOpenMasterSettings={handleOpenMasterSettings}
              onSummaryChange={handleTempSummaryChange}
            />
          )}

          {effectiveModule === 'atm-cash' && (
            <AtmCashModule
              onBackToDashboard={handleBackToDashboard}
              onOpenMasterSettings={handleOpenMasterSettings}
              onSummaryChange={handleAtmSummaryChange}
            />
          )}

          {effectiveModule === 'fb-posts' && (
            <FbPostModule
              currentUser={currentUser}
              onBackToDashboard={handleBackToDashboard}
              onOpenMasterSettings={handleOpenMasterSettings}
              onSummaryChange={handleFbSummaryChange}
            />
          )}

          {effectiveModule === 'pricematch' && (
            <PricematchModule
              onBackToDashboard={handleBackToDashboard}
              onOpenMasterSettings={handleOpenMasterSettings}
              onSummaryChange={handlePricematchSummaryChange}
            />
          )}

          {effectiveModule === 'assets' && (
            <AssetRegisterModule
              onBackToDashboard={handleBackToDashboard}
              onOpenMasterSettings={handleOpenMasterSettings}
              onSummaryChange={handleAssetsSummaryChange}
            />
          )}

          {effectiveModule === 'delivery-dockets' && (
            <DeliveryDocketsModule
              onBackToDashboard={handleBackToDashboard}
              onOpenMasterSettings={handleOpenMasterSettings}
              onSummaryChange={handleDeliverySummaryChange}
            />
          )}

          {effectiveModule === 'settings' && (
            <SettingsModule currentUser={currentUser} />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <AuthProvider>
        <KsbmShell />
        <OfflineIndicator />
      </AuthProvider>
    </StoreProvider>
  );
}
