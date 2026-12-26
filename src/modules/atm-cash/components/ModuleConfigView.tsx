import React, { useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  CloudUpload,
  Copy,
  Database,
  FileJson,
  Plus,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { MasterSettingsBanner } from '../../../components/MasterSettingsBanner';
import { copyTextToClipboard } from '../../../shared/exportUtils';
import type { BusinessConfig } from '../../../types';
import type { ATMModuleState } from '../types';
import { formatCurrencyAUD } from '../utils/denominations';
import {
  exportFullBackupJSON,
  formatDateTimeAU,
  parseBackupJson,
  type ParsedBackupResult,
} from '../utils/storage';
import {
  fetchLatestBackupFromWebhook,
  GOOGLE_APPS_SCRIPT_TEMPLATE,
} from '../utils/webhook';

interface ModuleConfigViewProps {
  state: ATMModuleState;
  businessConfig: BusinessConfig;
  onTestWebhook: () => Promise<{ ok: boolean; text: string }>;
  onSyncAllHistory: () => Promise<{ ok: boolean; text: string }>;
  onPullFromCloud: () => Promise<void>;
  onLoadSampleData: () => void;
  onResetAllData: () => void;
  onRestoreState: (restored: ATMModuleState, sourceLabel: string) => void;
  onOpenMasterSettings?: () => void;
  canOpenMasterSettings?: boolean;
}

export const ModuleConfigView: React.FC<ModuleConfigViewProps> = ({
  state,
  businessConfig,
  onTestWebhook,
  onSyncAllHistory,
  onPullFromCloud,
  onLoadSampleData,
  onResetAllData,
  onRestoreState,
  onOpenMasterSettings,
  canOpenMasterSettings = false,
}) => {
  const { thresholds, webhookUrl, spreadsheetId, autoSyncEnabled, autoPullOnOpen, lastSyncedAt } =
    state.settings;

  const [syncDiagnostic, setSyncDiagnostic] = useState<{ ok: boolean; text: string } | null>(null);
  const [isTesting, setIsTesting] = useState<boolean>(false);
  const [isSyncingAll, setIsSyncingAll] = useState<boolean>(false);
  const [isPullingCloud, setIsPullingCloud] = useState<boolean>(false);
  const [isFetchingDrive, setIsFetchingDrive] = useState<boolean>(false);
  const [showScriptHelp, setShowScriptHelp] = useState<boolean>(false);
  const [copiedScript, setCopiedScript] = useState<boolean>(false);
  const [confirmReset, setConfirmReset] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingRestore, setPendingRestore] = useState<ParsedBackupResult | null>(null);
  const [restoreError, setRestoreError] = useState<string>('');

  const handlePullCloudClick = async () => {
    setIsPullingCloud(true);
    try {
      await onPullFromCloud();
    } finally {
      setIsPullingCloud(false);
    }
  };

  const handleTestClick = async () => {
    setIsTesting(true);
    setSyncDiagnostic(null);
    try {
      const msg = await onTestWebhook();
      setSyncDiagnostic(msg);
    } finally {
      setIsTesting(false);
    }
  };

  const handleSyncAllClick = async () => {
    setIsSyncingAll(true);
    setSyncDiagnostic(null);
    try {
      const msg = await onSyncAllHistory();
      setSyncDiagnostic(msg);
    } finally {
      setIsSyncingAll(false);
    }
  };

  const handleRestoreFromDriveClick = async () => {
    setIsFetchingDrive(true);
    setRestoreError('');
    setPendingRestore(null);
    try {
      const res = await fetchLatestBackupFromWebhook(webhookUrl);
      if (!res.ok || !res.rawJson) {
        setRestoreError(res.message);
        return;
      }
      const parsed = parseBackupJson(res.rawJson, state.settings);
      if (!parsed.ok) {
        setRestoreError(parsed.error || 'Backup retrieved from Drive was invalid.');
      } else {
        setPendingRestore(parsed);
      }
    } finally {
      setIsFetchingDrive(false);
    }
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBackupJson(text, state.settings);
      if (!parsed.ok) {
        setRestoreError(parsed.error || 'Invalid backup JSON file.');
        setPendingRestore(null);
      } else {
        setRestoreError('');
        setPendingRestore(parsed);
      }
    } catch {
      setRestoreError('Failed to read the selected JSON file.');
      setPendingRestore(null);
    }
  };

  const handleCopyScript = async () => {
    const copied = await copyTextToClipboard(GOOGLE_APPS_SCRIPT_TEMPLATE);
    if (copied) {
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2000);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4 sm:space-y-6">
      {/* Centralized Config Banner */}
      <MasterSettingsBanner
        title="ATM Webhook & Alert Thresholds in Master Settings"
        description={`Google Apps Script Webhook, Sheet ID, auto-sync rules, and low-cash limits for ${businessConfig.storeName} are managed centrally.`}
        statusPills={[
          {
            label: 'Webhook Endpoint',
            value: webhookUrl.trim() ? 'Configured' : 'Not Configured',
            tone: webhookUrl.trim() ? 'emerald' : 'amber',
          },
          {
            label: 'Low-Cash Min',
            value: formatCurrencyAUD(thresholds.minTotalCash),
            tone: 'slate',
          },
        ]}
        onOpenMasterSettings={onOpenMasterSettings}
        canOpenMasterSettings={canOpenMasterSettings}
      />

      {/* Active Low Cash Alert Thresholds (Read-Only from BusinessConfig) */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-3">
        <div>
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            Active Low Cash Alert Thresholds
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Live limits read from Store Settings (triggers alert banners on Home &amp; ATM Overview).
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <p className="text-[11px] font-semibold text-slate-500">Minimum Total Cash</p>
            <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {formatCurrencyAUD(thresholds.minTotalCash)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <p className="text-[11px] font-semibold text-slate-500">Minimum $20 Notes</p>
            <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {thresholds.minNotes20} notes
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <p className="text-[11px] font-semibold text-slate-500">Minimum $50 Notes</p>
            <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {thresholds.minNotes50} notes
            </p>
          </div>
        </div>
      </section>

      {/* Google Drive & Google Sheets Sync Operations */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Google Drive &amp; Google Sheets Sync Operations
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Syncs ledger entries into Google Sheets (<strong>ATM_Ledger</strong> &amp;{' '}
              <strong>Current_Balance</strong>) and stores JSON snapshots on Google Drive.
            </p>
          </div>
          <span className="text-[11px] sm:text-xs font-mono tabular-nums text-slate-600 shrink-0">
            {lastSyncedAt ? `Last synced: ${formatDateTimeAU(lastSyncedAt)}` : 'Never synced'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 min-w-0">
            <p className="text-[11px] font-semibold text-slate-500">Webhook Endpoint</p>
            <p className="font-mono text-slate-800 truncate mt-0.5">
              {webhookUrl.trim() ? webhookUrl : 'Not configured in Store Integrations'}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 min-w-0">
            <p className="text-[11px] font-semibold text-slate-500">Sheet &amp; Sync Mode</p>
            <p className="font-medium text-slate-800 truncate mt-0.5">
              {spreadsheetId?.trim() ? `Sheet: ${spreadsheetId}` : 'Default Ledger Sheet'} ·{' '}
              {autoSyncEnabled ? 'Auto-sync ON' : 'Manual only'}
              {autoPullOnOpen ? ' · Auto-pull ON' : ''}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isTesting || !webhookUrl.trim()}
            onClick={handleTestClick}
            className="min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isTesting ? 'animate-spin' : ''}`} />
            <span>{isTesting ? 'Testing...' : 'Test Connection'}</span>
          </button>

          <button
            type="button"
            disabled={isSyncingAll || !webhookUrl.trim()}
            onClick={handleSyncAllClick}
            className="min-h-[42px] px-3 py-2 rounded-lg bg-emerald-700 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <CloudUpload className="w-3.5 h-3.5 shrink-0" />
            <span>{isSyncingAll ? 'Syncing...' : 'Sync All History'}</span>
          </button>

          <button
            type="button"
            disabled={isPullingCloud || !webhookUrl.trim()}
            onClick={handlePullCloudClick}
            className="min-h-[42px] px-3 py-2 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isPullingCloud ? 'animate-spin' : ''}`} />
            <span>{isPullingCloud ? 'Pulling...' : 'Pull Latest'}</span>
          </button>

          <button
            type="button"
            disabled={isFetchingDrive || !webhookUrl.trim()}
            onClick={handleRestoreFromDriveClick}
            className="min-h-[42px] px-3 py-2 rounded-lg border border-emerald-700 bg-emerald-50 text-emerald-900 text-xs sm:text-sm font-semibold hover:bg-emerald-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <CloudDownload className="w-3.5 h-3.5 shrink-0" />
            <span>{isFetchingDrive ? 'Fetching...' : 'Preview Drive Restore'}</span>
          </button>
        </div>

        {syncDiagnostic && (
          <div
            role="status"
            className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
              syncDiagnostic.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            {syncDiagnostic.text}
          </div>
        )}

        {/* Collapsible Google Apps Script Reference */}
        <div className="border-t border-slate-100 pt-2.5">
          <button
            type="button"
            onClick={() => setShowScriptHelp((prev) => !prev)}
            className="text-xs font-semibold text-slate-700 hover:text-slate-900 flex items-center gap-1.5"
          >
            {showScriptHelp ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>View Google Apps Script Template (Code.gs)</span>
          </button>

          {showScriptHelp && (
            <div className="mt-3 space-y-2.5">
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-950">
                Paste into <strong>script.google.com</strong> then go to{' '}
                <strong>Deploy → Manage deployments → Edit → New version → Deploy</strong>.
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-600">
                  Deploy as Web App (Execute as: Me, Access: Anyone).
                </p>
                <button
                  type="button"
                  onClick={handleCopyScript}
                  className="px-3 py-1.5 rounded-md border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {copiedScript ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedScript ? 'Copied' : 'Copy Code'}</span>
                </button>
              </div>
              <pre className="p-3.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] sm:text-xs font-mono overflow-x-auto leading-relaxed">
                {GOOGLE_APPS_SCRIPT_TEMPLATE}
              </pre>
            </div>
          )}
        </div>
      </section>

      {/* Backup, Restore & Local Data Management */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
        <div>
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            Backup, Restore &amp; Data Management
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Restore from any downloaded JSON backup or Google Drive backup file (
            <code className="font-mono">kwik-stop-atm-backup-*.json</code>).
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => exportFullBackupJSON(state)}
            className="min-h-[42px] px-3 sm:px-4 py-2 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-semibold hover:bg-slate-800 flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <FileJson className="w-4 h-4 shrink-0" />
            <span>Download Backup</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[42px] px-3 sm:px-4 py-2 rounded-lg border border-emerald-700 bg-emerald-50 text-emerald-900 text-xs sm:text-sm font-semibold hover:bg-emerald-100 flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-4 h-4 shrink-0" />
            <span>Restore JSON File</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleBackupFileSelected}
            className="hidden"
          />

          <button
            type="button"
            onClick={onLoadSampleData}
            className="min-h-[42px] px-3 sm:px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-50 flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Database className="w-4 h-4 shrink-0" />
            <span>Sample Data</span>
          </button>

          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="min-h-[42px] px-3 sm:px-4 py-2 rounded-lg border border-red-300 bg-white text-red-700 text-xs sm:text-sm font-semibold hover:bg-red-50 flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4 rotate-45 shrink-0" />
              <span>Reset All Data</span>
            </button>
          ) : (
            <div className="col-span-2 flex flex-wrap items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              <span className="text-xs font-semibold text-red-900">
                Clear all balances &amp; history?
              </span>
              <button
                type="button"
                onClick={() => {
                  onResetAllData();
                  setConfirmReset(false);
                }}
                className="px-3 py-1.5 rounded-md bg-red-700 text-white text-xs font-bold hover:bg-red-800"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        {restoreError && (
          <p
            role="alert"
            className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
          >
            {restoreError}
          </p>
        )}

        {pendingRestore?.ok && pendingRestore.state && pendingRestore.meta && (
          <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-4 space-y-3">
            <div>
              <p className="text-xs sm:text-sm font-bold text-emerald-950">
                Restore Preview · {pendingRestore.meta.sourceLabel}
              </p>
              <p className="text-xs text-emerald-900 font-mono tabular-nums mt-1">
                {pendingRestore.meta.transactionCount} entries · Expected Balance{' '}
                {formatCurrencyAUD(pendingRestore.meta.expectedTotalAUD)} (
                {pendingRestore.meta.expectedNotes20}×$20, {pendingRestore.meta.expectedNotes50}×$50)
                {pendingRestore.meta.exportedAt
                  ? ` · Saved ${formatDateTimeAU(pendingRestore.meta.exportedAt)}`
                  : ''}
              </p>
              <p className="text-[11px] text-emerald-800 mt-1">
                Restoring replaces current local balances and transaction history with this backup.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRestore(null)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onRestoreState(pendingRestore.state!, pendingRestore.meta!.sourceLabel);
                  setPendingRestore(null);
                }}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800"
              >
                Confirm &amp; Restore Backup
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
