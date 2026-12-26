export type ThermalPrintDriverMode =
  | 'browser-80mm'
  | 'escpos-bluetooth'
  | 'local-bridge';

export interface ThermalReceiptItem {
  id?: string;
  productName: string;
  unit: string;
  quantity: number;
  lineType: 'supplied' | 'sor';
  sorReason?: string;
}

export interface ThermalReceiptPayload {
  businessName: string;
  abn: string;
  address: string;
  phone: string;
  docketNumber: string;
  date: string;
  time: string;
  customerAccountNumber: string;
  customerName: string;
  customerAddress: string;
  customerPhone?: string;
  logoUrl?: string | null;
  items: ThermalReceiptItem[];
  totalSupplied: number;
  totalSor: number;
  netTotal: number;
  netBreakdownText?: string;
  footerNote: string;
}

export interface PosSalesReceiptItem {
  description: string;
  stockCode?: string;
  barcode?: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  discount?: number;
  isVoided?: boolean;
  isMisc?: boolean;
  promotionName?: string;
}

export interface PosSalesReceiptPayload {
  receiptType: 'sales-receipt';
  storeName: string;
  storeAddress?: string;
  storePhone?: string;
  abn?: string;
  terminal?: string;
  receiptHeader?: string;
  receiptFooter?: string;
  receiptNo: string;
  dateTime: string;
  clerkName: string;
  isFloatEntry?: boolean;
  isVoidSale?: boolean;
  items: PosSalesReceiptItem[];
  subtotal: number;
  discount: number;
  appliedPromotions?: string[];
  gst: number;
  total: number;
  tenderType: string;
  tendered: number;
  change: number;
}

export interface ThermalPrinterConfig {
  driver: ThermalPrintDriverMode;
  bridgeUrl?: string;
  bluetoothDeviceName?: string;
  thermalPrintBridgeUrl?: string;
  thermalPrintBridgeToken?: string;
  bridgeTimeoutMs?: number;
}

export interface ThermalPrintResult {
  printedVia: 'bridge' | 'browser-80mm' | 'escpos-bluetooth';
  fallbackUsed: boolean;
  fallbackReason?: string;
  message: string;
}

export interface TestThermalPrintResult {
  ok: boolean;
  message: string;
}

export interface NativeThermalBridge {
  printEscPos: (bytes: Uint8Array, payload: ThermalReceiptPayload) => Promise<void>;
}

declare global {
  interface Window {
    __KSBM_THERMAL_BRIDGE__?: NativeThermalBridge;
  }
}

export type PrintBridgeTargetMode = 'wifi' | 'local-pos80';

export const PRINT_BRIDGE_LISTEN_PORT = 9101;
export const PRINT_BRIDGE_LISTEN_URL = `http://127.0.0.1:${PRINT_BRIDGE_LISTEN_PORT}`;

export const PRINT_BRIDGE_TARGETS: Record<
  PrintBridgeTargetMode,
  {
    id: PrintBridgeTargetMode;
    label: string;
    host: string;
    port: number;
    description: string;
  }
> = {
  wifi: {
    id: 'wifi',
    label: 'Wi-Fi Thermal Printer (192.168.31.190:9100)',
    host: '192.168.31.190',
    port: 9100,
    description: 'Default — forwards raw ESC/POS directly over LAN TCP to the Wi-Fi 80mm printer.',
  },
  'local-pos80': {
    id: 'local-pos80',
    label: 'Local POS80 Bridge (127.0.0.1:9100)',
    host: '127.0.0.1',
    port: 9100,
    description: 'Routes through existing C:\\PrintBridge\\PrintBridge_Fast_50ms.ps1 so IdealPOS & KSBM share POS80 safely.',
  },
};

const STORAGE_KEY = 'ksbm_thermal_printer_config';

const DEFAULT_PRINTER_CONFIG: ThermalPrinterConfig = {
  driver: 'browser-80mm',
  bridgeUrl: `${PRINT_BRIDGE_LISTEN_URL}/print`,
};

/**
 * Ensures KSBM HTTP bridge requests never hit IdealPOS's local TCP port 9100 directly.
 * Any loopback :9100 URL is redirected to KSBM's dedicated HTTP bridge on port 9101.
 */
export function normalizeBridgeUrl(rawUrl?: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    if (isLoopback && parsed.port === '9100') {
      parsed.port = String(PRINT_BRIDGE_LISTEN_PORT);
      return parsed.toString().replace(/\/$/, '') === `${parsed.protocol}//${parsed.host}` &&
        !trimmed.endsWith('/')
        ? `${parsed.protocol}//${parsed.host}`
        : parsed.toString();
    }
    return trimmed;
  } catch {
    return trimmed.replace(
      /^(https?:\/\/(?:127\.0\.0\.1|localhost)):9100(?=\/|$)/i,
      `$1:${PRINT_BRIDGE_LISTEN_PORT}`
    );
  }
}

export function isLoopbackPort9100Url(rawUrl?: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return (host === '127.0.0.1' || host === 'localhost' || host === '::1') && parsed.port === '9100';
  } catch {
    return /^https?:\/\/(?:127\.0\.0\.1|localhost):9100(?=\/|$)/i.test(trimmed);
  }
}

/**
 * Strips any ESC/POS cash drawer-kick command sequence (ESC p m t1 t2 => 1B 70 xx xx xx)
 * so KSBM packing slips can never trigger a cash drawer pulse.
 */
export function stripEscPosDrawerKickBytes(bytes: Uint8Array): Uint8Array {
  const cleaned: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x1b && i + 1 < bytes.length && bytes[i + 1] === 0x70) {
      // Skip ESC p + m + t1 + t2 (5 bytes total when present)
      i += Math.min(4, bytes.length - 1 - i);
      continue;
    }
    cleaned.push(bytes[i]);
  }
  return new Uint8Array(cleaned);
}

export function getThermalPrinterConfig(): ThermalPrinterConfig {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_PRINTER_CONFIG };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PRINTER_CONFIG };
    const parsed = JSON.parse(raw) as Partial<ThermalPrinterConfig>;
    const driver: ThermalPrintDriverMode =
      parsed.driver === 'escpos-bluetooth' ||
      parsed.driver === 'local-bridge' ||
      parsed.driver === 'browser-80mm'
        ? parsed.driver
        : 'browser-80mm';

    return {
      driver,
      bridgeUrl:
        typeof parsed.bridgeUrl === 'string' && parsed.bridgeUrl.trim()
          ? normalizeBridgeUrl(parsed.bridgeUrl)
          : DEFAULT_PRINTER_CONFIG.bridgeUrl,
      bluetoothDeviceName:
        typeof parsed.bluetoothDeviceName === 'string'
          ? parsed.bluetoothDeviceName.trim()
          : undefined,
      thermalPrintBridgeUrl:
        typeof parsed.thermalPrintBridgeUrl === 'string'
          ? normalizeBridgeUrl(parsed.thermalPrintBridgeUrl)
          : undefined,
      thermalPrintBridgeToken:
        typeof parsed.thermalPrintBridgeToken === 'string'
          ? parsed.thermalPrintBridgeToken.trim()
          : undefined,
    };
  } catch {
    return { ...DEFAULT_PRINTER_CONFIG };
  }
}

