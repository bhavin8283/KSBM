import {
  loadPosLocalState,
  posFetch,
  savePosLocalState,
  type PosApiConfigInput,
} from '../services/posApiClient';
import { normalizeSupplierConfigMap } from '../supplierConfigUtils';
import type { BusinessConfig } from '../../../types';
import type {
  DateFormat,
  StoreLocation,
  SupplierConfigMap,
  TimeFormat,
} from '../types';

export const POS_BACKUP_FORMAT_V1 = 'ksbm-pos-settings-backup-v1' as const;

export interface PosBackupSupplierEntry {
  id: string;
  name: string;
  code?: string;
  productCount?: number;
}

export interface PosBackupExpirySettings {
  criticalDays: number;
  warningDays: number;
  autoFlagOrder: boolean;
}

export interface PosSettingsBackupPayload {
  format: typeof POS_BACKUP_FORMAT_V1;
  version: 1;
  exportedAt: string;
  sourceApp: string;
  activeStoreId: string;
  stores: StoreLocation[];
  suppliers?: PosBackupSupplierEntry[];
  supplierConfigs?: SupplierConfigMap;
  departmentSettings?: Record<string, { isCore: boolean; isGeneral: boolean }>;
  departmentVisibility?: Record<string, boolean>;
  expirySettings?: PosBackupExpirySettings;
  syncedTables?: string[];
  forceLiveMode?: boolean;
  posIntegration?: Partial<BusinessConfig['posIntegration']>;
}

export interface ParsedPosBackupPreview {
  valid: boolean;
  error?: string;
  detectedFormatLabel: string;
  exportedAt?: string;
  sourceApp?: string;
  payload?: PosSettingsBackupPayload;
  warnings: string[];
  summary?: {
    storeCount: number;
    storeNames: string[];
    tunnelHostnames: string[];
    hasSensitiveCredentials: boolean;
    supplierCount: number;
    supplierConfigCount: number;
    departmentSettingsCount: number;
    departmentVisibilityCount: number;
    expirySettingsIncluded: boolean;
    syncedTablesCount: number;
    hasApiBaseUrl: boolean;
  };
}

export interface RestorePosBackupOptions {
  syncActiveStoreToKsbm?: boolean;
  syncStoreIdentityToKsbm?: boolean;
  businessConfig?: BusinessConfig;
  updateBusinessConfig?: (next: BusinessConfig) => void;
  actorName?: string;
}

export interface RestorePosBackupResult {
  success: boolean;
  message: string;
  restoredStoresCount: number;
  activeStore?: StoreLocation;
  warnings: string[];
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : val == null ? fallback : String(val);
}

