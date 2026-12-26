import sql from 'mssql';
import {
  appendTunnelLog,
  clearOriginHandshakeError,
  getRecentOriginHandshakeError,
  getTunnelLogs,
  getTunnelStatus,
  restartTunnelBridge,
  sanitizeLocalPort,
  startTunnelBridge,
  stopTunnelBridge,
  wasListenerReused,
  type TunnelStatusSnapshot,
} from './tunnelManager.ts';

export type PasswordSource = 'req.body' | 'inMemory' | 'disk' | 'env' | 'none';

export interface IdealPosConnectionInput {
  storeId?: string;
  storeName?: string;
  tunnelId?: string;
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
  passwordSource?: PasswordSource;
  encrypt?: boolean;
  trustServerCertificate?: boolean;
  forceReconnect?: boolean;
}

interface ActiveSqlProfile {
  storeId: string;
  storeName: string;
  tunnelId: string;
  tunnelHostname: string;
  localPort: number;
  originTarget: string;
  tunnelToken: string;
  autoReconnect: boolean;
  cloudflareTunnelEnabled: boolean;
  server: string;
  port: number;
  database: string;
  user: string;
  password: string;
  passwordSource: PasswordSource;
  encrypt: boolean;
  trustServerCertificate: boolean;
}

let activeProfile: ActiveSqlProfile = {
  storeId: process.env.KSBM_STORE_ID || 'kwik-stop-queens-rd',
  storeName: process.env.KSBM_STORE_NAME || 'Kwik Stop',
  tunnelId: 'not-configured',
  tunnelHostname: (process.env.CLOUDFLARE_TUNNEL_HOSTNAME || '').trim(),
  localPort: sanitizeLocalPort(process.env.CLOUDFLARE_LOCAL_PORT, 14333),
  originTarget: 'tcp://127.0.0.1:1433',
  tunnelToken: (process.env.CLOUDFLARE_TUNNEL_TOKEN || '').trim(),
  autoReconnect: true,
  cloudflareTunnelEnabled: Boolean((process.env.CLOUDFLARE_TUNNEL_HOSTNAME || '').trim()),
  server: (process.env.MSSQL_HOST || '127.0.0.1').trim(),
  port: sanitizeLocalPort(process.env.MSSQL_PORT, 14333),
  database: (process.env.MSSQL_DATABASE || 'IPSTransaction').trim(),
  user: (process.env.MSSQL_USER || '').trim(),
  password: process.env.MSSQL_PASSWORD || '',
  passwordSource: process.env.MSSQL_PASSWORD ? 'env' : 'none',
  encrypt: false,
  trustServerCertificate: true,
};

export interface IdealPosConnectStep {
  step: string;
  status: 'ok' | 'error' | 'skipped';
  elapsedMs: number;
  detail: string;
}

export interface IdealPosConnectResult {
  connected: boolean;
  server: string | null;
  database: string | null;
  error?: string;
  errorCode?: string;
  stage?: 'config' | 'tunnel' | 'sql' | 'ok';
  elapsedMs?: number;
  timeoutMs?: number;
  reusedListener?: boolean;
  steps?: IdealPosConnectStep[];
  reusedPool?: boolean;
  joinedInFlight?: boolean;
  tunnelStatus?: TunnelStatusSnapshot;
}

let pool: sql.ConnectionPool | null = null;
let lastSqlError: string | null = null;
let lastSqlErrorCode: string | null = null;
let lastConnectedAt: string | null = null;
let lastConnectFailedAt = 0;
let lastFailedProfileVersion = -1;
let connectingPromise: Promise<IdealPosConnectResult> | null = null;
let connectingStartedAt = 0;
let profileVersion = 0;
let connectingProfileVersion = -1;
let connectedProfileVersion = -1;
let authFailedProfileVersion = -1;
let lastAuthFailedError: string | null = null;

export function isMaskedSecret(val: string): boolean {
  return /^•+$/.test(val.trim());
}

export interface SafePasswordMeta {
  length: number;
  firstChar: string;
  lastChar: string;
  trimmedDiffers: boolean;
  source: PasswordSource;
}

export function describePasswordMeta(val: string, source: PasswordSource): SafePasswordMeta {
  const safeVal = typeof val === 'string' ? val : '';
  return {
    length: safeVal.length,
    firstChar: safeVal.length > 0 ? safeVal[0] : '',
    lastChar: safeVal.length > 0 ? safeVal[safeVal.length - 1] : '',
    trimmedDiffers: safeVal !== safeVal.trim(),
    source,
  };
}

export function formatPasswordMetaLog(meta: SafePasswordMeta): string {
  return `pwSource=${meta.source} pwLength=${meta.length} pwTrimmedDiffers=${meta.trimmedDiffers}`;
}

export function getPasswordDebugInfo(): SafePasswordMeta {
  return describePasswordMeta(activeProfile.password, activeProfile.passwordSource);
}

export function getActiveProfileSnapshot(): ActiveSqlProfile {
  return { ...activeProfile };
}

const SQL_RETRY_COOLDOWN_MS = 45_000;
const SQL_CONNECT_TIMEOUT_MS = Math.min(
  Math.max(Number(process.env.MSSQL_CONNECT_TIMEOUT_MS) || 25_000, 5_000),
  45_000
);
const COLD_TUNNEL_SETTLE_MS = 650;
const TRANSIENT_RETRY_DELAY_MS = 2500;
const TRANSIENT_RETRY_TIMEOUT_MS = 25_000;
const tableColumnsCache = new Map<string, Set<string>>();