export function setThermalPrinterConfig(
  next: Partial<ThermalPrinterConfig>
): ThermalPrinterConfig {
  const merged: ThermalPrinterConfig = {
    ...getThermalPrinterConfig(),
    ...next,
    ...(next.bridgeUrl !== undefined ? { bridgeUrl: normalizeBridgeUrl(next.bridgeUrl) } : {}),
    ...(next.thermalPrintBridgeUrl !== undefined
      ? { thermalPrintBridgeUrl: normalizeBridgeUrl(next.thermalPrintBridgeUrl) }
      : {}),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  return merged;
}

function escapeHtml(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeImageUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  return null;
}

function formatSignedQuantity(item: ThermalReceiptItem): number {
  const raw = Number(item.quantity);
  const magnitude = Number.isFinite(raw) ? Math.abs(raw) : 0;
  return item.lineType === 'sor' || raw < 0 ? -magnitude : magnitude;
}

function getFallbackLogoSvg(businessName: string): string {
  const label = escapeHtml(businessName || 'Boba On The Go');
  return `
    <svg width="40" height="40" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="${label}">
      <rect x="2" y="2" width="44" height="44" rx="12" fill="#ffffff" stroke="#000000" stroke-width="2" />
      <path d="M27 7L24 20" stroke="#000000" stroke-width="2.8" stroke-linecap="round" />
      <path d="M14 19C14 14.5 18.5 11.5 24 11.5C29.5 11.5 34 14.5 34 19" stroke="#000000" stroke-width="2.2" stroke-linecap="round" />
      <path d="M13 19H35L32.2 38.5C32 39.9 30.8 41 29.4 41H18.6C17.2 41 16 39.9 15.8 38.5L13 19Z" fill="#ffffff" stroke="#000000" stroke-width="2.2" stroke-linejoin="round" />
      <path d="M15.4 27H32.6L31.4 37.5C31.3 38.3 30.6 39 29.8 39H18.2C17.4 39 16.7 38.3 16.6 37.5L15.4 27Z" fill="#e5e5e5" />
      <circle cx="20" cy="35" r="2" fill="#000000" />
      <circle cx="24.5" cy="36" r="2" fill="#000000" />
      <circle cx="28.5" cy="34.5" r="2" fill="#000000" />
      <circle cx="22.5" cy="31.5" r="1.7" fill="#000000" />
      <circle cx="27" cy="31" r="1.7" fill="#000000" />
    </svg>
  `.trim();
}

export function build80mmReceiptHtml(payload: ThermalReceiptPayload): string {
  const safeLogoUrl = sanitizeImageUrl(payload.logoUrl);
  const logoMarkup = safeLogoUrl
    ? `<img class="logo-img" src="${escapeHtml(safeLogoUrl)}" alt="${escapeHtml(payload.businessName || 'Logo')}" referrerpolicy="no-referrer" />`
    : getFallbackLogoSvg(payload.businessName);

  const itemRowsHtml = payload.items
    .map((item) => {
      const signedQty = formatSignedQuantity(item);
      const isSor = item.lineType === 'sor' || signedQty < 0;
      const qtyDisplay = signedQty > 0 ? `+${signedQty}` : String(signedQty);
      const sorTag = isSor
        ? `<div class="sor-tag">[SOR / RETURN${
            item.sorReason ? `: ${escapeHtml(item.sorReason)}` : ''
          }]</div>`
        : '';

      return `
        <tr>
          <td class="col-product">
            <div class="product-name">${escapeHtml(item.productName)}</div>
            ${sorTag}
          </td>
          <td class="col-unit">${escapeHtml(item.unit)}</td>
          <td class="col-qty">${escapeHtml(qtyDisplay)}</td>
        </tr>
      `;
    })
    .join('');

  const addressHtml = payload.address
    ? `<div class="biz-meta">${escapeHtml(payload.address).replace(/\n/g, '<br />')}</div>`
    : '';
  const abnHtml = payload.abn
    ? `<div class="biz-meta">ABN: ${escapeHtml(payload.abn)}</div>`
    : '';
  const phoneHtml = payload.phone
    ? `<div class="biz-meta">Tel: ${escapeHtml(payload.phone)}</div>`
    : '';

  const customerAccHtml = payload.customerAccountNumber
    ? `<div class="cust-meta">Acc #: ${escapeHtml(payload.customerAccountNumber)}</div>`
    : '';
  const customerAddrHtml = payload.customerAddress
    ? `<div class="cust-meta">${escapeHtml(payload.customerAddress).replace(/\n/g, '<br />')}</div>`
    : '';
  const customerPhoneHtml = payload.customerPhone
    ? `<div class="cust-meta">Ph: ${escapeHtml(payload.customerPhone)}</div>`
    : '';

  const breakdownHtml = payload.netBreakdownText
    ? `<div class="net-breakdown">(Net: ${escapeHtml(payload.netBreakdownText)})</div>`
    : '';

  const totalSuppliedDisplay =
    payload.totalSupplied > 0 ? `+${payload.totalSupplied}` : String(payload.totalSupplied);

  return `<!DOCTYPE html>
<html lang="en-AU">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(payload.docketNumber)} - 80mm Packing Slip</title>
  <style>
    @page {
      size: 80mm auto;
      margin: 2mm;
    }

    * {
      box-sizing: border-box;
    }

    html,
    body {
      margin: 0;
      padding: 0;
      width: 76mm;
      background: #ffffff;
      color: #000000;
      font-family: "JetBrains Mono", "Courier New", Courier, monospace;
      font-size: 11px;
      line-height: 1.35;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .receipt {
      width: 76mm;
      margin: 0 auto;
      padding: 2mm;
      background: #ffffff;
      color: #000000;
    }

    .header {
      text-align: center;
      border-bottom: 1px dashed #000000;
      padding-bottom: 6px;
      margin-bottom: 6px;
    }

    .logo-wrap {
      display: flex;
      justify-content: center;
      margin-bottom: 5px;
    }

    .logo-img {
      width: 40px;
      height: 40px;
      object-fit: contain;
      filter: grayscale(100%) contrast(150%);
    }

    .biz-name {
      font-size: 13px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: -0.2px;
    }

    .biz-meta {
      font-size: 10px;
      margin-top: 1px;
    }

    .slip-banner {
      margin-top: 6px;
      padding: 2px 0;
      border-top: 1px solid #000000;
      border-bottom: 1px solid #000000;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.6px;
      text-transform: uppercase;
    }

    .section-dashed {
      border-bottom: 1px dashed #000000;
      padding-bottom: 6px;
      margin-bottom: 6px;
    }

    .kv-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 6px;
    }

    .bold {
      font-weight: 700;
    }

    .tabular {
      font-variant-numeric: tabular-nums;
    }

    .deliver-label {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
    }

    .cust-name {
      font-size: 12px;
      font-weight: 700;
      margin-top: 1px;
    }

    .cust-meta {
      font-size: 10px;
      margin-top: 1px;
      word-break: break-word;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 6px;
      font-size: 11px;
    }

    thead tr {
      border-bottom: 1px solid #000000;
      text-align: left;
    }

    th {
      padding: 3px 2px;
      font-weight: 700;
    }

    tbody tr {
      border-bottom: 1px dotted #666666;
      vertical-align: top;
    }

    td {
      padding: 4px 2px;
    }

    .col-product {
      width: 58%;
      word-break: break-word;
    }

    .product-name {
      font-weight: 600;
    }

    .sor-tag {
      font-size: 9px;
      font-weight: 700;
      text-transform: uppercase;
      margin-top: 1px;
    }

    .col-unit {
      width: 24%;
      white-space: nowrap;
    }

    .col-qty {
      width: 18%;
      text-align: right;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    th.col-qty {
      text-align: right;
    }

    .totals {
      border-top: 2px solid #000000;
      padding-top: 5px;
      font-size: 11px;
    }

    .totals-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-bottom: 2px;
    }

    .net-row {
      border-top: 1px solid #000000;
      padding-top: 4px;
      margin-top: 4px;
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      font-size: 12px;
      font-weight: 700;
    }

    .net-breakdown {
      text-align: right;
      font-size: 10px;
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }

    .footer {
      margin-top: 10px;
      padding-top: 6px;
      border-top: 1px dashed #000000;
      text-align: center;
      font-size: 10px;
    }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="header">
      <div class="logo-wrap">${logoMarkup}</div>
      <div class="biz-name">${escapeHtml(payload.businessName || 'Boba On The Go')}</div>
      ${abnHtml}
      ${addressHtml}
      ${phoneHtml}
      <div class="slip-banner">80mm Packing Slip</div>
    </div>

    <div class="section-dashed">
      <div class="kv-row">
        <span class="bold">Docket #:</span>
        <span class="bold tabular">${escapeHtml(payload.docketNumber)}</span>
      </div>
      <div class="kv-row">
        <span>Date:</span>
        <span class="tabular">${escapeHtml(payload.date)}</span>
      </div>
      <div class="kv-row">
        <span>Time (AEST):</span>
        <span class="tabular">${escapeHtml(payload.time)}</span>
      </div>
    </div>

    <div class="section-dashed">
      <div class="deliver-label">Deliver To:</div>
      <div class="cust-name">${escapeHtml(payload.customerName || 'Customer')}</div>
      ${customerAccHtml}
      ${customerAddrHtml}
      ${customerPhoneHtml}
    </div>

    <table>
      <thead>
        <tr>
          <th class="col-product">Product</th>
          <th class="col-unit">Unit</th>
          <th class="col-qty">Qty</th>
        </tr>
      </thead>
      <tbody>
        ${itemRowsHtml}
      </tbody>
    </table>

    <div class="totals">
      <div class="totals-row">
        <span>Total Supplied:</span>
        <span class="bold tabular">${escapeHtml(totalSuppliedDisplay)}</span>
      </div>
      <div class="totals-row">
        <span>Total SOR / Returns:</span>
        <span class="bold tabular">${escapeHtml(payload.totalSor)}</span>
      </div>
      <div class="net-row">
        <span>NET DOCKET TOTAL</span>
        <span class="tabular">${escapeHtml(payload.netTotal)}</span>
      </div>
      ${breakdownHtml}
    </div>

    <div class="footer">
      ${escapeHtml(payload.footerNote)}
    </div>
  </div>
</body>
</html>`;
}

/**
 * Generates an ESC/POS byte stream (42-column 80mm thermal layout) ready for
 * native Bluetooth/USB printers or a local ESC/POS print bridge.
 */
export function buildEscPosReceiptBytes(payload: ThermalReceiptPayload): Uint8Array {
  const WIDTH = 42;
  const line = '-'.repeat(WIDTH);
  const eqLine = '='.repeat(WIDTH);

  const padRow = (left: string, right: string): string => {
    const l = left.trim();
    const r = right.trim();
    const space = Math.max(1, WIDTH - l.length - r.length);
    return `${l.slice(0, Math.max(1, WIDTH - r.length - 1))}${' '.repeat(space)}${r}`;
  };

  const lines: string[] = [
    (payload.businessName || 'BOBA ON THE GO').toUpperCase(),
    ...(payload.abn ? [`ABN: ${payload.abn}`] : []),
    ...(payload.address ? payload.address.split('\n').map((s) => s.trim()).filter(Boolean) : []),
    ...(payload.phone ? [`Tel: ${payload.phone}`] : []),
    eqLine,
    '80MM PACKING SLIP',
    eqLine,
    padRow('Docket #:', payload.docketNumber),
    padRow('Date:', payload.date),
    padRow('Time (AEST):', payload.time),
    line,
    `DELIVER TO: ${payload.customerName || 'Customer'}`,
    ...(payload.customerAccountNumber ? [`Acc #: ${payload.customerAccountNumber}`] : []),
    ...(payload.customerAddress
      ? payload.customerAddress.split('\n').map((s) => s.trim()).filter(Boolean)
      : []),
    ...(payload.customerPhone ? [`Ph: ${payload.customerPhone}`] : []),
    line,
    padRow('Product (Unit)', 'Qty'),
    line,
  ];

  for (const item of payload.items) {
    const signedQty = formatSignedQuantity(item);
    const qtyStr = signedQty > 0 ? `+${signedQty}` : String(signedQty);
    lines.push(padRow(`${item.productName} (${item.unit})`, qtyStr));
    if (item.lineType === 'sor' || signedQty < 0) {
      lines.push(
        `  [SOR / RETURN${item.sorReason ? `: ${item.sorReason}` : ''}]`
      );
    }
  }

  lines.push(
    eqLine,
    padRow(
      'Total Supplied:',
      payload.totalSupplied > 0 ? `+${payload.totalSupplied}` : String(payload.totalSupplied)
    ),
    padRow('Total SOR / Returns:', String(payload.totalSor)),
    padRow('NET DOCKET TOTAL:', String(payload.netTotal)),
    ...(payload.netBreakdownText ? [`Net: ${payload.netBreakdownText}`] : []),
    line,
    payload.footerNote,
    '\n\n\n'
  );

  const textBytes = new TextEncoder().encode(lines.join('\n'));
  const initCmd = new Uint8Array([0x1b, 0x40]); // ESC @ (init only — never sends ESC p / 1B 70 drawer kick)
  const cutCmd = new Uint8Array([0x1d, 0x56, 0x42, 0x00]); // GS V B 0 (partial cut)

  const out = new Uint8Array(initCmd.length + textBytes.length + cutCmd.length);
  out.set(initCmd, 0);
  out.set(textBytes, initCmd.length);
  out.set(cutCmd, initCmd.length + textBytes.length);
  return stripEscPosDrawerKickBytes(out);
}

function formatAud(value: number): string {
  const num = Number(value);
  return (Number.isFinite(num) ? num : 0).toFixed(2);
}

export function build80mmSalesReceiptHtml(payload: PosSalesReceiptPayload): string {
  const headerBlock = payload.receiptHeader
    ? `<div class="header-text">${escapeHtml(payload.receiptHeader).replace(/\n/g, '<br />')}</div>`
    : `
      <div class="biz-name">${escapeHtml(payload.storeName || 'KWIKSTOP CONVENIENCE STORE')}</div>
      ${payload.storeAddress ? `<div class="biz-meta">${escapeHtml(payload.storeAddress).replace(/\n/g, '<br />')}</div>` : ''}
      ${payload.storePhone || payload.abn ? `<div class="biz-meta">${[payload.storePhone ? `Ph: ${escapeHtml(payload.storePhone)}` : '', payload.abn ? `ABN: ${escapeHtml(payload.abn)}` : ''].filter(Boolean).join(' · ')}</div>` : ''}
      ${payload.terminal ? `<div class="biz-meta bold">${escapeHtml(payload.terminal)}</div>` : ''}
    `;

  const bannerHtml = payload.isFloatEntry
    ? '<div class="slip-banner">START OF SHIFT FLOAT ENTRY</div>'
    : payload.isVoidSale
      ? '<div class="slip-banner void-banner">*** VOIDED TRANSACTION ***</div>'
      : '<div class="slip-banner">TAX INVOICE / RECEIPT</div>';

  const itemsHtml = payload.isFloatEntry
    ? `
      <div class="kv-row bold">
        <span>REGISTER OPENING FLOAT</span>
        <span class="tabular">$${formatAud(payload.total)}</span>
      </div>
      <div class="item-meta">Transaction Type: Float Entry (Type 15)</div>
    `
    : (payload.items || [])
        .map((item) => {
          const voidClass = item.isVoided ? ' void-item' : '';
          const disc = Number(item.discount || 0);
          const showDisc = disc > 0 && !item.isMisc;
          return `
            <div class="item-row${voidClass}">
              <div class="kv-row bold">
                <span class="item-desc">${escapeHtml(item.description)}${item.isVoided ? ' [VOIDED]' : ''}</span>
                <span class="tabular">$${item.isVoided ? '0.00' : formatAud(item.lineTotal)}</span>
              </div>
              <div class="kv-row item-meta">
                <span>${item.stockCode ? `Code: ${escapeHtml(item.stockCode)} · ` : ''}${Number.isFinite(Number(item.qty)) ? Number(item.qty) : 0} x $${formatAud(item.unitPrice)}</span>
                ${showDisc ? `<span class="bold">Disc: -$${formatAud(disc)}</span>` : ''}
              </div>
              ${item.promotionName ? `<div class="item-meta bold">Promo: ${escapeHtml(item.promotionName)}</div>` : ''}
            </div>
          `;
        })
        .join('');

  const promosHtml =
    payload.appliedPromotions && payload.appliedPromotions.length > 0
      ? `<div class="item-meta bold">Promotions: ${escapeHtml(payload.appliedPromotions.join(', '))}</div>`
      : '';

  const footerText =
    payload.receiptFooter ||
    '*** THANK YOU FOR SHOPPING AT KWIKSTOP ***\nKeep receipt for returns or exchanges within 14 days.';

  return `<!DOCTYPE html>
<html lang="en-AU">
<head>
  <meta charset="utf-8" />
  <title>Receipt ${escapeHtml(payload.receiptNo)}</title>
  <style>
    @page {
      size: 80mm auto;
      margin: 2mm;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 76mm;
      background: #ffffff;
      color: #000000;
      font-family: "JetBrains Mono", "Courier New", Courier, monospace;
      font-size: 11px;
      line-height: 1.35;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .receipt { width: 76mm; margin: 0 auto; padding: 2mm; }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .tabular { font-variant-numeric: tabular-nums; }
    .header { text-align: center; border-bottom: 1px dashed #000; padding-bottom: 6px; margin-bottom: 6px; }
    .header-text { font-size: 12px; font-weight: 700; }
    .biz-name { font-size: 13px; font-weight: 700; text-transform: uppercase; }
    .biz-meta { font-size: 10px; margin-top: 1px; }
    .slip-banner {
      margin-top: 6px;
      padding: 2px 0;
      border-top: 1px solid #000;
      border-bottom: 1px solid #000;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.4px;
    }
    .void-banner { font-size: 12px; }
    .section-dashed { border-bottom: 1px dashed #000; padding-bottom: 6px; margin-bottom: 6px; }
    .kv-row { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; }
    .item-row { margin-bottom: 5px; }
    .item-desc { word-break: break-word; }
    .item-meta { font-size: 10px; color: #222; }
    .void-item { text-decoration: line-through; opacity: 0.7; }
    .grand-total {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      border-top: 2px solid #000;
      border-bottom: 1px dashed #000;
      padding: 4px 0;
      margin: 5px 0;
      font-size: 14px;
      font-weight: 700;
    }
    .footer {
      margin-top: 8px;
      padding-top: 6px;
      border-top: 1px dashed #000;
      text-align: center;
      font-size: 10px;
      white-space: pre-line;
    }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="header">
      ${headerBlock}
      ${bannerHtml}
    </div>

    <div class="section-dashed">
      <div class="kv-row"><span>Receipt #:</span><span class="bold tabular">${escapeHtml(payload.receiptNo)}</span></div>
      <div class="kv-row"><span>Date/Time:</span><span class="tabular">${escapeHtml(payload.dateTime)}</span></div>
      <div class="kv-row"><span>Clerk:</span><span class="bold">${escapeHtml(payload.clerkName || 'Register Clerk')}</span></div>
      ${payload.terminal ? `<div class="kv-row"><span>Terminal:</span><span>${escapeHtml(payload.terminal)}</span></div>` : ''}
    </div>

    <div class="section-dashed">
      <div class="bold" style="margin-bottom: 4px;">${payload.isFloatEntry ? 'FLOAT ENTRY DETAILS:' : 'ITEMS PURCHASED:'}</div>
      ${itemsHtml}
    </div>

    ${
      payload.isFloatEntry
        ? ''
        : `
      <div>
        <div class="kv-row"><span>Subtotal (ex GST):</span><span class="tabular">$${formatAud(payload.subtotal)}</span></div>
        ${Number(payload.discount) > 0 ? `<div class="kv-row bold"><span>Total Discounts:</span><span class="tabular">-$${formatAud(payload.discount)}</span></div>` : ''}
        ${promosHtml}
        <div class="kv-row"><span>Includes GST (10%):</span><span class="tabular">$${formatAud(payload.gst)}</span></div>
      </div>
    `
    }

    <div class="grand-total">
      <span>${payload.isFloatEntry ? 'TOTAL FLOAT:' : 'TOTAL:'}</span>
      <span class="tabular">$${formatAud(payload.total)}</span>
    </div>

    <div>
      <div class="kv-row"><span>Tender Type:</span><span class="bold">${escapeHtml(payload.isFloatEntry ? 'Float Entry (FE)' : payload.tenderType)}</span></div>
      <div class="kv-row"><span>Amount Tendered:</span><span class="tabular">$${formatAud(payload.tendered)}</span></div>
      <div class="kv-row"><span>Change Given:</span><span class="tabular">$${formatAud(payload.change)}</span></div>
    </div>

    <div class="footer">${escapeHtml(footerText)}</div>
  </div>
</body>
</html>`;
}

/**
 * Generates a 42-column 80mm ESC/POS byte stream for a POS sales receipt.
 * Drawer-kick bytes (ESC p / 1B 70) are always stripped for safety.
 */
export function buildEscPosSalesReceiptBytes(payload: PosSalesReceiptPayload): Uint8Array {
  const WIDTH = 42;
  const line = '-'.repeat(WIDTH);
  const eqLine = '='.repeat(WIDTH);

  const padRow = (left: string, right: string): string => {
    const l = left.trim();
    const r = right.trim();
    const maxL = Math.max(1, WIDTH - r.length - 1);
    const trimmedL = l.length > maxL ? l.slice(0, maxL) : l;
    const space = Math.max(1, WIDTH - trimmedL.length - r.length);
    return `${trimmedL}${' '.repeat(space)}${r}`;
  };

  const wrapLine = (text: string): string[] => {
    const clean = text.trim();
    if (!clean) return [];
    const out: string[] = [];
    for (let i = 0; i < clean.length; i += WIDTH) {
      out.push(clean.slice(i, i + WIDTH));
    }
    return out;
  };

  const headerLines = payload.receiptHeader
    ? payload.receiptHeader.split(/\r?\n/).flatMap((ln) => wrapLine(ln))
    : [
        ...wrapLine((payload.storeName || 'KWIKSTOP CONVENIENCE STORE').toUpperCase()),
        ...(payload.storeAddress ? payload.storeAddress.split(/\r?\n/).flatMap((ln) => wrapLine(ln)) : []),
        ...(payload.storePhone ? [`Ph: ${payload.storePhone}`] : []),
        ...(payload.abn ? [`ABN: ${payload.abn}`] : []),
        ...(payload.terminal ? [payload.terminal] : []),
      ];

  const lines: string[] = [
    ...headerLines,
    eqLine,
    payload.isFloatEntry
      ? 'START OF SHIFT FLOAT ENTRY'
      : payload.isVoidSale
        ? '*** VOIDED TRANSACTION ***'
        : 'TAX INVOICE / RECEIPT',
    eqLine,
    padRow('Receipt #:', payload.receiptNo),
    padRow('Date/Time:', payload.dateTime),
    padRow('Clerk:', payload.clerkName || 'Register Clerk'),
    ...(payload.terminal ? [padRow('Terminal:', payload.terminal)] : []),
    line,
  ];

  if (payload.isFloatEntry) {
    lines.push('FLOAT ENTRY DETAILS:');
    lines.push(padRow('REGISTER OPENING FLOAT', `$${formatAud(payload.total)}`));
    lines.push('Type: Float Entry (Type 15)');
  } else {
    lines.push('ITEMS PURCHASED:');
    for (const item of payload.items || []) {
      const desc = `${item.description || 'Item'}${item.isVoided ? ' [VOID]' : ''}`;
      const amt = `$${item.isVoided ? '0.00' : formatAud(item.lineTotal)}`;
      lines.push(padRow(desc, amt));
      const qtyNum = Number.isFinite(Number(item.qty)) ? Number(item.qty) : 0;
      const codePart = item.stockCode ? `${item.stockCode} ` : '';
      const discNum = Number(item.discount || 0);
      const leftMeta = `  ${codePart}${qtyNum} x $${formatAud(item.unitPrice)}`;
      const rightMeta = discNum > 0 && !item.isMisc ? `Disc -$${formatAud(discNum)}` : '';
      lines.push(rightMeta ? padRow(leftMeta, rightMeta) : leftMeta.slice(0, WIDTH));
      if (item.promotionName) {
        lines.push(...wrapLine(`  Promo: ${item.promotionName}`));
      }
    }
  }

  lines.push(line);
  if (!payload.isFloatEntry) {
    lines.push(padRow('Subtotal (ex GST):', `$${formatAud(payload.subtotal)}`));
    if (Number(payload.discount) > 0) {
      lines.push(padRow('Total Discounts:', `-$${formatAud(payload.discount)}`));
    }
    if (payload.appliedPromotions && payload.appliedPromotions.length > 0) {
      lines.push(...wrapLine(`Promos: ${payload.appliedPromotions.join(', ')}`));
    }
    lines.push(padRow('Includes GST (10%):', `$${formatAud(payload.gst)}`));
  }

  lines.push(
    eqLine,
    padRow(payload.isFloatEntry ? 'TOTAL FLOAT:' : 'TOTAL:', `$${formatAud(payload.total)}`),
    eqLine,
    padRow('Tender Type:', payload.isFloatEntry ? 'Float Entry (FE)' : payload.tenderType),
    padRow('Amount Tendered:', `$${formatAud(payload.tendered)}`),
    padRow('Change Given:', `$${formatAud(payload.change)}`),
    line,
    ...(payload.receiptFooter
      ? payload.receiptFooter.split(/\r?\n/).flatMap((ln) => wrapLine(ln))
      : ['*** THANK YOU FOR SHOPPING ***', 'Keep receipt for returns (14 days).']),
    '\n\n\n'
  );

  const textBytes = new TextEncoder().encode(lines.join('\n'));
  const initCmd = new Uint8Array([0x1b, 0x40]); // ESC @ (init only)
  const cutCmd = new Uint8Array([0x1d, 0x56, 0x42, 0x00]); // GS V B 0 (partial cut)

  const out = new Uint8Array(initCmd.length + textBytes.length + cutCmd.length);
  out.set(initCmd, 0);
  out.set(textBytes, initCmd.length);
  out.set(cutCmd, initCmd.length + textBytes.length);
  return stripEscPosDrawerKickBytes(out);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function waitForIframeImages(doc: Document, timeoutMs = 1200): Promise<void> {
  const images = Array.from(doc.images);
  if (images.length === 0) return;

  await Promise.race([
    Promise.all(
      images.map((img) => {
        if (img.complete) return Promise.resolve();
        return new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        });
      })
    ),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}

async function printHtmlViaIsolatedIframe(html: string): Promise<void> {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    throw new Error('Browser print environment is unavailable.');
  }

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';

  document.body.appendChild(iframe);

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 250);
  };

  try {
    const win = iframe.contentWindow;
    const doc = iframe.contentDocument || win?.document;
    if (!win || !doc) {
      cleanup();
      throw new Error('Unable to initialize isolated 80mm print frame.');
    }

    doc.open();
    doc.write(html);
    doc.close();

    await waitForIframeImages(doc);

    await new Promise<void>((resolve) => {
      const handleAfterPrint = () => {
        win.removeEventListener('afterprint', handleAfterPrint);
        cleanup();
        resolve();
      };

      win.addEventListener('afterprint', handleAfterPrint);

      window.setTimeout(() => {
        try {
          win.focus();
          win.print();
        } finally {
          // Fallback cleanup if the browser omits afterprint inside sandboxed iframes
          window.setTimeout(() => {
            win.removeEventListener('afterprint', handleAfterPrint);
            cleanup();
            resolve();
          }, 1500);
        }
      }, 60);
    });
  } catch (err) {
    cleanup();
    throw err;
  }
}