function asNumber(val: unknown, fallback: number): number {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function normalizeDateFormat(val: unknown): DateFormat {
  const allowed: DateFormat[] = [
    'DD-MM-YYYY',
    'DD/MM/YYYY',
    'YYYY-MM-DD',
    'MM/DD/YYYY',
    'D MMM YYYY',
  ];
  return allowed.includes(val as DateFormat) ? (val as DateFormat) : 'DD/MM/YYYY';
}

function normalizeTimeFormat(val: unknown): TimeFormat {
  return val === '24h' ? '24h' : '12h';
}

export function normalizeStoreLocation(raw: any, index: number): StoreLocation {
  const cfRaw = raw?.cloudflared || raw?.cloudflare || raw?.tunnel || raw?.tunnelInfo || {};
  const sqlRaw = raw?.sql || raw?.sqlConfig || raw?.databaseConfig || {};

  const localPort = asNumber(
    cfRaw.localPort ?? raw?.localPort ?? sqlRaw.port ?? raw?.sqlPort,
    14333 + index
  );
  const tunnelHostname = asString(
    cfRaw.tunnelHostname ??
      cfRaw.hostname ??
      raw?.tunnelHostname ??
      raw?.cloudflareHostname,
    ''
  ).trim();
  const sqlPort = asNumber(sqlRaw.port ?? raw?.sqlPort ?? localPort, localPort);
  const id = asString(raw?.id ?? raw?.storeId, `store_${Date.now()}_${index}`).trim();
  const code = asString(raw?.code ?? raw?.storeCode, `ST${String(index + 1).padStart(2, '0')}`)
    .trim()
    .toUpperCase();
  const name = asString(raw?.name ?? raw?.storeName, `Store Branch ${index + 1}`).trim();

  return {
    id,
    code,
    name,
    address: asString(raw?.address, ''),
    city: asString(raw?.city, ''),
    state: asString(raw?.state, 'QLD'),
    postcode: asString(raw?.postcode, ''),
    phone: asString(raw?.phone, ''),
    email: asString(raw?.email, ''),
    managerName: asString(raw?.managerName, ''),
    operatingHours: asString(raw?.operatingHours, ''),
    storeType: asString(raw?.storeType, 'Standard'),
    posTerminalCount: asNumber(raw?.posTerminalCount, 2),
    taxRate: typeof raw?.taxRate === 'number' && Number.isFinite(raw.taxRate) ? raw.taxRate : 10,
    notes: asString(raw?.notes, ''),
    themeColor: asString(raw?.themeColor, 'blue'),
    isActive: raw?.isActive !== false,
    isDefault: Boolean(raw?.isDefault),
    receiptHeader: raw?.receiptHeader ? asString(raw.receiptHeader) : undefined,
    receiptFooter: raw?.receiptFooter ? asString(raw.receiptFooter) : undefined,
    timeZone: asString(raw?.timeZone ?? raw?.timezone, 'Australia/Brisbane'),
    dateFormat: normalizeDateFormat(raw?.dateFormat),
    timeFormat: normalizeTimeFormat(raw?.timeFormat),
    cloudflared: {
      tunnelHostname,
      tunnelToken: asString(cfRaw.tunnelToken ?? raw?.tunnelToken, ''),
      tunnelId: asString(cfRaw.tunnelId ?? raw?.tunnelId, `tunnel_${id}`),
      localPort,
      protocol: asString(cfRaw.protocol ?? raw?.protocol, 'tcp'),
      originTarget: asString(
        cfRaw.originTarget ?? raw?.originTarget,
        `tcp://127.0.0.1:${sqlPort === localPort ? 1433 : sqlPort}`
      ),
      status: cfRaw.status || (tunnelHostname ? 'Standby' : 'Offline'),
      lastPing: cfRaw.lastPing,
      latencyMs: typeof cfRaw.latencyMs === 'number' ? cfRaw.latencyMs : undefined,
      autoReconnect: cfRaw.autoReconnect !== false,
    },
    sql: {
      server: asString(
        sqlRaw.server ?? sqlRaw.host ?? raw?.sqlServer ?? raw?.sqlServerHost,
        tunnelHostname || '127.0.0.1'
      ),
      port: sqlPort,
      database: asString(
        sqlRaw.database ?? sqlRaw.dbName ?? raw?.sqlDatabase,
        'IPSTransaction'
      ),
      user: asString(sqlRaw.user ?? sqlRaw.username ?? raw?.sqlUser, ''),
      password: asString(sqlRaw.password ?? raw?.sqlPassword, ''),
      authType: sqlRaw.authType === 'windows' ? 'windows' : 'sql',
      encrypt: Boolean(sqlRaw.encrypt),
      trustServerCertificate: sqlRaw.trustServerCertificate !== false,
    },
    assignedUserIds: Array.isArray(raw?.assignedUserIds) ? raw.assignedUserIds : undefined,
    cashVarianceThresholds:
      raw?.cashVarianceThresholds && typeof raw.cashVarianceThresholds === 'object'
        ? raw.cashVarianceThresholds
        : undefined,
    createdAt: raw?.createdAt,
    updatedAt: new Date().toISOString(),
  };
}

function stripSensitiveStoreCredentials(store: StoreLocation): StoreLocation {
  return {
    ...store,
    cloudflared: {
      ...store.cloudflared,
      tunnelToken: '',
    },
    sql: {
      ...store.sql,
      password: '',
    },
  };
}

export async function buildPosSettingsBackup(options?: {
  includeCredentials?: boolean;
  businessConfig?: PosApiConfigInput;
}): Promise<PosSettingsBackupPayload> {
  const includeCredentials = options?.includeCredentials !== false;
  const local = loadPosLocalState(options?.businessConfig);

  let stores: StoreLocation[] = local.stores;
  let activeStoreId = local.activeStoreId;
  let suppliers: PosBackupSupplierEntry[] = local.suppliers;
  let supplierConfigs: SupplierConfigMap = local.supplierConfigs;
  let departmentSettings = local.departmentSettings;
  let departmentVisibility = local.departmentVisibility;
  let expirySettings = local.expirySettings;
  let syncedTables = local.syncedTables;
  let forceLiveMode = local.forceLiveMode;

  const [
    storesRes,
    supRes,
    supCfgRes,
    deptSetRes,
    deptVisRes,
    expSetRes,
    tablesRes,
    statusRes,
  ] = await Promise.allSettled([
    posFetch('/api/stores'),
    posFetch('/api/suppliers'),
    posFetch('/api/supplier-configs'),
    posFetch('/api/pos/department-settings'),
    posFetch('/api/department-visibility'),
    posFetch('/api/expiry-settings'),
    posFetch('/api/synced-tables'),
    posFetch('/api/status'),
  ]);

  if (storesRes.status === 'fulfilled' && storesRes.value.ok) {
    try {
      const data = await storesRes.value.json();
      if (Array.isArray(data?.stores) && data.stores.length > 0) {
        stores = data.stores.map((s: any, idx: number) => normalizeStoreLocation(s, idx));
      }
      if (data?.activeStoreId) {
        activeStoreId = String(data.activeStoreId);
      }
    } catch {
      // Fallback to local
    }
  }

  if (supRes.status === 'fulfilled' && supRes.value.ok) {
    try {
      const data = await supRes.value.json();
      if (Array.isArray(data?.suppliers) && data.suppliers.length > 0) {
        suppliers = data.suppliers;
      }
    } catch {
      // Fallback to local
    }
  }

  if (supCfgRes.status === 'fulfilled' && supCfgRes.value.ok) {
    try {
      const rawCfg = await supCfgRes.value.json();
      const normalized = normalizeSupplierConfigMap(rawCfg);
      if (Object.keys(normalized).length > 0) {
        supplierConfigs = normalized;
      }
    } catch {
      // Fallback to local
    }
  }

  if (deptSetRes.status === 'fulfilled' && deptSetRes.value.ok) {
    try {
      const data = await deptSetRes.value.json();
      if (data?.settings && typeof data.settings === 'object') {
        departmentSettings = data.settings;
      }
    } catch {
      // Fallback to local
    }
  }

  if (deptVisRes.status === 'fulfilled' && deptVisRes.value.ok) {
    try {
      const data = await deptVisRes.value.json();
      if (data?.visibility && typeof data.visibility === 'object') {
        departmentVisibility = data.visibility;
      }
    } catch {
      // Fallback to local
    }
  }

  if (expSetRes.status === 'fulfilled' && expSetRes.value.ok) {
    try {
      const data = await expSetRes.value.json();
      if (data?.settings && typeof data.settings === 'object') {
        expirySettings = {
          criticalDays: Number(data.settings.criticalDays) || 3,
          warningDays: Number(data.settings.warningDays) || 7,
          autoFlagOrder: Boolean(data.settings.autoFlagOrder),
        };
      }
    } catch {
      // Fallback to local
    }
  }

  if (tablesRes.status === 'fulfilled' && tablesRes.value.ok) {
    try {
      const data = await tablesRes.value.json();
      if (Array.isArray(data?.tables) && data.tables.length > 0) {
        syncedTables = data.tables.map((t: unknown) => String(t));
      }
    } catch {
      // Fallback to local
    }
  }

  if (statusRes.status === 'fulfilled' && statusRes.value.ok) {
    try {
      const data = await statusRes.value.json();
      if (typeof data?.forceLiveMode === 'boolean') {
        forceLiveMode = data.forceLiveMode;
      }
    } catch {
      // Fallback to local
    }
  }

  const sanitizedStores = includeCredentials
    ? stores
    : stores.map((s) => stripSensitiveStoreCredentials(s));

  const posIntegrationSnapshot = options?.businessConfig?.posIntegration
    ? {
        apiBaseUrl: options.businessConfig.posIntegration.apiBaseUrl || '',
        tunnelHostname: options.businessConfig.posIntegration.tunnelHostname || '',
        localPort: options.businessConfig.posIntegration.localPort || 14333,
        ingressProtocol: options.businessConfig.posIntegration.ingressProtocol || 'tcp',
        originTarget:
          options.businessConfig.posIntegration.originTarget || 'tcp://127.0.0.1:1433',
        tunnelToken: includeCredentials
          ? options.businessConfig.posIntegration.tunnelToken || ''
          : '',
        autoReconnect: options.businessConfig.posIntegration.autoReconnect !== false,
        sqlServerHost: options.businessConfig.posIntegration.sqlServerHost || '',
        sqlPort: options.businessConfig.posIntegration.sqlPort || 14333,
        sqlDatabase: options.businessConfig.posIntegration.sqlDatabase || 'IPSTransaction',
        sqlUser: options.businessConfig.posIntegration.sqlUser || '',
        sqlPassword: includeCredentials
          ? options.businessConfig.posIntegration.sqlPassword || ''
          : '',
        sqlAuthType: options.businessConfig.posIntegration.sqlAuthType || 'sql',
        sqlEncrypt: Boolean(options.businessConfig.posIntegration.sqlEncrypt),
        sqlTrustServerCertificate:
          options.businessConfig.posIntegration.sqlTrustServerCertificate !== false,
        cloudflareTunnelEnabled: Boolean(
          options.businessConfig.posIntegration.cloudflareTunnelEnabled
        ),
        enableAIChatAssistant: options.businessConfig.posIntegration.enableAIChatAssistant,
        enableDatabaseExplorer: options.businessConfig.posIntegration.enableDatabaseExplorer,
        enableMultiStoreComparison:
          options.businessConfig.posIntegration.enableMultiStoreComparison,
      }
    : undefined;

  return {
    format: POS_BACKUP_FORMAT_V1,
    version: 1,
    exportedAt: new Date().toISOString(),
    sourceApp: 'Kwik Stop Business Manager (POS & Order Manager)',
    activeStoreId: activeStoreId || sanitizedStores[0]?.id || '',
    stores: sanitizedStores,
    suppliers,
    supplierConfigs,
    departmentSettings,
    departmentVisibility,
    expirySettings,
    syncedTables,
    forceLiveMode,
    posIntegration: posIntegrationSnapshot,
  };
}

export function triggerJsonDownload(payload: unknown, filename: string): void {
  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportFullPosSettingsBackup(options?: {
  includeCredentials?: boolean;
  businessConfig?: PosApiConfigInput;
}): Promise<PosSettingsBackupPayload> {
  const payload = await buildPosSettingsBackup(options);
  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerJsonDownload(payload, `ksbm-pos-settings-backup-${dateStamp}.json`);
  return payload;
}

export function parsePosSettingsBackup(rawText: string): ParsedPosBackupPreview {
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      valid: false,
      error: 'The selected file is not valid JSON. Please choose a valid .json backup file.',
      detectedFormatLabel: 'Invalid JSON',
      warnings: [],
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      valid: false,
      error: 'Unsupported backup structure. Expected a JSON object or an array of store branches.',
      detectedFormatLabel: 'Unknown Structure',
      warnings: [],
    };
  }

  const warnings: string[] = [];
  let detectedFormatLabel = 'Custom / Standalone POS Backup';
  let storesRaw: any[] = [];
  let exportedAt: string | undefined;
  let sourceApp: string | undefined;

  if (Array.isArray(parsed)) {
    detectedFormatLabel = 'Store Array Backup';
    storesRaw = parsed;
  } else if (parsed.format === POS_BACKUP_FORMAT_V1) {
    detectedFormatLabel = 'Full POS Settings Backup (v1)';
    storesRaw = Array.isArray(parsed.stores) ? parsed.stores : [];
    exportedAt = asString(parsed.exportedAt) || undefined;
    sourceApp = asString(parsed.sourceApp) || undefined;
  } else if (Array.isArray(parsed.stores)) {
    detectedFormatLabel = 'Multi-Store & Tunnel Backup (kwikorder-stores-backup)';
    storesRaw = parsed.stores;
    exportedAt = asString(parsed.exportDate ?? parsed.exportedAt) || undefined;
    sourceApp = asString(parsed.sourceApp) || 'Standalone POS & Order Manager';
  } else if (
    parsed.store ||
    parsed.storeName ||
    parsed.tunnelHostname ||
    parsed.cloudflared ||
    parsed.sql ||
    parsed.sqlServer
  ) {
    detectedFormatLabel = 'Single-Store / Legacy Settings Backup';
    const singleRaw = parsed.store && typeof parsed.store === 'object'
      ? {
          ...parsed.store,
          cloudflared: parsed.cloudflared || parsed.tunnel || parsed.store.cloudflared,
          sql: parsed.sql || parsed.sqlConfig || parsed.store.sql,
        }
      : parsed;
    storesRaw = [singleRaw];
    exportedAt = asString(parsed.exportDate ?? parsed.exportedAt) || undefined;
    sourceApp = asString(parsed.sourceApp) || 'Standalone POS App';
  }

  const normalizedStores = storesRaw
    .filter((s) => s && typeof s === 'object')
    .map((s, idx) => normalizeStoreLocation(s, idx));

  const supplierConfigsRaw =
    parsed.supplierConfigs && typeof parsed.supplierConfigs === 'object'
      ? normalizeSupplierConfigMap(parsed.supplierConfigs)
      : {};
  const departmentSettings =
    parsed.departmentSettings && typeof parsed.departmentSettings === 'object'
      ? parsed.departmentSettings
      : {};
  const departmentVisibility =
    parsed.departmentVisibility && typeof parsed.departmentVisibility === 'object'
      ? parsed.departmentVisibility
      : {};
  const suppliers = Array.isArray(parsed.suppliers) ? parsed.suppliers : undefined;
  const syncedTables = Array.isArray(parsed.syncedTables)
    ? parsed.syncedTables.map((t: unknown) => String(t))
    : undefined;
  const expirySettings =
    parsed.expirySettings && typeof parsed.expirySettings === 'object'
      ? {
          criticalDays: Number(parsed.expirySettings.criticalDays) || 3,
          warningDays: Number(parsed.expirySettings.warningDays) || 7,
          autoFlagOrder: Boolean(parsed.expirySettings.autoFlagOrder),
        }
      : undefined;
  const forceLiveMode =
    typeof parsed.forceLiveMode === 'boolean' ? parsed.forceLiveMode : undefined;
  const posIntegration =
    parsed.posIntegration && typeof parsed.posIntegration === 'object'
      ? parsed.posIntegration
      : parsed.apiBaseUrl
      ? { apiBaseUrl: String(parsed.apiBaseUrl) }
      : undefined;

  const hasAnySettings =
    normalizedStores.length > 0 ||
    Object.keys(supplierConfigsRaw).length > 0 ||
    Object.keys(departmentSettings).length > 0 ||
    Object.keys(departmentVisibility).length > 0 ||
    Boolean(expirySettings) ||
    Boolean(posIntegration);

  if (!hasAnySettings) {
    return {
      valid: false,
      error:
        'No recognizable store branches, Cloudflare tunnel info, SQL config, or POS settings were found in this JSON file.',
      detectedFormatLabel: 'Unrecognized JSON',
      warnings: [],
    };
  }

  const hasSensitiveCredentials = normalizedStores.some(
    (s) => Boolean(s.sql?.password) || Boolean(s.cloudflared?.tunnelToken)
  );
  if (normalizedStores.length > 0 && !hasSensitiveCredentials) {
    warnings.push(
      'Backup does not contain SQL passwords or Cloudflare tunnel tokens (either sanitized on export or not yet entered). You can fill those in anytime after restore.'
    );
  }

  const activeStoreId =
    asString(parsed.activeStoreId) ||
    normalizedStores.find((s) => s.isDefault)?.id ||
    normalizedStores[0]?.id ||
    '';

  const normalizedPayload: PosSettingsBackupPayload = {
    format: POS_BACKUP_FORMAT_V1,
    version: 1,
    exportedAt: exportedAt || new Date().toISOString(),
    sourceApp: sourceApp || 'Standalone POS App',
    activeStoreId,
    stores: normalizedStores,
    suppliers,
    supplierConfigs:
      Object.keys(supplierConfigsRaw).length > 0 ? supplierConfigsRaw : undefined,
    departmentSettings:
      Object.keys(departmentSettings).length > 0 ? departmentSettings : undefined,
    departmentVisibility:
      Object.keys(departmentVisibility).length > 0 ? departmentVisibility : undefined,
    expirySettings,
    syncedTables,
    forceLiveMode,
    posIntegration,
  };

  return {
    valid: true,
    detectedFormatLabel,
    exportedAt,
    sourceApp,
    payload: normalizedPayload,
    warnings,
    summary: {
      storeCount: normalizedStores.length,
      storeNames: normalizedStores.map((s) => `${s.name} (${s.code})`),
      tunnelHostnames: normalizedStores
        .map((s) => s.cloudflared?.tunnelHostname)
        .filter((h): h is string => Boolean(h)),
      hasSensitiveCredentials,
      supplierCount: suppliers?.length || 0,
      supplierConfigCount: Object.keys(supplierConfigsRaw).length,
      departmentSettingsCount: Object.keys(departmentSettings).length,
      departmentVisibilityCount: Object.keys(departmentVisibility).length,
      expirySettingsIncluded: Boolean(expirySettings),
      syncedTablesCount: syncedTables?.length || 0,
      hasApiBaseUrl: Boolean(posIntegration?.apiBaseUrl),
    },
  };
}

