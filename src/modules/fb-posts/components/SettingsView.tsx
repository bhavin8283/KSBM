import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Building,
  Check,
  Copy,
  Database,
  Edit3,
  Facebook,
  FileText,
  Image as ImageIcon,
  Instagram,
  Lock,
  Moon,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { MasterSettingsBanner } from '../../../components/MasterSettingsBanner';
import type { StoreSocialApiClient } from '../services/storeSocialApi';
import type {
  BusinessConfig,
  ImageProviderPreference,
  LogoWatermarkConfig,
  ModulePermissions,
  NightQueueConfig,
  NightQueueSnapshot,
  Settings,
  SocialServerStatus,
  Template,
  WatermarkCorner,
} from '../types';
import { sanitizeHashtagContent } from '../utils/mediaUtils';

interface SettingsViewProps {
  api: StoreSocialApiClient;
  settings: Settings;
  serverStatus: SocialServerStatus | null;
  onRefreshServerStatus: () => void | Promise<void>;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
  businessConfig: BusinessConfig;
  permissions: ModulePermissions;
  onUpdateSettings: (updates: Partial<Settings>) => void;
  templates: Template[];
  onCreateTemplate: (
    type: 'content' | 'hashtag',
    title: string,
    content: string,
    alwaysUseAutomated?: boolean
  ) => void;
  onUpdateTemplate?: (templateId: string, updates: Partial<Template>) => void;
  onDeleteTemplate: (templateId: string) => void;
  onOpenMasterSettings?: () => void;
  canOpenMasterSettings?: boolean;
  nightQueue?: NightQueueSnapshot | null;
  isRunningNightQueue?: boolean;
  onUpdateNightQueueConfig?: (updates: Partial<NightQueueConfig>) => Promise<void>;
  onRunNightQueueNow?: (options?: { maxItems?: number }) => Promise<unknown>;
}

const DEFAULT_PROVIDERS: ImageProviderPreference[] = [
  { key: 'cloudflare', label: 'Cloudflare Workers AI (flux-1-schnell)', enabled: true, priority: 1 },
  { key: 'ai-horde', label: 'AI Horde (Free Community Overnight Provider)', enabled: false, priority: 2 },
  { key: 'pollinations', label: 'Pollinations.ai (Optional Key / Free)', enabled: true, priority: 3 },
  { key: 'gemini', label: 'Gemini Image Generation (Optional Paid)', enabled: false, priority: 4 },
  { key: 'local', label: 'Local Studio Gradient Canvas (Zero API)', enabled: true, priority: 5 },
];

const DEFAULT_WATERMARK: LogoWatermarkConfig = {
  enabled: true,
  logoUrl: '',
  corner: 'BR',
  sizePercent: 18,
  opacity: 0.9,
};

const SUPABASE_SOCIAL_SQL = `-- Run in your EXISTING KSBM Supabase SQL Editor (isolated social_* tables only)
create table if not exists public.social_posts (
  id text primary key,
  product_id text,
  platform text not null,
  caption text,
  hashtags text[] default '{}',
  image_url text,
  status text not null default 'draft',
  fb_post_id text,
  ig_media_id text,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

-- Off-peak Night Queue fields (safe to re-run)
alter table public.social_posts add column if not exists raw_image_url text;
alter table public.social_posts add column if not exists brand text;
alter table public.social_posts add column if not exists flavor text;
alter table public.social_posts add column if not exists price text;
alter table public.social_posts add column if not exists promo_message text;
alter table public.social_posts add column if not exists use_logo boolean default true;
alter table public.social_posts add column if not exists headline text;
alter table public.social_posts add column if not exists background_prompt text;
alter table public.social_posts add column if not exists brand_colors text[];
alter table public.social_posts add column if not exists provider_used text;
alter table public.social_posts add column if not exists retry_count integer default 0;
alter table public.social_posts add column if not exists last_error text;
alter table public.social_posts add column if not exists scheduled_at timestamptz;
alter table public.social_posts add column if not exists updated_at timestamptz default now();

create table if not exists public.social_media_assets (
  id uuid primary key default gen_random_uuid(),
  storage_path text not null,
  public_url text not null,
  mime_type text,
  size_bytes bigint,
  created_at timestamptz not null default now()
);

create table if not exists public.social_audit_logs (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  details text,
  actor text,
  created_at timestamptz not null default now()
);

create table if not exists public.social_token_usage (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  model_name text,
  prompt_tokens integer default 0,
  completion_tokens integer default 0,
  total_tokens integer default 0,
  actor text,
  created_at timestamptz not null default now()
);

insert into storage.buckets (id, name, public)
values ('social-media', 'social-media', true)
on conflict (id) do update set public = true;

do $$ begin
  if not exists (
    select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'social_media_public_read'
  ) then
    create policy social_media_public_read on storage.objects
      for select using (bucket_id = 'social-media');
  end if;
end $$;`;

