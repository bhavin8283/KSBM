import { spawn, execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export interface TunnelBridgeConfig {
  storeId?: string;
  storeName?: string;
  tunnelId?: string;
  tunnelHostname: string;
  localPort: number;
  originTarget?: string;
  protocol?: string;
  tunnelToken?: string;
  autoReconnect?: boolean;
}

export interface TunnelStatusSnapshot {
  installed: boolean;
  running: boolean;
  service: 'cloudflared';
  status: 'Active' | 'Inactive' | 'Connecting' | 'Error';
  storeId: string;
  storeName: string;
  tunnelId: string;
  tunnelHostname: string;
  originTarget: string;
  localPort: number;
  edgeLocation?: string;
  uptime?: string;
  latencyMs?: number;
  lastHeartbeat?: string;
  errorReason?: string;
  listenerSource?: 'managed' | 'external' | 'none';
  reusedExistingListener?: boolean;
}

const CLOUDFLARED_DOWNLOAD_URL =
  'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64';

const MAX_LOG_LINES = 250;
const BIN_DIR = path.resolve(os.tmpdir(), 'ksbm-bin');
const LOCAL_BIN_PATH = path.resolve(BIN_DIR, 'cloudflared');

let childProc: ChildProcess | null = null;
let activeChildHostname = '';
let activeChildPort = 0;
let managedListenerReady = false;
let externalListenerActive = false;
let lastReusedExistingListener = false;
let startedAt: number | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let manualStopRequested = false;
let bridgeOpQueue: Promise<void> = Promise.resolve();
let lastRestartCompletedAt = 0;
let lastRestartHostname = '';
let lastRestartPort = 0;

function isManagedChildAlive(): boolean {
  return Boolean(childProc && childProc.exitCode === null && childProc.signalCode === null);
}

function runSerializedBridgeOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = bridgeOpQueue.then(fn, fn);
  bridgeOpQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function waitForProcessExit(proc: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (proc.exitCode !== null || proc.signalCode !== null) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (exited: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.removeListener('exit', onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    proc.once('exit', onExit);
  });
}

async function waitForPortClosed(host: string, port: number, maxWaitMs = 1200): Promise<void> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const open = await isTcpPortOpen(host, port, 150);
    if (!open) return;
    await new Promise((r) => setTimeout(r, 120));
  }
}

let activeConfig: TunnelBridgeConfig = {
  storeId: process.env.KSBM_STORE_ID || 'kwik-stop-queens-rd',
  storeName: process.env.KSBM_STORE_NAME || 'Kwik Stop',
  tunnelId: 'not-configured',
  tunnelHostname: (process.env.CLOUDFLARE_TUNNEL_HOSTNAME || '').trim(),
  localPort: Number(process.env.CLOUDFLARE_LOCAL_PORT) || 14333,
  originTarget: 'tcp://127.0.0.1:1433',
  protocol: 'tcp',
  autoReconnect: true,
};

let statusState: TunnelStatusSnapshot['status'] = 'Inactive';
let lastErrorReason = 'Tunnel bridge not started yet.';
let lastOriginHandshakeError = '';
let lastOriginErrorAt = 0;
let lastBindConflict = false;
let lastEdgeLocation = '';
let lastLatencyMs: number | undefined;
let lastHeartbeat: string | undefined;
let resolvedBinaryPath: string | null = null;

const logBuffer: string[] = [];

export function clearOriginHandshakeError(): void {
  lastOriginHandshakeError = '';
  lastOriginErrorAt = 0;
}

export function getRecentOriginHandshakeError(withinMs = 60_000): string | null {
  if (!lastOriginHandshakeError || !lastOriginErrorAt) return null;
  if (Date.now() - lastOriginErrorAt > withinMs) return null;
  return lastOriginHandshakeError;
}

function lowerHasOriginHandshakeError(line: string): boolean {
  const low = line.toLowerCase();
  return (
    low.includes('websocket: bad handshake') ||
    low.includes('failed to connect to origin') ||
    low.includes('error code: 1033') ||
    low.includes('unable to reach origin') ||
    low.includes('context deadline exceeded') ||
    low.includes('tls handshake timeout') ||
    low.includes('gateway timeout') ||
    low.includes('no such host') ||
    low.includes('i/o timeout') ||
    low.includes('dial tcp') ||
    low.includes('connection refused') ||
    low.includes('bad gateway') ||
    low.includes('service unavailable')
  );
}

