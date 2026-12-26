import { Type } from '@google/genai';
import {
  AI_MODELS,
  generateStoreJson,
  generateStoreText,
  isGeminiConfigured,
} from '../../../shared/aiClient';
import { formatISODateAU } from '../../../shared/formatters';
import { syncModuleState } from '../../../shared/supabaseSync';
import type { BusinessConfig, PosOrderSummary, StaffProfile } from '../../../types';
import type { OrderEngineSettings, POSDashboardData, StoreLocation, SupplierConfigMap } from '../types';
import {
  DEFAULT_ORDER_ENGINE_SETTINGS,
  findConfigForSupplier,
  getReplenishmentCoverageDays,
  normalizeOrderEngineSettings,
} from '../supplierConfigUtils';

export const POS_LOCAL_STORAGE_KEY = 'ksbm_pos_local_state';

interface PosLocalState {
  inventory: any[];
  expiryBatches: any[];
  expirySettings: {
    criticalDays: number;
    warningDays: number;
    autoFlagOrder: boolean;
  };
  wastageRecords: any[];
  suppliers: Array<{ id: string; name: string; code?: string; productCount?: number; starredCount?: number }>;
  supplierConfigs: SupplierConfigMap;
  orderEngineSettings: OrderEngineSettings;
  draftOrders: any[];
  departmentSettings: Record<string, { isCore: boolean; isGeneral: boolean }>;
  departmentVisibility: Record<string, boolean>;
  productAliases: Record<string, string | string[]>;
  productPackSizes: Record<string, number | { minPackQty: number; shelfLifeDays: number }>;
  productPhotos: Record<string, string>;
  starredProducts: Array<string | number>;
  starredProductsBySupplier: Record<string, Array<string | number>>;
  stockObservations: any[];
  stores: StoreLocation[];
  activeStoreId: string;
  syncedTables: string[];
  forceLiveMode: boolean;
}

export type PosApiConfigInput = Partial<Omit<BusinessConfig, 'posIntegration'>> & {
  posIntegration?: Partial<BusinessConfig['posIntegration']>;
};

interface PosApiRuntimeContext {
  apiBaseUrl: string;
  businessConfig?: PosApiConfigInput;
  currentUser?: StaffProfile | null;
}

let runtimeContext: PosApiRuntimeContext = {
  apiBaseUrl: '',
};

export interface PosRemoteDiagnostic {
  ok: boolean;
  backendReachable: boolean;
  sqlConnected: boolean;
  attemptedUrl: string;
  httpStatus?: number;
  contentType?: string;
  errorCode?: string;
  reason: string;
  checkedAt: string;
}

export const POS_DIAGNOSTIC_EVENT = 'ksbm-pos-diagnostic-updated';

let lastRemoteProbeFailedAt = 0;
let lastRemoteProbeBase = '';
let lastRemoteDiagnostic: PosRemoteDiagnostic | null = null;
let authPausedFingerprint = '';
const REMOTE_RETRY_COOLDOWN_MS = 20_000;

function isLoginFailureError(errorCode?: string, reason?: string): boolean {
  return (
    /ELOGIN/i.test(errorCode || '') ||
    /Login failed for user/i.test(reason || '')
  );
}

function buildCredentialFingerprint(
  base: string,
  cfg?: PosApiConfigInput,
  payload?: PosTunnelConnectPayload
): string {
  const pi = cfg?.posIntegration;
  if (payload) {
    return [
      base,
      payload.storeId || cfg?.storeId || '',
      payload.tunnelHostname || '',
      payload.localPort || '',
      payload.server || '',
      payload.port || '',
      payload.database || '',
      payload.user || '',
      payload.password || '',
    ].join('|');
  }
  return [
    base,
    cfg?.storeId || '',
    pi?.tunnelHostname || '',
    pi?.localPort || '',
    pi?.sqlServerHost || '',
    pi?.sqlPort || '',
    pi?.sqlDatabase || '',
    pi?.sqlUser || '',
    pi?.sqlPassword || '',
  ].join('|');
}

export function isPosAuthPausedForConfig(cfg?: PosApiConfigInput): boolean {
  if (!authPausedFingerprint) return false;
  const base = normalizePosApiBaseUrl(cfg?.posIntegration?.apiBaseUrl);
  return authPausedFingerprint === buildCredentialFingerprint(base, cfg);
}

export function clearPosAuthPause(): void {
  authPausedFingerprint = '';
}

export function isCloudflareTunnelToken(raw?: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed || !trimmed.startsWith('eyJ') || trimmed.includes('://') || trimmed.includes('/')) {
    return false;
  }
  try {
    const decoded = atob(trimmed.replace(/-/g, '+').replace(/_/g, '/'));
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    return Boolean(
      parsed &&
        typeof parsed === 'object' &&
        typeof parsed.t === 'string' &&
        (typeof parsed.a === 'string' || typeof parsed.s === 'string')
    );
  } catch {
    return trimmed.length > 60 && /^[A-Za-z0-9_-]+=*$/.test(trimmed);
  }
}

export function normalizePosApiBaseUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (isCloudflareTunnelToken(trimmed)) return '';
  if (trimmed.startsWith('/')) {
    const cleaned = trimmed.replace(/\/+$/, '');
    return cleaned === '/api' ? '' : cleaned.replace(/\/api$/i, '');
  }
  const hasProtocol = /^https?:\/\//i.test(trimmed);
  const isLocalHost = /^(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(
    trimmed
  );
  const withProto = hasProtocol ? trimmed : `${isLocalHost ? 'http' : 'https'}://${trimmed}`;
  return withProto.replace(/\/+$/, '').replace(/\/api$/i, '');
}

function isSameOriginUrl(urlStr: string): boolean {
  if (urlStr.startsWith('/')) return true;
  if (typeof window === 'undefined') return false;
  try {
    return new URL(urlStr, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
}

export function recordPosDiagnostic(diag: PosRemoteDiagnostic) {
  lastRemoteDiagnostic = diag;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(POS_DIAGNOSTIC_EVENT, { detail: diag }));
  }
}

export function getLastPosRemoteDiagnostic(): PosRemoteDiagnostic | null {
  return lastRemoteDiagnostic;
}

export function setPosApiContext(ctx: {
  apiBaseUrl?: string;
  businessConfig?: PosApiConfigInput;
  currentUser?: StaffProfile | null;
}) {
  const normalizedBase = normalizePosApiBaseUrl(
    ctx.apiBaseUrl ?? ctx.businessConfig?.posIntegration?.apiBaseUrl ?? ''
  );
  if (normalizedBase !== lastRemoteProbeBase) {
    lastRemoteProbeFailedAt = 0;
    lastRemoteProbeBase = normalizedBase;
    if (!normalizedBase) {
      lastRemoteDiagnostic = null;
    }
  }
  runtimeContext = {
    apiBaseUrl: normalizedBase,
    businessConfig: ctx.businessConfig,
    currentUser: ctx.currentUser,
  };
}

export function resetRemoteProbeCooldown() {
  lastRemoteProbeFailedAt = 0;
}

function buildDefaultStoreFromConfig(cfg?: PosApiConfigInput): StoreLocation {
  const storeId = cfg?.storeId || 'kwik-stop-queens-rd';
  const host = cfg?.posIntegration?.sqlServerHost || '127.0.0.1';
  const port = Number(cfg?.posIntegration?.sqlPort) || 1433;
  const db = cfg?.posIntegration?.sqlDatabase || 'IPSTransaction';

  return {
    id: storeId,
    code: cfg?.storeCode || 'KS01',
    name: cfg?.storeName || 'Kwik Stop',
    address: cfg?.address || '92 Queens Rd, Hermit Park QLD 4812',
    city: 'Hermit Park',
    state: 'QLD',
    postcode: '4812',
    phone: cfg?.phone || '(07) 4725 8910',
    email: cfg?.email || '',
    operatingHours: cfg?.operatingHours || 'Mon–Sun · 5:30 AM – 10:00 PM',
    storeType: 'Flagship',
    posTerminalCount: 2,
    taxRate: 10,
    isActive: true,
    isDefault: true,
    timeZone: cfg?.timezone || 'Australia/Brisbane',
    dateFormat: cfg?.dateFormat || 'DD/MM/YYYY',
    timeFormat: cfg?.timeFormat || '12h',
    cloudflared: {
      tunnelHostname: host === '127.0.0.1' ? '' : host,
      localPort: port,
      protocol: 'tcp',
      originTarget: `tcp://127.0.0.1:${port}`,
      status: cfg?.posIntegration?.cloudflareTunnelEnabled ? 'Standby' : 'Offline',
      autoReconnect: true,
    },
    sql: {
      server: host,
      port,
      database: db,
      user: '',
      password: '',
      authType: 'sql',
      encrypt: false,
      trustServerCertificate: true,
    },
  };
}

