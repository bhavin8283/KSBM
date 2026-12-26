export const AU_LOCALE = 'en-AU';
export const AU_TIMEZONE = 'Australia/Brisbane';

export interface FormatCurrencyOptions {
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
  showSign?: boolean;
}

export function formatCurrencyAUD(
  amount: number,
  options: FormatCurrencyOptions = {}
): string {
  const {
    minimumFractionDigits = 2,
    maximumFractionDigits = 2,
    showSign = false,
  } = options;

  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const absFormatted = new Intl.NumberFormat(AU_LOCALE, {
    style: 'currency',
    currency: 'AUD',
    minimumFractionDigits,
    maximumFractionDigits,
  })
    .format(Math.abs(safeAmount))
    .replace('A$', '$');

  if (safeAmount < 0) return `-${absFormatted}`;
  if (showSign && safeAmount > 0) return `+${absFormatted}`;
  return absFormatted;
}

export function formatNumberAU(value: number, decimals = 0): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat(AU_LOCALE, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(safeValue);
}

function toValidDate(value: Date | string | number): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateAU(
  value: Date | string | number,
  timeZone: string = AU_TIMEZONE
): string {
  const date = toValidDate(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat(AU_LOCALE, {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export interface FormatTimeOptions {
  includeSeconds?: boolean;
  hour12?: boolean;
  timeZone?: string;
}

export function formatTimeAU(
  value: Date | string | number,
  options: FormatTimeOptions = {}
): string {
  const date = toValidDate(value);
  if (!date) return '—';
  const {
    includeSeconds = false,
    hour12 = false,
    timeZone = AU_TIMEZONE,
  } = options;

  return new Intl.DateTimeFormat(AU_LOCALE, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: includeSeconds ? '2-digit' : undefined,
    hour12,
  }).format(date);
}

export function formatDateTimeAU(
  value: Date | string | number,
  options: FormatTimeOptions = {}
): string {
  const date = toValidDate(value);
  if (!date) return '—';
  const { timeZone = AU_TIMEZONE } = options;
  return `${formatDateAU(date, timeZone)} ${formatTimeAU(date, options)}`;
}

export function formatISODateAU(
  value: Date | string | number = new Date(),
  timeZone: string = AU_TIMEZONE
): string {
  const date = toValidDate(value);
  if (!date) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function formatRelativeTimeAU(
  value: Date | string | number,
  timeZone: string = AU_TIMEZONE
): string {
  const date = toValidDate(value);
  if (!date) return '—';

  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;

  return formatDateAU(date, timeZone);
}
