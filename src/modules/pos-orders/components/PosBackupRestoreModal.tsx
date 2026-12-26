import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle,
  Cloud,
  Database,
  Download,
  FileJson,
  Layers,
  ShieldCheck,
  Store,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../../../context/StoreContext';
import {
  exportFullPosSettingsBackup,
  parsePosSettingsBackup,
  restorePosSettingsBackup,
  type ParsedPosBackupPreview,
  type RestorePosBackupResult,
} from '../utils/posSettingsBackup';

interface PosRestorePreviewModalProps {
  preview: ParsedPosBackupPreview;
  restoring: boolean;
  onCancel: () => void;
  onConfirm: (options: {
    syncActiveStoreToKsbm: boolean;
    syncStoreIdentityToKsbm: boolean;
  }) => void;
}

export function PosRestorePreviewModal({
  preview,
  restoring,
  onCancel,
  onConfirm,
}: PosRestorePreviewModalProps) {
  const [syncActiveStoreToKsbm, setSyncActiveStoreToKsbm] = useState(true);
  const [syncStoreIdentityToKsbm, setSyncStoreIdentityToKsbm] = useState(false);

  const payload = preview.payload;
  const summary = preview.summary;
  if (!payload || !summary) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-600 text-white rounded-xl shadow-xs">
              <FileJson className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Confirm POS Settings Restore
              </h3>
              <p className="text-xs text-slate-500">
                {preview.detectedFormatLabel}
                {preview.exportedAt
                  ? ` · Exported ${new Date(preview.exportedAt).toLocaleString()}`
                  : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={restoring}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg transition-colors"
            aria-label="Close restore preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {/* Summary Badges */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200">
              <span className="text-[10px] font-bold uppercase text-blue-700 block">
                Branches
              </span>
              <span className="text-lg font-black text-blue-950">
                {summary.storeCount}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200">
              <span className="text-[10px] font-bold uppercase text-indigo-700 block">
                Tunnels
              </span>
              <span className="text-lg font-black text-indigo-950">
                {summary.tunnelHostnames.length}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
              <span className="text-[10px] font-bold uppercase text-emerald-700 block">
                Suppliers
              </span>
              <span className="text-lg font-black text-emerald-950">
                {summary.supplierConfigCount}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
              <span className="text-[10px] font-bold uppercase text-amber-700 block">
                Depts / Rules
              </span>
              <span className="text-lg font-black text-amber-950">
                {summary.departmentSettingsCount}
              </span>
            </div>
          </div>

          {/* Branch & Tunnel Breakdown */}
          {payload.stores.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Store Branches &amp; Tunnel Configs to Restore
              </p>
              <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                {payload.stores.map((st) => (
                  <div
                    key={st.id}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Store className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span className="font-bold text-slate-900 truncate">
                          {st.name}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 font-mono text-[10px] font-bold">
                          {st.code}
                        </span>
                        {st.id === payload.activeStoreId && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-bold">
                            Active
                          </span>
                        )}
                      </div>
                      {st.address && (
                        <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {st.address}
                        </p>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-700 space-y-0.5 sm:text-right shrink-0">
                      <div className="flex items-center sm:justify-end gap-1">
                        <Cloud className="w-3 h-3 text-indigo-500 shrink-0" />
                        <span>
                          {st.cloudflared?.tunnelHostname || 'No tunnel host'}
                        </span>
                      </div>
                      <div className="flex items-center sm:justify-end gap-1 text-slate-500">
                        <Database className="w-3 h-3 text-slate-400 shrink-0" />
                        <span>
                          {st.sql?.server || '127.0.0.1'}:{st.sql?.port || 1433} /{' '}
                          {st.sql?.database || 'IPSTransaction'}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Extra Settings Included */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Additional POS Settings Detected
            </p>
            <div className="flex flex-wrap gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-700">
                <Truck className="w-3 h-3 text-blue-500" />
                {summary.supplierConfigCount} Supplier Schedules
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-700">
                <Layers className="w-3 h-3 text-indigo-500" />
                {summary.departmentSettingsCount} Dept Settings
              </span>
              {summary.expirySettingsIncluded && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-700">
                  <CheckCircle className="w-3 h-3 text-emerald-500" />
                  Expiry Rules
                </span>
              )}
              {summary.syncedTablesCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-700">
                  <Database className="w-3 h-3 text-slate-500" />
                  {summary.syncedTablesCount} Synced SQL Tables
                </span>
              )}
              {summary.hasSensitiveCredentials && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                  <ShieldCheck className="w-3 h-3 text-emerald-600" />
                  Includes SQL / Tunnel Credentials
                </span>
              )}
            </div>
          </div>

          {preview.warnings.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-[11px]">
                {preview.warnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            </div>
          )}

          {/* KSBM Integration Sync Options */}
          <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2.5">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={syncActiveStoreToKsbm}
                onChange={(e) => setSyncActiveStoreToKsbm(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <div>
                <span className="font-bold text-slate-900 block">
                  Apply active store SQL &amp; Cloudflare Tunnel to KSBM Master Integration
                </span>
                <span className="text-[11px] text-slate-600">
                  Updates KSBM Store &amp; Staff Settings with the active branch&apos;s tunnel hostname, SQL port, database, and backend API URL (if present).
                </span>
              </div>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={syncStoreIdentityToKsbm}
                onChange={(e) => setSyncStoreIdentityToKsbm(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <div>
                <span className="font-bold text-slate-900 block">
                  Also overwrite KSBM Master Store Identity (Name, Code, Address, Phone)
                </span>
                <span className="text-[11px] text-slate-600">
                  Leave unchecked if you only want to import POS branches &amp; tunnels without changing KSBM&apos;s header identity.
                </span>
              </div>
            </label>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            disabled={restoring}
            className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl border border-slate-200 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() =>
              onConfirm({ syncActiveStoreToKsbm, syncStoreIdentityToKsbm })
            }
            disabled={restoring}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{restoring ? 'Restoring Settings…' : 'Restore POS Settings'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface PosBackupRestoreCardProps {
  onRestored?: (result: RestorePosBackupResult) => void;
}

export function PosBackupRestoreCard({ onRestored }: PosBackupRestoreCardProps) {
  const { businessConfig, updateBusinessConfig } = useStore();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [includeCredentials, setIncludeCredentials] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [preview, setPreview] = useState<ParsedPosBackupPreview | null>(null);
  const [notice, setNotice] = useState<{ success: boolean; message: string } | null>(
    null
  );

  const handleExportFull = async () => {
    setExporting(true);
    setNotice(null);
    try {
      const payload = await exportFullPosSettingsBackup({
        includeCredentials,
        businessConfig,
      });
      setNotice({
        success: true,
        message: `Exported full POS settings backup (${payload.stores.length} branch${payload.stores.length === 1 ? '' : 'es'}, tunnel info, SQL config & supplier/dept rules).`,
      });
    } catch (err: any) {
      setNotice({
        success: false,
        message: err?.message || 'Failed to export POS settings backup.',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice(null);
    try {
      const text = await file.text();
      const parsed = parsePosSettingsBackup(text);
      if (!parsed.valid) {
        setNotice({
          success: false,
          message: parsed.error || 'Could not parse backup JSON file.',
        });
        return;
      }
      setPreview(parsed);
    } catch {
      setNotice({
        success: false,
        message: 'Failed to read the selected backup file.',
      });
    }
  };

  const handleConfirmRestore = async (opts: {
    syncActiveStoreToKsbm: boolean;
    syncStoreIdentityToKsbm: boolean;
  }) => {
    if (!preview?.payload) return;
    setRestoring(true);
    try {
      const res = await restorePosSettingsBackup(preview.payload, {
        syncActiveStoreToKsbm: opts.syncActiveStoreToKsbm,
        syncStoreIdentityToKsbm: opts.syncStoreIdentityToKsbm,
        businessConfig,
        updateBusinessConfig,
      });
      setPreview(null);
      setNotice({
        success: res.success,
        message:
          res.warnings.length > 0
            ? `${res.message} (${res.warnings[0]})`
            : res.message,
      });
      onRestored?.(res);
    } catch (err: any) {
      setNotice({
        success: false,
        message: err?.message || 'Restore failed.',
      });
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleFilePicked}
        className="hidden"
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2.5 bg-indigo-50 text-indigo-600 border border-indigo-200 rounded-xl shrink-0">
            <Archive className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              Full POS Settings Backup &amp; Restore
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Export or restore all store profiles, Cloudflare Tunnel hostnames/tokens, IdealPOS SQL settings, supplier schedules, and department rules. Accepts both{' '}
              <code className="bg-slate-100 px-1 rounded text-slate-700">
                ksbm-pos-settings-backup-*.json
              </code>{' '}
              and standalone{' '}
              <code className="bg-slate-100 px-1 rounded text-slate-700">
                kwikorder-stores-backup-*.json
              </code>
              .
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={handleExportFull}
            disabled={exporting}
            className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting ? 'Exporting…' : 'Export All Settings'}</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Restore from Backup</span>
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100">
        <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
          <input
            type="checkbox"
            checked={includeCredentials}
            onChange={(e) => setIncludeCredentials(e.target.checked)}
            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>
            Include SQL passwords &amp; Cloudflare tunnel tokens in exported backup (recommended for full device migration — store file securely)
          </span>
        </label>
      </div>

      {notice && (
        <div
          className={`p-3 rounded-xl text-xs font-semibold border flex items-center justify-between gap-2 ${
            notice.success
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : 'bg-rose-50 text-rose-900 border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.success ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{notice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-400 hover:text-slate-700 font-bold text-xs"
          >
            Dismiss
          </button>
        </div>
      )}

      {preview && (
        <PosRestorePreviewModal
          preview={preview}
          restoring={restoring}
          onCancel={() => setPreview(null)}
          onConfirm={handleConfirmRestore}
        />
      )}
    </div>
  );
}
