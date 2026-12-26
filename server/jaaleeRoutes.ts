import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';

const JAALEE_UPSTREAM_BASE = (
  process.env.JAALEE_API_BASE || 'https://sensor.jaalee.com/v1/open'
).replace(/\/+$/, '');

const JAALEE_TIMEOUT_MS = 15000;
const JAALEE_CACHE_TTL_MS = 55000; // Respect Jaalee's 1-request-per-minute default limit

interface CachedResponse {
  status: number;
  payload: Record<string, unknown>;
  expiresAt: number;
}

const jaaleeCache = new Map<string, CachedResponse>();

interface JaaleeDiagnostics {
  devicesUpdatedAt: string | null;
  devices: Array<{
    alias?: string;
    mac?: string;
    type?: string;
    temperature?: unknown;
    humidity?: unknown;
    power?: unknown;
    time?: unknown;
    timeIso?: string | null;
  }>;
  historicalByMac: Record<
    string,
    {
      updatedAt: string;
      endpoint: string;
      total?: number;
      returned?: number;
      newestTemp?: unknown;
      newestTimeIso?: string | null;
      oldestTemp?: unknown;
      oldestTimeIso?: string | null;
      error?: string;
    }
  >;
}

const lastJaaleeDiagnostics: JaaleeDiagnostics = {
  devicesUpdatedAt: null,
  devices: [],
  historicalByMac: {},
};

const COMMON_MESSAGE_MAP: Record<string, string> = {
  '未知错误': 'Unknown error from Jaalee cloud.',
  '无效账号': 'Invalid Jaalee account email.',
  '账号不存在': 'Jaalee account not found. Register this email in the Jaalee Smart app first.',
  '用户不存在': 'Jaalee account not found. Make sure this email is registered in the Jaalee Smart app.',
  '验证码错误': 'Incorrect or expired verification code.',
  '验证码失效': 'Verification code expired. Please request a new code.',
  '发送过于频繁': 'Too many code requests. Please wait 60 seconds before requesting again.',
  '访问过于频繁': 'Jaalee API rate limit (max 1 call/minute by default). Please wait 60 seconds and try again.',
  '请求过于频繁': 'Jaalee API rate limit (max 1 call/minute by default). Please wait 60 seconds and try again.',
  '登陆失效': 'Jaalee session expired. Please re-link your account in Master Settings.',
  '登录失效': 'Jaalee session expired. Please re-link your account in Master Settings.',
};

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
}

function getCached(key: string): CachedResponse | null {
  const entry = jaaleeCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    jaaleeCache.delete(key);
    return null;
  }
  return entry;
}

function setCached(key: string, status: number, payload: Record<string, unknown>) {
  if (jaaleeCache.size > 200) {
    const firstKey = jaaleeCache.keys().next().value;
    if (firstKey) jaaleeCache.delete(firstKey);
  }
  jaaleeCache.set(key, { status, payload, expiresAt: Date.now() + JAALEE_CACHE_TTL_MS });
}

function formatJaaleeMessage(message?: unknown): string | undefined {
  if (typeof message !== 'string' || !message.trim()) return undefined;
  const trimmed = message.trim();
  const translated = COMMON_MESSAGE_MAP[trimmed];
  return translated ? `${translated} (${trimmed})` : trimmed;
}

function toJaaleeTimeZone(input?: string): string {
  const raw = (input || 'Australia/Brisbane').trim();
  if (/^GMT[+-]\d{1,2}(:\d{2})?$/i.test(raw)) {
    return raw.toUpperCase();
  }
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: raw,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date());
    const offset = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (offset && /^GMT([+-]\d{1,2}(:\d{2})?)?$/i.test(offset)) {
      return offset === 'GMT' ? 'GMT+0' : offset;
    }
  } catch {
    // Fallback to Australia/Brisbane offset when timezone string is unrecognized
  }
  return 'GMT+10';
}

function resolveHistoricalEndpointByType(deviceType: string): string {
  const upper = deviceType.trim().toUpperCase();
  if (upper === 'F523') return '/htplu';
  if (upper === 'F534' || upper === 'F535') return '/pt';
  if (upper === 'JW-U' || upper.includes('WATER')) return '/water';
  return '/data';
}

