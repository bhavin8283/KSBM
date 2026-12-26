import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import sharp, { type OverlayOptions } from 'sharp';
import { getServerGeminiClient, isServerGeminiConfigured } from './geminiClient.ts';
import { generateAiHordeBackground, getAiHordeConfigStatus } from './socialAiHorde.ts';

export const SOCIAL_MEDIA_BUCKET = 'social-media';
const CLOUDFLARE_API_ORIGIN = 'https://api.cloudflare.com';
const GRAPH_API_ORIGIN = 'https://graph.facebook.com';
const QUEUE_FILE = path.resolve(process.cwd(), '.ksbm-data', 'social-night-queue.json');
const MAX_RETRIES = 3;
const BETWEEN_ITEMS_DELAY_MS = 2000;
const WORKER_INTERVAL_MS = 5 * 60 * 1000; // Check every 5 minutes
const FETCH_TIMEOUT_MS = 28000;

export type NightQueueStatus =
  | 'queued_for_ai'
  | 'processing'
  | 'pending_approval'
  | 'scheduled'
  | 'published'
  | 'dry_run_posted'
  | 'failed';

export type WatermarkCorner = 'TL' | 'TR' | 'BL' | 'BR';

export interface NightQueueConfig {
  enabled: boolean;
  autoTimingEnabled: boolean;
  startHour: number; // 0-23 (default 23 = 11:00 PM)
  endHour: number; // 0-23 (default 4 = 4:00 AM)
  timezone: string; // default 'Australia/Brisbane' (AEST)
  lastRunAt: string | null;
  lastRunSummary: string | null;
}

export interface AutoTimingSlot {
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  label: string;
  reason: string;
}

export interface AutoTimingRecommendation {
  enabled: boolean;
  timezone: string;
  generationWindowLabel: string;
  recommendedGenHour: number;
  recommendedDate: string;
  recommendedTime: string;
  recommendedLabel: string;
  recommendedPlatform: 'Both' | 'Facebook' | 'Instagram';
  reason: string;
  alternativeSlots: AutoTimingSlot[];
}

export interface NightQueueAuditEntry {
  id: string;
  action: string;
  details: string;
  actor: string;
  timestamp: string;
}

