import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import express, { type Request, type Response } from 'express';
import { getServerGeminiClient, isServerGeminiConfigured } from './geminiClient.ts';
import {
  checkAiHordeJob,
  fetchAiHordeResult,
  generateAiHordeBackground,
  getAiHordeConfigStatus,
  updateAiHordeConfig,
} from './socialAiHorde.ts';
import {
  approveAndPostQueueItem,
  computeAutoTimingRecommendation,
  deleteNightQueuePost,
  enqueueNightQueuePost,
  getNightQueueSnapshot,
  processNightQueue,
  regenerateNightQueuePost,
  updateNightQueueConfig,
  updateNightQueuePost,
} from './socialNightQueue.ts';

export const SOCIAL_MEDIA_BUCKET = 'social-media';

const ALLOWED_MEDIA_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/webm',
]);

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

const FETCH_TIMEOUT_MS = 25000;
const GRAPH_API_ORIGIN = 'https://graph.facebook.com';
const CLOUDFLARE_API_ORIGIN = 'https://api.cloudflare.com';
const POLLINATIONS_ORIGIN = 'https://image.pollinations.ai';

type ProviderKey = 'cloudflare' | 'ai-horde' | 'gemini' | 'pollinations' | 'local';

interface AttemptLog {
  provider: ProviderKey;
  status: 'success' | 'skipped' | 'failed';
  detail: string;
}

function getGraphVersion(): string {
  const raw = (process.env.META_GRAPH_VERSION || 'v22.0').trim();
  return /^v\d+\.\d+$/.test(raw) ? raw : 'v22.0';
}

function getMetaEnv() {
  const appId = (process.env.META_APP_ID || '').trim();
  const appSecret = (process.env.META_APP_SECRET || '').trim();
  const pageId = (process.env.META_PAGE_ID || '').trim();
  const pageToken = (process.env.META_PAGE_ACCESS_TOKEN || '').trim();
  const igAccountId = (process.env.META_IG_ACCOUNT_ID || '').trim();
  const graphVersion = getGraphVersion();
  return { appId, appSecret, pageId, pageToken, igAccountId, graphVersion };
}

function getCloudflareEnv() {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_AI_TOKEN || '').trim();
  return { accountId, apiToken };
}

function getSupabaseServerCreds(): {
  url: string;
  key: string;
  usingServiceRole: boolean;
  source: 'server-secret' | 'existing-ksbm';
} | null {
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
  return {
    url,
    key,
    usingServiceRole: Boolean(serviceKey),
    source: serverUrl && serviceKey ? 'server-secret' : 'existing-ksbm',
  };
}

let cachedSupabase: SupabaseClient | null = null;
let cachedSupabaseSig = '';

function getServerSupabase(): SupabaseClient | null {
  const creds = getSupabaseServerCreds();
  if (!creds) {
    cachedSupabase = null;
    cachedSupabaseSig = '';
    return null;
  }
  const sig = `${creds.url}::${creds.key.length}::${creds.usingServiceRole}`;
  if (cachedSupabase && cachedSupabaseSig === sig) return cachedSupabase;
  cachedSupabase = createClient(creds.url, creds.key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  cachedSupabaseSig = sig;
  return cachedSupabase;
}

function sanitizeFileSegment(raw: string, fallback = 'media'): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

function sanitizeFolder(raw: unknown): string {
  if (typeof raw !== 'string') return 'posts';
  const parts = raw
    .split('/')
    .map((p) => sanitizeFileSegment(p, ''))
    .filter(Boolean)
    .slice(0, 3);
  return parts.length > 0 ? parts.join('/') : 'posts';
}

function parseDataUrl(input: string): { mimeType: string; base64: string; buffer: Buffer } | null {
  const match = input.match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const mimeType = match[1].trim().toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64, 'base64');
  return { mimeType, base64, buffer };
}

function isSafeHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isAllowedRemoteImageUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return false;
    const creds = getSupabaseServerCreds();
    if (creds) {
      const sbOrigin = new URL(creds.url).origin;
      if (parsed.origin === sbOrigin) return true;
    }
    return false;
  } catch {
    return false;
  }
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

