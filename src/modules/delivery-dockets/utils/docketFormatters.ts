import {
  AU_LOCALE,
  AU_TIMEZONE,
  formatDateAU as formatSharedDateAU,
  formatISODateAU,
  formatTimeAU as formatSharedTimeAU,
} from '../../../shared/formatters';
import type { DeliveryDocketSummary } from '../../../types';
import type { BotgDocket, DocketLineItem } from '../types';

export const BOTG_LOCALE = AU_LOCALE;
export const BOTG_TIMEZONE = AU_TIMEZONE;

/**
 * Returns current date in Australia/Brisbane (AEST) as YYYY-MM-DD for date inputs & sorting.
 */
export function getCurrentAestDateISO(timeZone: string = BOTG_TIMEZONE): string {
  return formatISODateAU(new Date(), timeZone);
}

/**
 * Returns current time in Australia/Brisbane (AEST) as HH:mm (24-hour) for time inputs.
 */
export function getCurrentAestTime24(timeZone: string = BOTG_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());

  const rawHour = parts.find((p) => p.type === 'hour')?.value ?? '09';
  const hour = rawHour === '24' ? '00' : rawHour;
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${hour}:${minute}`;
}

/**
 * Formats YYYY-MM-DD or ISO timestamp into DD/MM/YYYY (Australian format).
 */
export function formatDateAU(
  value?: string | null,
  timeZone: string = BOTG_TIMEZONE
): string {
  if (!value) return '—';
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (ymdMatch) {
    return `${ymdMatch[3]}/${ymdMatch[2]}/${ymdMatch[1]}`;
  }
  const formatted = formatSharedDateAU(value, timeZone);
  return formatted === '—' ? value : formatted;
}

/**
 * Formats HH:mm (or ISO timestamp) into hh:mm AM/PM (12-hour AEST).
 */
export function formatTime12AU(
  value?: string | null,
  timeZone: string = BOTG_TIMEZONE
): string {
  if (!value) return '—';
  const hmMatch = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
  if (hmMatch) {
    const h24 = Number(hmMatch[1]);
    const min = hmMatch[2];
    if (Number.isFinite(h24) && h24 >= 0 && h24 <= 23) {
      const period = h24 >= 12 ? 'PM' : 'AM';
      const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
      return `${String(h12).padStart(2, '0')}:${min} ${period}`;
    }
  }
  const formatted = formatSharedTimeAU(value, { hour12: true, timeZone });
  return formatted === '—' ? value : formatted.toUpperCase();
}

export function formatDocketDateTime(
  docketDate: string,
  docketTime: string,
  timeZone: string = BOTG_TIMEZONE
): string {
  return `${formatDateAU(docketDate, timeZone)} · ${formatTime12AU(docketTime, timeZone)}`;
}

export function formatTimestampAest(
  isoString?: string | null,
  timeZone: string = BOTG_TIMEZONE
): string {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  return `${formatDateAU(isoString, timeZone)} ${formatTime12AU(isoString, timeZone)}`;
}

export interface LineItemsSummary {
  totalSupplied: number;
  totalSor: number;
  netTotal: number;
  netBreakdownText: string;
  formattedNetTotal: string;
  hasSor: boolean;
  totalQuantity: number;
  breakdownText: string;
  formattedTotal: string;
}

/**
 * Summarizes Total Supplied (+), Total SOR / Returns (-), Net Docket Total,
 * and net breakdown by unit (e.g. "Net: 36 Cup, 10 Bag").
 */
export function summarizeLineItems(items: DocketLineItem[]): LineItemsSummary {
  let totalSupplied = 0;
  let totalSor = 0;
  const netByUnit = new Map<string, number>();

  for (const item of items) {
    const rawQty = Number(item.quantity);
    if (!Number.isFinite(rawQty) || rawQty === 0) continue;

    const isSor = item.lineType === 'sor' || rawQty < 0;
    const signedQty = isSor ? -Math.abs(rawQty) : Math.abs(rawQty);

    if (signedQty > 0) {
      totalSupplied += signedQty;
    } else {
      totalSor += signedQty;
    }

    const unitLabel = (item.unit || 'Unit').trim() || 'Unit';
    netByUnit.set(unitLabel, (netByUnit.get(unitLabel) ?? 0) + signedQty);
  }

  const netTotal = totalSupplied + totalSor;
  const unitParts = Array.from(netByUnit.entries())
    .filter(([, count]) => count !== 0)
    .map(([unit, count]) => `${count} ${unit}`);

  const netBreakdownText = unitParts.join(', ');
  const formattedNetTotal =
    unitParts.length > 0 ? `${netTotal} (Net: ${netBreakdownText})` : String(netTotal);

  return {
    totalSupplied,
    totalSor,
    netTotal,
    netBreakdownText,
    formattedNetTotal,
    hasSor: totalSor < 0,
    totalQuantity: netTotal,
    breakdownText: netBreakdownText,
    formattedTotal: formattedNetTotal,
  };
}

/**
 * Applies dynamic @page print CSS rule for A4 delivery dockets.
 * (80mm thermal slip CSS is managed independently in src/shared/thermalPrinter.ts.)
 */
export function applyPrintPageStyle(): void {
  if (typeof document === 'undefined') return;
  let styleEl = document.getElementById('botg-dynamic-print-style') as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'botg-dynamic-print-style';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `
    @media print {
      @page { size: A4 portrait; margin: 12mm; }
    }
  `;
}

export function computeDeliveryDocketSummary(
  dockets: BotgDocket[],
  timeZone: string = BOTG_TIMEZONE
): DeliveryDocketSummary {
  const todayIso = getCurrentAestDateISO(timeZone);
  const currentMonthPrefix = todayIso.slice(0, 7);

  let draftCount = 0;
  let deliveredTodayCount = 0;
  let deliveredMonthCount = 0;
  let totalDeliveredCount = 0;

  for (const docket of dockets) {
    if (docket.status === 'draft') {
      draftCount += 1;
    } else if (docket.status === 'delivered') {
      totalDeliveredCount += 1;
      if (docket.docket_date === todayIso) {
        deliveredTodayCount += 1;
      }
      if (typeof docket.docket_date === 'string' && docket.docket_date.startsWith(currentMonthPrefix)) {
        deliveredMonthCount += 1;
      }
    }
  }

  return {
    draftCount,
    deliveredTodayCount,
    deliveredMonthCount,
    totalDeliveredCount,
  };
}
