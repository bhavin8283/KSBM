import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  Image as ImageIcon,
  Moon,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { AU_TIMEZONE, formatISODateAU } from '../../../shared/formatters';
import type {
  ModulePermissions,
  NightQueuePost,
  NightQueueSnapshot,
  SocialServerStatus,
} from '../types';
import SocialPostMockupModal from './SocialPostMockupModal';

interface NightQueueApprovalViewProps {
  nightQueue: NightQueueSnapshot | null;
  serverStatus: SocialServerStatus | null;
  isRunning: boolean;
  storeName: string;
  socialHandle: string;
  logoUrl?: string;
  timeZone?: string;
  permissions: ModulePermissions;
  onRefresh: () => void | Promise<void>;
  onRunNow: (options?: { maxItems?: number; postId?: string }) => Promise<unknown>;
  onUpdatePost: (
    id: string,
    updates: Partial<
      Pick<
        NightQueuePost,
        | 'caption'
        | 'hashtags'
        | 'finalImageUrl'
        | 'platform'
        | 'status'
        | 'scheduledDate'
        | 'scheduledTime'
        | 'scheduledAt'
      >
    >
  ) => Promise<void>;
  onApproveAndPost: (id: string) => Promise<unknown>;
  onRegenerate: (id: string, runNow?: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onNavigateUpload?: () => void;
}

type FilterTab = 'pending_approval' | 'queued_for_ai' | 'scheduled' | 'all';

function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12:00 AM';
  if (h === 12) return '12:00 PM';
  return h < 12 ? `${h}:00 AM` : `${h - 12}:00 PM`;
}

