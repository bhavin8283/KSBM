import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';

export type SupplierDropdownMode = 'configured_only' | 'all_prioritized';
export type OrderLookbackMode = '4w_equal' | '4w_weighted' | '8w_weighted';
export type NegativeStockMode = 'treat_as_zero' | 'add_back_deficit';

export interface OrderEngineSettings {
  supplierDropdownMode: SupplierDropdownMode;
  lookbackMode: OrderLookbackMode;
  outlierSmoothing: boolean;
  negativeStockMode: NegativeStockMode;
  shelfLifeCapEnabled: boolean;
  enableAiNotes: boolean;
}

export const DEFAULT_ORDER_ENGINE_SETTINGS: OrderEngineSettings = {
  supplierDropdownMode: 'configured_only',
  lookbackMode: '4w_weighted',
  outlierSmoothing: true,
  negativeStockMode: 'treat_as_zero',
  shelfLifeCapEnabled: true,
  enableAiNotes: true,
};

export interface ProductPackEntry {
  minPackQty: number;
  shelfLifeDays: number;
}

export interface ServerOverlayState {
  stores: any[];
  activeStoreId: string;
  forceLiveMode: boolean;
  syncedTables: string[];
  departmentSettings: Record<string, { isCore: boolean; isGeneral: boolean }>;
  departmentVisibility: Record<string, boolean>;
  supplierConfigs: Record<string, any>;
  orderEngineSettings: OrderEngineSettings;
  expiryBatches: any[];
  expirySettings: { criticalDays: number; warningDays: number; autoFlagOrder: boolean };
  wastageRecords: any[];
  draftOrders: any[];
  productAliases: Record<string, string | string[]>;
  productPackSizes: Record<string, number | ProductPackEntry>;
  productPhotos: Record<string, string>;
  starredProducts: Array<string | number>;
  starredProductsBySupplier: Record<string, Array<string | number>>;
  stockObservations: any[];
}

export const WEEKDAYS_LIST = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

const STATE_DIR = path.resolve(process.cwd(), '.ksbm-data');
const STATE_FILE = path.join(STATE_DIR, 'pos-overlay-state.json');

export function normalizeOrderEngineSettings(raw: any): OrderEngineSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_ORDER_ENGINE_SETTINGS };
  return {
    supplierDropdownMode:
      raw.supplierDropdownMode === 'all_prioritized' ? 'all_prioritized' : 'configured_only',
    lookbackMode:
      raw.lookbackMode === '4w_equal' || raw.lookbackMode === '8w_weighted'
        ? raw.lookbackMode
        : '4w_weighted',
    outlierSmoothing:
      typeof raw.outlierSmoothing === 'boolean'
        ? raw.outlierSmoothing
        : DEFAULT_ORDER_ENGINE_SETTINGS.outlierSmoothing,
    negativeStockMode:
      raw.negativeStockMode === 'add_back_deficit' ? 'add_back_deficit' : 'treat_as_zero',
    shelfLifeCapEnabled:
      typeof raw.shelfLifeCapEnabled === 'boolean'
        ? raw.shelfLifeCapEnabled
        : DEFAULT_ORDER_ENGINE_SETTINGS.shelfLifeCapEnabled,
    enableAiNotes:
      typeof raw.enableAiNotes === 'boolean'
        ? raw.enableAiNotes
        : DEFAULT_ORDER_ENGINE_SETTINGS.enableAiNotes,
  };
}

export function createDefaultServerState(): ServerOverlayState {
  return {
    stores: [],
    activeStoreId: '',
    forceLiveMode: true,
    syncedTables: [
      'StockItems',
      'StockItemsValue',
      'Departments',
      'Groups',
      'Creditor',
      'CreditorStockCodes',
      'StockTransaction',
      'Transactions',
      'TransactionsLine',
      'TransactionType',
      'Clerk',
      'POSTerminals',
      'CashDeclaration',
    ],
    departmentSettings: {},
    departmentVisibility: {},
    supplierConfigs: {},
    orderEngineSettings: { ...DEFAULT_ORDER_ENGINE_SETTINGS },
    expiryBatches: [],
    expirySettings: { criticalDays: 3, warningDays: 7, autoFlagOrder: true },
    wastageRecords: [],
    draftOrders: [],
    productAliases: {},
    productPackSizes: {},
    productPhotos: {},
    starredProducts: [],
    starredProductsBySupplier: {},
    stockObservations: [],
  };
}

