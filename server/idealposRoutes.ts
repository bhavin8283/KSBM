import express, { type Request, type Response } from 'express';
import {
  connectAndTestIdealPos,
  describePasswordMeta,
  disconnectIdealPos,
  formatPasswordMetaLog,
  getActivePool,
  getActiveProfileSnapshot,
  getIdealPosStatus,
  getPasswordDebugInfo,
  getTableColumns,
  isMaskedSecret,
  listIdealPosTables,
  pickColumn,
  queryIdealPosTableSafe,
  sql,
  sqlDateToYmd,
  sqlLocalDateTimeToDate,
  updateProfileWithoutConnecting,
  type PasswordSource,
} from './idealposDb.ts';
import {
  appendTunnelLog,
  getTunnelConfig,
  getTunnelLogs,
  getTunnelStatus,
  restartTunnelBridge,
  startTunnelBridge,
  stopTunnelBridge,
} from './tunnelManager.ts';
import {
  handleCashDeclarationDetail,
  handleClerkSummaryDetail,
  handlePosReportsRequest,
} from './idealposReports.ts';
import {
  computeItemRecommendation,
  computeReplenishmentCoverageDays,
  enrichReasonsWithGemini,
  getAliasDisplayName,
  getPackInfo,
  getStarredIdsForSupplier,
  loadPersistedServerState,
  normalizeOrderEngineSettings,
  persistServerState,
  resolveSupplierConfigFromMap,
  setStarredIdsForSupplier,
  type PredictionItemInput,
  type ServerOverlayState,
} from './orderEnginePrediction.ts';

const serverState: ServerOverlayState = loadPersistedServerState();

function sanitizeStoreForRuntime(store: any) {
  if (!store || typeof store !== 'object') return store;
  return {
    id: store.id,
    code: store.code,
    name: store.name,
    cloudflared: store.cloudflared
      ? {
          tunnelHostname: store.cloudflared.tunnelHostname || '',
          tunnelId: store.cloudflared.tunnelId || '',
          localPort: Number(store.cloudflared.localPort) || 14333,
          protocol: store.cloudflared.protocol || 'tcp',
          originTarget: store.cloudflared.originTarget || 'tcp://127.0.0.1:1433',
          tunnelToken: store.cloudflared.tunnelToken || '',
          autoReconnect: store.cloudflared.autoReconnect !== false,
        }
      : undefined,
    sql: store.sql
      ? {
          server: store.sql.server || '127.0.0.1',
          port: Number(store.sql.port) || 14333,
          database: store.sql.database || 'IPSTransaction',
          user: store.sql.user || '',
          password: store.sql.password || '',
          encrypt: Boolean(store.sql.encrypt),
          trustServerCertificate: store.sql.trustServerCertificate !== false,
        }
      : undefined,
  };
}

function applyStoreToDbProfile(store: any, passwordSource: PasswordSource = 'inMemory') {
  if (!store) return;
  const s = sanitizeStoreForRuntime(store);
  updateProfileWithoutConnecting({
    storeId: s.id,
    storeName: s.name,
    tunnelId: s.cloudflared?.tunnelId,
    tunnelHostname: s.cloudflared?.tunnelHostname || '',
    localPort: s.cloudflared?.localPort || s.sql?.port || 14333,
    originTarget: s.cloudflared?.originTarget || 'tcp://127.0.0.1:1433',
    tunnelToken: s.cloudflared?.tunnelToken || '',
    autoReconnect: s.cloudflared?.autoReconnect !== false,
    cloudflareTunnelEnabled: Boolean(s.cloudflared?.tunnelHostname),
    server: s.sql?.server || '127.0.0.1',
    port: s.sql?.port || s.cloudflared?.localPort || 14333,
    database: s.sql?.database || 'IPSTransaction',
    user: s.sql?.user || '',
    password: s.sql?.password || '',
    passwordSource: s.sql?.password ? passwordSource : undefined,
    encrypt: Boolean(s.sql?.encrypt),
    trustServerCertificate: s.sql?.trustServerCertificate !== false,
  });
}

function persistActiveCredentialsToDisk(): void {
  const snap = getActiveProfileSnapshot();
  if (!snap.database && !snap.user && !snap.tunnelHostname && !snap.server) return;
  const storeId = snap.storeId || 'kwik-stop-queens-rd';
  const existingIdx = serverState.stores.findIndex((s) => String(s.id) === storeId);
  const existing = existingIdx >= 0 ? serverState.stores[existingIdx] : undefined;
  const updatedStore = {
    ...(existing || {
      id: storeId,
      code: 'KS01',
      name: snap.storeName || 'Kwik Stop',
      isActive: true,
      isDefault: true,
    }),
    id: storeId,
    name: snap.storeName || existing?.name || 'Kwik Stop',
    cloudflared: {
      ...(existing?.cloudflared || {}),
      tunnelHostname: snap.tunnelHostname || existing?.cloudflared?.tunnelHostname || '',
      tunnelId: snap.tunnelId || existing?.cloudflared?.tunnelId || 'not-configured',
      localPort: snap.localPort || 14333,
      protocol: 'tcp',
      originTarget: snap.originTarget || 'tcp://127.0.0.1:1433',
      tunnelToken: snap.tunnelToken || existing?.cloudflared?.tunnelToken || '',
      autoReconnect: snap.autoReconnect !== false,
    },
    sql: {
      ...(existing?.sql || {}),
      server: snap.server || '127.0.0.1',
      port: snap.port || snap.localPort || 14333,
      database: snap.database || 'IPSTransaction',
      user: snap.user || '',
      password: snap.password || '',
      encrypt: Boolean(snap.encrypt),
      trustServerCertificate: snap.trustServerCertificate !== false,
    },
  };
  if (existingIdx >= 0) {
    serverState.stores[existingIdx] = updatedStore;
  } else {
    serverState.stores.push(updatedStore);
  }
  serverState.activeStoreId = storeId;
  persistServerState(serverState);
}

