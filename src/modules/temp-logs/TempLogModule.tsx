import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  FileText,
  LayoutDashboard,
  Sliders,
  Thermometer,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import { AU_TIMEZONE, formatDateTimeAU, formatTimeAU } from '../../shared/formatters';
import {
  KSBM_CLOUD_SYNC_EVENT,
  syncModuleState,
  writeKsbmModuleRecord,
} from '../../shared/supabaseSync';
import type { BusinessConfig, TempLogSummary } from '../../types';
import { loadTempLogCloudPayload } from './utils/syncStorage';
import DashboardTab from './components/DashboardTab';
import EquipmentTab from './components/EquipmentTab';
import ReportTab from './components/ReportTab';
import SettingsTab from './components/SettingsTab';
import {
  DEFAULT_NOTIFICATION_OPTIONS,
  DEFAULT_REMINDER_TIMES,
  INITIAL_EQUIPMENTS,
  STORAGE_KEYS,
  generateInitialRecords,
} from './constants';
import { syncAllJaaleeTelemetry } from './services/jaaleeService';
import type {
  AppNotification,
  Equipment,
  JaaleeConfig,
  NotificationOptions,
  TempLogModuleProps,
  TempRecord,
} from './types';
import {
  computeDashboardSummary,
  generateSimulatedTestRecords,
  getAlertThresholds,
  getOverdueCheckpoints,
  isSimulatedRecord,
  playAlertTone,
  resolveTempLogPermissions,
  type SimulatedSeedMode,
  type SimulatedSeedResult,
} from './utils/compliance';

