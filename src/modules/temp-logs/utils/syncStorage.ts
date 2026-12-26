import type { BusinessConfig } from '../../../types';
import {
  DEFAULT_NOTIFICATION_OPTIONS,
  DEFAULT_REMINDER_TIMES,
  INITIAL_EQUIPMENTS,
  STORAGE_KEYS,
  generateInitialRecords,
} from '../constants';
import type {
  AppNotification,
  Equipment,
  JaaleeConfig,
  NotificationOptions,
  TempRecord,
} from '../types';

export interface TempLogCloudPayload {
  equipments: Equipment[];
  records: TempRecord[];
  jaaleeConfig: JaaleeConfig;
  notifications: AppNotification[];
  reminderTimes: string[];
  notificationOptions: NotificationOptions;
}

function safeLoad<T>(key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function loadTempLogCloudPayload(businessConfig?: BusinessConfig): TempLogCloudPayload {
  return {
    equipments: safeLoad<Equipment[]>(STORAGE_KEYS.EQUIPMENTS, INITIAL_EQUIPMENTS),
    records: safeLoad<TempRecord[]>(STORAGE_KEYS.RECORDS, generateInitialRecords()),
    jaaleeConfig: safeLoad<JaaleeConfig>(STORAGE_KEYS.JAALEE_CONFIG, {
      account: businessConfig?.jaaleeIoT?.accountEmail || '',
      token: '',
      isLoggedIn: false,
      autoImportHour: businessConfig?.jaaleeIoT?.autoSyncEnabled ?? false,
    }),
    notifications: safeLoad<AppNotification[]>(STORAGE_KEYS.NOTIFICATIONS, []),
    reminderTimes: safeLoad<string[]>(STORAGE_KEYS.REMINDER_TIMES, DEFAULT_REMINDER_TIMES),
    notificationOptions: safeLoad<NotificationOptions>(
      STORAGE_KEYS.NOTIFICATION_OPTIONS,
      DEFAULT_NOTIFICATION_OPTIONS
    ),
  };
}

export function applyRemoteTempLogPayload(payload: Partial<TempLogCloudPayload>): void {
  try {
    if (Array.isArray(payload.equipments)) {
      localStorage.setItem(STORAGE_KEYS.EQUIPMENTS, JSON.stringify(payload.equipments));
    }
    if (Array.isArray(payload.records)) {
      localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(payload.records));
    }
    if (payload.jaaleeConfig && typeof payload.jaaleeConfig === 'object') {
      localStorage.setItem(STORAGE_KEYS.JAALEE_CONFIG, JSON.stringify(payload.jaaleeConfig));
    }
    if (Array.isArray(payload.notifications)) {
      localStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(payload.notifications));
    }
    if (Array.isArray(payload.reminderTimes)) {
      localStorage.setItem(STORAGE_KEYS.REMINDER_TIMES, JSON.stringify(payload.reminderTimes));
    }
    if (payload.notificationOptions && typeof payload.notificationOptions === 'object') {
      localStorage.setItem(
        STORAGE_KEYS.NOTIFICATION_OPTIONS,
        JSON.stringify(payload.notificationOptions)
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}
