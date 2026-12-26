import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Database,
  ExternalLink,
  History,
  Loader2,
  RefreshCw,
  Save,
  XCircle,
} from 'lucide-react';
import type { ScrapeRunRecord, ScrapeScheduleConfig, SptSyncMode } from '../types';
import { formatIsoTimestampForDisplay, SPT_TABLES } from '../services/sptSupabase';

interface ScrapeHistoryPanelProps {
  syncMode: SptSyncMode;
  syncError?: string | null;
  scrapeRuns: ScrapeRunRecord[];
  scrapeSchedule: ScrapeScheduleConfig | null;
  isRefreshing: boolean;
  onRefresh: () => void;
  canEditSchedule: boolean;
  onSaveSchedule: (schedule: ScrapeScheduleConfig) => Promise<{ ok: boolean; error?: string }>;
}

function getStatusBadge(status: string): { label: string; className: string; icon: React.ReactNode } {
  const s = (status || '').toLowerCase();
  if (s === 'success' || s === 'succeeded' || s === 'completed' || s === 'ok') {
    return {
      label: status,
      className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      icon: <CheckCircle2 className="h-3 w-3 text-emerald-600" />,
    };
  }
  if (s === 'failed' || s === 'error' || s === 'cancelled') {
    return {
      label: status,
      className: 'bg-rose-50 text-rose-800 border-rose-200',
      icon: <XCircle className="h-3 w-3 text-rose-600" />,
    };
  }
  if (s === 'running' || s === 'in_progress') {
    return {
      label: status,
      className: 'bg-blue-50 text-blue-800 border-blue-200',
      icon: <Loader2 className="h-3 w-3 text-blue-600 animate-spin" />,
    };
  }
  return {
    label: status || 'queued',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: <Clock className="h-3 w-3 text-amber-600" />,
  };
}

function summarizeSuppliers(suppliers: Record<string, unknown>): string {
  if (!suppliers || typeof suppliers !== 'object') return '—';
  const entries = Object.entries(suppliers);
  if (entries.length === 0) return '—';
  return entries
    .map(([name, detail]) => {
      if (detail && typeof detail === 'object') {
        const d = detail as Record<string, unknown>;
        const state = d.status ?? d.state ?? (d.ok === true ? 'ok' : d.ok === false ? 'failed' : '');
        const count = d.count ?? d.items ?? d.updated ?? d.rows;
        const parts = [String(name)];
        if (state) parts.push(String(state));
        if (count !== undefined && count !== null) parts.push(`(${String(count)})`);
        return parts.join(' ');
      }
      return `${name}: ${String(detail)}`;
    })
    .join(' · ');
}

