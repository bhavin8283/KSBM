import type { AppNotification, Equipment, TempRecord } from '../types';
import { parseJaaleeTimestamp } from '../utils/compliance';

export interface JaaleeApiResponse<T = unknown> {
  code: number | string;
  message?: string;
  data?: T;
}

export interface JaaleeDeviceRaw {
  type: string;
  mac: string;
  alias?: string;
  power?: number;
  time?: number | string;
  createTime?: number | string;
  temperature?: number;
  humidity?: number;
}

export interface JaaleeHistoricalLogRaw {
  id?: string | number;
  temperature: number;
  humidity?: number;
  createTime?: number | string;
  time?: number | string;
}

function normalizeProxyBase(proxyBaseUrl?: string): string {
  const trimmed = (proxyBaseUrl || '/api/jaalee').trim();
  if (!trimmed) return '/api/jaalee';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

async function parseJsonOrOffline<T>(
  response: Response,
  endpoint: string
): Promise<JaaleeApiResponse<T>> {
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      const payload = (await response.json()) as JaaleeApiResponse<T>;
      if (!response.ok && (payload.code === undefined || payload.code === 0 || payload.code === '0')) {
        return {
          code: -1,
          message:
            payload.message ||
            `Jaalee proxy (${endpoint}) returned HTTP ${response.status}.`,
        };
      }
      return payload;
    } catch {
      // Fall through to generic offline error
    }
  }
  return {
    code: -1,
    message: `Jaalee proxy (${endpoint}) returned HTTP ${response.status}. Verify backend proxy setup in Master Admin Settings or use demo@jaalee.com sandbox.`,
  };
}

function getDemoDevices(): JaaleeDeviceRaw[] {
  const now = Date.now();
  return [
    {
      type: 'F526',
      mac: 'FA:28:11:09:3C:1A',
      alias: 'Jaalee Retail Chiller Sensor',
      power: 94,
      time: now,
      temperature: 3.3,
      humidity: 61,
    },
    {
      type: 'F526',
      mac: 'FA:28:11:09:3C:2B',
      alias: 'Jaalee Ice Cream Freezer Sensor',
      power: 88,
      time: now,
      temperature: -18.5,
      humidity: 44,
    },
  ];
}

function getDemoHistory(mac: string, alias: string): JaaleeHistoricalLogRaw[] {
  const isFreezer = alias.toLowerCase().includes('freezer');
  const base = isFreezer ? -18.5 : 3.3;
  const now = Date.now();
  return Array.from({ length: 8 }, (_, idx) => ({
    id: `demo-${mac}-${idx}`,
    temperature: Math.round((base + ((idx % 4) - 1.5) * 0.2) * 10) / 10,
    humidity: isFreezer ? 44 : 60,
    createTime: now - idx * 60 * 60 * 1000,
  }));
}

