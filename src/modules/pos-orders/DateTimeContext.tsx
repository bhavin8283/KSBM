import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  RegionalSettings,
  DEFAULT_REGIONAL_SETTINGS,
  DateFormat,
  TimeFormat,
  AVAILABLE_TIMEZONES,
  formatDate as formatD,
  formatTime as formatT,
  formatDateTime as formatDT,
  formatHourLabel as formatH,
  getTodayDateStr,
  getYesterdayDateStr,
} from './dateTimeUtils';

interface DateTimeContextType {
  settings: RegionalSettings;
  updateSettings: (newSettings: Partial<RegionalSettings>) => void;
  resetSettings: () => void;
  formatDate: (input: Date | string | number | null | undefined, formatOverride?: DateFormat) => string;
  formatTime: (input: Date | string | number | null | undefined, timeFormatOverride?: TimeFormat, includeSeconds?: boolean) => string;
  formatDateTime: (input: Date | string | number | null | undefined, formatOverride?: DateFormat, timeFormatOverride?: TimeFormat, includeSeconds?: boolean) => string;
  formatHourLabel: (hourInput: string | number, short?: boolean) => string;
  getTodayStr: () => string;
  getYesterdayStr: () => string;
}

const DateTimeContext = createContext<DateTimeContextType | undefined>(undefined);

const REGIONAL_SETTINGS_STORAGE_KEY = 'idealpos_regional_settings_v1';