export function appendTunnelLog(
  level: 'INF' | 'WRN' | 'ERR',
  component: string,
  message: string
): void {
  const ts = new Date().toISOString();
  const line = `${ts} ${level} component=${component} ${message}`;
  logBuffer.push(line);
  if (logBuffer.length > MAX_LOG_LINES) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_LINES);
  }
  if (level === 'ERR') {
    console.error(`[ksbm-tunnel] ${line}`);
  } else if (level === 'WRN') {
    console.warn(`[ksbm-tunnel] ${line}`);
  } else {
    console.log(`[ksbm-tunnel] ${line}`);
  }
}

function appendLog(level: 'INF' | 'WRN' | 'ERR', component: string, message: string): void {
  appendTunnelLog(level, component, message);
}

export function wasListenerReused(): boolean {
  return lastReusedExistingListener;
}

export function isValidTunnelHostname(hostname: string): boolean {
  const trimmed = hostname.trim();
  if (!trimmed || trimmed.length > 253) return false;
  if (trimmed.startsWith('-') || trimmed.startsWith('.') || trimmed.includes('..')) return false;
  return /^[a-zA-Z0-9.-]+$/.test(trimmed) && trimmed.includes('.');
}

export function sanitizeLocalPort(portValue: unknown, fallback = 14333): number {
  const num = Number(portValue);
  if (!Number.isInteger(num) || num < 1024 || num > 65535) {
    return fallback;
  }
  return num;
}

