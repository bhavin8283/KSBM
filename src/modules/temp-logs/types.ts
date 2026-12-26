import type { BusinessConfig, StaffProfile, TempLogSummary } from '../../types';

export interface DayShift {
  active: boolean;
  start: string;
  end: string;
}

export interface TempLogPermissions {
  canViewDashboard: boolean;
  canLogTemperature: boolean;
  canSyncIoT: boolean;
  canEditPastLogs: boolean;
  canManageEquipment: boolean;
  canExportReports: boolean;
  canManageSettings: boolean;
  canUseBackdateAudit: boolean;
}

export interface TempLogSmtpOverride {
  host: string;
  port: string;
  username: string;
  senderEmail: string;
  encryption: 'tls' | 'ssl' | 'none' | string;
}

export interface NotificationOptions {
  browserBanner: boolean;
  soundAlert: boolean;
  desktopNotification: boolean;
}

export type EquipmentType = 'Fridge' | 'Freezer' | 'Hot Box' | 'Ambient Box' | 'Other';

export interface Equipment {
  id: string;
  name: string;
  type: EquipmentType;
  location: string;
  isJaalee: boolean;
  mac?: string;
  power?: number;
  tempMinThreshold: number;
  tempMaxThreshold: number;
  notifyMinThreshold?: number;
  notifyMaxThreshold?: number;
  createdAt: string;
}

export type TempRecordSource = 'MANUAL' | 'IOT' | 'SIMULATED';

export interface TempRecord {
  id: string;
  equipmentId: string;
  temperature: number;
  humidity?: number;
  timestamp: number;
  enteredBy: string;
  isManual: boolean;
  isDodgy?: boolean;
  source?: TempRecordSource;
}

export interface JaaleeConfig {
  account: string;
  token: string;
  isLoggedIn: boolean;
  lastImportTime?: string;
  autoImportHour: boolean;
}

export interface AppNotification {
  id: string;
  equipmentId: string;
  equipmentName: string;
  temperature: number;
  timestamp: number;
  message: string;
  resolved: boolean;
}

export type ModuleDashboardSummary = TempLogSummary;

export interface TempLogModuleProps {
  onBackToDashboard?: () => void;
  onSummaryChange?: (summary: TempLogSummary) => void;
  onOpenMasterSettings?: () => void;
}

export type { BusinessConfig, StaffProfile, TempLogSummary };
