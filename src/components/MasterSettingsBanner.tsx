import { ExternalLink, Lock, ShieldCheck } from 'lucide-react';

export interface MasterSettingPill {
  label: string;
  value: string;
  tone?: 'emerald' | 'amber' | 'slate' | 'blue';
}

interface MasterSettingsBannerProps {
  title?: string;
  description?: string;
  statusPills: MasterSettingPill[];
  onOpenMasterSettings?: () => void;
  canOpenMasterSettings?: boolean;
  variant?: 'light' | 'dark';
  compact?: boolean;
}

const LIGHT_TONES: Record<NonNullable<MasterSettingPill['tone']>, string> = {
  emerald: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  amber: 'bg-amber-50 border-amber-200 text-amber-800',
  blue: 'bg-blue-50 border-blue-200 text-blue-800',
  slate: 'bg-slate-100 border-slate-200 text-slate-700',
};

const DARK_TONES: Record<NonNullable<MasterSettingPill['tone']>, string> = {
  emerald: 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300',
  amber: 'bg-amber-950/60 border-amber-700/60 text-amber-300',
  blue: 'bg-blue-950/60 border-blue-700/60 text-blue-300',
  slate: 'bg-zinc-800 border-zinc-700 text-zinc-200',
};

export function MasterSettingsBanner({
  title = 'Centralized in Store & Staff Master Settings',
  description = 'Store identity, endpoints, credentials, regional formatting, and theme controls are managed in one place to prevent conflicts.',
  statusPills,
  onOpenMasterSettings,
  canOpenMasterSettings = false,
  variant = 'light',
  compact = false,
}: MasterSettingsBannerProps) {
  const isDark = variant === 'dark';
  const toneMap = isDark ? DARK_TONES : LIGHT_TONES;

  return (
    <div
      className={`rounded-xl border ${
        compact ? 'p-3.5' : 'p-4'
      } flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 ${
        isDark
          ? 'bg-zinc-900/90 border-zinc-800 text-zinc-100'
          : 'bg-slate-50 border-slate-200 text-slate-900'
      }`}
    >
      <div className="space-y-2 min-w-0">
        <div className="flex items-start gap-2.5">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
              isDark ? 'bg-blue-500/15 text-blue-400' : 'bg-blue-100 text-blue-700'
            }`}
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h4
              className={`text-xs font-bold uppercase tracking-wider ${
                isDark ? 'text-zinc-100' : 'text-slate-900'
              }`}
            >
              {title}
            </h4>
            {!compact && (
              <p
                className={`text-xs mt-0.5 leading-relaxed ${
                  isDark ? 'text-zinc-400' : 'text-slate-600'
                }`}
              >
                {description}
              </p>
            )}
          </div>
        </div>

        {statusPills.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pl-0 sm:pl-10">
            {statusPills.map((pill) => (
              <span
                key={`${pill.label}-${pill.value}`}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium ${
                  toneMap[pill.tone ?? 'slate']
                }`}
              >
                <span className="opacity-75">{pill.label}:</span>
                <span className="font-semibold">{pill.value}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="shrink-0 flex items-center gap-2 pl-0 sm:pl-10 lg:pl-0">
        {canOpenMasterSettings && onOpenMasterSettings ? (
          <button
            type="button"
            onClick={onOpenMasterSettings}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              isDark
                ? 'bg-blue-600 hover:bg-blue-500 text-white'
                : 'bg-slate-900 hover:bg-slate-800 text-white'
            }`}
          >
            <span>Edit in Master Settings</span>
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        ) : (
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-medium whitespace-nowrap ${
              isDark
                ? 'bg-zinc-950 border-zinc-800 text-zinc-400'
                : 'bg-white border-slate-200 text-slate-500'
            }`}
          >
            <Lock className="w-3 h-3" aria-hidden="true" />
            <span>Admin access required to edit Master Settings</span>
          </span>
        )}
      </div>
    </div>
  );
}
