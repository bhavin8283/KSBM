import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Cloud,
  Database,
  Download,
  FileJson,
  ShieldCheck,
  Store,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import {
  applyMasterSettingsBackup,
  exportFullKsbmBackup,
  parseMasterSettingsBackup,
  type MasterRestoreSelection,
  type ParsedMasterBackupPreview,
} from './masterSettingsBackup';

interface MasterBackupRestoreCardProps {
  compact?: boolean;
  embedded?: boolean;
  onImported?: (message: string) => void;
  onError?: (message: string) => void;
}

export function MasterBackupRestoreCard({
  compact = false,
  embedded = false,
  onImported,
  onError,
}: MasterBackupRestoreCardProps) {
  const { businessConfig, staffList, importMasterStoreState } = useStore();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [includeSensitiveCredentials, setIncludeSensitiveCredentials] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<ParsedMasterBackupPreview | null>(null);

  // Selection toggles inside preview modal
  const [importBranchesAndTunnels, setImportBranchesAndTunnels] = useState(true);
  const [syncActiveBranchSqlToMaster, setSyncActiveBranchSqlToMaster] = useState(true);
  const [syncActiveBranchIdentityToMaster, setSyncActiveBranchIdentityToMaster] = useState(false);
  const [importStaffDirectory, setImportStaffDirectory] = useState(true);
  const [importBusinessAndIntegrations, setImportBusinessAndIntegrations] = useState(true);

  const handleExport = async () => {
    setExporting(true);
    try {
      const exported = await exportFullKsbmBackup({
        businessConfig,
        staffList,
        includeSensitiveCredentials,
      });
      const branchCount = exported.posSettings?.stores.length || 0;
      onImported?.(
        `Exported full KSBM backup (${exported.staffProfiles?.length || 0} staff, ${branchCount} branch${branchCount === 1 ? '' : 'es'}, tunnels & integrations).`
      );
    } catch (err: any) {
      onError?.(err?.message || 'Failed to export KSBM backup JSON.');
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseMasterSettingsBackup(text);
      if (!parsed.valid) {
        onError?.(parsed.error || 'Could not parse backup JSON file.');
        return;
      }

      setImportBranchesAndTunnels(Boolean(parsed.posSettings));
      setSyncActiveBranchSqlToMaster(Boolean(parsed.posSettings?.stores.length));
      setSyncActiveBranchIdentityToMaster(Boolean(parsed.businessConfig));
      setImportStaffDirectory(Boolean(parsed.staffProfiles?.length));
      setImportBusinessAndIntegrations(Boolean(parsed.businessConfig));
      setPreview(parsed);
    } catch {
      onError?.('Failed to read the selected JSON file.');
    }
  };

  const handleConfirmImport = async () => {
    if (!preview) return;
    setImporting(true);
    try {
      const selection: MasterRestoreSelection = {
        importBranchesAndTunnels,
        syncActiveBranchSqlToMaster,
        syncActiveBranchIdentityToMaster,
        importStaffDirectory,
        importBusinessAndIntegrations,
      };
      const result = await applyMasterSettingsBackup(preview, selection, {
        businessConfig,
        importMasterStoreState,
      });
      setPreview(null);
      const notice =
        result.warnings.length > 0
          ? `${result.message} (${result.warnings[0]})`
          : result.message;
      onImported?.(notice);
    } catch (err: any) {
      onError?.(err?.message || 'Failed to import backup JSON.');
    } finally {
      setImporting(false);
    }
  };

  const modalMarkup = preview && preview.summary && (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="master-import-title"
    >
      <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-orange-600 text-white rounded-xl shadow-xs">
              <FileJson className="w-5 h-5" />
            </div>
            <div>
              <h3 id="master-import-title" className="text-sm font-bold text-slate-900">
                Preview &amp; Import Settings Backup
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
            onClick={() => setPreview(null)}
            disabled={importing}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg"
            aria-label="Close import preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {/* Quick Counts */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
              <span className="text-[10px] font-bold uppercase text-blue-700 block">
                Branches
              </span>
              <span className="text-lg font-black text-blue-950">
                {preview.summary.branchCount}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
              <span className="text-[10px] font-bold uppercase text-indigo-700 block">
                Tunnels
              </span>
              <span className="text-lg font-black text-indigo-950">
                {preview.summary.tunnelHostnames.length}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-orange-50 border border-orange-200">
              <span className="text-[10px] font-bold uppercase text-orange-700 block">
                Staff Profiles
              </span>
              <span className="text-lg font-black text-orange-950">
                {preview.summary.staffCount}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <span className="text-[10px] font-bold uppercase text-emerald-700 block">
                Config Profile
              </span>
              <span className="text-sm font-black text-emerald-950 block mt-0.5">
                {preview.summary.hasBusinessConfig ? 'Included' : 'Branch Only'}
              </span>
            </div>
          </div>

          {/* Detected Branches & Tunnels */}
          {preview.posSettings && preview.posSettings.stores.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Branches, Cloudflare Tunnels &amp; SQL Endpoints
              </p>
              <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                {preview.posSettings.stores.map((st) => (
                  <div
                    key={st.id}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Store className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span className="font-bold text-slate-900 truncate">{st.name}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 font-mono text-[10px] font-bold">
                          {st.code}
                        </span>
                        {st.isDefault && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-bold">
                            Default
                          </span>
                        )}
                      </div>
                      {st.address && (
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {st.address}
                        </p>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-700 sm:text-right shrink-0 space-y-0.5">
                      <div className="flex items-center sm:justify-end gap-1">
                        <Cloud className="w-3 h-3 text-indigo-500 shrink-0" />
                        <span>{st.cloudflared?.tunnelHostname || 'No tunnel host'}</span>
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

          {/* Detected Staff */}
          {preview.staffProfiles && preview.staffProfiles.length > 0 && (
            <div className="p-3 rounded-xl bg-orange-50/70 border border-orange-200 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-orange-950">
                <Users className="w-3.5 h-3.5 text-orange-600" />
                <span>Staff Profiles &amp; Permissions ({preview.staffProfiles.length})</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {preview.staffProfiles.map((member) => (
                  <span
                    key={member.id}
                    className="px-2 py-0.5 rounded-md bg-white border border-orange-200 text-slate-800 text-[11px] font-medium"
                  >
                    {member.name} · {member.role}
                  </span>
                ))}
              </div>
            </div>
          )}

          {preview.warnings.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-[11px]">
                {preview.warnings.map((w, idx) => (
                  <p key={idx}>{w}</p>
                ))}
              </div>
            </div>
          )}

          {/* What to Apply Checkboxes */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Choose Sections to Import
            </p>

            {preview.posSettings && (
              <>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={importBranchesAndTunnels}
                    onChange={(e) => setImportBranchesAndTunnels(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                  />
                  <div>
                    <span className="font-bold text-slate-900 block">
                      Import Store Branches, Cloudflare Tunnels &amp; POS SQL Settings
                    </span>
                    <span className="text-[11px] text-slate-600">
                      Restores {preview.summary.branchCount} branch profile(s), tunnel hostnames, SQL ports, and any supplier/department rules in POS &amp; Order Manager.
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer pl-5">
                  <input
                    type="checkbox"
                    checked={syncActiveBranchSqlToMaster}
                    disabled={!importBranchesAndTunnels}
                    onChange={(e) => setSyncActiveBranchSqlToMaster(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-orange-600 focus:ring-orange-500 disabled:opacity-50"
                  />
                  <div>
                    <span className="font-semibold text-slate-800 block">
                      Apply active branch SQL &amp; Tunnel host to KSBM Master POS Integration
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer pl-5">
                  <input
                    type="checkbox"
                    checked={syncActiveBranchIdentityToMaster}
                    disabled={!importBranchesAndTunnels}
                    onChange={(e) => setSyncActiveBranchIdentityToMaster(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-orange-600 focus:ring-orange-500 disabled:opacity-50"
                  />
                  <div>
                    <span className="font-semibold text-slate-800 block">
                      Update KSBM Master Store Identity (Name, Code, Address, Phone) from active branch
                    </span>
                  </div>
                </label>
              </>
            )}

            {preview.staffProfiles && preview.staffProfiles.length > 0 && (
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importStaffDirectory}
                  onChange={(e) => setImportStaffDirectory(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                />
                <div>
                  <span className="font-bold text-slate-900 block">
                    Import Staff Directory, 4-Digit PINs &amp; Module Permissions
                  </span>
                  <span className="text-[11px] text-slate-600">
                    Imports {preview.staffProfiles.length} staff member(s) into KSBM central PIN login.
                  </span>
                </div>
              </label>
            )}

            {preview.businessConfig && (
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importBusinessAndIntegrations}
                  onChange={(e) => setImportBusinessAndIntegrations(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                />
                <div>
                  <span className="font-bold text-slate-900 block">
                    Import KSBM Business Profile, Thresholds &amp; Integration Endpoints
                  </span>
                  <span className="text-[11px] text-slate-600">
                    Restores store info, temperature ranges, ATM thresholds, Jaalee/SMTP, Social, Pricematch, and Supabase URL.
                  </span>
                </div>
              </label>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setPreview(null)}
            disabled={importing}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmImport()}
            disabled={
              importing ||
              (!importBranchesAndTunnels &&
                !importStaffDirectory &&
                !importBusinessAndIntegrations)
            }
            className="px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{importing ? 'Importing Backup…' : 'Confirm & Import Settings'}</span>
          </button>
        </div>
      </div>
    </div>
  );

  if (compact) {
    return (
      <>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          className="hidden"
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            title="Import JSON backup (KSBM full backup, POS backup, or kwikorder-stores-backup JSON)"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Import JSON</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50"
            title="Export all staff, branches, Cloudflare tunnels, SQL & integration settings as JSON"
          >
            <Download className="w-3.5 h-3.5 text-orange-600" aria-hidden="true" />
            <span>{exporting ? 'Exporting…' : 'Export Full JSON'}</span>
          </button>
        </div>
        {modalMarkup}
      </>
    );
  }

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleFileChange}
        className="hidden"
      />

      {embedded ? (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-600 leading-relaxed">
              Import or export everything in one JSON file—including Staff PINs &amp; permissions, Store branches, Cloudflare Zero Trust tunnel info, IdealPOS SQL settings, and module integrations. Supports{' '}
              <code className="bg-slate-100 px-1 rounded text-slate-700">
                ksbm-full-backup-*.json
              </code>{' '}
              and{' '}
              <code className="bg-slate-100 px-1 rounded text-slate-700">
                kwikorder-stores-backup-*.json
              </code>
              .
            </p>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Import Settings JSON</span>
              </button>

              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleExport()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                <span>{exporting ? 'Exporting…' : 'Export Full Backup JSON'}</span>
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200/70 flex items-center gap-2 text-xs text-slate-600">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSensitiveCredentials}
                onChange={(e) => setIncludeSensitiveCredentials(e.target.checked)}
                className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
              />
              <span>
                Include Cloudflare tunnel tokens, SQL passwords, and webhook secrets in exported JSON
              </span>
            </label>
          </div>
        </div>
      ) : (
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
              <Archive className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Full Settings Backup &amp; JSON Import (Tunnels, Branches, Staff &amp; Integrations)
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Import or export everything in one JSON file—including Staff PINs &amp; permissions, Store branches, Cloudflare Zero Trust tunnel info, IdealPOS SQL settings, and module integrations. Directly supports{' '}
                <code className="bg-slate-100 px-1 rounded text-slate-700">
                  ksbm-full-backup-*.json
                </code>{' '}
                and{' '}
                <code className="bg-slate-100 px-1 rounded text-slate-700">
                  kwikorder-stores-backup-*.json
                </code>
                .
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold transition-colors"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Import Settings JSON</span>
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExport()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
              <span>{exporting ? 'Exporting…' : 'Export Full Backup JSON'}</span>
            </button>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-600">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeSensitiveCredentials}
              onChange={(e) => setIncludeSensitiveCredentials(e.target.checked)}
              className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
            />
            <span>
              Include Staff PINs, SQL passwords, and Cloudflare tunnel tokens when exporting
            </span>
          </label>
        </div>
      </section>
      )}

      {modalMarkup}
    </>
  );
}
