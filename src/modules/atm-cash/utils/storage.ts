import {
  downloadCSV,
  downloadJSON,
  exportKwikStopPDF,
} from '../../../shared/exportUtils';
import {
  formatDateAU as sharedFormatDateAU,
  formatDateTimeAU as sharedFormatDateTimeAU,
  formatISODateAU,
} from '../../../shared/formatters';
import { syncModuleState } from '../../../shared/supabaseSync';
import type { BusinessConfig, StaffProfile } from '../../../types';
import type {
  ATMDashboardSummary,
  ATMInventory,
  ATMModuleSettings,
  ATMModuleState,
  ATMTransaction,
  CycleCountTransaction,
  KSBMPermissions,
  ModuleTabId,
} from '../types';
import {
  calculateCashTotal,
  calculateCombinedCashBreakdown,
  calculateRejectBinTotal,
  formatCurrencyAUD,
  sanitizeNoteCount,
} from './denominations';

const BASE_STORAGE_KEY = 'kwik_stop_atm_tracker_v1';

export function getModuleStorageKey(namespace?: string): string {
  const clean = namespace?.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return clean ? `${BASE_STORAGE_KEY}_${clean}` : BASE_STORAGE_KEY;
}

export function resolveModulePermissions(user: StaffProfile): KSBMPermissions {
  const p = user.permissions.atmCash;
  return {
    viewDashboard: p.access,
    feedCash: p.access && p.canLogFeedings,
    recordWithdrawal: p.access && p.canRecordWithdrawals,
    runCycleCount: p.access && p.canEditCycleCounts,
    approveAdjustment: p.access && p.canApproveAdjustments,
    viewHistory: p.access && p.canViewHistory,
    exportData: p.access && p.canExportData,
    manageModuleSettings: p.access && (p.canManageSettings || user.permissions.adminSettings),
  };
}

export function canAccessModuleTab(permissions: KSBMPermissions, tab: ModuleTabId): boolean {
  switch (tab) {
    case 'dashboard':
      return permissions.viewDashboard;
    case 'feed':
      return permissions.feedCash;
    case 'withdrawal':
      return permissions.recordWithdrawal;
    case 'cycle_count':
      return permissions.runCycleCount;
    case 'history':
      return permissions.viewHistory;
    case 'config':
      return permissions.manageModuleSettings;
  }
}

export const DEFAULT_MODULE_STATE: ATMModuleState = {
  inventory: {
    expectedNotes20: 0,
    expectedNotes50: 0,
  },
  transactions: [],
  settings: {
    thresholds: {
      minTotalCash: 1500,
      minNotes20: 30,
      minNotes50: 30,
    },
    webhookUrl: '',
    spreadsheetId: '',
    autoSyncEnabled: false,
    autoPullOnOpen: false,
    lastSyncedAt: null,
  },
};

/**
 * Projects KSBM centralized BusinessConfig thresholds & Google Sync settings
 * into the ATM module settings while keeping operational `lastSyncedAt`.
 */
export function mergeBusinessConfig(
  settings: ATMModuleSettings,
  businessConfig?: BusinessConfig
): ATMModuleSettings {
  if (!businessConfig) return settings;
  return {
    ...settings,
    thresholds: {
      minTotalCash: businessConfig.atmThresholds?.minTotalCash ?? businessConfig.atmLowCashAlert,
      minNotes20: businessConfig.atmThresholds?.minNotes20 ?? settings.thresholds.minNotes20,
      minNotes50: businessConfig.atmThresholds?.minNotes50 ?? settings.thresholds.minNotes50,
    },
    webhookUrl: businessConfig.atmGoogleSync.webhookUrl.trim(),
    spreadsheetId: businessConfig.atmGoogleSync.spreadsheetId.trim(),
    autoSyncEnabled: businessConfig.atmGoogleSync.autoSyncEnabled,
    autoPullOnOpen: businessConfig.atmGoogleSync.autoPullOnOpen,
  };
}

/**
 * Reads a CycleCountTransaction from Supabase/localStorage/backup JSON,
 * supporting both camelCase (`rejectBin20`) and snake_case (`reject_bin_20`)
 * keys and safely defaulting missing Reject Bin fields to 0 for legacy records.
 */
