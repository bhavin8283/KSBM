import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const AI_HORDE_API_BASE = 'https://aihorde.net/api/v2';
const ANONYMOUS_API_KEY = '0000000000';
const PROVIDER_SECRETS_FILE = path.resolve(process.cwd(), '.ksbm-data', 'social-providers.json');
const CLIENT_AGENT = 'KSBM-StoreSocial:1.0:https://aihorde.net';
const FETCH_TIMEOUT_MS = 18000;

export interface AiHordeSecretConfig {
  enabled: boolean;
  hasSavedKey: boolean;
  keySource: 'env' | 'saved' | 'anonymous';
  maxWidth: number;
  maxHeight: number;
}

interface StoredProviderSecrets {
  aiHordeApiKey?: string;
  aiHordeEnabled?: boolean;
}

interface HordeAsyncSubmitResponse {
  id?: string;
  kudos?: number;
  message?: string;
}

interface HordeCheckResponse {
  finished?: number;
  processing?: number;
  restarted?: number;
  waiting?: number;
  done?: boolean;
  faulted?: boolean;
  wait_time?: number;
  queue_position?: number;
  is_possible?: boolean;
}

interface HordeStatusResponse {
  done?: boolean;
  faulted?: boolean;
  generations?: Array<{
    img?: string;
    seed?: string;
    model?: string;
    censored?: boolean;
  }>;
  message?: string;
}

export interface AiHordeJobState {
  id: string;
  status: 'queued' | 'processing' | 'done' | 'faulted' | 'timeout' | 'not_found';
  done: boolean;
  faulted: boolean;
  waitTime?: number;
  queuePosition?: number;
  imageBuffer?: Buffer;
  model?: string;
  error?: string;
}

function readStoredProviderSecrets(): StoredProviderSecrets {
  try {
    if (fs.existsSync(PROVIDER_SECRETS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PROVIDER_SECRETS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return parsed as StoredProviderSecrets;
      }
    }
  } catch {
    // Ignore corrupt file; fall back to defaults
  }
  return {};
}

