import { AU_TIMEZONE, formatDateTimeAU, formatISODateAU } from '../../../shared/formatters';
import type { StaffProfile, TempLogSummary } from '../../../types';
import type {
  AppNotification,
  DayShift,
  Equipment,
  TempLogPermissions,
  TempRecord,
} from '../types';

export function resolveTempLogPermissions(user: StaffProfile | null): TempLogPermissions {
  if (!user) {
    return {
      canViewDashboard: false,
      canLogTemperature: false,
      canSyncIoT: false,
      canEditPastLogs: false,
      canManageEquipment: false,
      canExportReports: false,
      canManageSettings: false,
      canUseBackdateAudit: false,
    };
  }

  const perms = user.permissions.tempLogs;
  return {
    canViewDashboard: perms.access,
    canLogTemperature: perms.access && perms.canLogTemperature,
    canSyncIoT: perms.access && perms.canSyncIoT,
    canEditPastLogs: perms.access && perms.canEditPastLogs,
    canManageEquipment: perms.access && perms.canConfigureUnits,
    canExportReports: perms.access && perms.canExportReports,
    canManageSettings: perms.access && perms.canManageSettings,
    canUseBackdateAudit: perms.access && perms.canEditPastLogs,
  };
}

export function getAlertThresholds(equip: Equipment): { minNotify: number; maxNotify: number } {
  return {
    minNotify:
      equip.notifyMinThreshold !== undefined ? equip.notifyMinThreshold : equip.tempMinThreshold,
    maxNotify:
      equip.notifyMaxThreshold !== undefined ? equip.notifyMaxThreshold : equip.tempMaxThreshold,
  };
}

export function isTempOutOfZone(temp: number, equip: Equipment): boolean {
  const { minNotify, maxNotify } = getAlertThresholds(equip);
  return temp < minNotify || temp > maxNotify;
}

export function isSimulatedRecord(rec: TempRecord): boolean {
  return rec.source === 'SIMULATED';
}

export function parseJaaleeTimestamp(val: unknown): number {
  if (!val) return Date.now();
  if (typeof val === 'number') {
    return val < 10000000000 ? val * 1000 : val;
  }
  if (typeof val === 'string') {
    const num = Number(val);
    if (!Number.isNaN(num)) {
      return num < 10000000000 ? num * 1000 : num;
    }
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
    const cleaned = val.replace(/\s+/g, 'T');
    const parsedCleaned = Date.parse(cleaned);
    if (!Number.isNaN(parsedCleaned)) {
      return parsedCleaned;
    }
  }
  return Date.now();
}

function getTimePartsInTimezone(
  date: Date,
  timeZone: string = AU_TIMEZONE
): { weekday: string; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

  return { weekday, hour, minute };
}

export function getShiftStatus(
  dailyShifts?: Record<string, DayShift>,
  timeZone: string = AU_TIMEZONE
): { active: boolean; shiftStart?: string; shiftEnd?: string } {
  if (!dailyShifts) {
    return { active: true, shiftStart: '06:00', shiftEnd: '22:00' };
  }

  const nowParts = getTimePartsInTimezone(new Date(), timeZone);
  const dayConfig = dailyShifts[nowParts.weekday];

  if (!dayConfig || !dayConfig.active || !dayConfig.start || !dayConfig.end) {
    return { active: false };
  }

  const [startH, startM] = dayConfig.start.split(':').map(Number);
  const [endH, endM] = dayConfig.end.split(':').map(Number);
  const currentTotal = nowParts.hour * 60 + nowParts.minute;

  const active = currentTotal >= startH * 60 + startM && currentTotal <= endH * 60 + endM;
  return {
    active,
    shiftStart: dayConfig.start,
    shiftEnd: dayConfig.end,
  };
}