export function normalizeCycleCountTransaction(raw: CycleCountTransaction): CycleCountTransaction {
  const rawRecord = raw as CycleCountTransaction & {
    reject_bin_20?: unknown;
    reject_bin_50?: unknown;
    reject_bin_total?: unknown;
  };

  const rejectBin20 = sanitizeNoteCount(
    rawRecord.rejectBin20 ?? rawRecord.reject_bin_20 ?? 0
  );
  const rejectBin50 = sanitizeNoteCount(
    rawRecord.rejectBin50 ?? rawRecord.reject_bin_50 ?? 0
  );
  const computedRejectTotal = calculateRejectBinTotal(rejectBin20, rejectBin50);
  const rejectBinTotal =
    typeof rawRecord.rejectBinTotal === 'number' && Number.isFinite(rawRecord.rejectBinTotal)
      ? rawRecord.rejectBinTotal
      : typeof rawRecord.reject_bin_total === 'number' && Number.isFinite(rawRecord.reject_bin_total)
        ? rawRecord.reject_bin_total
        : computedRejectTotal;

  const fallbackMain20 = Math.max(0, sanitizeNoteCount(rawRecord.physicalNotes20 ?? rawRecord.notes20 ?? 0) - rejectBin20);
  const fallbackMain50 = Math.max(0, sanitizeNoteCount(rawRecord.physicalNotes50 ?? rawRecord.notes50 ?? 0) - rejectBin50);
  const mainCassette20 =
    typeof rawRecord.mainCassette20 === 'number' && Number.isFinite(rawRecord.mainCassette20)
      ? sanitizeNoteCount(rawRecord.mainCassette20)
      : fallbackMain20;
  const mainCassette50 =
    typeof rawRecord.mainCassette50 === 'number' && Number.isFinite(rawRecord.mainCassette50)
      ? sanitizeNoteCount(rawRecord.mainCassette50)
      : fallbackMain50;

  const breakdown = calculateCombinedCashBreakdown(
    mainCassette20,
    mainCassette50,
    rejectBin20,
    rejectBin50
  );

  const expectedNotes20 =
    typeof rawRecord.expectedNotes20 === 'number' && Number.isFinite(rawRecord.expectedNotes20)
      ? rawRecord.expectedNotes20
      : 0;
  const expectedNotes50 =
    typeof rawRecord.expectedNotes50 === 'number' && Number.isFinite(rawRecord.expectedNotes50)
      ? rawRecord.expectedNotes50
      : 0;
  const expectedTotal =
    typeof rawRecord.expectedTotal === 'number' && Number.isFinite(rawRecord.expectedTotal)
      ? rawRecord.expectedTotal
      : calculateCashTotal(expectedNotes20, expectedNotes50);

  const physicalNotes20 = breakdown.combinedNotes20;
  const physicalNotes50 = breakdown.combinedNotes50;
  const physicalTotal = breakdown.combinedTotal;
  const varianceNotes20 = physicalNotes20 - expectedNotes20;
  const varianceNotes50 = physicalNotes50 - expectedNotes50;
  const varianceTotal = physicalTotal - expectedTotal;
  const finalRejectTotal = computedRejectTotal || rejectBinTotal;

  return {
    ...raw,
    mainCassette20: breakdown.mainCassette20,
    mainCassette50: breakdown.mainCassette50,
    rejectBin20: breakdown.rejectBin20,
    rejectBin50: breakdown.rejectBin50,
    rejectBinTotal: finalRejectTotal,
    reject_bin_20: breakdown.rejectBin20,
    reject_bin_50: breakdown.rejectBin50,
    reject_bin_total: finalRejectTotal,
    physicalNotes20,
    physicalNotes50,
    physicalTotal,
    expectedNotes20,
    expectedNotes50,
    expectedTotal,
    notes20: physicalNotes20,
    notes50: physicalNotes50,
    totalAmount: physicalTotal,
    varianceNotes20,
    varianceNotes50,
    varianceTotal,
    status:
      varianceTotal === 0 && varianceNotes20 === 0 && varianceNotes50 === 0
        ? 'matched'
        : 'discrepancy',
  };
}

export function normalizeATMTransactions(transactions: ATMTransaction[]): ATMTransaction[] {
  return transactions.map((tx) =>
    tx.type === 'cycle_count' ? normalizeCycleCountTransaction(tx) : tx
  );
}

/**
 * Serializes ATM state for Supabase persistence, ensuring every cycle_count record
 * carries both camelCase fields and snake_case DB columns (`reject_bin_20`,
 * `reject_bin_50`, `reject_bin_total`) defaulting to 0 for legacy records.
 */
export function serializeATMStateForSupabase(state: ATMModuleState): ATMModuleState {
  return {
    ...state,
    transactions: normalizeATMTransactions(state.transactions).map((tx) => {
      if (tx.type !== 'cycle_count') return tx;
      const rejectBin20 = sanitizeNoteCount(tx.rejectBin20);
      const rejectBin50 = sanitizeNoteCount(tx.rejectBin50);
      const rejectBinTotal = calculateRejectBinTotal(rejectBin20, rejectBin50);
      return {
        ...tx,
        rejectBin20,
        rejectBin50,
        rejectBinTotal,
        reject_bin_20: rejectBin20,
        reject_bin_50: rejectBin50,
        reject_bin_total: rejectBinTotal,
      };
    }),
  };
}