function writeStoredProviderSecrets(next: StoredProviderSecrets): void {
  const dir = path.dirname(PROVIDER_SECRETS_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(PROVIDER_SECRETS_FILE, JSON.stringify(next, null, 2), 'utf8');
}

function resolveApiKey(): { key: string; source: 'env' | 'saved' | 'anonymous' } {
  const envKey = (process.env.AI_HORDE_API_KEY || '').trim();
  if (envKey && envKey !== ANONYMOUS_API_KEY) {
    return { key: envKey, source: 'env' };
  }
  const stored = readStoredProviderSecrets();
  const savedKey = (stored.aiHordeApiKey || '').trim();
  if (savedKey && savedKey !== ANONYMOUS_API_KEY) {
    return { key: savedKey, source: 'saved' };
  }
  return { key: ANONYMOUS_API_KEY, source: 'anonymous' };
}

export function getAiHordeConfigStatus(): AiHordeSecretConfig {
  const stored = readStoredProviderSecrets();
  const { source } = resolveApiKey();
  const envEnabled = process.env.ENABLE_AI_HORDE === 'true';
  const enabled = typeof stored.aiHordeEnabled === 'boolean' ? stored.aiHordeEnabled : envEnabled;
  const isKeyed = source !== 'anonymous';
  return {
    enabled,
    hasSavedKey: Boolean((stored.aiHordeApiKey || '').trim()),
    keySource: source,
    // Anonymous users stay within safe ~512px community limits; keyed users can request 768px
    maxWidth: isKeyed ? 768 : 512,
    maxHeight: isKeyed ? 768 : 512,
  };
}

export function updateAiHordeConfig(updates: {
  enabled?: boolean;
  apiKey?: string | null;
  clearSavedKey?: boolean;
}): AiHordeSecretConfig {
  const current = readStoredProviderSecrets();
  const next: StoredProviderSecrets = { ...current };

  if (typeof updates.enabled === 'boolean') {
    next.aiHordeEnabled = updates.enabled;
  }
  if (updates.clearSavedKey) {
    delete next.aiHordeApiKey;
  } else if (typeof updates.apiKey === 'string') {
    const trimmed = updates.apiKey.trim();
    if (trimmed === '' || trimmed === ANONYMOUS_API_KEY) {
      delete next.aiHordeApiKey;
    } else if (trimmed.length > 256) {
      throw new Error('AI Horde API key looks too long.');
    } else {
      next.aiHordeApiKey = trimmed;
    }
  }

  writeStoredProviderSecrets(next);
  return getAiHordeConfigStatus();
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:';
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

function snapTo64(value: number, min: number, max: number): number {
  const clamped = Math.min(max, Math.max(min, value));
  return Math.round(clamped / 64) * 64;
}

function buildBackgroundOnlyPrompt(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(/###.*$/s, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
  const positive = `${cleaned}. Commercial studio backdrop ONLY, empty center podium for placing a real photo later, clean lighting, smooth bokeh, ultra crisp, zero text, zero products`;
  const negative =
    'text, letters, words, typography, watermark, logo, label, brand name, packaging, bottle, can, jar, box, product, person, hand, face, blurry, low quality';
  return `${positive} ### ${negative}`;
}

export async function submitAiHordeJob(options: {
  prompt: string;
  width?: number;
  height?: number;
  steps?: number;
}): Promise<{ id: string; width: number; height: number; steps: number; keySource: string }> {
  const { key, source } = resolveApiKey();
  const isKeyed = source !== 'anonymous';
  const maxDim = isKeyed ? 768 : 512;
  const width = snapTo64(options.width ?? maxDim, 512, maxDim);
  const height = snapTo64(options.height ?? maxDim, 512, maxDim);
  const steps = Math.min(isKeyed ? 28 : 20, Math.max(12, Math.floor(options.steps ?? (isKeyed ? 22 : 18))));

  const payload = {
    prompt: buildBackgroundOnlyPrompt(options.prompt),
    params: {
      sampler_name: 'k_euler_a',
      cfg_scale: 7,
      width,
      height,
      steps,
      n: 1,
    },
    nsfw: false,
    trusted_workers: false,
    censor_nsfw: true,
    r2: true,
  };

  const resp = await fetchWithTimeout(`${AI_HORDE_API_BASE}/generate/async`, {
    method: 'POST',
    headers: {
      apikey: key,
      'Client-Agent': CLIENT_AGENT,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`AI Horde submit failed (HTTP ${resp.status})${errText ? `: ${errText.slice(0, 140)}` : ''}`);
  }

  const json = (await resp.json()) as HordeAsyncSubmitResponse;
  if (!json.id) {
    throw new Error(json.message || 'AI Horde did not return a job ID.');
  }

  return { id: json.id, width, height, steps, keySource: source };
}

export async function checkAiHordeJob(jobId: string): Promise<AiHordeJobState> {
  if (!/^[a-zA-Z0-9_-]{6,80}$/.test(jobId)) {
    throw new Error('Invalid AI Horde job ID.');
  }

  const resp = await fetchWithTimeout(`${AI_HORDE_API_BASE}/generate/check/${encodeURIComponent(jobId)}`, {
    method: 'GET',
    headers: { 'Client-Agent': CLIENT_AGENT },
  });

  if (resp.status === 404) {
    return { id: jobId, status: 'not_found', done: false, faulted: true, error: 'Job expired or not found.' };
  }
  if (!resp.ok) {
    throw new Error(`AI Horde check failed (HTTP ${resp.status}).`);
  }

  const check = (await resp.json()) as HordeCheckResponse;
  if (check.faulted) {
    return {
      id: jobId,
      status: 'faulted',
      done: false,
      faulted: true,
      waitTime: check.wait_time,
      queuePosition: check.queue_position,
      error: 'AI Horde worker reported a fault.',
    };
  }
  if (check.is_possible === false) {
    return {
      id: jobId,
      status: 'faulted',
      done: false,
      faulted: true,
      error: 'No AI Horde worker currently supports this size/model.',
    };
  }
  if (check.done) {
    return {
      id: jobId,
      status: 'done',
      done: true,
      faulted: false,
      waitTime: 0,
      queuePosition: 0,
    };
  }
  return {
    id: jobId,
    status: (check.processing ?? 0) > 0 ? 'processing' : 'queued',
    done: false,
    faulted: false,
    waitTime: check.wait_time,
    queuePosition: check.queue_position,
  };
}

export async function fetchAiHordeResult(jobId: string): Promise<{ buffer: Buffer; model: string }> {
  if (!/^[a-zA-Z0-9_-]{6,80}$/.test(jobId)) {
    throw new Error('Invalid AI Horde job ID.');
  }

  const resp = await fetchWithTimeout(`${AI_HORDE_API_BASE}/generate/status/${encodeURIComponent(jobId)}`, {
    method: 'GET',
    headers: { 'Client-Agent': CLIENT_AGENT },
  });

  if (!resp.ok) {
    throw new Error(`AI Horde status fetch failed (HTTP ${resp.status}).`);
  }

  const data = (await resp.json()) as HordeStatusResponse;
  if (data.faulted) {
    throw new Error(data.message || 'AI Horde generation faulted.');
  }
  const gen = data.generations?.[0];
  if (!gen?.img) {
    throw new Error('AI Horde returned no image payload.');
  }

  let rawBuffer: Buffer;
  if (isSafeHttpsUrl(gen.img)) {
    const imgResp = await fetchWithTimeout(gen.img, { method: 'GET' }, 25000);
    if (!imgResp.ok) {
      throw new Error(`Failed to download AI Horde image (HTTP ${imgResp.status}).`);
    }
    rawBuffer = Buffer.from(await imgResp.arrayBuffer());
  } else {
    const cleanedB64 = gen.img.replace(/^data:[^;]+;base64,/, '');
    rawBuffer = Buffer.from(cleanedB64, 'base64');
  }

  if (rawBuffer.length < 1000) {
    throw new Error('Downloaded AI Horde image was empty or too small.');
  }

  // Normalize to clean 1080x1080 PNG so downstream compositing stays razor sharp
  const normalized = await sharp(rawBuffer).resize(1080, 1080, { fit: 'cover' }).png().toBuffer();
  return { buffer: normalized, model: gen.model || 'AI Horde Community' };
}

/**
 * Convenience submit-and-poll runner with strict timeout ceiling so HTTP routes
 * never hang indefinitely waiting on community workers.
 */
export async function generateAiHordeBackground(options: {
  prompt: string;
  width?: number;
  height?: number;
  steps?: number;
  maxWaitMs?: number;
  pollIntervalMs?: number;
}): Promise<
  | { status: 'done'; jobId: string; buffer: Buffer; model: string; keySource: string }
  | { status: 'pending'; jobId: string; waitTime?: number; queuePosition?: number; keySource: string }
> {
  const maxWaitMs = Math.min(Math.max(options.maxWaitMs ?? 40000, 10000), 180000);
  const pollIntervalMs = Math.min(Math.max(options.pollIntervalMs ?? 4500, 2500), 12000);

  const submitted = await submitAiHordeJob({
    prompt: options.prompt,
    width: options.width,
    height: options.height,
    steps: options.steps,
  });

  const deadline = Date.now() + maxWaitMs;
  let lastWaitTime: number | undefined;
  let lastQueuePos: number | undefined;

  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    const check = await checkAiHordeJob(submitted.id);
    lastWaitTime = check.waitTime;
    lastQueuePos = check.queuePosition;

    if (check.faulted) {
      throw new Error(check.error || 'AI Horde generation faulted.');
    }
    if (check.done) {
      const result = await fetchAiHordeResult(submitted.id);
      return {
        status: 'done',
        jobId: submitted.id,
        buffer: result.buffer,
        model: result.model,
        keySource: submitted.keySource,
      };
    }
  }

  return {
    status: 'pending',
    jobId: submitted.id,
    waitTime: lastWaitTime,
    queuePosition: lastQueuePos,
    keySource: submitted.keySource,
  };
}