export function loadPersistedServerState(): ServerOverlayState {
  const defaults = createDefaultServerState();
  try {
    if (!fs.existsSync(STATE_FILE)) return defaults;
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    if (!raw.trim()) return defaults;
    const parsed = JSON.parse(raw) as Partial<ServerOverlayState>;
    return {
      ...defaults,
      ...parsed,
      stores: Array.isArray(parsed.stores) ? parsed.stores : defaults.stores,
      syncedTables: Array.isArray(parsed.syncedTables) ? parsed.syncedTables : defaults.syncedTables,
      departmentSettings:
        parsed.departmentSettings && typeof parsed.departmentSettings === 'object'
          ? parsed.departmentSettings
          : defaults.departmentSettings,
      departmentVisibility:
        parsed.departmentVisibility && typeof parsed.departmentVisibility === 'object'
          ? parsed.departmentVisibility
          : defaults.departmentVisibility,
      supplierConfigs:
        parsed.supplierConfigs && typeof parsed.supplierConfigs === 'object'
          ? parsed.supplierConfigs
          : defaults.supplierConfigs,
      orderEngineSettings: normalizeOrderEngineSettings(parsed.orderEngineSettings),
      expiryBatches: Array.isArray(parsed.expiryBatches) ? parsed.expiryBatches : defaults.expiryBatches,
      expirySettings: {
        ...defaults.expirySettings,
        ...(parsed.expirySettings || {}),
      },
      wastageRecords: Array.isArray(parsed.wastageRecords) ? parsed.wastageRecords : defaults.wastageRecords,
      draftOrders: Array.isArray(parsed.draftOrders) ? parsed.draftOrders : defaults.draftOrders,
      productAliases:
        parsed.productAliases && typeof parsed.productAliases === 'object'
          ? parsed.productAliases
          : defaults.productAliases,
      productPackSizes:
        parsed.productPackSizes && typeof parsed.productPackSizes === 'object'
          ? parsed.productPackSizes
          : defaults.productPackSizes,
      productPhotos:
        parsed.productPhotos && typeof parsed.productPhotos === 'object'
          ? parsed.productPhotos
          : defaults.productPhotos,
      starredProducts: Array.isArray(parsed.starredProducts) ? parsed.starredProducts : defaults.starredProducts,
      starredProductsBySupplier:
        parsed.starredProductsBySupplier && typeof parsed.starredProductsBySupplier === 'object'
          ? parsed.starredProductsBySupplier
          : defaults.starredProductsBySupplier,
      stockObservations: Array.isArray(parsed.stockObservations)
        ? parsed.stockObservations
        : defaults.stockObservations,
    };
  } catch (err) {
    console.warn('[KSBM] Could not load persisted overlay state, using defaults:', err);
    return defaults;
  }
}

export function persistServerState(state: ServerOverlayState): void {
  try {
    if (!fs.existsSync(STATE_DIR)) {
      fs.mkdirSync(STATE_DIR, { recursive: true });
    }
    const tmpFile = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.warn('[KSBM] Failed to persist overlay state:', err);
  }
}

export function getPackInfo(
  packSizes: Record<string, number | ProductPackEntry>,
  productId: string | number
): ProductPackEntry {
  const entry = packSizes[String(productId)];
  if (typeof entry === 'number') {
    return {
      minPackQty: Number.isFinite(entry) && entry >= 1 ? Math.round(entry) : 1,
      shelfLifeDays: 10,
    };
  }
  if (entry && typeof entry === 'object') {
    const rawPack = Number(entry.minPackQty);
    const rawShelf = Number(entry.shelfLifeDays);
    return {
      minPackQty: Number.isFinite(rawPack) && rawPack >= 1 ? Math.round(rawPack) : 1,
      shelfLifeDays: Number.isFinite(rawShelf) && rawShelf >= 1 ? Math.round(rawShelf) : 10,
    };
  }
  return { minPackQty: 1, shelfLifeDays: 10 };
}

export function getAliasDisplayName(
  aliases: Record<string, string | string[]>,
  productId: string | number,
  fallbackName: string
): string {
  const entry = aliases[String(productId)];
  if (typeof entry === 'string' && entry.trim()) {
    return entry.trim();
  }
  if (Array.isArray(entry) && entry.length > 0 && typeof entry[0] === 'string' && entry[0].trim()) {
    return entry[0].trim();
  }
  return fallbackName;
}