/**
 * Deserializes ATM state loaded from Supabase/localStorage, defaulting missing
 * Reject Bin fields to 0 so older records remain valid.
 */
export function deserializeATMStateFromSupabase(
  parsed: Partial<ATMModuleState>,
  businessConfig?: BusinessConfig
): ATMModuleState {
  const baseSettings: ATMModuleSettings = {
    ...DEFAULT_MODULE_STATE.settings,
    lastSyncedAt:
      typeof parsed.settings?.lastSyncedAt === 'string' ? parsed.settings.lastSyncedAt : null,
  };

  return {
    inventory: {
      expectedNotes20:
        typeof parsed.inventory?.expectedNotes20 === 'number'
          ? parsed.inventory.expectedNotes20
          : 0,
      expectedNotes50:
        typeof parsed.inventory?.expectedNotes50 === 'number'
          ? parsed.inventory.expectedNotes50
          : 0,
    },
    transactions: Array.isArray(parsed.transactions)
      ? normalizeATMTransactions(parsed.transactions)
      : [],
    settings: mergeBusinessConfig(baseSettings, businessConfig),
  };
}

export function loadATMModuleState(businessConfig?: BusinessConfig): ATMModuleState {
  const key = getModuleStorageKey(businessConfig?.storeId);
  try {
    const raw = localStorage.getItem(key);
    if (!raw) {
      return {
        ...DEFAULT_MODULE_STATE,
        settings: mergeBusinessConfig(DEFAULT_MODULE_STATE.settings, businessConfig),
      };
    }
    const parsed = JSON.parse(raw) as Partial<ATMModuleState>;
    return deserializeATMStateFromSupabase(parsed, businessConfig);
  } catch {
    return {
      ...DEFAULT_MODULE_STATE,
      settings: mergeBusinessConfig(DEFAULT_MODULE_STATE.settings, businessConfig),
    };
  }
}

export function saveATMModuleState(
  state: ATMModuleState,
  storeId?: string,
  options?: { skipCloudSync?: boolean; actorName?: string }
): void {
  try {
    const serialized = serializeATMStateForSupabase(state);
    localStorage.setItem(getModuleStorageKey(storeId), JSON.stringify(serialized));
    if (!options?.skipCloudSync) {
      syncModuleState('atm_cash', serialized, options?.actorName || 'ATM Cash Manager');
    }
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export interface ParsedBackupResult {
  ok: boolean;
  state?: ATMModuleState;
  meta?: {
    sourceLabel: string;
    exportedAt: string | null;
    transactionCount: number;
    expectedTotalAUD: number;
    expectedNotes20: number;
    expectedNotes50: number;
  };
  error?: string;
}

export function parseBackupJson(
  rawText: string,
  currentSettings: ATMModuleSettings
): ParsedBackupResult {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'Backup file does not contain valid JSON.' };
    }

    let candidateInventory: Record<string, unknown> | undefined;
    let candidateTransactions: unknown;
    let exportedAt: string | null = null;
    let sourceLabel = 'JSON Backup';

    if (parsed.data && typeof parsed.data === 'object') {
      const dataObj = parsed.data as Record<string, unknown>;
      candidateInventory = dataObj.inventory as Record<string, unknown> | undefined;
      candidateTransactions = dataObj.transactions;
      exportedAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null;
      sourceLabel = 'Local JSON Backup';
    } else if (
      parsed.event === 'full_sync' ||
      parsed.event === 'transaction' ||
      Array.isArray(parsed.transactions)
    ) {
      candidateInventory = parsed.inventory as Record<string, unknown> | undefined;
      candidateTransactions = parsed.transactions;
      exportedAt = typeof parsed.sentAt === 'string' ? parsed.sentAt : null;
      sourceLabel = 'Google Drive Backup';
    } else {
      return {
        ok: false,
        error: 'Unrecognized backup format. Expected a Kwik Stop ATM JSON backup file.',
      };
    }

    if (!Array.isArray(candidateTransactions)) {
      return { ok: false, error: 'Backup file is missing transaction records.' };
    }

    const validTransactions = normalizeATMTransactions(
      candidateTransactions.filter(
        (item): item is ATMTransaction =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as ATMTransaction).id === 'string' &&
          typeof (item as ATMTransaction).type === 'string' &&
          typeof (item as ATMTransaction).timestamp === 'string'
      )
    );

    const expectedNotes20 =
      typeof candidateInventory?.expectedNotes20 === 'number'
        ? candidateInventory.expectedNotes20
        : 0;
    const expectedNotes50 =
      typeof candidateInventory?.expectedNotes50 === 'number'
        ? candidateInventory.expectedNotes50
        : 0;

    const nextState: ATMModuleState = {
      inventory: {
        expectedNotes20,
        expectedNotes50,
      },
      transactions: validTransactions,
      settings: {
        ...currentSettings,
        lastSyncedAt: exportedAt ?? currentSettings.lastSyncedAt,
      },
    };

    return {
      ok: true,
      state: nextState,
      meta: {
        sourceLabel,
        exportedAt,
        transactionCount: validTransactions.length,
        expectedTotalAUD: calculateCashTotal(expectedNotes20, expectedNotes50),
        expectedNotes20,
        expectedNotes50,
      },
    };
  } catch {
    return {
      ok: false,
      error: 'Could not parse JSON file. Make sure it is a valid .json backup.',
    };
  }
}

