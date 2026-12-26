import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  FolderOpen,
  Info,
  LayoutDashboard,
  Moon,
  Settings as SettingsIcon,
  ShieldAlert,
  UploadCloud,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import { AU_TIMEZONE } from '../../shared/formatters';
import AssetsView from './components/AssetsView';
import CalendarView from './components/CalendarView';
import DashboardView from './components/DashboardView';
import NightQueueApprovalView from './components/NightQueueApprovalView';
import SettingsView from './components/SettingsView';
import UploadGalleryView from './components/UploadGalleryView';
import { MODULE_VIEWS } from './constants';
import { useStoreSocialModule } from './hooks/useStoreSocialModule';
import { getFbPostDashboardSummary } from './services/storeSocialApi';
import type { FbPostModuleProps, ModuleViewId } from './types';

export { getFbPostDashboardSummary };

const VIEW_ICONS: Record<ModuleViewId, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  upload: UploadCloud,
  queue: Moon,
  assets: FolderOpen,
  calendar: Calendar,
  settings: SettingsIcon,
};

export function FbPostModule({
  currentUser: propCurrentUser,
  initialView = 'dashboard',
  onBackToDashboard,
  onSummaryChange,
  onOpenMasterSettings,
}: FbPostModuleProps) {
  const { currentUser: authUser } = useAuth();
  const { businessConfig, updateBusinessConfig } = useStore();
  const currentUser = authUser ?? propCurrentUser ?? null;

  const [activeView, setActiveView] = useState<ModuleViewId>(initialView);

  const {
    api,
    permissions,
    products,
    schedules,
    templates,
    logs,
    notifications,
    settings,
    tokenLogs,
    serverStatus,
    refreshServerStatus,
    nightQueue,
    refreshNightQueue,
    isRunningNightQueue,
    dataLoading,
    toasts,
    addToast,
    fetchInitialData,
    handleImportAssetToStudio,
    handleProductUploadAutomated,
    handleApproveAutomation,
    handleProductUpdate,
    handleProductDelete,
    handleCreateTemplate,
    handleUpdateTemplate,
    handleDeleteTemplate,
    handlePublishNow,
    handleSchedulePost,
    handleDeleteSchedule,
    handleReschedule,
    handleUpdateSettings,
    handleEnqueueNightQueue,
    handleRunNightQueueNow,
    handleUpdateNightQueueConfig,
    handleUpdateNightQueuePost,
    handleApproveAndPostNightQueue,
    handleRegenerateNightQueuePost,
    handleDeleteNightQueuePost,
    handleClearLogs,
    handleClearTokenLogs,
  } = useStoreSocialModule({
    currentUser,
    businessConfig,
    onUpdateBusinessConfig: updateBusinessConfig,
    onNavigateView: setActiveView,
    onSummaryChange,
  });

  if (!currentUser || !permissions.canView) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-lg mx-auto my-8 space-y-3">
        <div className="w-12 h-12 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h3 className="text-lg font-bold text-slate-900">Access Restricted</h3>
        <p className="text-sm text-slate-600">
          Your KSBM profile ({currentUser?.name ?? 'Guest'} · {currentUser?.role ?? 'None'}) does
          not include permission to view the AI Facebook Manager module.
        </p>
      </div>
    );
  }

  const effectiveStoreName = settings?.storeName || businessConfig.storeName || 'Kwik Stop';
  const timeZone = businessConfig.timezone || AU_TIMEZONE;
  const hour12 = businessConfig.timeFormat !== '24h';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            AI Facebook Manager
          </h2>
          <p className="text-sm text-slate-600">
            {businessConfig.storeName} — {businessConfig.address} · Operator:{' '}
            <span className="font-semibold text-slate-900">{currentUser.name}</span> (
            {currentUser.role})
          </p>
        </div>

        {onBackToDashboard && (
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to Overview</span>
          </button>
        )}
      </div>

      <div className="bg-slate-950 text-slate-200 rounded-3xl p-4 sm:p-6 border border-slate-800 shadow-lg relative">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 bg-slate-900/70 border border-slate-800/90 rounded-2xl p-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {MODULE_VIEWS.map((view) => {
              const Icon = VIEW_ICONS[view.id];
              const isActive = activeView === view.id;
              const queueBadgeCount =
                view.id === 'queue'
                  ? (nightQueue?.counts?.queued || 0) + (nightQueue?.counts?.pendingApproval || 0)
                  : 0;
              return (
                <button
                  key={view.id}
                  type="button"
                  onClick={() => setActiveView(view.id)}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-500/20'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{view.label}</span>
                  {queueBadgeCount > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-black leading-none">
                      {queueBadgeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(nightQueue?.counts?.queued || 0) > 0 && (
              <button
                type="button"
                onClick={() => setActiveView('queue')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[11px] font-bold whitespace-nowrap cursor-pointer transition"
              >
                <Moon className="w-3.5 h-3.5" />
                {nightQueue?.counts.queued} Waiting for AI Generation
              </button>
            )}
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-bold whitespace-nowrap ${
                serverStatus?.mode === 'live'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
              }`}
              title={
                serverStatus?.mode === 'live'
                  ? `Connected to Meta Graph API ${serverStatus.graphVersion}`
                  : 'Running in Dry Run / Preview Mode. Live posting unlocks once META_* secrets are added.'
              }
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  serverStatus?.mode === 'live' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              {serverStatus?.mode === 'live' ? 'Live Meta Mode' : 'Dry Run / Preview Mode'}
            </span>

            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs text-slate-400">
              <span className="font-semibold text-slate-200 truncate max-w-[180px]">
                {businessConfig.socialHandle || '@kwikstopqueensrd'}
              </span>
              <span className="text-slate-600">•</span>
              <span className="text-indigo-400 font-medium">
                {businessConfig.socialIntegration.approvalWorkflow}
              </span>
            </div>
          </div>
        </div>

        <div className="min-w-0">
          {activeView === 'dashboard' && (
            <DashboardView
              products={products}
              schedules={schedules}
              logs={logs}
              notifications={notifications}
              tokenLogs={tokenLogs}
              storeName={effectiveStoreName}
              timeZone={timeZone}
              hour12={hour12}
              permissions={permissions}
              onNavigate={setActiveView}
              onClearLogs={handleClearLogs}
              onClearTokenLogs={handleClearTokenLogs}
              onTriggerRefresh={fetchInitialData}
              isLoading={dataLoading}
            />
          )}

          {activeView === 'upload' && (
            <UploadGalleryView
              api={api}
              permissions={permissions}
              storeName={effectiveStoreName}
              socialHandle={businessConfig.socialHandle}
              defaultCTA={businessConfig.socialIntegration.defaultCTA}
              timeZone={timeZone}
              products={products}
              settings={settings}
              serverStatus={serverStatus}
              onUploadAutomated={handleProductUploadAutomated}
              onApproveAutomation={handleApproveAutomation}
              onDeleteProduct={handleProductDelete}
              onUpdateProduct={handleProductUpdate}
              templates={templates}
              onPublishNow={handlePublishNow}
              onSchedulePost={handleSchedulePost}
              onTriggerRefresh={fetchInitialData}
              onNotify={addToast}
              onEnqueueNightQueue={handleEnqueueNightQueue}
              queuedNightCount={nightQueue?.counts?.queued || 0}
              autoTimingLabel={
                nightQueue?.config?.autoTimingEnabled !== false && nightQueue?.autoTiming
                  ? `${nightQueue.autoTiming.recommendedLabel}`
                  : undefined
              }
              onOpenApprovalQueue={() => setActiveView('queue')}
            />
          )}

          {activeView === 'queue' && (
            <NightQueueApprovalView
              nightQueue={nightQueue}
              serverStatus={serverStatus}
              isRunning={isRunningNightQueue}
              storeName={effectiveStoreName}
              socialHandle={businessConfig.socialHandle || '@kwikstopqueensrd'}
              logoUrl={settings?.logoWatermark?.logoUrl}
              timeZone={timeZone}
              permissions={permissions}
              onRefresh={refreshNightQueue}
              onRunNow={handleRunNightQueueNow}
              onUpdatePost={handleUpdateNightQueuePost}
              onApproveAndPost={handleApproveAndPostNightQueue}
              onRegenerate={handleRegenerateNightQueuePost}
              onDelete={handleDeleteNightQueuePost}
              onNavigateUpload={() => setActiveView('upload')}
            />
          )}

          {activeView === 'assets' && (
            <AssetsView
              api={api}
              permissions={permissions}
              timeZone={timeZone}
              onImportToStudio={handleImportAssetToStudio}
              onNotify={addToast}
            />
          )}

          {activeView === 'calendar' && (
            <CalendarView
              schedules={schedules}
              permissions={permissions}
              timeZone={timeZone}
              onDeleteSchedule={handleDeleteSchedule}
              onReschedule={handleReschedule}
            />
          )}

          {activeView === 'settings' && settings && (
            <SettingsView
              api={api}
              settings={settings}
              serverStatus={serverStatus}
              onRefreshServerStatus={refreshServerStatus}
              onNotify={addToast}
              businessConfig={businessConfig}
              permissions={permissions}
              onUpdateSettings={handleUpdateSettings}
              templates={templates}
              onCreateTemplate={handleCreateTemplate}
              onUpdateTemplate={handleUpdateTemplate}
              onDeleteTemplate={handleDeleteTemplate}
              onOpenMasterSettings={onOpenMasterSettings}
              canOpenMasterSettings={Boolean(currentUser?.permissions.adminSettings)}
              nightQueue={nightQueue}
              isRunningNightQueue={isRunningNightQueue}
              onUpdateNightQueueConfig={handleUpdateNightQueueConfig}
              onRunNightQueueNow={handleRunNightQueueNow}
            />
          )}

          {activeView === 'settings' && !settings && (
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-10 text-center text-sm text-slate-400">
              Loading module configuration...
            </div>
          )}
        </div>

        {toasts.length > 0 && (
          <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
            {toasts.map((toast) => (
              <div
                key={toast.id}
                className={`pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-xl border shadow-xl text-xs font-medium backdrop-blur-md ${
                  toast.type === 'error'
                    ? 'bg-rose-950/95 border-rose-500/40 text-rose-100'
                    : toast.type === 'info'
                      ? 'bg-slate-900/95 border-indigo-500/40 text-slate-100'
                      : 'bg-emerald-950/95 border-emerald-500/40 text-emerald-100'
                }`}
              >
                {toast.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                ) : toast.type === 'info' ? (
                  <Info className="w-4 h-4 text-indigo-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                )}
                <span>{toast.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default FbPostModule;