export function getStarredIdsForSupplier(
  bySupplier: Record<string, Array<string | number>>,
  keys: Array<string | number | undefined | null>
): Set<string> {
  const cleanKeys = keys
    .map((k) => (k === undefined || k === null ? '' : String(k).trim()))
    .filter(Boolean);

  for (const key of cleanKeys) {
    if (Array.isArray(bySupplier[key])) {
      return new Set(bySupplier[key].map((x) => String(x)));
    }
  }

  for (const [storedKey, ids] of Object.entries(bySupplier)) {
    const low = storedKey.trim().toLowerCase();
    if (cleanKeys.some((k) => k.toLowerCase() === low) && Array.isArray(ids)) {
      return new Set(ids.map((x) => String(x)));
    }
  }

  return new Set<string>();
}

export function setStarredIdsForSupplier(
  bySupplier: Record<string, Array<string | number>>,
  keys: Array<string | number | undefined | null>,
  productIds: Array<string | number>
): void {
  const deduped = Array.from(
    new Set(
      productIds
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0)
    )
  );
  const cleanKeys = Array.from(
    new Set(
      keys
        .map((k) => (k === undefined || k === null ? '' : String(k).trim()))
        .filter(Boolean)
    )
  );
  for (const k of cleanKeys) {
    bySupplier[k] = deduped;
  }
}

export function resolveSupplierConfigFromMap(
  configs: Record<string, any>,
  keys: Array<string | number | undefined | null>
): any | null {
  const cleanKeys = keys
    .map((k) => (k === undefined || k === null ? '' : String(k).trim()))
    .filter(Boolean);

  for (const key of cleanKeys) {
    if (configs[key]) return configs[key];
  }
  for (const [k, v] of Object.entries(configs)) {
    const kLow = k.trim().toLowerCase();
    if (cleanKeys.some((ck) => ck.toLowerCase() === kLow)) {
      return v;
    }
  }
  return null;
}

export function computeReplenishmentCoverageDays(
  selectedSchedule: any,
  allSchedules: any[] = []
): string[] {
  const daysList = [...WEEKDAYS_LIST];
  if (!selectedSchedule) return daysList;

  if (Array.isArray(selectedSchedule.activeDays) && selectedSchedule.activeDays.length > 0) {
    const filtered = daysList.filter((d) =>
      selectedSchedule.activeDays.some((ad: string) => String(ad).toLowerCase() === d.toLowerCase())
    );
    if (filtered.length > 0) return filtered;
  }

  const startIdx = daysList.findIndex(
    (d) => d.toLowerCase() === String(selectedSchedule.deliveryDay || '').toLowerCase()
  );
  if (startIdx === -1) return daysList;

  const deliveryIdxSet = new Set<number>();
  for (const s of allSchedules) {
    const idx = daysList.findIndex(
      (d) => d.toLowerCase() === String(s?.deliveryDay || '').toLowerCase()
    );
    if (idx !== -1) deliveryIdxSet.add(idx);
  }

  if (deliveryIdxSet.size <= 1) {
    return Array.from({ length: 7 }, (_, offset) => daysList[(startIdx + offset) % 7]);
  }

  const result: string[] = [daysList[startIdx]];
  for (let offset = 1; offset < 7; offset++) {
    const idx = (startIdx + offset) % 7;
    if (deliveryIdxSet.has(idx)) break;
    result.push(daysList[idx]);
  }
  return result;
}