export interface CashRunwayEstimate {
  hasData: boolean;
  avgDailyWithdrawal: number;
  daysRemaining: number | null;
  sampleDays: number;
}

export function calculateCashRunway(
  transactions: ATMTransaction[],
  currentTotalCash: number
): CashRunwayEstimate {
  const now = Date.now();
  const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
  const recentWithdrawals = transactions.filter(
    (tx) => tx.type === 'withdrawal' && now - new Date(tx.timestamp).getTime() <= fourteenDaysMs
  );

  if (recentWithdrawals.length === 0) {
    return { hasData: false, avgDailyWithdrawal: 0, daysRemaining: null, sampleDays: 0 };
  }

  const totalDispensed = recentWithdrawals.reduce((sum, tx) => sum + tx.totalAmount, 0);
  const distinctDays = new Set(
    recentWithdrawals.map((tx) =>
      tx.type === 'withdrawal' ? tx.settlementDate : tx.timestamp.slice(0, 10)
    )
  ).size;

  const avgDailyWithdrawal = Math.round(totalDispensed / Math.max(1, distinctDays));
  const daysRemaining =
    avgDailyWithdrawal > 0 && currentTotalCash > 0
      ? Math.max(0, Math.round((currentTotalCash / avgDailyWithdrawal) * 10) / 10)
      : currentTotalCash <= 0
        ? 0
        : null;

  return {
    hasData: true,
    avgDailyWithdrawal,
    daysRemaining,
    sampleDays: distinctDays,
  };
}

/**
 * Computes live summary metrics exposed to the KSBM Master Dashboard Home screen.
 */
export function computeATMDashboardSummary(state: ATMModuleState): ATMDashboardSummary {
  const { inventory, settings, transactions } = state;
  const expectedTotalAUD = calculateCashTotal(
    inventory.expectedNotes20,
    inventory.expectedNotes50
  );
  const runway = calculateCashRunway(transactions, expectedTotalAUD);

  const lowCashReasons: string[] = [];
  if (expectedTotalAUD < settings.thresholds.minTotalCash) {
    lowCashReasons.push(
      `Total cash (${formatCurrencyAUD(expectedTotalAUD)}) < ${formatCurrencyAUD(
        settings.thresholds.minTotalCash
      )}`
    );
  }
  if (inventory.expectedNotes20 < settings.thresholds.minNotes20) {
    lowCashReasons.push(`$20s (${inventory.expectedNotes20}) < ${settings.thresholds.minNotes20} min`);
  }
  if (inventory.expectedNotes50 < settings.thresholds.minNotes50) {
    lowCashReasons.push(`$50s (${inventory.expectedNotes50}) < ${settings.thresholds.minNotes50} min`);
  }

  const lastCycleCount = transactions.find(
    (tx): tx is CycleCountTransaction => tx.type === 'cycle_count'
  );

  return {
    expectedTotalAUD,
    expectedNotes20: inventory.expectedNotes20,
    expectedNotes50: inventory.expectedNotes50,
    isLowCash: lowCashReasons.length > 0,
    lowCashReasons,
    avgDailyWithdrawalAUD: runway.avgDailyWithdrawal,
    estimatedRunwayDays: runway.daysRemaining,
    lastCycleCountStatus: lastCycleCount ? lastCycleCount.status : 'none',
    lastCycleCountVarianceAUD: lastCycleCount ? lastCycleCount.varianceTotal : null,
    lastCycleCountAt: lastCycleCount ? lastCycleCount.timestamp : null,
  };
}