export async function restorePosSettingsBackup(
  payload: PosSettingsBackupPayload,
  options?: RestorePosBackupOptions
): Promise<RestorePosBackupResult> {
  const warnings: string[] = [];
  const currentLocal = loadPosLocalState(options?.businessConfig);

  const nextStores =
    payload.stores.length > 0 ? payload.stores : currentLocal.stores;
  const activeStore =
    nextStores.find((s) => s.id === payload.activeStoreId) ||
    nextStores.find((s) => s.isDefault) ||
    nextStores[0];
  const resolvedActiveId = activeStore?.id || currentLocal.activeStoreId;

  // 1. Update local state cache (persists to localStorage + syncs to Supabase pos_cache)
  const mergedLocal = {
    ...currentLocal,
    stores: nextStores,
    activeStoreId: resolvedActiveId,
    suppliers:
      Array.isArray(payload.suppliers) && payload.suppliers.length > 0
        ? payload.suppliers
        : currentLocal.suppliers,
    supplierConfigs: payload.supplierConfigs ?? currentLocal.supplierConfigs,
    departmentSettings: payload.departmentSettings ?? currentLocal.departmentSettings,
    departmentVisibility: payload.departmentVisibility ?? currentLocal.departmentVisibility,
    expirySettings: payload.expirySettings ?? currentLocal.expirySettings,
    syncedTables:
      Array.isArray(payload.syncedTables) && payload.syncedTables.length > 0
        ? payload.syncedTables
        : currentLocal.syncedTables,
    forceLiveMode:
      typeof payload.forceLiveMode === 'boolean'
        ? payload.forceLiveMode
        : currentLocal.forceLiveMode,
  };

  savePosLocalState(mergedLocal, {
    actorName: options?.actorName || 'POS Backup Restore',
  });

  // 2. Push through posFetch routes so any live backend API server also stays in sync
  const postTasks: Array<Promise<unknown>> = [];

  if (payload.stores.length > 0) {
    postTasks.push(
      posFetch('/api/stores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stores: nextStores,
          activeStoreId: resolvedActiveId,
        }),
      })
    );
    if (resolvedActiveId) {
      postTasks.push(
        posFetch('/api/stores/switch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storeId: resolvedActiveId }),
        })
      );
    }
    if (activeStore && (activeStore.cloudflared?.tunnelHostname || activeStore.sql?.user)) {
      postTasks.push(
        posFetch('/api/tunnel/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storeId: activeStore.id,
            storeName: activeStore.name,
            tunnelId: activeStore.cloudflared?.tunnelId,
            tunnelHostname: activeStore.cloudflared?.tunnelHostname || '',
            localPort: activeStore.cloudflared?.localPort || activeStore.sql?.port || 14333,
            originTarget: activeStore.cloudflared?.originTarget || 'tcp://127.0.0.1:1433',
            tunnelToken: activeStore.cloudflared?.tunnelToken || '',
            autoReconnect: activeStore.cloudflared?.autoReconnect !== false,
            cloudflareTunnelEnabled: Boolean(activeStore.cloudflared?.tunnelHostname),
            server: activeStore.sql?.server || '127.0.0.1',
            port: activeStore.sql?.port || activeStore.cloudflared?.localPort || 14333,
            database: activeStore.sql?.database || 'IPSTransaction',
            user: activeStore.sql?.user || '',
            password: activeStore.sql?.password || '',
            encrypt: Boolean(activeStore.sql?.encrypt),
            trustServerCertificate: activeStore.sql?.trustServerCertificate !== false,
          }),
        })
      );
    }
  }

  if (payload.supplierConfigs) {
    for (const [supplierId, cfg] of Object.entries(payload.supplierConfigs)) {
      postTasks.push(
        posFetch('/api/supplier-configs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            supplierId,
            schedules: cfg.schedules,
            safetyMultiplier: cfg.safetyMultiplier,
          }),
        })
      );
    }
  }

  if (payload.departmentSettings) {
    postTasks.push(
      posFetch('/api/pos/department-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: payload.departmentSettings }),
      })
    );
  }

  if (payload.departmentVisibility) {
    postTasks.push(
      posFetch('/api/department-visibility', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visibility: payload.departmentVisibility }),
      })
    );
  }

  if (payload.expirySettings) {
    postTasks.push(
      posFetch('/api/expiry-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload.expirySettings),
      })
    );
  }

  if (Array.isArray(payload.syncedTables) && payload.syncedTables.length > 0) {
    postTasks.push(
      posFetch('/api/synced-tables', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tables: payload.syncedTables }),
      })
    );
  }

  if (typeof payload.forceLiveMode === 'boolean') {
    postTasks.push(
      posFetch('/api/settings/live-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceLiveMode: payload.forceLiveMode }),
      })
    );
  }

  const settled = await Promise.allSettled(postTasks);
  const failedCount = settled.filter((r) => r.status === 'rejected').length;
  if (failedCount > 0) {
    warnings.push(
      `${failedCount} remote API sync call(s) could not reach the backend server, but all settings were saved locally and queued for Supabase cloud sync.`
    );
  }

  // 3. Optionally sync active store SQL / Tunnel / Identity into KSBM Master BusinessConfig
  if (
    options?.businessConfig &&
    options?.updateBusinessConfig &&
    (options.syncActiveStoreToKsbm || options.syncStoreIdentityToKsbm)
  ) {
    const baseCfg = options.businessConfig;
    const nextCfg: BusinessConfig = {
      ...baseCfg,
      posIntegration: { ...baseCfg.posIntegration },
    };

    if (options.syncActiveStoreToKsbm) {
      if (payload.posIntegration) {
        const pi = payload.posIntegration;
        if (typeof pi.apiBaseUrl === 'string') {
          nextCfg.posIntegration.apiBaseUrl = pi.apiBaseUrl;
        }
        if (typeof pi.tunnelHostname === 'string') {
          nextCfg.posIntegration.tunnelHostname = pi.tunnelHostname;
        }
        if (typeof pi.localPort === 'number' && pi.localPort > 0) {
          nextCfg.posIntegration.localPort = pi.localPort;
        }
        if (pi.ingressProtocol) {
          nextCfg.posIntegration.ingressProtocol = pi.ingressProtocol;
        }
        if (typeof pi.originTarget === 'string') {
          nextCfg.posIntegration.originTarget = pi.originTarget;
        }
        if (typeof pi.tunnelToken === 'string' && pi.tunnelToken) {
          nextCfg.posIntegration.tunnelToken = pi.tunnelToken;
        }
        if (typeof pi.autoReconnect === 'boolean') {
          nextCfg.posIntegration.autoReconnect = pi.autoReconnect;
        }
        if (typeof pi.sqlUser === 'string') {
          nextCfg.posIntegration.sqlUser = pi.sqlUser;
        }
        if (typeof pi.sqlPassword === 'string' && pi.sqlPassword) {
          nextCfg.posIntegration.sqlPassword = pi.sqlPassword;
        }
        if (typeof pi.enableAIChatAssistant === 'boolean') {
          nextCfg.posIntegration.enableAIChatAssistant = pi.enableAIChatAssistant;
        }
        if (typeof pi.enableDatabaseExplorer === 'boolean') {
          nextCfg.posIntegration.enableDatabaseExplorer = pi.enableDatabaseExplorer;
        }
        if (typeof pi.enableMultiStoreComparison === 'boolean') {
          nextCfg.posIntegration.enableMultiStoreComparison = pi.enableMultiStoreComparison;
        }
      }

      if (activeStore) {
        const tunnelHost = activeStore.cloudflared?.tunnelHostname?.trim() || '';
        const localPort =
          Number(activeStore.cloudflared?.localPort) ||
          Number(activeStore.sql?.port) ||
          nextCfg.posIntegration.localPort ||
          14333;

        nextCfg.posIntegration.tunnelHostname =
          tunnelHost || nextCfg.posIntegration.tunnelHostname;
        nextCfg.posIntegration.localPort = localPort;
        nextCfg.posIntegration.ingressProtocol =
          activeStore.cloudflared?.protocol === 'http' ||
          activeStore.cloudflared?.protocol === 'https'
            ? activeStore.cloudflared.protocol
            : 'tcp';
        nextCfg.posIntegration.originTarget =
          activeStore.cloudflared?.originTarget?.trim() ||
          nextCfg.posIntegration.originTarget ||
          'tcp://127.0.0.1:1433';
        if (activeStore.cloudflared?.tunnelToken?.trim()) {
          nextCfg.posIntegration.tunnelToken = activeStore.cloudflared.tunnelToken.trim();
        }
        nextCfg.posIntegration.autoReconnect =
          activeStore.cloudflared?.autoReconnect !== false;
        nextCfg.posIntegration.sqlServerHost =
          activeStore.sql?.server?.trim() ||
          (tunnelHost ? '127.0.0.1' : nextCfg.posIntegration.sqlServerHost);
        nextCfg.posIntegration.sqlPort =
          Number(activeStore.sql?.port || localPort) || nextCfg.posIntegration.sqlPort;
        nextCfg.posIntegration.sqlDatabase =
          activeStore.sql?.database?.trim() || nextCfg.posIntegration.sqlDatabase;
        if (activeStore.sql?.user?.trim()) {
          nextCfg.posIntegration.sqlUser = activeStore.sql.user.trim();
        }
        if (activeStore.sql?.password) {
          nextCfg.posIntegration.sqlPassword = activeStore.sql.password;
        }
        nextCfg.posIntegration.sqlAuthType =
          activeStore.sql?.authType === 'windows' ? 'windows' : 'sql';
        nextCfg.posIntegration.sqlEncrypt = Boolean(activeStore.sql?.encrypt);
        nextCfg.posIntegration.sqlTrustServerCertificate =
          activeStore.sql?.trustServerCertificate !== false;
        nextCfg.posIntegration.cloudflareTunnelEnabled = Boolean(tunnelHost);
      }

      if (nextStores.length > 1) {
        nextCfg.posIntegration.enableMultiStoreComparison = true;
      }
    }

    if (options.syncStoreIdentityToKsbm && activeStore) {
      const fullAddress = [
        activeStore.address,
        activeStore.city,
        activeStore.state,
        activeStore.postcode,
      ]
        .filter(Boolean)
        .join(', ');

      nextCfg.storeId = activeStore.id || nextCfg.storeId;
      nextCfg.storeCode = activeStore.code || nextCfg.storeCode;
      nextCfg.storeName = activeStore.name || nextCfg.storeName;
      if (fullAddress) {
        nextCfg.address = activeStore.address?.includes(activeStore.city || '___')
          ? activeStore.address || nextCfg.address
          : fullAddress;
      }
      if (activeStore.phone) nextCfg.phone = activeStore.phone;
      if (activeStore.email) nextCfg.email = activeStore.email;
      if (activeStore.operatingHours) nextCfg.operatingHours = activeStore.operatingHours;
      if (activeStore.timeZone) nextCfg.timezone = activeStore.timeZone;
    }

    options.updateBusinessConfig(nextCfg);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ksbm-pos-backup-restored'));
  }

  return {
    success: true,
    message: `Restored ${nextStores.length} store branch${nextStores.length === 1 ? '' : 'es'} and POS settings successfully.`,
    restoredStoresCount: nextStores.length,
    activeStore,
    warnings,
  };
}