function getMedian(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function smoothAndWeightWeeklyValues(
  weeklyValues: number[],
  lookbackMode: OrderLookbackMode,
  outlierSmoothing: boolean
): number {
  const weeks = lookbackMode === '8w_weighted' ? 8 : 4;
  const slice = weeklyValues.slice(0, weeks);
  while (slice.length < weeks) slice.push(0);

  let adjusted = [...slice];
  if (outlierSmoothing && weeks >= 3) {
    const med = getMedian(slice);
    const maxVal = Math.max(...slice);
    if (med > 0 && maxVal > med * 2.5) {
      const cap = med * 2.5;
      adjusted = slice.map((v) => (v > cap ? cap : v));
    } else if (med === 0 && maxVal > 0) {
      const nonZeroCount = slice.filter((v) => v > 0).length;
      if (nonZeroCount === 1) {
        // One-off spike in an otherwise 0-sales weekday: dampen by 50%
        adjusted = slice.map((v) => (v === maxVal ? v * 0.5 : v));
      }
    }
  }

  let weights: number[];
  if (lookbackMode === '4w_equal') {
    weights = [1, 1, 1, 1];
  } else if (lookbackMode === '8w_weighted') {
    weights = Array.from({ length: 8 }, (_, i) => Math.pow(0.75, i));
  } else {
    // 4w_weighted: recent weeks carry higher weight
    weights = [4, 3, 2, 1];
  }

  let weightedSum = 0;
  let weightTotal = 0;
  for (let i = 0; i < weeks; i++) {
    weightedSum += adjusted[i] * weights[i];
    weightTotal += weights[i];
  }

  return weightTotal > 0 ? weightedSum / weightTotal : 0;
}

export interface PredictionItemInput {
  productId: number;
  stockCode: string;
  barcode: string;
  description: string;
  departmentCode: number | null;
  departmentName: string;
  cost: number;
  dbStock: number;
  minimumStock?: number;
  manualStock?: number | string;
  minPackQty: number;
  shelfLifeDays: number;
  photoUrl?: string | null;
  /** Map of weekday name ('Monday'..'Sunday') -> array of weekly quantities [week0(most recent), week1, ..., week7] */
  weekdaySalesMatrix?: Record<string, number[]>;
  salesLastWeek?: number;
  sales12WeekTotal?: number;
}

export interface ComputedRecommendation {
  productId: number;
  stockCode: string;
  barcode: string;
  description: string;
  departmentCode: number | null;
  departmentName: string;
  department: string;
  cost: number;
  unitCost: number;
  currentStock: number;
  minimumStock: number;
  salesLastWeek: number;
  avgSalesWeekly: number;
  avgSalesForCoverage: number;
  coverageAvg: number;
  recommendedQty: number;
  suggestedQty: number;
  orderQty: number;
  minPackQty: number;
  shelfLifeDays: number;
  photoUrl: string | null;
  reason: string;
}

export function computeItemRecommendation(
  item: PredictionItemInput,
  coverageDays: string[],
  safetyMultiplier: number,
  settings: OrderEngineSettings,
  stockOverride?: number | string | null
): ComputedRecommendation {
  const minPackQty = Math.max(1, Math.round(Number(item.minPackQty) || 1));
  const shelfLifeDays = Math.max(1, Math.round(Number(item.shelfLifeDays) || 10));
  const matrix = item.weekdaySalesMatrix || {};

  let baseCoverageDemand = 0;
  for (const day of coverageDays) {
    const weekSeries = matrix[day] || matrix[day.toLowerCase()] || [];
    baseCoverageDemand += smoothAndWeightWeeklyValues(
      weekSeries,
      settings.lookbackMode,
      settings.outlierSmoothing
    );
  }

  // Fallback to 12-week history if primary 4/8w coverage window has zero recorded sales
  const total12w = Math.max(0, Number(item.sales12WeekTotal) || 0);
  let used12wFallback = false;
  if (baseCoverageDemand <= 0 && total12w > 0 && coverageDays.length > 0) {
    baseCoverageDemand = (total12w / 84) * coverageDays.length;
    used12wFallback = true;
  }

  // Sum all 7 days to derive weekly baseline
  let avgSalesWeekly = 0;
  for (const d of WEEKDAYS_LIST) {
    avgSalesWeekly += smoothAndWeightWeeklyValues(
      matrix[d] || [],
      settings.lookbackMode,
      settings.outlierSmoothing
    );
  }
  if (avgSalesWeekly <= 0 && total12w > 0) {
    avgSalesWeekly = total12w / 12;
  }

  const coverageAvg = Math.round(baseCoverageDemand * 10) / 10;
  const avgDailySales = coverageDays.length > 0 ? baseCoverageDemand / coverageDays.length : 0;

  // Rule 2: Negative POS stock handling
  const hasExplicitOverride =
    stockOverride !== undefined &&
    stockOverride !== null &&
    stockOverride !== '' &&
    Number.isFinite(Number(stockOverride));

  let effectiveStock: number;
  if (hasExplicitOverride) {
    effectiveStock = Math.max(0, Number(stockOverride));
  } else if (item.dbStock < 0) {
    effectiveStock =
      settings.negativeStockMode === 'add_back_deficit' ? item.dbStock : 0;
  } else {
    effectiveStock = item.dbStock;
  }

  const targetDemand = baseCoverageDemand * safetyMultiplier;
  const netNeed = targetDemand - effectiveStock;

  let recommendedQty = 0;
  let reason = '';

  // Rule 3: Keep recommendedQty = 0 when netNeed <= 0; only round up to minPackQty when netNeed > 0
  if (netNeed <= 0) {
    recommendedQty = 0;
    if (baseCoverageDemand <= 0) {
      reason = 'No recent sales in window';
    } else {
      reason = `Stock sufficient (${effectiveStock} on hand vs ${Math.ceil(targetDemand)} needed)`;
    }
  } else {
    let qty = Math.ceil(netNeed / minPackQty) * minPackQty;
    let cappedByShelfLife = false;

    // Shelf-Life Cap aligned strictly to minPackQty multiples
    if (
      settings.shelfLifeCapEnabled &&
      shelfLifeDays > 0 &&
      shelfLifeDays < 30 &&
      avgDailySales > 0
    ) {
      const maxSellable = avgDailySales * shelfLifeDays * safetyMultiplier;
      const roomRemaining = Math.max(0, maxSellable - Math.max(0, effectiveStock));
      const maxAllowedMultiples = Math.floor(roomRemaining / minPackQty) * minPackQty;
      if (maxAllowedMultiples < qty) {
        qty = Math.max(0, maxAllowedMultiples);
        cappedByShelfLife = true;
      }
    }

    recommendedQty = qty;
    if (cappedByShelfLife) {
      reason = `Capped by ${shelfLifeDays}d shelf life (max ${qty} · Pack ${minPackQty})`;
    } else {
      const parts = [
        `Need ${Math.ceil(targetDemand)} for ${coverageDays.length}d`,
        `SOH ${effectiveStock}`,
      ];
      if (minPackQty > 1) parts.push(`Pack ${minPackQty}`);
      if (used12wFallback) parts.push('12w avg');
      reason = parts.join(' · ');
    }
  }

  return {
    productId: item.productId,
    stockCode: item.stockCode,
    barcode: item.barcode,
    description: item.description,
    departmentCode: item.departmentCode,
    departmentName: item.departmentName,
    department: item.departmentName,
    cost: item.cost,
    unitCost: item.cost,
    currentStock: effectiveStock,
    minimumStock: Number(item.minimumStock) || 0,
    salesLastWeek: Math.round((Number(item.salesLastWeek) || 0) * 10) / 10,
    avgSalesWeekly: Math.round(avgSalesWeekly * 10) / 10,
    avgSalesForCoverage: coverageAvg,
    coverageAvg,
    recommendedQty,
    suggestedQty: recommendedQty,
    orderQty: recommendedQty,
    minPackQty,
    shelfLifeDays,
    photoUrl: item.photoUrl || null,
    reason,
  };
}

export async function enrichReasonsWithGemini(
  recommendations: ComputedRecommendation[],
  supplierName: string,
  coverageDays: string[]
): Promise<{ recommendations: ComputedRecommendation[]; aiUsed: boolean }> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '').trim();
  if (!apiKey || recommendations.length === 0) {
    return { recommendations, aiUsed: false };
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const sample = recommendations.slice(0, 45).map((r) => ({
      productId: String(r.productId),
      description: r.description,
      currentStock: r.currentStock,
      coverageAvg: r.coverageAvg,
      recommendedQty: r.recommendedQty,
      minPackQty: r.minPackQty,
      shelfLifeDays: r.shelfLifeDays,
      baselineReason: r.reason,
    }));

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Supplier: ${supplierName}. Coverage days: ${coverageDays.join(', ')}.
Review these replenishment lines and write concise 4-8 word reasons explaining each recommendedQty (keep quantities accurate; do not invent numbers):\n${JSON.stringify(sample)}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            notes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  productId: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
              },
            },
          },
        },
      },
    });

    const parsed = JSON.parse((response.text || '{}').trim()) as {
      notes?: Array<{ productId: string; reason: string }>;
    };
    const noteMap = new Map(
      (parsed.notes || []).map((n) => [String(n.productId), String(n.reason || '').trim()])
    );
    if (noteMap.size === 0) return { recommendations, aiUsed: false };

    return {
      aiUsed: true,
      recommendations: recommendations.map((r) => {
        const note = noteMap.get(String(r.productId));
        return note ? { ...r, reason: note } : r;
      }),
    };
  } catch {
    return { recommendations, aiUsed: false };
  }
}