export function isTcpPortOpen(host: string, port: number, timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

async function waitForPortOpen(host: string, port: number, maxWaitMs = 6000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (await isTcpPortOpen(host, port, 600)) {
      return true;
    }
    if (!childProc || statusState === 'Error') {
      return false;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function findSystemCloudflared(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('which', ['cloudflared'], (err, stdout) => {
      if (!err && stdout && stdout.trim()) {
        resolve(stdout.trim());
        return;
      }
      resolve(null);
    });
  });
}

async function ensureCloudflaredBinary(): Promise<string> {
  if (resolvedBinaryPath && fs.existsSync(resolvedBinaryPath)) {
    return resolvedBinaryPath;
  }

  const sysPath = await findSystemCloudflared();
  if (sysPath) {
    resolvedBinaryPath = sysPath;
    appendLog('INF', 'binary', `Detected system cloudflared at ${sysPath}`);
    return sysPath;
  }

  // Confine downloaded binary strictly inside BIN_DIR
  const safePath = path.resolve(BIN_DIR, 'cloudflared');
  if (!safePath.startsWith(BIN_DIR + path.sep)) {
    throw new Error('Unsafe binary path resolution');
  }

  if (fs.existsSync(safePath)) {
    const stat = await fsp.stat(safePath);
    if (stat.size > 1_000_000) {
      await fsp.chmod(safePath, 0o755);
      resolvedBinaryPath = safePath;
      return safePath;
    }
  }

  if (process.arch !== 'x64' && process.arch !== 'arm64') {
    throw new Error(`Unsupported CPU architecture (${process.arch}) for automatic cloudflared install.`);
  }

  const downloadUrl =
    process.arch === 'arm64'
      ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64'
      : CLOUDFLARED_DOWNLOAD_URL;

  await fsp.mkdir(BIN_DIR, { recursive: true });
  appendLog('INF', 'binary', `Downloading cloudflared client binary (${process.arch})...`);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(downloadUrl, {
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Failed to download cloudflared binary (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1_000_000) {
      throw new Error('Downloaded cloudflared binary appears incomplete.');
    }
    const tmpPath = path.resolve(BIN_DIR, `cloudflared.tmp.${process.pid}`);
    await fsp.writeFile(tmpPath, buf, { mode: 0o755 });
    await fsp.rename(tmpPath, safePath);
    await fsp.chmod(safePath, 0o755);
    resolvedBinaryPath = safePath;
    appendLog('INF', 'binary', `cloudflared installed at ${safePath} (${Math.round(buf.length / 1024 / 1024)} MB)`);
    return safePath;
  } finally {
    clearTimeout(timeoutId);
  }
}

function formatUptime(ms: number | null): string | undefined {
  if (!ms) return undefined;
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  return `${hrs}h ${mins}m ${rem}s`;
}

export function getTunnelConfig(): TunnelBridgeConfig {
  return { ...activeConfig };
}

export function getTunnelLogs(): string[] {
  if (logBuffer.length === 0) {
    return [
      `${new Date().toISOString()} INF component=tunnel Ready. Configure Cloudflare Tunnel hostname (e.g. mssql.kwikstop.com.au) and click Start/Connect.`,
    ];
  }
  return [...logBuffer];
}

export async function getTunnelStatus(): Promise<TunnelStatusSnapshot> {
  const installed =
    Boolean(resolvedBinaryPath && fs.existsSync(resolvedBinaryPath)) ||
    fs.existsSync(LOCAL_BIN_PATH) ||
    Boolean(await findSystemCloudflared());

  const hasManagedChild = isManagedChildAlive();
  // Avoid opening throwaway TCP sockets to cloudflared access tcp when our managed child already announced it is listening
  const portOpen =
    hasManagedChild && managedListenerReady && activeChildPort === activeConfig.localPort
      ? true
      : activeConfig.localPort > 0
        ? await isTcpPortOpen('127.0.0.1', activeConfig.localPort, 400)
        : false;

  const running = portOpen && (hasManagedChild || externalListenerActive || Boolean(activeConfig.tunnelHostname));
  if (portOpen && !hasManagedChild) {
    externalListenerActive = true;
  } else if (!portOpen) {
    externalListenerActive = false;
  }

  if (running && statusState === 'Connecting') {
    statusState = 'Active';
    lastHeartbeat = new Date().toISOString();
  }
  const recentOriginErr = getRecentOriginHandshakeError(120_000);
  const effectiveStatus: TunnelStatusSnapshot['status'] = running
    ? (recentOriginErr ? 'Error' : 'Active')
    : statusState;

  const listenerSource: 'managed' | 'external' | 'none' = !portOpen
    ? 'none'
    : hasManagedChild
      ? 'managed'
      : 'external';

  return {
    installed,
    running,
    service: 'cloudflared',
    status: effectiveStatus,
    storeId: activeConfig.storeId || 'kwik-stop-queens-rd',
    storeName: activeConfig.storeName || 'Kwik Stop',
    tunnelId: activeConfig.tunnelId || 'not-configured',
    tunnelHostname: activeConfig.tunnelHostname || '',
    originTarget: activeConfig.originTarget || 'tcp://127.0.0.1:1433',
    localPort: activeConfig.localPort || 14333,
    edgeLocation: lastEdgeLocation || undefined,
    uptime: running ? formatUptime(startedAt) : undefined,
    latencyMs: lastLatencyMs,
    lastHeartbeat,
    errorReason: running ? (recentOriginErr || undefined) : lastErrorReason,
    listenerSource,
    reusedExistingListener: lastReusedExistingListener,
  };
}

async function stopTunnelBridgeInternal(): Promise<TunnelStatusSnapshot> {
  manualStopRequested = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const proc = childProc;
  const portToRelease = activeChildPort;
  childProc = null;
  activeChildHostname = '';
  activeChildPort = 0;
  managedListenerReady = false;

  if (proc && proc.exitCode === null && proc.signalCode === null) {
    appendLog('INF', 'tunnel', `Stopping cloudflared TCP listener (pid=${proc.pid ?? 'unknown'})...`);
    try {
      proc.kill('SIGTERM');
    } catch {
      // Process may already have exited
    }
    const exited = await waitForProcessExit(proc, 1200);
    if (!exited && proc.exitCode === null && proc.signalCode === null) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Ignore kill error
      }
      await waitForProcessExit(proc, 800);
    }
    if (portToRelease > 0) {
      await waitForPortClosed('127.0.0.1', portToRelease, 1000);
    }
  }
  externalListenerActive = false;
  lastReusedExistingListener = false;
  lastBindConflict = false;
  startedAt = null;
  clearOriginHandshakeError();
  statusState = 'Inactive';
  lastErrorReason = 'Tunnel stopped by administrator.';
  return getTunnelStatus();
}