export interface NightQueuePost {
  id: string;
  productName: string;
  brand: string;
  flavor: string;
  price: string;
  promoMessage: string;
  category: string;
  platform: 'Facebook' | 'Instagram' | 'Both';
  useLogo: boolean;
  logoUrl?: string;
  logoCorner?: WatermarkCorner;
  logoSizePercent?: number;
  logoOpacity?: number;
  storeName: string;
  storeAddress: string;
  defaultCTA: string;
  rawImageUrl: string;
  finalImageUrl?: string;
  backgroundPrompt?: string;
  brandColors: string[];
  headline?: string;
  caption: string;
  captions: Array<{ type: string; content: string }>;
  hashtags: string[];
  searchNotes?: string;
  grounded?: boolean;
  providerUsed?: 'cloudflare' | 'ai-horde' | 'local';
  status: NightQueueStatus;
  retryCount: number;
  maxRetries: number;
  lastError?: string;
  scheduledDate?: string;
  scheduledTime?: string;
  scheduledAt?: string;
  autoTimingReason?: string;
  publishedAt?: string;
  fbPostId?: string;
  igMediaId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface PersistedQueueState {
  config: NightQueueConfig;
  items: NightQueuePost[];
  auditTrail: NightQueueAuditEntry[];
}

const DEFAULT_CONFIG: NightQueueConfig = {
  enabled: true,
  autoTimingEnabled: true,
  startHour: 23,
  endHour: 4,
  timezone: 'Australia/Brisbane',
  lastRunAt: null,
  lastRunSummary: null,
};

let isProcessingQueue = false;
let workerTimer: ReturnType<typeof setInterval> | null = null;

function ensureQueueDir() {
  const dir = path.dirname(QUEUE_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function loadState(): PersistedQueueState {
  try {
    if (fs.existsSync(QUEUE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf8')) as Partial<PersistedQueueState>;
      return {
        config: { ...DEFAULT_CONFIG, ...(parsed.config || {}) },
        items: Array.isArray(parsed.items) ? parsed.items : [],
        auditTrail: Array.isArray(parsed.auditTrail) ? parsed.auditTrail.slice(0, 120) : [],
      };
    }
  } catch {
    // Fallback to clean state if file unreadable
  }
  return { config: { ...DEFAULT_CONFIG }, items: [], auditTrail: [] };
}

function saveState(state: PersistedQueueState) {
  try {
    ensureQueueDir();
    fs.writeFileSync(
      QUEUE_FILE,
      JSON.stringify(
        {
          config: state.config,
          items: state.items.slice(0, 200),
          auditTrail: state.auditTrail.slice(0, 120),
        },
        null,
        2
      ),
      'utf8'
    );
  } catch (err) {
    console.warn('[social-queue] Failed to persist local queue state:', err);
  }
}

function getSupabaseServerCreds(): { url: string; key: string } | null {
  const serverUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const viteUrl = (process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const url = serverUrl || viteUrl;
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const key = serviceKey || anonKey;
  if (!url || !key) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }
  return { url, key };
}

function getServerSupabase(): SupabaseClient | null {
  const creds = getSupabaseServerCreds();
  if (!creds) return null;
  return createClient(creds.url, creds.key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function getMetaEnv() {
  const rawVer = (process.env.META_GRAPH_VERSION || 'v22.0').trim();
  return {
    pageId: (process.env.META_PAGE_ID || '').trim(),
    pageToken: (process.env.META_PAGE_ACCESS_TOKEN || '').trim(),
    igAccountId: (process.env.META_IG_ACCOUNT_ID || '').trim(),
    graphVersion: /^v\d+\.\d+$/.test(rawVer) ? rawVer : 'v22.0',
  };
}

function getCloudflareEnv() {
  return {
    accountId: (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
    apiToken: (process.env.CLOUDFLARE_AI_TOKEN || '').trim(),
  };
}

function isSafeHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function parseDataUrl(input: string): { mimeType: string; base64: string; buffer: Buffer } | null {
  const match = input.match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const mimeType = match[1].trim().toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64, 'base64');
  return { mimeType, base64, buffer };
}

function sanitizeFileSegment(raw: string, fallback = 'asset'): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/\.{2,}/g, '.')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || fallback
  );
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeHex(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
    return raw.trim();
  }
  return fallback;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function recordAudit(action: string, details: string, actor = 'Night Queue Worker') {
  const entry: NightQueueAuditEntry = {
    id: `aq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    action,
    details,
    actor,
    timestamp: new Date().toISOString(),
  };
  const state = loadState();
  state.auditTrail = [entry, ...state.auditTrail].slice(0, 120);
  saveState(state);

  const supabase = getServerSupabase();
  if (supabase) {
    try {
      await supabase.from('social_audit_logs').insert({
        action,
        details,
        actor,
        created_at: entry.timestamp,
      });
    } catch {
      // Non-fatal if social_audit_logs is not created yet
    }
  }
}

async function logTokenUsage(action: string, modelName: string, promptChars: number, completionChars: number) {
  const supabase = getServerSupabase();
  if (!supabase) return;
  const promptTokens = Math.max(30, Math.round(promptChars / 4));
  const completionTokens = Math.max(20, Math.round(completionChars / 4));
  try {
    await supabase.from('social_token_usage').insert({
      action,
      model_name: modelName,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      actor: 'Night Queue Worker',
      created_at: new Date().toISOString(),
    });
  } catch {
    // Non-fatal if table does not exist yet
  }
}

async function tryUploadToBucket(
  buffer: Buffer,
  mimeType: string,
  filenameHint: string,
  folder: string
): Promise<string | null> {
  const supabase = getServerSupabase();
  if (!supabase) return null;
  const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
  const safeBase = sanitizeFileSegment(filenameHint, 'queue-post');
  const storagePath = `${sanitizeFileSegment(folder, 'queue')}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${safeBase}.${ext}`;
  try {
    const { error } = await supabase.storage
      .from(SOCIAL_MEDIA_BUCKET)
      .upload(storagePath, buffer, {
        contentType: mimeType,
        upsert: false,
        cacheControl: '3600',
      });
    if (error) return null;
    const { data } = supabase.storage.from(SOCIAL_MEDIA_BUCKET).getPublicUrl(storagePath);
    if (data?.publicUrl && isSafeHttpsUrl(data.publicUrl)) {
      try {
        await supabase.from('social_media_assets').insert({
          storage_path: storagePath,
          public_url: data.publicUrl,
          mime_type: mimeType,
          size_bytes: buffer.length,
          created_at: new Date().toISOString(),
        });
      } catch {
        // Non-fatal
      }
      return data.publicUrl;
    }
    return null;
  } catch {
    return null;
  }
}

async function syncPostToSupabase(item: NightQueuePost) {
  const supabase = getServerSupabase();
  if (!supabase) return;
  try {
    // Best-effort upsert supporting upgraded social_posts schema; falls back to core columns
    const extendedPayload = {
      id: item.id,
      product_id: item.id,
      platform: item.platform,
      caption: item.caption || '',
      hashtags: item.hashtags || [],
      image_url: item.finalImageUrl || item.rawImageUrl,
      raw_image_url: item.rawImageUrl,
      brand: item.brand,
      flavor: item.flavor,
      price: item.price,
      promo_message: item.promoMessage,
      use_logo: item.useLogo,
      headline: item.headline || null,
      background_prompt: item.backgroundPrompt || null,
      brand_colors: item.brandColors || [],
      provider_used: item.providerUsed || null,
      retry_count: item.retryCount,
      last_error: item.lastError || null,
      status: item.status,
      fb_post_id: item.fbPostId || null,
      ig_media_id: item.igMediaId || null,
      scheduled_at: item.scheduledAt || null,
      published_at: item.publishedAt || null,
      updated_at: item.updatedAt,
      created_at: item.createdAt,
    };
    const { error } = await supabase.from('social_posts').upsert(extendedPayload, { onConflict: 'id' });
    if (error) {
      // Fallback to minimal base columns if extended columns haven't been added via SQL yet
      await supabase.from('social_posts').upsert(
        {
          id: item.id,
          product_id: item.id,
          platform: item.platform,
          caption: item.caption || '',
          hashtags: item.hashtags || [],
          image_url: item.finalImageUrl || item.rawImageUrl,
          status: item.status,
          fb_post_id: item.fbPostId || null,
          ig_media_id: item.igMediaId || null,
          published_at: item.publishedAt || null,
          created_at: item.createdAt,
        },
        { onConflict: 'id' }
      );
    }
  } catch {
    // Non-fatal if social_posts table isn't migrated yet
  }
}

async function resolveImageBuffer(src?: string): Promise<Buffer | null> {
  if (!src) return null;
  if (src.startsWith('data:')) {
    const parsed = parseDataUrl(src);
    return parsed ? parsed.buffer : null;
  }
  if (isSafeHttpsUrl(src)) {
    try {
      const resp = await fetchWithTimeout(src, { method: 'GET' }, 15000);
      if (!resp.ok) return null;
      const ab = await resp.arrayBuffer();
      return Buffer.from(ab);
    } catch {
      return null;
    }
  }
  return null;
}

export function getHourInTimezone(timezone: string, date = new Date()): number {
  try {
    const fmt = new Intl.DateTimeFormat('en-AU', {
      timeZone: timezone || 'Australia/Brisbane',
      hour: 'numeric',
      hour12: false,
    });
    const raw = Number(fmt.format(date));
    return raw === 24 ? 0 : raw;
  } catch {
    return date.getHours();
  }
}

export function isWithinNightWindow(config: NightQueueConfig, date = new Date()): boolean {
  const hour = getHourInTimezone(config.timezone, date);
  const start = ((config.startHour % 24) + 24) % 24;
  const end = ((config.endHour % 24) + 24) % 24;
  if (start === end) return true;
  if (start < end) {
    return hour >= start && hour < end;
  }
  // Wrap-around window (e.g. 23 -> 4 means 23, 0, 1, 2, 3)
  return hour >= start || hour < end;
}

function getCounts(items: NightQueuePost[]) {
  return {
    queued: items.filter((i) => i.status === 'queued_for_ai').length,
    processing: items.filter((i) => i.status === 'processing').length,
    pendingApproval: items.filter((i) => i.status === 'pending_approval').length,
    scheduled: items.filter((i) => i.status === 'scheduled').length,
    published: items.filter((i) => i.status === 'published' || i.status === 'dry_run_posted').length,
    failed: items.filter((i) => i.status === 'failed').length,
  };
}

function formatHour12(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12:00 AM';
  if (h === 12) return '12:00 PM';
  return h < 12 ? `${h}:00 AM` : `${h - 12}:00 PM`;
}

function getLocalDateParts(timezone: string, date: Date): { dateStr: string; hour: number; minute: number; weekday: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'Australia/Brisbane',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hour12: false,
    }).formatToParts(date);
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    const rawHour = Number(map.hour || '0');
    const hour = rawHour === 24 ? 0 : rawHour;
    const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return {
      dateStr: `${map.year}-${map.month}-${map.day}`,
      hour,
      minute: Number(map.minute || '0'),
      weekday: weekdayMap[map.weekday || 'Mon'] ?? 1,
    };
  } catch {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return { dateStr: `${y}-${m}-${d}`, hour: date.getHours(), minute: date.getMinutes(), weekday: date.getDay() };
  }
}

function getCategorySlotTemplates(category: string, isWeekend: boolean): Array<{ hour: number; minute: number; label: string; reason: string }> {
  const cat = (category || '').toLowerCase();
  if (isWeekend) {
    if (cat.includes('ice cream')) {
      return [
        { hour: 14, minute: 0, label: '2:00 PM Weekend Treat', reason: 'Peak warm afternoon weekend foot traffic.' },
        { hour: 18, minute: 30, label: '6:30 PM Evening Treat', reason: 'High after-dinner family engagement.' },
        { hour: 10, minute: 30, label: '10:30 AM Weekend Run', reason: 'Relaxed mid-morning local browsing.' },
      ];
    }
    return [
      { hour: 9, minute: 30, label: '9:30 AM Weekend Morning', reason: 'High Saturday/Sunday local scroll window.' },
      { hour: 13, minute: 0, label: '1:00 PM Weekend Lunch', reason: 'Strong midday impulse & grab-and-go reach.' },
      { hour: 17, minute: 30, label: '5:30 PM Weekend Evening', reason: 'Prime evening convenience-store snack window.' },
    ];
  }
  if (cat.includes('energy') || cat.includes('dairy') || cat.includes('milk') || cat.includes('coffee')) {
    return [
      { hour: 7, minute: 15, label: '7:15 AM Morning Boost', reason: 'Matches Townsville morning commute & tradie coffee run.' },
      { hour: 12, minute: 0, label: '12:00 PM Lunch Refuel', reason: 'Peak midday energy-drink and chilled-drink window.' },
      { hour: 15, minute: 0, label: '3:00 PM Afternoon Slump', reason: 'High engagement for quick pick-me-up deals.' },
    ];
  }
  if (cat.includes('ice cream')) {
    return [
      { hour: 14, minute: 30, label: '2:30 PM Afternoon Heat', reason: 'Peak Townsville warm-weather impulse window.' },
      { hour: 19, minute: 0, label: '7:00 PM After-Dinner Treat', reason: 'Strong evening sweet-treat scrolling on Facebook & IG.' },
      { hour: 12, minute: 15, label: '12:15 PM Lunch Cool-Down', reason: 'Midday heat refreshment traffic.' },
    ];
  }
  if (cat.includes('snack') || cat.includes('confection') || cat.includes('soft drink')) {
    return [
      { hour: 15, minute: 30, label: '3:30 PM After-School / Break', reason: 'Peak afternoon snack & cold drink demand.' },
      { hour: 18, minute: 0, label: '6:00 PM Evening Cravings', reason: 'Strong dinner-to-evening social engagement.' },
      { hour: 11, minute: 45, label: '11:45 AM Lunch Pairing', reason: 'Great time for combo & cold drink promos.' },
    ];
  }
  return [
    { hour: 11, minute: 30, label: '11:30 AM Lunch Rush', reason: 'Top all-round engagement slot for local specials.' },
    { hour: 17, minute: 30, label: '5:30 PM Drive-Home Stop', reason: 'Reaches commuters heading past Queens Rd.' },
    { hour: 7, minute: 30, label: '7:30 AM Morning Run', reason: 'Strong early local convenience reach.' },
  ];
}

export function computeAutoTimingRecommendation(
  category = 'Convenience Store Promotions',
  configOverride?: NightQueueConfig,
  existingItems?: NightQueuePost[]
): AutoTimingRecommendation {
  const state = configOverride && existingItems ? null : loadState();
  const cfg = configOverride || state!.config;
  const items = existingItems || state!.items;
  const tz = cfg.timezone || 'Australia/Brisbane';
  const now = new Date();

  // Build set of already-booked date+time slots to prevent clustering
  const booked = new Set(
    items
      .filter((i) => i.status === 'scheduled' && i.scheduledDate && i.scheduledTime)
      .map((i) => `${i.scheduledDate} ${i.scheduledTime}`)
  );

  const slots: AutoTimingSlot[] = [];
  for (let dayOffset = 0; dayOffset <= 3 && slots.length < 4; dayOffset++) {
    const probeDate = new Date(now.getTime() + dayOffset * 24 * 60 * 60 * 1000);
    const local = getLocalDateParts(tz, probeDate);
    const isWeekend = local.weekday === 0 || local.weekday === 6;
    const templates = getCategorySlotTemplates(category, isWeekend);
    const nowLocal = getLocalDateParts(tz, now);

    for (const tpl of templates) {
      // Skip slots in the past (give at least 30 min buffer)
      if (dayOffset === 0) {
        const slotMins = tpl.hour * 60 + tpl.minute;
        const currentMins = nowLocal.hour * 60 + nowLocal.minute + 30;
        if (slotMins <= currentMins) continue;
      }
      const timeStr = `${String(tpl.hour).padStart(2, '0')}:${String(tpl.minute).padStart(2, '0')}`;
      const key = `${local.dateStr} ${timeStr}`;
      if (booked.has(key)) continue;

      const dayWord = dayOffset === 0 ? 'Today' : dayOffset === 1 ? 'Tomorrow' : local.dateStr;
      slots.push({
        date: local.dateStr,
        time: timeStr,
        label: `${dayWord} · ${tpl.label}`,
        reason: tpl.reason,
      });
      if (slots.length >= 4) break;
    }
  }

  const best = slots[0] || {
    date: getLocalDateParts(tz, new Date(now.getTime() + 24 * 60 * 60 * 1000)).dateStr,
    time: '11:30',
    label: 'Tomorrow · 11:30 AM Lunch Rush',
    reason: 'Default peak local engagement slot.',
  };

  const genWindowLabel = `${formatHour12(cfg.startHour)} – ${formatHour12(cfg.endHour)} AEST`;
  const recommendedGenHour = (cfg.startHour + 2) % 24;

  return {
    enabled: cfg.autoTimingEnabled !== false,
    timezone: tz,
    generationWindowLabel: genWindowLabel,
    recommendedGenHour,
    recommendedDate: best.date,
    recommendedTime: best.time,
    recommendedLabel: best.label,
    recommendedPlatform: 'Both',
    reason: `${best.reason} AI backgrounds generate quietly during ${genWindowLabel}.`,
    alternativeSlots: slots.slice(1, 4),
  };
}

export function getNightQueueSnapshot() {
  const state = loadState();
  const currentHour = getHourInTimezone(state.config.timezone);
  const autoTiming = computeAutoTimingRecommendation(
    'Convenience Store Promotions',
    state.config,
    state.items
  );
  return {
    config: state.config,
    currentHour,
    withinWindow: isWithinNightWindow(state.config),
    isProcessing: isProcessingQueue,
    autoTiming,
    aiHorde: getAiHordeConfigStatus(),
    counts: getCounts(state.items),
    items: state.items,
    auditTrail: state.auditTrail.slice(0, 25),
  };
}

export async function updateNightQueueConfig(
  updates: Partial<NightQueueConfig>,
  actor = 'Store Admin'
): Promise<NightQueueConfig> {
  const state = loadState();
  const startHour =
    updates.startHour !== undefined
      ? Math.min(23, Math.max(0, Math.floor(Number(updates.startHour))))
      : state.config.startHour;
  const endHour =
    updates.endHour !== undefined
      ? Math.min(23, Math.max(0, Math.floor(Number(updates.endHour))))
      : state.config.endHour;
  const timezone =
    typeof updates.timezone === 'string' && updates.timezone.trim()
      ? updates.timezone.trim()
      : state.config.timezone;

  state.config = {
    ...state.config,
    enabled: typeof updates.enabled === 'boolean' ? updates.enabled : state.config.enabled,
    autoTimingEnabled:
      typeof updates.autoTimingEnabled === 'boolean'
        ? updates.autoTimingEnabled
        : state.config.autoTimingEnabled,
    startHour,
    endHour,
    timezone,
  };
  saveState(state);
  await recordAudit(
    'Night Window Updated',
    `enabled=${state.config.enabled}, autoTiming=${state.config.autoTimingEnabled}, window=${startHour}:00–${endHour}:00 ${timezone}`,
    actor
  );
  return state.config;
}

export interface EnqueuePostInput {
  imageUrl: string;
  productName?: string;
  brand?: string;
  flavor?: string;
  price?: string;
  promoMessage?: string;
  category?: string;
  platform?: 'Facebook' | 'Instagram' | 'Both';
  useLogo?: boolean;
  logoUrl?: string;
  logoCorner?: WatermarkCorner;
  logoSizePercent?: number;
  logoOpacity?: number;
  storeName?: string;
  storeAddress?: string;
  defaultCTA?: string;
  scheduledDate?: string;
  scheduledTime?: string;
  createdBy?: string;
}

export async function enqueueNightQueuePost(input: EnqueuePostInput): Promise<NightQueuePost> {
  const rawImg = (input.imageUrl || '').trim();
  if (!rawImg) {
    throw new Error('Product photo is required to queue a post.');
  }

  // Try uploading raw photo to public Supabase social-media bucket; fall back to keeping data URL locally
  let storedRawUrl = rawImg;
  if (rawImg.startsWith('data:')) {
    const parsed = parseDataUrl(rawImg);
    if (parsed && parsed.mimeType.startsWith('image/')) {
      const uploaded = await tryUploadToBucket(
        parsed.buffer,
        parsed.mimeType,
        input.productName || input.brand || 'raw-product',
        'queue-raw'
      );
      if (uploaded) storedRawUrl = uploaded;
    }
  }

  const state = loadState();
  const autoRec =
    state.config.autoTimingEnabled && (!input.scheduledDate || !input.scheduledTime)
      ? computeAutoTimingRecommendation(input.category, state.config, state.items)
      : null;

  const now = new Date().toISOString();
  const id = `nq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const item: NightQueuePost = {
    id,
    productName: (input.productName || '').trim() || (input.brand || '').trim() || 'Store Special',
    brand: (input.brand || '').trim(),
    flavor: (input.flavor || '').trim(),
    price: (input.price || '').trim(),
    promoMessage: (input.promoMessage || '').trim(),
    category: (input.category || 'Convenience Store Promotions').trim(),
    platform: input.platform || 'Both',
    useLogo: input.useLogo !== false,
    logoUrl: input.logoUrl || undefined,
    logoCorner: input.logoCorner || 'BR',
    logoSizePercent: Math.min(40, Math.max(8, Number(input.logoSizePercent) || 18)),
    logoOpacity: Math.min(1, Math.max(0.15, Number(input.logoOpacity) || 0.9)),
    storeName: (input.storeName || 'Kwik Stop').trim(),
    storeAddress: (input.storeAddress || '92 Queens Rd, Hermit Park QLD 4812').trim(),
    defaultCTA: (input.defaultCTA || 'Pop in to Kwik Stop — 92 Queens Rd today!').trim(),
    rawImageUrl: storedRawUrl,
    brandColors: ['#0f172a', '#1e1b4b', '#38bdf8'],
    caption: '',
    captions: [],
    hashtags: [],
    status: 'queued_for_ai',
    retryCount: 0,
    maxRetries: MAX_RETRIES,
    scheduledDate: input.scheduledDate || autoRec?.recommendedDate || undefined,
    scheduledTime: input.scheduledTime || autoRec?.recommendedTime || undefined,
    autoTimingReason: autoRec ? `${autoRec.recommendedLabel} — ${autoRec.reason}` : undefined,
    createdBy: input.createdBy || 'Store Staff',
    createdAt: now,
    updatedAt: now,
  };

  state.items.unshift(item);
  saveState(state);

  await syncPostToSupabase(item);
  await recordAudit(
    'Night Queue Enqueued',
    `Queued "${item.productName}" (${item.platform}, useLogo=${item.useLogo}) for off-peak AI generation`,
    item.createdBy
  );
  return item;
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Continue
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    try {
      const parsed = JSON.parse(fenced[1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Continue
    }
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      const parsed = JSON.parse(trimmed.slice(first, last + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function runCreativeDirectorAi(item: NightQueuePost): Promise<{
  productName: string;
  brand: string;
  flavor: string;
  backgroundPrompt: string;
  brandColors: string[];
  headline: string;
  captions: Array<{ type: string; content: string }>;
  hashtags: string[];
  searchNotes: string;
  grounded: boolean;
}> {
  const fallbackHeadline =
    item.promoMessage ||
    (item.price ? `${item.productName} · ${item.price}` : `FRESH IN STORE`);
  const fallback = {
    productName: item.productName || 'Store Special',
    brand: item.brand || item.storeName,
    flavor: item.flavor || '',
    backgroundPrompt: `Commercial convenience-store studio backdrop for ${item.brand} ${item.productName} ${item.flavor}, dramatic rim lighting, sleek dark podium, completely empty center stage for real product cutout, no text, no logos, no bottles`,
    brandColors: ['#082f49', '#0f172a', '#38bdf8'],
    headline: fallbackHeadline.slice(0, 32).toUpperCase(),
    captions: [
      {
        type: 'Fun',
        content: `✨ ${item.brand ? `${item.brand} ` : ''}${item.productName}${item.flavor ? ` (${item.flavor})` : ''} is in stock at ${item.storeName}! ${item.promoMessage ? `${item.promoMessage} ` : ''}${item.price ? `Grab it for ${item.price}! ` : ''}🎉\n\n${item.defaultCTA}`,
      },
      {
        type: 'Promotional',
        content: `🔥 In-Store Special: ${item.productName}${item.price ? ` — ${item.price}` : ''}! ${item.promoMessage || 'Available chilled & ready to grab today.'}\n\n${item.defaultCTA}`,
      },
      {
        type: 'Sales Focused',
        content: `Ready for ${item.productName}? Swing by ${item.storeName} (${item.storeAddress}) today and grab yours while stocked! 🛒\n\n${item.defaultCTA}`,
      },
    ],
    hashtags: [
      '#KwikStop',
      '#HermitPark',
      '#Townsville',
      '#TownsvilleLocal',
      '#ConvenienceStore',
      '#InStoreNow',
      '#LocalSpecial',
    ],
    searchNotes: 'Generated using local creative blueprint (add GEMINI_API_KEY for live Google Search grounding).',
    grounded: false,
  };

  if (!isServerGeminiConfigured()) {
    return fallback;
  }

  const ai = getServerGeminiClient();
  const promptText = `You are a multi-phase Retail Creative Director for ${item.storeName} (${item.storeAddress}), a local Australian convenience store in Hermit Park, Townsville QLD.

Phase 1 — Inspect the product photo (if provided) and use Google Search to verify official brand, flavour profile, pack size, and retail highlights.
Staff notes:
- Brand: ${item.brand || 'not provided'}
- Product Name: ${item.productName || 'not provided'}
- Flavour/Variant: ${item.flavor || 'not provided'}
- Price/Deal: ${item.price || 'not provided'}
- Promo Message: ${item.promoMessage || 'not provided'}
- Category: ${item.category}

Phase 2 — Art Direction (DO NOT redraw the product):
Design a studio backdrop prompt leaving a clean empty center podium for our real product photo, plus 3 cohesive hex brand colors.

Phase 3 — Social Copy:
Write a short punchy headline (max 28 chars, uppercase friendly), 3 ready-to-post Facebook/Instagram captions with emojis & local CTA ("${item.defaultCTA}"), and up to 12 hashtags.

Return ONLY valid JSON:
{
  "productName": "Full verified product name",
  "brand": "Verified brand name",
  "flavor": "Verified flavour/variant",
  "backgroundPrompt": "Studio backdrop prompt only — empty center stage, no text, no logos, no product drawn",
  "brandColors": ["#darkBg", "#midAccent", "#highlight"],
  "headline": "SHORT PROMO HEADLINE",
  "captions": [
    { "type": "Fun", "content": "..." },
    { "type": "Promotional", "content": "..." },
    { "type": "Sales Focused", "content": "..." }
  ],
  "hashtags": ["#KwikStop", "#HermitPark", "#Townsville"],
  "searchNotes": "Brief verified product summary"
}`;

  const rawBuf = await resolveImageBuffer(item.rawImageUrl);
  const inputContent: Array<
    { type: 'text'; text: string } | { type: 'image'; data: string; mime_type: string }
  > = [];

  if (rawBuf && rawBuf.length > 0 && rawBuf.length < 12 * 1024 * 1024) {
    const resizedForAi = await sharp(rawBuf)
      .resize(768, 768, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    inputContent.push({
      type: 'image',
      data: resizedForAi.toString('base64'),
      mime_type: 'image/jpeg',
    });
  }
  inputContent.push({ type: 'text', text: promptText });

  let usedSearch = true;
  let interaction: { output_text?: string };
  try {
    interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: inputContent,
      tools: [{ type: 'google_search' }],
      store: false,
    });
  } catch (searchErr) {
    const msg = searchErr instanceof Error ? searchErr.message : String(searchErr);
    if (/429|quota|rate|resource_exhausted|google_search|grounding|tool/i.test(msg)) {
      usedSearch = false;
      console.warn('[social-night-queue] Google Search grounding hit quota/limit; retrying gemini-3.5-flash-lite without search:', msg.slice(0, 160));
      interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: inputContent,
        store: false,
      });
    } else {
      throw searchErr;
    }
  }

  const rawText = (interaction.output_text || '').trim();
  await logTokenUsage(
    usedSearch ? 'Night Queue Creative Director (Grounded)' : 'Night Queue Creative Director',
    'gemini-3.5-flash-lite',
    promptText.length,
    rawText.length
  );

  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    return {
      ...fallback,
      searchNotes: rawText.slice(0, 500) || fallback.searchNotes,
      grounded: usedSearch,
    };
  }

  const parsedColors = Array.isArray(parsed.brandColors)
    ? [
        safeHex(parsed.brandColors[0], '#082f49'),
        safeHex(parsed.brandColors[1], '#0f172a'),
        safeHex(parsed.brandColors[2], '#38bdf8'),
      ]
    : fallback.brandColors;

  const parsedCaptions = Array.isArray(parsed.captions)
    ? (parsed.captions as Array<{ type?: string; content?: string }>)
        .filter((c) => c && typeof c.content === 'string' && c.content.trim())
        .map((c) => ({ type: String(c.type || 'Fun'), content: String(c.content) }))
    : fallback.captions;

  const parsedHashtags = Array.isArray(parsed.hashtags)
    ? (parsed.hashtags as unknown[])
        .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
        .map((h) => (h.trim().startsWith('#') ? h.trim() : `#${h.trim().replace(/\s+/g, '')}`))
        .slice(0, 14)
    : fallback.hashtags;

  return {
    productName: typeof parsed.productName === 'string' && parsed.productName.trim() ? parsed.productName.trim() : fallback.productName,
    brand: typeof parsed.brand === 'string' && parsed.brand.trim() ? parsed.brand.trim() : fallback.brand,
    flavor: typeof parsed.flavor === 'string' && parsed.flavor.trim() ? parsed.flavor.trim() : fallback.flavor,
    backgroundPrompt:
      typeof parsed.backgroundPrompt === 'string' && parsed.backgroundPrompt.trim()
        ? parsed.backgroundPrompt.trim()
        : fallback.backgroundPrompt,
    brandColors: parsedColors,
    headline:
      typeof parsed.headline === 'string' && parsed.headline.trim()
        ? parsed.headline.trim().slice(0, 34)
        : fallback.headline,
    captions: parsedCaptions.length > 0 ? parsedCaptions : fallback.captions,
    hashtags: parsedHashtags.length > 0 ? parsedHashtags : fallback.hashtags,
    searchNotes:
      typeof parsed.searchNotes === 'string' && parsed.searchNotes.trim()
        ? parsed.searchNotes.trim()
        : usedSearch
          ? 'Verified via Gemini 3.5 Flash-Lite + Google Search.'
          : 'Generated via Gemini 3.5 Flash-Lite (vision + copy; search grounding quota limit reached).',
    grounded: usedSearch,
  };
}

async function generateBackgroundOnly(
  backgroundPrompt: string,
  brandColors: string[],
  trigger: 'cron' | 'manual' | 'api' = 'manual'
): Promise<{ buffer: Buffer; providerUsed: 'cloudflare' | 'ai-horde' | 'local' }> {
  // 1. Primary: Cloudflare Workers AI (flux-1-schnell)
  const cf = getCloudflareEnv();
  if (cf.accountId && cf.apiToken) {
    try {
      const cfPrompt = `${backgroundPrompt}. Background studio scenery ONLY, completely empty center space, no text, no labels, no logos, no products.`;
      const cfResp = await fetchWithTimeout(
        `${CLOUDFLARE_API_ORIGIN}/client/v4/accounts/${encodeURIComponent(cf.accountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ prompt: cfPrompt, steps: 4 }),
        },
        32000
      );

      if (cfResp.ok) {
        const ct = (cfResp.headers.get('content-type') || '').toLowerCase();
        let imgBuf: Buffer | null = null;
        if (ct.includes('application/json')) {
          const json = (await cfResp.json()) as { result?: { image?: string } };
          if (json.result?.image) {
            const b64 = json.result.image.replace(/^data:[^;]+;base64,/, '');
            imgBuf = Buffer.from(b64, 'base64');
          }
        } else {
          const ab = await cfResp.arrayBuffer();
          imgBuf = Buffer.from(ab);
        }
        if (imgBuf && imgBuf.length > 1000) {
          const resized = await sharp(imgBuf).resize(1080, 1080, { fit: 'cover' }).png().toBuffer();
          return { buffer: resized, providerUsed: 'cloudflare' };
        }
      }
    } catch {
      // Fall through cleanly to optional AI Horde / local studio gradient canvas
    }
  }

  // 2. Optional secondary/overnight: AI Horde (free community workers; only runs when checkbox enabled)
  const hordeCfg = getAiHordeConfigStatus();
  if (hordeCfg.enabled) {
    try {
      const hordeResult = await generateAiHordeBackground({
        prompt: backgroundPrompt,
        width: hordeCfg.maxWidth,
        height: hordeCfg.maxHeight,
        maxWaitMs: trigger === 'cron' ? 120000 : 45000,
        pollIntervalMs: 4500,
      });
      if (hordeResult.status === 'done') {
        return { buffer: hordeResult.buffer, providerUsed: 'ai-horde' };
      }
      console.warn(
        `[social-night-queue] AI Horde job ${hordeResult.jobId} still pending (wait=${hordeResult.waitTime ?? '?'}s); using local studio fallback.`
      );
    } catch (hordeErr) {
      console.warn(
        '[social-night-queue] AI Horde failed, falling back to Local Studio Canvas:',
        hordeErr instanceof Error ? hordeErr.message : String(hordeErr)
      );
    }
  }

  // 3. Final offline fallback: Zero-API Local Studio Gradient Canvas
  const [c1, c2, accent] = [
    safeHex(brandColors[0], '#082f49'),
    safeHex(brandColors[1], '#0f172a'),
    safeHex(brandColors[2], '#38bdf8'),
  ];
  const gradientSvg = `<svg width="1080" height="1080" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${c1}" />
        <stop offset="55%" stop-color="${c2}" />
        <stop offset="100%" stop-color="#020617" />
      </linearGradient>
      <radialGradient id="glow" cx="50%" cy="46%" r="52%">
        <stop offset="0%" stop-color="${accent}" stop-opacity="0.38" />
        <stop offset="55%" stop-color="${accent}" stop-opacity="0.08" />
        <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="podium" cx="50%" cy="79%" r="36%">
        <stop offset="0%" stop-color="${accent}" stop-opacity="0.28" />
        <stop offset="100%" stop-color="#020617" stop-opacity="0" />
      </radialGradient>
    </defs>
    <rect width="1080" height="1080" fill="url(#bg)" />
    <rect width="1080" height="1080" fill="url(#glow)" />
    <ellipse cx="540" cy="845" rx="380" ry="56" fill="#000000" fill-opacity="0.45" />
    <ellipse cx="540" cy="838" rx="340" ry="42" fill="url(#podium)" />
  </svg>`;

  const buffer = await sharp(Buffer.from(gradientSvg)).png().toBuffer();
  return { buffer, providerUsed: 'local' };
}

async function compositeFinal1080Post(params: {
  backgroundBuffer: Buffer;
  productBuffer: Buffer | null;
  headline: string;
  price: string;
  promoMessage: string;
  footerText: string;
  accentColor: string;
  useLogo: boolean;
  logoUrl?: string;
  logoCorner?: WatermarkCorner;
  logoSizePercent?: number;
  logoOpacity?: number;
}): Promise<Buffer> {
  const SIZE = 1080;
  const composites: OverlayOptions[] = [];

  // 1. Subtle soft drop shadow + crisp real product photo
  if (params.productBuffer) {
    try {
      const productImg = await sharp(params.productBuffer)
        .rotate() // respects EXIF orientation
        .resize(650, 590, { fit: 'inside', withoutEnlargement: false })
        .png()
        .toBuffer({ resolveWithObject: true });

      const pw = productImg.info.width;
      const ph = productImg.info.height;
      const left = Math.round((SIZE - pw) / 2);
      const top = Math.round((SIZE - ph) / 2) + 18;

      // Soft rounded plate + drop shadow behind the real photo so label text pops sharply
      const shadowSvg = `<svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <filter id="blur" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="24" />
          </filter>
        </defs>
        <rect x="${left - 12}" y="${top + 20}" width="${pw + 24}" height="${ph + 12}" rx="34" fill="#000000" fill-opacity="0.52" filter="url(#blur)" />
        <rect x="${left - 8}" y="${top - 8}" width="${pw + 16}" height="${ph + 16}" rx="28" fill="#ffffff" fill-opacity="0.08" stroke="#ffffff" stroke-opacity="0.22" stroke-width="2" />
      </svg>`;
      composites.push({ input: Buffer.from(shadowSvg), left: 0, top: 0 });

      const roundedMask = Buffer.from(
        `<svg width="${pw}" height="${ph}" xmlns="http://www.w3.org/2000/svg"><rect width="${pw}" height="${ph}" rx="24" fill="#fff"/></svg>`
      );
      const roundedProduct = await sharp(productImg.data)
        .composite([{ input: roundedMask, blend: 'dest-in' }])
        .png()
        .toBuffer();

      composites.push({ input: roundedProduct, left, top });
    } catch {
      // If product image fails to decode, keep clean backdrop + overlay
    }
  }

  // 2. Promo headline banner + price badge + store footer strip (SVG)
  const accent = safeHex(params.accentColor, '#38bdf8');
  const headlineText = (params.headline || params.promoMessage || '').trim().toUpperCase().slice(0, 34);
  const priceText = params.price.trim().toUpperCase().slice(0, 18);
  const footer = (params.footerText || 'Available at Kwik Stop — 92 Queens Rd').trim().slice(0, 56);

  const overlayParts: string[] = [];

  if (headlineText) {
    const pillWidth = Math.min(920, Math.max(320, headlineText.length * 26 + 96));
    const pillX = Math.round((SIZE - pillWidth) / 2);
    overlayParts.push(`
      <rect x="${pillX}" y="52" width="${pillWidth}" height="74" rx="37" fill="#020617" fill-opacity="0.78" stroke="${accent}" stroke-width="2.5" />
      <text x="540" y="100" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="34" font-weight="800" fill="#ffffff" letter-spacing="1.5">${escapeXml(headlineText)}</text>
    `);
  }

  if (priceText) {
    const badgeW = Math.min(340, Math.max(190, priceText.length * 24 + 68));
    const badgeX = 64;
    const badgeY = 824;
    overlayParts.push(`
      <rect x="${badgeX}" y="${badgeY}" width="${badgeW}" height="82" rx="41" fill="#f59e0b" />
      <text x="${badgeX + badgeW / 2}" y="${badgeY + 52}" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="34" font-weight="900" fill="#020617">${escapeXml(priceText)}</text>
    `);
  }

  overlayParts.push(`
    <rect x="0" y="958" width="1080" height="122" fill="#020617" fill-opacity="0.82" />
    <line x1="0" y1="958" x2="1080" y2="958" stroke="${accent}" stroke-opacity="0.45" stroke-width="2" />
    <text x="540" y="1028" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="29" font-weight="700" fill="#f8fafc">${escapeXml(footer)}</text>
  `);

  const textOverlaySvg = `<svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">${overlayParts.join('')}</svg>`;
  composites.push({ input: Buffer.from(textOverlaySvg), left: 0, top: 0 });

  // 3. Optional Business Logo Watermark
  if (params.useLogo && params.logoUrl) {
    const logoBuf = await resolveImageBuffer(params.logoUrl);
    if (logoBuf) {
      try {
        const targetW = Math.round((Math.min(40, Math.max(8, params.logoSizePercent || 18)) / 100) * SIZE);
        const opacity = Math.min(1, Math.max(0.15, params.logoOpacity ?? 0.9));
        const resizedLogo = await sharp(logoBuf)
          .resize(targetW, targetW, { fit: 'inside', withoutEnlargement: false })
          .ensureAlpha()
          .png()
          .toBuffer({ resolveWithObject: true });

        // Multiply alpha channel by opacity
        const raw = await sharp(resizedLogo.data).raw().toBuffer({ resolveWithObject: true });
        for (let i = 3; i < raw.data.length; i += 4) {
          raw.data[i] = Math.round(raw.data[i] * opacity);
        }
        const finalLogo = await sharp(raw.data, {
          raw: {
            width: raw.info.width,
            height: raw.info.height,
            channels: 4,
          },
        })
          .png()
          .toBuffer();

        const lw = raw.info.width;
        const lh = raw.info.height;
        const pad = 34;
        const corner = params.logoCorner || 'BR';
        const left = corner === 'TL' || corner === 'BL' ? pad : SIZE - lw - pad;
        const top = corner === 'TL' || corner === 'TR' ? pad + (headlineText && corner === 'TL' ? 96 : 0) : SIZE - lh - 134;

        composites.push({ input: finalLogo, left: Math.max(8, left), top: Math.max(8, top) });
      } catch {
        // Non-fatal if logo format cannot be decoded
      }
    }
  }

  return sharp(params.backgroundBuffer)
    .resize(SIZE, SIZE, { fit: 'cover' })
    .composite(composites)
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
}

export async function processNightQueue(options?: {
  maxItems?: number;
  postId?: string;
  trigger?: 'cron' | 'manual' | 'api';
}): Promise<{
  skipped: boolean;
  reason?: string;
  processed: number;
  succeeded: number;
  failed: number;
  results: Array<{ id: string; productName: string; status: NightQueueStatus; providerUsed?: string; error?: string }>;
}> {
  if (isProcessingQueue) {
    return {
      skipped: true,
      reason: 'Queue worker is already processing an item.',
      processed: 0,
      succeeded: 0,
      failed: 0,
      results: [],
    };
  }

  isProcessingQueue = true;
  const trigger = options?.trigger || 'manual';
  const maxItems = Math.min(Math.max(Number(options?.maxItems) || 5, 1), 10);
  const results: Array<{ id: string; productName: string; status: NightQueueStatus; providerUsed?: string; error?: string }> = [];
  let succeeded = 0;
  let failed = 0;

  try {
    const initialState = loadState();
    const candidates = options?.postId
      ? initialState.items.filter((i) => i.id === options.postId)
      : initialState.items
          .filter((i) => i.status === 'queued_for_ai' && i.retryCount < i.maxRetries)
          .reverse(); // oldest first

    const batch = candidates.slice(0, maxItems);
    if (batch.length === 0) {
      return {
        skipped: false,
        processed: 0,
        succeeded: 0,
        failed: 0,
        results: [],
      };
    }

    await recordAudit(
      'Night Queue Run Started',
      `trigger=${trigger}, batchSize=${batch.length}`,
      trigger === 'cron' ? 'Night Queue Timer' : 'StoreSocial Admin'
    );

    for (let idx = 0; idx < batch.length; idx++) {
      const targetId = batch[idx].id;

      // Mark processing
      {
        const s = loadState();
        const item = s.items.find((i) => i.id === targetId);
        if (!item) continue;
        item.status = 'processing';
        item.updatedAt = new Date().toISOString();
        saveState(s);
        await syncPostToSupabase(item);
      }

      const currentState = loadState();
      const item = currentState.items.find((i) => i.id === targetId);
      if (!item) continue;

      try {
        // 1. Creative Director AI (Gemini 3.5 Flash-Lite + Google Search)
        const creative = await runCreativeDirectorAi(item);

        // 2. Background-only generation (Cloudflare flux-1-schnell -> optional AI Horde -> local gradient canvas)
        const bg = await generateBackgroundOnly(creative.backgroundPrompt, creative.brandColors, trigger);

        // 3. Composite crisp 1080x1080 JPEG with real product photo + promo text + optional logo
        const productBuf = await resolveImageBuffer(item.rawImageUrl);
        const finalJpegBuf = await compositeFinal1080Post({
          backgroundBuffer: bg.buffer,
          productBuffer: productBuf,
          headline: creative.headline,
          price: item.price,
          promoMessage: item.promoMessage,
          footerText: item.defaultCTA || `Available at ${item.storeName}`,
          accentColor: creative.brandColors[2] || '#38bdf8',
          useLogo: item.useLogo,
          logoUrl: item.logoUrl,
          logoCorner: item.logoCorner,
          logoSizePercent: item.logoSizePercent,
          logoOpacity: item.logoOpacity,
        });

        // 4. Upload to Supabase social-media bucket (or data URL fallback)
        const uploadedUrl = await tryUploadToBucket(
          finalJpegBuf,
          'image/jpeg',
          `${creative.brand}-${creative.productName}-1080`,
          'queue-final'
        );
        const finalImageUrl =
          uploadedUrl || `data:image/jpeg;base64,${finalJpegBuf.toString('base64')}`;

        // 5. Save completed draft -> pending_approval
        const s = loadState();
        const savedItem = s.items.find((i) => i.id === targetId);
        if (savedItem) {
          savedItem.productName = creative.productName;
          savedItem.brand = creative.brand;
          savedItem.flavor = creative.flavor;
          savedItem.backgroundPrompt = creative.backgroundPrompt;
          savedItem.brandColors = creative.brandColors;
          savedItem.headline = creative.headline;
          savedItem.captions = creative.captions;
          savedItem.caption = creative.captions[0]?.content || savedItem.caption;
          savedItem.hashtags = creative.hashtags;
          savedItem.searchNotes = creative.searchNotes;
          savedItem.grounded = creative.grounded;
          savedItem.providerUsed = bg.providerUsed;
          savedItem.finalImageUrl = finalImageUrl;
          savedItem.status = 'pending_approval';
          savedItem.lastError = undefined;
          savedItem.updatedAt = new Date().toISOString();
          saveState(s);
          await syncPostToSupabase(savedItem);

          succeeded += 1;
          results.push({
            id: savedItem.id,
            productName: savedItem.productName,
            status: 'pending_approval',
            providerUsed: bg.providerUsed,
          });

          await recordAudit(
            'Night Queue Post Ready',
            `"${savedItem.productName}" -> pending_approval (provider=${bg.providerUsed}, grounded=${creative.grounded}, logo=${savedItem.useLogo})`
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Queue processing failed.';
        const s = loadState();
        const savedItem = s.items.find((i) => i.id === targetId);
        if (savedItem) {
          savedItem.retryCount += 1;
          savedItem.lastError = msg;
          savedItem.status = savedItem.retryCount >= savedItem.maxRetries ? 'failed' : 'queued_for_ai';
          savedItem.updatedAt = new Date().toISOString();
          saveState(s);
          await syncPostToSupabase(savedItem);

          failed += 1;
          results.push({
            id: savedItem.id,
            productName: savedItem.productName,
            status: savedItem.status,
            error: msg,
          });

          await recordAudit(
            'Night Queue Post Error',
            `"${savedItem.productName}" retry ${savedItem.retryCount}/${savedItem.maxRetries}: ${msg}`
          );
        }
      }

      // Pace requests gently for free-tier limits
      if (idx < batch.length - 1) {
        await new Promise((r) => setTimeout(r, BETWEEN_ITEMS_DELAY_MS));
      }
    }

    const endState = loadState();
    const summary = `Processed ${batch.length}: ${succeeded} ready for approval, ${failed} failed/retrying (${trigger})`;
    endState.config.lastRunAt = new Date().toISOString();
    endState.config.lastRunSummary = summary;
    saveState(endState);

    await recordAudit('Night Queue Run Completed', summary);

    return {
      skipped: false,
      processed: batch.length,
      succeeded,
      failed,
      results,
    };
  } finally {
    isProcessingQueue = false;
  }
}

export async function updateNightQueuePost(
  id: string,
  updates: Partial<
    Pick<
      NightQueuePost,
      | 'caption'
      | 'hashtags'
      | 'finalImageUrl'
      | 'platform'
      | 'price'
      | 'promoMessage'
      | 'headline'
      | 'status'
      | 'scheduledDate'
      | 'scheduledTime'
      | 'scheduledAt'
      | 'useLogo'
    >
  >,
  actor = 'Store Staff'
): Promise<NightQueuePost | null> {
  const state = loadState();
  const item = state.items.find((i) => i.id === id);
  if (!item) return null;

  if (typeof updates.caption === 'string') item.caption = updates.caption;
  if (Array.isArray(updates.hashtags)) {
    item.hashtags = updates.hashtags
      .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
      .map((h) => (h.trim().startsWith('#') ? h.trim() : `#${h.trim().replace(/\s+/g, '')}`));
  }
  if (typeof updates.finalImageUrl === 'string' && updates.finalImageUrl.trim()) {
    let nextImg = updates.finalImageUrl.trim();
    if (nextImg.startsWith('data:')) {
      const parsed = parseDataUrl(nextImg);
      if (parsed && parsed.mimeType.startsWith('image/')) {
        const uploaded = await tryUploadToBucket(
          parsed.buffer,
          parsed.mimeType,
          `${item.productName}-swap`,
          'queue-final'
        );
        if (uploaded) nextImg = uploaded;
      }
    }
    item.finalImageUrl = nextImg;
  }
  if (updates.platform) item.platform = updates.platform;
  if (typeof updates.price === 'string') item.price = updates.price;
  if (typeof updates.promoMessage === 'string') item.promoMessage = updates.promoMessage;
  if (typeof updates.headline === 'string') item.headline = updates.headline;
  if (typeof updates.useLogo === 'boolean') item.useLogo = updates.useLogo;
  if (updates.scheduledDate !== undefined) item.scheduledDate = updates.scheduledDate;
  if (updates.scheduledTime !== undefined) item.scheduledTime = updates.scheduledTime;
  if (updates.scheduledAt !== undefined) item.scheduledAt = updates.scheduledAt;
  if (updates.status) item.status = updates.status;

  item.updatedAt = new Date().toISOString();
  saveState(state);
  await syncPostToSupabase(item);

  if (updates.status === 'scheduled') {
    await recordAudit(
      'Night Queue Post Scheduled',
      `"${item.productName}" scheduled for ${item.scheduledDate || ''} ${item.scheduledTime || ''} (${item.platform})`,
      actor
    );
  }
  return item;
}

export async function regenerateNightQueuePost(
  id: string,
  runNow = false,
  actor = 'Store Staff'
): Promise<{ item: NightQueuePost | null; runResult?: Awaited<ReturnType<typeof processNightQueue>> }> {
  const state = loadState();
  const item = state.items.find((i) => i.id === id);
  if (!item) return { item: null };

  item.status = 'queued_for_ai';
  item.retryCount = 0;
  item.lastError = undefined;
  item.updatedAt = new Date().toISOString();
  saveState(state);
  await syncPostToSupabase(item);

  await recordAudit('Night Queue Regenerate', `Re-queued "${item.productName}" (runNow=${runNow})`, actor);

  if (runNow) {
    const runResult = await processNightQueue({ postId: id, maxItems: 1, trigger: 'manual' });
    const refreshed = loadState().items.find((i) => i.id === id) || null;
    return { item: refreshed, runResult };
  }
  return { item };
}

export async function deleteNightQueuePost(id: string): Promise<boolean> {
  const state = loadState();
  const before = state.items.length;
  state.items = state.items.filter((i) => i.id !== id);
  if (state.items.length === before) return false;
  saveState(state);

  const supabase = getServerSupabase();
  if (supabase) {
    try {
      await supabase.from('social_posts').delete().eq('id', id);
    } catch {
      // Non-fatal
    }
  }
  return true;
}

export async function approveAndPostQueueItem(
  id: string,
  actor = 'Store Manager'
): Promise<{
  success: boolean;
  dryRun: boolean;
  item: NightQueuePost | null;
  message: string;
  error?: string;
}> {
  const state = loadState();
  const item = state.items.find((i) => i.id === id);
  if (!item) {
    return { success: false, dryRun: false, item: null, message: 'Queue item not found.', error: 'Not found' };
  }

  const meta = getMetaEnv();
  const wantFb = item.platform === 'Facebook' || item.platform === 'Both';
  const wantIg = item.platform === 'Instagram' || item.platform === 'Both';
  const fbReady = Boolean(meta.pageId && meta.pageToken && /^\d{5,30}$/.test(meta.pageId));
  const igReady = Boolean(meta.igAccountId && meta.pageToken && /^\d{5,30}$/.test(meta.igAccountId));

  // Calm Dry Run Preview Posted fallback when META_* secrets are blank
  if ((!wantFb || !fbReady) && (!wantIg || !igReady)) {
    item.status = 'dry_run_posted';
    item.publishedAt = new Date().toISOString();
    item.updatedAt = item.publishedAt;
    saveState(state);
    await syncPostToSupabase(item);
    await recordAudit(
      'Approved (Dry Run Posted)',
      `"${item.productName}" marked as Dry Run Preview Posted (${item.platform}) — META_* secrets not configured.`,
      actor
    );
    return {
      success: true,
      dryRun: true,
      item,
      message: `Approved & marked as Dry Run Preview Posted (${item.platform}). Live Meta posting activates automatically once META_* secrets are configured.`,
    };
  }

  // Stage HTTPS image URL if still data URL
  let publicUrl = item.finalImageUrl || item.rawImageUrl;
  if (publicUrl.startsWith('data:')) {
    const parsed = parseDataUrl(publicUrl);
    if (parsed) {
      const uploaded = await tryUploadToBucket(
        parsed.buffer,
        parsed.mimeType,
        `${item.productName}-live`,
        'published'
      );
      if (uploaded) {
        publicUrl = uploaded;
        item.finalImageUrl = uploaded;
      }
    }
  }

  const hashtagLine = item.hashtags
    .filter((h) => !item.caption.includes(h))
    .join(' ');
  const fullCaption = [item.caption.trim(), hashtagLine].filter(Boolean).join('\n\n');

  let fbPostId: string | undefined;
  let igMediaId: string | undefined;
  const errors: string[] = [];

  if (wantFb && fbReady) {
    try {
      const form = new URLSearchParams();
      form.set('access_token', meta.pageToken);
      if (isSafeHttpsUrl(publicUrl)) {
        form.set('url', publicUrl);
        form.set('caption', fullCaption);
        const resp = await fetchWithTimeout(`${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.pageId}/photos`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
        const json = (await resp.json()) as { id?: string; post_id?: string; error?: { message?: string } };
        if (!resp.ok || json.error) throw new Error(json.error?.message || `FB HTTP ${resp.status}`);
        fbPostId = json.post_id || json.id;
      } else {
        form.set('message', fullCaption);
        const resp = await fetchWithTimeout(`${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.pageId}/feed`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
        const json = (await resp.json()) as { id?: string; error?: { message?: string } };
        if (!resp.ok || json.error) throw new Error(json.error?.message || `FB HTTP ${resp.status}`);
        fbPostId = json.id;
      }
    } catch (err) {
      errors.push(`Facebook: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  if (wantIg && igReady) {
    if (!isSafeHttpsUrl(publicUrl)) {
      errors.push('Instagram: requires public HTTPS image URL in Supabase social-media bucket.');
    } else {
      try {
        const createForm = new URLSearchParams();
        createForm.set('access_token', meta.pageToken);
        createForm.set('image_url', publicUrl);
        createForm.set('caption', fullCaption);
        const cResp = await fetchWithTimeout(`${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.igAccountId}/media`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: createForm.toString(),
        });
        const cJson = (await cResp.json()) as { id?: string; error?: { message?: string } };
        if (!cResp.ok || cJson.error || !cJson.id) {
          throw new Error(cJson.error?.message || `IG container HTTP ${cResp.status}`);
        }
        const pubForm = new URLSearchParams();
        pubForm.set('access_token', meta.pageToken);
        pubForm.set('creation_id', cJson.id);
        const pResp = await fetchWithTimeout(`${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.igAccountId}/media_publish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: pubForm.toString(),
        });
        const pJson = (await pResp.json()) as { id?: string; error?: { message?: string } };
        if (!pResp.ok || pJson.error) {
          throw new Error(pJson.error?.message || `IG publish HTTP ${pResp.status}`);
        }
        igMediaId = pJson.id;
      } catch (err) {
        errors.push(`Instagram: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }
  }

  if (fbPostId || igMediaId) {
    item.status = 'published';
    item.fbPostId = fbPostId;
    item.igMediaId = igMediaId;
    item.publishedAt = new Date().toISOString();
    item.updatedAt = item.publishedAt;
    saveState(state);
    await syncPostToSupabase(item);
    await recordAudit(
      'Approved & Published Live',
      `"${item.productName}" published (fb=${fbPostId || 'none'}, ig=${igMediaId || 'none'})`,
      actor
    );
    return {
      success: true,
      dryRun: false,
      item,
      message: errors.length > 0 ? `Published with warning: ${errors.join(' | ')}` : `Published live to ${item.platform}!`,
    };
  }

  const errMsg = errors.join(' | ') || 'Meta publishing failed.';
  await recordAudit('Live Publish Failed', `"${item.productName}": ${errMsg}`, actor);
  return { success: false, dryRun: false, item, message: errMsg, error: errMsg };
}

export function startSocialNightQueueWorker() {
  if (workerTimer) return;
  workerTimer = setInterval(() => {
    const state = loadState();
    if (!state.config.enabled) return;
    if (!isWithinNightWindow(state.config)) return;
    const hasQueued = state.items.some((i) => i.status === 'queued_for_ai' && i.retryCount < i.maxRetries);
    if (!hasQueued) return;
    void processNightQueue({ maxItems: 1, trigger: 'cron' });
  }, WORKER_INTERVAL_MS);
  if (typeof workerTimer.unref === 'function') {
    workerTimer.unref();
  }
  console.log('[KSBM] StoreSocial Night Queue worker armed (checks every 5 min during off-peak window).');
}

export function stopSocialNightQueueWorker() {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}