/**
 * Convenience reader for KSBM Master Shell Dashboard widgets when the ATM module is not mounted.
 */
export function getATMDashboardSummary(businessConfig?: BusinessConfig): ATMDashboardSummary {
  return computeATMDashboardSummary(loadATMModuleState(businessConfig));
}

export function formatTransactionShareText(
  tx: ATMTransaction,
  currentInventory?: ATMInventory
): string {
  const dateStr = formatDateTimeAU(tx.timestamp);
  const lines: string[] = [];

  if (tx.type === 'feed') {
    lines.push('Kwik Stop ATM — Cash Feed');
    lines.push(`Time: ${dateStr}`);
    lines.push(`Staff: ${tx.staffName}`);
    lines.push(`Added: +${formatCurrencyAUD(tx.totalAmount)} (${tx.notes20}×$20, ${tx.notes50}×$50)`);
  } else if (tx.type === 'withdrawal') {
    lines.push('Kwik Stop ATM — Daily Withdrawal');
    lines.push(`EOD Date: ${tx.settlementDate} (${dateStr})`);
    lines.push(`Recorded By: ${tx.staffName}`);
    lines.push(
      `Dispensed: -${formatCurrencyAUD(tx.totalAmount)} (${tx.notes20}×$20, ${tx.notes50}×$50)`
    );
  } else if (tx.type === 'cycle_count') {
    const mainTotal = calculateCashTotal(tx.mainCassette20, tx.mainCassette50);
    const reject20 = sanitizeNoteCount(tx.rejectBin20);
    const reject50 = sanitizeNoteCount(tx.rejectBin50);
    const rejectTotal = calculateRejectBinTotal(reject20, reject50);
    lines.push('Kwik Stop ATM — Cycle Count Audit');
    lines.push(`Time: ${dateStr}`);
    lines.push(`Counted By: ${tx.staffName}`);
    lines.push(
      `Main Cassette: ${formatCurrencyAUD(mainTotal)} (${tx.mainCassette20}×$20, ${tx.mainCassette50}×$50)`
    );
    lines.push(
      `Reject Bin: ${formatCurrencyAUD(rejectTotal)} (${reject20}×$20, ${reject50}×$50)`
    );
    lines.push(
      `Combined Physical: ${formatCurrencyAUD(tx.physicalTotal)} (${tx.physicalNotes20}×$20, ${tx.physicalNotes50}×$50)`
    );
    lines.push(`Expected: ${formatCurrencyAUD(tx.expectedTotal)}`);
    lines.push(
      tx.status === 'matched'
        ? 'Status: EXACT MATCH — Cash Balanced'
        : `Status: DISCREPANCY (${tx.varianceTotal >= 0 ? '+' : ''}${formatCurrencyAUD(tx.varianceTotal)})`
    );
  } else {
    lines.push('Kwik Stop ATM — Balance Adjustment');
    lines.push(`Time: ${dateStr}`);
    lines.push(`Supervisor: ${tx.staffName}`);
    lines.push(`Reason: ${tx.reason}`);
  }

  if (tx.reference) {
    lines.push(`Ref: ${tx.reference}`);
  }

  if (currentInventory) {
    const bal = calculateCashTotal(currentInventory.expectedNotes20, currentInventory.expectedNotes50);
    lines.push(
      `Current Expected ATM: ${formatCurrencyAUD(bal)} (${currentInventory.expectedNotes20}×$20, ${currentInventory.expectedNotes50}×$50)`
    );
  }

  return lines.join('\n');
}

export function createTransactionId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const ts = Date.now().toString(36).slice(-4).toUpperCase();
  return `${prefix}-${ts}${rand}`;
}