export default function SettingsView({
  api,
  settings,
  serverStatus,
  onRefreshServerStatus,
  onNotify,
  businessConfig,
  permissions,
  onUpdateSettings,
  templates,
  onCreateTemplate,
  onUpdateTemplate,
  onDeleteTemplate,
  onOpenMasterSettings,
  canOpenMasterSettings = false,
  nightQueue,
  isRunningNightQueue = false,
  onUpdateNightQueueConfig,
  onRunNightQueueNow,
}: SettingsViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<
    'business' | 'providers' | 'logo' | 'templates' | 'automation'
  >('business');

  const [testingKey, setTestingKey] = useState<'fb' | 'ig' | 'gemini' | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [showSql, setShowSql] = useState(false);
  const [sqlCopied, setSqlCopied] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [hordeApiKeyInput, setHordeApiKeyInput] = useState('');
  const [savingHorde, setSavingHorde] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const [newTempType, setNewTempType] = useState<'content' | 'hashtag'>('hashtag');
  const [newTempTitle, setNewTempTitle] = useState('');
  const [newTempContent, setNewTempContent] = useState('');
  const [newTempAlwaysUse, setNewTempAlwaysUse] = useState(true);

  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [editTempType, setEditTempType] = useState<'content' | 'hashtag'>('hashtag');
  const [editTempTitle, setEditTempTitle] = useState('');
  const [editTempContent, setEditTempContent] = useState('');

  const isReadOnly = !permissions.canManageSettings;
  const rawProviders: ImageProviderPreference[] =
    settings.imageProviders && settings.imageProviders.length > 0
      ? settings.imageProviders
      : DEFAULT_PROVIDERS;
  const providers: ImageProviderPreference[] = (
    rawProviders.some((p) => p.key === 'ai-horde')
      ? rawProviders
      : [
          ...rawProviders.slice(0, 1),
          {
            key: 'ai-horde' as const,
            label: 'AI Horde (Free Community Overnight Provider)',
            enabled: false,
            priority: 2,
          },
          ...rawProviders.slice(1),
        ]
  )
    .slice()
    .map((p, i) => ({ ...p, priority: i + 1 }))
    .sort((a, b) => a.priority - b.priority);

  const aiHordeStatus = serverStatus?.imageProviders?.aiHorde || nightQueue?.aiHorde;
  const aiHordeEnabled = Boolean(aiHordeStatus?.enabled);

  const handleToggleAiHorde = async (enabled: boolean) => {
    if (isReadOnly) return;
    setSavingHorde(true);
    try {
      await api.updateAiHordeConfig({ enabled });
      const next = providers.map((p) => (p.key === 'ai-horde' ? { ...p, enabled } : p));
      updateProviderOrder(next);
      await onRefreshServerStatus();
      onNotify?.(
        enabled
          ? 'AI Horde enabled as optional overnight community fallback.'
          : 'AI Horde disabled.',
        'success'
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to update AI Horde.', 'error');
    } finally {
      setSavingHorde(false);
    }
  };

  const handleSaveAiHordeKey = async (clearSavedKey = false) => {
    if (isReadOnly) return;
    setSavingHorde(true);
    try {
      await api.updateAiHordeConfig(
        clearSavedKey ? { clearSavedKey: true } : { apiKey: hordeApiKeyInput.trim() }
      );
      setHordeApiKeyInput('');
      await onRefreshServerStatus();
      onNotify?.(
        clearSavedKey
          ? 'Saved AI Horde key cleared (using anonymous 512px mode).'
          : 'AI Horde API key saved securely on server.',
        'success'
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save AI Horde key.', 'error');
    } finally {
      setSavingHorde(false);
    }
  };

  const watermark: LogoWatermarkConfig = {
    ...DEFAULT_WATERMARK,
    ...(settings.logoWatermark || {}),
  };

  const runConnectionTest = async (target: 'fb' | 'ig' | 'gemini') => {
    setTestingKey(target);
    try {
      if (target === 'fb') {
        const res = await api.testFacebook();
        const msg = `Connected: ${res.accountName} (${res.fanCount.toLocaleString()} followers${res.linkedIgAccountId ? ` · IG ${res.linkedIgAccountId}` : ''})`;
        setTestResults((prev) => ({ ...prev, fb: { ok: true, msg } }));
        onNotify?.(msg, 'success');
      } else if (target === 'ig') {
        const res = await api.testInstagram();
        const msg = `Connected: @${res.username} (${res.followersCount.toLocaleString()} followers · ${res.mediaCount} posts)`;
        setTestResults((prev) => ({ ...prev, ig: { ok: true, msg } }));
        onNotify?.(msg, 'success');
      } else {
        const res = await api.testGemini();
        if (res.success) {
          const msg = res.message || 'Gemini server connected.';
          setTestResults((prev) => ({ ...prev, gemini: { ok: true, msg } }));
          onNotify?.(msg, 'success');
        } else {
          const msg = res.error || 'Gemini test failed.';
          setTestResults((prev) => ({ ...prev, gemini: { ok: false, msg } }));
          onNotify?.(msg, 'error');
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection test failed.';
      setTestResults((prev) => ({ ...prev, [target]: { ok: false, msg } }));
      onNotify?.(msg, 'error');
    } finally {
      setTestingKey(null);
      void onRefreshServerStatus();
    }
  };

  const updateProviderOrder = (nextList: ImageProviderPreference[]) => {
    if (isReadOnly) return;
    const normalized = nextList.map((item, idx) => ({ ...item, priority: idx + 1 }));
    onUpdateSettings({ imageProviders: normalized });
  };

  const moveProvider = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= providers.length) return;
    const copy = [...providers];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    updateProviderOrder(copy);
  };

  const handleLogoFileUpload = async (file: File) => {
    if (isReadOnly) return;
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type)) {
      onNotify?.('Please upload a PNG (recommended), WebP, or JPEG logo image.', 'error');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      onNotify?.('Logo file must be under 4 MB.', 'error');
      return;
    }
    setUploadingLogo(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read logo file.'));
        reader.readAsDataURL(file);
      });

      let savedUrl = dataUrl;
      if (serverStatus?.supabaseConfigured) {
        try {
          const uploaded = await api.uploadSocialMedia(dataUrl, file.name, 'branding');
          if (uploaded.url) savedUrl = uploaded.url;
        } catch {
          // Keep PNG data URL fallback locally if bucket policies aren't applied yet
        }
      }

      onUpdateSettings({
        logoWatermark: {
          ...watermark,
          logoUrl: savedUrl,
          enabled: true,
        },
      });
      onNotify?.('Business logo saved for automatic watermarking.', 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Logo upload failed.', 'error');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleCreateTemplateAction = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTempTitle || !newTempContent || isReadOnly) return;
    const contentToSave =
      newTempType === 'hashtag' ? sanitizeHashtagContent(newTempContent) : newTempContent;
    onCreateTemplate(newTempType, newTempTitle, contentToSave, newTempAlwaysUse);
    setNewTempTitle('');
    setNewTempContent('');
    setNewTempAlwaysUse(true);
  };

  const copySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SOCIAL_SQL);
      setSqlCopied(true);
      onNotify?.('Supabase social setup SQL copied to clipboard.', 'success');
      window.setTimeout(() => setSqlCopied(false), 2000);
    } catch {
      onNotify?.('Could not copy automatically — select the SQL block manually.', 'info');
    }
  };

  return (
    <div id="settings_container" className="grid grid-cols-1 lg:grid-cols-12 gap-8 animate-fade-in">
      <div className="lg:col-span-3 space-y-2">
        {[
          { id: 'business', label: 'Connections & Status', icon: <Building className="w-4 h-4" /> },
          { id: 'providers', label: 'Free AI Image Providers', icon: <Sparkles className="w-4 h-4" /> },
          { id: 'logo', label: 'Business Logo / Watermark', icon: <ImageIcon className="w-4 h-4" /> },
          { id: 'templates', label: 'Templates Library', icon: <FileText className="w-4 h-4" /> },
          { id: 'automation', label: 'Automation Rules', icon: <SlidersHorizontal className="w-4 h-4" /> },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveSubTab(tab.id as typeof activeSubTab)}
            className={`w-full text-left px-4 py-3 rounded-xl text-xs font-bold transition-all flex items-center gap-3 cursor-pointer ${
              activeSubTab === tab.id
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20 border border-transparent'
                : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}

        {isReadOnly && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-300 flex items-start gap-2 mt-4">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Read-only mode. Admin permission is required to modify templates, logo, or providers.</span>
          </div>
        )}
      </div>

      <div className="lg:col-span-9 bg-slate-900 border border-slate-800 p-6 rounded-3xl shadow-xl space-y-6 animate-scale-up">
        {activeSubTab === 'business' && (
          <div className="space-y-5 animate-fade-in">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-md font-bold text-white tracking-tight">
                  Server-Side Connection Status &amp; Brand Profile
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  All API keys and Meta tokens stay strictly on the server via{' '}
                  <span className="font-semibold text-slate-200">Settings &gt; Secrets</span>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void onRefreshServerStatus()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Status
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span className="text-xs font-bold text-white">Live Server Secret Readiness</span>
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase border ${
                    serverStatus?.mode === 'live'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  }`}
                >
                  {serverStatus?.mode === 'live' ? 'Live Meta Mode' : 'Dry Run / Not Connected'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[11px]">
                {[
                  {
                    label: 'Gemini AI (gemini-3.5-flash-lite)',
                    env: 'GEMINI_API_KEY',
                    ok: Boolean(serverStatus?.geminiConfigured),
                  },
                  {
                    label: 'Facebook Page Publish',
                    env: 'META_PAGE_ID + TOKEN',
                    ok: Boolean(serverStatus?.metaConfigured?.facebookReady),
                  },
                  {
                    label: 'Instagram Business',
                    env: 'META_IG_ACCOUNT_ID',
                    ok: Boolean(serverStatus?.metaConfigured?.instagramReady),
                  },
                  {
                    label: 'KSBM Supabase (Reused)',
                    env: `social_* tables · ${serverStatus?.mediaBucket || 'social-media'}`,
                    ok: Boolean(serverStatus?.supabaseConfigured),
                    note: serverStatus?.supabaseConfigured ? 'Reused' : 'Not Set',
                  },
                  {
                    label: 'Cloudflare Workers AI',
                    env: 'CLOUDFLARE_ACCOUNT_ID + TOKEN',
                    ok: Boolean(serverStatus?.imageProviders?.cloudflare),
                  },
                  {
                    label: 'AI Horde (Optional)',
                    env: 'AI_HORDE_API_KEY (optional free)',
                    ok: aiHordeEnabled,
                    note: aiHordeEnabled
                      ? aiHordeStatus?.keySource !== 'anonymous'
                        ? 'On · Keyed'
                        : 'On · Anon'
                      : 'Off',
                  },
                  {
                    label: 'Pollinations.ai',
                    env: 'POLLINATIONS_API_KEY (optional)',
                    ok: true,
                    note: serverStatus?.imageProviders?.pollinations ? 'Key set' : 'Free tier',
                  },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="p-3 rounded-xl bg-slate-900 border border-slate-800/80 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-200 truncate">{row.label}</div>
                      <div className="text-[10px] text-slate-500 font-mono truncate">{row.env}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[9px] font-black uppercase shrink-0 border ${
                        row.ok
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {row.note || (row.ok ? 'Ready' : 'Dry Run')}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={testingKey !== null || !serverStatus?.metaConfigured?.facebookReady}
                  title={
                    serverStatus?.metaConfigured?.facebookReady
                      ? 'Verify Facebook Page token'
                      : 'Paused in Dry Run Mode until META_PAGE_ID and META_PAGE_ACCESS_TOKEN are set'
                  }
                  onClick={() => void runConnectionTest('fb')}
                  className="px-3.5 py-2 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Facebook className="w-3.5 h-3.5" />
                  {!serverStatus?.metaConfigured?.facebookReady
                    ? 'Facebook (Dry Run)'
                    : testingKey === 'fb'
                      ? 'Testing...'
                      : 'Test Facebook Page'}
                </button>
                <button
                  type="button"
                  disabled={testingKey !== null || !serverStatus?.metaConfigured?.instagramReady}
                  title={
                    serverStatus?.metaConfigured?.instagramReady
                      ? 'Verify Instagram Business account'
                      : 'Paused in Dry Run Mode until META_IG_ACCOUNT_ID and META_PAGE_ACCESS_TOKEN are set'
                  }
                  onClick={() => void runConnectionTest('ig')}
                  className="px-3.5 py-2 rounded-xl bg-pink-600/20 hover:bg-pink-600/30 border border-pink-500/40 text-pink-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Instagram className="w-3.5 h-3.5" />
                  {!serverStatus?.metaConfigured?.instagramReady
                    ? 'Instagram (Dry Run)'
                    : testingKey === 'ig'
                      ? 'Testing...'
                      : 'Test Instagram Business'}
                </button>
                <button
                  type="button"
                  disabled={testingKey !== null}
                  onClick={() => void runConnectionTest('gemini')}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {testingKey === 'gemini' ? 'Testing...' : 'Test Gemini Server'}
                </button>
              </div>

              {(testResults.fb || testResults.ig || testResults.gemini) && (
                <div className="space-y-1.5 pt-1 text-[11px]">
                  {Object.entries(testResults).map(([k, r]) => (
                    <div
                      key={k}
                      className={`px-3 py-2 rounded-xl border ${
                        r.ok
                          ? 'bg-emerald-950/50 border-emerald-500/30 text-emerald-200'
                          : 'bg-rose-950/50 border-rose-500/30 text-rose-200'
                      }`}
                    >
                      <span className="font-black uppercase mr-2">{k}:</span>
                      {r.msg}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
                  <Database className="w-4 h-4 text-cyan-400" />
                  Supabase <code className="text-cyan-300">social_*</code> Tables &amp;{' '}
                  <code className="text-cyan-300">social-media</code> Bucket SQL
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copySql()}
                    className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {sqlCopied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    {sqlCopied ? 'Copied' : 'Copy SQL'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSql((v) => !v)}
                    className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
                  >
                    {showSql ? 'Hide SQL' : 'Show SQL'}
                  </button>
                </div>
              </div>
              {showSql && (
                <pre className="text-[10px] font-mono text-slate-300 bg-slate-900 border border-slate-800 rounded-xl p-3 overflow-x-auto max-h-64">
                  {SUPABASE_SOCIAL_SQL}
                </pre>
              )}
            </div>

            <MasterSettingsBanner
              variant="dark"
              title="StoreSocial Brand Defaults in Master Settings"
              description="Update store name, address, trading hours, default CTA, signature block, and approval workflow from Master Settings."
              statusPills={[
                {
                  label: 'Graph API',
                  value: serverStatus?.graphVersion || 'v22.0',
                  tone: 'blue',
                },
                {
                  label: 'Workflow',
                  value: businessConfig.socialIntegration.approvalWorkflow,
                  tone: 'slate',
                },
              ]}
              onOpenMasterSettings={onOpenMasterSettings}
              canOpenMasterSettings={canOpenMasterSettings}
            />

            <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <span className="block text-[10px] font-bold text-slate-500 uppercase">Store Name</span>
                <span className="font-semibold text-slate-100 mt-0.5 block">{businessConfig.storeName}</span>
              </div>
              <div>
                <span className="block text-[10px] font-bold text-slate-500 uppercase">Social Handle</span>
                <span className="font-semibold text-indigo-400 mt-0.5 block">
                  {businessConfig.socialHandle || '@kwikstopqueensrd'}
                </span>
              </div>
              <div className="md:col-span-2">
                <span className="block text-[10px] font-bold text-slate-500 uppercase">
                  Address &amp; Trading Hours
                </span>
                <span className="text-slate-300 mt-0.5 block">
                  {businessConfig.address} · {businessConfig.operatingHours}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold text-slate-500 uppercase">Default CTA</span>
                <span className="text-slate-200 mt-0.5 block font-medium">
                  {businessConfig.socialIntegration.defaultCTA || '—'}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-bold text-slate-500 uppercase">Default Signature</span>
                <span className="text-slate-200 mt-0.5 block font-medium">
                  {businessConfig.socialIntegration.defaultSignature || '—'}
                </span>
              </div>
            </div>
          </div>
        )}

        {activeSubTab === 'providers' && (
          <div className="space-y-5 animate-fade-in">
            <div>
              <h2 className="text-md font-bold text-white tracking-tight">
                Free AI Image Providers &amp; Fallbacks
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                StoreSocial tries enabled providers in priority order when generating studio backgrounds,
                automatically falling back if one fails or hits a daily limit. Secret keys live strictly
                server-side in <span className="font-semibold text-slate-200">Settings &gt; Secrets</span>.
              </p>
            </div>

            <div className="space-y-3">
              {providers.map((prov, index) => {
                const envInfo =
                  prov.key === 'cloudflare'
                    ? {
                        env: 'CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_AI_TOKEN',
                        ready: Boolean(serverStatus?.imageProviders?.cloudflare),
                        desc: 'Primary free daily tier (~10,000 neurons/day) using @cf/black-forest-labs/flux-1-schnell.',
                      }
                    : prov.key === 'ai-horde'
                      ? {
                          env: 'AI_HORDE_API_KEY (optional — defaults to anonymous 0000000000)',
                          ready: aiHordeEnabled,
                          desc:
                            aiHordeStatus?.keySource && aiHordeStatus.keySource !== 'anonymous'
                              ? `Free community overnight queue (keyed · up to ${aiHordeStatus.maxWidth}px). Strictly background-only.`
                              : 'Optional free community overnight provider (off by default · anonymous mode ~512px max).',
                        }
                      : prov.key === 'gemini'
                        ? {
                            env: 'GEMINI_API_KEY + ENABLE_GEMINI_IMAGE_FALLBACK=true',
                            ready: Boolean(serverStatus?.imageProviders?.gemini),
                            desc: 'Optional fallback. Gemini image models require a billing-enabled API key (keep off to stay 100% free).',
                          }
                        : prov.key === 'pollinations'
                          ? {
                              env: 'POLLINATIONS_API_KEY (optional)',
                              ready: true,
                              desc: serverStatus?.imageProviders?.pollinations
                                ? 'Optional API key detected on server.'
                                : 'Uses free public endpoint when no key is set.',
                            }
                          : {
                              env: 'Zero API / Built-in Canvas',
                              ready: true,
                              desc: 'Always-available local gradient studio backdrop generator.',
                            };

                return (
                  <div
                    key={prov.key}
                    className="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-indigo-600/20 border border-indigo-500/30 text-indigo-300 font-black text-xs flex items-center justify-center shrink-0">
                        {index + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-white">{prov.label}</span>
                          <span
                            className={`px-2 py-0.5 rounded text-[9px] font-black uppercase border ${
                              envInfo.ready
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : prov.key === 'ai-horde'
                                  ? 'bg-slate-800 text-slate-400 border-slate-700'
                                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {prov.key === 'ai-horde'
                              ? envInfo.ready
                                ? aiHordeStatus?.keySource !== 'anonymous'
                                  ? 'Enabled · Keyed'
                                  : 'Enabled · Anon'
                                : 'Optional · Off'
                              : envInfo.ready
                                ? 'Ready'
                                : 'Key Not Set'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 mt-1">{envInfo.desc}</p>
                        <p className="text-[10px] font-mono text-slate-500 mt-1">{envInfo.env}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isReadOnly || index === 0}
                        onClick={() => moveProvider(index, -1)}
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 disabled:opacity-35 cursor-pointer"
                        title="Move up priority"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isReadOnly || index === providers.length - 1}
                        onClick={() => moveProvider(index, 1)}
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 disabled:opacity-35 cursor-pointer"
                        title="Move down priority"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <label className="inline-flex items-center gap-1.5 ml-2 text-xs font-bold text-slate-200 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          disabled={isReadOnly || prov.key === 'local' || (prov.key === 'ai-horde' && savingHorde)}
                          checked={
                            prov.key === 'local'
                              ? true
                              : prov.key === 'ai-horde'
                                ? aiHordeEnabled
                                : prov.enabled
                          }
                          onChange={(e) => {
                            if (prov.key === 'ai-horde') {
                              void handleToggleAiHorde(e.target.checked);
                              return;
                            }
                            const next = providers.map((p) =>
                              p.key === prov.key ? { ...p, enabled: e.target.checked } : p
                            );
                            updateProviderOrder(next);
                          }}
                          className="rounded border-slate-700 bg-slate-900 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                        />
                        {prov.key === 'local' ? 'Always On' : 'Enabled'}
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Dedicated AI Horde Optional Overnight Configuration Panel */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-indigo-500/30 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={isReadOnly || savingHorde}
                    checked={aiHordeEnabled}
                    onChange={(e) => void handleToggleAiHorde(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                  />
                  <span className="text-xs font-bold text-white">
                    Enable AI Horde (Free Community Overnight Provider)
                  </span>
                </label>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                    aiHordeStatus?.keySource && aiHordeStatus.keySource !== 'anonymous'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-slate-900 text-slate-400 border-slate-700'
                  }`}
                >
                  {aiHordeStatus?.keySource === 'env'
                    ? 'Env Key Active (768px)'
                    : aiHordeStatus?.keySource === 'saved'
                      ? 'Saved Server Key (768px)'
                      : 'Anonymous 0000000000 (512px max)'}
                </span>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Uses free community GPUs strictly for background scenery (zero text/logos/packaging) as an
                optional fallback after Cloudflare Workers AI and before Local Studio Canvas. Leave the
                API key blank to use anonymous mode (<code className="text-slate-300">0000000000</code>),
                or register a free key at{' '}
                <span className="text-indigo-300 font-semibold">aihorde.net</span> for faster queue
                priority and larger resolutions than the ~512px/580px anonymous limits.
              </p>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  disabled={isReadOnly || savingHorde}
                  value={hordeApiKeyInput}
                  onChange={(e) => setHordeApiKeyInput(e.target.value)}
                  placeholder={
                    aiHordeStatus?.keySource === 'saved'
                      ? '•••••••••••••••• (saved on server — enter to replace)'
                      : aiHordeStatus?.keySource === 'env'
                        ? 'Configured via AI_HORDE_API_KEY env var'
                        : 'Optional free AI_HORDE_API_KEY (blank = anonymous)'
                  }
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  disabled={isReadOnly || savingHorde || !hordeApiKeyInput.trim()}
                  onClick={() => void handleSaveAiHordeKey(false)}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  Save Key (Server)
                </button>
                {aiHordeStatus?.hasSavedKey && !isReadOnly && (
                  <button
                    type="button"
                    disabled={savingHorde}
                    onClick={() => void handleSaveAiHordeKey(true)}
                    className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    Clear Key
                  </button>
                )}
              </div>
              <p className="text-[10px] text-slate-500">
                Stored strictly server-side — never sent to the browser or saved in localStorage.
              </p>
            </div>
          </div>
        )}

        {activeSubTab === 'logo' && (
          <div className="space-y-5 animate-fade-in">
            <div>
              <h2 className="text-md font-bold text-white tracking-tight">
                Business Logo / Watermark
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Upload a transparent PNG of your store logo. When enabled, it stamps automatically onto
                every edited photo and exported Reel/Video.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
              <div className="md:col-span-7 space-y-4">
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                  <label className="flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      disabled={isReadOnly}
                      checked={watermark.enabled}
                      onChange={(e) =>
                        onUpdateSettings({
                          logoWatermark: { ...watermark, enabled: e.target.checked },
                        })
                      }
                      className="rounded border-slate-700 bg-slate-900 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                    />
                    <span className="text-xs font-bold text-white">
                      Use Logo on Edited Photo (default ON)
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isReadOnly || uploadingLogo}
                      onClick={() => logoInputRef.current?.click()}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <UploadCloud className="w-4 h-4" />
                      {uploadingLogo ? 'Uploading...' : watermark.logoUrl ? 'Replace Logo PNG' : 'Upload Logo PNG'}
                    </button>
                    {watermark.logoUrl && !isReadOnly && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            logoWatermark: { ...watermark, logoUrl: '' },
                          })
                        }
                        className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    )}
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/webp,image/jpeg"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleLogoFileUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-4 text-xs">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
                      Corner Placement
                    </label>
                    <div className="grid grid-cols-4 gap-2">
                      {(['TL', 'TR', 'BL', 'BR'] as WatermarkCorner[]).map((c) => (
                        <button
                          key={c}
                          type="button"
                          disabled={isReadOnly}
                          onClick={() =>
                            onUpdateSettings({
                              logoWatermark: { ...watermark, corner: c },
                            })
                          }
                          className={`py-2 rounded-xl font-black text-xs border transition cursor-pointer ${
                            watermark.corner === c
                              ? 'bg-indigo-600 border-indigo-500 text-white'
                              : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          {c === 'TL' ? 'Top Left' : c === 'TR' ? 'Top Right' : c === 'BL' ? 'Bottom Left' : 'Bottom Right'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="font-bold text-slate-300">Logo Size</span>
                      <span className="font-mono text-indigo-300">{watermark.sizePercent}%</span>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={40}
                      step={1}
                      disabled={isReadOnly}
                      value={watermark.sizePercent}
                      onChange={(e) =>
                        onUpdateSettings({
                          logoWatermark: { ...watermark, sizePercent: Number(e.target.value) },
                        })
                      }
                      className="w-full accent-indigo-500"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="font-bold text-slate-300">Logo Opacity</span>
                      <span className="font-mono text-indigo-300">
                        {Math.round(watermark.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={100}
                      step={5}
                      disabled={isReadOnly}
                      value={Math.round(watermark.opacity * 100)}
                      onChange={(e) =>
                        onUpdateSettings({
                          logoWatermark: { ...watermark, opacity: Number(e.target.value) / 100 },
                        })
                      }
                      className="w-full accent-indigo-500"
                    />
                  </div>
                </div>
              </div>

              <div className="md:col-span-5">
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
                  <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    Live Corner Preview (1:1)
                  </span>
                  <div className="relative aspect-square rounded-xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 border border-slate-800 overflow-hidden flex items-center justify-center">
                    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-widest">
                      Product Photo Area
                    </span>
                    {watermark.enabled && watermark.logoUrl ? (
                      <img
                        src={watermark.logoUrl}
                        alt="Watermark preview"
                        style={{
                          width: `${watermark.sizePercent}%`,
                          opacity: watermark.opacity,
                        }}
                        className={`absolute pointer-events-none object-contain ${
                          watermark.corner === 'TL'
                            ? 'top-3 left-3'
                            : watermark.corner === 'TR'
                              ? 'top-3 right-3'
                              : watermark.corner === 'BL'
                                ? 'bottom-3 left-3'
                                : 'bottom-3 right-3'
                        }`}
                      />
                    ) : (
                      <span className="absolute bottom-3 right-3 text-[9px] font-bold px-2 py-1 rounded bg-slate-800/80 text-slate-400 border border-slate-700">
                        {watermark.enabled ? 'Upload a PNG logo' : 'Watermark OFF'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeSubTab === 'templates' && (
          <div className="space-y-6 animate-fade-in">
            <div>
              <h2 className="text-md font-bold text-white tracking-tight">
                Signatures, CTAs &amp; Hashtags Library
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Store reusable marketing templates that can be appended to captions or automated runs.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {templates.map((temp) => {
                const isEditing = editingTemplateId === temp.id;
                return (
                  <div
                    key={temp.id}
                    className="p-4 bg-slate-950 border border-slate-800 rounded-2xl flex flex-col justify-between gap-3 text-xs"
                  >
                    {isEditing ? (
                      <div className="space-y-3">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            Friendly Title
                          </label>
                          <input
                            type="text"
                            value={editTempTitle}
                            onChange={(e) => setEditTempTitle(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500 text-xs"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                              Type
                            </label>
                            <select
                              value={editTempType}
                              onChange={(e) => setEditTempType(e.target.value as 'content' | 'hashtag')}
                              className="w-full px-2 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-slate-200 cursor-pointer focus:outline-none text-xs"
                            >
                              <option value="content">Content Block</option>
                              <option value="hashtag">Hashtag Group</option>
                            </select>
                          </div>
                          <div className="flex items-end pb-1.5">
                            <label className="flex items-center gap-1.5 cursor-pointer text-slate-400 hover:text-slate-200 select-none">
                              <input
                                type="checkbox"
                                checked={temp.alwaysUseAutomated !== false}
                                onChange={() =>
                                  onUpdateTemplate?.(temp.id, {
                                    alwaysUseAutomated: temp.alwaysUseAutomated === false,
                                  })
                                }
                                className="rounded border-slate-800 text-indigo-600 focus:ring-indigo-500 bg-slate-900 w-3.5 h-3.5 cursor-pointer"
                              />
                              <span className="text-[10px] font-medium">Use in Auto-Posts</span>
                            </label>
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                            Template Content
                          </label>
                          <textarea
                            rows={2}
                            value={editTempContent}
                            onChange={(e) => setEditTempContent(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-slate-200 focus:outline-none resize-none focus:ring-1 focus:ring-indigo-500 text-xs"
                          />
                        </div>
                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingTemplateId(null)}
                            className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-400 font-medium cursor-pointer flex items-center gap-1"
                          >
                            <X className="w-3 h-3" /> Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (editTempTitle && editTempContent) {
                                const contentToSave =
                                  editTempType === 'hashtag'
                                    ? sanitizeHashtagContent(editTempContent)
                                    : editTempContent;
                                onUpdateTemplate?.(temp.id, {
                                  title: editTempTitle,
                                  content: contentToSave,
                                  type: editTempType,
                                });
                                setEditingTemplateId(null);
                              }
                            }}
                            className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-white font-medium cursor-pointer flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" /> Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-200 truncate">{temp.title}</span>
                            <span
                              className={`px-2 py-0.5 rounded text-[9px] font-black uppercase border ${
                                temp.type === 'hashtag'
                                  ? 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20'
                                  : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                              }`}
                            >
                              {temp.type === 'hashtag' ? 'Hashtag Group' : 'Content Signature'}
                            </span>
                          </div>
                          <p className="text-slate-400 mt-2 font-medium break-all line-clamp-3">
                            {temp.content}
                          </p>
                        </div>

                        <div className="flex justify-between items-center pt-2 border-t border-slate-800/60">
                          <label className="flex items-center gap-1.5 cursor-pointer text-slate-400 hover:text-slate-200 select-none">
                            <input
                              type="checkbox"
                              disabled={isReadOnly}
                              checked={temp.alwaysUseAutomated !== false}
                              onChange={() =>
                                onUpdateTemplate?.(temp.id, {
                                  alwaysUseAutomated: temp.alwaysUseAutomated === false,
                                })
                              }
                              className="rounded border-slate-800 text-indigo-600 focus:ring-indigo-500 bg-slate-950 w-3.5 h-3.5 cursor-pointer"
                            />
                            <span className="text-[10px] font-medium">Use in Automated Posts</span>
                          </label>
                          {!isReadOnly && (
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTemplateId(temp.id);
                                  setEditTempTitle(temp.title);
                                  setEditTempContent(temp.content);
                                  setEditTempType(temp.type);
                                }}
                                className="text-[11px] text-indigo-400 hover:text-indigo-300 font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteTemplate(temp.id)}
                                className="text-[11px] text-rose-400 hover:text-rose-300 font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {!isReadOnly && (
              <form
                onSubmit={handleCreateTemplateAction}
                className="border-t border-slate-800 pt-5 space-y-4"
              >
                <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                  Create New Reusable Template
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                      Template Type
                    </label>
                    <select
                      value={newTempType}
                      onChange={(e) => setNewTempType(e.target.value as 'content' | 'hashtag')}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-slate-200 cursor-pointer focus:outline-none"
                    >
                      <option value="content">Content Blocks (CTA, Signoffs)</option>
                      <option value="hashtag">Hashtag Template Group</option>
                    </select>
                  </div>

                  <div className="col-span-1 md:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                      Friendly Title
                    </label>
                    <input
                      type="text"
                      placeholder="E.g. Daily Deals Closing, Energy Drinks Signature"
                      value={newTempTitle}
                      onChange={(e) => setNewTempTitle(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>

                  <div className="col-span-1 md:col-span-3">
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                      Template Content
                    </label>
                    <textarea
                      rows={3}
                      placeholder={
                        newTempType === 'hashtag'
                          ? 'E.g. #KwikStop #HermitPark #Snacks'
                          : 'E.g. Visit us on Queens Rd today for daily specials!'
                      }
                      value={newTempContent}
                      onChange={(e) => setNewTempContent(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-slate-200 focus:outline-none resize-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>

                  <div className="col-span-1 md:col-span-3 flex items-center gap-2 py-1">
                    <input
                      type="checkbox"
                      id="newTempAlwaysUse"
                      checked={newTempAlwaysUse}
                      onChange={(e) => setNewTempAlwaysUse(e.target.checked)}
                      className="rounded border-slate-800 text-indigo-600 focus:ring-indigo-500 bg-slate-950 w-4 h-4 cursor-pointer"
                    />
                    <label
                      htmlFor="newTempAlwaysUse"
                      className="text-xs text-slate-300 font-medium cursor-pointer select-none"
                    >
                      Always use in automated posts
                    </label>
                  </div>
                </div>

                <button
                  type="submit"
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Add to Library
                </button>
              </form>
            )}
          </div>
        )}

        {activeSubTab === 'automation' && (
          <div className="space-y-6 animate-fade-in">
            <div>
              <h2 className="text-md font-bold text-white tracking-tight">
                Marketing Automation Rules Engine
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Operational campaign blueprints and canvas composition preferences.
              </p>
            </div>

            <MasterSettingsBanner
              compact
              variant="dark"
              title="Approval Pipeline Controlled in Master Settings"
              statusPills={[
                {
                  label: 'Active Workflow',
                  value: businessConfig.socialIntegration.approvalWorkflow,
                  tone: 'blue',
                },
              ]}
              onOpenMasterSettings={onOpenMasterSettings}
              canOpenMasterSettings={canOpenMasterSettings}
            />

            <div className="space-y-3 text-xs">
              <div className="p-4 bg-slate-950 border border-slate-800 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-200">Rule 1: Energy Drinks Blueprint</h4>
                  <span className="text-[9px] bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 px-2 py-0.5 rounded font-black uppercase">
                    Active
                  </span>
                </div>
                <p className="text-slate-400 font-medium">
                  Auto-generates 5 tone variants, local Townsville hashtags, and Dark Neon / Ice
                  chiller backdrops for Energy Drinks.
                </p>
              </div>

              <div className="p-4 bg-slate-950 border border-slate-800 rounded-2xl space-y-3">
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    id="settings_disable_bg_removal"
                    disabled={isReadOnly}
                    checked={!settings.disableAutoBackgroundRemoval}
                    onChange={(e) =>
                      onUpdateSettings({ disableAutoBackgroundRemoval: !e.target.checked })
                    }
                    className="w-4 h-4 mt-0.5 rounded text-indigo-600 focus:ring-indigo-500 border-slate-800 bg-slate-900 cursor-pointer"
                  />
                  <div className="space-y-0.5">
                    <label
                      htmlFor="settings_disable_bg_removal"
                      className="text-xs font-bold text-slate-200 cursor-pointer select-none"
                    >
                      Global Default: Auto Background Removal (Auto-Crop)
                    </label>
                    <p className="text-[11px] text-slate-400 leading-relaxed font-medium">
                      Uncheck if your products have white or reflective silver labels that should
                      remain untouched during backdrop composition.
                    </p>
                  </div>
                </div>
              </div>

              {/* Night Generation Window */}
              <div className="p-4 bg-slate-950 border border-indigo-500/30 rounded-2xl space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Moon className="w-4 h-4 text-amber-300" />
                    <h4 className="font-bold text-white text-xs">
                      Night Generation Window (Off-Peak Queue)
                    </h4>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                      nightQueue?.withinWindow
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {nightQueue?.withinWindow ? 'In Night Window Now' : 'Outside Night Window'}
                  </span>
                </div>

                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Automatically processes <code className="text-amber-300">queued_for_ai</code> posts
                  one at a time during off-peak hours (default{' '}
                  <span className="text-slate-200 font-semibold">11:00 PM – 4:00 AM AEST</span>),
                  then saves finished 1080×1080 drafts into the Approval Queue.
                </p>

                {/* Auto-Timing Mode Toggle */}
                <div className="p-3 rounded-xl bg-indigo-950/35 border border-indigo-500/30 space-y-2">
                  <label className="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      disabled={isReadOnly}
                      checked={nightQueue?.config?.autoTimingEnabled !== false}
                      onChange={(e) =>
                        void onUpdateNightQueueConfig?.({ autoTimingEnabled: e.target.checked })
                      }
                      className="w-4 h-4 mt-0.5 rounded text-indigo-600 cursor-pointer"
                    />
                    <div className="space-y-0.5">
                      <span className="text-xs font-bold text-white">
                        Auto-Timing Mode (&ldquo;Let the App Choose the Best Time&rdquo;)
                      </span>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        Automatically picks quiet overnight hours for free AI generation and assigns the
                        best non-crowded Townsville posting window per category.
                      </p>
                    </div>
                  </label>
                  {nightQueue?.autoTiming && nightQueue.config.autoTimingEnabled !== false && (
                    <div className="pl-6 text-[11px] text-indigo-200 space-y-0.5">
                      <div>
                        <span className="font-bold text-emerald-300">Next best slot:</span>{' '}
                        {nightQueue.autoTiming.recommendedLabel}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {nightQueue.autoTiming.reason}
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      Start Hour (AEST)
                    </label>
                    <select
                      disabled={isReadOnly}
                      value={nightQueue?.config?.startHour ?? 23}
                      onChange={(e) =>
                        void onUpdateNightQueueConfig?.({ startHour: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 text-xs font-bold"
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>
                          {h === 0
                            ? '12:00 AM'
                            : h < 12
                              ? `${h}:00 AM`
                              : h === 12
                                ? '12:00 PM'
                                : `${h - 12}:00 PM`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      End Hour (AEST)
                    </label>
                    <select
                      disabled={isReadOnly}
                      value={nightQueue?.config?.endHour ?? 4}
                      onChange={(e) =>
                        void onUpdateNightQueueConfig?.({ endHour: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 text-xs font-bold"
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>
                          {h === 0
                            ? '12:00 AM'
                            : h < 12
                              ? `${h}:00 AM`
                              : h === 12
                                ? '12:00 PM'
                                : `${h - 12}:00 PM`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-end">
                    <label className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 w-full cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={isReadOnly}
                        checked={nightQueue?.config?.enabled !== false}
                        onChange={(e) =>
                          void onUpdateNightQueueConfig?.({ enabled: e.target.checked })
                        }
                        className="w-4 h-4 rounded text-indigo-600"
                      />
                      <span className="text-xs font-bold text-slate-200">Auto-Run Enabled</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                  <div className="text-[11px] text-slate-400">
                    <span className="text-amber-300 font-bold">
                      {nightQueue?.counts?.queued ?? 0}
                    </span>{' '}
                    waiting ·{' '}
                    <span className="text-indigo-300 font-bold">
                      {nightQueue?.counts?.pendingApproval ?? 0}
                    </span>{' '}
                    pending approval
                    {nightQueue?.config?.lastRunSummary && (
                      <span className="block text-[10px] text-slate-500 mt-0.5">
                        Last run: {nightQueue.config.lastRunSummary}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={isRunningNightQueue}
                    onClick={() => void onRunNightQueueNow?.({ maxItems: 5 })}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {isRunningNightQueue ? 'Running Queue...' : 'Run Queue Now'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