function safeLoadStorage<T>(key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function getTempLogDashboardSummary(businessConfig?: BusinessConfig): TempLogSummary {
  const equipments = safeLoadStorage<Equipment[]>(STORAGE_KEYS.EQUIPMENTS, INITIAL_EQUIPMENTS);
  const records = safeLoadStorage<TempRecord[]>(
    STORAGE_KEYS.RECORDS,
    generateInitialRecords()
  );
  const notifications = safeLoadStorage<AppNotification[]>(STORAGE_KEYS.NOTIFICATIONS, []);
  const reminderTimes = safeLoadStorage<string[]>(
    STORAGE_KEYS.REMINDER_TIMES,
    DEFAULT_REMINDER_TIMES
  );
  const timeZone = businessConfig?.timezone || AU_TIMEZONE;
  const overdueCheckpoints = getOverdueCheckpoints(records, reminderTimes, undefined, timeZone);

  return computeDashboardSummary(
    equipments,
    records,
    notifications,
    overdueCheckpoints,
    timeZone
  );
}

export { computeDashboardSummary };

export function TempLogModule({
  onBackToDashboard,
  onSummaryChange,
  onOpenMasterSettings,
}: TempLogModuleProps) {
  const { currentUser, staffProfiles } = useAuth();
  const { businessConfig } = useStore();
  const permissions = resolveTempLogPermissions(currentUser);
  const timeZone = businessConfig.timezone || AU_TIMEZONE;
  const hour12 = businessConfig.timeFormat === '12h';

  const [equipments, setEquipments] = useState<Equipment[]>(() =>
    safeLoadStorage<Equipment[]>(STORAGE_KEYS.EQUIPMENTS, INITIAL_EQUIPMENTS)
  );

  const [records, setRecords] = useState<TempRecord[]>(() =>
    safeLoadStorage<TempRecord[]>(STORAGE_KEYS.RECORDS, generateInitialRecords())
  );

  const [jaaleeConfig, setJaaleeConfig] = useState<JaaleeConfig>(() =>
    safeLoadStorage<JaaleeConfig>(STORAGE_KEYS.JAALEE_CONFIG, {
      account: businessConfig.jaaleeIoT.accountEmail || '',
      token: '',
      isLoggedIn: false,
      autoImportHour: businessConfig.jaaleeIoT.autoSyncEnabled,
    })
  );

  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    safeLoadStorage<AppNotification[]>(STORAGE_KEYS.NOTIFICATIONS, [])
  );

  const [reminderTimes, setReminderTimes] = useState<string[]>(() =>
    safeLoadStorage<string[]>(STORAGE_KEYS.REMINDER_TIMES, DEFAULT_REMINDER_TIMES)
  );

  const [notificationOptions, setNotificationOptions] = useState<NotificationOptions>(() =>
    safeLoadStorage<NotificationOptions>(
      STORAGE_KEYS.NOTIFICATION_OPTIONS,
      DEFAULT_NOTIFICATION_OPTIONS
    )
  );

  const [activeTab, setActiveTab] = useState<'dashboard' | 'equipment' | 'report' | 'settings'>(
    'dashboard'
  );
  const [isSyncingJaalee, setIsSyncingJaalee] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  const [lastBeepMinute, setLastBeepMinute] = useState(-1);
  const [lastPushedCheckpoints, setLastPushedCheckpoints] = useState<string[]>([]);

  const skipCloudSyncRef = useRef<boolean>(true);
  const actorName = currentUser?.name || 'Temp Safety Staff';

  // Sync Jaalee IoT preferences reactively from Master Store Settings
  useEffect(() => {
    setJaaleeConfig((prev) => {
      const nextAccount = prev.isLoggedIn
        ? prev.account || businessConfig.jaaleeIoT.accountEmail || ''
        : businessConfig.jaaleeIoT.accountEmail || prev.account || '';
      const nextAutoImport = businessConfig.jaaleeIoT.autoSyncEnabled;
      if (prev.account === nextAccount && prev.autoImportHour === nextAutoImport) {
        return prev;
      }
      return {
        ...prev,
        account: nextAccount,
        autoImportHour: nextAutoImport,
      };
    });
  }, [businessConfig.jaaleeIoT.accountEmail, businessConfig.jaaleeIoT.autoSyncEnabled]);

  useEffect(() => {
    const handleJaaleeLinkUpdated = () => {
      const updated = safeLoadStorage<JaaleeConfig>(STORAGE_KEYS.JAALEE_CONFIG, {
        account: businessConfig.jaaleeIoT.accountEmail || '',
        token: '',
        isLoggedIn: false,
        autoImportHour: businessConfig.jaaleeIoT.autoSyncEnabled,
      });
      setJaaleeConfig(updated);
    };
    window.addEventListener('ksbm-jaalee-config-updated', handleJaaleeLinkUpdated);
    return () =>
      window.removeEventListener('ksbm-jaalee-config-updated', handleJaaleeLinkUpdated);
  }, [businessConfig.jaaleeIoT.accountEmail, businessConfig.jaaleeIoT.autoSyncEnabled]);

  useEffect(() => {
    const handleCloudSync = (event: Event) => {
      const detail = (event as CustomEvent<{ target?: string }>).detail;
      if (detail?.target === 'temp_logs' || detail?.target === 'all') {
        skipCloudSyncRef.current = true;
        const next = loadTempLogCloudPayload(businessConfig);
        setEquipments(next.equipments);
        setRecords(next.records);
        setJaaleeConfig(next.jaaleeConfig);
        setNotifications(next.notifications);
        setReminderTimes(next.reminderTimes);
        setNotificationOptions(next.notificationOptions);
      }
    };
    window.addEventListener(KSBM_CLOUD_SYNC_EVENT, handleCloudSync);
    return () => window.removeEventListener(KSBM_CLOUD_SYNC_EVENT, handleCloudSync);
  }, [businessConfig]);

  // Persist module state in localStorage & sync to Supabase
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.EQUIPMENTS, JSON.stringify(equipments));
      localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(records));
      localStorage.setItem(STORAGE_KEYS.JAALEE_CONFIG, JSON.stringify(jaaleeConfig));
      localStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(notifications));
      localStorage.setItem(STORAGE_KEYS.REMINDER_TIMES, JSON.stringify(reminderTimes));
      localStorage.setItem(STORAGE_KEYS.NOTIFICATION_OPTIONS, JSON.stringify(notificationOptions));
    } catch {
      // Ignore storage errors
    }

    if (skipCloudSyncRef.current) {
      skipCloudSyncRef.current = false;
      return;
    }

    syncModuleState(
      'temp_logs',
      {
        equipments,
        records,
        jaaleeConfig,
        notifications,
        reminderTimes,
        notificationOptions,
      },
      actorName
    );
  }, [
    equipments,
    records,
    jaaleeConfig,
    notifications,
    reminderTimes,
    notificationOptions,
    actorName,
  ]);

  const overdueCheckpoints = useMemo(
    () => getOverdueCheckpoints(records, reminderTimes, undefined, timeZone),
    [records, reminderTimes, timeZone]
  );

  // Emit live KPIs to KSBM Master Dashboard whenever module metrics change
  useEffect(() => {
    if (onSummaryChange) {
      onSummaryChange(
        computeDashboardSummary(
          equipments,
          records,
          notifications,
          overdueCheckpoints,
          timeZone
        )
      );
    }
  }, [equipments, records, notifications, overdueCheckpoints, timeZone, onSummaryChange]);

  const refreshJaaleeData = async (silent: boolean = false) => {
    if (!jaaleeConfig.isLoggedIn || !jaaleeConfig.token) {
      if (!silent) {
        setSyncNotice({
          text: 'Link your Jaalee wireless account first in Module Settings & IoT (or use demo@jaalee.com sandbox).',
        });
        window.setTimeout(() => setSyncNotice(null), 5000);
      }
      return;
    }

    if (!silent) setIsSyncingJaalee(true);

    try {
      const result = await syncAllJaaleeTelemetry(
        jaaleeConfig.token,
        equipments,
        businessConfig.jaaleeIoT.proxyBaseUrl
      );

      if (result.errorMessage) {
        if (!silent) {
          setSyncNotice({ text: result.errorMessage, isError: true });
          window.setTimeout(() => setSyncNotice(null), 6000);
        }
        return;
      }

      setEquipments((prev) => {
        const updatedList = [...prev];
        result.devices.forEach((jDev) => {
          const existsIdx = updatedList.findIndex((e) => e.isJaalee && e.mac === jDev.mac);
          const mappingType = (jDev.alias || '').toLowerCase().includes('freezer')
            ? 'Freezer'
            : 'Fridge';
          const defaultLimits =
            mappingType === 'Freezer'
              ? businessConfig.freezerTempRange
              : businessConfig.fridgeTempRange;

          if (existsIdx > -1) {
            updatedList[existsIdx] = {
              ...updatedList[existsIdx],
              power: jDev.power,
            };
          } else {
            updatedList.push({
              id: `jaalee-equip-${jDev.mac}`,
              name: jDev.alias || `Jaalee IoT Sensor (${jDev.mac.slice(-4)})`,
              type: mappingType,
              location: 'Main Store Floor',
              isJaalee: true,
              mac: jDev.mac,
              power: jDev.power,
              tempMinThreshold: defaultLimits.min,
              tempMaxThreshold: defaultLimits.max,
              notifyMinThreshold: defaultLimits.min,
              notifyMaxThreshold: defaultLimits.max,
              createdAt: new Date().toISOString(),
            });
          }
        });
        return updatedList;
      });

      if (result.fetchedRecords.length > 0) {
        const syncedEquipIds = new Set(result.fetchedRecords.map((r) => r.equipmentId));
        setRecords((prev) => {
          // Preserve all manual logs and records for other units; refresh auto-Jaalee telemetry for synced sensors
          const kept = prev.filter(
            (r) => r.isManual || !syncedEquipIds.has(r.equipmentId)
          );
          const merged = [...kept, ...result.fetchedRecords];
          return merged.sort((a, b) => b.timestamp - a.timestamp);
        });
      }

      if (result.fetchedNotifs.length > 0) {
        setNotifications((prev) => {
          const mergedNotifs = [...prev];
          result.fetchedNotifs.forEach((newNotif) => {
            const alreadyHas = mergedNotifs.some(
              (n) =>
                n.equipmentId === newNotif.equipmentId &&
                Math.abs(n.timestamp - newNotif.timestamp) < 5000
            );
            if (!alreadyHas) mergedNotifs.push(newNotif);
          });
          return mergedNotifs;
        });
      }

      const syncedLabel = formatDateTimeAU(new Date(), { timeZone, hour12 });
      setJaaleeConfig((prev) => ({
        ...prev,
        lastImportTime: syncedLabel,
      }));
      if (!silent) {
        setSyncNotice({
          text: `Synced ${result.devices.length} Jaalee sensor(s) and ${result.fetchedRecords.length} reading(s).`,
        });
        window.setTimeout(() => setSyncNotice(null), 4000);
      }
    } catch {
      if (!silent) {
        setSyncNotice({
          text: 'Jaalee cloud sync failed — manual logging and audit exports remain operational.',
          isError: true,
        });
        window.setTimeout(() => setSyncNotice(null), 5000);
      }
    } finally {
      if (!silent) setIsSyncingJaalee(false);
    }
  };

  // Automatic Jaalee background scheduler synced from businessConfig.jaaleeIoT interval
  useEffect(() => {
    if (!jaaleeConfig.isLoggedIn || !jaaleeConfig.autoImportHour) return;
    const intervalMs = Math.max(5, businessConfig.jaaleeIoT.syncIntervalMinutes || 60) * 60 * 1000;
    const intervalId = window.setInterval(() => {
      void refreshJaaleeData(true);
    }, intervalMs);
    return () => window.clearInterval(intervalId);
  }, [
    jaaleeConfig.isLoggedIn,
    jaaleeConfig.autoImportHour,
    businessConfig.jaaleeIoT.syncIntervalMinutes,
    equipments.length,
  ]);

  // Periodic shift checkpoint alarm checks
  useEffect(() => {
    if (!currentUser) return;
    if (overdueCheckpoints.length > 0) {
      if (notificationOptions.soundAlert) {
        const m = new Date().getMinutes();
        if (m !== lastBeepMinute) {
          playAlertTone();
          setLastBeepMinute(m);
        }
      }

      if (notificationOptions.desktopNotification) {
        const newlyOverdue = overdueCheckpoints.filter(
          (cp) => !lastPushedCheckpoints.includes(cp)
        );
        if (newlyOverdue.length > 0) {
          if ('Notification' in window && Notification.permission === 'granted') {
            try {
              new Notification('Kwik Temp Shift Compliance Due', {
                body: `Attention ${currentUser.name}: Manual temperature logs due at: ${newlyOverdue.join(', ')}`,
              });
            } catch {
              // Ignore notification fallback errors in embedded contexts
            }
          }
          setLastPushedCheckpoints(overdueCheckpoints);
        }
      }
    } else if (lastPushedCheckpoints.length > 0) {
      setLastPushedCheckpoints([]);
    }
  }, [
    overdueCheckpoints,
    lastBeepMinute,
    lastPushedCheckpoints,
    notificationOptions,
    currentUser,
  ]);

  if (!currentUser) {
    return null;
  }

  const logTempReading = (
    equipId: string,
    temp: number,
    staffName: string,
    isManual: boolean,
    humidity?: number,
    customTime?: number
  ) => {
    const targetEquip = equipments.find((e) => e.id === equipId);
    if (!targetEquip) return;

    const recordId = `rec-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const timestamp = customTime || Date.now();

    const newRecord: TempRecord = {
      id: recordId,
      equipmentId: equipId,
      temperature: temp,
      humidity,
      timestamp,
      enteredBy: staffName || currentUser.name,
      isManual,
      source: isManual ? 'MANUAL' : 'IOT',
    };

    setRecords((prev) => [...prev, newRecord]);

    const { minNotify, maxNotify } = getAlertThresholds(targetEquip);
    if (temp < minNotify || temp > maxNotify) {
      const newNotif: AppNotification = {
        id: `notif-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        equipmentId: equipId,
        equipmentName: targetEquip.name,
        temperature: temp,
        timestamp,
        message: `CRITICAL ALERT: '${targetEquip.name}' registered ${temp.toFixed(1)}°C outside Alert Limit (${minNotify}°C to ${maxNotify}°C)`,
        resolved: false,
      };
      setNotifications((prev) => [newNotif, ...prev]);
    }
  };

  const handleAddEquipment = (newEquip: Omit<Equipment, 'id' | 'createdAt'>) => {
    const equip: Equipment = {
      ...newEquip,
      id: `equip-${Date.now()}`,
      createdAt: new Date().toISOString(),
    };
    setEquipments((prev) => [...prev, equip]);
  };

  const handleUpdateEquipment = (updated: Equipment) => {
    setEquipments((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
  };

  const handleDeleteEquipment = (id: string) => {
    setEquipments((prev) => prev.filter((e) => e.id !== id));
  };

  const handleTriggerDodgySpawner = (days: number): number => {
    let generatedCount = 0;
    const manualEquipList = equipments.filter((e) => !e.isJaalee);
    if (manualEquipList.length === 0) return 0;

    const now = Date.now();
    const oneHour = 60 * 60 * 1000;
    const recordsToPush: TempRecord[] = [];

    const existingDates = new Set<string>();
    records.forEach((r) => {
      const dDate = new Date(r.timestamp);
      existingDates.add(`${dDate.getFullYear()}-${dDate.getMonth()}-${dDate.getDate()}`);
    });

    for (let d = days; d > 0; d--) {
      const dayBase = now - d * 24 * oneHour;
      const dateObj = new Date(dayBase);
      const dateKey = `${dateObj.getFullYear()}-${dateObj.getMonth()}-${dateObj.getDate()}`;
      if (existingDates.has(dateKey)) continue;

      const checklistTimes = [
        { hour: 7, minute: 12 },
        { hour: 11, minute: 42 },
        { hour: 15, minute: 23 },
        { hour: 19, minute: 51 },
      ];

      manualEquipList.forEach((equip, index) => {
        checklistTimes.forEach((slot) => {
          const jitterMin = index * 2 + (slot.minute % 3);
          const dateOfRecord = new Date(
            dateObj.getFullYear(),
            dateObj.getMonth(),
            dateObj.getDate(),
            slot.hour,
            slot.minute + jitterMin
          );
          const timestamp = dateOfRecord.getTime();
          if (timestamp > now) return;

          let temperature = 3.6;
          if (equip.type === 'Fridge') temperature = 3.2 + (index % 3) * 0.3;
          else if (equip.type === 'Freezer') temperature = -18.8 + (index % 3) * 0.4;
          else if (equip.type === 'Hot Box') temperature = 64.5 + (index % 3) * 1.1;
          else if (equip.type === 'Ambient Box') temperature = 18.0 + (index % 3) * 0.8;

          temperature = Math.round(temperature * 10) / 10;

          recordsToPush.push({
            id: `archive-${Date.now()}-${equip.id}-${timestamp}`,
            equipmentId: equip.id,
            temperature,
            timestamp,
            enteredBy: currentUser.name,
            isManual: true,
            isDodgy: true,
          });
          generatedCount++;
        });
      });
    }

    setRecords((prev) => [...recordsToPush, ...prev]);
    return generatedCount;
  };

  const handleSeedSimulatedLogs = async (
    mode: SimulatedSeedMode
  ): Promise<
    Omit<SimulatedSeedResult, 'records'> & {
      added: number;
      units: number;
      cloudSaved: boolean;
      storageWarning?: boolean;
    }
  > => {
    const manualUnits = equipments.filter((e) => !e.isJaalee);
    if (manualUnits.length === 0) {
      const emptyRes = generateSimulatedTestRecords({
        equipments,
        existingRecords: records,
        mode,
        timeZone,
        targetPerUnitPerDay: 4,
      });
      return {
        added: 0,
        units: 0,
        unitCount: 0,
        daysCovered: 0,
        rangeStartIso: emptyRes.rangeStartIso,
        rangeEndIso: emptyRes.rangeEndIso,
        dayCounts: [],
        perUnitSummary: [],
        cloudSaved: true,
      };
    }

    // Generate per unit with a tiny event-loop yield so 8-month backfills stay responsive on mobile
    let workingExisting = records;
    const allCreated: TempRecord[] = [];
    const mergedDayCounts = new Map<string, number>();
    const allUnitSummaries: SimulatedSeedResult['perUnitSummary'] = [];
    let earliestIso: string | null = null;
    let latestIso: string | null = null;

    for (const unit of manualUnits) {
      const unitRes = generateSimulatedTestRecords({
        equipments: [unit],
        existingRecords: workingExisting,
        mode,
        timeZone,
        targetPerUnitPerDay: 4,
      });
      if (unitRes.records.length > 0) {
        allCreated.push(...unitRes.records);
        workingExisting = [...unitRes.records, ...workingExisting];
        for (const dc of unitRes.dayCounts) {
          mergedDayCounts.set(dc.dateIso, (mergedDayCounts.get(dc.dateIso) ?? 0) + dc.added);
        }
        if (!earliestIso || unitRes.rangeStartIso < earliestIso) {
          earliestIso = unitRes.rangeStartIso;
        }
        if (!latestIso || unitRes.rangeEndIso > latestIso) {
          latestIso = unitRes.rangeEndIso;
        }
      }
      allUnitSummaries.push(...unitRes.perUnitSummary);
      if (mode === '8m' || mode === 'catchup') {
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
    }

    const dayCounts = [...mergedDayCounts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([dateIso, added]) => ({ dateIso, added }));

    let storageWarning = false;
    let cloudSaved = true;

    if (allCreated.length > 0) {
      const nextRecords = [...allCreated, ...records].sort((a, b) => b.timestamp - a.timestamp);
      try {
        localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(nextRecords));
      } catch {
        storageWarning = true;
      }

      const payload = {
        equipments,
        records: nextRecords,
        jaaleeConfig,
        notifications,
        reminderTimes,
        notificationOptions,
      };

      // Persist directly to Supabase (with 1 quick retry) and suppress duplicate effect write
      skipCloudSyncRef.current = true;
      setRecords(nextRecords);

      cloudSaved = await writeKsbmModuleRecord('temp_logs', payload, actorName);
      if (!cloudSaved) {
        await new Promise((resolve) => window.setTimeout(resolve, 600));
        cloudSaved = await writeKsbmModuleRecord('temp_logs', payload, actorName);
      }
    }

    const fallbackStart = allUnitSummaries[0]?.startIso ?? '';
    const rangeStartIso = earliestIso ?? fallbackStart;
    const rangeEndIso = latestIso ?? fallbackStart;

    return {
      added: allCreated.length,
      units: manualUnits.length,
      unitCount: manualUnits.length,
      daysCovered: dayCounts.length,
      rangeStartIso,
      rangeEndIso,
      dayCounts,
      perUnitSummary: allUnitSummaries,
      cloudSaved,
      storageWarning,
    };
  };

  const handleClearSimulatedLogs = async (): Promise<{ removed: number; cloudSaved: boolean }> => {
    const nextRecords = records.filter((r) => !isSimulatedRecord(r));
    const removedCount = records.length - nextRecords.length;
    if (removedCount === 0) {
      return { removed: 0, cloudSaved: true };
    }

    try {
      localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(nextRecords));
    } catch {
      // Ignore storage quota errors
    }

    skipCloudSyncRef.current = true;
    setRecords(nextRecords);

    const payload = {
      equipments,
      records: nextRecords,
      jaaleeConfig,
      notifications,
      reminderTimes,
      notificationOptions,
    };
    let cloudSaved = await writeKsbmModuleRecord('temp_logs', payload, actorName);
    if (!cloudSaved) {
      await new Promise((resolve) => window.setTimeout(resolve, 500));
      cloudSaved = await writeKsbmModuleRecord('temp_logs', payload, actorName);
    }
    return { removed: removedCount, cloudSaved };
  };

  const handleImportModuleData = (data: {
    equipments?: Equipment[];
    records?: TempRecord[];
    reminderTimes?: string[];
  }) => {
    if (data.reminderTimes) {
      setReminderTimes(data.reminderTimes);
    }
    if (data.equipments && data.equipments.length > 0) {
      setEquipments((prev) => {
        const jaaleeEquips = prev.filter((e) => e.isJaalee);
        const importedIds = new Set(data.equipments!.map((e) => e.id));
        const remainingPrevs = prev.filter((e) => !e.isJaalee && !importedIds.has(e.id));
        return [...jaaleeEquips, ...remainingPrevs, ...data.equipments!];
      });
    }
    if (data.records && data.records.length > 0) {
      setRecords((prev) => {
        const importedRecordIds = new Set(data.records!.map((r) => r.id));
        const existingFilter = prev.filter((r) => !importedRecordIds.has(r.id));
        return [...existingFilter, ...data.records!].sort((a, b) => b.timestamp - a.timestamp);
      });
    }
  };

  const handleResetModuleData = (mode: 'empty' | 'demo') => {
    if (mode === 'empty') {
      setEquipments([]);
      setRecords([]);
      setNotifications([]);
      setJaaleeConfig({
        account: businessConfig.jaaleeIoT.accountEmail || '',
        token: '',
        isLoggedIn: false,
        autoImportHour: businessConfig.jaaleeIoT.autoSyncEnabled,
      });
      localStorage.removeItem(STORAGE_KEYS.SMTP_CONFIG);
    } else {
      setEquipments(INITIAL_EQUIPMENTS);
      setRecords(generateInitialRecords());
      setNotifications([]);
      setJaaleeConfig({
        account: businessConfig.jaaleeIoT.accountEmail || '',
        token: '',
        isLoggedIn: false,
        autoImportHour: businessConfig.jaaleeIoT.autoSyncEnabled,
      });
      localStorage.removeItem(STORAGE_KEYS.SMTP_CONFIG);
    }
  };

  const dismissNotification = (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, resolved: true } : n)));
  };

  const unresolvedNotifications = notifications.filter((n) => !n.resolved);

  return (
    <div className="w-full font-sans text-slate-800 space-y-6">
      {/* Header & Sub-View Navigation */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print shadow-2xs">
        <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              activeTab === 'dashboard'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <LayoutDashboard className="w-4 h-4" />
            Safety Dashboard
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('equipment')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              activeTab === 'equipment'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Thermometer className="w-4 h-4" />
            Equipment Grid
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('report')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              activeTab === 'report'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileText className="w-4 h-4" />
            Audit Reports
          </button>
          {permissions.canManageSettings && (
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Sliders className="w-4 h-4" />
              Module Settings &amp; IoT
            </button>
          )}
        </div>

        <div className="flex items-center justify-between lg:justify-end gap-3">
          <span className="text-[11px] text-slate-500 font-medium">
            {businessConfig.storeName} · Operator:{' '}
            <strong className="text-slate-900">{currentUser.name}</strong>
          </span>

          {onBackToDashboard && (
            <button
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Overview</span>
            </button>
          )}
        </div>
      </div>

      {/* Sync Notice */}
      {syncNotice && (
        <div
          className={`border px-4 py-3 rounded-xl text-xs font-semibold no-print ${
            syncNotice.isError
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-amber-50 border-amber-200 text-amber-800'
          }`}
        >
          {syncNotice.text}
        </div>
      )}

      {/* Active Shift Overdue Banner */}
      {notificationOptions.browserBanner && overdueCheckpoints.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl py-3.5 px-4 sm:px-6 no-print">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="bg-amber-100 text-amber-800 p-2 rounded-lg mt-0.5 shrink-0">
                <Bell className="w-5 h-5 animate-bounce stroke-[2.5]" />
              </div>
              <div>
                <h4 className="text-sm font-black text-amber-900 tracking-tight">
                  Manual Temperature Logging Overdue
                </h4>
                <p className="text-[11px] text-amber-800 font-bold leading-normal pt-1">
                  Hey{' '}
                  <span className="underline decoration-2 decoration-amber-400 font-extrabold">
                    {currentUser.name}
                  </span>
                  , food safety checklists require manual temperature readings for checkpoint(s):{' '}
                  <strong className="font-mono text-xs bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded text-amber-900 font-extrabold">
                    {overdueCheckpoints.join(', ')}
                  </strong>
                  .
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className="bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl shrink-0 transition-all cursor-pointer shadow-xs border border-amber-500 uppercase tracking-wide whitespace-nowrap self-end sm:self-auto"
            >
              Log Readings Now
            </button>
          </div>
        </div>
      )}

      {/* Active Food Safety Excursion Broadcast Banner */}
      {unresolvedNotifications.length > 0 && (
        <div className="bg-red-600 text-white py-3 px-4 rounded-2xl shadow-md no-print border border-red-700">
          <div className="flex items-start sm:items-center justify-between gap-3 text-xs sm:text-sm font-semibold">
            <div className="flex items-center gap-2">
              <Bell className="w-5 h-5 shrink-0 text-white" />
              <span>
                <strong>Food Safety Notice:</strong> Out-of-zone temperatures detected! Resolve cabinet excursions immediately to maintain compliant food licensing parameters.
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                setNotifications((prev) => prev.map((n) => ({ ...n, resolved: true })))
              }
              className="bg-white/10 hover:bg-white/20 text-white px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-all border border-white/20"
            >
              Acknowledge All
            </button>
          </div>
        </div>
      )}

      {/* Unresolved Alert Cards */}
      {unresolvedNotifications.length > 0 && (
        <div className="space-y-2 no-print">
          <h3 className="text-xs uppercase font-extrabold tracking-widest text-slate-400 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-red-600" />
            Active Food Safety Deviations ({unresolvedNotifications.length})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {unresolvedNotifications.map((notif) => (
              <div
                key={notif.id}
                className="bg-red-50 border border-red-200 rounded-xl p-4 flex gap-3 text-red-900 justify-between items-start text-xs"
              >
                <div>
                  <span className="font-bold text-red-800 line-clamp-1">
                    {notif.equipmentName} Breach
                  </span>
                  <p className="mt-1 leading-relaxed">{notif.message}</p>
                  <span className="text-[10px] text-slate-400 block pt-1.5 font-mono">
                    Triggered at {formatTimeAU(notif.timestamp, { timeZone, hour12 })}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => dismissNotification(notif.id)}
                  className="bg-red-100 hover:bg-red-200 text-red-800 px-2 py-1 rounded-lg text-[10px] text-center font-bold cursor-pointer transition-all shrink-0"
                  title="Dismiss Warning"
                >
                  Dismiss
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sub-View Router */}
      <div>
        {activeTab === 'dashboard' && (
          <DashboardTab
            equipments={equipments}
            records={records}
            currentUser={currentUser}
            businessConfig={businessConfig}
            canLogTemperature={permissions.canLogTemperature}
            canSyncIoT={permissions.canSyncIoT}
            onAddTempRecord={logTempReading}
            onRefreshJaalee={() => void refreshJaaleeData(false)}
            isSyncingJaalee={isSyncingJaalee}
            jaaleeConfig={jaaleeConfig}
          />
        )}

        {activeTab === 'equipment' && (
          <EquipmentTab
            equipments={equipments}
            businessConfig={businessConfig}
            onAddEquipment={handleAddEquipment}
            onUpdateEquipment={handleUpdateEquipment}
            onDeleteEquipment={handleDeleteEquipment}
            canManageEquipment={permissions.canManageEquipment}
          />
        )}

        {activeTab === 'report' && (
          <ReportTab
            equipments={equipments}
            records={records}
            businessConfig={businessConfig}
            currentUser={currentUser}
            canExportReports={permissions.canExportReports}
          />
        )}

        {activeTab === 'settings' && permissions.canManageSettings && (
          <SettingsTab
            businessConfig={businessConfig}
            canManageSettings={permissions.canManageSettings}
            canUseBackdateAudit={permissions.canUseBackdateAudit}
            jaaleeConfig={jaaleeConfig}
            onTriggerDodgySpawner={handleTriggerDodgySpawner}
            equipments={equipments}
            records={records}
            onResetModuleData={handleResetModuleData}
            onImportModuleData={handleImportModuleData}
            onRefreshJaalee={() => void refreshJaaleeData(false)}
            isSyncingJaalee={isSyncingJaalee}
            reminderTimes={reminderTimes}
            onUpdateReminderTimes={setReminderTimes}
            notificationOptions={notificationOptions}
            onUpdateNotificationOptions={setNotificationOptions}
            onOpenMasterSettings={onOpenMasterSettings}
            canOpenMasterSettings={Boolean(currentUser?.permissions.adminSettings)}
            isAdmin={Boolean(currentUser?.active && currentUser?.permissions.adminSettings)}
            staffProfiles={staffProfiles}
            onSeedSimulatedLogs={handleSeedSimulatedLogs}
            onClearSimulatedLogs={handleClearSimulatedLogs}
          />
        )}
      </div>
    </div>
  );
}