async function uploadBufferToSupabase(
  buffer: Buffer,
  mimeType: string,
  filenameHint: string,
  folderHint = 'posts'
): Promise<{ url: string; path: string; contentType: string; sizeBytes: number }> {
  if (!ALLOWED_MEDIA_MIME_TYPES.has(mimeType)) {
    throw new Error(`Unsupported media type: ${mimeType}. Allowed: JPEG, PNG, WebP, MP4, WebM.`);
  }
  if (buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`File exceeds maximum size of ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`);
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    throw new Error(
      'Supabase Storage is not configured on the server. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) in Settings > Secrets.'
    );
  }

  const ext = MIME_TO_EXT[mimeType] || 'bin';
  const baseName = sanitizeFileSegment(filenameHint.replace(/\.[^.]+$/, ''), 'social-asset');
  const folder = sanitizeFolder(folderHint);
  const uniqueName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${baseName}.${ext}`;
  const storagePath = `${folder}/${uniqueName}`;

  const { error: uploadError } = await supabase.storage
    .from(SOCIAL_MEDIA_BUCKET)
    .upload(storagePath, buffer, {
      contentType: mimeType,
      upsert: false,
      cacheControl: '3600',
    });

  if (uploadError) {
    throw new Error(
      `Supabase "${SOCIAL_MEDIA_BUCKET}" upload failed: ${uploadError.message}. Verify the public bucket and policies exist.`
    );
  }

  const { data } = supabase.storage.from(SOCIAL_MEDIA_BUCKET).getPublicUrl(storagePath);
  if (!data?.publicUrl || !isSafeHttpsUrl(data.publicUrl)) {
    throw new Error('Could not resolve a public HTTPS URL from Supabase Storage.');
  }

  return {
    url: data.publicUrl,
    path: storagePath,
    contentType: mimeType,
    sizeBytes: buffer.length,
  };
}

async function logSocialAudit(action: string, details: string, actor = 'StoreSocial Server') {
  const supabase = getServerSupabase();
  if (!supabase) return;
  try {
    await supabase.from('social_audit_logs').insert({
      action,
      details,
      actor,
      created_at: new Date().toISOString(),
    });
  } catch {
    // Non-fatal if social_audit_logs table is not created yet
  }
}

async function logSocialTokenUsage(
  action: string,
  modelName: string,
  promptChars: number,
  completionChars: number,
  actor = 'StoreSocial Server'
) {
  const supabase = getServerSupabase();
  if (!supabase) return;
  const promptTokens = Math.max(25, Math.round(promptChars / 4));
  const completionTokens = Math.max(15, Math.round(completionChars / 4));
  try {
    await supabase.from('social_token_usage').insert({
      action,
      model_name: modelName,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      actor,
      created_at: new Date().toISOString(),
    });
  } catch {
    // Non-fatal if social_token_usage table is not created yet
  }
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Try direct parse first
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Continue to fenced / substring extraction
  }

  // Try ```json ... ``` fenced block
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

  // Try outermost braces
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }

  return null;
}

function extractSearchSources(interaction: {
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      annotations?: Array<{ type?: string; url?: string; title?: string }>;
    }>;
  }>;
}): Array<{ url: string; title?: string }> {
  const byUrl = new Map<string, { url: string; title?: string }>();
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && isSafeHttpsUrl(ann.url)) {
              if (!byUrl.has(ann.url)) {
                byUrl.set(ann.url, { url: ann.url, title: ann.title });
              }
            }
          }
        }
      }
    }
  }
  return Array.from(byUrl.values()).slice(0, 8);
}

async function resolveImageInputForGemini(imageInput?: string): Promise<{
  mimeType: string;
  base64: string;
} | null> {
  if (!imageInput || typeof imageInput !== 'string') return null;
  if (imageInput.startsWith('data:image/')) {
    const parsed = parseDataUrl(imageInput);
    if (!parsed) return null;
    if (!ALLOWED_MEDIA_MIME_TYPES.has(parsed.mimeType) || parsed.buffer.length > 10 * 1024 * 1024) {
      return null;
    }
    return { mimeType: parsed.mimeType, base64: parsed.base64 };
  }
  if (isAllowedRemoteImageUrl(imageInput)) {
    const resp = await fetchWithTimeout(imageInput, {}, 12000);
    if (!resp.ok) return null;
    const ct = (resp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!ct.startsWith('image/')) return null;
    const ab = await resp.arrayBuffer();
    if (ab.byteLength > 10 * 1024 * 1024) return null;
    return { mimeType: ct, base64: Buffer.from(ab).toString('base64') };
  }
  return null;
}

function buildFallbackAnalysis(params: {
  productName?: string;
  brand?: string;
  flavor?: string;
  price?: string;
  category?: string;
  storeName: string;
  address: string;
  notes?: string;
}) {
  const name = params.productName?.trim() || 'Featured Convenience Special';
  const brand = params.brand?.trim() || 'Kwik Stop Pick';
  const flavor = params.flavor?.trim() || 'Classic / Chilled';
  const category = params.category?.trim() || 'Convenience Store Promotions';
  const priceTag = params.price?.trim() ? ` — ${params.price.trim()}` : '';
  const cta = `Pop in to ${params.storeName} (${params.address}) today!`;

  return {
    product: {
      name,
      brand,
      flavor,
      size: '',
      category,
      packagingType: 'Can / Pack',
      flavorProfile: `${flavor} refreshment stocked chilled in store.`,
      highlights: [
        `Freshly stocked at ${params.storeName}`,
        priceTag ? `Current offer: ${params.price?.trim()}` : 'Ready to grab on Queens Rd',
        'Perfect quick pick-me-up day or night',
      ],
      sellingPoints: [
        'Ice-cold from the chiller',
        'Local Hermit Park convenience',
        params.notes?.trim() || 'Limited shelf allocation',
      ],
      promotionalAppeal: `Grab ${brand} ${name}${priceTag} on your next stop at ${params.storeName}.`,
      targetAudience: 'Local Townsville commuters, tradies & weekend shoppers',
    },
    scenePrompts: [
      `Commercial studio product backdrop for ${brand} ${name}, crisp ice cubes and condensation droplets, dark slate pedestal, dramatic cool rim lighting, clean empty center space for product packshot, no text`,
      `Vibrant convenience store lifestyle background with neon blue and amber bokeh lights, glossy wet stone countertop, clean negative space in center, photorealistic commercial photography, no text`,
      `Warm Australian sunny tropical backdrop with palm leaf shadows on bright marble surface, refreshing citrus mist, minimalist empty center stage, no text`,
    ],
    captions: [
      {
        type: 'Fun',
        content: `⚡ Fresh in the fridge! Grab ${brand} ${name}${priceTag} today at ${params.storeName} 😎\n${cta}\n#KwikStop #HermitPark #Townsville #ColdDrinks`,
      },
      {
        type: 'Promotional',
        content: `🔥 IN STORE NOW: ${brand} ${name}${priceTag}! Chilled and ready when you need it.\n${cta}\n#KwikStopDeals #HermitPark #TownsvilleLocal`,
      },
      {
        type: 'Sales Focused',
        content: `Need a quick stop on Queens Rd? Pick up ${brand} ${name} (${flavor})${priceTag} while today’s shelf is stocked! 🛒\n${cta}\n#KwikStop #ShopLocalTownsville`,
      },
    ],
    hashtags: [
      '#KwikStop',
      '#HermitPark',
      '#Townsville',
      '#TownsvilleLocal',
      `#${brand.replace(/[^a-zA-Z0-9]/g, '') || 'FreshStock'}`,
      '#ColdDrinks',
      '#ConvenienceStore',
      '#OpenLate',
    ],
    sources: [] as Array<{ url: string; title?: string }>,
    searchNotes:
      'Generated locally (add GEMINI_API_KEY in Settings > Secrets for live vision scan + Google Search grounding).',
    grounded: false,
  };
}