export function stopTunnelBridge(): Promise<TunnelStatusSnapshot> {
  return runSerializedBridgeOp(() => stopTunnelBridgeInternal());
}

async function startTunnelBridgeInternal(
  partialConfig?: Partial<TunnelBridgeConfig>
): Promise<TunnelStatusSnapshot> {
  if (partialConfig) {
    activeConfig = {
      ...activeConfig,
      ...partialConfig,
      tunnelHostname: (partialConfig.tunnelHostname ?? activeConfig.tunnelHostname ?? '').trim(),
      localPort: sanitizeLocalPort(partialConfig.localPort ?? activeConfig.localPort, 14333),
    };
  }

  const hostname = activeConfig.tunnelHostname.trim();
  if (!hostname) {
    statusState = 'Inactive';
    lastErrorReason = 'Cloudflare Public Tunnel Hostname is not configured.';
    appendLog('WRN', 'tunnel', lastErrorReason);
    return getTunnelStatus();
  }

  if (!isValidTunnelHostname(hostname)) {
    statusState = 'Error';
    lastErrorReason = `Invalid Cloudflare Tunnel hostname "${hostname}". Expected a valid domain such as mssql.kwikstop.com.au.`;
    appendLog('ERR', 'tunnel', lastErrorReason);
    return getTunnelStatus();
  }

  const localPort = sanitizeLocalPort(activeConfig.localPort, 14333);
  const hasManagedChild = isManagedChildAlive();
  const childMatchesConfig =
    hasManagedChild &&
    activeChildPort === localPort &&
    (!activeChildHostname || activeChildHostname.toLowerCase() === hostname.toLowerCase());

  // 1. Reuse managed child listener immediately without opening a dummy WebSocket probe
  if (childMatchesConfig && managedListenerReady) {
    lastReusedExistingListener = true;
    externalListenerActive = false;
    statusState = 'Active';
    lastHeartbeat = new Date().toISOString();
    appendLog(
      'INF',
      'tunnel',
      `Reusing existing managed cloudflared listener (pid=${childProc?.pid ?? 'unknown'}) on 127.0.0.1:${localPort} -> ${hostname}`
    );
    return getTunnelStatus();
  }

  const portAlreadyOpen =
    childMatchesConfig && managedListenerReady
      ? true
      : await isTcpPortOpen('127.0.0.1', localPort, 600);

  // 2. Reuse external/pre-existing TCP listener instead of spawning a duplicate cloudflared process
  if (!hasManagedChild && portAlreadyOpen) {
    lastReusedExistingListener = true;
    externalListenerActive = true;
    if (!startedAt) startedAt = Date.now();
    statusState = 'Active';
    lastHeartbeat = new Date().toISOString();
    lastErrorReason = '';
    appendLog(
      'INF',
      'tunnel',
      `Reusing existing external TCP listener already bound on 127.0.0.1:${localPort} (skipping duplicate cloudflared spawn for ${hostname})`
    );
    return getTunnelStatus();
  }

  // 3. Stop previous managed child only if config changed or listener port is dead
  if (childProc) {
    appendLog(
      'WRN',
      'tunnel',
      `Restarting managed cloudflared listener (prev=${activeChildHostname || 'unset'}:${activeChildPort}, next=${hostname}:${localPort}, portOpen=${portAlreadyOpen})`
    );
    await stopTunnelBridgeInternal();
  }

  manualStopRequested = false;
  lastReusedExistingListener = false;
  lastBindConflict = false;
  clearOriginHandshakeError();
  statusState = 'Connecting';
  lastErrorReason = `Starting cloudflared TCP bridge to ${hostname} on 127.0.0.1:${localPort}...`;
  appendLog('INF', 'tunnel', lastErrorReason);

  let binPath: string;
  try {
    binPath = await ensureCloudflaredBinary();
  } catch (err: any) {
    statusState = 'Error';
    lastErrorReason = err?.message || 'Failed to prepare cloudflared client binary.';
    appendLog('ERR', 'binary', lastErrorReason);
    return getTunnelStatus();
  }

  const args = [
    'access',
    'tcp',
    '--hostname',
    hostname,
    '--url',
    `127.0.0.1:${localPort}`,
  ];

  appendLog('INF', 'tunnel', `Spawning: cloudflared ${args.join(' ')}`);

  const startMs = Date.now();
  const proc = spawn(binPath, args, {
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  childProc = proc;
  activeChildHostname = hostname;
  activeChildPort = localPort;
  managedListenerReady = false;
  externalListenerActive = false;
  startedAt = Date.now();

  const handleOutput = (chunk: Buffer, isStderr: boolean) => {
    const lines = chunk
      .toString('utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    for (const line of lines) {
      const low = line.toLowerCase();
      const upper = line.toUpperCase();
      const isBindInUse =
        low.includes('address already in use') || low.includes('eaddrinuse');
      const level: 'INF' | 'WRN' | 'ERR' = isBindInUse
        ? 'WRN'
        : upper.includes('ERR') || upper.includes('FAILED') || upper.includes('FATAL')
          ? 'ERR'
          : upper.includes('WRN') || upper.includes('WARN')
            ? 'WRN'
            : isStderr
              ? 'INF'
              : 'INF';

      const edgeMatch = line.match(/location=([A-Za-z0-9_-]+)/i);
      if (edgeMatch) {
        lastEdgeLocation = edgeMatch[1];
      }

      if (low.includes('start websocket listener') && childProc === proc) {
        managedListenerReady = true;
      }

      if (isBindInUse) {
        lastBindConflict = true;
        lastErrorReason = `Port 127.0.0.1:${localPort} is already bound by another process; reusing existing listener instead of spawning a duplicate.`;
        appendLog('WRN', 'tunnel', lastErrorReason);
      } else {
        appendLog(level, 'cloudflared', line);
        if (line.includes('https://') && low.includes('cloudflareaccess.com')) {
          statusState = 'Error';
          lastErrorReason =
            'Cloudflare Access requires interactive browser login on this hostname. Add a Bypass or Service Auth policy in Cloudflare Zero Trust for TCP client access.';
          lastOriginHandshakeError = lastErrorReason;
          lastOriginErrorAt = Date.now();
        } else if (lowerHasOriginHandshakeError(line)) {
          lastOriginHandshakeError =
            `Remote store Cloudflare Tunnel is offline or unreachable (origin websocket handshake failed: ${line}). Check cloudflared on the store IdealPOS computer.`;
          lastOriginErrorAt = Date.now();
          lastErrorReason = lastOriginHandshakeError;
        } else if (level === 'ERR') {
          lastErrorReason = line;
        }
      }
    }
  };

  proc.stdout?.on('data', (d: Buffer) => handleOutput(d, false));
  proc.stderr?.on('data', (d: Buffer) => handleOutput(d, true));

  proc.on('exit', (code, signal) => {
    const isCurrentProc = childProc === proc;
    const hadBindConflict = lastBindConflict;
    if (isCurrentProc) {
      childProc = null;
      activeChildHostname = '';
      activeChildPort = 0;
      managedListenerReady = false;
      startedAt = null;
    }
    if (!manualStopRequested && isCurrentProc) {
      if (hadBindConflict) {
        appendLog(
          'WRN',
          'tunnel',
          `Duplicate cloudflared exited due to port ${localPort} already in use (code=${code ?? 'null'}). Auto-reconnect suppressed.`
        );
        void isTcpPortOpen('127.0.0.1', localPort, 500).then((open) => {
          if (open) {
            externalListenerActive = true;
            lastReusedExistingListener = true;
            statusState = 'Active';
            lastErrorReason = '';
          } else {
            statusState = 'Error';
            lastErrorReason = `Port 127.0.0.1:${localPort} reported in use, but TCP probe failed.`;
          }
        });
        return;
      }
      statusState = 'Error';
      lastErrorReason = `cloudflared TCP listener exited (code=${code ?? 'null'}, signal=${signal ?? 'none'}).`;
      appendLog('ERR', 'tunnel', lastErrorReason);
      if (activeConfig.autoReconnect !== false) {
        reconnectTimer = setTimeout(() => {
          void startTunnelBridge();
        }, 5000);
      }
    }
  });

  const listenTimeoutMs = 6000;
  appendLog(
    'INF',
    'tunnel',
    `Waiting up to ${listenTimeoutMs}ms for cloudflared TCP listener on 127.0.0.1:${localPort}...`
  );
  // Wait for cloudflared's own listener-ready log instead of polling with dummy TCP sockets (which open bogus WebSockets)
  const readyDeadline = Date.now() + listenTimeoutMs;
  let opened = false;
  while (Date.now() < readyDeadline) {
    if (managedListenerReady && childProc === proc) {
      opened = true;
      break;
    }
    if (lastBindConflict) {
      opened = await isTcpPortOpen('127.0.0.1', localPort, 500);
      break;
    }
    if (childProc !== proc || proc.exitCode !== null || proc.signalCode !== null) {
      break;
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  if (!opened && childProc === proc && proc.exitCode === null && proc.signalCode === null) {
    opened = await waitForPortOpen('127.0.0.1', localPort, 800);
    if (opened) managedListenerReady = true;
  }
  if (opened) {
    statusState = 'Active';
    lastLatencyMs = Math.max(8, Date.now() - startMs);
    lastHeartbeat = new Date().toISOString();
    lastErrorReason = '';
    if (lastBindConflict) {
      externalListenerActive = true;
      lastReusedExistingListener = true;
      appendLog(
        'INF',
        'tunnel',
        `Detected active listener on 127.0.0.1:${localPort} after bind conflict; reusing existing listener.`
      );
    } else {
      appendLog(
        'INF',
        'tunnel',
        `TCP listener ready on 127.0.0.1:${localPort} -> ${hostname} in ${lastLatencyMs}ms`
      );
    }
  } else if (statusState === 'Connecting') {
    statusState = 'Error';
    lastErrorReason = `Timed out after ${listenTimeoutMs}ms waiting for cloudflared TCP listener on 127.0.0.1:${localPort} (${hostname}).`;
    appendLog('ERR', 'tunnel', lastErrorReason);
  }

  return getTunnelStatus();
}

export function startTunnelBridge(
  partialConfig?: Partial<TunnelBridgeConfig>
): Promise<TunnelStatusSnapshot> {
  return runSerializedBridgeOp(() => startTunnelBridgeInternal(partialConfig));
}

export function restartTunnelBridge(
  partialConfig?: Partial<TunnelBridgeConfig>
): Promise<TunnelStatusSnapshot> {
  return runSerializedBridgeOp(async () => {
    const nextHost = (partialConfig?.tunnelHostname ?? activeConfig.tunnelHostname ?? '').trim();
    const nextPort = sanitizeLocalPort(partialConfig?.localPort ?? activeConfig.localPort, 14333);
    const recentlyRestarted =
      lastRestartCompletedAt > 0 &&
      Date.now() - lastRestartCompletedAt < 4000 &&
      lastRestartHostname.toLowerCase() === nextHost.toLowerCase() &&
      lastRestartPort === nextPort;

    const recentlyRestartedAlive =
      recentlyRestarted &&
      isManagedChildAlive() &&
      managedListenerReady &&
      activeChildPort === nextPort;

    if (recentlyRestartedAlive) {
      lastReusedExistingListener = true;
      appendLog(
        'INF',
        'tunnel',
        `Skipping duplicate cloudflared restart on 127.0.0.1:${nextPort} -> ${nextHost} (restarted recently and listener is active).`
      );
      return getTunnelStatus();
    }

    await stopTunnelBridgeInternal();
    const snap = await startTunnelBridgeInternal(partialConfig);
    if (snap.running) {
      lastRestartCompletedAt = Date.now();
      lastRestartHostname = nextHost;
      lastRestartPort = nextPort;
    }
    return snap;
  });
}