export function getOverdueCheckpoints(
  records: TempRecord[],
  reminderTimes: string[],
  dailyShifts?: Record<string, DayShift>,
  timeZone: string = AU_TIMEZONE
): string[] {
  const { active, shiftStart } = getShiftStatus(dailyShifts, timeZone);
  if (!active || !shiftStart) return [];

  const now = new Date();
  const nowParts = getTimePartsInTimezone(now, timeZone);
  const currentTotal = nowParts.hour * 60 + nowParts.minute;
  const [startH, startM] = shiftStart.split(':').map(Number);
  const startTotal = startH * 60 + startM;

  const todayISODate = formatISODateAU(now, timeZone);

  const todayManualRecords = records.filter((r) => {
    if (!r.timestamp || !r.isManual || isSimulatedRecord(r)) return false;
    return formatISODateAU(r.timestamp, timeZone) === todayISODate;
  });

  const overdue: string[] = [];
  for (const time of reminderTimes) {
    const [h, m] = time.split(':').map(Number);
    const checkpointTotal = h * 60 + m;

    if (checkpointTotal >= startTotal && checkpointTotal <= currentTotal) {
      const isLogged = todayManualRecords.some((r) => {
        const rParts = getTimePartsInTimezone(new Date(r.timestamp), timeZone);
        const rTotal = rParts.hour * 60 + rParts.minute;
        return Math.abs(rTotal - checkpointTotal) <= 60;
      });
      if (!isLogged) {
        overdue.push(time);
      }
    }
  }

  return overdue;
}

export function playAlertTone(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(523.25, ctx.currentTime);
    gain1.gain.setValueAtTime(0.08, ctx.currentTime);
    gain1.gain.exponentialRampToValueAtTime(0.005, ctx.currentTime + 0.25);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start();
    osc1.stop(ctx.currentTime + 0.3);

    window.setTimeout(() => {
      try {
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(659.25, ctx.currentTime);
        gain2.gain.setValueAtTime(0.08, ctx.currentTime);
        gain2.gain.exponentialRampToValueAtTime(0.005, ctx.currentTime + 0.3);
        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.start();
        osc2.stop(ctx.currentTime + 0.35);
      } catch {
        // Ignore audio context errors
      }
    }, 150);
  } catch {
    // Ignore audio context errors
  }
}

export function computeDashboardSummary(
  equipments: Equipment[],
  records: TempRecord[],
  notifications: AppNotification[],
  overdueCheckpoints: string[],
  timeZone: string = AU_TIMEZONE
): TempLogSummary {
  let compliantUnits = 0;
  let latestFridgeTempC: number | null = null;
  let latestFridgeTs = 0;
  let latestFreezerTempC: number | null = null;
  let latestFreezerTs = 0;

  equipments.forEach((eq) => {
    const eqRecords = records.filter((r) => r.equipmentId === eq.id);
    if (eqRecords.length === 0) return;
    const candidateRecords = eq.isJaalee
      ? eqRecords.filter((r) => !r.isManual)
      : eqRecords;
    const sourceRecords = candidateRecords.length > 0 ? candidateRecords : eqRecords;
    const latest = [...sourceRecords].sort((a, b) => b.timestamp - a.timestamp)[0];
    if (!isTempOutOfZone(latest.temperature, eq)) {
      compliantUnits++;
    }
    if (eq.type === 'Fridge' && latest.timestamp >= latestFridgeTs) {
      latestFridgeTs = latest.timestamp;
      latestFridgeTempC = latest.temperature;
    }
    if (eq.type === 'Freezer' && latest.timestamp >= latestFreezerTs) {
      latestFreezerTs = latest.timestamp;
      latestFreezerTempC = latest.temperature;
    }
  });

  const todayISO = formatISODateAU(new Date(), timeZone);
  const todayRecords = records.filter(
    (r) => r.timestamp && formatISODateAU(r.timestamp, timeZone) === todayISO
  );

  let todayFailures = 0;
  todayRecords.forEach((r) => {
    const eq = equipments.find((e) => e.id === r.equipmentId);
    if (eq && (r.temperature < eq.tempMinThreshold || r.temperature > eq.tempMaxThreshold)) {
      todayFailures++;
    }
  });

  const todayComplianceRate =
    todayRecords.length > 0
      ? Math.round(((todayRecords.length - todayFailures) / todayRecords.length) * 100)
      : 100;

  const latestRecordOverall =
    records.length > 0 ? [...records].sort((a, b) => b.timestamp - a.timestamp)[0] : null;

  return {
    todayComplianceRate,
    compliantUnits,
    totalUnits: equipments.length,
    activeBreachAlerts: notifications.filter((n) => !n.resolved).length,
    overdueCheckpointsCount: overdueCheckpoints.length,
    latestFridgeTempC,
    latestFreezerTempC,
    lastLoggedAt: latestRecordOverall
      ? formatDateTimeAU(latestRecordOverall.timestamp, { timeZone, hour12: true })
      : null,
  };
}

function getTimezoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const rawHour = get('hour');
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    rawHour === 24 ? 0 : rawHour,
    get('minute'),
    get('second')
  );
  return asUtc - date.getTime();
}

export function zonedDateTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string = AU_TIMEZONE,
  second = 0,
  ms = 0
): number {
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const offset = getTimezoneOffsetMs(new Date(naiveUtc), timeZone);
  return naiveUtc - offset;
}

export function addDaysToIsoDate(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  const yy = next.getUTCFullYear();
  const mm = String(next.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(next.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function subtractMonthsFromIsoDate(dateIso: string, months: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const targetFirst = new Date(Date.UTC(y, m - 1 - months, 1, 12, 0, 0));
  const targetY = targetFirst.getUTCFullYear();
  const targetM = targetFirst.getUTCMonth();
  const lastDay = new Date(Date.UTC(targetY, targetM + 1, 0, 12, 0, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDay);
  return `${targetY}-${String(targetM + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function diffDaysIso(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const s = Date.UTC(sy, sm - 1, sd, 12, 0, 0);
  const e = Date.UTC(ey, em - 1, ed, 12, 0, 0);
  return Math.round((e - s) / (24 * 60 * 60 * 1000));
}

export function getZonedDayBounds(
  dateIso: string,
  timeZone: string = AU_TIMEZONE
): { startMs: number; endMs: number; weekday: string } {
  const [y, m, d] = dateIso.split('-').map(Number);
  const startMs = zonedDateTimeToUtcMs(y, m, d, 0, 0, timeZone, 0, 0);
  const endMs = zonedDateTimeToUtcMs(y, m, d, 23, 59, timeZone, 59, 999);
  const middayUtc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const { weekday } = getTimePartsInTimezone(middayUtc, timeZone);
  return { startMs, endMs, weekday };
}

export function normalizeRecordTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 10_000_000_000 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function pickSafeTemperature(equip: Equipment): number {
  const min = Number.isFinite(equip.tempMinThreshold) ? equip.tempMinThreshold : 1;
  const max = Number.isFinite(equip.tempMaxThreshold) ? equip.tempMaxThreshold : 5;
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  const span = high - low;
  if (span <= 0) return Math.round(low * 10) / 10;
  const margin = span >= 1 ? 0.3 : span * 0.15;
  const val = low + margin + Math.random() * Math.max(0.05, span - margin * 2);
  const clamped = Math.min(high, Math.max(low, val));
  return Math.round(clamped * 10) / 10;
}

export type SimulatedSeedMode = '1d' | '3d' | '7d' | '14d' | '8m' | 'catchup';

export interface SimulatedUnitCatchupInfo {
  equipmentId: string;
  equipmentName: string;
  startIso: string;
  lastExistingIso: string | null;
  added: number;
}

export interface SimulatedSeedResult {
  records: TempRecord[];
  unitCount: number;
  daysCovered: number;
  rangeStartIso: string;
  rangeEndIso: string;
  dayCounts: Array<{ dateIso: string; added: number }>;
  perUnitSummary: SimulatedUnitCatchupInfo[];
}

export function getSeedModeRangePreview(
  mode: SimulatedSeedMode,
  equipments: Equipment[],
  existingRecords: TempRecord[],
  timeZone: string = AU_TIMEZONE
): {
  rangeStartIso: string;
  rangeEndIso: string;
  totalDays: number;
  catchupUnitsNeedingFill: number;
  catchupUnitsFromZero: number;
  catchupUnitsUpToDate: number;
} {
  const todayIso = formatISODateAU(new Date(), timeZone);
  const eightMonthsAgoIso = subtractMonthsFromIsoDate(todayIso, 8);

  if (mode === '1d') {
    return { rangeStartIso: todayIso, rangeEndIso: todayIso, totalDays: 1, catchupUnitsNeedingFill: 0, catchupUnitsFromZero: 0, catchupUnitsUpToDate: 0 };
  }
  if (mode === '3d') {
    return { rangeStartIso: addDaysToIsoDate(todayIso, -2), rangeEndIso: todayIso, totalDays: 3, catchupUnitsNeedingFill: 0, catchupUnitsFromZero: 0, catchupUnitsUpToDate: 0 };
  }
  if (mode === '7d') {
    return { rangeStartIso: addDaysToIsoDate(todayIso, -6), rangeEndIso: todayIso, totalDays: 7, catchupUnitsNeedingFill: 0, catchupUnitsFromZero: 0, catchupUnitsUpToDate: 0 };
  }
  if (mode === '14d') {
    return { rangeStartIso: addDaysToIsoDate(todayIso, -13), rangeEndIso: todayIso, totalDays: 14, catchupUnitsNeedingFill: 0, catchupUnitsFromZero: 0, catchupUnitsUpToDate: 0 };
  }
  if (mode === '8m') {
    return {
      rangeStartIso: eightMonthsAgoIso,
      rangeEndIso: todayIso,
      totalDays: diffDaysIso(eightMonthsAgoIso, todayIso) + 1,
      catchupUnitsNeedingFill: 0,
      catchupUnitsFromZero: 0,
      catchupUnitsUpToDate: 0,
    };
  }

  const manualEquips = equipments.filter((e) => !e.isJaalee);
  const latestByUnit = new Map<string, string>();
  for (const r of existingRecords) {
    const ts = normalizeRecordTimestamp(r.timestamp);
    if (ts === null) continue;
    const dk = formatISODateAU(ts, timeZone);
    if (!dk) continue;
    const prev = latestByUnit.get(r.equipmentId);
    if (!prev || dk > prev) latestByUnit.set(r.equipmentId, dk);
  }

  let earliestStart = todayIso;
  let needingFill = 0;
  let fromZero = 0;
  let upToDate = 0;

  for (const eq of manualEquips) {
    const lastIso = latestByUnit.get(eq.id) ?? null;
    if (!lastIso) {
      fromZero++;
      needingFill++;
      if (eightMonthsAgoIso < earliestStart) earliestStart = eightMonthsAgoIso;
    } else if (lastIso >= todayIso) {
      upToDate++;
    } else {
      needingFill++;
      const startIso = addDaysToIsoDate(lastIso, 1);
      if (startIso < earliestStart) earliestStart = startIso;
    }
  }

  return {
    rangeStartIso: earliestStart,
    rangeEndIso: todayIso,
    totalDays: needingFill > 0 ? Math.max(1, diffDaysIso(earliestStart, todayIso) + 1) : 0,
    catchupUnitsNeedingFill: needingFill,
    catchupUnitsFromZero: fromZero,
    catchupUnitsUpToDate: upToDate,
  };
}

export function generateSimulatedTestRecords(options: {
  equipments: Equipment[];
  existingRecords: TempRecord[];
  days?: number;
  mode?: SimulatedSeedMode;
  timeZone?: string;
  targetPerUnitPerDay?: number;
}): SimulatedSeedResult {
  const {
    equipments,
    existingRecords,
    days = 7,
    mode,
    timeZone = AU_TIMEZONE,
    targetPerUnitPerDay = 4,
  } = options;

  const todayIso = formatISODateAU(new Date(), timeZone);
  const eightMonthsAgoIso = subtractMonthsFromIsoDate(todayIso, 8);
  const resolvedMode: SimulatedSeedMode =
    mode ??
    (days <= 1
      ? '1d'
      : days <= 3
        ? '3d'
        : days <= 7
          ? '7d'
          : days <= 14
            ? '14d'
            : '8m');

  const manualEquipList = equipments.filter((e) => !e.isJaalee);
  if (manualEquipList.length === 0) {
    return {
      records: [],
      unitCount: 0,
      daysCovered: 0,
      rangeStartIso: todayIso,
      rangeEndIso: todayIso,
      dayCounts: [],
      perUnitSummary: [],
    };
  }

  // Build map of existing record timestamps grouped by equipmentId + YYYY-MM-DD in store timezone
  const existingByUnitDay = new Map<string, number[]>();
  const latestDateByUnit = new Map<string, string>();
  for (const r of existingRecords) {
    const ts = normalizeRecordTimestamp(r.timestamp);
    if (ts === null) continue;
    const dateKey = formatISODateAU(ts, timeZone);
    if (!dateKey) continue;
    const key = `${r.equipmentId}|${dateKey}`;
    const list = existingByUnitDay.get(key) ?? [];
    list.push(ts);
    existingByUnitDay.set(key, list);

    const prevLatest = latestDateByUnit.get(r.equipmentId);
    if (!prevLatest || dateKey > prevLatest) {
      latestDateByUnit.set(r.equipmentId, dateKey);
    }
  }

  const fixedStartIso =
    resolvedMode === '1d'
      ? todayIso
      : resolvedMode === '3d'
        ? addDaysToIsoDate(todayIso, -2)
        : resolvedMode === '7d'
          ? addDaysToIsoDate(todayIso, -6)
          : resolvedMode === '14d'
            ? addDaysToIsoDate(todayIso, -13)
            : resolvedMode === '8m'
              ? eightMonthsAgoIso
              : null;

  const created: TempRecord[] = [];
  const dayCountMap = new Map<string, number>();
  const perUnitSummary: SimulatedUnitCatchupInfo[] = [];
  let globalEarliestIso: string | null = null;
  let globalLatestIso: string | null = null;

  // Cache weekday lookup per YYYY-MM-DD to avoid redundant Intl formatting on 8-month runs
  const weekendCache = new Map<string, boolean>();
  const isWeekendIso = (dateIso: string): boolean => {
    const cached = weekendCache.get(dateIso);
    if (cached !== undefined) return cached;
    const { weekday } = getZonedDayBounds(dateIso, timeZone);
    const val = weekday === 'Sat' || weekday === 'Sun';
    weekendCache.set(dateIso, val);
    return val;
  };

  // Cache UTC offset for AEST/store timezone per date (Brisbane has no DST; fast and exact for DST zones too)
  const dayBaseMidnightCache = new Map<string, number>();
  const getDayMidnightUtcMs = (dateIso: string): number => {
    const cached = dayBaseMidnightCache.get(dateIso);
    if (cached !== undefined) return cached;
    const [y, m, d] = dateIso.split('-').map(Number);
    const midnight = zonedDateTimeToUtcMs(y, m, d, 0, 0, timeZone, 0, 0);
    dayBaseMidnightCache.set(dateIso, midnight);
    return midnight;
  };

  for (const equip of manualEquipList) {
    const lastExistingIso = latestDateByUnit.get(equip.id) ?? null;
    let unitStartIso: string;

    if (resolvedMode === 'catchup') {
      if (!lastExistingIso) {
        unitStartIso = eightMonthsAgoIso;
      } else if (lastExistingIso >= todayIso) {
        perUnitSummary.push({
          equipmentId: equip.id,
          equipmentName: equip.name,
          startIso: todayIso,
          lastExistingIso,
          added: 0,
        });
        continue;
      } else {
        unitStartIso = addDaysToIsoDate(lastExistingIso, 1);
      }
    } else {
      unitStartIso = fixedStartIso ?? eightMonthsAgoIso;
    }

    const totalUnitDays = Math.max(0, diffDaysIso(unitStartIso, todayIso) + 1);
    const shortEquipId = equip.id.slice(-8);
    let unitAdded = 0;

    if (!globalEarliestIso || unitStartIso < globalEarliestIso) {
      globalEarliestIso = unitStartIso;
    }
    if (!globalLatestIso || todayIso > globalLatestIso) {
      globalLatestIso = todayIso;
    }

    for (let offset = 0; offset < totalUnitDays; offset++) {
      const dateIso = addDaysToIsoDate(unitStartIso, offset);
      const key = `${equip.id}|${dateIso}`;
      const takenTimestamps = [...(existingByUnitDay.get(key) ?? [])];
      const missingCount = Math.max(0, targetPerUnitPerDay - takenTimestamps.length);
      if (missingCount === 0) continue;

      const isWeekend = isWeekendIso(dateIso);
      // Weekdays (Mon-Fri): 6:00 AM (360m) to 8:00 PM (1200m)
      // Weekends (Sat-Sun): 8:00 AM (480m) to 7:00 PM (1140m)
      const startMin = isWeekend ? 8 * 60 : 6 * 60;
      const endMin = isWeekend ? 19 * 60 : 20 * 60;
      const totalWindow = endMin - startMin;
      const minGapMs = 60 * 60 * 1000;
      const segmentWidth = totalWindow / missingCount;
      const dayMidnightMs = getDayMidnightUtcMs(dateIso);

      for (let slotIdx = 0; slotIdx < missingCount; slotIdx++) {
        const segStart = Math.floor(startMin + slotIdx * segmentWidth);
        const segEnd = Math.max(
          segStart + 1,
          Math.floor(startMin + (slotIdx + 1) * segmentWidth)
        );

        let chosenTs = dayMidnightMs + Math.floor((segStart + segEnd) / 2) * 60_000;

        for (let attempt = 0; attempt < 20; attempt++) {
          const minuteInDay =
            attempt < 12
              ? segStart + Math.floor(Math.random() * Math.max(1, segEnd - segStart))
              : startMin + Math.floor(Math.random() * Math.max(1, totalWindow));
          const candidateTs = dayMidnightMs + minuteInDay * 60_000;
          const collides = takenTimestamps.some((ts) => Math.abs(ts - candidateTs) < minGapMs);
          if (!collides) {
            chosenTs = candidateTs;
            break;
          }
          if (attempt === 19) {
            chosenTs = candidateTs;
          }
        }

        takenTimestamps.push(chosenTs);
        const randTag = Math.floor(Math.random() * 10_000)
          .toString(36)
          .padStart(3, '0');
        created.push({
          id: `sim-${shortEquipId}-${dateIso}-${slotIdx}-${randTag}`,
          equipmentId: equip.id,
          temperature: pickSafeTemperature(equip),
          timestamp: chosenTs,
          enteredBy: 'TEST / SIMULATED',
          isManual: true,
          source: 'SIMULATED',
        });
        unitAdded++;
        dayCountMap.set(dateIso, (dayCountMap.get(dateIso) ?? 0) + 1);
      }

      existingByUnitDay.set(key, takenTimestamps);
    }

    perUnitSummary.push({
      equipmentId: equip.id,
      equipmentName: equip.name,
      startIso: unitStartIso,
      lastExistingIso,
      added: unitAdded,
    });
  }

  const dayCounts = [...dayCountMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateIso, added]) => ({ dateIso, added }));

  const rangeStartIso = globalEarliestIso ?? todayIso;
  const rangeEndIso = globalLatestIso ?? todayIso;

  return {
    records: created,
    unitCount: manualEquipList.length,
    daysCovered: globalEarliestIso ? diffDaysIso(rangeStartIso, rangeEndIso) + 1 : 0,
    rangeStartIso,
    rangeEndIso,
    dayCounts,
    perUnitSummary,
  };
}