export function toLocalDateTimeInputValue(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${formatISODateAU(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function toLocalDateInputValue(date: Date = new Date()): string {
  return formatISODateAU(date);
}

export function formatDateTimeAU(isoString: string): string {
  return sharedFormatDateTimeAU(isoString);
}

export function formatDateAU(isoOrDate: string): string {
  const normalized = isoOrDate.length === 10 ? `${isoOrDate}T12:00:00` : isoOrDate;
  return sharedFormatDateAU(normalized);
}

export function exportTransactionsToCSV(transactions: ATMTransaction[]): void {
  const headers = [
    'ID',
    'Type',
    'Timestamp',
    'Staff Member',
    '$20 Notes',
    '$50 Notes',
    'Main Cassette Total ($)',
    'Reject Bin $20 Notes',
    'Reject Bin $50 Notes',
    'Reject Bin Total ($)',
    'Combined Total AUD ($)',
    'Reference / Notes',
    'Details / Status',
    'Sync Status',
  ];

  const rows = transactions.map((tx) => {
    let details = '';
    let mainCassetteTotal: number | string = '';
    let rejectBin20: number | string = '';
    let rejectBin50: number | string = '';
    let rejectBinTotal: number | string = '';

    if (tx.type === 'withdrawal') {
      details =
        tx.entryMode === 'amount'
          ? `EOD ${tx.settlementDate} (Total $ Mode - Est. Split)`
          : `EOD ${tx.settlementDate} (Note Count Mode)`;
    } else if (tx.type === 'cycle_count') {
      const r20 = sanitizeNoteCount(tx.rejectBin20);
      const r50 = sanitizeNoteCount(tx.rejectBin50);
      const rTotal = calculateRejectBinTotal(r20, r50);
      mainCassetteTotal = calculateCashTotal(tx.mainCassette20, tx.mainCassette50);
      rejectBin20 = r20;
      rejectBin50 = r50;
      rejectBinTotal = rTotal;
      details =
        tx.status === 'matched'
          ? `Exact Match (Main: $${mainCassetteTotal}, Reject: $${rTotal} [${r20}x$20/${r50}x$50])`
          : `Variance ${tx.varianceTotal >= 0 ? '+' : ''}$${tx.varianceTotal} (${tx.varianceNotes20}x$20, ${tx.varianceNotes50}x$50) | Main: $${mainCassetteTotal}, Reject: $${rTotal}${tx.adjusted ? ' - Adjusted' : ''}`;
    } else if (tx.type === 'adjustment') {
      details = `Reconciliation Adjustment: ${tx.reason}`;
    } else {
      details = 'Cash Replenishment';
    }

    return [
      tx.id,
      tx.type,
      formatDateTimeAU(tx.timestamp),
      tx.staffName,
      tx.notes20,
      tx.notes50,
      mainCassetteTotal,
      rejectBin20,
      rejectBin50,
      rejectBinTotal,
      tx.totalAmount,
      tx.reference ?? '',
      details,
      tx.syncStatus,
    ];
  });

  downloadCSV(`kwik-stop-atm-log-${toLocalDateInputValue()}`, headers, rows);
}

export function exportFullBackupJSON(state: ATMModuleState): void {
  const payload = {
    application: 'Kwik Stop ATM Cash Tracker',
    currency: 'AUD',
    supportedDenominations: [20, 50],
    exportedAt: new Date().toISOString(),
    data: state,
  };
  downloadJSON(`kwik-stop-atm-backup-${toLocalDateInputValue()}`, payload);
}

export function exportAtmLedgerPDF(
  state: ATMModuleState,
  transactions: ATMTransaction[],
  businessConfig: BusinessConfig,
  generatedBy: string
): void {
  const summary = computeATMDashboardSummary(state);
  exportKwikStopPDF({
    filename: `kwik-stop-atm-ledger-${toLocalDateInputValue()}`,
    title: 'ATM Cash Cassette & Audit Ledger',
    subtitle: `AUD $20 & $50 Note Inventory Report (${transactions.length} entries)`,
    storeName: businessConfig.storeName,
    storeAddress: businessConfig.address,
    storeAbn: businessConfig.abn,
    storePhone: businessConfig.phone,
    generatedBy,
    summaryStats: [
      { label: 'Expected Total', value: formatCurrencyAUD(summary.expectedTotalAUD) },
      { label: '$20 Cassette', value: `${summary.expectedNotes20} notes` },
      { label: '$50 Cassette', value: `${summary.expectedNotes50} notes` },
      {
        label: 'Status',
        value: summary.isLowCash ? 'LOW CASH ALERT' : 'Healthy Reserve',
      },
    ],
    columns: [
      { header: 'Date & Time', widthRatio: 1.5 },
      { header: 'Type', widthRatio: 1.2 },
      { header: 'Staff', widthRatio: 1.1 },
      { header: '$20s', align: 'right', widthRatio: 0.6 },
      { header: '$50s', align: 'right', widthRatio: 0.6 },
      { header: 'Amount', align: 'right', widthRatio: 0.9 },
      { header: 'Reference / Notes', widthRatio: 1.8 },
    ],
    rows: transactions.map((tx) => {
      const typeLabel =
        tx.type === 'feed'
          ? 'Cash Feed'
          : tx.type === 'withdrawal'
            ? 'Daily Withdrawal'
            : tx.type === 'cycle_count'
              ? tx.status === 'matched'
                ? 'Cycle Count (OK)'
                : 'Cycle Count (Var)'
              : 'Adjustment';
      const prefix = tx.type === 'feed' ? '+' : tx.type === 'withdrawal' ? '-' : '';
      const detail =
        tx.type === 'adjustment'
          ? tx.reason
          : tx.type === 'cycle_count'
            ? (() => {
                const mainTotal = calculateCashTotal(tx.mainCassette20, tx.mainCassette50);
                const r20 = sanitizeNoteCount(tx.rejectBin20);
                const r50 = sanitizeNoteCount(tx.rejectBin50);
                const rTotal = calculateRejectBinTotal(r20, r50);
                return `Main ${formatCurrencyAUD(mainTotal)} + Reject ${formatCurrencyAUD(rTotal)} (${r20}×$20, ${r50}×$50) · Var ${tx.varianceTotal >= 0 ? '+' : ''}${formatCurrencyAUD(tx.varianceTotal)}${tx.reference ? ` · ${tx.reference}` : ''}`;
              })()
            : tx.reference || (tx.type === 'withdrawal' ? `EOD ${tx.settlementDate}` : 'Cassette load');
      return [
        formatDateTimeAU(tx.timestamp),
        typeLabel,
        tx.staffName,
        tx.notes20,
        tx.notes50,
        `${prefix}${formatCurrencyAUD(tx.totalAmount)}`,
        detail,
      ];
    }),
  });
}

export function exportAtmReconciliationSlipPDF(
  audit: CycleCountTransaction,
  businessConfig: BusinessConfig,
  generatedBy: string
): void {
  const mainTotal = calculateCashTotal(audit.mainCassette20, audit.mainCassette50);
  const r20 = sanitizeNoteCount(audit.rejectBin20);
  const r50 = sanitizeNoteCount(audit.rejectBin50);
  const rTotal =
    typeof audit.rejectBinTotal === 'number'
      ? audit.rejectBinTotal
      : calculateRejectBinTotal(r20, r50);
  const isMatched =
    audit.varianceTotal === 0 && audit.varianceNotes20 === 0 && audit.varianceNotes50 === 0;

  const noteLines = [
    audit.reference ? `Audit Note: ${audit.reference}` : null,
    audit.adjusted
      ? `Adjusted By: ${audit.adjustedBy || 'Supervisor'} — Reason: ${audit.adjustmentReason || 'Reconciled'}`
      : null,
    'Sign-Off: Counted By ____________________    Verified By Manager ____________________',
  ].filter(Boolean) as string[];

  exportKwikStopPDF({
    filename: `atm-eod-slip-${audit.id}-${toLocalDateInputValue()}`,
    title: 'ATM EOD Reconciliation Slip',
    subtitle: `Slip ${audit.id} · Counted ${formatDateTimeAU(audit.timestamp)} by ${audit.staffName} · ${
      isMatched ? 'EXACT MATCH (BALANCED)' : 'DISCREPANCY DETECTED'
    }`,
    storeName: businessConfig.storeName,
    storeAddress: businessConfig.address,
    storeAbn: businessConfig.abn,
    storePhone: businessConfig.phone,
    generatedBy,
    summaryStats: [
      { label: 'Main Cassette', value: formatCurrencyAUD(mainTotal) },
      { label: 'Reject Bin', value: formatCurrencyAUD(rTotal) },
      { label: 'Combined Physical', value: formatCurrencyAUD(audit.physicalTotal) },
      {
        label: 'Variance',
        value: `${audit.varianceTotal > 0 ? '+' : ''}${formatCurrencyAUD(audit.varianceTotal)}`,
      },
    ],
    columns: [
      { header: 'Section / Note', widthRatio: 1.8 },
      { header: 'Expected', align: 'right', widthRatio: 1.2 },
      { header: 'Physical', align: 'right', widthRatio: 1.2 },
      { header: 'Variance', align: 'right', widthRatio: 1.2 },
    ],
    rows: [
      [
        'Main Cassette $20',
        '—',
        `${audit.mainCassette20} (${formatCurrencyAUD(audit.mainCassette20 * 20)})`,
        '—',
      ],
      [
        'Main Cassette $50',
        '—',
        `${audit.mainCassette50} (${formatCurrencyAUD(audit.mainCassette50 * 50)})`,
        '—',
      ],
      ['Reject Bin $20', '—', `${r20} (${formatCurrencyAUD(r20 * 20)})`, '—'],
      ['Reject Bin $50', '—', `${r50} (${formatCurrencyAUD(r50 * 50)})`, '—'],
      [
        'Combined $20 Total',
        `${audit.expectedNotes20} (${formatCurrencyAUD(audit.expectedNotes20 * 20)})`,
        `${audit.physicalNotes20} (${formatCurrencyAUD(audit.physicalNotes20 * 20)})`,
        `${audit.varianceNotes20 > 0 ? '+' : ''}${audit.varianceNotes20} (${audit.varianceNotes20 >= 0 ? '+' : ''}${formatCurrencyAUD(audit.varianceNotes20 * 20)})`,
      ],
      [
        'Combined $50 Total',
        `${audit.expectedNotes50} (${formatCurrencyAUD(audit.expectedNotes50 * 50)})`,
        `${audit.physicalNotes50} (${formatCurrencyAUD(audit.physicalNotes50 * 50)})`,
        `${audit.varianceNotes50 > 0 ? '+' : ''}${audit.varianceNotes50} (${audit.varianceNotes50 >= 0 ? '+' : ''}${formatCurrencyAUD(audit.varianceNotes50 * 50)})`,
      ],
      [
        'TOTAL AUD',
        formatCurrencyAUD(audit.expectedTotal),
        formatCurrencyAUD(audit.physicalTotal),
        `${audit.varianceTotal > 0 ? '+' : ''}${formatCurrencyAUD(audit.varianceTotal)}`,
      ],
    ],
    notes: noteLines.join('\n\n'),
  });
}

export function generateSampleStoreState(
  existingSettings?: ATMModuleSettings
): ATMModuleState {
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000).toISOString();
  const dateOfHoursAgo = (h: number) => toLocalDateInputValue(new Date(now - h * 3600 * 1000));

  const tx1: ATMTransaction = {
    id: 'FD-1001',
    type: 'feed',
    timestamp: hoursAgo(96),
    createdAt: hoursAgo(96),
    staffName: 'Bhavin Patel',
    notes20: 100,
    notes50: 120,
    totalAmount: calculateCashTotal(100, 120),
    reference: 'ANZ Bank Slip #4092',
    syncStatus: 'not_configured',
  };

  const tx2: ATMTransaction = {
    id: 'WD-1002',
    type: 'withdrawal',
    timestamp: hoursAgo(72),
    createdAt: hoursAgo(72),
    settlementDate: dateOfHoursAgo(72),
    staffName: 'Sarah Jenkins',
    entryMode: 'notes',
    notes20: 34,
    notes50: 38,
    totalAmount: calculateCashTotal(34, 38),
    reference: 'EOD Batch #881',
    syncStatus: 'not_configured',
  };

  const tx3: ATMTransaction = {
    id: 'WD-1003',
    type: 'withdrawal',
    timestamp: hoursAgo(48),
    createdAt: hoursAgo(48),
    settlementDate: dateOfHoursAgo(48),
    staffName: 'Marcus Chen',
    entryMode: 'notes',
    notes20: 21,
    notes50: 27,
    totalAmount: calculateCashTotal(21, 27),
    reference: 'EOD Batch #882',
    syncStatus: 'not_configured',
  };

  const tx4: ATMTransaction = {
    id: 'CC-1004',
    type: 'cycle_count',
    timestamp: hoursAgo(26),
    createdAt: hoursAgo(26),
    staffName: 'Sarah Jenkins',
    mainCassette20: 44,
    mainCassette50: 54,
    rejectBin20: 1,
    rejectBin50: 1,
    rejectBinTotal: calculateRejectBinTotal(1, 1),
    reject_bin_20: 1,
    reject_bin_50: 1,
    reject_bin_total: calculateRejectBinTotal(1, 1),
    physicalNotes20: 45,
    physicalNotes50: 55,
    physicalTotal: calculateCashTotal(45, 55),
    expectedNotes20: 45,
    expectedNotes50: 55,
    expectedTotal: calculateCashTotal(45, 55),
    notes20: 45,
    notes50: 55,
    totalAmount: calculateCashTotal(45, 55),
    varianceNotes20: 0,
    varianceNotes50: 0,
    varianceTotal: 0,
    status: 'matched',
    reference: 'Mid-week safe audit',
    syncStatus: 'not_configured',
  };

  const tx5: ATMTransaction = {
    id: 'WD-1005',
    type: 'withdrawal',
    timestamp: hoursAgo(10),
    createdAt: hoursAgo(10),
    settlementDate: dateOfHoursAgo(10),
    staffName: 'Sarah Jenkins',
    entryMode: 'notes',
    notes20: 18,
    notes50: 24,
    totalAmount: calculateCashTotal(18, 24),
    reference: 'EOD Batch #883',
    syncStatus: 'not_configured',
  };

  return {
    inventory: {
      expectedNotes20: 27,
      expectedNotes50: 31,
    },
    transactions: [tx5, tx4, tx3, tx2, tx1],
    settings: existingSettings ?? DEFAULT_MODULE_STATE.settings,
  };
}
