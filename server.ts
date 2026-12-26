import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import {
  connectAndTestIdealPos,
  getPasswordDebugInfo,
  hasConfiguredSqlProfile,
} from './server/idealposDb.ts';
import { createIdealPosRouter } from './server/idealposRoutes.ts';
import { createJaaleeRouter } from './server/jaaleeRoutes.ts';
import { createSocialRouter } from './server/socialRoutes.ts';
import {
  startSocialNightQueueWorker,
  stopSocialNightQueueWorker,
} from './server/socialNightQueue.ts';
import { stopTunnelBridge } from './server/tunnelManager.ts';

function resolveAppPort(): number {
  const portArgIndex = process.argv.indexOf('--port');
  if (portArgIndex >= 0 && process.argv[portArgIndex + 1]) {
    const cliPort = Number(process.argv[portArgIndex + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0) return cliPort;
  }
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort !== nginxPort) {
    return envPort;
  }
  return Number(process.env.DEFAULT_APP_PORT) || 3000;
}

const PORT = resolveAppPort();
const HOST = '0.0.0.0';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));

  // Mount Jaalee IoT Cloud proxy routes
  app.use('/api/jaalee', createJaaleeRouter());

  // Mount StoreSocial AI, Meta Graph v22.0 & Supabase Storage routes
  app.use('/api/social', createSocialRouter());

  // Mount IdealPOS SQL + Cloudflare Tunnel API routes before Vite/static middleware
  app.use('/api', createIdealPosRouter());

  // Prevent unknown /api/* requests from returning SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not configured on KSBM server.' });
  });

  // Explicit PWA headers for reliable Windows (Edge/Chrome) and Android (Chrome) installability
  const publicDir = path.resolve(process.cwd(), 'public');
  app.get('/manifest.json', (_req: Request, res: Response, next) => {
    const filePath = path.resolve(publicDir, 'manifest.json');
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(filePath);
      return;
    }
    next();
  });
  app.get('/sw.js', (_req: Request, res: Response, next) => {
    const filePath = path.resolve(publicDir, 'sw.js');
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Service-Worker-Allowed', '/');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(filePath);
      return;
    }
    next();
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';

    if (disableHmr) {
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const parsed = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (parsed.search ? '&' + parsed.search.slice(1) : '') + (parsed.hash || '');
}
export class ErrorOverlay {}
`);
      });
    }

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : undefined,
        ws: disableHmr ? false : undefined,
        watch: disableHmr ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexPath = path.resolve(distDir, 'index.html');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((_req: Request, res: Response) => {
        if (fs.existsSync(indexPath)) {
          res.sendFile(indexPath);
        } else {
          res.status(404).send('Build output not found.');
        }
      });
    }
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`[KSBM] Server running on http://${HOST}:${PORT} (${isProd ? 'production' : 'development'})`);
    startSocialNightQueueWorker();
    if (hasConfiguredSqlProfile() && getPasswordDebugInfo().source === 'disk') {
      void connectAndTestIdealPos().then((res) => {
        if (res.connected) {
          console.log(`[KSBM] Connected to IdealPOS SQL: ${res.database} @ ${res.server}`);
        } else {
          console.log('[KSBM] Cached mode ready (live IdealPOS SQL will connect when store tunnel is reachable).');
        }
      });
    } else if (hasConfiguredSqlProfile()) {
      console.log(
        '[KSBM] Skipping automatic IdealPOS login on startup (no saved disk credentials yet). Click Test & Connect in Settings or save working credentials to enable auto-connect.'
      );
    }
  });

  let shuttingDown = false;
  const handleShutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[KSBM] Received ${signal}; stopping tunnel bridge and shutting down...`);
    server.close(() => {
      // HTTP server closed
    });
    stopSocialNightQueueWorker();
    void stopTunnelBridge()
      .catch(() => undefined)
      .finally(() => {
        process.exit(0);
      });
    setTimeout(() => process.exit(0), 2500).unref();
  };

  process.once('SIGTERM', () => handleShutdown('SIGTERM'));
  process.once('SIGINT', () => handleShutdown('SIGINT'));
}

void startServer();
