import { loadATMModuleState } from '../modules/atm-cash/utils/storage';
import {
  calculateCashTotal,
  calculateRejectBinTotal,
  sanitizeNoteCount,
} from '../modules/atm-cash/utils/denominations';
import { ASSETS_STORAGE_KEY } from '../modules/assets/seedAssets';
import type { StoreAsset } from '../modules/assets/types';
import { FB_POST_STORAGE_KEY } from '../modules/fb-posts/constants';
import { POS_LOCAL_STORAGE_KEY } from '../modules/pos-orders/services/posApiClient';
import { STORAGE_KEYS as TEMP_STORAGE_KEYS } from '../modules/temp-logs/constants';
import type { AppNotification, Equipment, TempRecord } from '../modules/temp-logs/types';
import type { BotgDocket } from '../modules/delivery-dockets/types';
import type { BusinessConfig, ModuleId } from '../types';
import { AU_TIMEZONE, formatCurrencyAUD } from './formatters';

export interface LiveShiftEvent {
  id: string;
  timestampMs: number;
  timeLabel: string;
  area: string;
  summary: string;
  staff: string;
  moduleId: ModuleId;
  tone: 'nominal' | 'warning' | 'neutral';
}

const BOTG_DOCKETS_KEY = 'botg_dockets_v1';

function readJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function parseMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function formatEventTime(ms: number, timezone: string): string {
  const now = new Date();
  const date = new Date(ms);
  const dateKeyFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const timeFmt = new Intl.DateTimeFormat('en-AU', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  if (dateKeyFmt.format(date) === dateKeyFmt.format(now)) {
    return timeFmt.format(date);
  }

  const dayFmt = new Intl.DateTimeFormat('en-AU', {
    timeZone: timezone,
    day: '2-digit',
    month: 'short',
  });
  return `${dayFmt.format(date)} ${timeFmt.format(date)}`;
}

export function collectLiveStoreActivity(
  businessConfig: BusinessConfig,
  maxItems = 12
): LiveShiftEvent[] {
  const tz = businessConfig.timezone || AU_TIMEZONE;
  const events: LiveShiftEvent[] = [];

  // 1. ATM Cash Manager
  try {
    const atmState = loadATMModuleState(businessConfig);
    for (const tx of atmState.transactions.slice(0, 8)) {
      const ts = parseMs(tx.timestamp || tx.createdAt);
      if (!ts) continue;

      if (tx.type === 'feed') {
        events.push({
          id: `atm-${tx.id}`,
          timestampMs: ts,
          timeLabel: formatEventTime(ts, tz),
          area: 'ATM Cash Manager',
          summary: `Cash feed logged +${formatCurrencyAUD(tx.totalAmount)} (${tx.notes20}×$20, ${tx.notes50}×$50)`,
          staff: tx.staffName,
          moduleId: 'atm-cash',
          tone: 'nominal',
        });
      } else if (tx.type === 'withdrawal') {
        events.push({
          id: `atm-${tx.id}`,
          timestampMs: ts,
          timeLabel: formatEventTime(ts, tz),
          area: 'ATM Cash Manager',
          summary: `EOD withdrawal -${formatCurrencyAUD(tx.totalAmount)} (${tx.notes20}×$20, ${tx.notes50}×$50)`,
          staff: tx.staffName,
          moduleId: 'atm-cash',
          tone: 'neutral',
        });
      } else if (tx.type === 'cycle_count') {
        const mainTotal = calculateCashTotal(tx.mainCassette20, tx.mainCassette50);
        const r20 = sanitizeNoteCount(tx.rejectBin20);
        const r50 = sanitizeNoteCount(tx.rejectBin50);
        const rejectTotal =
          typeof tx.rejectBinTotal === 'number'
            ? tx.rejectBinTotal
            : calculateRejectBinTotal(r20, r50);
        const statusText =
          tx.status === 'matched'
            ? 'Balanced'
            : `Variance ${tx.varianceTotal >= 0 ? '+' : ''}${formatCurrencyAUD(tx.varianceTotal)}`;
        events.push({
          id: `atm-${tx.id}`,
          timestampMs: ts,
          timeLabel: formatEventTime(ts, tz),
          area: 'ATM Cash Manager',
          summary: `Cycle count ${formatCurrencyAUD(tx.physicalTotal)} (Main ${formatCurrencyAUD(mainTotal)} + Reject ${formatCurrencyAUD(rejectTotal)}) · ${statusText}`,
          staff: tx.staffName,
          moduleId: 'atm-cash',
          tone: tx.status === 'matched' ? 'nominal' : 'warning',
        });
      } else if (tx.type === 'adjustment') {
        events.push({
          id: `atm-${tx.id}`,
          timestampMs: ts,
          timeLabel: formatEventTime(ts, tz),
          area: 'ATM Cash Manager',
          summary: `Supervisor balance adjustment: ${tx.reason}`,
          staff: tx.staffName,
          moduleId: 'atm-cash',
          tone: 'warning',
        });
      }
    }
  } catch {
    // Ignore read issues
  }

  // 2. Temperature Logging
  try {
    const equipments = readJson<Equipment[]>(TEMP_STORAGE_KEYS.EQUIPMENTS) ?? [];
    const equipById = new Map(equipments.map((eq) => [eq.id, eq]));
    const records = readJson<TempRecord[]>(TEMP_STORAGE_KEYS.RECORDS) ?? [];
    const sortedRecs = [...records]
      .sort((a, b) => parseMs(b.timestamp) - parseMs(a.timestamp))
      .slice(0, 6);

    for (const rec of sortedRecs) {
      const ts = parseMs(rec.timestamp);
      if (!ts) continue;
      const eq = equipById.get(rec.equipmentId);
      const eqName = eq?.name || 'Cold-chain unit';
      const outOfRange =
        eq != null && (rec.temperature < eq.tempMinThreshold || rec.temperature > eq.tempMaxThreshold);
      events.push({
        id: `temp-${rec.id}`,
        timestampMs: ts,
        timeLabel: formatEventTime(ts, tz),
        area: 'Temperature Logging',
        summary: `${eqName} logged at ${rec.temperature.toFixed(1)}°C${outOfRange ? ' (Out of range)' : ''}`,
        staff: rec.enteredBy || (rec.isManual ? 'Staff' : 'IoT Sensor'),
        moduleId: 'temp-logs',
        tone: outOfRange ? 'warning' : 'nominal',
      });
    }

    const notifications = readJson<AppNotification[]>(TEMP_STORAGE_KEYS.NOTIFICATIONS) ?? [];
    for (const alert of notifications.filter((n) => !n.resolved).slice(0, 3)) {
      const ts = parseMs(alert.timestamp);
      if (!ts) continue;
      events.push({
        id: `temp-alert-${alert.id}`,
        timestampMs: ts,
        timeLabel: formatEventTime(ts, tz),
        area: 'Temperature Logging',
        summary: `Alert: ${alert.message || `${alert.equipmentName} at ${alert.temperature.toFixed(1)}°C`}`,
        staff: 'Threshold Monitor',
        moduleId: 'temp-logs',
        tone: 'warning',
      });
    }
  } catch {
    // Ignore read issues
  }

  // 3. POS & Order Manager
  try {
    const posState = readJson<{
      draftOrders?: Array<{
        id?: string;
        supplierName?: string;
        status?: string;
        updatedAt?: string;
        createdAt?: string;
        totalUnits?: number;
        totalCost?: number;
      }>;
      wastageRecords?: Array<{
        id?: string;
        productName?: string;
        quantity?: number;
        recordedAt?: string;
        recordedBy?: string;
      }>;
      expiryBatches?: Array<{
        id?: string;
        productName?: string;
        quantity?: number;
        expiryDate?: string;
        createdAt?: string;
        status?: string;
      }>;
    }>(POS_LOCAL_STORAGE_KEY);

    for (const order of (posState?.draftOrders ?? []).slice(0, 4)) {
      const ts = parseMs(order.updatedAt || order.createdAt);
      if (!ts) continue;
      const units = Number(order.totalUnits || 0);
      events.push({
        id: `pos-order-${order.id || ts}`,
        timestampMs: ts,
        timeLabel: formatEventTime(ts, tz),
        area: 'POS & Order Manager',
        summary: `${order.supplierName || 'Supplier'} order ${order.status || 'Draft'}${units > 0 ? ` (${units} units)` : ''}`,
        staff: 'Order Engine',
        moduleId: 'pos-orders',
        tone: 'neutral',
      });
    }

    for (const waste of (posState?.wastageRecords ?? []).slice(0, 3)) {
      const ts = parseMs(waste.recordedAt);
      if (!ts) continue;
      events.push({
        id: `pos-waste-${waste.id || ts}`,
        timestampMs: ts,
        timeLabel: formatEventTime(ts, tz),
        area: 'POS & Order Manager',
        summary: `Wastage logged: ${waste.productName || 'Item'} (×${waste.quantity ?? 1})`,
        staff: waste.recordedBy || 'Staff',
        moduleId: 'pos-orders',
        tone: 'warning',
      });
    }

    for (const batch of (posState?.expiryBatches ?? []).slice(0, 3)) {
      const ts = parseMs(batch.createdAt);
      if (!ts) continue;
      events.push({
        id: `pos-exp-${batch.id || ts}`,
        timestampMs: ts,
        timeLabel: formatEventTime(ts, tz),
        area: 'POS & Order Manager',
        summary: `Expiry batch tracked: ${batch.productName || 'Product'} (exp ${batch.expiryDate || '—'})`,
        staff: 'Inventory',
        moduleId: 'pos-orders',
        tone: 'neutral',
      });
    }
  } catch {
    // Ignore read issues
  }

  // 4. Delivery Dockets (BOTG)
  try {
    const dockets = readJson<BotgDocket[]>(BOTG_DOCKETS_KEY) ?? [];
    for (const docket of [...dockets]
      .sort((a, b) => parseMs(b.updated_at || b.created_at) - parseMs(a.updated_at || a.created_at))
      .slice(0, 4)) {
      const ts = parseMs(docket.delivered_at || docket.updated_at || docket.created_at);
      if (!ts) continue;
      events.push({
        id: `botg-${docket.id}`,
        timestampMs: ts,
        timeLabel: formatEventTime(ts, tz),
        area: 'Delivery Dockets',
        summary: `Docket ${docket.docket_number || docket.id.slice(0, 8)} (${docket.customer_name || 'Customer'}) · ${docket.status === 'delivered' ? 'Delivered' : 'Draft ready to pack'}`,
        staff: docket.receiver_name || 'BOTG Staff',
        moduleId: 'delivery-dockets',
        tone: docket.status === 'delivered' ? 'nominal' : 'neutral',
      });
    }
  } catch {
    // Ignore read issues
  }

  // 5. Asset Register
  try {
    const assets = readJson<StoreAsset[]>(ASSETS_STORAGE_KEY) ?? [];
    const sortedAssets = [...assets]
      .sort((a, b) => parseMs(b.updatedAt || b.createdAt) - parseMs(a.updatedAt || a.createdAt))
      .slice(0, 3);
    for (const asset of sortedAssets) {
      const ts = parseMs(asset.updatedAt || asset.createdAt);
      if (!ts) continue;
      const assetLabel = [asset.brand, asset.model || asset.productSpecs].filter(Boolean).join(' ') || asset.category;
      const latestActor = asset.auditTrail?.[0]?.actor || 'Asset Register';
      events.push({
        id: `asset-${asset.id}`,
        timestampMs: ts,
        timeLabel: formatEventTime(ts, tz),
        area: 'Asset Register',
        summary: `${asset.assetTag} ${assetLabel} (${asset.status})`,
        staff: latestActor,
        moduleId: 'assets',
        tone: asset.status === 'Broken' || asset.status === 'Inactive' ? 'warning' : 'neutral',
      });
    }
  } catch {
    // Ignore read issues
  }

  // 6. Facebook Manager
  try {
    const fbState = readJson<{
      logs?: Array<{
        id?: string;
        action?: string;
        details?: string;
        userName?: string;
        timestamp?: string;
      }>;
      posts?: Array<{
        id?: string;
        title?: string;
        status?: string;
        updatedAt?: string;
        createdAt?: string;
      }>;
    }>(FB_POST_STORAGE_KEY);

    for (const log of (fbState?.logs ?? []).slice(0, 4)) {
      const ts = parseMs(log.timestamp);
      if (!ts) continue;
      events.push({
        id: `fb-log-${log.id || ts}`,
        timestampMs: ts,
        timeLabel: formatEventTime(ts, tz),
        area: 'AI Facebook Manager',
        summary: `${log.action || 'Post activity'}${log.details ? `: ${log.details}` : ''}`,
        staff: log.userName || 'Marketing',
        moduleId: 'fb-posts',
        tone: 'neutral',
      });
    }
  } catch {
    // Ignore read issues
  }

  return events
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .slice(0, maxItems);
}