function formatDuration(startedAt: string | null, finishedAt: string | null): string {
  if (!startedAt || !finishedAt) return '—';
  const start = new Date(startedAt).getTime();
  const end = new Date(finishedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '—';
  const totalSec = Math.round((end - start) / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

export const ScrapeHistoryPanel: React.FC<ScrapeHistoryPanelProps> = ({
  syncMode,
  syncError,
  scrapeRuns,
  scrapeSchedule,
  isRefreshing,
  onRefresh,
  canEditSchedule,
  onSaveSchedule,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'failed' | 'queued'>('all');
  const [draftEnabled, setDraftEnabled] = useState<boolean>(scrapeSchedule?.enabled ?? false);
  const [draftTime, setDraftTime] = useState<string>(
    (scrapeSchedule?.local_time || '04:00:00').slice(0, 5)
  );
  const [draftTimesText, setDraftTimesText] = useState<string>(
    Array.isArray(scrapeSchedule?.local_times)
      ? scrapeSchedule.local_times.map((t) => String(t).slice(0, 5)).join(', ')
      : ''
  );
  const [draftTimezone, setDraftTimezone] = useState<string>(
    scrapeSchedule?.timezone || 'Australia/Brisbane'
  );
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleNotice, setScheduleNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!scrapeSchedule) return;
    setDraftEnabled(Boolean(scrapeSchedule.enabled));
    setDraftTime((scrapeSchedule.local_time || '04:00:00').slice(0, 5));
    setDraftTimesText(
      Array.isArray(scrapeSchedule.local_times)
        ? scrapeSchedule.local_times.map((t) => String(t).slice(0, 5)).join(', ')
        : ''
    );
    setDraftTimezone(scrapeSchedule.timezone || 'Australia/Brisbane');
  }, [scrapeSchedule]);

  const filteredRuns = useMemo(() => {
    if (statusFilter === 'all') return scrapeRuns;
    return scrapeRuns.filter((r) => {
      const s = (r.status || '').toLowerCase();
      if (statusFilter === 'success') return /success|complete|ok/.test(s);
      if (statusFilter === 'failed') return /fail|error|cancel/.test(s);
      return /queue|run|progress|wait/.test(s);
    });
  }, [scrapeRuns, statusFilter]);

  const handleSave = async () => {
    setSavingSchedule(true);
    setScheduleNotice(null);
    const parsedTimes = draftTimesText
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(s))
      .map((s) => (s.length === 5 ? `${s}:00` : s.padStart(8, '0')));

    const payload: ScrapeScheduleConfig = {
      id: scrapeSchedule?.id ?? 1,
      enabled: draftEnabled,
      local_time: draftTime.length === 5 ? `${draftTime}:00` : draftTime,
      local_times: parsedTimes.length > 0 ? parsedTimes : null,
      timezone: draftTimezone.trim() || 'Australia/Brisbane',
      updated_at: new Date().toISOString(),
    };

    const res = await onSaveSchedule(payload);
    setSavingSchedule(false);
    setScheduleNotice(
      res.ok
        ? { type: 'success', text: `Saved schedule to ${SPT_TABLES.schedule}.` }
        : { type: 'error', text: res.error || 'Failed to save schedule.' }
    );
  };

  const successCount = useMemo(
    () => scrapeRuns.filter((r) => /success|complete|ok/i.test(r.status)).length,
    [scrapeRuns]
  );
  const failedCount = useMemo(
    () => scrapeRuns.filter((r) => /fail|error|cancel/i.test(r.status)).length,
    [scrapeRuns]
  );

  return (
    <div className="space-y-6">
      {/* Schedule Configuration Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="flex items-start gap-2.5">
            <CalendarClock className="h-5 w-5 text-slate-900 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-base font-bold text-slate-900">Automated Scrape Schedule</h3>
              <p className="text-xs text-slate-500">
                Reads and updates isolated dev table{' '}
                <code className="font-mono text-[11px] bg-slate-100 px-1 py-0.5 rounded">
                  {SPT_TABLES.schedule}
                </code>{' '}
                (original production schedule is untouched).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing || syncMode !== 'supabase'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh from Supabase</span>
          </button>
        </div>

        {syncMode !== 'supabase' ? (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                {syncMode === 'connecting'
                  ? 'Connecting to Supabase spt_* tables...'
                  : 'Supabase is not connected yet'}
              </p>
              <p className="mt-0.5 text-amber-800">
                {syncError ||
                  'Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Settings → Secrets to load live scrape runs and schedule.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftEnabled}
                  disabled={!canEditSchedule}
                  onChange={(e) => setDraftEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span>{draftEnabled ? 'Schedule Enabled' : 'Schedule Paused'}</span>
              </label>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Primary Run Time
                </label>
                <input
                  type="time"
                  value={draftTime}
                  disabled={!canEditSchedule}
                  onChange={(e) => setDraftTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Extra Times (comma-separated)
                </label>
                <input
                  type="text"
                  value={draftTimesText}
                  disabled={!canEditSchedule}
                  onChange={(e) => setDraftTimesText(e.target.value)}
                  placeholder="e.g. 04:00, 14:00"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Timezone
                </label>
                <input
                  type="text"
                  value={draftTimezone}
                  disabled={!canEditSchedule}
                  onChange={(e) => setDraftTimezone(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] text-slate-500">
                Last updated:{' '}
                <span className="font-mono font-semibold text-slate-700">
                  {formatIsoTimestampForDisplay(scrapeSchedule?.updated_at) || '—'}
                </span>
              </div>

              {canEditSchedule && (
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={savingSchedule}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white transition cursor-pointer"
                >
                  {savingSchedule ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>Save Schedule</span>
                </button>
              )}
            </div>

            {scheduleNotice && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  scheduleNotice.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                {scheduleNotice.text}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scrape Run History Table */}
      <div className="rounded-xl border border-slate-200/80 bg-white shadow-xs overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <History className="h-5 w-5 text-slate-900" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Recent Scrape Runs ({scrapeRuns.length})
              </h3>
              <p className="text-xs text-slate-500">
                Latest runs loaded from{' '}
                <code className="font-mono text-[11px] bg-slate-100 px-1 py-0.5 rounded">
                  {SPT_TABLES.runs}
                </code>
                {scrapeRuns.length > 0 && (
                  <>
                    {' '}
                    · {successCount} succeeded · {failedCount} failed
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 p-1">
            {(['all', 'success', 'failed', 'queued'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-bold capitalize transition cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Created</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Source</th>
                <th className="py-3 px-4">Duration</th>
                <th className="py-3 px-4">Suppliers</th>
                <th className="py-3 px-4">Message</th>
                <th className="py-3 px-4 text-right">Workflow</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredRuns.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center text-slate-500">
                    <div className="inline-flex flex-col items-center gap-1.5">
                      <Database className="h-5 w-5 text-slate-300" />
                      <span>
                        {syncMode === 'supabase'
                          ? 'No scrape runs match this filter.'
                          : 'Connect Supabase to view scrape run history.'}
                      </span>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRuns.map((run) => {
                  const badge = getStatusBadge(run.status);
                  return (
                    <tr key={run.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                        {formatIsoTimestampForDisplay(run.created_at) || '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold capitalize ${badge.className}`}
                        >
                          {badge.icon}
                          <span>{badge.label}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-700 capitalize whitespace-nowrap">
                        {run.source}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {formatDuration(run.started_at, run.finished_at)}
                      </td>
                      <td className="py-3 px-4 text-[11px] text-slate-600 max-w-xs truncate">
                        {summarizeSuppliers(run.suppliers)}
                      </td>
                      <td className="py-3 px-4 text-slate-700 max-w-sm">
                        <span className="line-clamp-2">{run.message || '—'}</span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {run.workflow_url ? (
                          <a
                            href={run.workflow_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline"
                          >
                            <span>View</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