function createInitialLocalState(cfg?: PosApiConfigInput): PosLocalState {
  const defaultStore = buildDefaultStoreFromConfig(cfg);
  const suppliers = (cfg?.defaultSuppliers || []).map((name, idx) => ({
    id: `sup-${idx + 1}`,
    name,
    code: name
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 6)
      .toUpperCase(),
    productCount: 0,
  }));

  return {
    inventory: [],
    expiryBatches: [],
    expirySettings: {
      criticalDays: 3,
      warningDays: 7,
      autoFlagOrder: true,
    },
    wastageRecords: [],
    suppliers,
    supplierConfigs: {},
    orderEngineSettings: { ...DEFAULT_ORDER_ENGINE_SETTINGS },
    draftOrders: [],
    departmentSettings: {},
    departmentVisibility: {},
    productAliases: {},
    productPackSizes: {},
    productPhotos: {},
    starredProducts: [],
    starredProductsBySupplier: {},
    stockObservations: [],
    stores: [defaultStore],
    activeStoreId: defaultStore.id,
    syncedTables: ['StockItems', 'Departments', 'Creditor', 'SaleHeader', 'SaleLine'],
    forceLiveMode: true,
  };
}

export function loadPosLocalState(cfg?: PosApiConfigInput): PosLocalState {
  const fallback = createInitialLocalState(cfg ?? runtimeContext.businessConfig);
  try {
    const raw = localStorage.getItem(POS_LOCAL_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PosLocalState>;
    return {
      ...fallback,
      ...parsed,
      inventory: Array.isArray(parsed.inventory) ? parsed.inventory : fallback.inventory,
      expiryBatches: Array.isArray(parsed.expiryBatches)
        ? parsed.expiryBatches
        : fallback.expiryBatches,
      expirySettings: {
        ...fallback.expirySettings,
        ...(parsed.expirySettings ?? {}),
      },
      wastageRecords: Array.isArray(parsed.wastageRecords)
        ? parsed.wastageRecords
        : fallback.wastageRecords,
      suppliers:
        Array.isArray(parsed.suppliers) && parsed.suppliers.length > 0
          ? parsed.suppliers
          : fallback.suppliers,
      supplierConfigs:
        parsed.supplierConfigs && typeof parsed.supplierConfigs === 'object'
          ? parsed.supplierConfigs
          : fallback.supplierConfigs,
      orderEngineSettings: normalizeOrderEngineSettings(parsed.orderEngineSettings),
      draftOrders: Array.isArray(parsed.draftOrders)
        ? parsed.draftOrders
        : fallback.draftOrders,
      departmentSettings:
        parsed.departmentSettings && typeof parsed.departmentSettings === 'object'
          ? parsed.departmentSettings
          : fallback.departmentSettings,
      departmentVisibility:
        parsed.departmentVisibility && typeof parsed.departmentVisibility === 'object'
          ? parsed.departmentVisibility
          : fallback.departmentVisibility,
      productAliases:
        parsed.productAliases && typeof parsed.productAliases === 'object'
          ? parsed.productAliases
          : fallback.productAliases,
      productPackSizes:
        parsed.productPackSizes && typeof parsed.productPackSizes === 'object'
          ? parsed.productPackSizes
          : fallback.productPackSizes,
      productPhotos:
        parsed.productPhotos && typeof parsed.productPhotos === 'object'
          ? parsed.productPhotos
          : fallback.productPhotos,
      starredProducts: Array.isArray(parsed.starredProducts)
        ? parsed.starredProducts
        : fallback.starredProducts,
      starredProductsBySupplier:
        parsed.starredProductsBySupplier && typeof parsed.starredProductsBySupplier === 'object'
          ? parsed.starredProductsBySupplier
          : fallback.starredProductsBySupplier,
      stockObservations: Array.isArray(parsed.stockObservations)
        ? parsed.stockObservations
        : fallback.stockObservations,
      stores:
        Array.isArray(parsed.stores) && parsed.stores.length > 0
          ? parsed.stores
          : fallback.stores,
      activeStoreId: parsed.activeStoreId || fallback.activeStoreId,
      syncedTables: Array.isArray(parsed.syncedTables)
        ? parsed.syncedTables
        : fallback.syncedTables,
      forceLiveMode:
        typeof parsed.forceLiveMode === 'boolean'
          ? parsed.forceLiveMode
          : fallback.forceLiveMode,
    };
  } catch {
    return fallback;
  }
}

function getLocalPackInfo(
  packSizes: Record<string, number | { minPackQty: number; shelfLifeDays: number }>,
  productId: string | number
): { minPackQty: number; shelfLifeDays: number } {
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

function getLocalAliasName(
  aliases: Record<string, string | string[]>,
  productId: string | number,
  fallbackName: string
): string {
  const entry = aliases[String(productId)];
  if (typeof entry === 'string' && entry.trim()) return entry.trim();
  if (Array.isArray(entry) && entry.length > 0 && typeof entry[0] === 'string' && entry[0].trim()) {
    return entry[0].trim();
  }
  return fallbackName;
}

function getLocalStarredSet(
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
  for (const [k, ids] of Object.entries(bySupplier)) {
    const low = k.trim().toLowerCase();
    if (cleanKeys.some((ck) => ck.toLowerCase() === low) && Array.isArray(ids)) {
      return new Set(ids.map((x) => String(x)));
    }
  }
  return new Set<string>();
}

function setLocalStarredIds(
  bySupplier: Record<string, Array<string | number>>,
  keys: Array<string | number | undefined | null>,
  productIds: Array<string | number>
): void {
  const deduped = Array.from(
    new Set(productIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))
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

export function savePosLocalState(
  state: PosLocalState,
  options?: { skipCloudSync?: boolean; actorName?: string }
): void {
  try {
    localStorage.setItem(POS_LOCAL_STORAGE_KEY, JSON.stringify(state));
    if (!options?.skipCloudSync) {
      syncModuleState(
        'pos_cache',
        state,
        options?.actorName || runtimeContext.currentUser?.name || 'POS Staff'
      );
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ksbm-pos-data-changed'));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function applyRemotePosLocalState(payload: Partial<PosLocalState>): void {
  if (!payload || typeof payload !== 'object') return;
  const base = createInitialLocalState(runtimeContext.businessConfig);
  const merged: PosLocalState = {
    ...base,
    ...payload,
  };
  savePosLocalState(merged, { skipCloudSync: true });
}

function makeJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function parseJsonBody(init?: RequestInit): any {
  if (!init?.body || typeof init.body !== 'string') return {};
  try {
    return JSON.parse(init.body);
  } catch {
    return {};
  }
}

function buildOfflineDashboardPayload(
  state: PosLocalState,
  cfg?: PosApiConfigInput,
  dateParam?: string | null
): POSDashboardData & { isLive: boolean; offlineCached: boolean; refDate: string } {
  const refDate = dateParam || formatISODateAU(new Date(), cfg?.timezone || 'Australia/Brisbane');
  return {
    isLive: false,
    offlineCached: true,
    refDate,
    sessionSales: 0,
    sessionSalesLastWeekSameTime: 0,
    sessionSalesLastWeekSameDayTotal: 0,
    sessionCustomers: 0,
    sessionCustomersLastWeekSameTime: 0,
    sessionCustomersLastWeekSameDayTotal: 0,
    wtdSales: 0,
    wtdSalesLastWeekSameTime: 0,
    wtdSalesLastWeekTotal: 0,
    wtdCustomers: 0,
    wtdCustomersLastWeekSameTime: 0,
    wtdCustomersLastWeekTotal: 0,
    mtdSales: 0,
    mtdSalesLastMonthSameTime: 0,
    mtdSalesLastMonthTotal: 0,
    mtdCustomers: 0,
    mtdCustomersLastMonthSameTime: 0,
    mtdCustomersLastMonthTotal: 0,
    todaySales: 0,
    currentSales: 0,
    lastWeekSameTimeSales: 0,
    totalSales: 0,
    lastMonthSameTimeSales: 0,
    totalMonthSales: 0,
    customerCount: 0,
    lastWeekCustomerCount: 0,
    avgBasketValue: 0,
    hourlyTrend: [],
    departmentSales: [],
    categorySales: [],
    tenderSales: [],
    ...(state.expiryBatches.length > 0 ? {} : {}),
  };
}

function countExpiryStats(batches: any[]) {
  const now = Date.now();
  let expiredBatchesCount = 0;
  let expiringSoonCount = 0;

  for (const b of batches) {
    if (b?.status && String(b.status).toLowerCase() !== 'active') continue;
    const expDate = b?.expiryDate ? new Date(b.expiryDate).getTime() : NaN;
    if (Number.isNaN(expDate)) continue;
    const days = Math.ceil((expDate - now) / (1000 * 60 * 60 * 24));
    if (days < 0) expiredBatchesCount += 1;
    else if (days <= 7) expiringSoonCount += 1;
  }

  return { expiredBatchesCount, expiringSoonCount };
}

async function handleAssistantChatLocally(body: any, state: PosLocalState): Promise<any> {
  const message = String(body?.message || '').trim();
  if (!message) {
    return { reply: 'Ask me about inventory items, expiry batches, draft orders, or store operations.', isAI: false, source: 'Local POS Cache' };
  }

  const cfg = runtimeContext.businessConfig;
  const qLower = message.toLowerCase();
  const matchingInv = state.inventory
    .filter((item) => {
      const text = `${item.longDescription || ''} ${item.itemCode || ''} ${item.scanCode || ''} ${item.departmentName || ''}`.toLowerCase();
      return text.includes(qLower) || qLower.split(/\s+/).some((w) => w.length > 2 && text.includes(w));
    })
    .slice(0, 8);

  const matchingBatches = state.expiryBatches
    .filter((b) => String(b.status || 'active').toLowerCase() === 'active')
    .slice(0, 10);

  if (isGeminiConfigured()) {
    try {
      const historyLines = Array.isArray(body?.conversationHistory)
        ? body.conversationHistory
            .slice(-6)
            .map((m: any) => `${m.role === 'user' ? 'Staff' : 'Assistant'}: ${m.text}`)
            .join('\n')
        : '';

      const storeSnapshot = {
        tunnelStatus: 'IdealPOS Tunnel Offline — Viewing Cached/Local Data',
        cachedInventoryCount: state.inventory.length,
        matchingInventory: matchingInv.map((i) => ({
          itemCode: i.itemCode,
          barcode: i.scanCode,
          description: i.longDescription,
          dept: i.departmentName,
          stock: i.currentStock,
          sellPrice: i.sellingPrice,
        })),
        activeExpiryBatchesCount: state.expiryBatches.filter((b) => !b.status || b.status === 'active').length,
        expiryBatchesSample: matchingBatches.map((b) => ({
          productName: b.productName,
          qty: b.quantity,
          expiryDate: b.expiryDate,
          status: b.status || 'active',
        })),
        savedDraftOrdersCount: state.draftOrders.length,
        configuredSuppliers: state.suppliers.map((s) => s.name),
      };

      const prompt = [
        historyLines ? `Recent conversation:\n${historyLines}\n` : '',
        `Current KSBM Local POS Snapshot:\n${JSON.stringify(storeSnapshot, null, 2)}`,
        `\nStaff question: "${message}"`,
        '\nNote: The live IdealPOS SQL Server tunnel is currently offline, so answer truthfully from the cached snapshot above without inventing sales numbers.',
      ].join('\n');

      const reply = await generateStoreText({
        prompt,
        businessConfig: cfg as Partial<BusinessConfig> | undefined,
        model: AI_MODELS.fast,
        systemInstruction:
          'You are the IdealPOS Store Operations Assistant inside Kwik Stop Business Manager. Answer clearly in Markdown. Never invent live SQL sales figures when IdealPOS Tunnel is offline.',
      });

      return {
        reply: reply || 'No response returned.',
        isAI: true,
        source: 'Gemini AI · Local POS Cache',
      };
    } catch (err: any) {
      return {
        reply: `⚠️ Could not query Gemini AI (${err?.message || 'Error'}). Live IdealPOS SQL tunnel is also offline.`,
        isAI: false,
        source: 'Local POS Cache',
        error: true,
      };
    }
  }

  const lines: string[] = [
    '**IdealPOS Tunnel Offline — Viewing Cached/Local Data**',
    '',
    `• Cached inventory items: **${state.inventory.length}**`,
    `• Active expiry batches: **${matchingBatches.length}**`,
    `• Saved draft orders: **${state.draftOrders.length}**`,
  ];

  if (matchingInv.length > 0) {
    lines.push('', '### Matching Cached Items');
    for (const item of matchingInv) {
      lines.push(`* **${item.longDescription}** (\`${item.itemCode}\`) — Stock: ${item.currentStock ?? 0}`);
    }
  }

  lines.push(
    '',
    '*Connect your IdealPOS Cloudflare Tunnel or configure `VITE_GEMINI_API_KEY` to enable full conversational SQL & AI insights.*'
  );

  return {
    reply: lines.join('\n'),
    isAI: false,
    source: 'Local POS Cache',
  };
}

async function handleOrdersRecommendLocally(body: any, state: PosLocalState): Promise<any> {
  const items = Array.isArray(body?.items) ? body.items : [];
  const stockOverrides = body?.stockOverrides || {};
  const supplierId = String(body?.supplierId || '');
  const scheduleIndex = Number(body?.scheduleIndex) || 0;
  const matchedSup = state.suppliers.find(
    (s) =>
      String(s.id) === supplierId ||
      (s.code && s.code.toLowerCase() === supplierId.toLowerCase()) ||
      (s.name && s.name.toLowerCase() === supplierId.toLowerCase())
  );
  const cfg = findConfigForSupplier(
    matchedSup || supplierId,
    state.supplierConfigs,
    state.suppliers
  );
  const allSchedules = cfg?.schedules?.length
    ? cfg.schedules
    : [{ cutOffDay: 'Friday', cutOffTime: '10:00', deliveryDay: 'Monday', departments: [] }];
  const selectedSchedule = allSchedules[scheduleIndex] || allSchedules[0];
  const coverageDays = getReplenishmentCoverageDays(selectedSchedule, allSchedules);
  const safetyMult = Number(cfg?.safetyMultiplier) || 1.2;
  const settings = normalizeOrderEngineSettings({
    ...state.orderEngineSettings,
    ...(body?.settings && typeof body.settings === 'object' ? body.settings : {}),
  });

  const baseRecs = items.map((item: any) => {
    const pid = item.productId;
    const packInfo = getLocalPackInfo(state.productPackSizes, pid);
    const minPackQty = Math.max(1, Math.round(Number(item.minPackQty) || packInfo.minPackQty || 1));
    const shelfLifeDays = Math.max(
      1,
      Math.round(Number(item.shelfLifeDays) || packInfo.shelfLifeDays || 10)
    );
    const dbStock = Number(item.dbStock ?? item.currentStock ?? 0);
    const hasOverride =
      stockOverrides[pid] !== undefined &&
      stockOverrides[pid] !== null &&
      stockOverrides[pid] !== '' &&
      Number.isFinite(Number(stockOverrides[pid]));
    let effectiveStock: number;
    if (hasOverride) {
      effectiveStock = Math.max(0, Number(stockOverrides[pid]));
    } else if (dbStock < 0) {
      effectiveStock = settings.negativeStockMode === 'add_back_deficit' ? dbStock : 0;
    } else {
      effectiveStock = dbStock;
    }

    const weeklyAvg = Math.max(0, Number(item.avgSalesWeekly || 0));
    const baseCoverageDemand = (weeklyAvg / 7) * coverageDays.length;
    const targetDemand = baseCoverageDemand * safetyMult;
    const netNeed = targetDemand - effectiveStock;

    let recommendedQty = 0;
    let reason = '';
    if (netNeed <= 0) {
      recommendedQty = 0;
      reason =
        baseCoverageDemand <= 0
          ? 'No recent cached sales'
          : `Stock sufficient (${effectiveStock} vs ${Math.ceil(targetDemand)} needed)`;
    } else {
      let qty = Math.ceil(netNeed / minPackQty) * minPackQty;
      let capped = false;
      const avgDaily = coverageDays.length > 0 ? baseCoverageDemand / coverageDays.length : 0;
      if (settings.shelfLifeCapEnabled && shelfLifeDays > 0 && shelfLifeDays < 30 && avgDaily > 0) {
        const maxSellable = avgDaily * shelfLifeDays * safetyMult;
        const room = Math.max(0, maxSellable - Math.max(0, effectiveStock));
        const maxAllowed = Math.floor(room / minPackQty) * minPackQty;
        if (maxAllowed < qty) {
          qty = Math.max(0, maxAllowed);
          capped = true;
        }
      }
      recommendedQty = qty;
      reason = capped
        ? `Capped by ${shelfLifeDays}d shelf life (max ${qty} · Pack ${minPackQty})`
        : `Need ${Math.ceil(targetDemand)} for ${coverageDays.length}d · SOH ${effectiveStock}${minPackQty > 1 ? ` · Pack ${minPackQty}` : ''}`;
    }

    const coverageAvg = Math.round(baseCoverageDemand * 10) / 10;
    return {
      ...item,
      currentStock: effectiveStock,
      minimumStock: Number(item.minimumStock) || 0,
      salesLastWeek: Number(item.salesLastWeek || 0),
      avgSalesWeekly: weeklyAvg,
      avgSalesForCoverage: coverageAvg,
      coverageAvg,
      minPackQty,
      shelfLifeDays,
      recommendedQty,
      reason,
    };
  });

  if (body?.useAI && settings.enableAiNotes && isGeminiConfigured() && baseRecs.length > 0) {
    try {
      const aiResult = await generateStoreJson<{
        recommendations: Array<{ productId: string; reason: string }>;
      }>({
        prompt: `Write concise 4-8 word replenishment notes for these lines without changing quantities:\n${JSON.stringify(
          baseRecs.slice(0, 40).map((r: any) => ({
            productId: String(r.productId),
            description: r.description,
            currentStock: r.currentStock,
            recommendedQty: r.recommendedQty,
            minPackQty: r.minPackQty,
            baselineReason: r.reason,
          }))
        )}`,
        businessConfig: runtimeContext.businessConfig as Partial<BusinessConfig> | undefined,
        model: AI_MODELS.fast,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            recommendations: {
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
      });

      const byId = new Map(
        (aiResult.recommendations || []).map((r) => [String(r.productId), r])
      );
      return {
        supplier: matchedSup || { id: supplierId, name: supplierId || 'Supplier' },
        config: cfg,
        schedule: selectedSchedule,
        coverageDays,
        daysCovered: coverageDays.length,
        safetyMultiplier: safetyMult,
        recommendations: baseRecs.map((r: any) => {
          const hit = byId.get(String(r.productId));
          return hit?.reason ? { ...r, reason: hit.reason } : r;
        }),
        offlineCached: true,
        aiUsed: true,
      };
    } catch {
      // Fall back to deterministic notes
    }
  }

  return {
    supplier: matchedSup || { id: supplierId, name: supplierId || 'Supplier' },
    config: cfg,
    schedule: selectedSchedule,
    coverageDays,
    daysCovered: coverageDays.length,
    safetyMultiplier: safetyMult,
    recommendations: baseRecs,
    offlineCached: true,
    aiUsed: false,
  };
}

async function handleLocalPosRequest(rawPath: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method || 'GET').toUpperCase();
  const urlObj = new URL(rawPath, 'https://ksbm.local');
  const pathname = urlObj.pathname;
  const searchParams = urlObj.searchParams;
  const body = parseJsonBody(init);
  const state = loadPosLocalState();
  const cfg = runtimeContext.businessConfig;

  // 1. Status & Settings
  if (pathname === '/api/status') {
    const activeStore = state.stores.find((s) => s.id === state.activeStoreId) || state.stores[0];
    return makeJsonResponse({
      connected: false,
      isDemoMode: false,
      offlineCached: true,
      forceLiveMode: state.forceLiveMode,
      server: activeStore?.sql?.server || cfg?.posIntegration?.sqlServerHost || null,
      database: activeStore?.sql?.database || cfg?.posIntegration?.sqlDatabase || 'IPSTransaction',
      storeId: activeStore?.id || cfg?.storeId || 'kwik-stop-queens-rd',
      error: 'IdealPOS Tunnel Offline — Viewing Cached/Local Data',
    });
  }

  if (pathname === '/api/settings') {
    return makeJsonResponse({
      success: false,
      offlineCached: true,
      message:
        'IdealPOS Tunnel is currently offline. Configure your POS Backend API URL in Store & Staff Settings to test live SQL connections.',
    });
  }

  if (pathname === '/api/settings/live-mode') {
    state.forceLiveMode = Boolean(body.forceLiveMode);
    savePosLocalState(state);
    return makeJsonResponse({ success: true, forceLiveMode: state.forceLiveMode });
  }

  if (pathname === '/api/settings/clear-test-data') {
    state.supplierConfigs = {};
    savePosLocalState(state);
    return makeJsonResponse({ success: true });
  }

  // 2. Dashboard & Telemetry
  if (pathname === '/api/pos/dashboard') {
    return makeJsonResponse(buildOfflineDashboardPayload(state, cfg, searchParams.get('date')));
  }

  if (pathname === '/api/dashboard/multi-store') {
    return makeJsonResponse({
      isLive: false,
      offlineCached: true,
      stores: state.stores.map((s) => ({
        storeId: s.id,
        storeName: s.name,
        storeCode: s.code,
        connected: false,
        todaySales: 0,
        customerCount: 0,
        wtdSales: 0,
        mtdSales: 0,
      })),
    });
  }

  // 3. Inventory & Product Overlays
  if (pathname === '/api/pos/inventory' && method === 'GET') {
    const items = state.inventory.map((item) => ({
      ...item,
      photoUrl: state.productPhotos[String(item.productId)] || item.photoUrl,
    }));
    return makeJsonResponse({
      items,
      total: items.length,
      isLive: false,
      offlineCached: true,
    });
  }

  const invMatch = pathname.match(/^\/api\/pos\/inventory\/([^/]+)$/);
  if (invMatch && (method === 'PUT' || method === 'PATCH' || method === 'POST')) {
    const id = decodeURIComponent(invMatch[1]);
    const idx = state.inventory.findIndex((i) => String(i.productId) === id);
    if (idx >= 0) {
      state.inventory[idx] = { ...state.inventory[idx], ...body };
      savePosLocalState(state);
      return makeJsonResponse({ success: true, item: state.inventory[idx] });
    }
    const created = { productId: Number(id) || Date.now(), ...body };
    state.inventory.push(created);
    savePosLocalState(state);
    return makeJsonResponse({ success: true, item: created });
  }

  const invDetailMatch = pathname.match(/^\/api\/pos\/inventory\/([^/]+)\/details$/);
  if (invDetailMatch) {
    return makeJsonResponse({
      movements: [],
      salesHistory: { weekly: [], monthly: [], yearly: [] },
      offlineCached: true,
    });
  }

  if (pathname === '/api/inventory/stock-suggestions') {
    const q = (searchParams.get('search') || '').trim().toLowerCase();
    const productIdParam = searchParams.get('productId');
    let list = state.inventory;
    if (productIdParam) {
      list = list.filter((i) => String(i.productId) === String(productIdParam));
    } else if (q) {
      list = list.filter((i) =>
        `${i.longDescription || ''} ${i.itemCode || ''} ${i.scanCode || ''}`
          .toLowerCase()
          .includes(q.replace(/^\*/, ''))
      );
    }
    return makeJsonResponse({ items: list, isLive: false, offlineCached: true });
  }

  if (pathname === '/api/inventory/stock-observations') {
    if (method === 'POST') {
      const obs = { id: `obs_${Date.now()}`, ...body, createdAt: new Date().toISOString() };
      state.stockObservations.unshift(obs);
      const item = state.inventory.find((i) => String(i.productId) === String(body.productId));
      if (item && typeof body.countedQty === 'number') {
        item.currentStock = body.countedQty;
      }
      savePosLocalState(state);
      return makeJsonResponse({ success: true, observation: obs });
    }
    return makeJsonResponse({ observations: state.stockObservations });
  }

  if (pathname === '/api/barcode-lookup') {
    const code = (searchParams.get('barcode') || searchParams.get('code') || '').trim().toLowerCase();
    const match = state.inventory.find(
      (i) =>
        String(i.scanCode || '').toLowerCase() === code ||
        String(i.itemCode || '').toLowerCase() === code
    );
    return makeJsonResponse({ found: Boolean(match), item: match || null, offlineCached: true });
  }

  if (pathname === '/api/order-engine-settings') {
    if (method === 'POST' || method === 'PUT') {
      const incoming = body?.settings || body || {};
      state.orderEngineSettings = normalizeOrderEngineSettings({
        ...state.orderEngineSettings,
        ...incoming,
      });
      savePosLocalState(state);
      return makeJsonResponse({ success: true, settings: state.orderEngineSettings });
    }
    return makeJsonResponse({ settings: state.orderEngineSettings });
  }

  if (pathname === '/api/product-aliases') {
    if (method === 'POST' || method === 'PUT') {
      const pid = String(body.productId || '').trim();
      if (pid) {
        if (typeof body.customName === 'string') {
          const clean = body.customName.trim();
          if (clean) state.productAliases[pid] = clean;
          else delete state.productAliases[pid];
        } else if (Array.isArray(body.aliases)) {
          const first = String(body.aliases[0] || '').trim();
          if (first) state.productAliases[pid] = first;
          else delete state.productAliases[pid];
        }
        savePosLocalState(state);
      }
      return makeJsonResponse({
        success: true,
        productId: pid,
        customName: pid ? getLocalAliasName(state.productAliases, pid, '') : '',
        aliases: state.productAliases,
      });
    }
    return makeJsonResponse({ aliases: state.productAliases });
  }

  if (pathname === '/api/product-pack-sizes') {
    if (method === 'POST' || method === 'PUT') {
      if (body.packSizes && typeof body.packSizes === 'object') {
        for (const [pid, rawVal] of Object.entries(body.packSizes)) {
          const v: any = rawVal;
          if (typeof v === 'number') {
            const prev = getLocalPackInfo(state.productPackSizes, pid);
            state.productPackSizes[pid] = {
              minPackQty: Math.max(1, Math.round(v) || 1),
              shelfLifeDays: prev.shelfLifeDays,
            };
          } else if (v && typeof v === 'object') {
            const rawPack = Number(v.minPackQty);
            const rawShelf = Number(v.shelfLifeDays);
            state.productPackSizes[pid] = {
              minPackQty: Number.isFinite(rawPack) && rawPack >= 1 ? Math.round(rawPack) : 1,
              shelfLifeDays: Number.isFinite(rawShelf) && rawShelf >= 1 ? Math.round(rawShelf) : 10,
            };
          }
        }
        savePosLocalState(state);
      } else if (body.productId !== undefined) {
        const pid = String(body.productId);
        const prev = getLocalPackInfo(state.productPackSizes, pid);
        const rawPack = Number(body.minPackQty);
        const rawShelf = Number(body.shelfLifeDays);
        state.productPackSizes[pid] = {
          minPackQty: Number.isFinite(rawPack) && rawPack >= 1 ? Math.round(rawPack) : prev.minPackQty,
          shelfLifeDays: Number.isFinite(rawShelf) && rawShelf >= 1 ? Math.round(rawShelf) : prev.shelfLifeDays,
        };
        savePosLocalState(state);
      }
      return makeJsonResponse({ success: true, packSizes: state.productPackSizes });
    }
    return makeJsonResponse({ packSizes: state.productPackSizes });
  }

  if (pathname === '/api/product-photos') {
    if (method === 'POST') {
      const pid = String(body.productId || '').trim();
      const rawPhoto =
        typeof body.data === 'string' && body.data.trim()
          ? body.data.trim()
          : typeof body.photoUrl === 'string' && body.photoUrl.trim()
            ? body.photoUrl.trim()
            : '';
      if (pid && rawPhoto) {
        state.productPhotos[pid] = rawPhoto;
        savePosLocalState(state);
      }
      return makeJsonResponse({
        success: Boolean(pid && rawPhoto),
        productId: pid,
        photoUrl: pid ? state.productPhotos[pid] || null : null,
        photoMap: state.productPhotos,
      });
    }
    return makeJsonResponse({ photoMap: state.productPhotos });
  }

  const photoDelMatch = pathname.match(/^\/api\/product-photos\/([^/]+)$/);
  if (photoDelMatch && method === 'DELETE') {
    const pid = decodeURIComponent(photoDelMatch[1]);
    delete state.productPhotos[pid];
    savePosLocalState(state);
    return makeJsonResponse({ success: true, photoMap: state.productPhotos });
  }

  if (pathname === '/api/starred-products') {
    if (method === 'POST' || method === 'PUT') {
      const supId = body.supplierId !== undefined ? String(body.supplierId).trim() : '';
      if (supId && Array.isArray(body.productIds)) {
        const matchedSup = state.suppliers.find(
          (s) =>
            String(s.id) === supId ||
            (s.code && s.code.toLowerCase() === supId.toLowerCase()) ||
            (s.name && s.name.toLowerCase() === supId.toLowerCase())
        );
        const keys = [
          supId,
          body.supplierCode,
          body.supplierName,
          matchedSup?.id,
          matchedSup?.code,
          matchedSup?.name,
        ];
        setLocalStarredIds(state.starredProductsBySupplier, keys, body.productIds);
        savePosLocalState(state);
        const saved = Array.from(getLocalStarredSet(state.starredProductsBySupplier, keys));
        return makeJsonResponse({ success: true, supplierId: supId, productIds: saved, starredIds: saved });
      }
      if (Array.isArray(body.starredIds)) {
        state.starredProducts = body.starredIds;
      } else if (body.productId !== undefined) {
        const idStr = String(body.productId);
        const exists = state.starredProducts.some((x) => String(x) === idStr);
        if (body.starred === false || (body.starred === undefined && exists)) {
          state.starredProducts = state.starredProducts.filter((x) => String(x) !== idStr);
        } else if (!exists) {
          state.starredProducts.push(body.productId);
        }
      }
      savePosLocalState(state);
      return makeJsonResponse({ success: true, starredIds: state.starredProducts });
    }
    const supId = String(searchParams.get('supplierId') || '').trim();
    if (supId) {
      const set = getLocalStarredSet(state.starredProductsBySupplier, [supId]);
      return makeJsonResponse({ supplierId: supId, starredIds: Array.from(set), bySupplier: state.starredProductsBySupplier });
    }
    return makeJsonResponse({ starredIds: state.starredProducts, bySupplier: state.starredProductsBySupplier });
  }

  // 4. Expiry & Wastage
  if (pathname === '/api/expiry/batches' && method === 'GET') {
    return makeJsonResponse({
      batches: state.expiryBatches,
      settings: state.expirySettings,
      offlineCached: true,
    });
  }

  if (pathname === '/api/expiry/batches/bulk' && method === 'POST') {
    const incoming = Array.isArray(body.batches) ? body.batches : [];
    const created = incoming.map((b: any, idx: number) => ({
      id: b.id || `exp_${Date.now()}_${idx}`,
      status: 'active',
      createdAt: new Date().toISOString(),
      ...b,
    }));
    state.expiryBatches = [...created, ...state.expiryBatches];
    savePosLocalState(state);
    return makeJsonResponse({ success: true, batches: state.expiryBatches });
  }

  if (pathname === '/api/expiry' && method === 'POST') {
    const created = {
      id: `exp_${Date.now()}`,
      status: 'active',
      createdAt: new Date().toISOString(),
      ...body,
    };
    state.expiryBatches.unshift(created);
    savePosLocalState(state);
    return makeJsonResponse({ success: true, batch: created, batches: state.expiryBatches });
  }

  const expiryResolveMatch = pathname.match(/^\/api\/expiry\/([^/]+)\/resolve$/);
  if (expiryResolveMatch && method === 'POST') {
    const id = decodeURIComponent(expiryResolveMatch[1]);
    state.expiryBatches = state.expiryBatches.map((b) =>
      String(b.id) === id
        ? {
            ...b,
            status: body.action || 'cleared',
            resolvedAt: new Date().toISOString(),
            resolvedBy: body.staffName || runtimeContext.currentUser?.name || 'Staff',
          }
        : b
    );
    savePosLocalState(state);
    return makeJsonResponse({ success: true, batches: state.expiryBatches });
  }

  const expiryItemMatch = pathname.match(/^\/api\/expiry\/([^/]+)$/);
  if (expiryItemMatch) {
    const id = decodeURIComponent(expiryItemMatch[1]);
    if (method === 'DELETE') {
      state.expiryBatches = state.expiryBatches.filter((b) => String(b.id) !== id);
      savePosLocalState(state);
      return makeJsonResponse({ success: true, batches: state.expiryBatches });
    }
    if (method === 'PUT' || method === 'PATCH') {
      state.expiryBatches = state.expiryBatches.map((b) =>
        String(b.id) === id ? { ...b, ...body, updatedAt: new Date().toISOString() } : b
      );
      savePosLocalState(state);
      return makeJsonResponse({ success: true, batches: state.expiryBatches });
    }
  }

  if (pathname === '/api/expiry-settings') {
    if (method === 'POST' || method === 'PUT') {
      state.expirySettings = { ...state.expirySettings, ...body };
      savePosLocalState(state);
    }
    return makeJsonResponse({ success: true, settings: state.expirySettings });
  }

  if (pathname === '/api/wastage') {
    if (method === 'POST') {
      const record = {
        id: `waste_${Date.now()}`,
        recordedAt: new Date().toISOString(),
        recordedBy: runtimeContext.currentUser?.name || 'Staff',
        ...body,
      };
      state.wastageRecords.unshift(record);
      savePosLocalState(state);
      return makeJsonResponse({ success: true, record, records: state.wastageRecords });
    }
    return makeJsonResponse({ records: state.wastageRecords });
  }

  // 5. Suppliers, Schedules & Draft Orders
  if (pathname === '/api/suppliers' || pathname === '/api/suppliers/configured') {
    const enriched = state.suppliers.map((s) => {
      const starredCount = getLocalStarredSet(state.starredProductsBySupplier, [
        s.id,
        s.code,
        s.name,
      ]).size;
      return { ...s, starredCount };
    });
    return makeJsonResponse({ suppliers: enriched, offlineCached: true });
  }

  const supProdMatch = pathname.match(/^\/api\/suppliers\/([^/]+)\/products$/);
  if (supProdMatch) {
    const sId = decodeURIComponent(supProdMatch[1]);
    const includeAll = searchParams.get('all') === 'true';
    const matchedSup = state.suppliers.find(
      (s) =>
        String(s.id) === sId ||
        (s.code && s.code.toLowerCase() === sId.toLowerCase()) ||
        (s.name && s.name.toLowerCase() === sId.toLowerCase())
    );
    const starredSet = getLocalStarredSet(state.starredProductsBySupplier, [
      sId,
      matchedSup?.id,
      matchedSup?.code,
      matchedSup?.name,
    ]);
    const sourceItems = includeAll
      ? state.inventory
      : state.inventory.filter(
          (i) =>
            String(i.supplierId || '') === sId ||
            String(i.supplierCode || '') === sId ||
            (matchedSup?.name && String(i.supplierName || '').toLowerCase() === matchedSup.name.toLowerCase()) ||
            starredSet.has(String(i.productId))
        );
    const products = sourceItems.map((i) => {
      const pid = String(i.productId);
      const pack = getLocalPackInfo(state.productPackSizes, pid);
      const deptName = i.departmentName || i.department || 'Unassigned';
      return {
        productId: i.productId,
        stockCode: i.itemCode || i.stockCode || i.scanCode || pid,
        barcode: i.scanCode || i.barcode || '',
        description: getLocalAliasName(state.productAliases, pid, i.longDescription || i.description || ''),
        department: deptName,
        departmentName: deptName,
        departmentCode: i.departmentCode ?? null,
        cost: Number(i.costPrice ?? i.cost ?? 0),
        currentStock: Number(i.currentStock ?? 0),
        minimumStock: Number(i.minimumStock ?? 0),
        starred: starredSet.has(pid),
        photoUrl: state.productPhotos[pid] || i.photoUrl || null,
        minPackQty: pack.minPackQty,
        shelfLifeDays: pack.shelfLifeDays,
      };
    });
    return makeJsonResponse({ products, offlineCached: true });
  }

  if (pathname === '/api/supplier-configs') {
    if (method === 'POST') {
      const sId = String(body.supplierId || '');
      if (sId) {
        const nextCfg = {
          schedules: Array.isArray(body.schedules) ? body.schedules : [],
          safetyMultiplier: Number(body.safetyMultiplier) || 1.2,
        };
        state.supplierConfigs[sId] = nextCfg;
        savePosLocalState(state);
        return makeJsonResponse({ success: true, config: nextCfg });
      }
    }
    return makeJsonResponse(state.supplierConfigs);
  }

  const supCfgDelMatch = pathname.match(/^\/api\/supplier-configs\/([^/]+)$/);
  if (supCfgDelMatch && method === 'DELETE') {
    const sId = decodeURIComponent(supCfgDelMatch[1]);
    delete state.supplierConfigs[sId];
    savePosLocalState(state);
    return makeJsonResponse({ success: true });
  }

  if (pathname === '/api/draft-orders') {
    if (method === 'POST') {
      const items = Array.isArray(body.items) ? body.items : [];
      const activeLines = items.filter((i: any) => {
        const q = i.orderQty !== null && i.orderQty !== undefined ? Number(i.orderQty) : Number(i.recommendedQty || 0);
        return q > 0;
      });
      const computedUnits = items.reduce((sum: number, i: any) => {
        const q = i.orderQty !== null && i.orderQty !== undefined ? Number(i.orderQty) : Number(i.recommendedQty || 0);
        return sum + (q > 0 ? q : 0);
      }, 0);
      const computedCost = items.reduce((sum: number, i: any) => {
        const q = i.orderQty !== null && i.orderQty !== undefined ? Number(i.orderQty) : Number(i.recommendedQty || 0);
        const c = Number(i.cost) || 0;
        return sum + (q > 0 ? q * c : 0);
      }, 0);
      const draftId = body.id ? String(body.id) : `draft_${Date.now()}`;
      const draft = {
        ...body,
        id: draftId,
        supplierId: String(body.supplierId || ''),
        supplierName: String(body.supplierName || 'Supplier'),
        scheduleLabel: String(body.scheduleLabel || 'Standard Schedule'),
        scheduleIndex: Number(body.scheduleIndex) || 0,
        items,
        totalLines: Number(body.totalLines) || activeLines.length,
        totalUnits: Number(body.totalUnits) || computedUnits,
        totalCost: Number(body.totalCost) || Math.round(computedCost * 100) / 100,
        savedAt: new Date().toISOString(),
      };
      const idx = state.draftOrders.findIndex((d) => String(d.id) === draftId);
      if (idx >= 0) state.draftOrders[idx] = draft;
      else state.draftOrders.unshift(draft);
      savePosLocalState(state);
      return makeJsonResponse({ success: true, draft, drafts: state.draftOrders });
    }
    return makeJsonResponse({ drafts: state.draftOrders });
  }

  const draftMatch = pathname.match(/^\/api\/draft-orders\/([^/]+)$/);
  if (draftMatch) {
    const id = decodeURIComponent(draftMatch[1]);
    if (method === 'DELETE') {
      state.draftOrders = state.draftOrders.filter((d) => String(d.id) !== id);
      savePosLocalState(state);
      return makeJsonResponse({ success: true, drafts: state.draftOrders });
    }
    if (method === 'PUT' || method === 'PATCH') {
      state.draftOrders = state.draftOrders.map((d) =>
        String(d.id) === id ? { ...d, ...body, savedAt: new Date().toISOString() } : d
      );
      savePosLocalState(state);
      return makeJsonResponse({ success: true, drafts: state.draftOrders });
    }
  }

  if (pathname === '/api/orders/recommend') {
    const result = await handleOrdersRecommendLocally(body, state);
    return makeJsonResponse(result);
  }

  // 6. Departments
  if (pathname === '/api/pos/departments') {
    const fromInv = Array.from(
      new Set(state.inventory.map((i) => i.departmentName).filter(Boolean))
    ).map((name, idx) => ({ departmentCode: idx + 1, departmentName: name }));
    return makeJsonResponse({ departments: fromInv, offlineCached: true });
  }

  if (pathname === '/api/pos/department-settings') {
    if (method === 'POST' || method === 'PUT') {
      state.departmentSettings = body.settings || body || {};
      savePosLocalState(state);
      return makeJsonResponse({ success: true, settings: state.departmentSettings });
    }
    return makeJsonResponse({ settings: state.departmentSettings });
  }

  if (pathname === '/api/department-visibility') {
    if (method === 'POST' || method === 'PUT') {
      state.departmentVisibility = body.visibility || body || {};
      savePosLocalState(state);
      return makeJsonResponse({ success: true, visibility: state.departmentVisibility });
    }
    return makeJsonResponse({ visibility: state.departmentVisibility });
  }

  // 7. Sales, Reports & Clerks
  if (pathname === '/api/sales/today' || pathname === '/api/pos/sales-history') {
    return makeJsonResponse({
      summary: {
        totalSales: 0,
        totalTransactions: 0,
        totalItems: 0,
        avgTicket: 0,
        gstTotal: 0,
      },
      storeInfo: {
        name: cfg?.storeName || 'Kwik Stop',
        address: cfg?.address || '92 Queens Rd, Hermit Park QLD 4812',
        phone: cfg?.phone || '(07) 4725 8910',
        abn: cfg?.abn || '',
        terminal: 'Register 1',
      },
      transactions: [],
      isLive: false,
      offlineCached: true,
    });
  }

  if (pathname === '/api/pos/reports/filters-data') {
    return makeJsonResponse({
      departments: [],
      suppliers: state.suppliers,
      clerks: [],
      offlineCached: true,
    });
  }

  if (pathname === '/api/pos/reports') {
    return makeJsonResponse({
      id: searchParams.get('reportId') || 'sales-summary',
      title: 'POS Report (Offline Cache)',
      category: searchParams.get('category') || 'sales',
      periodText: 'IdealPOS Tunnel Offline — No live SQL range loaded',
      generatedAt: formatISODateAU(new Date(), cfg?.timezone || 'Australia/Brisbane'),
      kpis: [
        { label: 'Connection', value: 'Offline / Cached' },
        { label: 'Cached Inventory', value: state.inventory.length },
        { label: 'Active Expiry Batches', value: state.expiryBatches.length },
      ],
      chartData: [],
      chartType: 'bar',
      tableHeaders: ['Status', 'Note'],
      tableRows: [
        {
          Status: 'Tunnel Offline',
          Note: 'Connect IdealPOS SQL Server in Stores & Tunnels to run live SQL reports.',
        },
      ],
    });
  }

  if (pathname.startsWith('/api/cash-declarations/')) {
    return makeJsonResponse({ declaration: null, offlineCached: true });
  }

  if (/^\/api\/pos\/clerks\/[^/]+\/summary$/.test(pathname)) {
    return makeJsonResponse({ summary: null, offlineCached: true });
  }

  if (pathname === '/api/clerks') {
    return makeJsonResponse({ clerks: [], offlineCached: true });
  }

  // 8. Stores, Database Explorer & Cloudflared
  if (pathname === '/api/stores') {
    if (method === 'POST' || method === 'PUT') {
      if (Array.isArray(body.stores)) {
        state.stores = body.stores;
      }
      if (body.activeStoreId) {
        state.activeStoreId = String(body.activeStoreId);
      }
      savePosLocalState(state);
      return makeJsonResponse({ success: true, stores: state.stores, activeStoreId: state.activeStoreId });
    }
    return makeJsonResponse({ stores: state.stores, activeStoreId: state.activeStoreId });
  }

  if (pathname === '/api/stores/switch') {
    if (body.storeId) {
      state.activeStoreId = String(body.storeId);
      savePosLocalState(state);
    }
    return makeJsonResponse({ success: true, activeStoreId: state.activeStoreId });
  }

  if (pathname === '/api/tables') {
    const tableNames = state.syncedTables
      .map((entry: unknown) =>
        typeof entry === 'string'
          ? entry
          : entry && typeof entry === 'object' && 'name' in entry
            ? String((entry as { name?: unknown }).name ?? '')
            : String(entry ?? '')
      )
      .filter(Boolean);
    return makeJsonResponse({
      tables: tableNames,
      syncedTables: tableNames,
      offlineCached: true,
    });
  }

  if (pathname.startsWith('/api/table/')) {
    return makeJsonResponse({ rows: [], columns: [], total: 0, offlineCached: true });
  }

  if (pathname === '/api/synced-tables') {
    if (method === 'POST' || method === 'PUT') {
      const incoming = Array.isArray(body.syncedTables)
        ? body.syncedTables
        : Array.isArray(body.tables)
          ? body.tables
          : null;
      if (incoming) {
        state.syncedTables = incoming.map((t: unknown) => String(t)).filter(Boolean);
        savePosLocalState(state);
      }
      return makeJsonResponse({
        success: true,
        tables: state.syncedTables,
        syncedTables: state.syncedTables,
      });
    }
    return makeJsonResponse({ tables: state.syncedTables, syncedTables: state.syncedTables });
  }

  if (pathname === '/api/cloudflared/status') {
    const activeStore = state.stores.find((s) => s.id === state.activeStoreId) || state.stores[0];
    return makeJsonResponse({
      installed: false,
      running: false,
      service: 'cloudflared',
      status: 'Inactive',
      storeId: activeStore?.code || activeStore?.id || 'KS01',
      storeName: activeStore?.name || 'Kwik Stop',
      tunnelId: activeStore?.cloudflared?.tunnelId || 'not-configured',
      tunnelHostname: activeStore?.cloudflared?.tunnelHostname || '',
      originTarget: activeStore?.cloudflared?.originTarget || 'tcp://127.0.0.1:1433',
      localPort: activeStore?.cloudflared?.localPort || 14333,
      offlineCached: true,
      errorReason:
        activeStore?.cloudflared?.tunnelHostname
          ? `Ready for ${activeStore.cloudflared.tunnelHostname} (local bridge 127.0.0.1:${activeStore.cloudflared.localPort || 14333}). Configure POS Backend API Base URL in Store & Staff Settings to manage live daemon.`
          : 'Cloudflare Tunnel local daemon is not reachable in browser-only preview.',
    });
  }

  if (pathname === '/api/cloudflared/logs') {
    return makeJsonResponse({
      logs: ['[KSBM] IdealPOS Tunnel Offline — Viewing Cached/Local Data'],
    });
  }

  if (pathname === '/api/cloudflared/action' || pathname === '/api/tunnel/connect') {
    return makeJsonResponse({
      success: false,
      offlineCached: true,
      message: 'Configure your POS Backend API Base URL in Store & Staff Settings to control live tunnels.',
    });
  }

  // 9. Assistant Chat via shared aiClient.ts
  if (pathname === '/api/assistant/chat') {
    const resPayload = await handleAssistantChatLocally(body, state);
    return makeJsonResponse(resPayload);
  }

  return makeJsonResponse({ ok: true, offlineCached: true });
}

export interface PosTunnelConnectPayload {
  storeId?: string;
  storeName?: string;
  tunnelHostname?: string;
  localPort?: number;
  originTarget?: string;
  tunnelToken?: string;
  autoReconnect?: boolean;
  cloudflareTunnelEnabled?: boolean;
  server?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  encrypt?: boolean;
  trustServerCertificate?: boolean;
  forceReconnect?: boolean;
}

export function buildTunnelConnectPayloadFromConfig(
  cfg?: PosApiConfigInput,
  options?: { forceReconnect?: boolean }
): PosTunnelConnectPayload | undefined {
  const pi = cfg?.posIntegration;
  if (!pi) return undefined;
  return {
    storeId: cfg?.storeId,
    storeName: cfg?.storeName,
    tunnelHostname: pi.tunnelHostname || '',
    localPort: Number(pi.localPort) || Number(pi.sqlPort) || 14333,
    originTarget: pi.originTarget || 'tcp://127.0.0.1:1433',
    tunnelToken: pi.tunnelToken || '',
    autoReconnect: pi.autoReconnect !== false,
    cloudflareTunnelEnabled: Boolean(pi.cloudflareTunnelEnabled || pi.tunnelHostname?.trim()),
    server: pi.sqlServerHost || '127.0.0.1',
    port: Number(pi.sqlPort) || Number(pi.localPort) || 14333,
    database: pi.sqlDatabase || 'IPSTransaction',
    user: pi.sqlUser || '',
    ...(pi.sqlPassword ? { password: pi.sqlPassword } : {}),
    encrypt: Boolean(pi.sqlEncrypt),
    trustServerCertificate: pi.sqlTrustServerCertificate !== false,
    forceReconnect: options?.forceReconnect,
  };
}

export async function probePosBackendConnection(
  rawBaseUrl?: string,
  connectPayload?: PosTunnelConnectPayload
): Promise<PosRemoteDiagnostic> {
  const rawInput = (rawBaseUrl ?? runtimeContext.apiBaseUrl ?? '').trim();
  const checkedAt = new Date().toISOString();

  if (isCloudflareTunnelToken(rawInput)) {
    const diag: PosRemoteDiagnostic = {
      ok: false,
      backendReachable: false,
      sqlConnected: false,
      attemptedUrl: '',
      reason:
        'A Cloudflare Tunnel Token (eyJh...) goes in the Cloudflare Tunnel Token field, not in POS Backend API Base URL. Leave POS Backend API Base URL blank to use KSBM’s built-in server.',
      checkedAt,
    };
    recordPosDiagnostic(diag);
    return diag;
  }

  const base = normalizePosApiBaseUrl(rawInput);
  const useConnectEndpoint = Boolean(
    connectPayload &&
      (connectPayload.forceReconnect ||
        connectPayload.tunnelHostname?.trim() ||
        connectPayload.user?.trim() ||
        (connectPayload.server?.trim() &&
          connectPayload.server.trim() !== '127.0.0.1' &&
          connectPayload.server.trim() !== 'localhost'))
  );
  const targetUrl = useConnectEndpoint ? `${base}/api/tunnel/connect` : `${base}/api/status`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const probeTimeoutMs = useConnectEndpoint ? 90000 : 14000;
  const timeoutId = controller ? window.setTimeout(() => controller.abort(), probeTimeoutMs) : null;

  try {
    const res = await fetch(
      targetUrl,
      useConnectEndpoint
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(connectPayload),
            signal: controller?.signal,
          }
        : {
            method: 'GET',
            signal: controller?.signal,
          }
    );
    const contentType = res.headers.get('content-type') || '';

    if (contentType.includes('text/html')) {
      const diag: PosRemoteDiagnostic = {
        ok: false,
        backendReachable: true,
        sqlConnected: false,
        attemptedUrl: targetUrl,
        httpStatus: res.status,
        contentType,
        reason: `Reached ${targetUrl}, but the server returned HTML instead of JSON (HTTP ${res.status}). Start KSBM with the Express server ("npm run dev") or enter your external POS Express API URL.`,
        checkedAt,
      };
      recordPosDiagnostic(diag);
      return diag;
    }

    if (!res.ok) {
      const diag: PosRemoteDiagnostic = {
        ok: false,
        backendReachable: true,
        sqlConnected: false,
        attemptedUrl: targetUrl,
        httpStatus: res.status,
        contentType,
        reason: `POS Backend API returned HTTP ${res.status}${res.statusText ? ` (${res.statusText})` : ''} at ${targetUrl}.`,
        checkedAt,
      };
      recordPosDiagnostic(diag);
      return diag;
    }

    if (!contentType.includes('application/json')) {
      const diag: PosRemoteDiagnostic = {
        ok: false,
        backendReachable: true,
        sqlConnected: false,
        attemptedUrl: targetUrl,
        httpStatus: res.status,
        contentType,
        reason: `Unexpected response format (${contentType || 'unknown'}) from ${targetUrl}. Expected JSON.`,
        checkedAt,
      };
      recordPosDiagnostic(diag);
      return diag;
    }

    const data = await res.json();
    const sqlConnected =
      typeof data?.isLive === 'boolean'
        ? data.isLive === true && data?.connected !== false
        : data?.connected === true;
    const rawReason = sqlConnected
      ? `Connected to live IdealPOS SQL (${data?.database || 'IPSTransaction'}${data?.server ? ` @ ${data.server}` : ''}).`
      : data?.error ||
        data?.message ||
        `POS Backend API is reachable at ${targetUrl || 'built-in /api'}, but its IdealPOS SQL connection is offline.`;
    const errorCode =
      typeof data?.errorCode === 'string' && data.errorCode.trim()
        ? data.errorCode.trim()
        : !sqlConnected && isLoginFailureError(undefined, rawReason)
          ? 'ELOGIN'
          : undefined;
    lastRemoteProbeFailedAt = 0;
    if (sqlConnected) {
      authPausedFingerprint = '';
    } else if (isLoginFailureError(errorCode, rawReason)) {
      authPausedFingerprint = buildCredentialFingerprint(
        base,
        runtimeContext.businessConfig,
        useConnectEndpoint ? connectPayload : undefined
      );
    }
    const diag: PosRemoteDiagnostic = {
      ok: sqlConnected,
      backendReachable: true,
      sqlConnected,
      attemptedUrl: targetUrl,
      httpStatus: res.status,
      contentType,
      errorCode,
      reason: rawReason,
      checkedAt,
    };
    recordPosDiagnostic(diag);
    return diag;
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    const rawDetail = err instanceof Error ? err.message : 'Network error';
    if (!base) {
      lastRemoteProbeFailedAt = Date.now();
    }
    const diag: PosRemoteDiagnostic = {
      ok: false,
      backendReachable: false,
      sqlConnected: false,
      attemptedUrl: targetUrl,
      errorCode: isAbort ? 'ETIMEOUT' : undefined,
      reason: isAbort
        ? `Timed out waiting for ${targetUrl}. Verify your tunnel daemon & IdealPOS SQL Server are reachable.`
        : `Could not reach ${targetUrl} (${rawDetail}). Verify the tunnel hostname / API URL and CORS settings.`,
      checkedAt,
    };
    recordPosDiagnostic(diag);
    return diag;
  } finally {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
  }
}

export async function posFetch(input: string, init?: RequestInit): Promise<Response> {
  const isApi = input.startsWith('/api/') || input.includes('/api/');
  if (!isApi) {
    return fetch(input, init);
  }

  const base = runtimeContext.apiBaseUrl;
  const resolvedUrl = input.startsWith('http') ? input : `${base}${input}`;
  const sameOrigin = isSameOriginUrl(resolvedUrl);

  const skipRemote =
    !base &&
    lastRemoteProbeFailedAt > 0 &&
    Date.now() - lastRemoteProbeFailedAt < REMOTE_RETRY_COOLDOWN_MS;

  if (!skipRemote) {
    const isHeavyReport = input.includes('/api/pos/reports') || input.includes('/api/cash-declarations/');
    const timeoutMs = isHeavyReport ? 45000 : 25000;
    const controller =
      !init?.signal && typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const headers = new Headers(init?.headers || {});
      // Only attach custom x-ksbm-* headers on same-origin requests so cross-origin POS backends/tunnels
      // do not fail CORS preflight (Access-Control-Allow-Headers) on GET/POST requests.
      if (sameOrigin) {
        if (runtimeContext.currentUser) {
          headers.set('x-ksbm-user-id', runtimeContext.currentUser.id);
          headers.set('x-ksbm-user-name', runtimeContext.currentUser.name);
          headers.set('x-ksbm-user-role', runtimeContext.currentUser.role);
        }
        if (runtimeContext.businessConfig?.storeId) {
          headers.set('x-ksbm-store-id', runtimeContext.businessConfig.storeId);
        }
      }

      const res = await fetch(resolvedUrl, {
        ...init,
        headers,
        signal: init?.signal ?? controller?.signal,
      });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        if (res.ok) {
          lastRemoteProbeFailedAt = 0;
          if (input === '/api/status') {
            try {
              const cloneData = await res.clone().json();
              const sqlConnected =
                typeof cloneData?.isLive === 'boolean'
                  ? cloneData.isLive === true && cloneData?.connected !== false
                  : cloneData?.connected === true;
              const rawReason = sqlConnected
                ? `Connected to live IdealPOS SQL (${cloneData?.database || 'IPSTransaction'}${cloneData?.server ? ` @ ${cloneData.server}` : ''}).`
                : cloneData?.error ||
                  'IdealPOS Tunnel Offline — SQL Server pool is not connected.';
              const errorCode =
                typeof cloneData?.errorCode === 'string' && cloneData.errorCode.trim()
                  ? cloneData.errorCode.trim()
                  : !sqlConnected && isLoginFailureError(undefined, rawReason)
                    ? 'ELOGIN'
                    : undefined;
              if (sqlConnected) {
                authPausedFingerprint = '';
              } else if (isLoginFailureError(errorCode, rawReason)) {
                authPausedFingerprint = buildCredentialFingerprint(base, runtimeContext.businessConfig);
              }
              recordPosDiagnostic({
                ok: sqlConnected,
                backendReachable: true,
                sqlConnected,
                attemptedUrl: resolvedUrl,
                httpStatus: res.status,
                contentType,
                errorCode,
                reason: rawReason,
                checkedAt: new Date().toISOString(),
              });
            } catch {
              // ignore clone parse issue
            }
          } else if (input.startsWith('/api/pos/dashboard')) {
            try {
              const dashData = await res.clone().json();
              const dashLive = dashData?.isLive === true && !dashData?.offlineCached;
              if (!dashLive && lastRemoteDiagnostic?.sqlConnected !== false) {
                recordPosDiagnostic({
                  ok: false,
                  backendReachable: true,
                  sqlConnected: false,
                  attemptedUrl: resolvedUrl,
                  httpStatus: res.status,
                  contentType,
                  errorCode: lastRemoteDiagnostic?.errorCode,
                  reason:
                    lastRemoteDiagnostic && !lastRemoteDiagnostic.sqlConnected
                      ? lastRemoteDiagnostic.reason
                      : 'IdealPOS Tunnel Offline — Viewing Cached/Local Data',
                  checkedAt: new Date().toISOString(),
                });
              } else if (dashLive && lastRemoteDiagnostic?.sqlConnected !== true) {
                authPausedFingerprint = '';
                recordPosDiagnostic({
                  ok: true,
                  backendReachable: true,
                  sqlConnected: true,
                  attemptedUrl: resolvedUrl,
                  httpStatus: res.status,
                  contentType,
                  reason: 'Connected to live IdealPOS SQL.',
                  checkedAt: new Date().toISOString(),
                });
              }
            } catch {
              // ignore clone parse issue
            }
          }
        }
        // Return JSON responses directly (including 4xx/5xx server JSON errors) without masking as Tunnel Offline
        return res;
      }

      if (base) {
        recordPosDiagnostic({
          ok: false,
          backendReachable: true,
          sqlConnected: false,
          attemptedUrl: resolvedUrl,
          httpStatus: res.status,
          contentType,
          reason: contentType.includes('text/html')
            ? `POS Backend URL returned HTML instead of JSON (${resolvedUrl}). Verify you configured the Express API URL, not a frontend or Cloudflare Access login URL.`
            : `POS Backend API returned HTTP ${res.status} for ${resolvedUrl}.`,
          checkedAt: new Date().toISOString(),
        });
      } else {
        lastRemoteProbeFailedAt = Date.now();
      }
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (isAbort && isHeavyReport) {
        return makeJsonResponse(
          {
            error: 'Live IdealPOS report query timed out over the tunnel. Please retry or narrow the date range.',
            timeout: true,
          },
          504
        );
      }
      if (base) {
        const msg = err instanceof Error ? err.message : 'Network error';
        recordPosDiagnostic({
          ok: false,
          backendReachable: false,
          sqlConnected: false,
          attemptedUrl: resolvedUrl,
          reason: isAbort
            ? `Connection timed out reaching ${resolvedUrl}.`
            : `Network or CORS error reaching ${resolvedUrl} (${msg}).`,
          checkedAt: new Date().toISOString(),
        });
      } else if (!isAbort) {
        lastRemoteProbeFailedAt = Date.now();
      }
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }
  }

  return handleLocalPosRequest(input, init);
}

export function getPosOrderDashboardSummary(businessConfig?: PosApiConfigInput): PosOrderSummary {
  const state = loadPosLocalState(businessConfig);
  const { expiredBatchesCount, expiringSoonCount } = countExpiryStats(state.expiryBatches);
  return {
    todaySalesGross: 0,
    todayTransactions: 0,
    expiringSoonCount,
    expiredBatchesCount,
    sqlConnected: false,
    pendingOrdersCount: state.draftOrders.filter((d) => d.status !== 'Completed').length,
    sqlErrorCode: lastRemoteDiagnostic?.sqlConnected ? undefined : lastRemoteDiagnostic?.errorCode,
    sqlErrorMessage: lastRemoteDiagnostic?.sqlConnected ? undefined : lastRemoteDiagnostic?.reason,
  };
}

export async function fetchPosOrderDashboardSummary(
  businessConfig?: PosApiConfigInput
): Promise<PosOrderSummary> {
  setPosApiContext({ businessConfig });
  const localState = loadPosLocalState(businessConfig);
  const base = normalizePosApiBaseUrl(businessConfig?.posIntegration?.apiBaseUrl);

  // Skip automatic remote hits when local SPA probe cooldown is active or ELOGIN is paused for these credentials
  if (
    isPosAuthPausedForConfig(businessConfig) ||
    (!base && lastRemoteProbeFailedAt > 0 && Date.now() - lastRemoteProbeFailedAt < REMOTE_RETRY_COOLDOWN_MS)
  ) {
    return getPosOrderDashboardSummary(businessConfig);
  }

  try {
    const [dashRes, expRes, statusRes] = await Promise.allSettled([
      posFetch('/api/pos/dashboard'),
      posFetch('/api/expiry/batches'),
      posFetch('/api/status'),
    ]);

    let todaySalesGross = 0;
    let todayTransactions = 0;
    let sqlConnected = false;
    let sqlErrorCode: string | undefined;
    let sqlErrorMessage: string | undefined;
    let batches = localState.expiryBatches;

    if (dashRes.status === 'fulfilled' && dashRes.value.ok) {
      const dash = await dashRes.value.json();
      todaySalesGross = Number(dash?.sessionSales ?? dash?.todaySales ?? 0);
      todayTransactions = Number(dash?.sessionCustomers ?? dash?.customerCount ?? 0);
    }

    if (expRes.status === 'fulfilled' && expRes.value.ok) {
      const exp = await expRes.value.json();
      if (Array.isArray(exp?.batches)) batches = exp.batches;
    }

    if (statusRes.status === 'fulfilled' && statusRes.value.ok) {
      const st = await statusRes.value.json();
      sqlConnected =
        typeof st?.isLive === 'boolean'
          ? st.isLive === true && st?.connected !== false
          : st?.connected === true;
      if (!sqlConnected) {
        sqlErrorMessage = typeof st?.error === 'string' ? st.error : undefined;
        sqlErrorCode =
          typeof st?.errorCode === 'string' && st.errorCode.trim()
            ? st.errorCode.trim()
            : isLoginFailureError(undefined, sqlErrorMessage)
              ? 'ELOGIN'
              : undefined;
      }
    }

    const { expiredBatchesCount, expiringSoonCount } = countExpiryStats(batches);
    return {
      todaySalesGross,
      todayTransactions,
      expiringSoonCount,
      expiredBatchesCount,
      sqlConnected,
      pendingOrdersCount: localState.draftOrders.filter((d) => d.status !== 'Completed').length,
      sqlErrorCode: sqlConnected ? undefined : (sqlErrorCode ?? lastRemoteDiagnostic?.errorCode),
      sqlErrorMessage: sqlConnected ? undefined : (sqlErrorMessage ?? lastRemoteDiagnostic?.reason),
    };
  } catch {
    return getPosOrderDashboardSummary(businessConfig);
  }
}