export default function NightQueueApprovalView({
  nightQueue,
  serverStatus,
  isRunning,
  storeName,
  socialHandle,
  logoUrl,
  timeZone = AU_TIMEZONE,
  permissions,
  onRefresh,
  onRunNow,
  onUpdatePost,
  onApproveAndPost,
  onRegenerate,
  onDelete,
  onNavigateUpload,
}: NightQueueApprovalViewProps) {
  const [filter, setFilter] = useState<FilterTab>('pending_approval');
  const [draftEdits, setDraftEdits] = useState<
    Record<string, { caption: string; hashtagsText: string; platform: NightQueuePost['platform'] }>
  >({});
  const [scheduleOpenId, setScheduleOpenId] = useState<string | null>(null);
  const [scheduleDate, setScheduleDate] = useState(() => formatISODateAU(new Date(), timeZone));
  const [scheduleTime, setScheduleTime] = useState('10:00');
  const [previewPost, setPreviewPost] = useState<NightQueuePost | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const swapFileRef = useRef<HTMLInputElement>(null);
  const [swapTargetId, setSwapTargetId] = useState<string | null>(null);

  const items = nightQueue?.items || [];
  const counts = nightQueue?.counts || {
    queued: 0,
    processing: 0,
    pendingApproval: 0,
    scheduled: 0,
    published: 0,
    failed: 0,
  };
  const cfg = nightQueue?.config;
  const isDryRun = serverStatus?.mode !== 'live';

  const getEdit = (item: NightQueuePost) =>
    draftEdits[item.id] ?? {
      caption: item.caption || '',
      hashtagsText: (item.hashtags || []).join(' '),
      platform: item.platform,
    };

  const setEdit = (
    item: NightQueuePost,
    patch: Partial<{ caption: string; hashtagsText: string; platform: NightQueuePost['platform'] }>
  ) => {
    const current = getEdit(item);
    setDraftEdits((prev) => ({
      ...prev,
      [item.id]: { ...current, ...patch },
    }));
  };

  const filteredItems = items.filter((item) => {
    if (filter === 'pending_approval') return item.status === 'pending_approval';
    if (filter === 'queued_for_ai')
      return item.status === 'queued_for_ai' || item.status === 'processing' || item.status === 'failed';
    if (filter === 'scheduled')
      return item.status === 'scheduled' || item.status === 'published' || item.status === 'dry_run_posted';
    return true;
  });

  const handleSaveDraft = async (item: NightQueuePost) => {
    const edit = getEdit(item);
    const hashtags = edit.hashtagsText
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith('#') ? t : `#${t}`));
    setBusyId(item.id);
    try {
      await onUpdatePost(item.id, {
        caption: edit.caption,
        hashtags,
        platform: edit.platform,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveNow = async (item: NightQueuePost) => {
    // Save any pending edits first before approving
    if (draftEdits[item.id]) {
      await handleSaveDraft(item);
    }
    setBusyId(item.id);
    try {
      await onApproveAndPost(item.id);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmSchedule = async (item: NightQueuePost) => {
    if (!scheduleDate) return;
    setBusyId(item.id);
    try {
      const edit = getEdit(item);
      const hashtags = edit.hashtagsText
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t : `#${t}`));
      await onUpdatePost(item.id, {
        caption: edit.caption,
        hashtags,
        platform: edit.platform,
        status: 'scheduled',
        scheduledDate: scheduleDate,
        scheduledTime: scheduleTime,
        scheduledAt: `${scheduleDate}T${scheduleTime}:00`,
      });
      setScheduleOpenId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleSwapImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = swapTargetId;
    e.target.value = '';
    if (!file || !targetId) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        setBusyId(targetId);
        try {
          await onUpdatePost(targetId, { finalImageUrl: reader.result });
        } finally {
          setBusyId(null);
          setSwapTargetId(null);
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const statusBadge = (status: NightQueuePost['status']) => {
    switch (status) {
      case 'queued_for_ai':
        return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
      case 'processing':
        return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35';
      case 'pending_approval':
        return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35';
      case 'scheduled':
        return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
      case 'published':
        return 'bg-emerald-600/20 text-emerald-200 border-emerald-500/40';
      case 'dry_run_posted':
        return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
      case 'failed':
        return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
    }
  };

  const statusLabel = (status: NightQueuePost['status']) => {
    switch (status) {
      case 'queued_for_ai':
        return 'Waiting for Night AI';
      case 'processing':
        return 'Generating Now...';
      case 'pending_approval':
        return 'Pending Approval';
      case 'scheduled':
        return 'Scheduled';
      case 'published':
        return 'Published Live';
      case 'dry_run_posted':
        return 'Dry Run Preview Posted';
      case 'failed':
        return 'Failed (Max Retries)';
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <input
        ref={swapFileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={handleSwapImageChange}
      />

      {/* Top Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-xl">
        <div className="flex items-start gap-3">
          <div className="p-3 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
            <Moon className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-md font-bold text-white flex flex-wrap items-center gap-2">
              Night Queue &amp; Approval Queue
              {counts.queued > 0 && (
                <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10px] font-bold">
                  {counts.queued} Waiting for AI Generation
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Off-peak window:{' '}
              <span className="text-slate-200 font-semibold">
                {formatHourLabel(cfg?.startHour ?? 23)} – {formatHourLabel(cfg?.endHour ?? 4)} AEST
              </span>{' '}
              ({cfg?.timezone || 'Australia/Brisbane'}) ·{' '}
              <span className={nightQueue?.withinWindow ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
                {nightQueue?.withinWindow ? 'Window Active Now' : 'Outside Night Window'}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            disabled={isRunning || counts.queued === 0}
            onClick={() => void onRunNow({ maxItems: 5 })}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {isRunning ? 'Processing Queue...' : `Run Queue Now (${counts.queued})`}
          </button>
        </div>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
        {[
          { label: 'Pending Approval', value: counts.pendingApproval, color: 'text-indigo-300' },
          { label: 'Waiting for AI', value: counts.queued, color: 'text-amber-300' },
          { label: 'Scheduled', value: counts.scheduled, color: 'text-emerald-300' },
          { label: 'Posted / Dry Run', value: counts.published, color: 'text-sky-300' },
          { label: 'Failed', value: counts.failed, color: 'text-rose-300' },
        ].map((stat) => (
          <div
            key={stat.label}
            className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex flex-col gap-0.5"
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              {stat.label}
            </span>
            <span className={`text-xl font-black ${stat.color}`}>{stat.value}</span>
          </div>
        ))}
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 bg-slate-900/70 border border-slate-800 p-1.5 rounded-2xl w-fit">
        {(
          [
            { id: 'pending_approval', label: `Pending Approval (${counts.pendingApproval})` },
            { id: 'queued_for_ai', label: `Waiting / Retrying (${counts.queued + counts.processing + counts.failed})` },
            { id: 'scheduled', label: `Scheduled & Posted (${counts.scheduled + counts.published})` },
            { id: 'all', label: `All (${items.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              filter === tab.id
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Cards */}
      {filteredItems.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-12 text-center space-y-3">
          <Sparkles className="w-8 h-8 text-slate-600 mx-auto" />
          <p className="text-sm font-bold text-slate-300">No posts in this queue view yet</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Upload a product photo in Product Studio and click{' '}
            <span className="text-amber-300 font-semibold">Generate Later (Night Queue)</span> to
            have AI build the image, caption, and hashtags off-peak.
          </p>
          {onNavigateUpload && (
            <button
              type="button"
              onClick={onNavigateUpload}
              className="mt-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer"
            >
              Go to Product Studio
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {filteredItems.map((item) => {
            const edit = getEdit(item);
            const displayImage = item.finalImageUrl || item.rawImageUrl;
            const isPendingApproval = item.status === 'pending_approval';
            const isQueuedOrFailed =
              item.status === 'queued_for_ai' || item.status === 'failed' || item.status === 'processing';
            const isBusy = busyId === item.id || isRunning;

            return (
              <div
                key={item.id}
                className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-5 shadow-xl flex flex-col gap-4"
              >
                {/* Card Header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-white truncate">
                      {item.brand ? `${item.brand} — ` : ''}
                      {item.productName}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-slate-400">
                      <span>{item.category}</span>
                      {item.price && (
                        <>
                          <span>·</span>
                          <span className="text-amber-300 font-bold">{item.price}</span>
                        </>
                      )}
                      {item.providerUsed && (
                        <>
                          <span>·</span>
                          <span className="text-cyan-300 font-semibold">
                            BG:{' '}
                            {item.providerUsed === 'cloudflare'
                              ? 'Cloudflare flux-1-schnell'
                              : item.providerUsed === 'ai-horde'
                                ? 'AI Horde Community'
                                : 'Local Gradient'}
                          </span>
                        </>
                      )}
                      {item.useLogo && (
                        <>
                          <span>·</span>
                          <span className="text-emerald-300 font-semibold">Logo ON</span>
                        </>
                      )}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${statusBadge(item.status)}`}
                  >
                    {statusLabel(item.status)}
                  </span>
                </div>

                {/* Error Alert if Retrying/Failed */}
                {item.lastError && (
                  <div className="p-2.5 rounded-xl bg-rose-950/50 border border-rose-500/30 text-[11px] text-rose-200 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">
                        Retry {item.retryCount}/{item.maxRetries}:
                      </span>{' '}
                      {item.lastError}
                    </div>
                  </div>
                )}

                {/* Media + Details */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                  <div className="sm:col-span-5 space-y-2">
                    <div className="aspect-square rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 relative">
                      {displayImage ? (
                        <img
                          src={displayImage}
                          alt={item.productName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-600">
                          <ImageIcon className="w-8 h-8" />
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewPost(item)}
                        className="flex-1 px-2.5 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Preview FB &amp; IG
                      </button>
                      {isPendingApproval && permissions.canEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setSwapTargetId(item.id);
                            swapFileRef.current?.click();
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          title="Swap post image"
                        >
                          <UploadCloud className="w-3.5 h-3.5" />
                          Swap
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="sm:col-span-7 space-y-2.5 text-xs">
                    {isPendingApproval || item.status === 'scheduled' ? (
                      <>
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                            Caption
                          </label>
                          <textarea
                            rows={4}
                            value={edit.caption}
                            onChange={(e) => setEdit(item, { caption: e.target.value })}
                            className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-slate-200 text-[11px] leading-relaxed focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                            Hashtags
                          </label>
                          <input
                            type="text"
                            value={edit.hashtagsText}
                            onChange={(e) => setEdit(item, { hashtagsText: e.target.value })}
                            placeholder="#KwikStop #HermitPark #Townsville"
                            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-sky-300 text-[11px] focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <select
                            value={edit.platform}
                            onChange={(e) =>
                              setEdit(item, { platform: e.target.value as NightQueuePost['platform'] })
                            }
                            className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-[11px] font-bold text-slate-200"
                          >
                            <option value="Both">Facebook &amp; Instagram</option>
                            <option value="Facebook">Facebook Only</option>
                            <option value="Instagram">Instagram Only</option>
                          </select>
                          {draftEdits[item.id] && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSaveDraft(item)}
                              className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-emerald-300 cursor-pointer"
                            >
                              Save Edits
                            </button>
                          )}
                        </div>
                        {item.scheduledDate && item.status === 'scheduled' && (
                          <div className="px-3 py-2 rounded-xl bg-emerald-950/40 border border-emerald-500/30 text-[11px] text-emerald-200 flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                            Scheduled for {item.scheduledDate} at {item.scheduledTime || '10:00'} ({item.platform})
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="space-y-2 text-[11px] text-slate-300 bg-slate-950/70 border border-slate-800 rounded-2xl p-3">
                        <div className="flex items-center gap-1.5 text-amber-300 font-bold">
                          <Clock className="w-3.5 h-3.5" />
                          Waiting for Off-Peak AI Generation
                        </div>
                        {item.brand && (
                          <div>
                            <span className="text-slate-500">Brand:</span> {item.brand}
                          </div>
                        )}
                        {item.flavor && (
                          <div>
                            <span className="text-slate-500">Flavour:</span> {item.flavor}
                          </div>
                        )}
                        {item.price && (
                          <div>
                            <span className="text-slate-500">Price / Deal:</span> {item.price}
                          </div>
                        )}
                        {item.promoMessage && (
                          <div>
                            <span className="text-slate-500">Promo:</span> {item.promoMessage}
                          </div>
                        )}
                        <div>
                          <span className="text-slate-500">Platform:</span> {item.platform}
                        </div>
                        <div>
                          <span className="text-slate-500">Retries:</span> {item.retryCount} / {item.maxRetries}
                        </div>
                        {item.autoTimingReason && (
                          <div className="pt-1 border-t border-slate-800/80 text-[10px] text-indigo-300">
                            <span className="font-bold">Auto-Timing:</span> {item.autoTimingReason}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Inline Schedule Picker */}
                {scheduleOpenId === item.id && (
                  <div className="p-3 rounded-2xl bg-slate-950 border border-emerald-500/30 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-end gap-2">
                      <div>
                        <label className="block text-[9px] font-bold uppercase text-slate-400 mb-1">
                          Date
                        </label>
                        <input
                          type="date"
                          value={scheduleDate}
                          onChange={(e) => setScheduleDate(e.target.value)}
                          className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-200 text-[11px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-bold uppercase text-slate-400 mb-1">
                          Time
                        </label>
                        <input
                          type="time"
                          value={scheduleTime}
                          onChange={(e) => setScheduleTime(e.target.value)}
                          className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-200 text-[11px]"
                        />
                      </div>
                      {nightQueue?.autoTiming && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!nightQueue?.autoTiming) return;
                            setScheduleDate(nightQueue.autoTiming.recommendedDate);
                            setScheduleTime(nightQueue.autoTiming.recommendedTime);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Sparkles className="w-3 h-3" />
                          Pick Best Time
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleConfirmSchedule(item)}
                        className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Confirm Schedule
                      </button>
                      <button
                        type="button"
                        onClick={() => setScheduleOpenId(null)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-[11px] font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                    {nightQueue?.autoTiming && (
                      <p className="text-[10px] text-indigo-300/90">
                        Recommended: <span className="font-bold">{nightQueue.autoTiming.recommendedLabel}</span> —{' '}
                        {nightQueue.autoTiming.reason}
                      </p>
                    )}
                  </div>
                )}

                {/* Action Bar */}
                <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {isPendingApproval && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApproveNow(item)}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer"
                          title={
                            isDryRun
                              ? 'Dry Run Mode: marks post as Dry Run Preview Posted without calling live Meta API'
                              : 'Publish live immediately via Meta Graph API'
                          }
                        >
                          <Send className="w-3.5 h-3.5" />
                          {isDryRun ? 'Approve & Post (Dry Run)' : 'Approve & Post Now'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (scheduleOpenId === item.id) {
                              setScheduleOpenId(null);
                              return;
                            }
                            if (item.scheduledDate) setScheduleDate(item.scheduledDate);
                            else if (nightQueue?.autoTiming?.recommendedDate)
                              setScheduleDate(nightQueue.autoTiming.recommendedDate);
                            if (item.scheduledTime) setScheduleTime(item.scheduledTime);
                            else if (nightQueue?.autoTiming?.recommendedTime)
                              setScheduleTime(nightQueue.autoTiming.recommendedTime);
                            setScheduleOpenId(item.id);
                          }}
                          className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          Approve &amp; Schedule
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void onRegenerate(item.id, false)}
                          className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          title="Push back into Night Queue for regeneration"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Regenerate
                        </button>
                      </>
                    )}

                    {isQueuedOrFailed && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            item.status === 'failed'
                              ? void onRegenerate(item.id, true)
                              : void onRunNow({ postId: item.id, maxItems: 1 })
                          }
                          className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          {item.status === 'failed' ? 'Retry Now' : 'Generate Now'}
                        </button>
                        {item.status === 'failed' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void onRegenerate(item.id, false)}
                            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-bold cursor-pointer"
                          >
                            Re-Queue for Night
                          </button>
                        )}
                      </>
                    )}

                    {(item.status === 'scheduled' ||
                      item.status === 'published' ||
                      item.status === 'dry_run_posted') && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onRegenerate(item.id, false)}
                        className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Regenerate
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onDelete(item.id)}
                    aria-label="Delete queued post"
                    className="p-2 rounded-xl bg-slate-800/70 hover:bg-rose-950 text-rose-400 border border-slate-800 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Recent Night Queue Audit Trail */}
      {nightQueue && nightQueue.auditTrail.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
          <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
            Recent Night Queue Audit Log
          </h3>
          <div className="space-y-1.5 max-h-40 overflow-y-auto text-[11px]">
            {nightQueue.auditTrail.slice(0, 8).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800/70"
              >
                <div className="min-w-0">
                  <span className="font-bold text-indigo-300 mr-2">{entry.action}</span>
                  <span className="text-slate-400">{entry.details}</span>
                </div>
                <span className="text-[10px] text-slate-500 font-mono shrink-0">
                  {new Date(entry.timestamp).toLocaleString('en-AU', { timeZone })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <SocialPostMockupModal
        isOpen={Boolean(previewPost)}
        onClose={() => setPreviewPost(null)}
        storeName={storeName}
        socialHandle={socialHandle}
        logoUrl={previewPost?.useLogo ? logoUrl || previewPost?.logoUrl : undefined}
        caption={
          previewPost
            ? draftEdits[previewPost.id]?.caption ?? previewPost.caption
            : ''
        }
        hashtags={
          previewPost
            ? (draftEdits[previewPost.id]?.hashtagsText ?? (previewPost.hashtags || []).join(' '))
                .split(/\s+/)
                .filter(Boolean)
            : []
        }
        imageUrl={previewPost ? previewPost.finalImageUrl || previewPost.rawImageUrl : ''}
        initialTab="both"
        isDryRun={isDryRun}
      />
    </div>
  );
}