async function fetchJaaleeJson(
  upstreamPath: string,
  init: RequestInit = {}
): Promise<{ status: number; payload: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), JAALEE_TIMEOUT_MS);
  try {
    const response = await fetch(`${JAALEE_UPSTREAM_BASE}${upstreamPath}`, {
      ...init,
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      return {
        status: response.ok ? 502 : response.status,
        payload: {
          code: -1,
          message: `Unexpected non-JSON response from Jaalee cloud (HTTP ${response.status}).`,
        },
      };
    }

    const code = parsed.code;
    if (code !== 0 && code !== '0' && parsed.message) {
      parsed = {
        ...parsed,
        message: formatJaaleeMessage(parsed.message) || parsed.message,
      };
    }
    return { status: response.status, payload: parsed };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const detail = isTimeout
      ? 'Request to Jaalee cloud timed out.'
      : err instanceof Error
        ? err.message
        : 'Unable to reach Jaalee cloud.';
    return {
      status: 502,
      payload: {
        code: -1,
        message: `Jaalee proxy connection error: ${detail}`,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

function parseRawTs(val: unknown): number {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val < 10000000000 ? val * 1000 : val;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const num = Number(trimmed);
    if (trimmed && !Number.isNaN(num)) {
      return num < 10000000000 ? num * 1000 : num;
    }
    const parsed = Date.parse(trimmed) || Date.parse(trimmed.replace(/\s+/g, 'T'));
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

function getRecordTs(rec: Record<string, unknown>): number {
  return parseRawTs(rec.createTime ?? rec.time ?? rec.timestamp ?? rec.updateTime);
}

function extractListFromData(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.list)) return obj.list as Record<string, unknown>[];
    if (Array.isArray(obj.rows)) return obj.rows as Record<string, unknown>[];
    if (Array.isArray(obj.records)) return obj.records as Record<string, unknown>[];
  }
  return [];
}

function mergeAndSortNewest(lists: Record<string, unknown>[][]): Record<string, unknown>[] {
  const seen = new Set<string>();
  const merged: Record<string, unknown>[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const ts = getRecordTs(item);
      const key =
        item.id !== undefined ? `id:${String(item.id)}` : `ts:${ts}:${String(item.temperature)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  return merged.sort((a, b) => getRecordTs(b) - getRecordTs(a));
}

export function createJaaleeRouter() {
  const router = express.Router();

  // 1. Request email verification code: GET /api/jaalee/code?account=<email>
  router.get('/code', async (req: Request, res: Response) => {
    const account = String(req.query.account || '').trim();
    if (!account) {
      res.status(400).json({ code: -1, message: 'Jaalee account email is required.' });
      return;
    }

    const qs = new URLSearchParams({ account }).toString();
    const { status, payload } = await fetchJaaleeJson(`/code?${qs}`, {
      method: 'GET',
    });
    res.status(status).json(payload);
  });

  // 2. Verify code & obtain auth token: POST /api/jaalee/login
  router.post('/login', async (req: Request, res: Response) => {
    const account = String(req.body?.account || '').trim();
    const code = String(req.body?.code || '').trim();
    const timeZone = toJaaleeTimeZone(
      typeof req.body?.timeZone === 'string' ? req.body.timeZone : undefined
    );

    if (!account || !code) {
      res
        .status(400)
        .json({ code: -1, message: 'Both account email and verification code are required.' });
      return;
    }

    const { status, payload } = await fetchJaaleeJson('/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account, code, timeZone }),
    });
    if (payload.code === 0 || payload.code === '0') {
      // Clear cached entries on fresh login since previous token becomes invalid
      jaaleeCache.clear();
    }
    res.status(status).json(payload);
  });

  // 3. List all linked sensors + live telemetry: GET /api/jaalee/devices-all -> /v1/open/data/all
  router.get('/devices-all', async (req: Request, res: Response) => {
    const auth = String(req.headers.authorization || '').trim();
    if (!auth) {
      res.status(401).json({ code: -1, message: 'Authorization token is required.' });
      return;
    }

    const cacheKey = `devices-all:${hashToken(auth)}`;
    const cached = getCached(cacheKey);
    if (cached && req.query.force !== '1') {
      res.status(cached.status).json(cached.payload);
      return;
    }

    const { status, payload } = await fetchJaaleeJson('/data/all', {
      method: 'GET',
      headers: { Authorization: auth },
    });

    if ((payload.code === 0 || payload.code === '0') && Array.isArray(payload.data)) {
      setCached(cacheKey, status, payload);
      const rawDevices = payload.data as Record<string, unknown>[];
      lastJaaleeDiagnostics.devicesUpdatedAt = new Date().toISOString();
      lastJaaleeDiagnostics.devices = rawDevices.map((d) => {
        const parsedTs = parseRawTs(d.time ?? d.createTime);
        return {
          alias: typeof d.alias === 'string' ? d.alias : undefined,
          mac: typeof d.mac === 'string' ? d.mac : undefined,
          type: typeof d.type === 'string' ? d.type : undefined,
          temperature: d.temperature,
          humidity: d.humidity,
          power: d.power,
          time: d.time ?? d.createTime,
          timeIso: parsedTs > 0 ? new Date(parsedTs).toISOString() : null,
        };
      });
      const summary = rawDevices
        .map(
          (d) =>
            `${String(d.alias || d.mac)}[${String(d.type || '?')}]=${String(d.temperature)}C@${String(d.time ?? '')}`
        )
        .join(', ');
      console.log(`[Jaalee] /devices-all count=${payload.data.length}: ${summary}`);
    } else if (cached) {
      // If upstream rate-limited (1/min), serve recent cached devices-all rather than failing
      res.status(cached.status).json(cached.payload);
      return;
    }

    res.status(status).json(payload);
  });

  // 4. Fetch historical telemetry for a sensor: GET /api/jaalee/historical
  // Supports JHT (/data), JHTPUL (/htplu), JTP-UP (/pt), JW-U (/water) with 0-indexed pagination
  router.get('/historical', async (req: Request, res: Response) => {
    const auth = String(req.headers.authorization || '').trim();
    if (!auth) {
      res.status(401).json({ code: -1, message: 'Authorization token is required.' });
      return;
    }

    const bleMac = String(req.query.bleMac || '').trim();
    const type = String(req.query.type || '').trim();
    const sizeNum = Number(req.query.size);
    const size =
      Number.isFinite(sizeNum) && sizeNum > 0 ? Math.min(Math.floor(sizeNum), 1000) : 500;

    if (!bleMac) {
      res.status(400).json({ code: -1, message: 'Sensor bleMac parameter is required.' });
      return;
    }

    const cacheKey = `hist:${hashToken(auth)}:${bleMac}:${type}:${size}`;
    const cached = getCached(cacheKey);
    if (cached && req.query.force !== '1') {
      res.status(cached.status).json(cached.payload);
      return;
    }

    const endpoint = resolveHistoricalEndpointByType(type);
    const page0Params = new URLSearchParams({
      bleMac,
      page: '0',
      size: String(size),
    });

    const { status, payload } = await fetchJaaleeJson(`${endpoint}?${page0Params.toString()}`, {
      method: 'GET',
      headers: { Authorization: auth },
    });

    if (payload.code !== 0 && payload.code !== '0') {
      lastJaaleeDiagnostics.historicalByMac[bleMac] = {
        updatedAt: new Date().toISOString(),
        endpoint,
        error: typeof payload.message === 'string' ? payload.message : `Code ${String(payload.code)}`,
      };
      if (cached) {
        res.status(cached.status).json(cached.payload);
        return;
      }
      res.status(status).json(payload);
      return;
    }

    const dataObj =
      payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : {};
    const firstList = extractListFromData(payload.data);
    const total = typeof dataObj.total === 'number' ? dataObj.total : firstList.length;

    const collectedLists: Record<string, unknown>[][] = [firstList];

    // Jaalee Open API uses 0-indexed pagination (`page=0`). If total > page0 length AND
    // page 0 is ordered ascending (oldest first), fetch ONLY the final 0-indexed page.
    if (firstList.length > 0 && total > firstList.length) {
      const firstTs = getRecordTs(firstList[0]);
      const lastTs = getRecordTs(firstList[firstList.length - 1]);
      const looksAscending = firstTs > 0 && lastTs > 0 && firstTs <= lastTs;

      if (looksAscending) {
        const pageSize = firstList.length;
        const lastZeroPage = Math.max(1, Math.ceil(total / pageSize) - 1);
        const lastParams = new URLSearchParams({
          bleMac,
          page: String(lastZeroPage),
          size: String(pageSize),
        });
        const lastRes = await fetchJaaleeJson(`${endpoint}?${lastParams.toString()}`, {
          method: 'GET',
          headers: { Authorization: auth },
        });
        const lastList = extractListFromData(lastRes.payload.data);
        if (lastList.length > 0) {
          collectedLists.push(lastList);
        }
      }
    }

    const sortedList = mergeAndSortNewest(collectedLists);
    const newestItem = sortedList[0];
    const oldestItem = sortedList[sortedList.length - 1];
    const newestTs = newestItem ? getRecordTs(newestItem) : 0;
    const oldestTs = oldestItem ? getRecordTs(oldestItem) : 0;

    lastJaaleeDiagnostics.historicalByMac[bleMac] = {
      updatedAt: new Date().toISOString(),
      endpoint,
      total,
      returned: sortedList.length,
      newestTemp: newestItem?.temperature,
      newestTimeIso: newestTs > 0 ? new Date(newestTs).toISOString() : null,
      oldestTemp: oldestItem?.temperature,
      oldestTimeIso: oldestTs > 0 ? new Date(oldestTs).toISOString() : null,
    };

    console.log(
      `[Jaalee] ${endpoint} bleMac=${bleMac} type=${type || 'default'} total=${total} returned=${sortedList.length}` +
        (newestItem
          ? ` newest=${String(newestItem.temperature)}C@${newestTs > 0 ? new Date(newestTs).toISOString() : 'n/a'}`
          : '') +
        (oldestItem
          ? ` oldest=${String(oldestItem.temperature)}C@${oldestTs > 0 ? new Date(oldestTs).toISOString() : 'n/a'}`
          : '')
    );

    const normalizedPayload = {
      ...payload,
      data: Array.isArray(payload.data)
        ? sortedList
        : {
            ...dataObj,
            total,
            list: sortedList,
          },
    };
    setCached(cacheKey, status, normalizedPayload);
    res.status(status).json(normalizedPayload);
  });

  // 5. Non-sensitive diagnostics for the last Jaalee Cloud sync (no auth tokens exposed)
  router.get('/diagnostics', (_req: Request, res: Response) => {
    res.json({
      code: 0,
      data: lastJaaleeDiagnostics,
    });
  });

  // Explicit JSON 404 for unknown /api/jaalee/* routes
  router.use((_req: Request, res: Response) => {
    res.status(404).json({ code: -1, message: 'Unknown Jaalee proxy endpoint.' });
  });

  return router;
}