function getConnectionSignature(p: ActiveSqlProfile): string {
  return JSON.stringify([
    p.tunnelHostname.trim().toLowerCase(),
    p.localPort,
    p.cloudflareTunnelEnabled,
    p.server.trim().toLowerCase(),
    p.port,
    p.database.trim().toLowerCase(),
    p.user.trim().toLowerCase(),
    p.password,
    p.encrypt,
    p.trustServerCertificate,
  ]);
}

export function hasConfiguredSqlProfile(): boolean {
  return Boolean(
    activeProfile.database &&
      activeProfile.user &&
      activeProfile.password &&
      (activeProfile.tunnelHostname || activeProfile.server)
  );
}

export function getPublicConnectionMetadata() {
  return {
    storeId: activeProfile.storeId,
    storeName: activeProfile.storeName,
    tunnelHostname: activeProfile.tunnelHostname,
    localPort: activeProfile.localPort,
    cloudflareTunnelEnabled: activeProfile.cloudflareTunnelEnabled,
    server: activeProfile.tunnelHostname ? '127.0.0.1' : activeProfile.server,
    port: activeProfile.tunnelHostname ? activeProfile.localPort : activeProfile.port,
    database: activeProfile.database,
    user: activeProfile.user,
    hasPassword: Boolean(activeProfile.password),
  };
}

export function updateProfileWithoutConnecting(input: IdealPosConnectionInput): void {
  const prevSig = getConnectionSignature(activeProfile);
  const incomingTunnel = typeof input.tunnelHostname === 'string' ? input.tunnelHostname.trim() : '';
  const nextTunnelHostname = incomingTunnel || activeProfile.tunnelHostname;
  const nextLocalPort = sanitizeLocalPort(
    input.localPort ?? activeProfile.localPort,
    14333
  );

  const incomingServer = typeof input.server === 'string' ? input.server.trim() : '';
  const incomingDb = typeof input.database === 'string' ? input.database.trim() : '';
  const incomingUser = typeof input.user === 'string' ? input.user.trim() : '';

  const hasIncomingPassword =
    typeof input.password === 'string' &&
    input.password !== '' &&
    !isMaskedSecret(input.password);
  const prevPwMeta = describePasswordMeta(activeProfile.password, activeProfile.passwordSource);
  const nextPassword = hasIncomingPassword ? (input.password as string) : activeProfile.password;
  const nextPasswordSource: PasswordSource = hasIncomingPassword
    ? input.passwordSource || 'req.body'
    : activeProfile.password
      ? activeProfile.passwordSource
      : 'none';

  activeProfile = {
    ...activeProfile,
    storeId: input.storeId?.trim() || activeProfile.storeId,
    storeName: input.storeName?.trim() || activeProfile.storeName,
    tunnelId: input.tunnelId?.trim() || activeProfile.tunnelId,
    tunnelHostname: nextTunnelHostname,
    localPort: nextLocalPort,
    originTarget: input.originTarget?.trim() || activeProfile.originTarget,
    tunnelToken:
      typeof input.tunnelToken === 'string' &&
      input.tunnelToken.trim() &&
      !isMaskedSecret(input.tunnelToken)
        ? input.tunnelToken.trim()
        : activeProfile.tunnelToken,
    autoReconnect:
      typeof input.autoReconnect === 'boolean'
        ? input.autoReconnect
        : activeProfile.autoReconnect,
    cloudflareTunnelEnabled:
      typeof input.cloudflareTunnelEnabled === 'boolean' && incomingTunnel
        ? input.cloudflareTunnelEnabled
        : Boolean(nextTunnelHostname) || activeProfile.cloudflareTunnelEnabled,
    server: incomingServer || activeProfile.server,
    port: sanitizeLocalPort(input.port ?? nextLocalPort, nextLocalPort),
    database: incomingDb || activeProfile.database || 'IPSTransaction',
    user: incomingUser || activeProfile.user,
    password: nextPassword,
    passwordSource: nextPasswordSource,
    encrypt: typeof input.encrypt === 'boolean' ? input.encrypt : activeProfile.encrypt,
    trustServerCertificate:
      typeof input.trustServerCertificate === 'boolean'
        ? input.trustServerCertificate
        : activeProfile.trustServerCertificate,
  };

  if (hasIncomingPassword) {
    const nextPwMeta = describePasswordMeta(activeProfile.password, activeProfile.passwordSource);
    const pwChanged = activeProfile.password !== (prevSig ? JSON.parse(prevSig)[7] : '');
    appendTunnelLog(
      'INF',
      'connect',
      `Applied incoming SQL password (changed=${pwChanged}, prevSource=${prevPwMeta.source}, prevLength=${prevPwMeta.length}, ${formatPasswordMetaLog(nextPwMeta)})`
    );
  }

  if (getConnectionSignature(activeProfile) !== prevSig) {
    profileVersion += 1;
    // Allow immediate reconnect when credentials or tunnel target change
    lastConnectFailedAt = 0;
    lastFailedProfileVersion = -1;
    lastSqlErrorCode = null;
    authFailedProfileVersion = -1;
    lastAuthFailedError = null;
  }
}

function isDirectLocalOrIpHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return (
    !h ||
    h === '127.0.0.1' ||
    h === 'localhost' ||
    h === '::1' ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(h)
  );
}

const POOL_PING_TIMEOUT_MS = 15_000;
const POOL_HEALTH_CACHE_MS = 30_000;
const TUNNEL_KEEPALIVE_INTERVAL_MS = 120_000;
let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
let consecutiveAcquireErrors = 0;
let consecutiveKeepAliveFailures = 0;
let lastHealthyQueryAt = 0;

function raceWithTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function stopKeepAlive(): void {
  if (keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

function startKeepAlive(targetPool: sql.ConnectionPool): void {
  stopKeepAlive();
  consecutiveKeepAliveFailures = 0;
  keepAliveTimer = setInterval(() => {
    if (pool !== targetPool || !targetPool.connected || connectingPromise) {
      return;
    }
    const pingPromise = targetPool.request().query('SELECT 1 AS ok');
    pingPromise.catch(() => {
      // Prevent unhandled rejection if timeout wins
    });
    raceWithTimeout(pingPromise, POOL_PING_TIMEOUT_MS, 'Keep-alive timeout')
      .then(() => {
        if (pool === targetPool) {
          consecutiveKeepAliveFailures = 0;
          lastHealthyQueryAt = Date.now();
        }
      })
      .catch(() => {
        if (pool !== targetPool) return;
        consecutiveKeepAliveFailures += 1;
        // Require 2 consecutive keep-alive misses before dropping a healthy tunnel pool
        if (consecutiveKeepAliveFailures >= 2) {
          void closePool(1500);
        }
      });
  }, TUNNEL_KEEPALIVE_INTERVAL_MS);
  if (typeof keepAliveTimer.unref === 'function') {
    keepAliveTimer.unref();
  }
}

async function closePool(maxWaitMs = 2500): Promise<void> {
  stopKeepAlive();
  tableColumnsCache.clear();
  connectedProfileVersion = -1;
  consecutiveAcquireErrors = 0;
  consecutiveKeepAliveFailures = 0;
  lastHealthyQueryAt = 0;
  if (pool) {
    const closingPool = pool;
    pool = null;
    try {
      await Promise.race([
        closingPool.close(),
        new Promise<void>((resolve) => setTimeout(resolve, maxWaitMs)),
      ]);
    } catch {
      // Ignore close errors
    }
  }
}

export async function connectAndTestIdealPos(
  input?: IdealPosConnectionInput
): Promise<IdealPosConnectResult> {
  const forceReconnect = Boolean(input?.forceReconnect);
  const callerStartedAt = Date.now();
  const prevPassword = activeProfile.password;
  if (input) {
    updateProfileWithoutConnecting(input);
  }
  const effectivePwSource: PasswordSource =
    input?.password && input.password !== '' && !isMaskedSecret(input.password)
      ? input.passwordSource || 'req.body'
      : activeProfile.passwordSource === 'env' || activeProfile.passwordSource === 'disk'
        ? activeProfile.passwordSource
        : activeProfile.password
          ? 'inMemory'
          : 'none';
  const entryPwMeta = describePasswordMeta(activeProfile.password, effectivePwSource);
  appendTunnelLog(
    'INF',
    'connect',
    `connectAndTestIdealPos invoked (forceReconnect=${forceReconnect}, pwOverwritten=${activeProfile.password !== prevPassword}, ${formatPasswordMetaLog(entryPwMeta)})`
  );

  // Strictly serialize connect/test attempts so concurrent callers never stampede SQL Server or cloudflared
  while (connectingPromise) {
    const sameVersion = profileVersion === connectingProfileVersion;
    const canJoin =
      sameVersion && (!forceReconnect || connectingStartedAt >= callerStartedAt);
    if (canJoin) {
      appendTunnelLog(
        'INF',
        'connect',
        'Joining in-flight IdealPOS connect/test attempt (skipping duplicate connect).'
      );
      const joinedRes = await connectingPromise;
      return { ...joinedRes, joinedInFlight: true };
    }
    appendTunnelLog(
      'INF',
      'connect',
      'Waiting for in-flight connect attempt to finish before retrying with updated credentials.'
    );
    try {
      await connectingPromise;
    } catch {
      // Loop back to re-check single-flight state before starting a new attempt
    }
  }

  const attemptVersion = profileVersion;

  if (!forceReconnect && authFailedProfileVersion === attemptVersion) {
    return {
      connected: false,
      server: activeProfile.tunnelHostname || activeProfile.server || null,
      database: activeProfile.database || null,
      error:
        lastAuthFailedError ||
        `SQL Server login failed for user '${activeProfile.user}'. Verify SQL credentials in Store & Staff Settings and click Test Connection to retry.`,
      errorCode: 'ELOGIN',
      stage: 'sql' as const,
      elapsedMs: 0,
      timeoutMs: SQL_CONNECT_TIMEOUT_MS,
      reusedListener: true,
      tunnelStatus: await getTunnelStatus(),
    };
  }

  if (
    !forceReconnect &&
    lastConnectFailedAt > 0 &&
    lastFailedProfileVersion === attemptVersion &&
    Date.now() - lastConnectFailedAt < SQL_RETRY_COOLDOWN_MS
  ) {
    return {
      connected: false,
      server: activeProfile.tunnelHostname || activeProfile.server || null,
      database: activeProfile.database || null,
      error:
        lastSqlError ||
        'IdealPOS SQL Server connection recently failed; waiting briefly before retrying.',
      errorCode: lastSqlErrorCode || 'ETIMEOUT',
      stage: 'sql' as const,
      elapsedMs: 0,
      timeoutMs: SQL_CONNECT_TIMEOUT_MS,
      reusedListener: true,
      tunnelStatus: await getTunnelStatus(),
    };
  }

  const runConnect = async (): Promise<IdealPosConnectResult> => {
    const totalStart = Date.now();
    const steps: IdealPosConnectStep[] = [];
    const recordStep = (
      step: string,
      status: IdealPosConnectStep['status'],
      stepStartMs: number,
      detail: string,
      logLevel?: 'INF' | 'WRN' | 'ERR'
    ) => {
      const elapsedMs = Date.now() - stepStartMs;
      steps.push({ step, status, elapsedMs, detail });
      appendTunnelLog(
        logLevel ?? (status === 'error' ? 'ERR' : 'INF'),
        'connect',
        `step=${step} status=${status} elapsedMs=${elapsedMs} ${detail}`
      );
    };

    // Fast path: reuse an already-connected pool when credentials haven't changed
    if (!forceReconnect && pool && pool.connected && connectedProfileVersion === attemptVersion) {
      if (lastHealthyQueryAt > 0 && Date.now() - lastHealthyQueryAt < POOL_HEALTH_CACHE_MS) {
        return {
          connected: true,
          server: activeProfile.tunnelHostname || `${activeProfile.server}:${activeProfile.port}`,
          database: activeProfile.database,
          stage: 'ok' as const,
          elapsedMs: Date.now() - totalStart,
          timeoutMs: SQL_CONNECT_TIMEOUT_MS,
          reusedListener: true,
          reusedPool: true,
          steps,
          tunnelStatus: await getTunnelStatus(),
        };
      }
      const pingStart = Date.now();
      try {
        const pingPromise = pool
          .request()
          .query('SELECT DB_NAME() AS dbName, @@SERVERNAME AS srvName');
        pingPromise.catch(() => {
          // Prevent unhandled rejection if timeout wins
        });
        const pingRes = await raceWithTimeout(
          pingPromise,
          POOL_PING_TIMEOUT_MS,
          `SQL pool ping timed out after ${POOL_PING_TIMEOUT_MS}ms`
        );
        const resolvedDb = pingRes.recordset?.[0]?.dbName || activeProfile.database;
        const resolvedSrv =
          pingRes.recordset?.[0]?.srvName ||
          activeProfile.tunnelHostname ||
          `${activeProfile.server}:${activeProfile.port}`;
        clearOriginHandshakeError();
        lastSqlError = null;
        lastConnectFailedAt = 0;
        consecutiveAcquireErrors = 0;
        consecutiveKeepAliveFailures = 0;
        lastHealthyQueryAt = Date.now();
        lastConnectedAt = new Date().toISOString();
        recordStep(
          'pool-ping',
          'ok',
          pingStart,
          `Reused healthy SQL pool (database=${resolvedDb} server=${resolvedSrv}).`
        );
        return {
          connected: true,
          server: String(resolvedSrv),
          database: String(resolvedDb),
          stage: 'ok' as const,
          elapsedMs: Date.now() - totalStart,
          timeoutMs: SQL_CONNECT_TIMEOUT_MS,
          reusedListener: true,
          reusedPool: true,
          steps,
          tunnelStatus: await getTunnelStatus(),
        };
      } catch (pingErr: any) {
        const pingElapsed = Date.now() - pingStart;
        const detail = `Existing SQL pool health check failed (${pingErr?.message || 'error'}); reconnecting.`;
        steps.push({ step: 'pool-ping', status: 'error', elapsedMs: pingElapsed, detail });
        appendTunnelLog(
          'WRN',
          'connect',
          `step=pool-ping status=retry elapsedMs=${pingElapsed} ${detail}`
        );
      }
    }

    const closeStart = Date.now();
    const hadExistingPool = Boolean(pool);
    await closePool(2500);
    recordStep(
      'pool-reset',
      'ok',
      closeStart,
      hadExistingPool ? 'Closed previous SQL pool.' : 'No previous SQL pool to close.'
    );

    const inferredTunnelHost =
      activeProfile.tunnelHostname ||
      (!isDirectLocalOrIpHost(activeProfile.server) ? activeProfile.server : '');

    const useTunnel = Boolean(
      inferredTunnelHost &&
        (activeProfile.cloudflareTunnelEnabled ||
          Boolean(activeProfile.tunnelHostname) ||
          !isDirectLocalOrIpHost(activeProfile.server))
    );

    let tunnelSnapshot: TunnelStatusSnapshot | undefined;
    let reusedListener = false;
    if (useTunnel) {
      const bridgeStart = Date.now();
      appendTunnelLog(
        'INF',
        'connect',
        `Checking/starting TCP bridge on 127.0.0.1:${activeProfile.localPort} -> ${inferredTunnelHost} (timeout=6000ms)`
      );
      tunnelSnapshot = await startTunnelBridge({
        storeId: activeProfile.storeId,
        storeName: activeProfile.storeName,
        tunnelId: activeProfile.tunnelId,
        tunnelHostname: inferredTunnelHost,
        localPort: activeProfile.localPort,
        originTarget: activeProfile.originTarget,
        tunnelToken: activeProfile.tunnelToken,
        autoReconnect: activeProfile.autoReconnect,
      });
      reusedListener = wasListenerReused();

      if (!tunnelSnapshot.running) {
        const msg =
          tunnelSnapshot.errorReason ||
          `Cloudflare TCP tunnel to ${inferredTunnelHost} is not active.`;
        recordStep(
          'tcp-bridge',
          'error',
          bridgeStart,
          `Bridge failed on 127.0.0.1:${activeProfile.localPort}: ${msg}`
        );
        lastSqlError = msg;
        return {
          connected: false,
          server: inferredTunnelHost,
          database: activeProfile.database,
          error: msg,
          errorCode: 'TUNNEL_BRIDGE_DOWN',
          stage: 'tunnel' as const,
          elapsedMs: Date.now() - totalStart,
          timeoutMs: 6000,
          reusedListener,
          steps,
          tunnelStatus: tunnelSnapshot,
        };
      }

      recordStep(
        'tcp-bridge',
        'ok',
        bridgeStart,
        `Listener ready on 127.0.0.1:${activeProfile.localPort} -> ${inferredTunnelHost} (source=${tunnelSnapshot.listenerSource || 'unknown'}, reused=${reusedListener})`
      );
    } else {
      tunnelSnapshot = await getTunnelStatus();
      recordStep('tcp-bridge', 'skipped', Date.now(), 'Direct SQL host mode (tunnel disabled).');
    }

    const targetHost = useTunnel ? '127.0.0.1' : activeProfile.server;
    const targetPort = useTunnel ? activeProfile.localPort : activeProfile.port;

    if (!targetHost || !activeProfile.database) {
      lastSqlError = 'SQL Host and Database name are required.';
      recordStep('config', 'error', totalStart, lastSqlError);
      return {
        connected: false,
        server: targetHost || null,
        database: activeProfile.database || null,
        error: lastSqlError,
        errorCode: 'MISSING_CONFIG',
        stage: 'config' as const,
        elapsedMs: Date.now() - totalStart,
        timeoutMs: SQL_CONNECT_TIMEOUT_MS,
        reusedListener,
        steps,
        tunnelStatus: tunnelSnapshot,
      };
    }

    if (!activeProfile.user) {
      lastSqlError =
        'SQL Username is required to connect to IdealPOS SQL Server (e.g. kwikorder).';
      lastSqlErrorCode = 'MISSING_USER';
      recordStep('config', 'error', totalStart, lastSqlError);
      return {
        connected: false,
        server: targetHost,
        database: activeProfile.database,
        error: lastSqlError,
        errorCode: 'MISSING_USER',
        stage: 'config' as const,
        elapsedMs: Date.now() - totalStart,
        timeoutMs: SQL_CONNECT_TIMEOUT_MS,
        reusedListener,
        steps,
        tunnelStatus: tunnelSnapshot,
      };
    }

    if (!activeProfile.password) {
      lastSqlError =
        'Missing saved SQL password. Enter your IdealPOS SQL password in Settings → Integrations and click Test & Connect.';
      lastSqlErrorCode = 'MISSING_PASSWORD';
      recordStep('config', 'error', totalStart, lastSqlError);
      return {
        connected: false,
        server: activeProfile.tunnelHostname || targetHost,
        database: activeProfile.database,
        error: lastSqlError,
        errorCode: 'MISSING_PASSWORD',
        stage: 'config' as const,
        elapsedMs: Date.now() - totalStart,
        timeoutMs: SQL_CONNECT_TIMEOUT_MS,
        reusedListener,
        steps,
        tunnelStatus: tunnelSnapshot,
      };
    }

    const buildSqlConfig = (timeoutMs: number): sql.config => ({
      server: targetHost,
      port: targetPort,
      database: activeProfile.database,
      user: activeProfile.user,
      password: activeProfile.password,
      connectionTimeout: timeoutMs,
      requestTimeout: 45000,
      options: {
        encrypt: activeProfile.encrypt,
        trustServerCertificate: activeProfile.trustServerCertificate,
        enableArithAbort: true,
        useUTC: true,
      },
      pool: useTunnel
        ? {
            max: 4,
            min: 0,
            idleTimeoutMillis: 180_000,
            createTimeoutMillis: 30_000,
            acquireTimeoutMillis: 40_000,
          }
        : {
            max: 6,
            min: 0,
            idleTimeoutMillis: 60_000,
          },
    });

    if (useTunnel && !reusedListener) {
      await new Promise((r) => setTimeout(r, COLD_TUNNEL_SETTLE_MS));
    }

    const maxAttempts = useTunnel ? 3 : 1;
    let lastErr: any = null;
    let lastSqlStart = Date.now();
    let lastAttemptTimeout = SQL_CONNECT_TIMEOUT_MS;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const attemptTimeout = attempt === 1 ? SQL_CONNECT_TIMEOUT_MS : TRANSIENT_RETRY_TIMEOUT_MS;
      lastAttemptTimeout = attemptTimeout;
      const sqlStart = Date.now();
      lastSqlStart = sqlStart;

      const attemptPwMeta = describePasswordMeta(activeProfile.password, effectivePwSource);
      appendTunnelLog(
        'INF',
        'connect',
        `Attempting mssql handshake attempt=${attempt}/${maxAttempts} target=${targetHost}:${targetPort} db=${activeProfile.database} user=${activeProfile.user} hasPassword=${Boolean(activeProfile.password)} ${formatPasswordMetaLog(attemptPwMeta)} encrypt=${activeProfile.encrypt} trustCert=${activeProfile.trustServerCertificate} connectionTimeoutMs=${attemptTimeout}`
      );

      let nextPool: sql.ConnectionPool | null = null;
      try {
        nextPool = new sql.ConnectionPool(buildSqlConfig(attemptTimeout));
        const currentAttemptPool = nextPool;
        nextPool.on('error', (err) => {
          if (pool !== currentAttemptPool) return;
          const msg = err?.message || 'SQL pool error';
          if (
            /Failed to acquire a connection|Failed to connect.*in \d+ms|ETIMEOUT|ESOCKET|ECONNRESET|Connection lost|socket hang up/i.test(
              msg
            )
          ) {
            consecutiveAcquireErrors += 1;
            appendTunnelLog(
              'WRN',
              'sql-pool',
              `Transient pool error (${consecutiveAcquireErrors}/3): ${msg}`
            );
            if (consecutiveAcquireErrors >= 3) {
              appendTunnelLog(
                'WRN',
                'sql-pool',
                'Resetting unresponsive SQL pool after 3 consecutive tunnel/acquire errors.'
              );
              void closePool(1500);
            }
            return;
          }
          if (currentAttemptPool.connected) {
            appendTunnelLog('WRN', 'sql-pool', msg);
          } else {
            lastSqlError = msg;
            appendTunnelLog('ERR', 'sql-pool', msg);
          }
        });
        await nextPool.connect();
        recordStep(
          'mssql-connect',
          'ok',
          sqlStart,
          `TDS handshake & login succeeded on ${targetHost}:${targetPort} (attempt=${attempt}/${maxAttempts}, timeout=${attemptTimeout}ms).`
        );

        const queryStart = Date.now();
        const checkRes = await nextPool
          .request()
          .query('SELECT DB_NAME() AS dbName, @@SERVERNAME AS srvName');
        pool = nextPool;
        connectedProfileVersion = attemptVersion;
        consecutiveAcquireErrors = 0;
        if (useTunnel) {
          startKeepAlive(nextPool);
        }
        clearOriginHandshakeError();
        lastSqlError = null;
        lastSqlErrorCode = null;
        lastAuthFailedError = null;
        authFailedProfileVersion = -1;
        lastFailedProfileVersion = -1;
        lastConnectFailedAt = 0;
        lastHealthyQueryAt = Date.now();
        lastConnectedAt = new Date().toISOString();

        const resolvedDb = checkRes.recordset?.[0]?.dbName || activeProfile.database;
        const resolvedSrv =
          checkRes.recordset?.[0]?.srvName ||
          (activeProfile.tunnelHostname
            ? `${activeProfile.tunnelHostname} (via 127.0.0.1:${targetPort})`
            : `${targetHost}:${targetPort}`);

        recordStep(
          'mssql-verify',
          'ok',
          queryStart,
          `Verified database=${resolvedDb} server=${resolvedSrv}`
        );

        return {
          connected: true,
          server: String(resolvedSrv),
          database: String(resolvedDb),
          stage: 'ok' as const,
          elapsedMs: Date.now() - totalStart,
          timeoutMs: attemptTimeout,
          reusedListener,
          steps,
          tunnelStatus: tunnelSnapshot ?? (await getTunnelStatus()),
        };
      } catch (err: any) {
        lastErr = err;
        if (nextPool) {
          if (pool === nextPool) {
            await closePool(1500);
          } else {
            try {
              await Promise.race([
                nextPool.close(),
                new Promise<void>((resolve) => setTimeout(resolve, 1500)),
              ]);
            } catch {
              // Ignore close errors for failed attempt pool
            }
          }
        }
        const rawCode = String(err?.code || err?.originalError?.code || err?.name || 'SQL_ERROR');
        const rawMsg = err?.message || 'Unable to connect to IdealPOS SQL Server.';
        const isTransient =
          /ETIMEOUT|ESOCKET|ECONNRESET|Failed to connect.*in \d+ms|timed out|Connection lost|socket hang up/i.test(
            `${rawCode} ${rawMsg}`
          ) && !/ELOGIN/i.test(rawCode);

        // If credentials changed mid-flight, stop retrying the stale profile immediately
        if (profileVersion !== attemptVersion) {
          break;
        }

        if (attempt < maxAttempts && isTransient) {
          const hasOriginErr = useTunnel && Boolean(getRecentOriginHandshakeError(30_000));
          const bridgeRunning = !useTunnel || Boolean(tunnelSnapshot?.running);
          const isHandshakeTimeout = /ETIMEOUT|Failed to connect.*in \d+ms|timed out/i.test(
            `${rawCode} ${rawMsg}`
          );
          const shouldRestartBridge =
            useTunnel && (reusedListener || hasOriginErr || !bridgeRunning || isHandshakeTimeout);

          if (shouldRestartBridge) {
            appendTunnelLog(
              'WRN',
              'connect',
              `Transient SQL handshake error [${rawCode}] on attempt ${attempt}/${maxAttempts} (${rawMsg}); restarting cloudflared TCP bridge before retry...`
            );
            tunnelSnapshot = await restartTunnelBridge({
              storeId: activeProfile.storeId,
              storeName: activeProfile.storeName,
              tunnelId: activeProfile.tunnelId,
              tunnelHostname: inferredTunnelHost,
              localPort: activeProfile.localPort,
              originTarget: activeProfile.originTarget,
              tunnelToken: activeProfile.tunnelToken,
              autoReconnect: activeProfile.autoReconnect,
            });
            reusedListener = wasListenerReused();
            await new Promise((r) => setTimeout(r, TRANSIENT_RETRY_DELAY_MS));
          } else {
            appendTunnelLog(
              'WRN',
              'connect',
              `Transient SQL handshake error [${rawCode}] on attempt ${attempt}/${maxAttempts} (${rawMsg}); retrying handshake on existing fresh listener in ${TRANSIENT_RETRY_DELAY_MS}ms...`
            );
            await new Promise((r) => setTimeout(r, TRANSIENT_RETRY_DELAY_MS));
          }
          continue;
        }
        break;
      }
    }

    lastConnectFailedAt = Date.now();
    lastFailedProfileVersion = attemptVersion;
    if (useTunnel) {
      // Allow cloudflared stderr chunk to flush before checking origin handshake failures
      await new Promise((r) => setTimeout(r, 120));
    }
    const rawCode = String(lastErr?.code || lastErr?.originalError?.code || lastErr?.name || 'SQL_ERROR');
    const rawMsg = lastErr?.message || 'Unable to connect to IdealPOS SQL Server.';
    const errInfo = lastErr?.originalError?.info || {};
    const sqlNumber = lastErr?.number ?? errInfo?.number;
    const sqlState = lastErr?.state ?? errInfo?.state;
    const sqlClass = lastErr?.class ?? errInfo?.class;
    const sqlServerName = typeof errInfo?.serverName === 'string' ? errInfo.serverName : '';
    const sqlMetaParts: string[] = [];
    if (sqlNumber !== undefined && sqlNumber !== null) sqlMetaParts.push(`number=${sqlNumber}`);
    if (sqlState !== undefined && sqlState !== null) sqlMetaParts.push(`state=${sqlState}`);
    if (sqlClass !== undefined && sqlClass !== null) sqlMetaParts.push(`class=${sqlClass}`);
    if (sqlServerName) sqlMetaParts.push(`sqlServer=${sqlServerName}`);
    const sqlMetaTag = sqlMetaParts.length > 0 ? ` [${sqlMetaParts.join(' ')}]` : '';
    lastSqlErrorCode = rawCode;
    const recentOriginErr = useTunnel ? getRecentOriginHandshakeError(30_000) : null;
    const isResetOrSocket = /ECONNRESET|ESOCKET|Connection lost|socket hang up/i.test(
      `${rawCode} ${rawMsg}`
    );
    const isTimeout = /ETIMEOUT|Failed to connect.*in \d+ms|timed out/i.test(
      `${rawCode} ${rawMsg}`
    );
    const isLoginFailure = /ELOGIN/i.test(rawCode) || /Login failed for user/i.test(rawMsg);
    if (isLoginFailure) {
      authFailedProfileVersion = attemptVersion;
    }
    const hasEdgeWhitespace =
      Boolean(activeProfile.password) &&
      activeProfile.password !== activeProfile.password.trim();
    const stateHint =
      sqlState === 8
        ? ' (SQL Server state 8: password did not match)'
        : sqlState === 5
          ? ' (SQL Server state 5: login name not found)'
          : sqlState === 7
            ? ' (SQL Server state 7: login is disabled)'
            : sqlState === 58
              ? ' (SQL Server state 58: SQL Server is in Windows-only auth mode; enable Mixed Mode)'
              : sqlState === 38
                ? ' (SQL Server state 38: cannot open requested database)'
                : '';
    const loginHint = isLoginFailure
      ? !activeProfile.password
        ? ' (no SQL password is saved for this profile — re-enter the password in Store & Staff Settings)'
        : `${stateHint} (verify SQL password, Mixed Mode auth, and db_datareader access on database '${activeProfile.database}'${hasEdgeWhitespace ? '; note: saved password contains leading or trailing whitespace' : ''})`
      : '';
    const timeoutHint =
      isTimeout && useTunnel
        ? ' (remote store SQL Server did not reply in time — verify store internet stability, SQL Server TCP/IP port 1433, and Windows Firewall)'
        : '';
    const sqlElapsed = Date.now() - lastSqlStart;

    let errMsg: string;
    if (useTunnel) {
      if (recentOriginErr && (isResetOrSocket || isTimeout)) {
        errMsg = `Cloudflare TCP bridge on 127.0.0.1:${targetPort} (reused=${reusedListener}) could not reach origin ${inferredTunnelHost}: ${recentOriginErr} [sqlError=${rawCode}: ${rawMsg}${sqlMetaTag}, elapsed=${sqlElapsed}ms, timeout=${lastAttemptTimeout}ms]`;
      } else {
        errMsg = `Cloudflare TCP bridge is listening on 127.0.0.1:${targetPort} (reused=${reusedListener}), but SQL Server handshake failed [${rawCode}]${sqlMetaTag} after ${sqlElapsed}ms (timeout=${lastAttemptTimeout}ms): ${rawMsg}${loginHint}${timeoutHint}`;
      }
    } else {
      errMsg = `SQL Server connection failed [${rawCode}]${sqlMetaTag} after ${sqlElapsed}ms (timeout=${lastAttemptTimeout}ms): ${rawMsg}${loginHint}${timeoutHint}`;
    }

    if (isLoginFailure) {
      lastAuthFailedError = errMsg;
    }
    recordStep('mssql-connect', 'error', lastSqlStart, errMsg, isLoginFailure ? 'WRN' : 'ERR');
    lastSqlError = errMsg;
    return {
      connected: false,
      server: activeProfile.tunnelHostname || targetHost,
      database: activeProfile.database,
      error: errMsg,
      errorCode: rawCode,
      stage: 'sql' as const,
      elapsedMs: Date.now() - totalStart,
      timeoutMs: lastAttemptTimeout,
      reusedListener,
      steps,
      tunnelStatus: tunnelSnapshot ?? (await getTunnelStatus()),
    };
  };

  connectingProfileVersion = attemptVersion;
  connectingStartedAt = Date.now();
  const myPromise = runConnect();
  connectingPromise = myPromise;
  try {
    return await myPromise;
  } finally {
    if (connectingPromise === myPromise) {
      connectingPromise = null;
      connectingProfileVersion = -1;
      connectingStartedAt = 0;
    }
  }
}

export async function getActivePool(): Promise<sql.ConnectionPool | null> {
  if (pool && pool.connected) {
    return pool;
  }
  if (authFailedProfileVersion === profileVersion) {
    return null;
  }
  if (lastConnectFailedAt > 0 && Date.now() - lastConnectFailedAt < SQL_RETRY_COOLDOWN_MS) {
    return null;
  }
  if (hasConfiguredSqlProfile()) {
    const res = await connectAndTestIdealPos();
    if (res.connected && pool && pool.connected) {
      return pool;
    }
  }
  return null;
}

export async function disconnectIdealPos(): Promise<void> {
  await closePool();
  await stopTunnelBridge();
  lastSqlError = 'Disconnected by administrator.';
}

export async function getIdealPosStatus() {
  const tunnelStatus = await getTunnelStatus();
  const connected = Boolean(pool && pool.connected);

  let errorMessage: string | undefined;
  let errorCode: string | null = connected ? null : lastSqlErrorCode;
  if (!connected) {
    if (lastSqlError) {
      errorMessage = lastSqlError;
    } else if (
      activeProfile.database &&
      activeProfile.user &&
      (activeProfile.tunnelHostname || activeProfile.server) &&
      !activeProfile.password
    ) {
      errorCode = 'MISSING_PASSWORD';
      errorMessage =
        'Missing saved SQL password. Enter your IdealPOS SQL password in Settings → Integrations and click Test & Connect.';
    } else if (!hasConfiguredSqlProfile()) {
      errorMessage =
        'Configure Cloudflare Tunnel & IdealPOS SQL credentials in Store & Staff Settings to connect live.';
    } else {
      errorMessage = 'IdealPOS SQL connection not active yet.';
    }
  }

  return {
    connected,
    isLive: connected,
    isDemoMode: false,
    offlineCached: !connected,
    server: activeProfile.tunnelHostname || activeProfile.server || null,
    database: activeProfile.database || 'IPSTransaction',
    storeId: activeProfile.storeId,
    lastConnectedAt,
    tunnelStatus,
    errorCode,
    error: errorMessage,
    tunnelLogs: getTunnelLogs().slice(-20),
  };
}

export async function getTableColumns(
  activePool: sql.ConnectionPool,
  tableName: string
): Promise<Set<string>> {
  const key = `${activeProfile.database}:${tableName}`.toLowerCase();
  const cached = tableColumnsCache.get(key);
  if (cached) return cached;

  const res = await activePool
    .request()
    .input('tableName', sql.NVarChar(128), tableName)
    .query(
      `SELECT COLUMN_NAME
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_NAME = @tableName`
    );

  const cols = new Set<string>(
    (res.recordset || []).map((r: any) => String(r.COLUMN_NAME))
  );
  tableColumnsCache.set(key, cols);
  return cols;
}

export function pickColumn(cols: Set<string>, candidates: string[]): string | null {
  for (const cand of candidates) {
    for (const actual of cols) {
      if (actual.toLowerCase() === cand.toLowerCase()) {
        return actual;
      }
    }
  }
  return null;
}

export async function listIdealPosTables(
  activePool: sql.ConnectionPool
): Promise<string[]> {
  const res = await activePool.request().query(
    `SELECT TABLE_NAME
     FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_TYPE = 'BASE TABLE'
     ORDER BY TABLE_NAME`
  );
  return (res.recordset || []).map((r: any) => String(r.TABLE_NAME));
}

export async function queryIdealPosTableSafe(
  activePool: sql.ConnectionPool,
  requestedTable: string,
  limit = 100
): Promise<{
  columns: string[];
  rows: Record<string, unknown>[];
  count: number;
}> {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 250);

  // Strict allowlist validation against INFORMATION_SCHEMA.TABLES (prevents SQL injection)
  const metaRes = await activePool
    .request()
    .input('tableName', sql.NVarChar(128), requestedTable)
    .query(
      `SELECT TABLE_SCHEMA, TABLE_NAME
       FROM INFORMATION_SCHEMA.TABLES
       WHERE TABLE_TYPE = 'BASE TABLE'
         AND LOWER(TABLE_NAME) = LOWER(@tableName)`
    );

  const matched = metaRes.recordset?.[0];
  if (!matched) {
    throw new Error(`Table "${requestedTable}" was not found in database.`);
  }

  const schemaIdent = `[${String(matched.TABLE_SCHEMA).replace(/\]/g, ']]')}]`;
  const tableIdent = `[${String(matched.TABLE_NAME).replace(/\]/g, ']]')}]`;

  const rowsRes = await activePool
    .request()
    .input('limitCount', sql.Int, safeLimit)
    .query(`SELECT TOP (@limitCount) * FROM ${schemaIdent}.${tableIdent}`);

  const rows = rowsRes.recordset || [];
  let columns: string[] = [];
  if (rows.length > 0) {
    columns = Object.keys(rows[0]);
  } else {
    const colSet = await getTableColumns(activePool, String(matched.TABLE_NAME));
    columns = Array.from(colSet);
  }

  return {
    columns,
    rows,
    count: rows.length,
  };
}

const BRISBANE_OFFSET_MS = 10 * 60 * 60 * 1000;

/**
 * Converts a naive SQL Server DATETIME (stored in local Townsville/Brisbane wall-clock time
 * and read by tedious with useUTC: true) into a true UTC Date instant.
 */
export function sqlLocalDateTimeToDate(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return null;
    return new Date(val.getTime() - BRISBANE_OFFSET_MS);
  }
  const str = String(val).trim();
  if (!str) return null;
  const d = new Date(str);
  if (isNaN(d.getTime())) return null;
  return new Date(d.getTime() - BRISBANE_OFFSET_MS);
}

/**
 * Extracts YYYY-MM-DD directly from a SQL DATE / DATETIME value without timezone double-shifting.
 */
export function sqlDateToYmd(val: unknown): string {
  if (!val) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    return val.toISOString().slice(0, 10);
  }
  const str = String(val).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const d = new Date(str);
  return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

export { sql };