async function printViaBrowser80mmIframe(payload: ThermalReceiptPayload): Promise<void> {
  await printHtmlViaIsolatedIframe(build80mmReceiptHtml(payload));
}

async function printViaBrowser80mmSalesReceiptIframe(
  payload: PosSalesReceiptPayload
): Promise<void> {
  await printHtmlViaIsolatedIframe(build80mmSalesReceiptHtml(payload));
}

async function printViaEscPosBluetooth(
  payload: ThermalReceiptPayload,
  config: ThermalPrinterConfig
): Promise<void> {
  const escPosBytes = buildEscPosReceiptBytes(payload);
  if (typeof window !== 'undefined' && window.__KSBM_THERMAL_BRIDGE__) {
    await window.__KSBM_THERMAL_BRIDGE__.printEscPos(escPosBytes, payload);
    return;
  }
  const targetLabel = config.bluetoothDeviceName
    ? ` (${config.bluetoothDeviceName})`
    : '';
  throw new Error(
    `ESC/POS Bluetooth driver selected${targetLabel}, but no native Android or Web Bluetooth bridge is attached.`
  );
}

async function checkBridgeSalesReceiptCapability(
  bridgeUrl: string,
  timeoutMs = 2500
): Promise<'supported' | 'legacy-packing-slip-only' | 'unknown'> {
  const endpoint = normalizeBridgeUrl(bridgeUrl);
  if (!endpoint) return 'unknown';

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return 'unknown';
    const raw = await res.text().catch(() => '');
    if (!raw) return 'unknown';
    const parsed = JSON.parse(raw) as {
      status?: string;
      drawerKickAllowed?: boolean;
      supportsSalesReceipt?: boolean;
      supportsRawEscPos?: boolean;
    };
    if (parsed?.supportsSalesReceipt || parsed?.supportsRawEscPos) {
      return 'supported';
    }
    if (parsed?.status === 'ok' && parsed?.drawerKickAllowed === false) {
      return 'legacy-packing-slip-only';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function postToThermalPrintBridge(
  bridgeUrl: string,
  token: string,
  payload: object,
  timeoutMs = 8000
): Promise<void> {
  const endpoint = normalizeBridgeUrl(bridgeUrl);
  if (!endpoint) {
    throw new Error('Thermal Print Bridge URL is not configured.');
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Browser is offline.');
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      // text/plain avoids CORS preflight OPTIONS requests to the Cloudflare Tunnel Print Bridge
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        ...payload,
        token,
      }),
      signal: controller.signal,
    });

    const rawText = await response.text().catch(() => '');
    let parsed: { status?: string; error?: string; message?: string } | null = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as {
          status?: string;
          error?: string;
          message?: string;
        };
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      throw new Error(
        parsed?.error ||
          parsed?.message ||
          `Thermal Print Bridge returned HTTP ${response.status}.`
      );
    }

    if (parsed?.status !== 'printed') {
      throw new Error(
        parsed?.error ||
          parsed?.message ||
          'Thermal Print Bridge did not return { status: "printed" }.'
      );
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Thermal Print Bridge timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

/**
 * Dispatches an 80mm thermal packing slip:
 * 1) If thermalPrintBridgeUrl is configured, POSTs { ...payload, token } with
 *    Content-Type: text/plain;charset=utf-8 and resolves when { status: "printed" }.
 * 2) If thermalPrintBridgeUrl is empty, offline, or fails/times out, automatically
 *    falls back to the isolated hidden-iframe 'browser-80mm' print layout.
 */
export async function print80mmReceipt(
  payload: ThermalReceiptPayload,
  configOverride?: Partial<ThermalPrinterConfig>
): Promise<ThermalPrintResult> {
  const activeConfig: ThermalPrinterConfig = {
    ...getThermalPrinterConfig(),
    ...configOverride,
  };

  if (activeConfig.driver === 'escpos-bluetooth') {
    await printViaEscPosBluetooth(payload, activeConfig);
    return {
      printedVia: 'escpos-bluetooth',
      fallbackUsed: false,
      message: 'Packing slip sent via ESC/POS Bluetooth.',
    };
  }

  const configuredBridgeUrl = normalizeBridgeUrl(
    configOverride?.thermalPrintBridgeUrl ??
      activeConfig.thermalPrintBridgeUrl ??
      (activeConfig.driver === 'local-bridge' ? activeConfig.bridgeUrl : '') ??
      ''
  );
  const configuredToken = (
    configOverride?.thermalPrintBridgeToken ??
    activeConfig.thermalPrintBridgeToken ??
    ''
  ).trim();

  if (configuredBridgeUrl) {
    try {
      await postToThermalPrintBridge(
        configuredBridgeUrl,
        configuredToken,
        payload,
        activeConfig.bridgeTimeoutMs ?? 8000
      );
      return {
        printedVia: 'bridge',
        fallbackUsed: false,
        message: 'Packing slip sent to 80mm thermal printer',
      };
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : 'Unable to reach thermal print bridge.';
      console.warn(
        '[thermalPrinter] Bridge print failed, falling back to browser-80mm:',
        reason
      );
      await printViaBrowser80mmIframe(payload);
      return {
        printedVia: 'browser-80mm',
        fallbackUsed: true,
        fallbackReason: reason,
        message: `Print bridge unavailable (${reason}) — opened browser 80mm print layout.`,
      };
    }
  }

  await printViaBrowser80mmIframe(payload);
  return {
    printedVia: 'browser-80mm',
    fallbackUsed: false,
    message: 'Opened browser 80mm print layout.',
  };
}

/**
 * Dispatches a POS Sales Receipt (from Today's Sales) to the configured 80mm POS receipt printer:
 * 1) If thermalPrintBridgeUrl is configured, checks capability against legacy packing-slip-only
 *    scripts, then POSTs { ...payload, escPosBase64, token } via text/plain (no CORS preflight).
 * 2) If the bridge is unconfigured, outdated (packing-slip-only), offline, or fails, automatically
 *    falls back to the isolated 80mm thermal browser print layout.
 */
export async function print80mmSalesReceipt(
  payload: PosSalesReceiptPayload,
  configOverride?: Partial<ThermalPrinterConfig>
): Promise<ThermalPrintResult> {
  const activeConfig: ThermalPrinterConfig = {
    ...getThermalPrinterConfig(),
    ...configOverride,
  };

  if (activeConfig.driver === 'escpos-bluetooth') {
    const escPosBytes = buildEscPosSalesReceiptBytes(payload);
    if (typeof window !== 'undefined' && window.__KSBM_THERMAL_BRIDGE__) {
      await window.__KSBM_THERMAL_BRIDGE__.printEscPos(
        escPosBytes,
        {
          businessName: payload.storeName,
          abn: payload.abn || '',
          address: payload.storeAddress || '',
          phone: payload.storePhone || '',
          docketNumber: payload.receiptNo,
          date: payload.dateTime,
          time: '',
          customerAccountNumber: '',
          customerName: payload.clerkName || 'Register Clerk',
          customerAddress: payload.terminal || '',
          items: [],
          totalSupplied: 0,
          totalSor: 0,
          netTotal: payload.total,
          footerNote: payload.receiptFooter || '',
        }
      );
      return {
        printedVia: 'escpos-bluetooth',
        fallbackUsed: false,
        message: `Receipt #${payload.receiptNo} sent via ESC/POS Bluetooth.`,
      };
    }
    throw new Error(
      `ESC/POS Bluetooth driver selected${activeConfig.bluetoothDeviceName ? ` (${activeConfig.bluetoothDeviceName})` : ''}, but no native Android or Web Bluetooth bridge is attached.`
    );
  }

  const configuredBridgeUrl = normalizeBridgeUrl(
    configOverride?.thermalPrintBridgeUrl ??
      activeConfig.thermalPrintBridgeUrl ??
      (activeConfig.driver === 'local-bridge' ? activeConfig.bridgeUrl : '') ??
      ''
  );
  const configuredToken = (
    configOverride?.thermalPrintBridgeToken ??
    activeConfig.thermalPrintBridgeToken ??
    ''
  ).trim();

  if (configuredBridgeUrl) {
    const capability = await checkBridgeSalesReceiptCapability(configuredBridgeUrl, 2500);
    if (capability === 'legacy-packing-slip-only') {
      const reason =
        'Store print bridge is running an older packing-slip-only script; download the updated 9101 script in Store & Staff Settings → Printers for direct POS sales receipts.';
      await printViaBrowser80mmSalesReceiptIframe(payload);
      return {
        printedVia: 'browser-80mm',
        fallbackUsed: true,
        fallbackReason: reason,
        message: `${reason} Opened browser 80mm print layout instead.`,
      };
    }

    try {
      const escPosBytes = buildEscPosSalesReceiptBytes(payload);
      await postToThermalPrintBridge(
        configuredBridgeUrl,
        configuredToken,
        {
          ...payload,
          docketNumber: payload.receiptNo,
          escPosBase64: uint8ToBase64(escPosBytes),
        },
        activeConfig.bridgeTimeoutMs ?? 8000
      );
      return {
        printedVia: 'bridge',
        fallbackUsed: false,
        message: `Receipt #${payload.receiptNo} sent to POS 80mm receipt printer.`,
      };
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : 'Unable to reach thermal print bridge.';
      console.warn(
        '[thermalPrinter] Sales receipt bridge print failed, falling back to browser-80mm:',
        reason
      );
      await printViaBrowser80mmSalesReceiptIframe(payload);
      return {
        printedVia: 'browser-80mm',
        fallbackUsed: true,
        fallbackReason: reason,
        message: `Print bridge unavailable (${reason}) — opened browser 80mm print layout.`,
      };
    }
  }

  await printViaBrowser80mmSalesReceiptIframe(payload);
  return {
    printedVia: 'browser-80mm',
    fallbackUsed: false,
    message: 'Opened browser 80mm print layout.',
  };
}

/**
 * Sends a test 80mm slip directly to the configured Thermal Print Bridge URL
 * from Master Admin Settings so printer connectivity (192.168.31.190) can be verified.
 */
export async function test80mmPrintBridge(params: {
  thermalPrintBridgeUrl: string;
  thermalPrintBridgeToken: string;
  businessName?: string;
  abn?: string;
  address?: string;
  phone?: string;
  timeZone?: string;
}): Promise<TestThermalPrintResult> {
  const bridgeUrl = params.thermalPrintBridgeUrl.trim();
  if (!bridgeUrl) {
    return {
      ok: false,
      message: 'Enter a Thermal Print Bridge URL first before running a printer test.',
    };
  }

  const now = new Date();
  const tz = params.timeZone || 'Australia/Brisbane';
  const dateStr = new Intl.DateTimeFormat('en-AU', {
    timeZone: tz,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(now);
  const timeStr = new Intl.DateTimeFormat('en-AU', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
    .format(now)
    .toUpperCase();

  const testPayload: ThermalReceiptPayload = {
    businessName: params.businessName || 'Kwik Stop / Boba On The Go',
    abn: params.abn || '',
    address: params.address || '92 Queens Rd, Hermit Park QLD 4812',
    phone: params.phone || '(07) 4725 8910',
    docketNumber: 'TEST-80MM',
    date: dateStr,
    time: timeStr,
    customerAccountNumber: 'BRIDGE-TEST',
    customerName: 'KSBM Print Bridge Test (192.168.31.190)',
    customerAddress: 'Cloudflare Tunnel -> 80mm ESC/POS Thermal Printer',
    items: [
      {
        productName: 'Bridge Connection Test Item',
        unit: 'Slip',
        quantity: 1,
        lineType: 'supplied',
      },
      {
        productName: 'Sample SOR Credit Line Check',
        unit: 'Unit',
        quantity: -1,
        lineType: 'sor',
        sorReason: 'Test',
      },
    ],
    totalSupplied: 1,
    totalSor: -1,
    netTotal: 0,
    netBreakdownText: 'Test Verified',
    footerNote: 'KSBM Print Bridge Verification · 192.168.31.190',
  };

  try {
    await postToThermalPrintBridge(
      bridgeUrl,
      params.thermalPrintBridgeToken.trim(),
      testPayload,
      8000
    );
    return {
      ok: true,
      message: `Test slip printed via ${normalizeBridgeUrl(bridgeUrl)}.`,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Print Bridge test failed: ${err.message}`
          : 'Unable to reach Thermal Print Bridge.',
    };
  }
}

/**
 * Generates the modular Windows PowerShell HTTP-to-ESC/POS bridge script.
 * - Listens strictly on http://127.0.0.1:9101/ (NEVER port 9100).
 * - Never calls WinSpool or writes directly to USB POS80.
 * - Explicitly strips any ESC/POS cash drawer-kick sequence (1B 70).
 * - Forwards raw TCP bytes either to Wi-Fi printer (192.168.31.190:9100)
 *   OR to local C:\PrintBridge\PrintBridge_Fast_50ms.ps1 (127.0.0.1:9100).
 */
export function generateKsbmPrintBridgeScript(options?: {
  targetMode?: PrintBridgeTargetMode;
  token?: string;
}): string {
  const mode: PrintBridgeTargetMode = options?.targetMode === 'local-pos80' ? 'local-pos80' : 'wifi';
  const target = PRINT_BRIDGE_TARGETS[mode];
  const safeToken = (options?.token || 'ksbm-print-4812').replace(/'/g, "''");

  return `# ============================================================================
# KSBM 80mm HTTP Thermal Print Bridge (Dedicated Port 9101)
# Cloudflare Route: https://print.kwikstop.com.au -> http://127.0.0.1:9101
# - NEVER listens on port 9100 (strictly reserved for IdealPOS PrintBridge_Fast_50ms.ps1)
# - NEVER calls WinSpool / OpenPrinter / WritePrinter or USB POS80 directly
# - ALWAYS strips ESC/POS cash drawer-kick bytes (1B 70)
# ============================================================================
$ErrorActionPreference = "Stop"

$ListenPrefix = "http://127.0.0.1:9101/"
$AuthToken    = '${safeToken}'

# Modular Printer Target (switch between the two options below):
#   Option A (Default - Wi-Fi Printer):       $TargetHost = '192.168.31.190' ; $TargetPort = 9100
#   Option B (Local POS80 via Fast_50ms.ps1): $TargetHost = '127.0.0.1'      ; $TargetPort = 9100
$TargetHost   = '${target.host}'
$TargetPort   = ${target.port}

$LineWidth    = 42
$TcpTimeoutMs = 4000

function Strip-CashDrawerKick([byte[]]$Bytes) {
    $out = New-Object System.Collections.Generic.List[byte]
    for ($i = 0; $i -lt $Bytes.Length; $i++) {
        # Strip ESC p m t1 t2 (0x1B 0x70 ...) so KSBM can never kick the cash drawer
        if ($Bytes[$i] -eq 0x1B -and ($i + 1) -lt $Bytes.Length -and $Bytes[$i + 1] -eq 0x70) {
            $skip = [Math]::Min(4, $Bytes.Length - 1 - $i)
            $i += $skip
            continue
        }
        $out.Add($Bytes[$i])
    }
    return $out.ToArray()
}

function Pad-Row([string]$Left, [string]$Right, [int]$Width) {
    $l = if ($Left) { $Left.Trim() } else { "" }
    $r = if ($Right) { $Right.Trim() } else { "" }
    $maxL = [Math]::Max(1, $Width - $r.Length - 1)
    if ($l.Length -gt $maxL) { $l = $l.Substring(0, $maxL) }
    $space = [Math]::Max(1, $Width - $l.Length - $r.Length)
    return ($l + (" " * $space) + $r)
}

function Build-EscPosSlip($Payload) {
    $eqLine = "=" * $LineWidth
    $dashLine = "-" * $LineWidth
    $lines = New-Object System.Collections.Generic.List[string]

    $biz = if ($Payload.businessName) { [string]$Payload.businessName } else { "BOBA ON THE GO" }
    $lines.Add($biz.ToUpper())
    if ($Payload.abn)     { $lines.Add("ABN: $($Payload.abn)") }
    if ($Payload.address) { foreach ($ln in ([string]$Payload.address -split "\`r?\`n")) { if ($ln.Trim()) { $lines.Add($ln.Trim()) } } }
    if ($Payload.phone)   { $lines.Add("Tel: $($Payload.phone)") }

    $lines.Add($eqLine)
    $lines.Add("80MM PACKING SLIP")
    $lines.Add($eqLine)
    $lines.Add((Pad-Row "Docket #:" ([string]$Payload.docketNumber) $LineWidth))
    $lines.Add((Pad-Row "Date:" ([string]$Payload.date) $LineWidth))
    $lines.Add((Pad-Row "Time:" ([string]$Payload.time) $LineWidth))
    $lines.Add($dashLine)
    $lines.Add("DELIVER TO: $(if ($Payload.customerName) { $Payload.customerName } else { 'Customer' })")
    if ($Payload.customerAccountNumber) { $lines.Add("Acc #: $($Payload.customerAccountNumber)") }
    if ($Payload.customerAddress) { foreach ($ln in ([string]$Payload.customerAddress -split "\`r?\`n")) { if ($ln.Trim()) { $lines.Add($ln.Trim()) } } }
    if ($Payload.customerPhone) { $lines.Add("Ph: $($Payload.customerPhone)") }
    $lines.Add($dashLine)
    $lines.Add((Pad-Row "Product (Unit)" "Qty" $LineWidth))
    $lines.Add($dashLine)

    foreach ($item in $Payload.items) {
        $rawQty = [int]$item.quantity
        $isSor = ($item.lineType -eq "sor") -or ($rawQty -lt 0)
        $qtyVal = if ($isSor) { -[Math]::Abs($rawQty) } else { [Math]::Abs($rawQty) }
        $qtyStr = if ($qtyVal -gt 0) { "+$qtyVal" } else { "$qtyVal" }
        $lines.Add((Pad-Row "$($item.productName) ($($item.unit))" $qtyStr $LineWidth))
        if ($isSor) {
            $reason = if ($item.sorReason) { ": $($item.sorReason)" } else { "" }
            $lines.Add("  [SOR / RETURN$reason]")
        }
    }

    $supStr = if ([int]$Payload.totalSupplied -gt 0) { "+$($Payload.totalSupplied)" } else { "$($Payload.totalSupplied)" }
    $lines.Add($eqLine)
    $lines.Add((Pad-Row "Total Supplied:" $supStr $LineWidth))
    $lines.Add((Pad-Row "Total SOR / Returns:" "$($Payload.totalSor)" $LineWidth))
    $lines.Add((Pad-Row "NET DOCKET TOTAL:" "$($Payload.netTotal)" $LineWidth))
    if ($Payload.netBreakdownText) { $lines.Add("Net: $($Payload.netBreakdownText)") }
    $lines.Add($dashLine)
    if ($Payload.footerNote) { $lines.Add([string]$Payload.footerNote) }
    $lines.Add("")
    $lines.Add("")
    $lines.Add("")

    $init = [byte[]]@(0x1B, 0x40)                 # ESC @ (init only)
    $body = [System.Text.Encoding]::UTF8.GetBytes(($lines -join "\`n"))
    $cut  = [byte[]]@(0x1D, 0x56, 0x42, 0x00)     # GS V B 0 (partial cut)

    $combined = New-Object byte[] ($init.Length + $body.Length + $cut.Length)
    [Array]::Copy($init, 0, $combined, 0, $init.Length)
    [Array]::Copy($body, 0, $combined, $init.Length, $body.Length)
    [Array]::Copy($cut,  0, $combined, $init.Length + $body.Length, $cut.Length)

    return Strip-CashDrawerKick $combined
}

function Send-RawTcp([string]$HostAddr, [int]$Port, [byte[]]$Bytes) {
    $safeBytes = Strip-CashDrawerKick $Bytes
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $ar = $client.BeginConnect($HostAddr, $Port, $null, $null)
        if (-not $ar.AsyncWaitHandle.WaitOne($TcpTimeoutMs, $false)) {
            throw "Timed out connecting to printer target $HostAddr:$Port"
        }
        $client.EndConnect($ar)
        $stream = $client.GetStream()
        $stream.WriteTimeout = $TcpTimeoutMs
        $stream.Write($safeBytes, 0, $safeBytes.Length)
        $stream.Flush()
    } finally {
        $client.Close()
    }
}

function Write-JsonResponse($Response, [int]$StatusCode, [hashtable]$BodyObj) {
    $json = $BodyObj | ConvertTo-Json -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $Response.StatusCode = $StatusCode
    $Response.ContentType = "application/json; charset=utf-8"
    $Response.Headers["Access-Control-Allow-Origin"] = "*"
    $Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    $Response.Headers["Access-Control-Allow-Headers"] = "Content-Type"
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.OutputStream.Close()
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($ListenPrefix)
$listener.Start()

Write-Host "[KSBM PrintBridge] Listening strictly on $ListenPrefix" -ForegroundColor Green
Write-Host "[KSBM PrintBridge] Target: $TargetHost:$TargetPort (1B 70 drawer-kick stripped, no WinSpool)" -ForegroundColor Cyan

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response

        try {
            if ($req.HttpMethod -eq "OPTIONS") {
                Write-JsonResponse $res 200 @{ status = "ok" }
                continue
            }

            if ($req.HttpMethod -eq "GET") {
                Write-JsonResponse $res 200 @{
                    status = "ok"
                    listen = $ListenPrefix
                    target = "$TargetHost:$TargetPort"
                    drawerKickAllowed = $false
                    supportsRawEscPos = $true
                    supportsSalesReceipt = $true
                }
                continue
            }

            if ($req.HttpMethod -ne "POST") {
                Write-JsonResponse $res 405 @{ status = "error"; error = "Method not allowed" }
                continue
            }

            $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
            $rawBody = $reader.ReadToEnd()
            $reader.Close()

            $payload = $rawBody | ConvertFrom-Json
            if ($AuthToken -and ([string]$payload.token).Trim() -ne $AuthToken) {
                Write-JsonResponse $res 401 @{ status = "error"; error = "Invalid print bridge token" }
                continue
            }

            if ($payload.escPosBase64) {
                $decoded = [Convert]::FromBase64String([string]$payload.escPosBase64)
                $escPosBytes = Strip-CashDrawerKick $decoded
            } else {
                $escPosBytes = Build-EscPosSlip $payload
            }
            Send-RawTcp $TargetHost $TargetPort $escPosBytes

            $jobLabel = if ($payload.receiptNo) { "Receipt $($payload.receiptNo)" } else { [string]$payload.docketNumber }
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Printed $jobLabel -> $TargetHost:$TargetPort ($($escPosBytes.Length) bytes)"
            Write-JsonResponse $res 200 @{
                status = "printed"
                target = "$TargetHost:$TargetPort"
                bytes  = $escPosBytes.Length
            }
        } catch {
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] ERROR: $($_.Exception.Message)" -ForegroundColor Red
            Write-JsonResponse $res 502 @{
                status = "error"
                error  = $_.Exception.Message
            }
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
`;
}