function formatSqlDateOnly(d: Date, timeZone = 'Australia/Brisbane'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (y && m && day) return `${y}-${m}-${day}`;
  } catch {
    // Fallback below
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function createIdealPosRouter() {
  const router = express.Router();

  // Hydrate saved store tunnel/SQL credentials from .ksbm-data/pos-overlay-state.json on startup
  if (serverState.stores.length > 0) {
    const persistedActive =
      serverState.stores.find((s) => s.id === serverState.activeStoreId) ||
      serverState.stores.find((s) => s.isDefault) ||
      serverState.stores[0];
    if (persistedActive) {
      applyStoreToDbProfile(persistedActive, 'disk');
      const hydratedPw = getPasswordDebugInfo();
      console.log(
        `[api/init] Hydrated active store=${persistedActive.id} from disk (${formatPasswordMetaLog(hydratedPw)})`
      );
    }
  }

  // 1. Health & Tunnel Connect
  router.get('/status', async (_req: Request, res: Response) => {
    const status = await getIdealPosStatus();
    res.json({
      ...status,
      forceLiveMode: serverState.forceLiveMode,
    });
  });

  router.post('/tunnel/connect', async (req: Request, res: Response) => {
    const body = req.body || {};
    const reqStart = Date.now();
    const rawBodyPassword = typeof body.password === 'string' ? body.password : undefined;
    const rawBodySqlPassword = typeof body.sqlPassword === 'string' ? body.sqlPassword : undefined;
    const useBodyPassword =
      rawBodyPassword !== undefined && rawBodyPassword !== '' && !isMaskedSecret(rawBodyPassword);
    const useBodySqlPassword =
      rawBodySqlPassword !== undefined &&
      rawBodySqlPassword !== '' &&
      !isMaskedSecret(rawBodySqlPassword);
    const incomingPassword = useBodyPassword
      ? rawBodyPassword
      : useBodySqlPassword
        ? rawBodySqlPassword
        : undefined;
    const incomingField = useBodyPassword
      ? 'password'
      : useBodySqlPassword
        ? 'sqlPassword'
        : 'none';
    const existingPw = getPasswordDebugInfo();
    const pwMeta =
      incomingPassword !== undefined
        ? describePasswordMeta(incomingPassword, 'req.body')
        : existingPw.length > 0
          ? {
              ...existingPw,
              source:
                existingPw.source === 'disk' || existingPw.source === 'env'
                  ? existingPw.source
                  : ('inMemory' as PasswordSource),
            }
          : existingPw;

    const startLog = `POST /api/tunnel/connect host=${typeof body.tunnelHostname === 'string' && body.tunnelHostname.trim() ? body.tunnelHostname.trim() : '(active)'} localPort=${body.localPort ?? '(active)'} db=${body.database ?? '(active)'} user=${body.user ?? '(active)'} bodyField=${incomingField} ${formatPasswordMetaLog(pwMeta)}`;
    console.log(`[api/tunnel/connect] START ${startLog}`);
    appendTunnelLog('INF', 'api', startLog);

    const existingSnap = getActiveProfileSnapshot();
    const passwordChanged =
      incomingPassword !== undefined && incomingPassword !== existingSnap.password;

    if (incomingPassword !== undefined) {
      updateProfileWithoutConnecting({
        storeId: typeof body.storeId === 'string' ? body.storeId : undefined,
        storeName: typeof body.storeName === 'string' ? body.storeName : undefined,
        tunnelId: typeof body.tunnelId === 'string' ? body.tunnelId : undefined,
        tunnelHostname:
          typeof body.tunnelHostname === 'string' ? body.tunnelHostname : undefined,
        localPort: body.localPort !== undefined ? Number(body.localPort) : undefined,
        originTarget: typeof body.originTarget === 'string' ? body.originTarget : undefined,
        tunnelToken: typeof body.tunnelToken === 'string' ? body.tunnelToken : undefined,
        autoReconnect:
          typeof body.autoReconnect === 'boolean' ? body.autoReconnect : undefined,
        cloudflareTunnelEnabled:
          typeof body.cloudflareTunnelEnabled === 'boolean'
            ? body.cloudflareTunnelEnabled
            : undefined,
        server: typeof body.server === 'string' ? body.server : undefined,
        port: body.port !== undefined ? Number(body.port) : undefined,
        database: typeof body.database === 'string' ? body.database : undefined,
        user: typeof body.user === 'string' ? body.user : undefined,
        password: incomingPassword,
        passwordSource: 'req.body',
        encrypt: typeof body.encrypt === 'boolean' ? body.encrypt : undefined,
        trustServerCertificate:
          typeof body.trustServerCertificate === 'boolean'
            ? body.trustServerCertificate
            : undefined,
      });
      const pendingLog = `Testing incoming SQL credentials before persisting (${formatPasswordMetaLog(getPasswordDebugInfo())})`;
      console.log(`[api/tunnel/connect] ${pendingLog}`);
      appendTunnelLog('INF', 'api', pendingLog);
    }

    const result = await connectAndTestIdealPos({
      storeId: typeof body.storeId === 'string' ? body.storeId : undefined,
      storeName: typeof body.storeName === 'string' ? body.storeName : undefined,
      tunnelId: typeof body.tunnelId === 'string' ? body.tunnelId : undefined,
      tunnelHostname:
        typeof body.tunnelHostname === 'string' ? body.tunnelHostname : undefined,
      localPort: body.localPort !== undefined ? Number(body.localPort) : undefined,
      originTarget: typeof body.originTarget === 'string' ? body.originTarget : undefined,
      tunnelToken: typeof body.tunnelToken === 'string' ? body.tunnelToken : undefined,
      autoReconnect:
        typeof body.autoReconnect === 'boolean' ? body.autoReconnect : undefined,
      cloudflareTunnelEnabled:
        typeof body.cloudflareTunnelEnabled === 'boolean'
          ? body.cloudflareTunnelEnabled
          : undefined,
      server: typeof body.server === 'string' ? body.server : undefined,
      port: body.port !== undefined ? Number(body.port) : undefined,
      database: typeof body.database === 'string' ? body.database : undefined,
      user: typeof body.user === 'string' ? body.user : undefined,
      password: incomingPassword,
      passwordSource: incomingPassword !== undefined ? 'req.body' : undefined,
      encrypt: typeof body.encrypt === 'boolean' ? body.encrypt : undefined,
      trustServerCertificate:
        typeof body.trustServerCertificate === 'boolean'
          ? body.trustServerCertificate
          : undefined,
      forceReconnect:
        typeof body.forceReconnect === 'boolean'
          ? body.forceReconnect || passwordChanged
          : passwordChanged || undefined,
    });

    if (result.connected) {
      persistActiveCredentialsToDisk();
      console.log(
        `[api/tunnel/connect] Saved working credentials to .ksbm-data/pos-overlay-state.json (${formatPasswordMetaLog(getPasswordDebugInfo())})`
      );
    }

    console.log(
      `[api/tunnel/connect] DONE ok=${result.connected} stage=${result.stage}${result.errorCode ? ` errorCode=${result.errorCode}` : ''} reusedListener=${Boolean(result.reusedListener)} reusedPool=${Boolean(result.reusedPool)} joinedInFlight=${Boolean(result.joinedInFlight)} elapsedMs=${Date.now() - reqStart}`
    );

    res.json({
      success: result.connected,
      connected: result.connected,
      isLive: result.connected,
      server: result.server,
      database: result.database,
      stage: result.stage,
      error: result.error,
      errorCode: result.errorCode,
      elapsedMs: result.elapsedMs ?? Date.now() - reqStart,
      timeoutMs: result.timeoutMs,
      reusedListener: result.reusedListener,
      reusedPool: result.reusedPool,
      joinedInFlight: result.joinedInFlight,
      steps: result.steps,
      message: result.connected
        ? `Connected to ${result.database} (${result.server})`
        : result.error || 'Failed to connect to IdealPOS SQL Server.',
      tunnelStatus: result.tunnelStatus,
      logs: getTunnelLogs().slice(-25),
    });
  });

  router.post('/tunnel/disconnect', async (_req: Request, res: Response) => {
    await disconnectIdealPos();
    res.json({ success: true, connected: false });
  });

  router.get('/cloudflared/status', async (_req: Request, res: Response) => {
    const status = await getTunnelStatus();
    res.json(status);
  });

  router.get('/cloudflared/logs', (_req: Request, res: Response) => {
    res.json({ logs: getTunnelLogs() });
  });

  router.post('/cloudflared/action', async (req: Request, res: Response) => {
    const action = String(req.body?.action || '').toLowerCase();
    let status;
    if (action === 'stop') {
      status = await stopTunnelBridge();
    } else if (action === 'restart') {
      status = await restartTunnelBridge(req.body?.tunnelHostname ? req.body : undefined);
    } else {
      const current = getTunnelConfig();
      status = await startTunnelBridge({
        tunnelHostname: req.body?.tunnelHostname ?? current.tunnelHostname,
        localPort: req.body?.localPort ?? current.localPort,
        originTarget: req.body?.originTarget ?? current.originTarget,
      });
    }
    res.json({
      success: status.running || action === 'stop',
      status,
      logs: getTunnelLogs(),
      message: status.errorReason || `Cloudflare tunnel is ${status.status}.`,
    });
  });

  // 2. Stores & Settings
  router.get('/stores', (_req: Request, res: Response) => {
    const safeStores = serverState.stores.map((s) => ({
      ...s,
      cloudflared: s.cloudflared
        ? {
            ...s.cloudflared,
            tunnelToken: '',
            hasTunnelToken: Boolean(s.cloudflared.tunnelToken),
          }
        : undefined,
      sql: s.sql
        ? {
            ...s.sql,
            password: '',
            hasPassword: Boolean(s.sql.password),
          }
        : undefined,
    }));
    res.json({
      stores: safeStores,
      activeStoreId: serverState.activeStoreId,
    });
  });

  router.post('/stores', (req: Request, res: Response) => {
    const incoming = Array.isArray(req.body?.stores) ? req.body.stores : null;
    if (incoming) {
      const existingById = new Map(serverState.stores.map((s) => [String(s.id), s]));
      serverState.stores = incoming.map((s: any) => {
        const prev = existingById.get(String(s.id));
        const nextToken =
          typeof s?.cloudflared?.tunnelToken === 'string' &&
          s.cloudflared.tunnelToken.trim() &&
          !/^•+$/.test(s.cloudflared.tunnelToken.trim())
            ? s.cloudflared.tunnelToken
            : prev?.cloudflared?.tunnelToken || '';
        const nextPassword =
          typeof s?.sql?.password === 'string' &&
          s.sql.password !== '' &&
          !/^•+$/.test(s.sql.password.trim())
            ? s.sql.password
            : prev?.sql?.password || '';
        return {
          ...s,
          cloudflared: s.cloudflared ? { ...s.cloudflared, tunnelToken: nextToken } : s.cloudflared,
          sql: s.sql ? { ...s.sql, password: nextPassword } : s.sql,
        };
      });
    }
    if (req.body?.activeStoreId) {
      serverState.activeStoreId = String(req.body.activeStoreId);
    } else if (!serverState.activeStoreId && serverState.stores.length > 0) {
      serverState.activeStoreId =
        serverState.stores.find((s) => s.isDefault)?.id || serverState.stores[0].id;
    }
    const active =
      serverState.stores.find((s) => s.id === serverState.activeStoreId) || serverState.stores[0];
    if (active) {
      applyStoreToDbProfile(active);
    }
    const safeStores = serverState.stores.map((s) => ({
      ...s,
      cloudflared: s.cloudflared ? { ...s.cloudflared, tunnelToken: '' } : undefined,
      sql: s.sql ? { ...s.sql, password: '' } : undefined,
    }));
    persistServerState(serverState);
    res.json({
      success: true,
      stores: safeStores,
      activeStoreId: serverState.activeStoreId,
    });
  });

  router.post('/stores/switch', async (req: Request, res: Response) => {
    const storeId = String(req.body?.storeId || '');
    if (storeId) {
      serverState.activeStoreId = storeId;
      persistServerState(serverState);
      const target = serverState.stores.find((s) => s.id === storeId);
      if (target) {
        applyStoreToDbProfile(target);
        if (target.cloudflared?.tunnelHostname || target.sql?.user) {
          void connectAndTestIdealPos();
        }
      }
    }
    res.json({ success: true, activeStoreId: serverState.activeStoreId });
  });

  router.get('/settings', async (_req: Request, res: Response) => {
    const status = await getIdealPosStatus();
    res.json({
      success: status.connected,
      connected: status.connected,
      offlineCached: !status.connected,
      message: status.connected
        ? `Connected to ${status.database} via ${status.server}`
        : status.error || 'IdealPOS Tunnel offline.',
    });
  });

  router.post('/settings/live-mode', (req: Request, res: Response) => {
    serverState.forceLiveMode = Boolean(req.body?.forceLiveMode);
    persistServerState(serverState);
    res.json({ success: true, forceLiveMode: serverState.forceLiveMode });
  });

  router.post('/settings/clear-test-data', (_req: Request, res: Response) => {
    serverState.supplierConfigs = {};
    persistServerState(serverState);
    res.json({ success: true });
  });

  // 3. Database Explorer
  router.get('/tables', async (_req: Request, res: Response) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({
        tables: serverState.syncedTables,
        syncedTables: serverState.syncedTables,
        offlineCached: true,
      });
      return;
    }
    try {
      const tables = await listIdealPosTables(activePool);
      res.json({
        tables,
        syncedTables: serverState.syncedTables,
        isLive: true,
      });
    } catch (err: any) {
      res.json({
        tables: serverState.syncedTables,
        syncedTables: serverState.syncedTables,
        error: err?.message || 'Failed to list tables.',
      });
    }
  });

  router.get('/table/:tableName', async (req: Request, res: Response) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({
        columns: [],
        rows: [],
        count: 0,
        isOfflineCache: true,
        isLive: false,
        message: 'IdealPOS Tunnel is offline. Connect SQL Server to inspect live tables.',
      });
      return;
    }
    try {
      const data = await queryIdealPosTableSafe(activePool, req.params.tableName, 100);
      res.json({ ...data, isLive: true, isOfflineCache: false });
    } catch (err: any) {
      res.json({
        columns: [],
        rows: [],
        count: 0,
        isLive: false,
        error: err?.message || 'Unable to inspect table.',
      });
    }
  });

  router.get('/synced-tables', (_req: Request, res: Response) => {
    res.json({ tables: serverState.syncedTables, syncedTables: serverState.syncedTables });
  });

  router.post('/synced-tables', (req: Request, res: Response) => {
    const incoming = req.body?.syncedTables || req.body?.tables;
    if (Array.isArray(incoming)) {
      serverState.syncedTables = incoming.map((t: unknown) => String(t));
      persistServerState(serverState);
    }
    res.json({
      success: true,
      tables: serverState.syncedTables,
      syncedTables: serverState.syncedTables,
    });
  });

  // 4. POS Dashboard
  router.get('/pos/dashboard', async (req: Request, res: Response) => {
    const activePool = await getActivePool();
    const dateParam =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : formatSqlDateOnly(new Date());

    if (!activePool) {
      res.json({
        isLive: false,
        offlineCached: true,
        refDate: dateParam,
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
      });
      return;
    }

    try {
      const txCols = await getTableColumns(activePool, 'Transactions');
      const lineCols = await getTableColumns(activePool, 'TransactionsLine');
      const ttCols = await getTableColumns(activePool, 'TransactionType');
      const deptCols = await getTableColumns(activePool, 'Departments');
      const stockCols = await getTableColumns(activePool, 'StockItems');

      const txIdCol = pickColumn(txCols, ['ID', 'TransactionID', 'SaleID']) || 'ID';
      const txDateCol = pickColumn(txCols, ['Date', 'TransactionDate', 'DateTime', 'TransDate']) || 'Date';
      const txTotalCol = pickColumn(txCols, ['Total', 'GrossTotal', 'TotalAmount']);
      const txVoidCol = pickColumn(txCols, ['Void', 'IsVoid', 'Voided']);

      const lineTxIdCol = pickColumn(lineCols, ['TransactionID', 'SaleID']) || 'TransactionID';
      const lineTypeCol = pickColumn(lineCols, ['TransactionTypeID']) || 'TransactionTypeID';
      const lineAmtCol = pickColumn(lineCols, ['Amount', 'LineTotal', 'Total', 'SellPrice']) || 'Amount';
      const lineVatCol = pickColumn(lineCols, ['VatAmount', 'Tax', 'GST']);
      const lineStockIdCol = pickColumn(lineCols, ['StockItemID', 'ProductID', 'ItemID']) || 'StockItemID';
      const lineDeptCol = pickColumn(lineCols, ['Department', 'DepartmentCode', 'DepartmentID']);
      const lineLookupCol = pickColumn(lineCols, ['TransactionLineTextLookupID']);

      const stockIdCol = pickColumn(stockCols, ['ID', 'StockItemID', 'ProductID']) || 'ID';
      const stockDeptCol = pickColumn(stockCols, ['DepartmentCode', 'Department', 'DepartmentID']) || 'DepartmentCode';
      const deptIdCol = pickColumn(deptCols, ['Code', 'DepartmentID', 'DepartmentCode', 'ID']) || 'Code';
      const deptNameCol = pickColumn(deptCols, ['Description', 'DepartmentName', 'Name']) || 'Description';

      const voidFilter = txVoidCol ? `AND ISNULL(t.[${txVoidCol}], 0) = 0` : '';
      const hasTransactionType = ttCols.size > 0 && lineCols.has(lineTypeCol);

      const [refY, refM, refD] = dateParam.split('-').map(Number);
      const refUtc = new Date(Date.UTC(refY, refM - 1, refD));
      const addUtcDays = (base: Date, days: number): string => {
        const next = new Date(base.getTime());
        next.setUTCDate(next.getUTCDate() + days);
        return next.toISOString().slice(0, 10);
      };

      const lastWeekStr = addUtcDays(refUtc, -7);

      const dayOfWeek = refUtc.getUTCDay();
      const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      const wtdStartUtc = new Date(refUtc.getTime());
      wtdStartUtc.setUTCDate(wtdStartUtc.getUTCDate() - diffToMonday);
      const wtdStartStr = wtdStartUtc.toISOString().slice(0, 10);

      const prevWtdStartStr = addUtcDays(wtdStartUtc, -7);
      const prevWtdEndStr = addUtcDays(wtdStartUtc, -1);

      const mtdStartStr = `${dateParam.slice(0, 8)}01`;
      const prevMonthEndUtc = new Date(Date.UTC(refY, refM - 1, 0));
      const prevMonthStartUtc = new Date(
        Date.UTC(prevMonthEndUtc.getUTCFullYear(), prevMonthEndUtc.getUTCMonth(), 1)
      );
      const prevMtdStartStr = prevMonthStartUtc.toISOString().slice(0, 10);
      const prevMtdEndStr = prevMonthEndUtc.toISOString().slice(0, 10);

      // In IdealPOS, TransactionsLine.Amount is already GST-inclusive (VatAmount is the included GST portion)
      const lineGrossExpr = `ISNULL(l.[${lineAmtCol}], 0)`;

      const txAggregateCte = txTotalCol
        ? `
          WITH TxTotals AS (
            SELECT
              t.[${txIdCol}] AS txId,
              t.[${txDateCol}] AS txDate,
              CAST(t.[${txTotalCol}] AS FLOAT) AS txTotal
            FROM [Transactions] t
            WHERE CAST(t.[${txDateCol}] AS DATE) >= DATEADD(day, -65, @refDate)
              ${voidFilter}
          )`
        : `
          WITH TxTotals AS (
            SELECT
              t.[${txIdCol}] AS txId,
              t.[${txDateCol}] AS txDate,
              SUM(${
                hasTransactionType
                  ? `CASE WHEN tt.[Code] IN ('SI', 'RSI', 'DIS') THEN ${lineGrossExpr} ELSE 0 END`
                  : lineGrossExpr
              }) AS txTotal,
              SUM(${
                hasTransactionType
                  ? `CASE WHEN tt.[Code] IN ('SI', 'RSI') THEN 1 ELSE 0 END`
                  : `1`
              }) AS itemCount
            FROM [Transactions] t
            INNER JOIN [TransactionsLine] l ON l.[${lineTxIdCol}] = t.[${txIdCol}]
            ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${lineTypeCol}]` : ''}
            WHERE CAST(t.[${txDateCol}] AS DATE) >= DATEADD(day, -65, @refDate)
              ${voidFilter}
            GROUP BY t.[${txIdCol}], t.[${txDateCol}]
            HAVING SUM(${
              hasTransactionType
                ? `CASE WHEN tt.[Code] IN ('SI', 'RSI') THEN 1 ELSE 0 END`
                : `1`
            }) > 0
          )`;

      const summaryReq = activePool
        .request()
        .input('refDate', sql.Date, dateParam)
        .input('lastWeekDate', sql.Date, lastWeekStr)
        .input('wtdStart', sql.Date, wtdStartStr)
        .input('prevWtdStart', sql.Date, prevWtdStartStr)
        .input('prevWtdEnd', sql.Date, prevWtdEndStr)
        .input('mtdStart', sql.Date, mtdStartStr)
        .input('prevMtdStart', sql.Date, prevMtdStartStr)
        .input('prevMtdEnd', sql.Date, prevMtdEndStr);

      const summaryQuery = `
        ${txAggregateCte}
        SELECT
          ISNULL(SUM(CASE WHEN CAST(txDate AS DATE) = @refDate THEN txTotal ELSE 0 END), 0) AS todaySales,
          COUNT(CASE WHEN CAST(txDate AS DATE) = @refDate THEN 1 END) AS todayCustomers,
          ISNULL(SUM(CASE WHEN CAST(txDate AS DATE) = @lastWeekDate THEN txTotal ELSE 0 END), 0) AS lastWeekSales,
          COUNT(CASE WHEN CAST(txDate AS DATE) = @lastWeekDate THEN 1 END) AS lastWeekCustomers,
          ISNULL(SUM(CASE WHEN CAST(txDate AS DATE) BETWEEN @wtdStart AND @refDate THEN txTotal ELSE 0 END), 0) AS wtdSales,
          COUNT(CASE WHEN CAST(txDate AS DATE) BETWEEN @wtdStart AND @refDate THEN 1 END) AS wtdCustomers,
          ISNULL(SUM(CASE WHEN CAST(txDate AS DATE) BETWEEN @prevWtdStart AND @prevWtdEnd THEN txTotal ELSE 0 END), 0) AS prevWtdSales,
          COUNT(CASE WHEN CAST(txDate AS DATE) BETWEEN @prevWtdStart AND @prevWtdEnd THEN 1 END) AS prevWtdCustomers,
          ISNULL(SUM(CASE WHEN CAST(txDate AS DATE) BETWEEN @mtdStart AND @refDate THEN txTotal ELSE 0 END), 0) AS mtdSales,
          COUNT(CASE WHEN CAST(txDate AS DATE) BETWEEN @mtdStart AND @refDate THEN 1 END) AS mtdCustomers,
          ISNULL(SUM(CASE WHEN CAST(txDate AS DATE) BETWEEN @prevMtdStart AND @prevMtdEnd THEN txTotal ELSE 0 END), 0) AS prevMtdSales,
          COUNT(CASE WHEN CAST(txDate AS DATE) BETWEEN @prevMtdStart AND @prevMtdEnd THEN 1 END) AS prevMtdCustomers,
          MAX(CAST(txDate AS DATE)) AS latestTradingDate
        FROM TxTotals
      `;

      const summaryRes = await summaryReq.query(summaryQuery);
      const sRow = summaryRes.recordset?.[0] || {};

      const hourlyRes = await activePool
        .request()
        .input('refDate', sql.Date, dateParam)
        .input('lastWeekDate', sql.Date, lastWeekStr)
        .query(`
          ${txAggregateCte}
          SELECT
            DATEPART(hour, txDate) AS hr,
            ISNULL(SUM(CASE WHEN CAST(txDate AS DATE) = @refDate THEN txTotal ELSE 0 END), 0) AS todaySales,
            COUNT(CASE WHEN CAST(txDate AS DATE) = @refDate THEN 1 END) AS todayCustomers,
            ISNULL(SUM(CASE WHEN CAST(txDate AS DATE) = @lastWeekDate THEN txTotal ELSE 0 END), 0) AS lastWeekSales,
            COUNT(CASE WHEN CAST(txDate AS DATE) = @lastWeekDate THEN 1 END) AS lastWeekCustomers
          FROM TxTotals
          WHERE CAST(txDate AS DATE) IN (@refDate, @lastWeekDate)
          GROUP BY DATEPART(hour, txDate)
          ORDER BY hr
        `);

      const hourlyTrend = (hourlyRes.recordset || []).map((r: any) => ({
        hour: `${String(r.hr).padStart(2, '0')}:00`,
        todaySales: Math.round(Number(r.todaySales || 0) * 100) / 100,
        lastWeekSales: Math.round(Number(r.lastWeekSales || 0) * 100) / 100,
        todayCustomers: Number(r.todayCustomers || 0),
        lastWeekCustomers: Number(r.lastWeekCustomers || 0),
      }));

      let departmentSales: any[] = [];
      if (lineCols.size > 0 && stockCols.size > 0 && deptCols.size > 0) {
        const deptJoinExpr = lineDeptCol
          ? `COALESCE(l.[${lineDeptCol}], si.[${stockDeptCol}])`
          : `si.[${stockDeptCol}]`;
        const deptRes = await activePool
          .request()
          .input('refDate', sql.Date, dateParam)
          .query(`
            SELECT TOP 15
              ISNULL(d.[${deptNameCol}], 'General') AS name,
              ISNULL(SUM(${lineGrossExpr}), 0) AS amount,
              COUNT(*) AS quantityOrTxn
            FROM [TransactionsLine] l
            INNER JOIN [Transactions] t ON t.[${txIdCol}] = l.[${lineTxIdCol}]
            ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${lineTypeCol}]` : ''}
            LEFT JOIN [StockItems] si ON si.[${stockIdCol}] = l.[${lineStockIdCol}]
            LEFT JOIN [Departments] d ON d.[${deptIdCol}] = ${deptJoinExpr}
            WHERE CAST(t.[${txDateCol}] AS DATE) = @refDate
              ${hasTransactionType ? `AND tt.[Code] IN ('SI', 'RSI', 'DIS')` : ''}
              ${voidFilter}
            GROUP BY ISNULL(d.[${deptNameCol}], 'General')
            ORDER BY amount DESC
          `);
        const totalDeptAmt = (deptRes.recordset || []).reduce(
          (acc: number, row: any) => acc + Number(row.amount || 0),
          0
        );
        departmentSales = (deptRes.recordset || []).map((r: any) => ({
          name: String(r.name),
          amount: Math.round(Number(r.amount || 0) * 100) / 100,
          percentage:
            totalDeptAmt > 0
              ? Math.round((Number(r.amount || 0) / totalDeptAmt) * 1000) / 10
              : 0,
          quantityOrTxn: Number(r.quantityOrTxn || 0),
        }));
      }

      let tenderSales: any[] = [];
      if (hasTransactionType && lineLookupCol) {
        const lookupCols = await getTableColumns(activePool, 'TransactionsLineTextLookup');
        if (lookupCols.size > 0) {
          const tenderRes = await activePool
            .request()
            .input('refDate', sql.Date, dateParam)
            .query(`
              SELECT
                ISNULL(lk.[Description], tt.[Code]) AS name,
                ISNULL(SUM(ABS(l.[${lineAmtCol}])), 0) AS amount,
                COUNT(*) AS quantityOrTxn
              FROM [TransactionsLine] l
              INNER JOIN [Transactions] t ON t.[${txIdCol}] = l.[${lineTxIdCol}]
              INNER JOIN [TransactionType] tt ON tt.[ID] = l.[${lineTypeCol}]
              LEFT JOIN [TransactionsLineTextLookup] lk ON lk.[ID] = l.[${lineLookupCol}]
              WHERE CAST(t.[${txDateCol}] AS DATE) = @refDate
                AND tt.[Code] IN ('T1', 'T2', 'T3', 'T4', 'T5')
                ${voidFilter}
              GROUP BY ISNULL(lk.[Description], tt.[Code])
              ORDER BY amount DESC
            `);
          const totalTenderAmt = (tenderRes.recordset || []).reduce(
            (acc: number, r: any) => acc + Number(r.amount || 0),
            0
          );
          tenderSales = (tenderRes.recordset || []).map((r: any) => ({
            name: String(r.name),
            amount: Math.round(Number(r.amount || 0) * 100) / 100,
            percentage:
              totalTenderAmt > 0
                ? Math.round((Number(r.amount || 0) / totalTenderAmt) * 1000) / 10
                : 0,
            quantityOrTxn: Number(r.quantityOrTxn || 0),
          }));
        }
      }

      const todaySales = Math.round(Number(sRow.todaySales || 0) * 100) / 100;
      const todayCustomers = Number(sRow.todayCustomers || 0);
      const lastWeekSales = Math.round(Number(sRow.lastWeekSales || 0) * 100) / 100;
      const lastWeekCustomers = Number(sRow.lastWeekCustomers || 0);
      const latestDate = sRow.latestTradingDate
        ? sqlDateToYmd(sRow.latestTradingDate) || dateParam
        : dateParam;

      res.json({
        isLive: true,
        offlineCached: false,
        refDate: dateParam,
        latestTradingDate: latestDate,
        sessionSales: todaySales,
        sessionSalesLastWeekSameTime: lastWeekSales,
        sessionSalesLastWeekSameDayTotal: lastWeekSales,
        sessionCustomers: todayCustomers,
        sessionCustomersLastWeekSameTime: lastWeekCustomers,
        sessionCustomersLastWeekSameDayTotal: lastWeekCustomers,
        wtdSales: Math.round(Number(sRow.wtdSales || 0) * 100) / 100,
        wtdSalesLastWeekSameTime: Math.round(Number(sRow.prevWtdSales || 0) * 100) / 100,
        wtdSalesLastWeekTotal: Math.round(Number(sRow.prevWtdSales || 0) * 100) / 100,
        wtdCustomers: Number(sRow.wtdCustomers || 0),
        wtdCustomersLastWeekSameTime: Number(sRow.prevWtdCustomers || 0),
        wtdCustomersLastWeekTotal: Number(sRow.prevWtdCustomers || 0),
        mtdSales: Math.round(Number(sRow.mtdSales || 0) * 100) / 100,
        mtdSalesLastMonthSameTime: Math.round(Number(sRow.prevMtdSales || 0) * 100) / 100,
        mtdSalesLastMonthTotal: Math.round(Number(sRow.prevMtdSales || 0) * 100) / 100,
        mtdCustomers: Number(sRow.mtdCustomers || 0),
        mtdCustomersLastMonthSameTime: Number(sRow.prevMtdCustomers || 0),
        mtdCustomersLastMonthTotal: Number(sRow.prevMtdCustomers || 0),
        todaySales,
        currentSales: todaySales,
        lastWeekSameTimeSales: lastWeekSales,
        totalSales: todaySales,
        lastMonthSameTimeSales: Math.round(Number(sRow.prevMtdSales || 0) * 100) / 100,
        totalMonthSales: Math.round(Number(sRow.mtdSales || 0) * 100) / 100,
        customerCount: todayCustomers,
        lastWeekCustomerCount: lastWeekCustomers,
        avgBasketValue:
          todayCustomers > 0 ? Math.round((todaySales / todayCustomers) * 100) / 100 : 0,
        hourlyTrend,
        departmentSales,
        categorySales: departmentSales,
        tenderSales,
      });
    } catch (err: any) {
      res.json({
        isLive: false,
        offlineCached: true,
        refDate: dateParam,
        error: err?.message || 'Error querying POS dashboard.',
        sessionSales: 0,
        hourlyTrend: [],
        departmentSales: [],
        categorySales: [],
        tenderSales: [],
      });
    }
  });

  router.get('/dashboard/multi-store', async (_req: Request, res: Response) => {
    const status = await getIdealPosStatus();
    res.json({
      isLive: status.connected,
      offlineCached: !status.connected,
      stores: serverState.stores.map((s) => ({
        storeId: s.id,
        storeName: s.name,
        storeCode: s.code,
        connected: s.id === status.storeId ? status.connected : false,
        todaySales: 0,
        customerCount: 0,
        wtdSales: 0,
        mtdSales: 0,
      })),
    });
  });

  // 5. Inventory & Departments
  router.get('/pos/departments', async (_req: Request, res: Response) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({ departments: [], offlineCached: true });
      return;
    }
    try {
      const cols = await getTableColumns(activePool, 'Departments');
      const idCol = pickColumn(cols, ['Code', 'DepartmentID', 'DepartmentCode', 'ID']) || 'Code';
      const nameCol = pickColumn(cols, ['Description', 'DepartmentName', 'Name']) || 'Description';
      const deletedCol = pickColumn(cols, ['Deleted']);
      const result = await activePool
        .request()
        .query(
          `SELECT [${idCol}] AS departmentCode, [${nameCol}] AS departmentName
           FROM [Departments]
           ${deletedCol ? `WHERE ISNULL([${deletedCol}], 0) = 0` : ''}
           ORDER BY [${nameCol}]`
        );
      const departments = (result.recordset || []).map((row: any) => {
        const name = String(row.departmentName || 'General');
        const codeStr = row.departmentCode !== undefined && row.departmentCode !== null ? String(row.departmentCode) : '';
        const saved = serverState.departmentSettings[name] || (codeStr ? serverState.departmentSettings[codeStr] : undefined);
        return {
          departmentCode: row.departmentCode,
          departmentName: name,
          isCore: typeof saved?.isCore === 'boolean' ? saved.isCore : true,
          isGeneral: typeof saved?.isGeneral === 'boolean' ? saved.isGeneral : true,
        };
      });
      res.json({ departments, isLive: true });
    } catch (err: any) {
      res.json({ departments: [], error: err?.message });
    }
  });

  router.get('/pos/inventory', async (_req: Request, res: Response) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({ items: [], total: 0, isLive: false, offlineCached: true });
      return;
    }
    try {
      const siCols = await getTableColumns(activePool, 'StockItems');
      const sivCols = await getTableColumns(activePool, 'StockItemsValue');
      const locCols = await getTableColumns(activePool, 'StockItemsbyLocation');
      const altCols = await getTableColumns(activePool, 'AlternateCode');
      const deptCols = await getTableColumns(activePool, 'Departments');

      const siId = pickColumn(siCols, ['ID', 'StockItemID', 'ProductID']) || 'ID';
      const siCode = pickColumn(siCols, ['Code', 'StockItemCode', 'StockCode', 'ItemCode']) || siId;
      const siScan = pickColumn(siCols, ['DefaultEAN', 'ScanCode', 'Barcode', 'MainScanCode']);
      const siDesc = pickColumn(siCols, ['Description', 'LongDescription', 'Name']) || siCode;
      const siDept = pickColumn(siCols, ['DepartmentCode', 'Department', 'DepartmentID', 'DeptCode']);
      const siSell = pickColumn(siCols, ['SellPrice1', 'SellingPrice', 'Price1', 'RetailPrice']);
      const siCost = pickColumn(siCols, ['LstCst', 'AvgCst', 'StdCst', 'LastCost', 'AverageCost', 'CostPrice', 'Cost']);
      const siStk = pickColumn(siCols, ['StkLevel', 'StockLevel']);
      const siMin = pickColumn(siCols, ['ReordLevel', 'RecomLevel', 'MinimumStock']);
      const siSup = pickColumn(siCols, ['CreditorID', 'SupplierID', 'MainSupplier']);
      const siDisc = pickColumn(siCols, ['Discontinue', 'Discontinued', 'IsDiscontinued', 'Inactive']);

      const dId = pickColumn(deptCols, ['Code', 'DepartmentID', 'DepartmentCode', 'ID']) || 'Code';
      const dName = pickColumn(deptCols, ['Description', 'DepartmentName', 'Name']) || 'Description';

      // IdealPOS stores retail selling prices in StockItemsValue (Type=1, Level=1)
      const priceJoin =
        sivCols.has('StockItemID') && sivCols.has('Value')
          ? `LEFT JOIN (
               SELECT [StockItemID] AS _sid,
                      MAX(CASE WHEN [Type] = 1 AND [Level] = 1 THEN [Value] END) AS sellPrice1
               FROM [StockItemsValue]
               GROUP BY [StockItemID]
             ) pr ON pr._sid = si.[${siId}]`
          : '';

      // IdealPOS stores location stock levels in StockItemsbyLocation
      const locJoin =
        locCols.has('StockItemID') && locCols.has('StkLevel')
          ? `LEFT JOIN (
               SELECT [StockItemID] AS _sid,
                      SUM(ISNULL([StkLevel], 0)) AS currentStock,
                      MAX(ISNULL([ReordLevel], 0)) AS minimumStock
               FROM [StockItemsbyLocation]
               GROUP BY [StockItemID]
             ) loc ON loc._sid = si.[${siId}]`
          : '';

      // IdealPOS stores barcodes in AlternateCode
      const altJoin =
        altCols.has('StockItemID') && altCols.has('Code')
          ? `LEFT JOIN (
               SELECT [StockItemID] AS _sid,
                      MAX(CASE WHEN ISNULL([DefaultCode], 0) = 1 THEN CAST([Code] AS NVARCHAR(64)) END) AS primaryScan,
                      MAX(CAST([Code] AS NVARCHAR(64))) AS anyScan
               FROM [AlternateCode]
               GROUP BY [StockItemID]
             ) ac ON ac._sid = si.[${siId}]`
          : '';

      const deptJoin =
        deptCols.size > 0 && siDept
          ? `LEFT JOIN [Departments] d ON d.[${dId}] = si.[${siDept}]`
          : '';

      const sellExpr = siSell
        ? `ISNULL(si.[${siSell}], 0)`
        : priceJoin
          ? `ISNULL(pr.sellPrice1, 0)`
          : '0';

      const stockExpr = locJoin
        ? `COALESCE(loc.currentStock, ${siStk ? `si.[${siStk}]` : '0'}, 0)`
        : siStk
          ? `ISNULL(si.[${siStk}], 0)`
          : '0';

      const minStockExpr = locJoin
        ? `COALESCE(loc.minimumStock, ${siMin ? `si.[${siMin}]` : '0'}, 0)`
        : siMin
          ? `ISNULL(si.[${siMin}], 0)`
          : '0';

      const scanExpr = altJoin
        ? `COALESCE(NULLIF(CAST(ISNULL(ac.primaryScan, '') AS NVARCHAR(64)), ''), NULLIF(CAST(ISNULL(ac.anyScan, '') AS NVARCHAR(64)), ''), ${
            siScan ? `CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64))` : `''`
          })`
        : siScan
          ? `CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64))`
          : `''`;

      const query = `
        SELECT TOP 5000
          si.[${siId}] AS productId,
          CAST(si.[${siCode}] AS NVARCHAR(64)) AS itemCode,
          ${scanExpr} AS scanCode,
          CAST(ISNULL(si.[${siDesc}], '') AS NVARCHAR(255)) AS longDescription,
          ${deptJoin ? `ISNULL(d.[${dName}], 'General')` : `'General'`} AS departmentName,
          ${siDept ? `ISNULL(si.[${siDept}], 0)` : '0'} AS departmentCode,
          ${sellExpr} AS sellingPrice,
          ${siCost ? `ISNULL(si.[${siCost}], 0)` : '0'} AS costPrice,
          ${stockExpr} AS currentStock,
          ${minStockExpr} AS minimumStock,
          ${siSup ? `si.[${siSup}]` : 'NULL'} AS supplierId,
          ${siDisc ? `ISNULL(si.[${siDisc}], 0)` : '0'} AS isDiscontinued
        FROM [StockItems] si
        ${priceJoin}
        ${locJoin}
        ${altJoin}
        ${deptJoin}
        ${siDisc ? `WHERE ISNULL(si.[${siDisc}], 0) = 0 AND si.[${siId}] > 1` : ''}
        ORDER BY si.[${siDesc}]
      `;

      const result = await activePool.request().query(query);
      const items = (result.recordset || []).map((row: any) => {
        const pid = String(row.productId);
        return {
          ...row,
          photoUrl: serverState.productPhotos[pid] || undefined,
          aliases: serverState.productAliases[pid] || undefined,
        };
      });

      res.json({
        items,
        total: items.length,
        isLive: true,
        offlineCached: false,
      });
    } catch (err: any) {
      res.json({
        items: [],
        total: 0,
        isLive: false,
        offlineCached: true,
        error: err?.message || 'Error querying IdealPOS inventory.',
      });
    }
  });

  router.get('/pos/inventory/:productId/details', async (req: Request, res: Response) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({
        movements: [],
        dailyTrend: [],
        dayOfWeekBreakdown: [],
        multiHorizon: {
          sales7d: 0,
          sales14d: 0,
          sales30d: 0,
          sales60d: 0,
          sales90d: 0,
          sales180d: 0,
          weekendSharePct: 0,
        },
        peakDay: null,
        totalQtySoldPeriod: 0,
        totalRevenuePeriod: 0,
        salesHistory: { weekly: [], monthly: [], yearly: [] },
        isLive: false,
        offlineCached: true,
        error: 'IdealPOS SQL connection is offline.',
      });
      return;
    }

    try {
      const pid = Math.trunc(Number(req.params.productId));
      if (!Number.isInteger(pid) || pid <= 0) {
        res.status(400).json({ error: 'Invalid product ID' });
        return;
      }

      const periodRaw = String(req.query.period || '7days').trim().toLowerCase();
      const customStartRaw = String(req.query.startDate || '').trim();
      const customEndRaw = String(req.query.endDate || '').trim();

      const todayStr = formatSqlDateOnly(new Date());
      const parseIsoDate = (s: string) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        if (!m) return null;
        return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
      };
      const addDaysStr = (baseStr: string, deltaDays: number) => {
        const dt = parseIsoDate(baseStr) || new Date();
        dt.setUTCDate(dt.getUTCDate() + deltaDays);
        return dt.toISOString().slice(0, 10);
      };

      const todayUtc = parseIsoDate(todayStr) || new Date();
      let startDateStr = addDaysStr(todayStr, -6);
      let endDateStr = todayStr;

      if (periodRaw === 'month') {
        startDateStr = `${todayStr.slice(0, 7)}-01`;
      } else if (periodRaw === 'this_quarter') {
        const qStartMonth = Math.floor(todayUtc.getUTCMonth() / 3) * 3 + 1;
        startDateStr = `${todayUtc.getUTCFullYear()}-${String(qStartMonth).padStart(2, '0')}-01`;
      } else if (periodRaw === 'last_quarter') {
        const curQ = Math.floor(todayUtc.getUTCMonth() / 3);
        const prevQYear = curQ === 0 ? todayUtc.getUTCFullYear() - 1 : todayUtc.getUTCFullYear();
        const prevQ = curQ === 0 ? 3 : curQ - 1;
        const startM = prevQ * 3 + 1;
        const endM = startM + 2;
        const lastDay = new Date(Date.UTC(prevQYear, endM, 0)).getUTCDate();
        startDateStr = `${prevQYear}-${String(startM).padStart(2, '0')}-01`;
        endDateStr = `${prevQYear}-${String(endM).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      } else if (periodRaw === 'year') {
        startDateStr = addDaysStr(todayStr, -364);
      } else if (periodRaw === 'custom' && parseIsoDate(customStartRaw) && parseIsoDate(customEndRaw)) {
        startDateStr = customStartRaw <= customEndRaw ? customStartRaw : customEndRaw;
        endDateStr = customStartRaw <= customEndRaw ? customEndRaw : customStartRaw;
      }

      const [stCols, siCols, locCols, sivCols, lineCols, txCols, clerkCols, stTypeCols] =
        await Promise.all([
          getTableColumns(activePool, 'StockTransaction').catch(() => new Set<string>()),
          getTableColumns(activePool, 'StockItems').catch(() => new Set<string>()),
          getTableColumns(activePool, 'StockItemsbyLocation').catch(() => new Set<string>()),
          getTableColumns(activePool, 'StockItemsValue').catch(() => new Set<string>()),
          getTableColumns(activePool, 'TransactionsLine').catch(() => new Set<string>()),
          getTableColumns(activePool, 'Transactions').catch(() => new Set<string>()),
          getTableColumns(activePool, 'Clerk').catch(() => new Set<string>()),
          getTableColumns(activePool, 'StockTransactionType').catch(() => new Set<string>()),
        ]);

      // Resolve current stock & selling price for balance reconstruction and revenue estimates
      let currentStock = 0;
      let fallbackSellPrice = 0;
      try {
        const siId = pickColumn(siCols, ['ID', 'StockItemID', 'ProductID']) || 'ID';
        const siStk = pickColumn(siCols, ['StkLevel', 'StockLevel']);
        const siSell = pickColumn(siCols, ['SellPrice1', 'SellingPrice', 'Price1', 'RetailPrice']);
        if (siCols.size > 0) {
          const stkRes = await activePool
            .request()
            .input('pid', sql.Int, pid)
            .query(`
              SELECT TOP 1
                ${siStk ? `ISNULL(si.[${siStk}], 0)` : '0'} AS siStock,
                ${siSell ? `ISNULL(si.[${siSell}], 0)` : '0'} AS siSell
              FROM [StockItems] si WITH (NOLOCK)
              WHERE si.[${siId}] = @pid
            `);
          currentStock = Number(stkRes.recordset?.[0]?.siStock || 0);
          fallbackSellPrice = Number(stkRes.recordset?.[0]?.siSell || 0);
        }
        if (locCols.has('StockItemID') && locCols.has('StkLevel')) {
          const locRes = await activePool
            .request()
            .input('pid', sql.Int, pid)
            .query(`
              SELECT SUM(ISNULL([StkLevel], 0)) AS locStock
              FROM [StockItemsbyLocation] WITH (NOLOCK)
              WHERE [StockItemID] = @pid
            `);
          const val = locRes.recordset?.[0]?.locStock;
          if (val !== null && val !== undefined) currentStock = Number(val);
        }
        if (fallbackSellPrice <= 0 && sivCols.has('StockItemID') && sivCols.has('Value')) {
          const prRes = await activePool
            .request()
            .input('pid', sql.Int, pid)
            .query(`
              SELECT TOP 1 [Value] AS sellPrice
              FROM [StockItemsValue] WITH (NOLOCK)
              WHERE [StockItemID] = @pid AND [Type] = 1 AND [Level] = 1
            `);
          fallbackSellPrice = Number(prRes.recordset?.[0]?.sellPrice || 0);
        }
      } catch {
        // Non-fatal; keep defaults
      }

      const dayNamesShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const dayNamesFull = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const formatDayLabel = (isoDate: string) => {
        const dt = parseIsoDate(isoDate);
        if (!dt) return { short: isoDate, full: isoDate, dayIdx: 0 };
        const dayIdx = dt.getUTCDay();
        const dd = String(dt.getUTCDate()).padStart(2, '0');
        const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
        return {
          short: periodRaw === '7days' ? `${dayNamesShort[dayIdx]} ${dd}/${mm}` : `${dd}/${mm}`,
          full: `${dayNamesFull[dayIdx]} ${dd}/${mm}/${dt.getUTCFullYear()}`,
          dayIdx,
        };
      };

      const multiHorizon = {
        sales7d: 0,
        sales14d: 0,
        sales30d: 0,
        sales60d: 0,
        sales90d: 0,
        sales180d: 0,
        weekendSharePct: 0,
      };
      let dataSource: 'StockTransaction' | 'TransactionsLine' | 'none' = 'none';
      const dailyMap = new Map<string, { qtySold: number; revenue: number }>();

      const stPidCol = pickColumn(stCols, ['StockItemID', 'ProductID', 'ItemID']);
      const stDateCol = pickColumn(stCols, ['Date', 'TransactionDate', 'DateTime', 'TransDate']);
      const stQtyCol = pickColumn(stCols, ['Quantity', 'Qty', 'ChangeQty']);
      const stTypeCol = pickColumn(stCols, ['StockTransactionTypeID', 'TransactionTypeID', 'TypeID', 'Type']);
      const stAmtCol = pickColumn(stCols, ['Total', 'Amount', 'SellTotal', 'Value', 'Cost', 'UnitSell']);
      const stPriceCol = pickColumn(stCols, ['SellPrice', 'UnitPrice', 'Price']);
      const stIdCol = pickColumn(stCols, ['ID', 'StockTransactionID', 'TransactionID']);
      const stRefCol = pickColumn(stCols, ['Reference', 'Ref', 'DocumentNumber', 'DocNo', 'Comment', 'Note', 'Description']);
      const stBalCol = pickColumn(stCols, ['NewStockLevel', 'Balance', 'BalanceAfter', 'StkAfter', 'StockLevel']);
      const stClerkCol = pickColumn(stCols, ['ClerkID', 'UserID', 'OperatorID']);
      const stUserCol = pickColumn(stCols, ['UserName', 'ClerkName', 'CreatedBy', 'User']);
      const stLocCol = pickColumn(stCols, ['Location', 'LocationID']);

      // 1) Multi-horizon sales (last 180 days) + daily trend from StockTransaction (IdealPOS primary stock ledger)
      const hasStockTx = Boolean(stPidCol && stDateCol && stQtyCol);
      if (hasStockTx) {
        const typeFilter = stTypeCol ? `AND st.[${stTypeCol}] = 1` : '';
        const locFilter = stLocCol ? `AND (st.[${stLocCol}] = 1 OR st.[${stLocCol}] IS NULL)` : '';
        const horizonStart = addDaysStr(todayStr, -179);
        const revExpr = stAmtCol
          ? `SUM(ABS(CAST(ISNULL(st.[${stAmtCol}], 0) AS FLOAT)))`
          : stPriceCol
            ? `SUM(ABS(CAST(st.[${stQtyCol}] AS FLOAT)) * ABS(CAST(ISNULL(st.[${stPriceCol}], 0) AS FLOAT)))`
            : `0`;

        try {
          const mhRes = await activePool
            .request()
            .input('pid', sql.Int, pid)
            .input('horizonStart', sql.VarChar(10), horizonStart)
            .input('todayEnd', sql.VarChar(10), addDaysStr(todayStr, 1))
            .query(`
              SELECT
                CONVERT(VARCHAR(10), CAST(st.[${stDateCol}] AS DATE), 23) AS saleDate,
                SUM(ABS(CASE WHEN st.[${stQtyCol}] < 0 THEN CAST(st.[${stQtyCol}] AS FLOAT) ELSE 0 END)) AS qtySold,
                ${revExpr} AS revenue
              FROM [StockTransaction] st WITH (NOLOCK)
              WHERE st.[${stPidCol}] = @pid
                ${typeFilter}
                ${locFilter}
                AND st.[${stQtyCol}] < 0
                AND CAST(st.[${stDateCol}] AS DATE) >= CAST(@horizonStart AS DATE)
                AND CAST(st.[${stDateCol}] AS DATE) < CAST(@todayEnd AS DATE)
              GROUP BY CAST(st.[${stDateCol}] AS DATE)
              ORDER BY saleDate
            `);

          let weekend90 = 0;
          const rows = mhRes.recordset || [];
          if (rows.length > 0) dataSource = 'StockTransaction';
          for (const r of rows) {
            const dStr = String(r.saleDate || '').slice(0, 10);
            const qty = Number(r.qtySold || 0);
            if (!dStr || qty <= 0) continue;
            const rawRev = Number(r.revenue || 0);
            const rev = rawRev > 0 ? rawRev : qty * fallbackSellPrice;
            const dt = parseIsoDate(dStr);
            const daysAgo = dt
              ? Math.floor((todayUtc.getTime() - dt.getTime()) / (24 * 60 * 60 * 1000))
              : 999;

            if (daysAgo >= 0 && daysAgo < 7) multiHorizon.sales7d += qty;
            if (daysAgo >= 0 && daysAgo < 14) multiHorizon.sales14d += qty;
            if (daysAgo >= 0 && daysAgo < 30) multiHorizon.sales30d += qty;
            if (daysAgo >= 0 && daysAgo < 60) multiHorizon.sales60d += qty;
            if (daysAgo >= 0 && daysAgo < 90) {
              multiHorizon.sales90d += qty;
              const dow = dt ? dt.getUTCDay() : -1;
              if (dow === 0 || dow === 5 || dow === 6) weekend90 += qty;
            }
            if (daysAgo >= 0 && daysAgo < 180) multiHorizon.sales180d += qty;

            if (dStr >= startDateStr && dStr <= endDateStr) {
              dailyMap.set(dStr, { qtySold: qty, revenue: rev });
            }
          }
          multiHorizon.weekendSharePct =
            multiHorizon.sales90d > 0 ? Math.round((weekend90 / multiHorizon.sales90d) * 100) : 0;

          // If selected period starts earlier than 180 days ago (e.g. 'year' or older 'custom'), query that exact period
          if (startDateStr < horizonStart) {
            const periodRes = await activePool
              .request()
              .input('pid', sql.Int, pid)
              .input('startDate', sql.VarChar(10), startDateStr)
              .input('endDate', sql.VarChar(10), addDaysStr(endDateStr, 1))
              .query(`
                SELECT
                  CONVERT(VARCHAR(10), CAST(st.[${stDateCol}] AS DATE), 23) AS saleDate,
                  SUM(ABS(CASE WHEN st.[${stQtyCol}] < 0 THEN CAST(st.[${stQtyCol}] AS FLOAT) ELSE 0 END)) AS qtySold,
                  ${revExpr} AS revenue
                FROM [StockTransaction] st WITH (NOLOCK)
                WHERE st.[${stPidCol}] = @pid
                  ${typeFilter}
                  ${locFilter}
                  AND st.[${stQtyCol}] < 0
                  AND CAST(st.[${stDateCol}] AS DATE) >= CAST(@startDate AS DATE)
                  AND CAST(st.[${stDateCol}] AS DATE) < CAST(@endDate AS DATE)
                GROUP BY CAST(st.[${stDateCol}] AS DATE)
                ORDER BY saleDate
              `);
            dailyMap.clear();
            for (const r of periodRes.recordset || []) {
              const dStr = String(r.saleDate || '').slice(0, 10);
              const qty = Number(r.qtySold || 0);
              if (!dStr || qty <= 0) continue;
              const rawRev = Number(r.revenue || 0);
              dailyMap.set(dStr, { qtySold: qty, revenue: rawRev > 0 ? rawRev : qty * fallbackSellPrice });
            }
            if ((periodRes.recordset || []).length > 0) dataSource = 'StockTransaction';
          }
        } catch (stErr) {
          console.warn('[pos/inventory/details] StockTransaction horizon query warning:', (stErr as any)?.message);
        }
      }

      // 2) Fallback / enrichment from TransactionsLine + Transactions when StockTransaction has no sales rows
      const txIdCol = pickColumn(txCols, ['ID', 'TransactionID', 'SaleID']);
      const txDateCol = pickColumn(txCols, ['Date', 'TransactionDate', 'DateTime', 'TransDate']);
      const lineTxId = pickColumn(lineCols, ['TransactionID', 'SaleID']);
      const lineStockId = pickColumn(lineCols, ['StockItemID', 'ProductID', 'ItemID']);
      const lineQty = pickColumn(lineCols, ['ItemQuantity', 'Quantity', 'Qty']);
      const lineTotal = pickColumn(lineCols, ['Amount', 'LineTotal', 'Total', 'SellPrice']);

      const hasTxLine = Boolean(txIdCol && txDateCol && lineTxId && lineStockId && lineQty);
      if (hasTxLine && dataSource === 'none') {
        try {
          const queryStart = startDateStr < addDaysStr(todayStr, -179) ? startDateStr : addDaysStr(todayStr, -179);
          const queryEnd = endDateStr > todayStr ? endDateStr : todayStr;
          const tlRes = await activePool
            .request()
            .input('pid', sql.Int, pid)
            .input('startDate', sql.VarChar(10), queryStart)
            .input('endDate', sql.VarChar(10), addDaysStr(queryEnd, 1))
            .query(`
              SELECT
                CONVERT(VARCHAR(10), CAST(t.[${txDateCol}] AS DATE), 23) AS saleDate,
                ISNULL(SUM(ABS(CAST(l.[${lineQty}] AS FLOAT))), 0) AS qtySold,
                ISNULL(SUM(ABS(CAST(${lineTotal ? `l.[${lineTotal}]` : '0'} AS FLOAT))), 0) AS revenue
              FROM [TransactionsLine] l WITH (NOLOCK)
              INNER JOIN [Transactions] t WITH (NOLOCK) ON t.[${txIdCol}] = l.[${lineTxId}]
              WHERE l.[${lineStockId}] = @pid
                AND CAST(t.[${txDateCol}] AS DATE) >= CAST(@startDate AS DATE)
                AND CAST(t.[${txDateCol}] AS DATE) < CAST(@endDate AS DATE)
              GROUP BY CAST(t.[${txDateCol}] AS DATE)
              ORDER BY saleDate
            `);

          let weekend90 = 0;
          const rows = tlRes.recordset || [];
          if (rows.length > 0) dataSource = 'TransactionsLine';
          for (const r of rows) {
            const dStr = String(r.saleDate || '').slice(0, 10);
            const qty = Number(r.qtySold || 0);
            if (!dStr || qty <= 0) continue;
            const rawRev = Number(r.revenue || 0);
            const rev = rawRev > 0 ? rawRev : qty * fallbackSellPrice;
            const dt = parseIsoDate(dStr);
            const daysAgo = dt
              ? Math.floor((todayUtc.getTime() - dt.getTime()) / (24 * 60 * 60 * 1000))
              : 999;

            if (daysAgo >= 0 && daysAgo < 7) multiHorizon.sales7d += qty;
            if (daysAgo >= 0 && daysAgo < 14) multiHorizon.sales14d += qty;
            if (daysAgo >= 0 && daysAgo < 30) multiHorizon.sales30d += qty;
            if (daysAgo >= 0 && daysAgo < 60) multiHorizon.sales60d += qty;
            if (daysAgo >= 0 && daysAgo < 90) {
              multiHorizon.sales90d += qty;
              const dow = dt ? dt.getUTCDay() : -1;
              if (dow === 0 || dow === 5 || dow === 6) weekend90 += qty;
            }
            if (daysAgo >= 0 && daysAgo < 180) multiHorizon.sales180d += qty;

            if (dStr >= startDateStr && dStr <= endDateStr) {
              dailyMap.set(dStr, { qtySold: qty, revenue: rev });
            }
          }
          multiHorizon.weekendSharePct =
            multiHorizon.sales90d > 0 ? Math.round((weekend90 / multiHorizon.sales90d) * 100) : 0;
        } catch (tlErr) {
          console.warn('[pos/inventory/details] TransactionsLine fallback warning:', (tlErr as any)?.message);
        }
      }

      // Build dailyTrend, dayOfWeekBreakdown, peakDay, weekly/monthly/yearly aggregates
      const dailyTrend: Array<{
        date: string;
        period: string;
        dayName: string;
        fullDayName: string;
        qtySold: number;
        revenue: number;
      }> = [];
      const dowTotals = [0, 0, 0, 0, 0, 0, 0];
      const monthlyMap = new Map<string, { qtySold: number; revenue: number }>();
      const yearlyMap = new Map<string, { qtySold: number; revenue: number }>();
      let totalQtySoldPeriod = 0;
      let totalRevenuePeriod = 0;

      const sortedDates = Array.from(dailyMap.keys()).sort();
      const rangeStart = parseIsoDate(startDateStr);
      const rangeEnd = parseIsoDate(endDateStr);
      const spanDays =
        rangeStart && rangeEnd
          ? Math.floor((rangeEnd.getTime() - rangeStart.getTime()) / (24 * 60 * 60 * 1000)) + 1
          : 0;

      if (spanDays > 0 && spanDays <= 31) {
        for (let i = 0; i < spanDays; i += 1) {
          const dStr = addDaysStr(startDateStr, i);
          const entry = dailyMap.get(dStr) || { qtySold: 0, revenue: 0 };
          const lbl = formatDayLabel(dStr);
          dailyTrend.push({
            date: dStr,
            period: dStr,
            dayName: lbl.short,
            fullDayName: lbl.full,
            qtySold: Number(entry.qtySold.toFixed(2)),
            revenue: Number(entry.revenue.toFixed(2)),
          });
          dowTotals[lbl.dayIdx] += entry.qtySold;
          totalQtySoldPeriod += entry.qtySold;
          totalRevenuePeriod += entry.revenue;
          const mKey = dStr.slice(0, 7);
          const yKey = dStr.slice(0, 4);
          const prevM = monthlyMap.get(mKey) || { qtySold: 0, revenue: 0 };
          monthlyMap.set(mKey, { qtySold: prevM.qtySold + entry.qtySold, revenue: prevM.revenue + entry.revenue });
          const prevY = yearlyMap.get(yKey) || { qtySold: 0, revenue: 0 };
          yearlyMap.set(yKey, { qtySold: prevY.qtySold + entry.qtySold, revenue: prevY.revenue + entry.revenue });
        }
      } else {
        for (const dStr of sortedDates) {
          const entry = dailyMap.get(dStr)!;
          const lbl = formatDayLabel(dStr);
          dailyTrend.push({
            date: dStr,
            period: dStr,
            dayName: lbl.short,
            fullDayName: lbl.full,
            qtySold: Number(entry.qtySold.toFixed(2)),
            revenue: Number(entry.revenue.toFixed(2)),
          });
          dowTotals[lbl.dayIdx] += entry.qtySold;
          totalQtySoldPeriod += entry.qtySold;
          totalRevenuePeriod += entry.revenue;
          const mKey = dStr.slice(0, 7);
          const yKey = dStr.slice(0, 4);
          const prevM = monthlyMap.get(mKey) || { qtySold: 0, revenue: 0 };
          monthlyMap.set(mKey, { qtySold: prevM.qtySold + entry.qtySold, revenue: prevM.revenue + entry.revenue });
          const prevY = yearlyMap.get(yKey) || { qtySold: 0, revenue: 0 };
          yearlyMap.set(yKey, { qtySold: prevY.qtySold + entry.qtySold, revenue: prevY.revenue + entry.revenue });
        }
      }

      const dayOfWeekBreakdown = dayNamesFull.map((dayName, dayIndex) => {
        const qty = Number(dowTotals[dayIndex].toFixed(2));
        return {
          dayName,
          dayShort: dayNamesShort[dayIndex],
          dayIndex,
          totalQtySold: qty,
          percentage:
            totalQtySoldPeriod > 0 ? Math.round((qty / totalQtySoldPeriod) * 100) : 0,
        };
      });

      const bestDow = dayOfWeekBreakdown.reduce(
        (best, cur) => (cur.totalQtySold > best.totalQtySold ? cur : best),
        dayOfWeekBreakdown[0]
      );
      const peakDay =
        bestDow && bestDow.totalQtySold > 0
          ? {
              dayName: bestDow.dayName,
              totalQtySold: bestDow.totalQtySold,
              percentage: bestDow.percentage,
            }
          : null;

      // 3) Real Stock Movement Audit Trail (latest 100 movements) from StockTransaction
      const movements: Array<{
        id: string;
        dateTime: string;
        type: 'Sale' | 'Goods Received' | 'Adjustment' | 'Stock Return' | 'Transfer';
        changeQty: number;
        balanceAfter: number;
        reference: string;
        user: string;
      }> = [];

      if (hasStockTx) {
        try {
          const stTypeIdCol = pickColumn(stTypeCols, ['ID', 'StockTransactionTypeID', 'TypeID']);
          const stTypeCodeCol = pickColumn(stTypeCols, ['Code', 'TypeCode']);
          const stTypeDescCol = pickColumn(stTypeCols, ['Description', 'Name']);
          const hasStTypeJoin = Boolean(stTypeCol && stTypeIdCol && stTypeCols.size > 0);
          const clerkIdCol = pickColumn(clerkCols, ['ID', 'ClerkID']);
          const clerkNameCol = pickColumn(clerkCols, ['Name', 'ClerkName', 'Description']);
          const hasClerkJoin = Boolean(stClerkCol && clerkIdCol && clerkNameCol && clerkCols.size > 0);

          const movRes = await activePool
            .request()
            .input('pid', sql.Int, pid)
            .query(`
              SELECT TOP 100
                ${stIdCol ? `CAST(st.[${stIdCol}] AS NVARCHAR(64))` : `CONVERT(VARCHAR(30), ROW_NUMBER() OVER (ORDER BY st.[${stDateCol}] DESC))`} AS id,
                CONVERT(VARCHAR(19), st.[${stDateCol}], 120) AS dateTime,
                CAST(st.[${stQtyCol}] AS FLOAT) AS changeQty,
                ${stBalCol ? `CAST(st.[${stBalCol}] AS FLOAT)` : 'NULL'} AS balanceAfter,
                ${stRefCol ? `CAST(ISNULL(st.[${stRefCol}], '') AS NVARCHAR(160))` : `''`} AS reference,
                ${stTypeCol ? `st.[${stTypeCol}]` : 'NULL'} AS rawTypeId,
                ${hasStTypeJoin && stTypeCodeCol ? `CAST(ISNULL(stt.[${stTypeCodeCol}], '') AS NVARCHAR(32))` : `''`} AS rawTypeCode,
                ${hasStTypeJoin && stTypeDescCol ? `CAST(ISNULL(stt.[${stTypeDescCol}], '') AS NVARCHAR(64))` : `''`} AS rawTypeDesc,
                ${
                  stUserCol
                    ? `CAST(ISNULL(st.[${stUserCol}], '') AS NVARCHAR(64))`
                    : hasClerkJoin
                      ? `CAST(ISNULL(ck.[${clerkNameCol}], '') AS NVARCHAR(64))`
                      : `''`
                } AS userName
              FROM [StockTransaction] st WITH (NOLOCK)
              ${hasStTypeJoin ? `LEFT JOIN [StockTransactionType] stt WITH (NOLOCK) ON stt.[${stTypeIdCol}] = st.[${stTypeCol}]` : ''}
              ${hasClerkJoin ? `LEFT JOIN [Clerk] ck WITH (NOLOCK) ON ck.[${clerkIdCol}] = st.[${stClerkCol}]` : ''}
              WHERE st.[${stPidCol}] = @pid
              ORDER BY st.[${stDateCol}] DESC${stIdCol ? `, st.[${stIdCol}] DESC` : ''}
            `);

          const mapMovementType = (
            rawTypeId: any,
            code: string,
            desc: string,
            qty: number
          ): 'Sale' | 'Goods Received' | 'Adjustment' | 'Stock Return' | 'Transfer' => {
            const hay = `${code} ${desc}`.toUpperCase();
            const tid = Number(rawTypeId);
            if (tid === 1 || hay.includes('SAL') || hay.includes('SALE')) return 'Sale';
            if (hay.includes('RCV') || hay.includes('REC') || hay.includes('PUR') || hay.includes('GRN') || hay.includes('ORDER') || tid === 2) {
              return 'Goods Received';
            }
            if (hay.includes('RET') || hay.includes('CRED')) return 'Stock Return';
            if (hay.includes('TRF') || hay.includes('XFR') || hay.includes('TRANS')) return 'Transfer';
            if (hay.includes('ADJ') || hay.includes('STK') || hay.includes('COUNT') || hay.includes('WAST')) {
              return 'Adjustment';
            }
            return qty < 0 ? 'Sale' : 'Adjustment';
          };

          let runningBalance = currentStock;
          for (const row of movRes.recordset || []) {
            const changeQty = Number(row.changeQty || 0);
            const hasStoredBal = row.balanceAfter !== null && row.balanceAfter !== undefined && Number.isFinite(Number(row.balanceAfter));
            const balanceAfter = hasStoredBal ? Number(row.balanceAfter) : Number(runningBalance.toFixed(2));
            if (!hasStoredBal) {
              runningBalance -= changeQty;
            }
            const ref = String(row.reference || '').trim();
            const user = String(row.userName || '').trim();
            const typeLabel = mapMovementType(row.rawTypeId, String(row.rawTypeCode || ''), String(row.rawTypeDesc || ''), changeQty);
            movements.push({
              id: String(row.id || `${row.dateTime}-${movements.length}`),
              dateTime: String(row.dateTime || ''),
              type: typeLabel,
              changeQty: Number(changeQty.toFixed(2)),
              balanceAfter: Number(balanceAfter.toFixed(2)),
              reference: ref || (row.rawTypeDesc ? String(row.rawTypeDesc).trim() : typeLabel),
              user: user || 'POS System',
            });
          }
        } catch (movErr) {
          console.warn('[pos/inventory/details] StockTransaction movement audit warning:', (movErr as any)?.message);
        }
      }

      // Round multi-horizon totals cleanly
      multiHorizon.sales7d = Number(multiHorizon.sales7d.toFixed(2));
      multiHorizon.sales14d = Number(multiHorizon.sales14d.toFixed(2));
      multiHorizon.sales30d = Number(multiHorizon.sales30d.toFixed(2));
      multiHorizon.sales60d = Number(multiHorizon.sales60d.toFixed(2));
      multiHorizon.sales90d = Number(multiHorizon.sales90d.toFixed(2));
      multiHorizon.sales180d = Number(multiHorizon.sales180d.toFixed(2));

      res.json({
        movements,
        dailyTrend,
        dayOfWeekBreakdown,
        multiHorizon,
        peakDay,
        totalQtySoldPeriod: Number(totalQtySoldPeriod.toFixed(2)),
        totalRevenuePeriod: Number(totalRevenuePeriod.toFixed(2)),
        salesHistory: {
          weekly: dailyTrend.map((d) => ({ period: d.date, qtySold: d.qtySold, revenue: d.revenue })),
          monthly: Array.from(monthlyMap.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([period, v]) => ({ period, qtySold: Number(v.qtySold.toFixed(2)), revenue: Number(v.revenue.toFixed(2)) })),
          yearly: Array.from(yearlyMap.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([period, v]) => ({ period, qtySold: Number(v.qtySold.toFixed(2)), revenue: Number(v.revenue.toFixed(2)) })),
        },
        period: periodRaw,
        startDate: startDateStr,
        endDate: endDateStr,
        dataSource,
        isLive: true,
        offlineCached: false,
      });
    } catch (err: any) {
      res.json({
        movements: [],
        dailyTrend: [],
        dayOfWeekBreakdown: [],
        multiHorizon: {
          sales7d: 0,
          sales14d: 0,
          sales30d: 0,
          sales60d: 0,
          sales90d: 0,
          sales180d: 0,
          weekendSharePct: 0,
        },
        peakDay: null,
        totalQtySoldPeriod: 0,
        totalRevenuePeriod: 0,
        salesHistory: { weekly: [], monthly: [], yearly: [] },
        isLive: false,
        offlineCached: true,
        error: err?.message,
      });
    }
  });

  router.get('/inventory/stock-suggestions', async (req: Request, res: Response) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({ items: [], isLive: false, offlineCached: true });
      return;
    }
    try {
      const siCols = await getTableColumns(activePool, 'StockItems');
      const sivCols = await getTableColumns(activePool, 'StockItemsValue');
      const locCols = await getTableColumns(activePool, 'StockItemsbyLocation');
      const altCols = await getTableColumns(activePool, 'AlternateCode');

      const siId = pickColumn(siCols, ['ID', 'StockItemID', 'ProductID']) || 'ID';
      const siCode = pickColumn(siCols, ['Code', 'StockItemCode', 'StockCode', 'ItemCode']) || siId;
      const siScan = pickColumn(siCols, ['DefaultEAN', 'ScanCode', 'Barcode', 'MainScanCode']);
      const siDesc = pickColumn(siCols, ['Description', 'LongDescription', 'Name']) || siCode;
      const siSell = pickColumn(siCols, ['SellPrice1', 'SellingPrice', 'Price1']);
      const siCost = pickColumn(siCols, ['LstCst', 'AvgCst', 'LastCost', 'AverageCost', 'CostPrice']);
      const siStk = pickColumn(siCols, ['StkLevel', 'StockLevel']);
      const siDisc = pickColumn(siCols, ['Discontinue', 'Discontinued', 'Inactive']);

      const productIdParam = req.query.productId ? String(req.query.productId) : '';
      const searchParam = String(req.query.search || '').trim().replace(/^\*/, '');

      const hasAlt = altCols.has('StockItemID') && altCols.has('Code');
      const request = activePool.request();
      let whereClause = siDisc ? `ISNULL(si.[${siDisc}], 0) = 0 AND si.[${siId}] > 1` : '1=1';
      if (productIdParam) {
        request.input('pid', sql.NVarChar(64), productIdParam);
        whereClause = `CAST(si.[${siId}] AS NVARCHAR(64)) = @pid`;
      } else if (searchParam) {
        request.input('q', sql.NVarChar(128), `%${searchParam}%`);
        const searchConds = [
          `si.[${siDesc}] LIKE @q`,
          `CAST(si.[${siCode}] AS NVARCHAR(64)) LIKE @q`,
          ...(siScan ? [`CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64)) LIKE @q`] : []),
          ...(hasAlt
            ? [`EXISTS (SELECT 1 FROM [AlternateCode] ac2 WHERE ac2.[StockItemID] = si.[${siId}] AND CAST(ac2.[Code] AS NVARCHAR(64)) LIKE @q)`]
            : []),
        ];
        whereClause = `${siDisc ? `ISNULL(si.[${siDisc}], 0) = 0 AND ` : ''}(${searchConds.join(' OR ')})`;
      }

      const priceJoin =
        sivCols.has('StockItemID') && sivCols.has('Value')
          ? `LEFT JOIN (
               SELECT [StockItemID] AS _sid,
                      MAX(CASE WHEN [Type] = 1 AND [Level] = 1 THEN [Value] END) AS sellPrice1
               FROM [StockItemsValue]
               GROUP BY [StockItemID]
             ) pr ON pr._sid = si.[${siId}]`
          : '';

      const locJoin =
        locCols.has('StockItemID') && locCols.has('StkLevel')
          ? `LEFT JOIN (
               SELECT [StockItemID] AS _sid, SUM(ISNULL([StkLevel], 0)) AS currentStock
               FROM [StockItemsbyLocation]
               GROUP BY [StockItemID]
             ) loc ON loc._sid = si.[${siId}]`
          : '';

      const altJoin = hasAlt
        ? `LEFT JOIN (
             SELECT [StockItemID] AS _sid,
                    MAX(CASE WHEN ISNULL([DefaultCode], 0) = 1 THEN CAST([Code] AS NVARCHAR(64)) END) AS primaryScan,
                    MAX(CAST([Code] AS NVARCHAR(64))) AS anyScan
             FROM [AlternateCode]
             GROUP BY [StockItemID]
           ) ac ON ac._sid = si.[${siId}]`
        : '';

      const scanExpr = altJoin
        ? `COALESCE(NULLIF(CAST(ISNULL(ac.primaryScan, '') AS NVARCHAR(64)), ''), NULLIF(CAST(ISNULL(ac.anyScan, '') AS NVARCHAR(64)), ''), ${
            siScan ? `CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64))` : `''`
          })`
        : siScan
          ? `CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64))`
          : `''`;

      const sellExpr = siSell
        ? `ISNULL(si.[${siSell}], 0)`
        : priceJoin
          ? `ISNULL(pr.sellPrice1, 0)`
          : '0';

      const stockExpr = locJoin
        ? `COALESCE(loc.currentStock, ${siStk ? `si.[${siStk}]` : '0'}, 0)`
        : siStk
          ? `ISNULL(si.[${siStk}], 0)`
          : '0';

      const result = await request.query(`
        SELECT TOP 80
          si.[${siId}] AS productId,
          CAST(si.[${siCode}] AS NVARCHAR(64)) AS itemCode,
          ${scanExpr} AS scanCode,
          CAST(ISNULL(si.[${siDesc}], '') AS NVARCHAR(255)) AS longDescription,
          ${sellExpr} AS sellingPrice,
          ${siCost ? `ISNULL(si.[${siCost}], 0)` : '0'} AS costPrice,
          ${stockExpr} AS currentStock
        FROM [StockItems] si
        ${priceJoin}
        ${locJoin}
        ${altJoin}
        WHERE ${whereClause}
        ORDER BY si.[${siDesc}]
      `);

      res.json({ items: result.recordset || [], isLive: true, offlineCached: false });
    } catch (err: any) {
      res.json({ items: [], isLive: false, offlineCached: true, error: err?.message });
    }
  });

  router.get('/barcode-lookup', async (req: Request, res: Response) => {
    const code = String(req.query.barcode || req.query.code || '').trim();
    if (!code) {
      res.json({ found: false, item: null });
      return;
    }
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({ found: false, item: null, offlineCached: true });
      return;
    }
    try {
      const siCols = await getTableColumns(activePool, 'StockItems');
      const sivCols = await getTableColumns(activePool, 'StockItemsValue');
      const locCols = await getTableColumns(activePool, 'StockItemsbyLocation');
      const altCols = await getTableColumns(activePool, 'AlternateCode');

      const siId = pickColumn(siCols, ['ID', 'StockItemID', 'ProductID']) || 'ID';
      const siCode = pickColumn(siCols, ['Code', 'StockItemCode', 'StockCode', 'ItemCode']) || siId;
      const siScan = pickColumn(siCols, ['DefaultEAN', 'ScanCode', 'Barcode', 'MainScanCode']);
      const siDesc = pickColumn(siCols, ['Description', 'LongDescription', 'Name']) || siCode;
      const siSell = pickColumn(siCols, ['SellPrice1', 'SellingPrice', 'Price1']);
      const siCost = pickColumn(siCols, ['LstCst', 'AvgCst', 'LastCost', 'AverageCost', 'CostPrice']);
      const siStk = pickColumn(siCols, ['StkLevel', 'StockLevel']);

      const hasAlt = altCols.has('StockItemID') && altCols.has('Code');

      const priceJoin =
        sivCols.has('StockItemID') && sivCols.has('Value')
          ? `LEFT JOIN (
               SELECT [StockItemID] AS _sid,
                      MAX(CASE WHEN [Type] = 1 AND [Level] = 1 THEN [Value] END) AS sellPrice1
               FROM [StockItemsValue]
               GROUP BY [StockItemID]
             ) pr ON pr._sid = si.[${siId}]`
          : '';

      const locJoin =
        locCols.has('StockItemID') && locCols.has('StkLevel')
          ? `LEFT JOIN (
               SELECT [StockItemID] AS _sid, SUM(ISNULL([StkLevel], 0)) AS currentStock
               FROM [StockItemsbyLocation]
               GROUP BY [StockItemID]
             ) loc ON loc._sid = si.[${siId}]`
          : '';

      const altJoin = hasAlt
        ? `LEFT JOIN (
             SELECT [StockItemID] AS _sid,
                    MAX(CASE WHEN ISNULL([DefaultCode], 0) = 1 THEN CAST([Code] AS NVARCHAR(64)) END) AS primaryScan,
                    MAX(CAST([Code] AS NVARCHAR(64))) AS anyScan
             FROM [AlternateCode]
             GROUP BY [StockItemID]
           ) ac ON ac._sid = si.[${siId}]`
        : '';

      const scanExpr = altJoin
        ? `COALESCE(NULLIF(CAST(ISNULL(ac.primaryScan, '') AS NVARCHAR(64)), ''), NULLIF(CAST(ISNULL(ac.anyScan, '') AS NVARCHAR(64)), ''), ${
            siScan ? `CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64))` : `''`
          })`
        : siScan
          ? `CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64))`
          : `''`;

      const sellExpr = siSell
        ? `ISNULL(si.[${siSell}], 0)`
        : priceJoin
          ? `ISNULL(pr.sellPrice1, 0)`
          : '0';

      const stockExpr = locJoin
        ? `COALESCE(loc.currentStock, ${siStk ? `si.[${siStk}]` : '0'}, 0)`
        : siStk
          ? `ISNULL(si.[${siStk}], 0)`
          : '0';

      const whereConds = [
        `CAST(si.[${siCode}] AS NVARCHAR(64)) = @code`,
        ...(siScan ? [`CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64)) = @code`] : []),
        ...(hasAlt
          ? [`EXISTS (SELECT 1 FROM [AlternateCode] ac2 WHERE ac2.[StockItemID] = si.[${siId}] AND CAST(ac2.[Code] AS NVARCHAR(64)) = @code)`]
          : []),
      ];

      const result = await activePool
        .request()
        .input('code', sql.NVarChar(64), code)
        .query(`
          SELECT TOP 1
            si.[${siId}] AS productId,
            CAST(si.[${siCode}] AS NVARCHAR(64)) AS itemCode,
            ${scanExpr} AS scanCode,
            CAST(ISNULL(si.[${siDesc}], '') AS NVARCHAR(255)) AS longDescription,
            ${sellExpr} AS sellingPrice,
            ${siCost ? `ISNULL(si.[${siCost}], 0)` : '0'} AS costPrice,
            ${stockExpr} AS currentStock
          FROM [StockItems] si
          ${priceJoin}
          ${locJoin}
          ${altJoin}
          WHERE ${whereConds.join(' OR ')}
        `);

      const match = result.recordset?.[0] || null;
      res.json({ found: Boolean(match), item: match, isLive: true });
    } catch (err: any) {
      res.json({ found: false, item: null, error: err?.message });
    }
  });

  // 6. Sales History
  const handleSalesQuery = async (req: Request, res: Response) => {
    const activePool = await getActivePool();
    const today = formatSqlDateOnly(new Date());
    const startDate =
      typeof req.query.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.startDate)
        ? req.query.startDate
        : today;
    const endDate =
      typeof req.query.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.endDate)
        ? req.query.endDate
        : startDate;

    if (!activePool) {
      res.json({
        summary: {
          totalSales: 0,
          totalTransactions: 0,
          totalItems: 0,
          avgTicket: 0,
          gstTotal: 0,
        },
        storeInfo: { name: 'Kwik Stop', address: '', phone: '', abn: '', terminal: 'Register 1' },
        transactions: [],
        isLive: false,
        offlineCached: true,
      });
      return;
    }

    try {
      const txCols = await getTableColumns(activePool, 'Transactions');
      const lineCols = await getTableColumns(activePool, 'TransactionsLine');
      const ttCols = await getTableColumns(activePool, 'TransactionType');
      const stockCols = await getTableColumns(activePool, 'StockItems');
      const clerkCols = await getTableColumns(activePool, 'Clerk');
      const lookupCols = await getTableColumns(activePool, 'TransactionsLineTextLookup');

      const txIdCol = pickColumn(txCols, ['ID', 'TransactionID', 'SaleID']) || 'ID';
      const txReceiptCol = pickColumn(txCols, ['Cons', 'ReceiptNumber', 'ReceiptNo', 'ID']) || txIdCol;
      const txDateCol = pickColumn(txCols, ['Date', 'TransactionDate', 'DateTime', 'TransDate']) || 'Date';
      const txTotalCol = pickColumn(txCols, ['Total', 'GrossTotal', 'TotalAmount']);
      const txGstCol = pickColumn(txCols, ['Tax', 'GST', 'TaxTotal']);
      const txClerkCol = pickColumn(txCols, ['ClerkID', 'Clerk', 'CashierID']);
      const txVoidCol = pickColumn(txCols, ['Void', 'IsVoid', 'Voided']);
      const txPosCol = pickColumn(txCols, ['POS', 'TerminalID']);

      const lTxCol = pickColumn(lineCols, ['TransactionID', 'SaleID']) || 'TransactionID';
      const lTypeCol = pickColumn(lineCols, ['TransactionTypeID']) || 'TransactionTypeID';
      const lStockCol = pickColumn(lineCols, ['StockItemID', 'ProductID', 'ItemID']) || 'StockItemID';
      const lQtyCol = pickColumn(lineCols, ['ItemQuantity', 'Quantity', 'Qty']) || 'ItemQuantity';
      const lAmtCol = pickColumn(lineCols, ['Amount', 'LineTotal', 'Total', 'SellPrice']) || 'Amount';
      const lVatCol = pickColumn(lineCols, ['VatAmount', 'Tax', 'GST']);
      const lDiscCol = pickColumn(lineCols, ['DiscountedAmount', 'Discount']);
      const lClerkCol = pickColumn(lineCols, ['ClerkID', 'Clerk', 'CashierID']);
      const lLookupCol = pickColumn(lineCols, ['TransactionLineTextLookupID']);
      const lTextCol = pickColumn(lineCols, ['Text', 'Description']);
      const lCodeCol = pickColumn(lineCols, ['Code']);

      const cIdCol = pickColumn(clerkCols, ['ID', 'ClerkID']) || 'ID';
      const cNameCol = pickColumn(clerkCols, ['Name', 'ClerkName', 'Description']) || 'Name';

      const sIdCol = pickColumn(stockCols, ['ID', 'StockItemID', 'ProductID']) || 'ID';
      const sDescCol = pickColumn(stockCols, ['Description', 'LongDescription', 'Name']) || 'Description';
      const sCodeCol = pickColumn(stockCols, ['Code', 'StockCode', 'ItemCode']) || sIdCol;

      const hasTransactionType = ttCols.size > 0 && lineCols.has(lTypeCol);
      const hasLookup = lookupCols.size > 0 && Boolean(lLookupCol);
      // IdealPOS TransactionsLine.Amount is already GST-inclusive
      const lineGrossExpr = `ISNULL(l.[${lAmtCol}], 0)`;

      const voidFilter = txVoidCol ? `AND ISNULL(t.[${txVoidCol}], 0) = 0` : '';

      let rawRows: any[] = [];
      if (txTotalCol) {
        const clerkJoin =
          clerkCols.size > 0 && txClerkCol
            ? `LEFT JOIN [Clerk] c ON c.[${cIdCol}] = t.[${txClerkCol}]`
            : '';
        const txRes = await activePool
          .request()
          .input('sDate', sql.Date, startDate)
          .input('eDate', sql.Date, endDate)
          .query(`
            SELECT TOP 500
              t.[${txIdCol}] AS id,
              CAST(t.[${txReceiptCol}] AS NVARCHAR(64)) AS receiptNo,
              t.[${txDateCol}] AS dateTime,
              ${txPosCol ? `CAST(ISNULL(t.[${txPosCol}], 1) AS NVARCHAR(32))` : `'1'`} AS terminal,
              ${clerkJoin ? `ISNULL(c.[${cNameCol}], 'Cashier')` : `'Cashier'`} AS cashier,
              'EFTPOS' AS tenderType,
              ISNULL(t.[${txTotalCol}], 0) AS total,
              ${txGstCol ? `ISNULL(t.[${txGstCol}], 0)` : '0'} AS gst,
              0 AS discount,
              ISNULL(t.[${txTotalCol}], 0) AS tendered,
              ${txVoidCol ? `ISNULL(t.[${txVoidCol}], 0)` : '0'} AS isVoidSale
            FROM [Transactions] t
            ${clerkJoin}
            WHERE CAST(t.[${txDateCol}] AS DATE) BETWEEN @sDate AND @eDate
            ORDER BY t.[${txDateCol}] DESC
          `);
        rawRows = txRes.recordset || [];
      } else {
        // Standard IdealPOS schema: aggregate transaction totals, GST, clerk, and tender from TransactionsLine
        const txRes = await activePool
          .request()
          .input('sDate', sql.Date, startDate)
          .input('eDate', sql.Date, endDate)
          .query(`
            SELECT TOP 500
              t.[${txIdCol}] AS id,
              CAST(ISNULL(t.[${txReceiptCol}], t.[${txIdCol}]) AS NVARCHAR(64)) AS receiptNo,
              t.[${txDateCol}] AS dateTime,
              ${txPosCol ? `CAST(ISNULL(t.[${txPosCol}], 1) AS NVARCHAR(32))` : `'1'`} AS terminal,
              ISNULL(MAX(c.[${cNameCol}]), 'Cashier') AS cashier,
              ISNULL(
                MAX(${
                  hasTransactionType && hasLookup
                    ? `CASE WHEN tt.[Code] IN ('T1', 'T2', 'T3', 'T4', 'T5') AND ISNULL(l.[${lAmtCol}], 0) <> 0 THEN ISNULL(lk.[Description], tt.[Code]) END`
                    : `NULL`
                }),
                'EFTPOS'
              ) AS tenderType,
              SUM(${
                hasTransactionType
                  ? `CASE WHEN tt.[Code] IN ('SI', 'RSI', 'DIS') THEN ${lineGrossExpr} ELSE 0 END`
                  : lineGrossExpr
              }) AS total,
              SUM(${
                hasTransactionType && lVatCol
                  ? `CASE WHEN tt.[Code] IN ('SI', 'RSI', 'DIS') THEN ISNULL(l.[${lVatCol}], 0) ELSE 0 END`
                  : lVatCol
                    ? `ISNULL(l.[${lVatCol}], 0)`
                    : '0'
              }) AS gst,
              SUM(${
                hasTransactionType
                  ? `CASE WHEN tt.[Code] = 'DIS' THEN ABS(ISNULL(l.[${lAmtCol}], 0)) ELSE 0 END`
                  : '0'
              }) AS discount,
              SUM(${
                hasTransactionType
                  ? `CASE WHEN tt.[Code] IN ('T1', 'T2', 'T3', 'T4', 'T5') THEN ABS(ISNULL(l.[${lAmtCol}], 0)) ELSE 0 END`
                  : lineGrossExpr
              }) AS tendered,
              MAX(${
                hasTransactionType
                  ? `CASE WHEN tt.[Code] IN ('VSI', 'VRSI') THEN 1 ELSE 0 END`
                  : '0'
              }) AS hasVoidLine,
              SUM(${
                hasTransactionType
                  ? `CASE WHEN tt.[Code] IN ('SI', 'RSI') THEN 1 ELSE 0 END`
                  : '1'
              }) AS saleLineCount
            FROM [Transactions] t
            INNER JOIN [TransactionsLine] l ON l.[${lTxCol}] = t.[${txIdCol}]
            ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${lTypeCol}]` : ''}
            ${
              clerkCols.size > 0 && (lClerkCol || txClerkCol)
                ? `LEFT JOIN [Clerk] c ON c.[${cIdCol}] = ${
                    lClerkCol && txClerkCol
                      ? `COALESCE(NULLIF(l.[${lClerkCol}], 0), NULLIF(t.[${txClerkCol}], 0))`
                      : lClerkCol
                        ? `l.[${lClerkCol}]`
                        : `t.[${txClerkCol}]`
                  }`
                : ''
            }
            ${hasLookup ? `LEFT JOIN [TransactionsLineTextLookup] lk ON lk.[ID] = l.[${lLookupCol}]` : ''}
            WHERE CAST(t.[${txDateCol}] AS DATE) BETWEEN @sDate AND @eDate
              ${voidFilter}
            GROUP BY t.[${txIdCol}], t.[${txReceiptCol}], t.[${txDateCol}]${txPosCol ? `, t.[${txPosCol}]` : ''}
            HAVING SUM(${
              hasTransactionType
                ? `CASE WHEN tt.[Code] IN ('SI', 'RSI', 'VSI', 'VRSI') THEN 1 ELSE 0 END`
                : '1'
            }) > 0
            ORDER BY t.[${txDateCol}] DESC
          `);
        rawRows = (txRes.recordset || []).map((r: any) => ({
          ...r,
          isVoidSale: Boolean(r.hasVoidLine) && Number(r.saleLineCount || 0) === 0,
        }));
      }

      const lineItemsByTx = new Map<string, any[]>();
      if (rawRows.length > 0 && lineCols.size > 0) {
        try {
          const lineRes = await activePool
            .request()
            .input('sDate', sql.Date, startDate)
            .input('eDate', sql.Date, endDate)
            .query(`
              SELECT TOP 3000
                l.[${lTxCol}] AS txId,
                CAST(COALESCE(si.[${sCodeCol}], ${lCodeCol ? `NULLIF(l.[${lCodeCol}], '')` : 'NULL'}, CAST(l.[${lStockCol}] AS NVARCHAR(64))) AS NVARCHAR(64)) AS code,
                CAST(COALESCE(NULLIF(si.[${sDescCol}], ''), ${hasLookup ? `NULLIF(lk.[Description], '')` : 'NULL'}, ${lTextCol ? `NULLIF(l.[${lTextCol}], '')` : 'NULL'}, CASE WHEN tt.[Code] = 'DIS' THEN 'Discount' ELSE 'Item' END) AS NVARCHAR(255)) AS description,
                ISNULL(l.[${lQtyCol}], 1) AS qty,
                ${lineGrossExpr} AS lineTotal
              FROM [TransactionsLine] l
              INNER JOIN [Transactions] t ON t.[${txIdCol}] = l.[${lTxCol}]
              ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${lTypeCol}]` : ''}
              LEFT JOIN [StockItems] si ON si.[${sIdCol}] = l.[${lStockCol}]
              ${hasLookup ? `LEFT JOIN [TransactionsLineTextLookup] lk ON lk.[ID] = l.[${lLookupCol}]` : ''}
              WHERE CAST(t.[${txDateCol}] AS DATE) BETWEEN @sDate AND @eDate
                ${hasTransactionType ? `AND tt.[Code] IN ('SI', 'RSI', 'DIS', 'VSI', 'VRSI')` : ''}
              ORDER BY t.[${txDateCol}] DESC, l.[Line]
            `);
          for (const lr of lineRes.recordset || []) {
            const key = String(lr.txId);
            const qty = Number(lr.qty || 1);
            const total = Number(lr.lineTotal || 0);
            const unitPrice = Math.abs(qty) > 0 ? Math.round((total / qty) * 100) / 100 : total;
            const arr = lineItemsByTx.get(key) || [];
            arr.push({
              code: String(lr.code || ''),
              description: String(lr.description || 'Item'),
              qty,
              unitPrice,
              total: Math.round(total * 100) / 100,
            });
            lineItemsByTx.set(key, arr);
          }
        } catch {
          // Ignore line detail fallback errors
        }
      }

      const transactions = rawRows.map((r: any) => {
        const items = lineItemsByTx.get(String(r.id)) || [];
        const total = Math.round(Number(r.total || 0) * 100) / 100;
        const gst = Math.round(Number(r.gst || 0) * 100) / 100;
        const tendered = Math.round(Number(r.tendered || total) * 100) / 100;
        const trueDate = r.dateTime ? sqlLocalDateTimeToDate(r.dateTime) : null;
        return {
          id: String(r.id),
          receiptNo: String(r.receiptNo || r.id),
          dateTime: trueDate ? trueDate.toISOString() : new Date().toISOString(),
          cashier: String(r.cashier || 'Cashier'),
          tenderType: String(r.tenderType || 'EFTPOS'),
          subtotal: Math.round((total - gst) * 100) / 100,
          discount: Math.round(Number(r.discount || 0) * 100) / 100,
          gst,
          total,
          tendered,
          change: Math.max(0, Math.round((tendered - total) * 100) / 100),
          items,
          isVoidSale: Boolean(r.isVoidSale),
          status: r.isVoidSale ? 'Void' : 'Completed',
        };
      });

      const activeTxns = transactions.filter((t: any) => !t.isVoidSale);
      const totalSales = activeTxns.reduce((s: number, t: any) => s + t.total, 0);
      const gstTotal = activeTxns.reduce((s: number, t: any) => s + t.gst, 0);
      const totalItems = activeTxns.reduce(
        (s: number, t: any) => s + (Array.isArray(t.items) ? t.items.length : 0),
        0
      );

      res.json({
        summary: {
          totalSales: Math.round(totalSales * 100) / 100,
          totalTransactions: activeTxns.length,
          totalItems,
          avgTicket:
            activeTxns.length > 0
              ? Math.round((totalSales / activeTxns.length) * 100) / 100
              : 0,
          gstTotal: Math.round(gstTotal * 100) / 100,
        },
        storeInfo: {
          name: 'IdealPOS Live Store',
          address: '',
          phone: '',
          abn: '',
          terminal: rawRows[0]?.terminal ? `POS ${rawRows[0].terminal}` : 'Register 1',
        },
        transactions,
        isLive: true,
        activeDate: startDate,
      });
    } catch (err: any) {
      res.json({
        summary: { totalSales: 0, totalTransactions: 0, totalItems: 0, avgTicket: 0, gstTotal: 0 },
        storeInfo: { name: 'Kwik Stop', address: '', phone: '', abn: '', terminal: 'Register 1' },
        transactions: [],
        isLive: false,
        error: err?.message,
      });
    }
  };

  router.get('/sales/today', handleSalesQuery);
  router.get('/pos/sales-history', handleSalesQuery);

  // 7. Suppliers, Catalog, & Order Engine Recommendations
  const loadIdealPosSuppliers = async (activePool: any) => {
    const cols = await getTableColumns(activePool, 'Creditor');
    const idCol = pickColumn(cols, ['ID', 'CreditorID', 'SupplierID']) || 'ID';
    const nameCol = pickColumn(cols, ['Name', 'CompanyName', 'SupplierName']) || 'Name';
    const codeCol = pickColumn(cols, ['Code', 'CreditorCode', 'AccountCode']);
    const delCol = pickColumn(cols, ['Deleted']);

    const siCols = await getTableColumns(activePool, 'StockItems');
    const siId = pickColumn(siCols, ['ID', 'StockItemID', 'ProductID']) || 'ID';
    const siSup = pickColumn(siCols, ['CreditorID', 'SupplierID', 'MainSupplier']);
    const siDisc = pickColumn(siCols, ['Discontinue', 'Discontinued', 'Inactive']);
    const cscCols = await getTableColumns(activePool, 'CreditorStockCodes');
    const hasCsc = cscCols.has('CreditorID') && cscCols.has('StockItemID');

    const countJoin = siSup
      ? `LEFT JOIN (
           SELECT _supId, COUNT(DISTINCT _pid) AS productCount
           FROM (
             SELECT si.[${siSup}] AS _supId, si.[${siId}] AS _pid
             FROM [StockItems] si WITH (NOLOCK)
             WHERE si.[${siSup}] IS NOT NULL
               ${siDisc ? `AND COALESCE(si.[${siDisc}], 0) = 0` : ''}
               AND si.[${siId}] > 1
             ${
               hasCsc
                 ? `UNION
                    SELECT csc.[CreditorID] AS _supId, csc.[StockItemID] AS _pid
                    FROM [CreditorStockCodes] csc WITH (NOLOCK)
                    INNER JOIN [StockItems] si2 WITH (NOLOCK) ON si2.[${siId}] = csc.[StockItemID]
                    WHERE csc.[CreditorID] IS NOT NULL
                      ${siDisc ? `AND COALESCE(si2.[${siDisc}], 0) = 0` : ''}
                      AND si2.[${siId}] > 1`
                 : ''
             }
           ) linked
           GROUP BY _supId
         ) pc ON pc._supId = c.[${idCol}]`
      : '';

    const result = await activePool.request().query(`
      SELECT
        CAST(c.[${idCol}] AS NVARCHAR(64)) AS id,
        CAST(c.[${idCol}] AS NVARCHAR(64)) AS supplierId,
        CAST(c.[${nameCol}] AS NVARCHAR(255)) AS name,
        ${codeCol ? `CAST(ISNULL(c.[${codeCol}], '') AS NVARCHAR(64))` : `''`} AS code,
        CAST(c.[${idCol}] AS NVARCHAR(64)) AS SupplierID,
        CAST(c.[${nameCol}] AS NVARCHAR(255)) AS SupplierName,
        ${codeCol ? `CAST(ISNULL(c.[${codeCol}], '') AS NVARCHAR(64))` : `''`} AS SupplierCode,
        ${countJoin ? `ISNULL(pc.productCount, 0)` : '0'} AS productCount
      FROM [Creditor] c WITH (NOLOCK)
      ${countJoin}
      ${delCol ? `WHERE ISNULL(c.[${delCol}], 0) = 0` : ''}
      ORDER BY c.[${nameCol}] ASC
    `);

    return (result.recordset || []).map((row: any) => {
      const starredSet = getStarredIdsForSupplier(serverState.starredProductsBySupplier, [
        row.id,
        row.code,
        row.name,
      ]);
      return {
        ...row,
        starredCount: starredSet.size,
      };
    });
  };

  router.get('/suppliers', async (_req: Request, res: Response) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({ suppliers: [], offlineCached: true });
      return;
    }
    try {
      const suppliers = await loadIdealPosSuppliers(activePool);
      res.json({ suppliers, isLive: true });
    } catch (err: any) {
      res.json({ suppliers: [], error: err?.message });
    }
  });

  router.get('/suppliers/configured', async (_req: Request, res: Response) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({ suppliers: [], offlineCached: true });
      return;
    }
    try {
      const suppliers = await loadIdealPosSuppliers(activePool);
      res.json({ suppliers, isLive: true });
    } catch (err: any) {
      res.json({ suppliers: [], error: err?.message });
    }
  });

  const buildStockItemsDescriptionExpr = (
    siCols: Set<string>,
    siDescCol: string,
    alias = 'si'
  ): string => {
    const parts: string[] = [];
    if (siCols.has('Description3')) {
      parts.push(`NULLIF(LTRIM(RTRIM(CAST(${alias}.[Description3] AS NVARCHAR(255)))), N'')`);
    }
    if (siCols.has('Description2')) {
      parts.push(`NULLIF(LTRIM(RTRIM(CAST(${alias}.[Description2] AS NVARCHAR(255)))), N'')`);
    }
    parts.push(`NULLIF(LTRIM(RTRIM(CAST(${alias}.[${siDescCol}] AS NVARCHAR(255)))), N'')`);
    return `COALESCE(${parts.join(', ')}, CAST(${alias}.[${siDescCol}] AS NVARCHAR(255)), N'')`;
  };

  const resolveIdealPosCreditor = async (activePool: any, supKey: string) => {
    const cCols = await getTableColumns(activePool, 'Creditor');
    const cId = pickColumn(cCols, ['ID', 'CreditorID', 'SupplierID']) || 'ID';
    const cName = pickColumn(cCols, ['Name', 'CompanyName', 'SupplierName']) || 'Name';
    const cCode = pickColumn(cCols, ['Code', 'CreditorCode', 'AccountCode']);
    const delCol = pickColumn(cCols, ['Deleted']);

    const whereParts = [
      `CAST([${cId}] AS NVARCHAR(64)) = @supKey`,
      `LOWER(CAST([${cName}] AS NVARCHAR(255))) = LOWER(@supKey)`,
    ];
    if (cCode) {
      whereParts.push(`LOWER(CAST(ISNULL([${cCode}], '') AS NVARCHAR(64))) = LOWER(@supKey)`);
    }

    const r = await activePool
      .request()
      .input('supKey', sql.NVarChar(255), supKey)
      .query(`
        SELECT TOP 1
          [${cId}] AS numericId,
          CAST([${cId}] AS NVARCHAR(64)) AS id,
          CAST([${nameColPlaceholder(cName)}] AS NVARCHAR(255)) AS name,
          ${cCode ? `CAST(ISNULL([${cCode}], '') AS NVARCHAR(64))` : `''`} AS code
        FROM [Creditor] WITH (NOLOCK)
        WHERE (${whereParts.join(' OR ')})
          ${delCol ? `AND ISNULL([${delCol}], 0) = 0` : ''}
      `);
    return r.recordset?.[0] || null;
  };

  function nameColPlaceholder(col: string) {
    return col;
  }

  router.get('/suppliers/:id/products', async (req: Request, res: Response) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({ products: [], offlineCached: true });
      return;
    }
    try {
      const includeAll = String(req.query.all || '').toLowerCase() === 'true';
      const supParam = String(req.params.id || '').trim();
      const matchedCreditor = supParam ? await resolveIdealPosCreditor(activePool, supParam) : null;

      const siCols = await getTableColumns(activePool, 'StockItems');
      const altCols = await getTableColumns(activePool, 'AlternateCode');
      const locCols = await getTableColumns(activePool, 'StockItemsbyLocation');
      const deptCols = await getTableColumns(activePool, 'Departments');
      const cscCols = await getTableColumns(activePool, 'CreditorStockCodes');
      const sivCols = await getTableColumns(activePool, 'StockItemsValue');

      const siId = pickColumn(siCols, ['ID', 'StockItemID', 'ProductID']) || 'ID';
      const siCode = pickColumn(siCols, ['Code', 'StockItemCode', 'StockCode', 'ItemCode']) || siId;
      const siScan = pickColumn(siCols, ['DefaultEAN', 'ScanCode', 'Barcode']);
      const siDesc = pickColumn(siCols, ['Description', 'LongDescription', 'Name']) || siCode;
      const siCost = pickColumn(siCols, ['LstCst', 'AvgCst', 'LastCost', 'AverageCost', 'CostPrice']);
      const siStk = pickColumn(siCols, ['StkLevel', 'StockLevel']);
      const siMin = pickColumn(siCols, ['ReordLevel', 'RecomLevel', 'MinimumStock']);
      const siDept = pickColumn(siCols, ['DepartmentCode', 'Department', 'DepartmentID', 'DeptCode']);
      const siSup = pickColumn(siCols, ['CreditorID', 'SupplierID', 'MainSupplier']);
      const siDisc = pickColumn(siCols, ['Discontinue', 'Discontinued', 'Inactive']);

      const dId = pickColumn(deptCols, ['Code', 'DepartmentID', 'DepartmentCode', 'ID']) || 'Code';
      const dName = pickColumn(deptCols, ['Description', 'DepartmentName', 'Name']) || 'Description';

      const descExpr = buildStockItemsDescriptionExpr(siCols, siDesc, 'si');

      const hasLoc = locCols.has('StockItemID') && locCols.has('StkLevel');
      const locJoin = hasLoc
        ? `LEFT JOIN (
             SELECT StockItemID AS _sid, StkLevel, ${locCols.has('ReordLevel') ? 'ReordLevel' : '0 AS ReordLevel'}
             FROM (
               SELECT
                 [StockItemID],
                 ISNULL([StkLevel], 0) AS StkLevel,
                 ${locCols.has('ReordLevel') ? 'ISNULL([ReordLevel], 0) AS ReordLevel,' : ''}
                 ROW_NUMBER() OVER (
                   PARTITION BY [StockItemID]
                   ORDER BY CASE WHEN ${locCols.has('Location') ? '[Location] = 1' : '1=1'} THEN 0 ELSE 1 END ASC
                   ${locCols.has('Location') ? ', [Location] ASC' : ''}
                 ) AS rn
               FROM [StockItemsbyLocation] WITH (NOLOCK)
             ) x
             WHERE rn = 1
           ) loc ON loc._sid = si.[${siId}]`
        : '';

      const altJoin =
        altCols.has('StockItemID') && altCols.has('Code')
          ? `LEFT JOIN (
               SELECT [StockItemID] AS _sid,
                      MAX(CASE WHEN ISNULL([DefaultCode], 0) = 1 THEN CAST([Code] AS NVARCHAR(64)) END) AS primaryScan,
                      MAX(CAST([Code] AS NVARCHAR(64))) AS anyScan
               FROM [AlternateCode] WITH (NOLOCK)
               GROUP BY [StockItemID]
             ) ac ON ac._sid = si.[${siId}]`
          : '';

      const hasCsc = cscCols.has('StockItemID') && cscCols.has('CreditorID');
      const cscDefJoin = hasCsc
        ? `LEFT JOIN (
             SELECT StockItemID AS _sid, CreditorOrderCode
             FROM (
               SELECT
                 [StockItemID],
                 CAST(ISNULL([CreditorOrderCode], '') AS NVARCHAR(64)) AS CreditorOrderCode,
                 ROW_NUMBER() OVER (
                   PARTITION BY [StockItemID]
                   ORDER BY ISNULL([isDefault], 0) DESC, [ID] ASC
                 ) AS rn
               FROM [CreditorStockCodes] WITH (NOLOCK)
             ) cscx
             WHERE rn = 1
           ) cscDef ON cscDef._sid = si.[${siId}]`
        : '';

      const priceJoin =
        sivCols.has('StockItemID') && sivCols.has('Value')
          ? `LEFT JOIN (
               SELECT [StockItemID] AS _sid,
                      MAX(CASE WHEN [Type] = 1 AND [Level] = 1 THEN [Value] END) AS sellPrice1
               FROM [StockItemsValue] WITH (NOLOCK)
               GROUP BY [StockItemID]
             ) siv ON siv._sid = si.[${siId}]`
          : '';

      const deptJoin =
        deptCols.size > 0 && siDept
          ? `LEFT JOIN [Departments] d WITH (NOLOCK) ON d.[${dId}] = si.[${siDept}]`
          : '';

      const scanExpr = altJoin
        ? `COALESCE(NULLIF(CAST(ISNULL(ac.primaryScan, '') AS NVARCHAR(64)), ''), NULLIF(CAST(ISNULL(ac.anyScan, '') AS NVARCHAR(64)), ''), ${
            siScan ? `CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64))` : `CAST(si.[${siCode}] AS NVARCHAR(64))`
          })`
        : siScan
          ? `CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64))`
          : `CAST(si.[${siCode}] AS NVARCHAR(64))`;

      const stockExpr = hasLoc
        ? `COALESCE(loc.StkLevel, ${siStk ? `si.[${siStk}]` : '0'}, 0)`
        : siStk
          ? `ISNULL(si.[${siStk}], 0)`
          : '0';

      const minStockExpr = hasLoc
        ? `COALESCE(loc.ReordLevel, ${siMin ? `si.[${siMin}]` : '0'}, 0)`
        : siMin
          ? `ISNULL(si.[${siMin}], 0)`
          : '0';

      const whereClauses: string[] = [
        `si.[${siId}] > 1`,
        `ISNULL(si.[${siDesc}], '') NOT LIKE 'Deleted%'`,
        `CAST(ISNULL(si.[${siCode}], '') AS NVARCHAR(64)) NOT LIKE 'Deleted%'`,
      ];
      if (siDisc) {
        whereClauses.push(`COALESCE(si.[${siDisc}], 0) = 0`);
      }
      if (siDept) {
        whereClauses.push(`ISNULL(si.[${siDept}], 0) <> 10000`);
      }

      const request = activePool.request();
      if (!includeAll) {
        const creditorNumericId = matchedCreditor?.numericId ?? null;
        request.input('supIdStr', sql.NVarChar(64), matchedCreditor ? String(matchedCreditor.id) : supParam);
        const supMatchParts: string[] = [];
        if (siSup) {
          supMatchParts.push(`CAST(si.[${siSup}] AS NVARCHAR(64)) = @supIdStr`);
          if (creditorNumericId !== null) {
            request.input('credNumId', sql.Int, Number(creditorNumericId));
            supMatchParts.push(`si.[${siSup}] = @credNumId`);
          }
        }
        if (hasCsc) {
          supMatchParts.push(
            `EXISTS (
               SELECT 1 FROM [CreditorStockCodes] csc WITH (NOLOCK)
               WHERE csc.[StockItemID] = si.[${siId}]
                 AND (${
                   creditorNumericId !== null
                     ? `csc.[CreditorID] = @credNumId OR CAST(csc.[CreditorID] AS NVARCHAR(64)) = @supIdStr`
                     : `CAST(csc.[CreditorID] AS NVARCHAR(64)) = @supIdStr`
                 })
             )`
          );
        }
        if (supMatchParts.length > 0) {
          whereClauses.push(`(${supMatchParts.join(' OR ')})`);
        }
      }

      const result = await request.query(`
        SELECT TOP ${includeAll ? '2500' : '1500'}
          si.[${siId}] AS productId,
          CAST(si.[${siCode}] AS NVARCHAR(64)) AS stockCode,
          ${scanExpr} AS barcode,
          ${descExpr} AS rawDescription,
          ${siDept ? `si.[${siDept}]` : 'NULL'} AS departmentCode,
          ${deptJoin ? `ISNULL(d.[${dName}], 'Unassigned')` : `'Unassigned'`} AS departmentName,
          ${siCost ? `ISNULL(si.[${siCost}], 0)` : '0'} AS cost,
          ${priceJoin ? `ISNULL(siv.sellPrice1, 0)` : '0'} AS sellingPrice,
          ${stockExpr} AS currentStock,
          ${minStockExpr} AS minimumStock,
          ${cscDefJoin ? `NULLIF(cscDef.CreditorOrderCode, '')` : 'NULL'} AS creditorOrderCode
        FROM [StockItems] si WITH (NOLOCK)
        ${locJoin}
        ${altJoin}
        ${deptJoin}
        ${cscDefJoin}
        ${priceJoin}
        WHERE ${whereClauses.join(' AND ')}
        ORDER BY ${descExpr}
      `);

      const starredSet = getStarredIdsForSupplier(serverState.starredProductsBySupplier, [
        supParam,
        matchedCreditor?.id,
        matchedCreditor?.code,
        matchedCreditor?.name,
      ]);

      const products = (result.recordset || []).map((p: any) => {
        const pid = String(p.productId);
        const packInfo = getPackInfo(serverState.productPackSizes, pid);
        const rawDesc = String(p.rawDescription || p.stockCode || pid).trim();
        const description = getAliasDisplayName(serverState.productAliases, pid, rawDesc);
        return {
          productId: p.productId,
          stockCode: p.stockCode,
          barcode: p.barcode,
          description,
          originalDescription: rawDesc,
          department: p.departmentName || 'Unassigned',
          departmentName: p.departmentName || 'Unassigned',
          departmentCode: p.departmentCode ?? null,
          cost: Number(p.cost || 0),
          sellingPrice: Number(p.sellingPrice || 0),
          currentStock: Number(p.currentStock ?? 0),
          minimumStock: Number(p.minimumStock ?? 0),
          creditorOrderCode: p.creditorOrderCode || null,
          starred: starredSet.has(pid),
          photoUrl: serverState.productPhotos[pid] || null,
          minPackQty: packInfo.minPackQty,
          shelfLifeDays: packInfo.shelfLifeDays,
        };
      });

      res.json({ products, isLive: true });
    } catch (err: any) {
      res.json({ products: [], error: err?.message });
    }
  });

  router.post('/orders/recommend', async (req: Request, res: Response) => {
    const activePool = await getActivePool();
    const supplierIdParam = String(req.body?.supplierId || '').trim();
    const scheduleIndex = Number(req.body?.scheduleIndex) || 0;
    const stockOverrides = (req.body?.stockOverrides && typeof req.body.stockOverrides === 'object')
      ? req.body.stockOverrides
      : {};
    const useAI = Boolean(req.body?.useAI);
    const incomingItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const settings = normalizeOrderEngineSettings({
      ...serverState.orderEngineSettings,
      ...(req.body?.settings && typeof req.body.settings === 'object' ? req.body.settings : {}),
    });

    if (!activePool) {
      res.json({
        recommendations: [],
        coverageDays: [],
        isLive: false,
        offlineCached: true,
      });
      return;
    }

    try {
      const matchedCreditor = supplierIdParam
        ? await resolveIdealPosCreditor(activePool, supplierIdParam)
        : null;
      const supplierObj = matchedCreditor
        ? {
            id: matchedCreditor.id,
            SupplierID: matchedCreditor.id,
            name: matchedCreditor.name,
            SupplierName: matchedCreditor.name,
            code: matchedCreditor.code,
            SupplierCode: matchedCreditor.code,
          }
        : {
            id: supplierIdParam,
            SupplierID: supplierIdParam,
            name: supplierIdParam || 'Supplier',
            SupplierName: supplierIdParam || 'Supplier',
            code: '',
          };

      const rawCfg = resolveSupplierConfigFromMap(serverState.supplierConfigs, [
        supplierIdParam,
        matchedCreditor?.id,
        matchedCreditor?.code,
        matchedCreditor?.name,
      ]);
      const allSchedules = Array.isArray(rawCfg?.schedules) && rawCfg.schedules.length > 0
        ? rawCfg.schedules
        : [{ cutOffDay: 'Friday', cutOffTime: '10:00', deliveryDay: 'Monday', departments: [] }];
      const selectedSchedule = allSchedules[scheduleIndex] || allSchedules[0];
      const safetyMultiplier = Number(rawCfg?.safetyMultiplier) || 1.2;
      const coverageDays = computeReplenishmentCoverageDays(selectedSchedule, allSchedules);

      const siCols = await getTableColumns(activePool, 'StockItems');
      const locCols = await getTableColumns(activePool, 'StockItemsbyLocation');
      const altCols = await getTableColumns(activePool, 'AlternateCode');
      const deptCols = await getTableColumns(activePool, 'Departments');
      const stCols = await getTableColumns(activePool, 'StockTransaction');

      const siId = pickColumn(siCols, ['ID', 'StockItemID', 'ProductID']) || 'ID';
      const siCode = pickColumn(siCols, ['Code', 'StockItemCode', 'StockCode', 'ItemCode']) || siId;
      const siScan = pickColumn(siCols, ['DefaultEAN', 'ScanCode', 'Barcode']);
      const siDesc = pickColumn(siCols, ['Description', 'LongDescription', 'Name']) || siCode;
      const siCost = pickColumn(siCols, ['LstCst', 'AvgCst', 'LastCost', 'AverageCost', 'CostPrice']);
      const siStk = pickColumn(siCols, ['StkLevel', 'StockLevel']);
      const siMin = pickColumn(siCols, ['ReordLevel', 'RecomLevel', 'MinimumStock']);
      const siDept = pickColumn(siCols, ['DepartmentCode', 'Department', 'DepartmentID', 'DeptCode']);
      const siSup = pickColumn(siCols, ['CreditorID', 'SupplierID', 'MainSupplier']);
      const siDisc = pickColumn(siCols, ['Discontinue', 'Discontinued', 'Inactive']);
      const dId = pickColumn(deptCols, ['Code', 'DepartmentID', 'DepartmentCode', 'ID']) || 'Code';
      const dName = pickColumn(deptCols, ['Description', 'DepartmentName', 'Name']) || 'Description';

      // Collect requested productIds (preferred from starred worksheet items)
      const requestedIds = Array.from(
        new Set(
          incomingItems
            .map((it: any) => Math.trunc(Number(it?.productId)))
            .filter((id: number) => Number.isInteger(id) && id > 0)
        )
      ) as number[];

      const hasLoc = locCols.has('StockItemID') && locCols.has('StkLevel');
      const locJoin = hasLoc
        ? `LEFT JOIN (
             SELECT StockItemID AS _sid, StkLevel, ${locCols.has('ReordLevel') ? 'ReordLevel' : '0 AS ReordLevel'}
             FROM (
               SELECT
                 [StockItemID],
                 ISNULL([StkLevel], 0) AS StkLevel,
                 ${locCols.has('ReordLevel') ? 'ISNULL([ReordLevel], 0) AS ReordLevel,' : ''}
                 ROW_NUMBER() OVER (
                   PARTITION BY [StockItemID]
                   ORDER BY CASE WHEN ${locCols.has('Location') ? '[Location] = 1' : '1=1'} THEN 0 ELSE 1 END ASC
                   ${locCols.has('Location') ? ', [Location] ASC' : ''}
                 ) AS rn
               FROM [StockItemsbyLocation] WITH (NOLOCK)
             ) x
             WHERE rn = 1
           ) loc ON loc._sid = si.[${siId}]`
        : '';

      const altJoin =
        altCols.has('StockItemID') && altCols.has('Code')
          ? `LEFT JOIN (
               SELECT [StockItemID] AS _sid,
                      MAX(CASE WHEN ISNULL([DefaultCode], 0) = 1 THEN CAST([Code] AS NVARCHAR(64)) END) AS primaryScan,
                      MAX(CAST([Code] AS NVARCHAR(64))) AS anyScan
               FROM [AlternateCode] WITH (NOLOCK)
               GROUP BY [StockItemID]
             ) ac ON ac._sid = si.[${siId}]`
          : '';

      const deptJoin =
        deptCols.size > 0 && siDept
          ? `LEFT JOIN [Departments] d WITH (NOLOCK) ON d.[${dId}] = si.[${siDept}]`
          : '';

      const descExpr = buildStockItemsDescriptionExpr(siCols, siDesc, 'si');
      const stockExpr = hasLoc
        ? `COALESCE(loc.StkLevel, ${siStk ? `si.[${siStk}]` : '0'}, 0)`
        : siStk
          ? `ISNULL(si.[${siStk}], 0)`
          : '0';
      const minStockExpr = hasLoc
        ? `COALESCE(loc.ReordLevel, ${siMin ? `si.[${siMin}]` : '0'}, 0)`
        : siMin
          ? `ISNULL(si.[${siMin}], 0)`
          : '0';
      const scanExpr = altJoin
        ? `COALESCE(NULLIF(CAST(ISNULL(ac.primaryScan, '') AS NVARCHAR(64)), ''), NULLIF(CAST(ISNULL(ac.anyScan, '') AS NVARCHAR(64)), ''), ${
            siScan ? `CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64))` : `CAST(si.[${siCode}] AS NVARCHAR(64))`
          })`
        : siScan
          ? `CAST(ISNULL(si.[${siScan}], '') AS NVARCHAR(64))`
          : `CAST(si.[${siCode}] AS NVARCHAR(64))`;

      const dbItemMap = new Map<number, any>();
      if (requestedIds.length > 0) {
        const idListSql = requestedIds.join(',');
        const itemsRes = await activePool.request().query(`
          SELECT
            si.[${siId}] AS productId,
            CAST(si.[${siCode}] AS NVARCHAR(64)) AS stockCode,
            ${scanExpr} AS barcode,
            ${descExpr} AS rawDescription,
            ${siDept ? `si.[${siDept}]` : 'NULL'} AS departmentCode,
            ${deptJoin ? `ISNULL(d.[${dName}], 'Unassigned')` : `'Unassigned'`} AS departmentName,
            ${siCost ? `ISNULL(si.[${siCost}], 0)` : '0'} AS cost,
            ${stockExpr} AS dbStock,
            ${minStockExpr} AS minimumStock
          FROM [StockItems] si WITH (NOLOCK)
          ${locJoin}
          ${altJoin}
          ${deptJoin}
          WHERE si.[${siId}] IN (${idListSql})
        `);
        for (const r of itemsRes.recordset || []) {
          dbItemMap.set(Number(r.productId), r);
        }
      } else if (supplierIdParam && siSup) {
        const itemsRes = await activePool
          .request()
          .input('supIdStr', sql.NVarChar(64), matchedCreditor ? String(matchedCreditor.id) : supplierIdParam)
          .query(`
            SELECT TOP 500
              si.[${siId}] AS productId,
              CAST(si.[${siCode}] AS NVARCHAR(64)) AS stockCode,
              ${scanExpr} AS barcode,
              ${descExpr} AS rawDescription,
              ${siDept ? `si.[${siDept}]` : 'NULL'} AS departmentCode,
              ${deptJoin ? `ISNULL(d.[${dName}], 'Unassigned')` : `'Unassigned'`} AS departmentName,
              ${siCost ? `ISNULL(si.[${siCost}], 0)` : '0'} AS cost,
              ${stockExpr} AS dbStock,
              ${minStockExpr} AS minimumStock
            FROM [StockItems] si WITH (NOLOCK)
            ${locJoin}
            ${altJoin}
            ${deptJoin}
            WHERE CAST(si.[${siSup}] AS NVARCHAR(64)) = @supIdStr
              ${siDisc ? `AND COALESCE(si.[${siDisc}], 0) = 0` : ''}
              AND si.[${siId}] > 1
          `);
        for (const r of itemsRes.recordset || []) {
          dbItemMap.set(Number(r.productId), r);
        }
      }

      const targetIds = requestedIds.length > 0 ? requestedIds : Array.from(dbItemMap.keys());

      // Query StockTransaction (StockTransactionTypeID = 1 'SAL', Quantity < 0) over last 84 days
      const salesMatrixByPid = new Map<number, Record<string, number[]>>();
      const salesLastWeekByPid = new Map<number, number>();
      const sales12WeekByPid = new Map<number, number>();

      if (targetIds.length > 0 && stCols.has('StockItemID') && stCols.has('Quantity') && stCols.has('Date')) {
        const stTypeFilter = stCols.has('StockTransactionTypeID')
          ? `AND st.[StockTransactionTypeID] = 1`
          : '';
        const stLocFilter = stCols.has('Location')
          ? `AND (st.[Location] = 1 OR st.[Location] IS NULL)`
          : '';
        const idChunks: number[][] = [];
        for (let i = 0; i < targetIds.length; i += 400) {
          idChunks.push(targetIds.slice(i, i + 400));
        }

        for (const chunk of idChunks) {
          const stRes = await activePool.request().query(`
            SELECT
              st.[StockItemID] AS productId,
              DATEDIFF(day, CAST(st.[Date] AS DATE), CAST(GETDATE() AS DATE)) / 7 AS weekBucket,
              DATENAME(dw, st.[Date]) AS dayName,
              SUM(ABS(CASE WHEN st.[Quantity] < 0 THEN CAST(st.[Quantity] AS FLOAT) ELSE 0 END)) AS soldQty
            FROM [StockTransaction] st WITH (NOLOCK)
            WHERE st.[StockItemID] IN (${chunk.join(',')})
              ${stTypeFilter}
              ${stLocFilter}
              AND st.[Quantity] < 0
              AND st.[Date] >= DATEADD(day, -84, CAST(GETDATE() AS DATE))
              AND st.[Date] < DATEADD(day, 1, CAST(GETDATE() AS DATE))
            GROUP BY
              st.[StockItemID],
              DATEDIFF(day, CAST(st.[Date] AS DATE), CAST(GETDATE() AS DATE)) / 7,
              DATENAME(dw, st.[Date])
          `);

          for (const row of stRes.recordset || []) {
            const pid = Number(row.productId);
            const weekIdx = Number(row.weekBucket);
            const dayName = String(row.dayName || '').trim();
            const sold = Number(row.soldQty || 0);
            if (!Number.isFinite(pid) || sold <= 0) continue;

            sales12WeekByPid.set(pid, (sales12WeekByPid.get(pid) || 0) + sold);
            if (weekIdx === 0) {
              salesLastWeekByPid.set(pid, (salesLastWeekByPid.get(pid) || 0) + sold);
            }
            if (weekIdx >= 0 && weekIdx < 8 && dayName) {
              let mat = salesMatrixByPid.get(pid);
              if (!mat) {
                mat = {};
                salesMatrixByPid.set(pid, mat);
              }
              if (!mat[dayName]) {
                mat[dayName] = [0, 0, 0, 0, 0, 0, 0, 0];
              }
              mat[dayName][weekIdx] += sold;
            }
          }
        }
      }

      const incomingById = new Map<number, any>();
      for (const it of incomingItems) {
        const pid = Math.trunc(Number(it?.productId));
        if (pid > 0) incomingById.set(pid, it);
      }

      let recommendations = targetIds.map((pid) => {
        const dbRow = dbItemMap.get(pid);
        const uiRow = incomingById.get(pid);
        const packInfo = getPackInfo(serverState.productPackSizes, pid);

        const rawDesc = String(
          dbRow?.rawDescription || uiRow?.description || dbRow?.stockCode || uiRow?.stockCode || pid
        ).trim();
        const description = getAliasDisplayName(serverState.productAliases, pid, rawDesc);

        const itemInput: PredictionItemInput = {
          productId: pid,
          stockCode: String(dbRow?.stockCode || uiRow?.stockCode || pid),
          barcode: String(dbRow?.barcode || uiRow?.barcode || ''),
          description,
          departmentCode: dbRow?.departmentCode ?? uiRow?.departmentCode ?? null,
          departmentName: String(dbRow?.departmentName || uiRow?.departmentName || 'Unassigned'),
          cost: Number(dbRow?.cost ?? uiRow?.cost ?? 0),
          dbStock: Number(dbRow?.dbStock ?? uiRow?.dbStock ?? 0),
          minimumStock: Number(dbRow?.minimumStock ?? 0),
          minPackQty: Number(uiRow?.minPackQty || packInfo.minPackQty || 1),
          shelfLifeDays: Number(uiRow?.shelfLifeDays || packInfo.shelfLifeDays || 10),
          photoUrl: serverState.productPhotos[String(pid)] || uiRow?.photoUrl || null,
          weekdaySalesMatrix: salesMatrixByPid.get(pid) || {},
          salesLastWeek: salesLastWeekByPid.get(pid) || 0,
          sales12WeekTotal: sales12WeekByPid.get(pid) || 0,
        };

        const overrideVal =
          stockOverrides[pid] !== undefined
            ? stockOverrides[pid]
            : stockOverrides[String(pid)] !== undefined
              ? stockOverrides[String(pid)]
              : uiRow?.manualStock;

        return computeItemRecommendation(
          itemInput,
          coverageDays,
          safetyMultiplier,
          settings,
          overrideVal
        );
      });

      let aiUsed = false;
      if (useAI && settings.enableAiNotes && recommendations.length > 0) {
        const enriched = await enrichReasonsWithGemini(
          recommendations,
          supplierObj.name,
          coverageDays
        );
        recommendations = enriched.recommendations;
        aiUsed = enriched.aiUsed;
      }

      res.json({
        supplier: supplierObj,
        config: {
          schedules: allSchedules,
          safetyMultiplier,
        },
        schedule: selectedSchedule,
        coverageDays,
        daysCovered: coverageDays.length,
        safetyMultiplier,
        recommendations,
        aiUsed,
        isLive: true,
      });
    } catch (err: any) {
      res.status(500).json({
        recommendations: [],
        coverageDays: [],
        error: err?.message || 'Failed to generate order recommendations.',
      });
    }
  });

  // 8. Reports
  router.get('/pos/reports/filters-data', async (_req: Request, res: Response) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({
        departments: [],
        groups: [],
        clerks: [],
        terminals: [],
        tenders: [],
        suppliers: [],
        wasteCategories: [],
        offlineCached: true,
      });
      return;
    }
    try {
      const deptRes = await activePool
        .request()
        .query(`SELECT TOP 200 * FROM [Departments] WHERE ISNULL([Deleted], 0) = 0`)
        .catch(() => activePool.request().query(`SELECT TOP 200 * FROM [Departments]`).catch(() => ({ recordset: [] })));
      const clerkRes = await activePool
        .request()
        .query(`SELECT TOP 200 * FROM [Clerk]`)
        .catch(() => ({ recordset: [] }));
      const groupRes = await activePool
        .request()
        .query(`SELECT TOP 200 * FROM [Groups]`)
        .catch(() => ({ recordset: [] }));
      const supRes = await activePool
        .request()
        .query(`SELECT TOP 200 * FROM [Creditor] WHERE ISNULL([Deleted], 0) = 0`)
        .catch(() => activePool.request().query(`SELECT TOP 200 * FROM [Creditor]`).catch(() => ({ recordset: [] })));
      const termRes = await activePool
        .request()
        .query(`SELECT TOP 50 * FROM [POSTerminals]`)
        .catch(() => ({ recordset: [] }));

      res.json({
        departments: (deptRes.recordset || []).map((d: any) => ({
          id: d.Code ?? d.DepartmentID ?? d.ID,
          code: d.Code ?? d.DepartmentCode ?? d.DepartmentID,
          name: d.Description ?? d.DepartmentName ?? 'Department',
        })),
        groups: (groupRes.recordset || []).map((g: any) => ({
          id: g.ID ?? g.GroupID ?? g.Code,
          code: g.Code ?? g.GroupCode ?? g.ID,
          name: g.Description ?? g.GroupName ?? g.Name ?? 'Group',
        })),
        clerks: (clerkRes.recordset || []).map((c: any) => {
          const cid = c.ID ?? c.ClerkID ?? c.Code;
          const rawName = String(c.Name ?? c.ClerkName ?? c.Description ?? c.FullName ?? '').trim();
          return {
            id: cid,
            code: c.Code ?? c.ClerkCode ?? cid,
            name: rawName || (cid ? `Clerk #${cid}` : 'Cashier'),
            discontinued: Boolean(c.Discontinue ?? c.Discontinued ?? c.Inactive ?? c.Deleted ?? c.Disabled),
          };
        }),
        terminals: (termRes.recordset || []).map((t: any) => ({
          id: t.POS ?? t.ID ?? t.TerminalID,
          name: t.Description ?? t.Name ?? `POS ${t.POS ?? t.ID}`,
        })),
        tenders: [
          { id: 'CASH', name: 'CASH' },
          { id: 'EFTPOS', name: 'EFTPOS' },
        ],
        suppliers: (supRes.recordset || []).map((s: any) => ({
          id: s.ID ?? s.CreditorID ?? s.SupplierID,
          name: s.Name ?? s.CompanyName ?? 'Supplier',
        })),
        wasteCategories: [],
        isLive: true,
      });
    } catch (err: any) {
      res.json({
        departments: [],
        groups: [],
        clerks: [],
        terminals: [],
        tenders: [],
        suppliers: [],
        wasteCategories: [],
        error: err?.message,
      });
    }
  });

  router.get('/pos/reports', handlePosReportsRequest);
  router.get('/pos/clerks/:clerkId/summary', handleClerkSummaryDetail);

  // 9. Overlay State Routes (Department Settings, Supplier Configs, Order Engine Settings, Expiry, Drafts, Aliases, Photos, Starred)
  router.get('/pos/department-settings', (_req, res) => {
    res.json({ settings: serverState.departmentSettings });
  });
  router.post('/pos/department-settings', (req, res) => {
    serverState.departmentSettings = req.body?.settings || req.body || {};
    persistServerState(serverState);
    res.json({ success: true, settings: serverState.departmentSettings });
  });

  router.get('/department-visibility', (_req, res) => {
    res.json({ visibility: serverState.departmentVisibility });
  });
  router.post('/department-visibility', (req, res) => {
    serverState.departmentVisibility = req.body?.visibility || req.body || {};
    persistServerState(serverState);
    res.json({ success: true, visibility: serverState.departmentVisibility });
  });

  router.get('/order-engine-settings', (_req, res) => {
    res.json({ settings: serverState.orderEngineSettings });
  });
  router.post('/order-engine-settings', (req, res) => {
    const incoming = req.body?.settings || req.body || {};
    serverState.orderEngineSettings = normalizeOrderEngineSettings({
      ...serverState.orderEngineSettings,
      ...incoming,
    });
    persistServerState(serverState);
    res.json({ success: true, settings: serverState.orderEngineSettings });
  });

  router.get('/supplier-configs', (_req, res) => {
    res.json(serverState.supplierConfigs);
  });
  router.post('/supplier-configs', (req, res) => {
    const sId = String(req.body?.supplierId || '');
    if (sId) {
      serverState.supplierConfigs[sId] = {
        schedules: Array.isArray(req.body?.schedules) ? req.body.schedules : [],
        safetyMultiplier: Number(req.body?.safetyMultiplier) || 1.2,
      };
      persistServerState(serverState);
    }
    res.json({ success: true, config: serverState.supplierConfigs[sId] });
  });
  router.delete('/supplier-configs/:id', (req, res) => {
    delete serverState.supplierConfigs[req.params.id];
    persistServerState(serverState);
    res.json({ success: true });
  });

  router.get('/expiry/batches', (_req, res) => {
    res.json({ batches: serverState.expiryBatches, settings: serverState.expirySettings });
  });
  router.get('/expiry', (_req, res) => {
    res.json({ batches: serverState.expiryBatches, settings: serverState.expirySettings });
  });
  router.post('/expiry', (req, res) => {
    const batch = { id: `exp_${Date.now()}`, status: 'active', createdAt: new Date().toISOString(), ...(req.body || {}) };
    serverState.expiryBatches.unshift(batch);
    persistServerState(serverState);
    res.json({ success: true, batch, batches: serverState.expiryBatches });
  });
  router.post('/expiry/batches/bulk', (req, res) => {
    const incoming = Array.isArray(req.body?.batches) ? req.body.batches : [];
    const created = incoming.map((b: any, idx: number) => ({
      id: b.id || `exp_${Date.now()}_${idx}`,
      status: 'active',
      createdAt: new Date().toISOString(),
      ...b,
    }));
    serverState.expiryBatches = [...created, ...serverState.expiryBatches];
    persistServerState(serverState);
    res.json({ success: true, batches: serverState.expiryBatches });
  });
  router.post('/expiry/:id/resolve', (req, res) => {
    const id = req.params.id;
    serverState.expiryBatches = serverState.expiryBatches.map((b) =>
      String(b.id) === id ? { ...b, status: req.body?.action || 'cleared', resolvedAt: new Date().toISOString() } : b
    );
    persistServerState(serverState);
    res.json({ success: true, batches: serverState.expiryBatches });
  });
  router.put('/expiry/:id', (req, res) => {
    const id = req.params.id;
    serverState.expiryBatches = serverState.expiryBatches.map((b) =>
      String(b.id) === id ? { ...b, ...(req.body || {}), updatedAt: new Date().toISOString() } : b
    );
    persistServerState(serverState);
    res.json({ success: true, batches: serverState.expiryBatches });
  });
  router.delete('/expiry/:id', (req, res) => {
    serverState.expiryBatches = serverState.expiryBatches.filter((b) => String(b.id) !== req.params.id);
    persistServerState(serverState);
    res.json({ success: true, batches: serverState.expiryBatches });
  });

  router.get('/expiry-settings', (_req, res) => {
    res.json({ success: true, settings: serverState.expirySettings });
  });
  router.post('/expiry-settings', (req, res) => {
    serverState.expirySettings = { ...serverState.expirySettings, ...(req.body || {}) };
    persistServerState(serverState);
    res.json({ success: true, settings: serverState.expirySettings });
  });

  router.get('/wastage', (_req, res) => {
    res.json({ records: serverState.wastageRecords });
  });
  router.post('/wastage', (req, res) => {
    const record = { id: `waste_${Date.now()}`, recordedAt: new Date().toISOString(), ...(req.body || {}) };
    serverState.wastageRecords.unshift(record);
    persistServerState(serverState);
    res.json({ success: true, record, records: serverState.wastageRecords });
  });

  // Rule 4: Exact /api/draft-orders GET/POST/DELETE shape (drafts and draft)
  router.get('/draft-orders', (_req, res) => {
    res.json({ drafts: serverState.draftOrders });
  });
  router.post('/draft-orders', (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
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

    const draftId = req.body?.id ? String(req.body.id) : `draft_${Date.now()}`;
    const draft = {
      ...(req.body || {}),
      id: draftId,
      supplierId: String(req.body?.supplierId || ''),
      supplierName: String(req.body?.supplierName || 'Supplier'),
      scheduleLabel: String(req.body?.scheduleLabel || 'Standard Schedule'),
      scheduleIndex: Number(req.body?.scheduleIndex) || 0,
      items,
      totalLines: Number(req.body?.totalLines) || activeLines.length,
      totalUnits: Number(req.body?.totalUnits) || computedUnits,
      totalCost: Number(req.body?.totalCost) || Math.round(computedCost * 100) / 100,
      savedAt: new Date().toISOString(),
    };

    const idx = serverState.draftOrders.findIndex((d) => String(d.id) === draftId);
    if (idx >= 0) serverState.draftOrders[idx] = draft;
    else serverState.draftOrders.unshift(draft);
    persistServerState(serverState);
    res.json({ success: true, draft, drafts: serverState.draftOrders });
  });
  router.delete('/draft-orders/:id', (req, res) => {
    const targetId = String(req.params.id || '');
    serverState.draftOrders = serverState.draftOrders.filter((d) => String(d.id) !== targetId);
    persistServerState(serverState);
    res.json({ success: true, drafts: serverState.draftOrders });
  });

  router.get('/product-aliases', (_req, res) => res.json({ aliases: serverState.productAliases }));
  router.post('/product-aliases', (req, res) => {
    const pid = String(req.body?.productId || '').trim();
    if (pid) {
      if (typeof req.body?.customName === 'string') {
        const clean = req.body.customName.trim();
        if (clean) serverState.productAliases[pid] = clean;
        else delete serverState.productAliases[pid];
      } else if (Array.isArray(req.body?.aliases)) {
        const first = String(req.body.aliases[0] || '').trim();
        if (first) serverState.productAliases[pid] = first;
        else delete serverState.productAliases[pid];
      }
      persistServerState(serverState);
    }
    res.json({
      success: true,
      productId: pid,
      customName: pid ? (typeof serverState.productAliases[pid] === 'string' ? serverState.productAliases[pid] : '') : '',
      aliases: serverState.productAliases,
    });
  });

  router.get('/product-pack-sizes', (_req, res) => res.json({ packSizes: serverState.productPackSizes }));
  router.post('/product-pack-sizes', (req, res) => {
    if (req.body?.packSizes && typeof req.body.packSizes === 'object') {
      for (const [pid, rawVal] of Object.entries(req.body.packSizes)) {
        const v: any = rawVal;
        if (typeof v === 'number') {
          const prev = getPackInfo(serverState.productPackSizes, pid);
          serverState.productPackSizes[pid] = {
            minPackQty: Math.max(1, Math.round(v) || 1),
            shelfLifeDays: prev.shelfLifeDays,
          };
        } else if (v && typeof v === 'object') {
          const rawPack = Number(v.minPackQty);
          const rawShelf = Number(v.shelfLifeDays);
          serverState.productPackSizes[pid] = {
            minPackQty: Number.isFinite(rawPack) && rawPack >= 1 ? Math.round(rawPack) : 1,
            shelfLifeDays: Number.isFinite(rawShelf) && rawShelf >= 1 ? Math.round(rawShelf) : 10,
          };
        }
      }
      persistServerState(serverState);
    } else if (req.body?.productId !== undefined) {
      const pid = String(req.body.productId);
      const prev = getPackInfo(serverState.productPackSizes, pid);
      const rawPack = Number(req.body?.minPackQty);
      const rawShelf = Number(req.body?.shelfLifeDays);
      serverState.productPackSizes[pid] = {
        minPackQty: Number.isFinite(rawPack) && rawPack >= 1 ? Math.round(rawPack) : prev.minPackQty,
        shelfLifeDays: Number.isFinite(rawShelf) && rawShelf >= 1 ? Math.round(rawShelf) : prev.shelfLifeDays,
      };
      persistServerState(serverState);
    }
    res.json({ success: true, packSizes: serverState.productPackSizes });
  });

  router.get('/product-photos', (_req, res) => res.json({ photoMap: serverState.productPhotos }));
  router.post('/product-photos', (req, res) => {
    const pid = String(req.body?.productId || '').trim();
    const rawPhoto =
      typeof req.body?.data === 'string' && req.body.data.trim()
        ? req.body.data.trim()
        : typeof req.body?.photoUrl === 'string' && req.body.photoUrl.trim()
          ? req.body.photoUrl.trim()
          : '';
    if (pid && rawPhoto) {
      serverState.productPhotos[pid] = rawPhoto;
      persistServerState(serverState);
    }
    res.json({
      success: Boolean(pid && rawPhoto),
      productId: pid,
      photoUrl: pid ? serverState.productPhotos[pid] || null : null,
      photoMap: serverState.productPhotos,
    });
  });
  router.delete('/product-photos/:id', (req, res) => {
    delete serverState.productPhotos[req.params.id];
    persistServerState(serverState);
    res.json({ success: true, photoMap: serverState.productPhotos });
  });

  router.get('/starred-products', (req, res) => {
    const supId = String(req.query.supplierId || '').trim();
    if (supId) {
      const set = getStarredIdsForSupplier(serverState.starredProductsBySupplier, [supId]);
      res.json({
        supplierId: supId,
        starredIds: Array.from(set),
        bySupplier: serverState.starredProductsBySupplier,
      });
      return;
    }
    res.json({
      starredIds: serverState.starredProducts,
      bySupplier: serverState.starredProductsBySupplier,
    });
  });
  router.post('/starred-products', async (req, res) => {
    const supId = req.body?.supplierId !== undefined ? String(req.body.supplierId).trim() : '';
    if (supId && Array.isArray(req.body?.productIds)) {
      const keys: Array<string | number | undefined | null> = [
        supId,
        req.body?.supplierCode,
        req.body?.supplierName,
      ];
      try {
        const activePool = await getActivePool();
        if (activePool) {
          const cred = await resolveIdealPosCreditor(activePool, supId);
          if (cred) keys.push(cred.id, cred.code, cred.name);
        }
      } catch {
        // Ignore lookup error; still store under supId
      }
      setStarredIdsForSupplier(serverState.starredProductsBySupplier, keys, req.body.productIds);
      persistServerState(serverState);
      const saved = Array.from(
        getStarredIdsForSupplier(serverState.starredProductsBySupplier, keys)
      );
      res.json({ success: true, supplierId: supId, productIds: saved, starredIds: saved });
      return;
    }

    if (Array.isArray(req.body?.starredIds)) {
      serverState.starredProducts = req.body.starredIds;
    } else if (req.body?.productId !== undefined) {
      const idStr = String(req.body.productId);
      const exists = serverState.starredProducts.some((x) => String(x) === idStr);
      if (req.body.starred === false || (req.body.starred === undefined && exists)) {
        serverState.starredProducts = serverState.starredProducts.filter((x) => String(x) !== idStr);
      } else if (!exists) {
        serverState.starredProducts.push(req.body.productId);
      }
    }
    persistServerState(serverState);
    res.json({ success: true, starredIds: serverState.starredProducts });
  });

  router.get('/inventory/stock-observations', (_req, res) =>
    res.json({ observations: serverState.stockObservations })
  );
  router.post('/inventory/stock-observations', (req, res) => {
    const obs = { id: `obs_${Date.now()}`, createdAt: new Date().toISOString(), ...(req.body || {}) };
    serverState.stockObservations.unshift(obs);
    persistServerState(serverState);
    res.json({ success: true, observation: obs });
  });

  router.get('/clerks', async (_req, res) => {
    const activePool = await getActivePool();
    if (!activePool) {
      res.json({ clerks: [], offlineCached: true });
      return;
    }
    try {
      const r = await activePool.request().query('SELECT TOP 200 * FROM [Clerk]');
      res.json({ clerks: r.recordset || [], isLive: true });
    } catch {
      res.json({ clerks: [], offlineCached: true });
    }
  });

  router.get('/cash-declarations/:id', handleCashDeclarationDetail);

  return router;
}