export function createSocialRouter() {
  const router = express.Router();

  // Larger JSON body limit scoped strictly to /api/social for base64 media upload & AI image scan
  router.use(express.json({ limit: '25mb' }));

  // 1. Server-side readiness flags (NEVER returns secret values)
  router.get('/status', (_req: Request, res: Response) => {
    const meta = getMetaEnv();
    const cf = getCloudflareEnv();
    const sb = getSupabaseServerCreds();
    const geminiConfigured = isServerGeminiConfigured();
    const pollinationsConfigured = Boolean((process.env.POLLINATIONS_API_KEY || '').trim());
    const geminiImageEnabled =
      geminiConfigured && process.env.ENABLE_GEMINI_IMAGE_FALLBACK === 'true';

    const fbLive = Boolean(meta.pageId && meta.pageToken);
    const igLive = Boolean(meta.igAccountId && meta.pageToken);
    const mode: 'live' | 'dry-run' = fbLive || igLive ? 'live' : 'dry-run';

    res.json({
      mode,
      graphVersion: meta.graphVersion,
      geminiConfigured,
      geminiModel: 'gemini-3.5-flash-lite',
      supabaseConfigured: Boolean(sb),
      supabaseUsingServiceRole: Boolean(sb?.usingServiceRole),
      supabaseSource: sb ? sb.source : 'not-configured',
      mediaBucket: SOCIAL_MEDIA_BUCKET,
      metaConfigured: {
        appId: Boolean(meta.appId),
        appSecret: Boolean(meta.appSecret),
        pageId: Boolean(meta.pageId),
        pageToken: Boolean(meta.pageToken),
        igAccountId: Boolean(meta.igAccountId),
        facebookReady: fbLive,
        instagramReady: igLive,
      },
      imageProviders: {
        cloudflare: Boolean(cf.accountId && cf.apiToken),
        aiHorde: getAiHordeConfigStatus(),
        gemini: geminiImageEnabled,
        geminiKeyPresent: geminiConfigured,
        pollinations: pollinationsConfigured,
        pollinationsAvailable: true, // Supports free endpoint or API key
        local: true,
      },
    });
  });

  // 2. Test Facebook Page connection (real Meta Graph API v22.0)
  router.post('/test-facebook', async (_req: Request, res: Response) => {
    const meta = getMetaEnv();
    if (!meta.pageId || !meta.pageToken) {
      res.status(400).json({
        success: false,
        error:
          'META_PAGE_ID and META_PAGE_ACCESS_TOKEN are not configured in server secrets (Settings > Secrets).',
      });
      return;
    }
    if (!/^\d{5,30}$/.test(meta.pageId)) {
      res.status(400).json({ success: false, error: 'META_PAGE_ID must be numeric.' });
      return;
    }

    try {
      const url = new URL(`${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.pageId}`);
      url.searchParams.set('fields', 'id,name,fan_count,instagram_business_account');
      url.searchParams.set('access_token', meta.pageToken);

      const response = await fetchWithTimeout(url.toString(), { method: 'GET' }, 15000);
      const data = (await response.json()) as Record<string, unknown> & {
        error?: { message?: string; code?: number };
        instagram_business_account?: { id?: string };
      };

      if (!response.ok || data.error) {
        res.status(response.status || 502).json({
          success: false,
          error: data.error?.message || `Meta Graph API returned HTTP ${response.status}`,
          code: data.error?.code,
        });
        return;
      }

      res.json({
        success: true,
        accountName: String(data.name || 'Facebook Page'),
        pageId: String(data.id || meta.pageId),
        fanCount: Number(data.fan_count ?? 0),
        linkedIgAccountId: data.instagram_business_account?.id || null,
        graphVersion: meta.graphVersion,
        tokenStatus: 'Verified Live',
      });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to contact Meta Graph API.',
      });
    }
  });

  // 3. Test Instagram Business connection (real Meta Graph API v22.0)
  router.post('/test-instagram', async (_req: Request, res: Response) => {
    const meta = getMetaEnv();
    if (!meta.igAccountId || !meta.pageToken) {
      res.status(400).json({
        success: false,
        error:
          'META_IG_ACCOUNT_ID and META_PAGE_ACCESS_TOKEN are not configured in server secrets (Settings > Secrets).',
      });
      return;
    }
    if (!/^\d{5,30}$/.test(meta.igAccountId)) {
      res.status(400).json({ success: false, error: 'META_IG_ACCOUNT_ID must be numeric.' });
      return;
    }

    try {
      const url = new URL(`${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.igAccountId}`);
      url.searchParams.set('fields', 'id,username,followers_count,media_count');
      url.searchParams.set('access_token', meta.pageToken);

      const response = await fetchWithTimeout(url.toString(), { method: 'GET' }, 15000);
      const data = (await response.json()) as Record<string, unknown> & {
        error?: { message?: string; code?: number };
      };

      if (!response.ok || data.error) {
        res.status(response.status || 502).json({
          success: false,
          error: data.error?.message || `Meta Graph API returned HTTP ${response.status}`,
          code: data.error?.code,
        });
        return;
      }

      res.json({
        success: true,
        accountId: String(data.id || meta.igAccountId),
        username: String(data.username || ''),
        followersCount: Number(data.followers_count ?? 0),
        mediaCount: Number(data.media_count ?? 0),
        graphVersion: meta.graphVersion,
      });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to contact Instagram Graph API.',
      });
    }
  });

  // 4. Upload JPEG/PNG/WebP/MP4/WebM to public Supabase `social-media` bucket
  router.post('/upload-media', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        dataUrl?: string;
        base64?: string;
        mimeType?: string;
        filename?: string;
        folder?: string;
      };

      let mimeType = '';
      let buffer: Buffer | null = null;

      if (typeof body.dataUrl === 'string' && body.dataUrl.startsWith('data:')) {
        const parsed = parseDataUrl(body.dataUrl);
        if (!parsed) {
          res.status(400).json({ success: false, error: 'Invalid base64 data URL.' });
          return;
        }
        mimeType = parsed.mimeType;
        buffer = parsed.buffer;
      } else if (typeof body.base64 === 'string' && typeof body.mimeType === 'string') {
        mimeType = body.mimeType.trim().toLowerCase();
        buffer = Buffer.from(body.base64.replace(/\s+/g, ''), 'base64');
      } else {
        res.status(400).json({
          success: false,
          error: 'Provide either dataUrl or base64 + mimeType.',
        });
        return;
      }

      const uploaded = await uploadBufferToSupabase(
        buffer,
        mimeType,
        typeof body.filename === 'string' ? body.filename : 'upload',
        body.folder
      );

      // Optional non-fatal record in social_media_assets
      const supabase = getServerSupabase();
      if (supabase) {
        try {
          await supabase.from('social_media_assets').insert({
            storage_path: uploaded.path,
            public_url: uploaded.url,
            mime_type: uploaded.contentType,
            size_bytes: uploaded.sizeBytes,
            created_at: new Date().toISOString(),
          });
        } catch {
          // Non-fatal if table does not exist yet
        }
      }

      res.json({ success: true, ...uploaded, bucket: SOCIAL_MEDIA_BUCKET });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Media upload failed.',
      });
    }
  });

  // 5. Real Meta Graph API v22.0 Publish (FB Page + 2-step IG Business Container)
  router.post('/publish-now', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      productId?: string;
      platform?: 'Facebook' | 'Instagram' | 'Both';
      caption?: string;
      hashtags?: string[];
      imageUrl?: string;
      mediaType?: 'image' | 'video';
      filename?: string;
    };

    const platform = body.platform || 'Both';
    const captionBase = typeof body.caption === 'string' ? body.caption.trim() : '';
    const hashtags = Array.isArray(body.hashtags)
      ? body.hashtags.filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
      : [];
    const hashtagLine = hashtags
      .map((h) => (h.trim().startsWith('#') ? h.trim() : `#${h.trim().replace(/\s+/g, '')}`))
      .filter((h) => !captionBase.includes(h))
      .join(' ');
    const fullCaption = [captionBase, hashtagLine].filter(Boolean).join('\n\n').trim();

    const meta = getMetaEnv();
    const wantFb = platform === 'Facebook' || platform === 'Both';
    const wantIg = platform === 'Instagram' || platform === 'Both';
    const fbReady = Boolean(meta.pageId && meta.pageToken && /^\d{5,30}$/.test(meta.pageId));
    const igReady = Boolean(meta.igAccountId && meta.pageToken && /^\d{5,30}$/.test(meta.igAccountId));

    if ((wantFb && !fbReady && !wantIg) || (!fbReady && !igReady)) {
      await logSocialAudit(
        'Dry Run Publish',
        `Product ${body.productId || 'unknown'} queued locally (${platform}) — Meta tokens not configured.`
      );
      res.json({
        success: true,
        dryRun: true,
        status: 'dry-run',
        message:
          'Dry Run Mode: Meta Page/Instagram server secrets are not configured yet. Post saved locally only.',
      });
      return;
    }

    // Ensure we have a public HTTPS URL for Meta Graph API
    let publicMediaUrl = '';
    let isVideo = body.mediaType === 'video';
    try {
      if (typeof body.imageUrl === 'string' && body.imageUrl.startsWith('data:')) {
        const parsed = parseDataUrl(body.imageUrl);
        if (!parsed) {
          res.status(400).json({ success: false, error: 'Invalid media data URL.' });
          return;
        }
        isVideo = parsed.mimeType.startsWith('video/');
        const uploaded = await uploadBufferToSupabase(
          parsed.buffer,
          parsed.mimeType,
          body.filename || `post-${body.productId || Date.now()}`,
          'published'
        );
        publicMediaUrl = uploaded.url;
      } else if (typeof body.imageUrl === 'string' && isSafeHttpsUrl(body.imageUrl)) {
        publicMediaUrl = body.imageUrl;
        if (/\.(mp4|mov|webm)(\?|$)/i.test(publicMediaUrl)) isVideo = true;
      }
    } catch (err) {
      res.status(400).json({
        success: false,
        error:
          err instanceof Error
            ? `Failed to stage media in "${SOCIAL_MEDIA_BUCKET}" bucket before publishing: ${err.message}`
            : 'Failed to stage media before publishing.',
      });
      return;
    }

    const results: {
      facebook?: { ok: boolean; postId?: string; permalink?: string; error?: string };
      instagram?: { ok: boolean; mediaId?: string; containerId?: string; error?: string };
    } = {};

    // Facebook Page Publish
    if (wantFb) {
      if (!fbReady) {
        results.facebook = { ok: false, error: 'META_PAGE_ID or META_PAGE_ACCESS_TOKEN missing.' };
      } else {
        try {
          let endpoint = `${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.pageId}/feed`;
          const form = new URLSearchParams();
          form.set('access_token', meta.pageToken);

          if (publicMediaUrl && isVideo) {
            endpoint = `${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.pageId}/videos`;
            form.set('file_url', publicMediaUrl);
            form.set('description', fullCaption);
          } else if (publicMediaUrl) {
            endpoint = `${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.pageId}/photos`;
            form.set('url', publicMediaUrl);
            form.set('caption', fullCaption);
          } else {
            form.set('message', fullCaption);
          }

          const fbResp = await fetchWithTimeout(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form.toString(),
          });
          const fbJson = (await fbResp.json()) as {
            id?: string;
            post_id?: string;
            error?: { message?: string };
          };
          if (!fbResp.ok || fbJson.error) {
            results.facebook = {
              ok: false,
              error: fbJson.error?.message || `Facebook API HTTP ${fbResp.status}`,
            };
          } else {
            const postId = fbJson.post_id || fbJson.id;
            results.facebook = {
              ok: true,
              postId,
              permalink: postId ? `https://www.facebook.com/${postId}` : undefined,
            };
          }
        } catch (err) {
          results.facebook = {
            ok: false,
            error: err instanceof Error ? err.message : 'Facebook publish failed.',
          };
        }
      }
    }

    // Instagram Business 2-Step Container Publish
    if (wantIg) {
      if (!igReady) {
        results.instagram = {
          ok: false,
          error: 'META_IG_ACCOUNT_ID or META_PAGE_ACCESS_TOKEN missing.',
        };
      } else if (!publicMediaUrl) {
        results.instagram = {
          ok: false,
          error: 'Instagram Business publishing requires a public HTTPS image or video URL.',
        };
      } else {
        try {
          // Step 1: Create media container
          const createForm = new URLSearchParams();
          createForm.set('access_token', meta.pageToken);
          createForm.set('caption', fullCaption);
          if (isVideo) {
            createForm.set('media_type', 'REELS');
            createForm.set('video_url', publicMediaUrl);
          } else {
            createForm.set('image_url', publicMediaUrl);
          }

          const createResp = await fetchWithTimeout(
            `${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.igAccountId}/media`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: createForm.toString(),
            }
          );
          const createJson = (await createResp.json()) as {
            id?: string;
            error?: { message?: string };
          };
          if (!createResp.ok || !createJson.id || createJson.error) {
            throw new Error(
              createJson.error?.message || `IG container create HTTP ${createResp.status}`
            );
          }

          const containerId = createJson.id;

          // Step 2: Poll container status until FINISHED (max ~20s for video, quick for images)
          let ready = !isVideo;
          const maxPolls = isVideo ? 12 : 4;
          for (let attempt = 0; attempt < maxPolls; attempt++) {
            const statusUrl = new URL(`${GRAPH_API_ORIGIN}/${meta.graphVersion}/${containerId}`);
            statusUrl.searchParams.set('fields', 'status_code');
            statusUrl.searchParams.set('access_token', meta.pageToken);
            const statusResp = await fetchWithTimeout(statusUrl.toString(), { method: 'GET' }, 10000);
            const statusJson = (await statusResp.json()) as { status_code?: string };
            if (statusJson.status_code === 'FINISHED') {
              ready = true;
              break;
            }
            if (statusJson.status_code === 'ERROR' || statusJson.status_code === 'EXPIRED') {
              throw new Error(`Instagram container status: ${statusJson.status_code}`);
            }
            await new Promise((r) => setTimeout(r, isVideo ? 2500 : 1200));
          }

          if (!ready) {
            throw new Error('Instagram media container is still processing. Try again shortly.');
          }

          // Step 3: Publish container
          const pubForm = new URLSearchParams();
          pubForm.set('creation_id', containerId);
          pubForm.set('access_token', meta.pageToken);
          const pubResp = await fetchWithTimeout(
            `${GRAPH_API_ORIGIN}/${meta.graphVersion}/${meta.igAccountId}/media_publish`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: pubForm.toString(),
            }
          );
          const pubJson = (await pubResp.json()) as {
            id?: string;
            error?: { message?: string };
          };
          if (!pubResp.ok || pubJson.error) {
            throw new Error(pubJson.error?.message || `IG publish HTTP ${pubResp.status}`);
          }

          results.instagram = {
            ok: true,
            mediaId: pubJson.id,
            containerId,
          };
        } catch (err) {
          results.instagram = {
            ok: false,
            error: err instanceof Error ? err.message : 'Instagram publish failed.',
          };
        }
      }
    }

    const anyOk = Boolean(results.facebook?.ok || results.instagram?.ok);
    const allOk =
      (!wantFb || Boolean(results.facebook?.ok)) && (!wantIg || Boolean(results.instagram?.ok));

    // Persist to Supabase social_posts if available (non-fatal)
    let dbLogged = false;
    const supabase = getServerSupabase();
    if (supabase) {
      try {
        await supabase.from('social_posts').insert({
          product_id: body.productId || null,
          platform,
          caption: fullCaption,
          hashtags,
          image_url: publicMediaUrl || null,
          status: allOk ? 'published' : anyOk ? 'partial' : 'failed',
          fb_post_id: results.facebook?.postId || null,
          ig_media_id: results.instagram?.mediaId || null,
          published_at: anyOk ? new Date().toISOString() : null,
          created_at: new Date().toISOString(),
        });
        dbLogged = true;
      } catch {
        dbLogged = false;
      }
    }

    await logSocialAudit(
      anyOk ? 'Live Meta Publish' : 'Meta Publish Failed',
      `Platform=${platform}, FB=${results.facebook?.ok ? 'OK' : results.facebook?.error || 'N/A'}, IG=${results.instagram?.ok ? 'OK' : results.instagram?.error || 'N/A'}`
    );

    res.status(anyOk ? 200 : 502).json({
      success: anyOk,
      dryRun: false,
      partial: anyOk && !allOk,
      results,
      publicMediaUrl: publicMediaUrl || null,
      dbLogged,
      error: anyOk
        ? undefined
        : results.facebook?.error || results.instagram?.error || 'Publishing failed.',
    });
  });

  // 6. Test server-side Gemini connection
  router.post('/ai/test-gemini', async (_req: Request, res: Response) => {
    if (!isServerGeminiConfigured()) {
      res.status(400).json({
        success: false,
        error: 'GEMINI_API_KEY is not configured in server secrets (Settings > Secrets).',
      });
      return;
    }
    try {
      const ai = getServerGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: 'Respond with exactly: Connected OK',
        store: false,
      });
      const text = (interaction.output_text || 'OK').trim().slice(0, 60);
      res.json({ success: true, message: `Gemini server connected (${text})`, model: 'gemini-3.5-flash-lite' });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to connect to Gemini.',
      });
    }
  });

  // 7. AI Product Scan + Google Search Grounding (gemini-3.5-flash-lite)
  router.post('/ai/analyze', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      imageDataUrl?: string;
      productName?: string;
      brand?: string;
      flavor?: string;
      price?: string;
      notes?: string;
      category?: string;
      storeName?: string;
      address?: string;
      openingHours?: string;
      defaultCTA?: string;
    };

    const storeName = (body.storeName || 'Kwik Stop').trim();
    const address = (body.address || '92 Queens Rd, Hermit Park QLD 4812').trim();
    const openingHours = (body.openingHours || 'Mon–Sun 5:30 AM – 10:00 PM').trim();
    const defaultCTA = (body.defaultCTA || `Pop in to ${storeName} — 92 Queens Rd today!`).trim();

    if (!isServerGeminiConfigured()) {
      res.json({
        success: true,
        ...buildFallbackAnalysis({
          productName: body.productName,
          brand: body.brand,
          flavor: body.flavor,
          price: body.price,
          category: body.category,
          storeName,
          address,
          notes: body.notes,
        }),
      });
      return;
    }

    try {
      const ai = getServerGeminiClient();
      const imagePart = await resolveImageInputForGemini(body.imageDataUrl);

      const promptText = `You are a retail marketing analyst for ${storeName} (${address}, open ${openingHours}), an Australian local convenience store in Hermit Park, Townsville QLD.

Inspect the attached product photo (if provided) and combine it with these optional staff notes:
- Brand hint: ${body.brand || 'not provided'}
- Product name hint: ${body.productName || 'not provided'}
- Flavour/variant hint: ${body.flavor || 'not provided'}
- Price/deal hint: ${body.price || 'not provided'}
- Category hint: ${body.category || 'Convenience Store Promotions'}
- Extra notes: ${body.notes || 'none'}

Use Google Search to verify official product details (exact brand, full product name, flavour profile, pack size/mL/g, sugar/caffeine/key highlights, and retail selling points).

Return ONLY a valid JSON object matching this exact structure (no markdown commentary outside the JSON):
{
  "product": {
    "name": "Full product name",
    "brand": "Brand name",
    "flavor": "Exact flavour/variant",
    "size": "e.g. 500mL or 165g",
    "category": "Category name",
    "packagingType": "Can | Bottle | Bag | Box | Cup | Tub",
    "flavorProfile": "Short vivid taste/product description",
    "highlights": ["3-4 verified official highlights"],
    "sellingPoints": ["3 short convenience-store selling points"],
    "promotionalAppeal": "1 punchy promo hook sentence",
    "targetAudience": "Short audience summary"
  },
  "scenePrompts": [
    "3 studio background image generation prompts that leave clean empty center space for a real product cutout, matching the product flavour and mood. NEVER ask to draw text or logos or the product itself."
  ],
  "captions": [
    { "type": "Fun", "content": "Engaging caption with emojis, local Kwik Stop CTA (${defaultCTA}), and hashtags" },
    { "type": "Promotional", "content": "Offer/special spotlight caption with emojis, local Kwik Stop CTA (${defaultCTA}), and hashtags" },
    { "type": "Sales Focused", "content": "Short action-driven caption with emojis, local Kwik Stop CTA (${defaultCTA}), and hashtags" }
  ],
  "hashtags": ["#KwikStop", "#HermitPark", "#Townsville", "...up to 12 relevant tags"],
  "searchNotes": "Brief 2-3 sentence summary of official product details found via web search"
}`;

      const inputContent: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; data: string; mime_type: string }
      > = [];

      if (imagePart) {
        inputContent.push({
          type: 'image',
          data: imagePart.base64,
          mime_type: imagePart.mimeType,
        });
      }
      inputContent.push({ type: 'text', text: promptText });

      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: inputContent,
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const rawText = (interaction.output_text || '').trim();
      const sources = extractSearchSources(interaction);
      const parsed = extractJsonObject(rawText);

      if (!parsed || !parsed.product) {
        // Return grounded text gracefully if model returned free-form prose
        const fallback = buildFallbackAnalysis({
          productName: body.productName,
          brand: body.brand,
          flavor: body.flavor,
          price: body.price,
          category: body.category,
          storeName,
          address,
          notes: body.notes,
        });
        res.json({
          success: true,
          ...fallback,
          sources,
          searchNotes: rawText.slice(0, 800) || fallback.searchNotes,
          grounded: sources.length > 0,
        });
        return;
      }

      await logSocialTokenUsage(
        'Product Scan + Web Search',
        'gemini-3.5-flash-lite',
        promptText.length,
        rawText.length
      );

      res.json({
        success: true,
        ...parsed,
        sources,
        grounded: true,
        model: 'gemini-3.5-flash-lite',
      });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'AI product scan failed.',
      });
    }
  });

  // 8. Server-side Caption Generation
  router.post('/ai/captions', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      product?: Record<string, unknown>;
      storeName?: string;
      address?: string;
      openingHours?: string;
      cta?: string;
      signature?: string;
      tones?: string[];
    };

    if (!isServerGeminiConfigured()) {
      res.json({ success: false, fallback: true, error: 'GEMINI_API_KEY not configured.' });
      return;
    }

    try {
      const ai = getServerGeminiClient();
      const p = body.product || {};
      const tones =
        Array.isArray(body.tones) && body.tones.length > 0
          ? body.tones
          : ['Fun', 'Professional', 'Promotional', 'Trendy', 'Sales Focused'];

      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: `Write Facebook & Instagram captions with relevant emojis for "${p.brand || ''} ${p.name || 'Store Special'}" (${p.flavor || ''}, ${p.size || ''}, ${p.category || ''}) at ${body.storeName || 'Kwik Stop'} (${body.address || '92 Queens Rd, Hermit Park QLD'}, ${body.openingHours || 'Open daily'}).
Extra notes: ${p.extraNotes || 'none'}.
End each caption with CTA: "${body.cta || 'Visit Kwik Stop today!'}" and signature "${body.signature || '#KwikStop #HermitPark'}".
Tones requested: ${tones.join(', ')}.`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              captions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    type: { type: 'string' },
                    content: { type: 'string' },
                  },
                  required: ['type', 'content'],
                },
              },
            },
            required: ['captions'],
          },
        },
        store: false,
      });

      const parsed = JSON.parse((interaction.output_text || '{}').trim()) as {
        captions?: Array<{ type: string; content: string }>;
      };
      await logSocialTokenUsage(
        'Generate Captions',
        'gemini-3.5-flash-lite',
        260,
        (interaction.output_text || '').length
      );
      res.json({ success: true, captions: parsed.captions || [], model: 'gemini-3.5-flash-lite' });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Caption generation failed.',
      });
    }
  });

  // 9. Server-side Hashtag Generation
  router.post('/ai/hashtags', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      product?: Record<string, unknown>;
      storeName?: string;
      count?: number;
    };

    if (!isServerGeminiConfigured()) {
      res.json({ success: false, fallback: true, error: 'GEMINI_API_KEY not configured.' });
      return;
    }

    try {
      const ai = getServerGeminiClient();
      const p = body.product || {};
      const count = Math.min(Math.max(Number(body.count) || 12, 4), 20);
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: `Generate ${count} relevant Facebook & Instagram hashtags (each starting with #, no spaces) for "${p.brand || ''} ${p.name || ''}" (${p.category || ''}) at ${body.storeName || 'Kwik Stop'} in Hermit Park, Townsville QLD.`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              hashtags: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['hashtags'],
          },
        },
        store: false,
      });

      const parsed = JSON.parse((interaction.output_text || '{}').trim()) as {
        hashtags?: string[];
      };
      await logSocialTokenUsage(
        'Generate Hashtags',
        'gemini-3.5-flash-lite',
        180,
        (interaction.output_text || '').length
      );
      res.json({ success: true, hashtags: parsed.hashtags || [], model: 'gemini-3.5-flash-lite' });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err instanceof Error ? err.message : 'Hashtag generation failed.',
      });
    }
  });

  // 10. Free Multi-Provider Background Generation with Priority Fallback Chain
  router.post('/ai/generate-background', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      prompt?: string;
      style?: string;
      width?: number;
      height?: number;
      providerOrder?: ProviderKey[];
      enabledProviders?: Partial<Record<ProviderKey, boolean>>;
    };

    const style = (body.style || 'Realistic Studio').trim();
    const basePrompt =
      (body.prompt || '').trim() ||
      `Clean commercial product photography studio backdrop, ${style} atmosphere, dramatic lighting, smooth podium, empty center negative space for placing a real product photo, ultra crisp, no text, no letters, no watermark, no logos, no bottles`;
    const finalPrompt = `${basePrompt}. Background scenery only, completely empty center stage, no text, no labels, no logos.`;

    const width = Math.min(Math.max(Number(body.width) || 1024, 512), 1080);
    const height = Math.min(Math.max(Number(body.height) || 1024, 512), 1350);

    const hordeCfg = getAiHordeConfigStatus();
    const defaultOrder: ProviderKey[] = ['cloudflare', 'ai-horde', 'pollinations', 'gemini', 'local'];
    const rawOrder = Array.isArray(body.providerOrder) ? body.providerOrder : defaultOrder;
    const validOrder: ProviderKey[] = Array.from(
      new Set(
        rawOrder.filter((k): k is ProviderKey =>
          ['cloudflare', 'ai-horde', 'gemini', 'pollinations', 'local'].includes(k)
        )
      )
    );
    if (!validOrder.includes('local')) validOrder.push('local');

    const enabled: Record<ProviderKey, boolean> = {
      cloudflare: body.enabledProviders?.cloudflare !== false,
      'ai-horde':
        body.enabledProviders?.['ai-horde'] === true ||
        (body.enabledProviders?.['ai-horde'] === undefined && hordeCfg.enabled),
      gemini: body.enabledProviders?.gemini === true,
      pollinations: body.enabledProviders?.pollinations !== false,
      local: body.enabledProviders?.local !== false,
    };

    const attempts: AttemptLog[] = [];

    for (const provider of validOrder) {
      if (!enabled[provider]) {
        attempts.push({ provider, status: 'skipped', detail: 'Disabled in settings.' });
        continue;
      }

      if (provider === 'cloudflare') {
        const cf = getCloudflareEnv();
        if (!cf.accountId || !cf.apiToken) {
          attempts.push({
            provider,
            status: 'skipped',
            detail: 'CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_AI_TOKEN not set in server secrets.',
          });
          continue;
        }
        try {
          const cfResp = await fetchWithTimeout(
            `${CLOUDFLARE_API_ORIGIN}/client/v4/accounts/${encodeURIComponent(cf.accountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${cf.apiToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ prompt: finalPrompt, steps: 4 }),
            },
            30000
          );

          if (!cfResp.ok) {
            const errText = await cfResp.text().catch(() => '');
            throw new Error(`HTTP ${cfResp.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`);
          }

          const contentType = (cfResp.headers.get('content-type') || '').toLowerCase();
          let imageDataUrl = '';
          if (contentType.includes('application/json')) {
            const json = (await cfResp.json()) as { result?: { image?: string }; errors?: Array<{ message?: string }> };
            const b64 = json.result?.image;
            if (!b64) {
              throw new Error(json.errors?.[0]?.message || 'Cloudflare returned no image payload.');
            }
            imageDataUrl = b64.startsWith('data:') ? b64 : `data:image/jpeg;base64,${b64}`;
          } else {
            const ab = await cfResp.arrayBuffer();
            const mime = contentType.startsWith('image/') ? contentType.split(';')[0] : 'image/png';
            imageDataUrl = `data:${mime};base64,${Buffer.from(ab).toString('base64')}`;
          }

          attempts.push({
            provider,
            status: 'success',
            detail: 'Generated via Cloudflare Workers AI (flux-1-schnell).',
          });
          await logSocialAudit('Background Generated', `Provider=cloudflare (${style})`);
          res.json({ success: true, providerUsed: 'cloudflare', imageDataUrl, attempts });
          return;
        } catch (err) {
          attempts.push({
            provider,
            status: 'failed',
            detail: err instanceof Error ? err.message : 'Cloudflare generation failed.',
          });
          continue;
        }
      }

      if (provider === 'ai-horde') {
        try {
          const hordeResult = await generateAiHordeBackground({
            prompt: finalPrompt,
            width: Math.min(width, hordeCfg.maxWidth),
            height: Math.min(height, hordeCfg.maxHeight),
            maxWaitMs: 36000,
            pollIntervalMs: 4000,
          });
          if (hordeResult.status === 'done') {
            const imageDataUrl = `data:image/png;base64,${hordeResult.buffer.toString('base64')}`;
            attempts.push({
              provider,
              status: 'success',
              detail: `Generated via AI Horde (${hordeResult.model}, ${hordeResult.keySource} mode).`,
            });
            await logSocialAudit('Background Generated', `Provider=ai-horde (${style}, ${hordeResult.keySource})`);
            res.json({ success: true, providerUsed: 'ai-horde', imageDataUrl, attempts });
            return;
          }
          attempts.push({
            provider,
            status: 'skipped',
            detail: `AI Horde job ${hordeResult.jobId} still queued (~${hordeResult.waitTime ?? '?'}s); falling back cleanly so this request stays fast.`,
          });
          continue;
        } catch (err) {
          attempts.push({
            provider,
            status: 'failed',
            detail: err instanceof Error ? err.message : 'AI Horde generation failed.',
          });
          continue;
        }
      }

      if (provider === 'gemini') {
        if (!isServerGeminiConfigured() || process.env.ENABLE_GEMINI_IMAGE_FALLBACK !== 'true') {
          attempts.push({
            provider,
            status: 'skipped',
            detail:
              'Optional paid fallback: requires GEMINI_API_KEY (billing-enabled) + ENABLE_GEMINI_IMAGE_FALLBACK=true.',
          });
          continue;
        }
        try {
          const ai = getServerGeminiClient();
          const model = (process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-lite-image').trim();
          const interaction = await ai.interactions.create({
            model,
            input: finalPrompt,
            response_modalities: ['image'],
            store: false,
          } as Parameters<typeof ai.interactions.create>[0]);

          let imgDataUrl = '';
          const steps = (interaction as unknown as { steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: string; mime_type?: string }> }> }).steps ?? [];
          for (const step of steps) {
            if (step.type === 'model_output') {
              for (const block of step.content ?? []) {
                if (block.type === 'image' && block.data) {
                  imgDataUrl = `data:${block.mime_type || 'image/png'};base64,${block.data}`;
                  break;
                }
              }
            }
            if (imgDataUrl) break;
          }
          if (!imgDataUrl) throw new Error('Gemini returned no image output.');

          attempts.push({ provider, status: 'success', detail: `Generated via Gemini (${model}).` });
          await logSocialAudit('Background Generated', `Provider=gemini (${style})`);
          res.json({ success: true, providerUsed: 'gemini', imageDataUrl: imgDataUrl, attempts });
          return;
        } catch (err) {
          attempts.push({
            provider,
            status: 'failed',
            detail: err instanceof Error ? err.message : 'Gemini image generation failed.',
          });
          continue;
        }
      }

      if (provider === 'pollinations') {
        try {
          const pollKey = (process.env.POLLINATIONS_API_KEY || '').trim();
          const url = new URL(`${POLLINATIONS_ORIGIN}/prompt/${encodeURIComponent(finalPrompt)}`);
          url.searchParams.set('width', String(width));
          url.searchParams.set('height', String(height));
          url.searchParams.set('nologo', 'true');
          url.searchParams.set('seed', String(Math.floor(Math.random() * 999999)));

          const headers: Record<string, string> = {};
          if (pollKey) headers.Authorization = `Bearer ${pollKey}`;

          const pResp = await fetchWithTimeout(url.toString(), { method: 'GET', headers }, 30000);
          if (!pResp.ok) {
            throw new Error(`HTTP ${pResp.status}`);
          }
          const ct = (pResp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
          if (!ct.startsWith('image/')) {
            throw new Error(`Unexpected response type: ${ct}`);
          }
          const ab = await pResp.arrayBuffer();
          if (ab.byteLength < 1000) {
            throw new Error('Returned image payload was too small.');
          }
          const imageDataUrl = `data:${ct};base64,${Buffer.from(ab).toString('base64')}`;

          attempts.push({
            provider,
            status: 'success',
            detail: pollKey
              ? 'Generated via Pollinations.ai (API key).'
              : 'Generated via Pollinations.ai (free tier).',
          });
          await logSocialAudit('Background Generated', `Provider=pollinations (${style})`);
          res.json({ success: true, providerUsed: 'pollinations', imageDataUrl, attempts });
          return;
        } catch (err) {
          attempts.push({
            provider,
            status: 'failed',
            detail: err instanceof Error ? err.message : 'Pollinations generation failed.',
          });
          continue;
        }
      }

      if (provider === 'local') {
        attempts.push({
          provider: 'local',
          status: 'success',
          detail: 'Using Local Studio Gradient Canvas (zero-API final fallback).',
        });
        await logSocialAudit('Background Generated', `Provider=local (${style})`);
        res.json({ success: true, providerUsed: 'local', imageDataUrl: null, attempts });
        return;
      }
    }

    res.json({
      success: true,
      providerUsed: 'local',
      imageDataUrl: null,
      attempts: [
        ...attempts,
        {
          provider: 'local',
          status: 'success',
          detail: 'All remote providers unavailable; fell back to Local Studio Gradient Canvas.',
        },
      ],
    });
  });

  // 10b. Optional AI Horde Provider Config (server-side secret storage; never returns key)
  router.get('/ai/horde/config', (_req: Request, res: Response) => {
    res.json({ success: true, aiHorde: getAiHordeConfigStatus() });
  });

  router.put('/ai/horde/config', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        enabled?: boolean;
        apiKey?: string | null;
        clearSavedKey?: boolean;
      };
      const aiHorde = updateAiHordeConfig({
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
        clearSavedKey: body.clearSavedKey === true,
      });
      await logSocialAudit(
        'AI Horde Config Updated',
        `enabled=${aiHorde.enabled}, keySource=${aiHorde.keySource}, maxDim=${aiHorde.maxWidth}px`
      );
      res.json({ success: true, aiHorde });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Could not update AI Horde settings.',
      });
    }
  });

  router.get('/ai/horde/status/:id', async (req: Request, res: Response) => {
    try {
      const jobId = String(req.params.id || '');
      const check = await checkAiHordeJob(jobId);
      if (check.done) {
        const result = await fetchAiHordeResult(jobId);
        res.json({
          success: true,
          ...check,
          model: result.model,
          imageDataUrl: `data:image/png;base64,${result.buffer.toString('base64')}`,
        });
        return;
      }
      res.json({ success: true, ...check });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Could not check AI Horde job.',
      });
    }
  });

  // 10c. Smart Auto-Timing Recommendation ("Let the App Choose the Best Time")
  router.get('/auto-timing', (req: Request, res: Response) => {
    const category =
      typeof req.query.category === 'string' && req.query.category.trim()
        ? req.query.category.trim()
        : 'Convenience Store Promotions';
    res.json({ success: true, autoTiming: computeAutoTimingRecommendation(category) });
  });

  // 11. Off-Peak Night Queue & Approval Pipeline
  router.get('/queue', (_req: Request, res: Response) => {
    res.json({ success: true, ...getNightQueueSnapshot() });
  });

  router.get('/queue/config', (_req: Request, res: Response) => {
    const snap = getNightQueueSnapshot();
    res.json({
      success: true,
      config: snap.config,
      currentHour: snap.currentHour,
      withinWindow: snap.withinWindow,
      isProcessing: snap.isProcessing,
      autoTiming: snap.autoTiming,
      aiHorde: snap.aiHorde,
    });
  });

  router.put('/queue/config', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        enabled?: boolean;
        autoTimingEnabled?: boolean;
        startHour?: number;
        endHour?: number;
        timezone?: string;
        actor?: string;
      };
      const config = await updateNightQueueConfig(
        {
          enabled: body.enabled,
          autoTimingEnabled: body.autoTimingEnabled,
          startHour: body.startHour,
          endHour: body.endHour,
          timezone: body.timezone,
        },
        body.actor || 'Store Admin'
      );
      const snap = getNightQueueSnapshot();
      res.json({
        success: true,
        config,
        currentHour: snap.currentHour,
        withinWindow: snap.withinWindow,
        autoTiming: snap.autoTiming,
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Could not update Night Window config.',
      });
    }
  });

  router.post('/queue/enqueue', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        imageUrl?: string;
        productName?: string;
        brand?: string;
        flavor?: string;
        price?: string;
        promoMessage?: string;
        category?: string;
        platform?: 'Facebook' | 'Instagram' | 'Both';
        useLogo?: boolean;
        logoUrl?: string;
        logoCorner?: 'TL' | 'TR' | 'BL' | 'BR';
        logoSizePercent?: number;
        logoOpacity?: number;
        storeName?: string;
        storeAddress?: string;
        defaultCTA?: string;
        scheduledDate?: string;
        scheduledTime?: string;
        createdBy?: string;
      };
      if (!body.imageUrl) {
        res.status(400).json({ success: false, error: 'Product photo is required.' });
        return;
      }
      const item = await enqueueNightQueuePost({
        imageUrl: body.imageUrl,
        productName: body.productName,
        brand: body.brand,
        flavor: body.flavor,
        price: body.price,
        promoMessage: body.promoMessage,
        category: body.category,
        platform: body.platform,
        useLogo: body.useLogo,
        logoUrl: body.logoUrl,
        logoCorner: body.logoCorner,
        logoSizePercent: body.logoSizePercent,
        logoOpacity: body.logoOpacity,
        storeName: body.storeName,
        storeAddress: body.storeAddress,
        defaultCTA: body.defaultCTA,
        scheduledDate: body.scheduledDate,
        scheduledTime: body.scheduledTime,
        createdBy: body.createdBy,
      });
      res.json({ success: true, item, counts: getNightQueueSnapshot().counts });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to enqueue product for Night Queue.',
      });
    }
  });

  router.post('/queue/process', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        maxItems?: number;
        postId?: string;
      };
      const result = await processNightQueue({
        maxItems: body.maxItems,
        postId: body.postId,
        trigger: 'manual',
      });
      res.json({ success: true, ...result, snapshot: getNightQueueSnapshot() });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Night Queue processing failed.',
      });
    }
  });

  router.patch('/queue/:id', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || '');
      const body = (req.body || {}) as Record<string, unknown>;
      const updated = await updateNightQueuePost(
        id,
        {
          caption: typeof body.caption === 'string' ? body.caption : undefined,
          hashtags: Array.isArray(body.hashtags) ? (body.hashtags as string[]) : undefined,
          finalImageUrl:
            typeof body.finalImageUrl === 'string' ? body.finalImageUrl : undefined,
          platform:
            body.platform === 'Facebook' || body.platform === 'Instagram' || body.platform === 'Both'
              ? body.platform
              : undefined,
          price: typeof body.price === 'string' ? body.price : undefined,
          promoMessage: typeof body.promoMessage === 'string' ? body.promoMessage : undefined,
          headline: typeof body.headline === 'string' ? body.headline : undefined,
          useLogo: typeof body.useLogo === 'boolean' ? body.useLogo : undefined,
          scheduledDate: typeof body.scheduledDate === 'string' ? body.scheduledDate : undefined,
          scheduledTime: typeof body.scheduledTime === 'string' ? body.scheduledTime : undefined,
          scheduledAt: typeof body.scheduledAt === 'string' ? body.scheduledAt : undefined,
          status:
            body.status === 'queued_for_ai' ||
            body.status === 'pending_approval' ||
            body.status === 'scheduled' ||
            body.status === 'published' ||
            body.status === 'dry_run_posted'
              ? body.status
              : undefined,
        },
        typeof body.actor === 'string' ? body.actor : 'Store Staff'
      );
      if (!updated) {
        res.status(404).json({ success: false, error: 'Queue item not found.' });
        return;
      }
      res.json({ success: true, item: updated, counts: getNightQueueSnapshot().counts });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Could not update queue item.',
      });
    }
  });

  router.post('/queue/:id/approve-post-now', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || '');
      const actor = typeof req.body?.actor === 'string' ? req.body.actor : 'Store Manager';
      const result = await approveAndPostQueueItem(id, actor);
      res.status(result.success ? 200 : 400).json({
        ...result,
        counts: getNightQueueSnapshot().counts,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to approve & post item.',
      });
    }
  });

  router.post('/queue/:id/regenerate', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || '');
      const runNow = Boolean(req.body?.runNow);
      const actor = typeof req.body?.actor === 'string' ? req.body.actor : 'Store Staff';
      const result = await regenerateNightQueuePost(id, runNow, actor);
      if (!result.item) {
        res.status(404).json({ success: false, error: 'Queue item not found.' });
        return;
      }
      res.json({
        success: true,
        item: result.item,
        runResult: result.runResult,
        counts: getNightQueueSnapshot().counts,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to regenerate item.',
      });
    }
  });

  router.delete('/queue/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const deleted = await deleteNightQueuePost(id);
    if (!deleted) {
      res.status(404).json({ success: false, error: 'Queue item not found.' });
      return;
    }
    res.json({ success: true, counts: getNightQueueSnapshot().counts });
  });

  return router;
}
