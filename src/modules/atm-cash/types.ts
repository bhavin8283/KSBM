import type { AtmCashSummary } from '../../types';

export type ModuleTabId =
  | 'dashboard'
  | 'feed'
  | 'withdrawal'
  | 'cycle_count'
  | 'history'
  | 'config';

export type TransactionType = 'feed' | 'withdrawal' | 'cycle_count' | 'adjustment';

export type WebhookSyncStatus = 'synced' | 'pending' | 'failed' | 'not_configured' | 'disabled';

export interface KSBMPermissions {
  viewDashboard: boolean;
  feedCash: boolean;
  recordWithdrawal: boolean;
  runCycleCount: boolean;
  approveAdjustment: boolean;
  viewHistory: boolean;
  exportData: boolean;
  manageModuleSettings: boolean;
}

export interface ATMInventory {
  expectedNotes20: number;
  expectedNotes50: number;
}

export interface LowCashThresholds {
  minTotalCash: number;
  minNotes20: number;
  minNotes50: number;
}

export interface ATMModuleSettings {
  thresholds: LowCashThresholds;
  webhookUrl: string;
  spreadsheetId?: string;
  autoSyncEnabled: boolean;
  autoPullOnOpen?: boolean;
  lastSyncedAt: string | null;
}

export interface BaseTransaction {
  id: string;
  type: TransactionType;
  timestamp: string;
  createdAt: string;
  staffName: string;
  notes20: number;
  notes50: number;
  totalAmount: number;
  reference?: string;
  syncStatus: WebhookSyncStatus;
  syncError?: string;
}

export interface FeedTransaction extends BaseTransaction {
  type: 'feed';
}

export interface WithdrawalTransaction extends BaseTransaction {
  type: 'withdrawal';
  settlementDate: string;
  entryMode: 'notes' | 'amount';
  estimatedBreakdown?: boolean;
}

export interface CycleCountTransaction extends BaseTransaction {
  type: 'cycle_count';
  mainCassette20: number;
  mainCassette50: number;
  rejectBin20: number;
  rejectBin50: number;
  rejectBinTotal: number;
  reject_bin_20?: number;
  reject_bin_50?: number;
  reject_bin_total?: number;
  physicalNotes20: number;
  physicalNotes50: number;
  physicalTotal: number;
  expectedNotes20: number;
  expectedNotes50: number;
  expectedTotal: number;
  varianceNotes20: number;
  varianceNotes50: number;
  varianceTotal: number;
  status: 'matched' | 'discrepancy';
  adjusted?: boolean;
  adjustmentReason?: string;
  adjustedBy?: string;
  adjustedAt?: string;
}

export interface AdjustmentTransaction extends BaseTransaction {
  type: 'adjustment';
  cycleCountId: string;
  previousExpected20: number;
  previousExpected50: number;
  newExpected20: number;
  newExpected50: number;
  reason: string;
}

export type ATMTransaction =
  | FeedTransaction
  | WithdrawalTransaction
  | CycleCountTransaction
  | AdjustmentTransaction;

export interface ATMModuleState {
  inventory: ATMInventory;
  transactions: ATMTransaction[];
  settings: ATMModuleSettings;
}

export interface ToastMessage {
  id: string;
  kind: 'success' | 'warning' | 'error' | 'info';
  title: string;
  detail?: string;
}

export type ATMDashboardSummary = AtmCashSummary;