export async function requestJaaleeVerificationCode(
  account: string,
  proxyBaseUrl?: string
): Promise<JaaleeApiResponse> {
  if (account.trim().toLowerCase() === 'demo@jaalee.com') {
    return {
      code: 0,
      message: 'Sandbox mode ready for demo@jaalee.com — enter verification code 1234.',
    };
  }

  const base = normalizeProxyBase(proxyBaseUrl);
  try {
    const response = await fetch(`${base}/code?account=${encodeURIComponent(account)}`);
    return await parseJsonOrOffline(response, `${base}/code`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network unreachable';
    return {
      code: -1,
      message: `Jaalee proxy offline (${detail}). Manual logging remains active; configure proxyBaseUrl in Master Settings or test with demo@jaalee.com.`,
    };
  }
}

export async function loginJaaleeAccount(
  account: string,
  code: string,
  timeZone: string = 'Australia/Brisbane',
  proxyBaseUrl?: string
): Promise<JaaleeApiResponse<{ token: string }>> {
  if (account.trim().toLowerCase() === 'demo@jaalee.com') {
    return {
      code: 0,
      message: 'Connected to Jaalee sandbox.',
      data: { token: 'DEMO_TOKEN' },
    };
  }

  const base = normalizeProxyBase(proxyBaseUrl);
  try {
    const response = await fetch(`${base}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account, code, timeZone }),
    });
    return await parseJsonOrOffline<{ token: string }>(response, `${base}/login`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network unreachable';
    return {
      code: -1,
      message: `Jaalee proxy offline (${detail}). Manual logging remains active; verify proxy settings in Master Admin.`,
    };
  }
}

export async function fetchJaaleeDevices(
  token: string,
  proxyBaseUrl?: string
): Promise<JaaleeApiResponse<JaaleeDeviceRaw[]>> {
  if (token === 'DEMO_TOKEN') {
    return { code: 0, data: getDemoDevices() };
  }

  const base = normalizeProxyBase(proxyBaseUrl);
  try {
    const response = await fetch(`${base}/devices-all`, {
      headers: { Authorization: token },
    });
    return await parseJsonOrOffline<JaaleeDeviceRaw[]>(response, `${base}/devices-all`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network unreachable';
    return {
      code: -1,
      message: `Jaalee proxy offline (${detail}).`,
    };
  }
}

export async function fetchJaaleeHistoricalLogs(
  token: string,
  bleMac: string,
  type: string,
  size: number = 200,
  proxyBaseUrl?: string
): Promise<
  JaaleeApiResponse<{ total?: number; power?: number; list?: JaaleeHistoricalLogRaw[] }>
> {
  if (token === 'DEMO_TOKEN') {
    const matched = getDemoDevices().find((d) => d.mac === bleMac);
    const list = getDemoHistory(bleMac, matched?.alias || '');
    return { code: 0, data: { total: list.length, power: matched?.power ?? 90, list } };
  }

  const base = normalizeProxyBase(proxyBaseUrl);
  try {
    const response = await fetch(
      `${base}/historical?bleMac=${encodeURIComponent(bleMac)}&type=${encodeURIComponent(type)}&size=${size}`,
      { headers: { Authorization: token } }
    );
    return await parseJsonOrOffline<{
      total?: number;
      power?: number;
      list?: JaaleeHistoricalLogRaw[];
    }>(response, `${base}/historical`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network unreachable';
    return {
      code: -1,
      message: `Jaalee historical endpoint offline (${detail}).`,
    };
  }
}

export interface JaaleeSyncResult {
  devices: JaaleeDeviceRaw[];
  fetchedRecords: TempRecord[];
  fetchedNotifs: AppNotification[];
  errorMessage?: string;
}

export async function syncAllJaaleeTelemetry(
  token: string,
  existingEquipments: Equipment[],
  proxyBaseUrl?: string
): Promise<JaaleeSyncResult> {
  const data = await fetchJaaleeDevices(token, proxyBaseUrl);
  if (data.code !== 0 && data.code !== '0') {
    return {
      devices: [],
      fetchedRecords: [],
      fetchedNotifs: [],
      errorMessage:
        data.message ||
        'Jaalee IoT proxy offline. Manual logging & exports remain active.',
    };
  }

  const jaaleeDevices = data.data || [];
  const fetchedRecords: TempRecord[] = [];
  const fetchedNotifs: AppNotification[] = [];
  const nowMs = Date.now();
  const alertCutoffMs = nowMs - 24 * 60 * 60 * 1000;

  for (const jDev of jaaleeDevices) {
    const equipId = `jaalee-equip-${jDev.mac}`;
    const matchedEquip = existingEquipments.find((e) => e.id === equipId);
    const isFreezer = (jDev.alias || '').toLowerCase().includes('freezer');
    const defaultMin = isFreezer ? -22 : 0;
    const defaultMax = isFreezer ? -15 : 5;

    const minSafety = matchedEquip ? matchedEquip.tempMinThreshold : defaultMin;
    const maxSafety = matchedEquip ? matchedEquip.tempMaxThreshold : defaultMax;
    const minNotify =
      matchedEquip?.notifyMinThreshold !== undefined
        ? matchedEquip.notifyMinThreshold
        : minSafety;
    const maxNotify =
      matchedEquip?.notifyMaxThreshold !== undefined
        ? matchedEquip.notifyMaxThreshold
        : maxSafety;

    const deviceRecords: TempRecord[] = [];

    // 1. Always capture the sensor's current live reading returned directly by /devices-all (/v1/open/data/all)
    const liveTempNum = Number(jDev.temperature);
    if (jDev.temperature !== undefined && jDev.temperature !== null && Number.isFinite(liveTempNum)) {
      const rawLiveTime = jDev.time ?? jDev.createTime;
      const liveTs = rawLiveTime ? parseJaaleeTimestamp(rawLiveTime) : nowMs;
      deviceRecords.push({
        id: `jaalee-live-${jDev.mac}-${liveTs}`,
        equipmentId: equipId,
        temperature: liveTempNum,
        humidity: Number(jDev.humidity) || 0,
        timestamp: liveTs,
        enteredBy: 'Auto Jaalee',
        isManual: false,
      });
    }

    // 2. Merge historical logs (/historical -> /v1/open/data | /htplu | /pt)
    const histData = await fetchJaaleeHistoricalLogs(
      token,
      jDev.mac,
      jDev.type,
      200,
      proxyBaseUrl
    );
    if (histData.code === '0' || histData.code === 0) {
      const rawPayloadData = histData.data as unknown;
      const logs: JaaleeHistoricalLogRaw[] = Array.isArray(rawPayloadData)
        ? (rawPayloadData as JaaleeHistoricalLogRaw[])
        : histData.data?.list || [];

      logs.forEach((log) => {
        const rawTime = log.createTime ?? log.time;
        if (rawTime === undefined || rawTime === null || rawTime === '') return;
        const tempNum = Number(log.temperature);
        if (!Number.isFinite(tempNum)) return;

        const checkTime = parseJaaleeTimestamp(rawTime);
        const dupWithLive = deviceRecords.some(
          (r) => Math.abs(r.timestamp - checkTime) < 5000
        );
        if (dupWithLive) return;

        deviceRecords.push({
          id: `jaalee-log-${log.id || checkTime}-${Math.random()}`,
          equipmentId: equipId,
          temperature: tempNum,
          humidity: Number(log.humidity) || 0,
          timestamp: checkTime,
          enteredBy: 'Auto Jaalee',
          isManual: false,
        });
      });
    }

    deviceRecords.sort((a, b) => b.timestamp - a.timestamp);
    fetchedRecords.push(...deviceRecords);

    // Emit critical alerts for the latest reading and any recent (<24h) out-of-range readings
    deviceRecords.forEach((rec, idx) => {
      if (idx > 0 && rec.timestamp < alertCutoffMs) return;
      if (rec.temperature < minNotify || rec.temperature > maxNotify) {
        fetchedNotifs.push({
          id: `notif-${rec.timestamp}-${jDev.mac}-${idx}`,
          equipmentId: equipId,
          equipmentName: matchedEquip?.name || jDev.alias || 'Jaalee IoT Device',
          temperature: rec.temperature,
          timestamp: rec.timestamp,
          message: `CRITICAL ALERT (Jaalee IoT): '${matchedEquip?.name || jDev.alias || 'Jaalee Sensor'}' recorded ${rec.temperature.toFixed(1)}°C outside Alert limits (${minNotify}°C to ${maxNotify}°C)!`,
          resolved: false,
        });
      }
    });
  }

  return { devices: jaaleeDevices, fetchedRecords, fetchedNotifs };
}
