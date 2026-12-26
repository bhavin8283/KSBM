import { useEffect, useRef, useState } from 'react';
import { Cloud, CloudOff, RefreshCw } from 'lucide-react';
import { retryCloudSync, useCloudSyncStatus } from '../shared/supabaseSync';

interface CloudSyncBadgeProps {
  compact?: boolean;
}

export function CloudSyncBadge({ compact = false }: CloudSyncBadgeProps) {
  const sync = useCloudSyncStatus();
  const [open, setOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const toneClasses =
    sync.status === 'synced'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100/70'
      : sync.status === 'syncing'
        ? 'bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100/70'
        : sync.status === 'offline'
          ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100/70'
          : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200/70';

  const Icon =
    sync.status === 'syncing' || retrying
      ? RefreshCw
      : sync.status === 'synced'
        ? Cloud
        : CloudOff;

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await retryCloudSync();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div ref={wrapperRef} className="relative inline-flex shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title={
          sync.lastError
            ? `${sync.label}: ${sync.lastError}`
            : sync.lastSyncedAt
              ? `${sync.label} · Last synced ${new Date(sync.lastSyncedAt).toLocaleTimeString()}`
              : sync.label
        }
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${toneClasses}`}
      >
        <Icon
          className={`w-3.5 h-3.5 shrink-0 ${
            sync.status === 'syncing' || retrying ? 'animate-spin' : ''
          }`}
          aria-hidden="true"
        />
        <span className={compact ? 'hidden md:inline' : ''}>{sync.label}</span>
        {sync.pendingCount > 0 && (
          <span className="font-mono tabular-nums text-[11px] opacity-80">
            ({sync.pendingCount})
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-72 rounded-xl bg-white border border-slate-200 shadow-xl p-3.5 z-50 text-left space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900">Supabase Cloud Sync</span>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                sync.status === 'synced'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : sync.status === 'offline'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-slate-100 border-slate-200 text-slate-700'
              }`}
            >
              {sync.label}
            </span>
          </div>

          <p className="text-[11px] text-slate-600 leading-relaxed">
            {sync.status === 'synced' &&
              (sync.lastSyncedAt
                ? `Last synced ${new Date(sync.lastSyncedAt).toLocaleTimeString('en-AU')}.`
                : 'Connected to Supabase realtime sync.')}
            {sync.status === 'syncing' && 'Syncing store & module records with Supabase...'}
            {sync.status === 'not_configured' &&
              'Supabase environment keys (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) are missing.'}
            {sync.status === 'offline' &&
              (sync.lastError
                ? `Sync error: ${sync.lastError}`
                : typeof navigator !== 'undefined' && !navigator.onLine
                  ? 'Browser reports no network connection.'
                  : 'Unable to reach Supabase right now. Changes stay saved locally.')}
          </p>

          <button
            type="button"
            disabled={retrying || sync.status === 'syncing'}
            onClick={() => void handleRetry()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`w-3 h-3 ${retrying ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{retrying ? 'Syncing...' : 'Retry Cloud Sync'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
