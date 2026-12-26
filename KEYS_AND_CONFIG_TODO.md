# Kwik Stop Business Manager (KSBM) — Keys & Configuration Checklist

Use this checklist to track all API keys, database credentials, webhook URLs, and external service details to provide later.

> **Security Note:** Never commit real API keys, passwords, or service-role tokens to Git. Place environment secrets in `.env.local` (or AI Studio **Settings > Secrets**) and enter non-secret URLs/IDs in **Store & Staff Settings > Integrations & System Health**.

---

## 1. Environment Variables (`.env.local` / AI Studio Secrets)

### Gemini AI (Shared across POS Orders, StoreSocial AI & Pricematch)
- [ ] `GEMINI_API_KEY` — Server-side Gemini API key (used by backend `/api/assistant/chat`, `/api/orders/recommend`, and StoreSocial AI vision/caption/backdrop generation)
- [ ] `VITE_GEMINI_API_KEY` — Client-side Gemini API key (read by `src/shared/aiClient.ts`; for production deployments, prefer server-side `GEMINI_API_KEY` routes)
- [ ] `APP_URL` — Public hosted origin URL of your KSBM deployment

### Supabase (Optional Cloud PostgreSQL Persistence)
- [ ] `VITE_SUPABASE_URL` — Your Supabase Project URL (`https://<project-ref>.supabase.co`)
- [ ] `VITE_SUPABASE_ANON_KEY` — Your Supabase public `anon` key
- [ ] `SUPABASE_URL` — *(Backend/scraper ingestion only)* Supabase Project URL
- [ ] `SUPABASE_SERVICE_ROLE_KEY` — *(Backend/scraper ingestion only — never expose to browser)*

### IdealPOS MS SQL Server (Module 01: `pos-orders`)
*Required only when connecting live to IdealPOS `IPSTransaction` (can also be overridden per store in settings):*
- [ ] `DB_SERVER` (or `MSSQL_HOST`) — SQL Server host or Cloudflare tunnel local forwarder (default `127.0.0.1`)
- [ ] `DB_PORT` (or `MSSQL_PORT`) — SQL Server / tunnel port (default `1433`, or `14333+` via tunnel)
- [ ] `DB_NAME` (or `MSSQL_DATABASE`) — IdealPOS database name (default `IPSTransaction`)
- [ ] `DB_USER` (or `MSSQL_USER`) — SQL login username
- [ ] `DB_PASSWORD` (or `MSSQL_PASSWORD`) — SQL login password
- [ ] `DB_AUTH_TYPE` — `'sql'` or `'windows'`
- [ ] `DB_DOMAIN` — Windows workgroup/PC domain *(only if `DB_AUTH_TYPE=windows`)*

### Wholesale Portal Scraper Credentials (Module 02: `pricematch` — Server-Side Only)
*Required only if enabling automated live supplier price scraping:*
- [ ] `TRAX_PORTAL_USER` / `TRAX_PORTAL_PASS` — Trax Distribution login
- [ ] `CAMPBELLS_PORTAL_USER` / `CAMPBELLS_PORTAL_PASS` — Campbells Wholesale login
- [ ] `ONE_DIST_CLIENT_USER` / `ONE_DIST_CLIENT_PASS` / `ONE_DIST_SECURITY_PIN` — One Distribution login + PIN

---

## 2. KSBM Master Admin UI (`Settings > Integrations & System Health`)

These non-secret URLs, endpoints, and store defaults can be entered directly in the KSBM UI once ready:

### IdealPOS & Cloudflare Tunnel (`posIntegration`)
- [ ] **POS Backend API Base URL** — Leave blank for same-origin `/api`, or enter your hosted tunnel/proxy URL
- [ ] **Cloudflare Zero Trust Tunnel Token / `.BAT` Connector** — Needed if bridging local store IdealPOS SQL Server to cloud KSBM

### ATM Cash Manager — Google Sheets & Drive Sync (`atmGoogleSync`)
- [ ] **Google Apps Script Web App URL** — Deployed Apps Script endpoint (`https://script.google.com/macros/s/.../exec`)
- [ ] **Target Google Sheet URL or Spreadsheet ID** — Destination sheet for `ATM_Ledger` and `Current_Balance` tabs

### Temperature Logging — Jaalee IoT & SMTP Alerts (`jaaleeIoT`, `smtpConfig`)
- [ ] **Jaalee Cloud Account Email** — Registered Jaalee sensor account email (plus one-time email verification code when linking inside module, or use `demo@jaalee.com` for sandbox)
- [ ] **SMTP Host / Port / Username** — Email relay for dispatching Food Safety 3.2.2 audit PDFs (e.g., `smtp.gmail.com:587`)
- [ ] **SMTP App Password** — Entered in module SMTP settings when connecting live email dispatch
- [ ] **Alert Recipient Email** — Store manager / council audit recipient email

### AI Facebook Manager / StoreSocial AI (`socialIntegration`)
- [ ] **StoreSocial API Base URL** — Leave blank for same-origin `/api`, or enter external backend URL
- [ ] **Meta / Facebook App ID & App Secret** (`fbAppId`, `fbAppSecret`) — From Meta for Developers
- [ ] **Facebook Page ID & Page Access Token** (`fbPageId`, `fbAccessToken`)
- [ ] **Instagram Business Account ID & Access Token** (`igAccountId`, `igAccessToken`)
- [ ] **Optional AI Failover Keys** *(only if using non-Gemini fallback)*: OpenRouter, Groq, OpenAI, Anthropic, or DeepSeek keys

---

## 3. Optional Firebase Overlay (`01-pos-orders`)
- [ ] `firebase-applet-config.json` — Only needed if persisting POS expiry batches, wastage claims, and draft orders to Firebase Firestore instead of local JSON/browser storage.

---

## Current Ready-to-Use Defaults (No Keys Needed)
- **Local PIN Login & Staff Matrix:** Pre-seeded (`1234` Admin, `5678` Manager, `0000` Floor Staff) in `localStorage`.
- **CSV / Kwik Stop A4 PDF Exports (`src/shared/exportUtils.ts`):** Works 100% offline in the browser.
- **Barcode Scanner (`src/shared/BarcodeScannerModal.tsx`):** Works offline with USB/Bluetooth scanners, device camera, or image uploads.
- **ATM Cash Local Ledger & Temp Logs Local Mode:** Work in browser `localStorage` until cloud sync/webhooks are connected.