export const DateTimeProvider: React.FC<{
  children: React.ReactNode;
  initialSettings?: Partial<RegionalSettings>;
}> = ({ children, initialSettings }) => {
  const [settings, setSettings] = useState<RegionalSettings>(() => {
    const tz = initialSettings?.timeZone || DEFAULT_REGIONAL_SETTINGS.timeZone;
    const foundTz = AVAILABLE_TIMEZONES.find((t) => t.value === tz);
    return {
      ...DEFAULT_REGIONAL_SETTINGS,
      ...(initialSettings || {}),
      timeZoneLabel: initialSettings?.timeZoneLabel || foundTz?.label || tz,
    };
  });

  const initTimeZone = initialSettings?.timeZone;
  const initDateFormat = initialSettings?.dateFormat;
  const initTimeFormat = initialSettings?.timeFormat;
  const initTimeZoneLabel = initialSettings?.timeZoneLabel;

  useEffect(() => {
    if (initTimeZone || initDateFormat || initTimeFormat) {
      const tz = initTimeZone || DEFAULT_REGIONAL_SETTINGS.timeZone;
      const foundTz = AVAILABLE_TIMEZONES.find((t) => t.value === tz);
      const nextLabel = initTimeZoneLabel || foundTz?.label || tz;
      setSettings((prev) => {
        const nextTimeZone = initTimeZone || prev.timeZone;
        const nextDateFormat = initDateFormat || prev.dateFormat;
        const nextTimeFormat = initTimeFormat || prev.timeFormat;
        if (
          prev.timeZone === nextTimeZone &&
          prev.dateFormat === nextDateFormat &&
          prev.timeFormat === nextTimeFormat &&
          prev.timeZoneLabel === nextLabel
        ) {
          return prev;
        }
        return {
          ...prev,
          timeZone: nextTimeZone,
          dateFormat: nextDateFormat,
          timeFormat: nextTimeFormat,
          timeZoneLabel: nextLabel,
        };
      });
    }
  }, [initTimeZone, initDateFormat, initTimeFormat, initTimeZoneLabel]);

  const updateSettings = useCallback((newSettings: Partial<RegionalSettings>) => {
    setSettings((prev) => {
      let tzLabel = prev.timeZoneLabel;
      if (newSettings.timeZone) {
        const found = AVAILABLE_TIMEZONES.find((t) => t.value === newSettings.timeZone);
        if (found) tzLabel = found.label;
      }
      const updated: RegionalSettings = {
        ...prev,
        ...newSettings,
        timeZoneLabel: newSettings.timeZoneLabel || tzLabel,
      };
      try {
        localStorage.setItem(REGIONAL_SETTINGS_STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {
        console.warn('Failed to save regional settings:', e);
      }
      return updated;
    });
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_REGIONAL_SETTINGS);
    try {
      localStorage.setItem(REGIONAL_SETTINGS_STORAGE_KEY, JSON.stringify(DEFAULT_REGIONAL_SETTINGS));
    } catch (e) {}
  }, []);

  const formatDate = useCallback(
    (input: Date | string | number | null | undefined, formatOverride?: DateFormat) => {
      return formatD(input, formatOverride || settings.dateFormat, settings.timeZone);
    },
    [settings.dateFormat, settings.timeZone]
  );

  const formatTime = useCallback(
    (
      input: Date | string | number | null | undefined,
      timeFormatOverride?: TimeFormat,
      includeSeconds: boolean = false
    ) => {
      return formatT(input, timeFormatOverride || settings.timeFormat, settings.timeZone, includeSeconds);
    },
    [settings.timeFormat, settings.timeZone]
  );

  const formatDateTime = useCallback(
    (
      input: Date | string | number | null | undefined,
      formatOverride?: DateFormat,
      timeFormatOverride?: TimeFormat,
      includeSeconds: boolean = false
    ) => {
      return formatDT(
        input,
        formatOverride || settings.dateFormat,
        timeFormatOverride || settings.timeFormat,
        settings.timeZone,
        includeSeconds
      );
    },
    [settings.dateFormat, settings.timeFormat, settings.timeZone]
  );

  const formatHourLabel = useCallback(
    (hourInput: string | number, short: boolean = false) => {
      return formatH(hourInput, settings.timeFormat, short);
    },
    [settings.timeFormat]
  );

  const getTodayStr = useCallback(() => {
    return getTodayDateStr(settings.timeZone);
  }, [settings.timeZone]);

  const getYesterdayStr = useCallback(() => {
    return getYesterdayDateStr(settings.timeZone);
  }, [settings.timeZone]);

  const contextValue = useMemo(
    () => ({
      settings,
      updateSettings,
      resetSettings,
      formatDate,
      formatTime,
      formatDateTime,
      formatHourLabel,
      getTodayStr,
      getYesterdayStr,
    }),
    [
      settings,
      updateSettings,
      resetSettings,
      formatDate,
      formatTime,
      formatDateTime,
      formatHourLabel,
      getTodayStr,
      getYesterdayStr,
    ]
  );

  return (
    <DateTimeContext.Provider value={contextValue}>
      {children}
    </DateTimeContext.Provider>
  );
};

export const useDateTime = (): DateTimeContextType => {
  const context = useContext(DateTimeContext);
  if (!context) {
    // Return fallback bound to default settings so components don't crash if rendered outside provider
    return {
      settings: DEFAULT_REGIONAL_SETTINGS,
      updateSettings: () => {},
      resetSettings: () => {},
      formatDate: (input, formatOverride) => formatD(input, formatOverride || DEFAULT_REGIONAL_SETTINGS.dateFormat, DEFAULT_REGIONAL_SETTINGS.timeZone),
      formatTime: (input, timeFormatOverride, includeSeconds) => formatT(input, timeFormatOverride || DEFAULT_REGIONAL_SETTINGS.timeFormat, DEFAULT_REGIONAL_SETTINGS.timeZone, includeSeconds),
      formatDateTime: (input, formatOverride, timeFormatOverride, includeSeconds) => formatDT(input, formatOverride || DEFAULT_REGIONAL_SETTINGS.dateFormat, timeFormatOverride || DEFAULT_REGIONAL_SETTINGS.timeFormat, DEFAULT_REGIONAL_SETTINGS.timeZone, includeSeconds),
      formatHourLabel: (h, short) => formatH(h, DEFAULT_REGIONAL_SETTINGS.timeFormat, short),
      getTodayStr: () => getTodayDateStr(DEFAULT_REGIONAL_SETTINGS.timeZone),
      getYesterdayStr: () => getYesterdayDateStr(DEFAULT_REGIONAL_SETTINGS.timeZone),
    };
  }
  return context;
};
