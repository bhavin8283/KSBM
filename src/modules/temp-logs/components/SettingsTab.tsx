import React, { useState } from 'react';
import {
  Radio,
  Trash2,
  AlertTriangle,
  CheckCircle,
  RefreshCw,
  Sliders,
  Mail,
  Download,
  Upload,
  Clock,
  Plus,
  Volume2,
  Bell,
  FlaskConical,
  Lock,
} from 'lucide-react';
import { MasterSettingsBanner } from '../../../components/MasterSettingsBanner';
import { downloadJSON } from '../../../shared/exportUtils';
import {
  AU_TIMEZONE,
  formatDateAU,
  formatDateTimeAU,
  formatISODateAU,
} from '../../../shared/formatters';
import type {
  BusinessConfig,
  Equipment,
  JaaleeConfig,
  NotificationOptions,
  StaffProfile,
  TempRecord,
} from '../types';
import {
  getSeedModeRangePreview,
  isSimulatedRecord,
  type SimulatedSeedMode,
  type SimulatedUnitCatchupInfo,
} from '../utils/compliance';
import AdminPinModal from './AdminPinModal';

interface SettingsTabProps {
  businessConfig: BusinessConfig;
  canManageSettings: boolean;
  canUseBackdateAudit: boolean;
  jaaleeConfig: JaaleeConfig;
  onTriggerDodgySpawner: (days: number) => number;
  equipments: Equipment[];
  records: TempRecord[];
  onResetModuleData: (mode: 'empty' | 'demo') => void;
  onImportModuleData: (importedData: {
    equipments?: Equipment[];
    records?: TempRecord[];
    reminderTimes?: string[];
  }) => void;
  onRefreshJaalee: () => void;
  isSyncingJaalee: boolean;
  reminderTimes: string[];
  onUpdateReminderTimes: (times: string[]) => void;
  notificationOptions: NotificationOptions;
  onUpdateNotificationOptions: (options: NotificationOptions) => void;
  onOpenMasterSettings?: () => void;
  canOpenMasterSettings?: boolean;
  isAdmin?: boolean;
  staffProfiles?: StaffProfile[];
  onSeedSimulatedLogs?: (mode: SimulatedSeedMode) => Promise<{
    added: number;
    units: number;
    daysCovered: number;
    rangeStartIso: string;
    rangeEndIso: string;
    dayCounts: Array<{ dateIso: string; added: number }>;
    perUnitSummary: SimulatedUnitCatchupInfo[];
    cloudSaved: boolean;
    storageWarning?: boolean;
  }>;
  onClearSimulatedLogs?: () => Promise<{ removed: number; cloudSaved: boolean }>;
}

export default function SettingsTab({
  businessConfig,
  canManageSettings,
  canUseBackdateAudit,
  jaaleeConfig,
  onTriggerDodgySpawner,
  equipments,
  records,
  onResetModuleData,
  onImportModuleData,
  onRefreshJaalee,
  isSyncingJaalee,
  reminderTimes,
  onUpdateReminderTimes,
  notificationOptions,
  onUpdateNotificationOptions,
  onOpenMasterSettings,
  canOpenMasterSettings = false,
  isAdmin = false,
  staffProfiles = [],
  onSeedSimulatedLogs,
  onClearSimulatedLogs,
}: SettingsTabProps) {
  const timeZone = businessConfig.timezone || AU_TIMEZONE;
  const hour12 = businessConfig.timeFormat === '12h';
  const proxyBaseUrl = businessConfig.jaaleeIoT.proxyBaseUrl || '/api/jaalee';

  const [newReminderTime, setNewReminderTime] = useState('12:00');
  const [reminderError, setReminderError] = useState('');

  // Back-date archival sync state
  const [generatorDays, setGeneratorDays] = useState(7);
  const [spawnSuccessCount, setSpawnSuccessCount] = useState<number | null>(null);

  // Simulated UI test log state (Admin + Master Admin PIN protected)
  const [simMode, setSimMode] = useState<SimulatedSeedMode>('7d');
  const [simBusy, setSimBusy] = useState(false);
  const [simNotice, setSimNotice] = useState<{
    text: string;
    tone: 'indigo' | 'emerald' | 'amber';
  } | null>(null);
  const [pinModalAction, setPinModalAction] = useState<'none' | 'expand' | 'seed' | 'clear'>(
    'none'
  );
  const simulatedCount = records.filter((r) => isSimulatedRecord(r)).length;
  const manualUnitCount = equipments.filter((e) => !e.isJaalee).length;
  const simPreview = getSeedModeRangePreview(simMode, equipments, records, timeZone);

  // Reset states
  const [resetStateMsg, setResetStateMsg] = useState('');
  const [confirmingWipeMode, setConfirmingWipeMode] = useState<'none' | 'manual' | 'full'>('none');

  // Export/Import states (pure module data only)
  const [exportEquipment, setExportEquipment] = useState(true);
  const [exportReminders, setExportReminders] = useState(true);

  const [importedPayload, setImportedPayload] = useState<Record<string, unknown> | null>(null);
  const [importFileError, setImportFileError] = useState('');
  const [importSuccessMsg, setImportSuccessMsg] = useState('');
  const [importEquipment, setImportEquipment] = useState(true);
  const [importReminders, setImportReminders] = useState(true);

  const [activeAccordion, setActiveAccordion] = useState<string | null>('shifts_reminders');
  const toggleAccordion = (section: string) => {
    setActiveAccordion((prev) => (prev === section ? null : section));
  };

  if (!canManageSettings) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center max-w-lg mx-auto space-y-4 shadow-xs">
        <Sliders className="w-12 h-12 text-amber-500 mx-auto stroke-[1.5]" />
        <h2 className="text-xl font-bold text-slate-800">Module Settings Locked</h2>
        <p className="text-sm text-slate-500 leading-relaxed">
          Your current KSBM account role does not include{' '}
          <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">
            canManageSettings
          </code>{' '}
          permission. Reminder checkpoints and module backups are managed by store administrators.
        </p>
      </div>
    );
  }

  const handleDodgySpawn = () => {
    setSpawnSuccessCount(null);
    const count = onTriggerDodgySpawner(generatorDays);
    setSpawnSuccessCount(count);
    window.setTimeout(() => setSpawnSuccessCount(null), 5000);
  };

  const handleExport = () => {
    const payloadToExport: Record<string, unknown> = {
      version: '1.1',
      module: 'Kwik Temp Food Safety Logger (KSBM Module)',
      exportedAt: new Date().toISOString(),
    };

    if (exportReminders) {
      payloadToExport.reminderTimes = reminderTimes;
    }

    if (exportEquipment) {
      const manualEquips = equipments.filter((e) => !e.isJaalee);
      const manualEquipIds = new Set(manualEquips.map((e) => e.id));
      const manualRecords = records.filter((r) => manualEquipIds.has(r.equipmentId));
      payloadToExport.equipments = manualEquips;
      payloadToExport.records = manualRecords;
    }

    downloadJSON(
      `kwik-temp-module-backup-${formatISODateAU(new Date(), timeZone)}`,
      payloadToExport
    );
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (!parsed || typeof parsed !== 'object') {
          setImportFileError('Invalid backup file. The backup file format is corrupted.');
          setImportedPayload(null);
          return;
        }
        setImportedPayload(parsed);
        setImportFileError('');
        setImportReminders(Array.isArray(parsed.reminderTimes));
        setImportEquipment(
          (Boolean(parsed.equipments) && Array.isArray(parsed.equipments)) ||
            (Boolean(parsed.records) && Array.isArray(parsed.records))
        );
      } catch {
        setImportFileError('Could not parse JSON schema. Verify the file contents are correct.');
        setImportedPayload(null);
      }
    };
    reader.readAsText(file);
  };

  const executeImportRestore = () => {
    if (!importedPayload) return;

    const payloadToImport: {
      equipments?: Equipment[];
      records?: TempRecord[];
      reminderTimes?: string[];
    } = {};

    if (importReminders && Array.isArray(importedPayload.reminderTimes)) {
      payloadToImport.reminderTimes = importedPayload.reminderTimes as string[];
    }

    if (importEquipment && Array.isArray(importedPayload.equipments)) {
      payloadToImport.equipments = importedPayload.equipments as Equipment[];
      payloadToImport.records = Array.isArray(importedPayload.records)
        ? (importedPayload.records as TempRecord[])
        : [];
    }

    onImportModuleData(payloadToImport);
    setImportSuccessMsg('Module backup restored successfully!');
    setImportedPayload(null);
    setImportFileError('');
    window.setTimeout(() => setImportSuccessMsg(''), 4000);
  };

  const handleAddReminderCheckpoint = () => {
    setReminderError('');
    if (!newReminderTime) return;
    if (reminderTimes.includes(newReminderTime)) {
      setReminderError('This reminder checkpoint already exists.');
      return;
    }
    onUpdateReminderTimes([...reminderTimes, newReminderTime].sort());
  };

  const smtpEncryptionLabel = (
    businessConfig.smtpConfig.encryption || (businessConfig.smtpConfig.secure ? 'ssl' : 'tls')
  ).toUpperCase();

  return (
    <div className="space-y-6 font-sans">
      <div className="border-b border-slate-100 pb-5">
        <h1 className="text-2xl font-black text-slate-900 tracking-tight">
          Temp Logger Operational Settings
        </h1>
        <p className="text-sm text-slate-500">
          Configure shift reminder checkpoints, browser notification alerts, back-date recovery, and local temperature archives.
        </p>
      </div>

      {/* Master Settings Read-Only Banner */}
      <div className="max-w-3xl mx-auto space-y-3">
        <MasterSettingsBanner
          title="Jaalee IoT Gateway, SMTP Relay & Default Fridge/Freezer Ranges in Master Settings"
          description="Wireless sensor credentials, proxy paths, SMTP email relay configuration, store identity, and default temperature limits are edited exclusively in Master Admin Settings."
          statusPills={[
            {
              label: 'Jaalee IoT',
              value: jaaleeConfig.isLoggedIn ? 'Connected' : 'Not Linked',
              tone: jaaleeConfig.isLoggedIn ? 'emerald' : 'amber',
            },
            {
              label: 'SMTP Relay',
              value:
                businessConfig.smtpConfig.host && businessConfig.smtpConfig.user
                  ? 'Configured'
                  : 'Standby',
              tone:
                businessConfig.smtpConfig.host && businessConfig.smtpConfig.user
                  ? 'emerald'
                  : 'slate',
            },
            {
              label: 'Fridge / Freezer',
              value: `${businessConfig.fridgeTempRange.min}°–${businessConfig.fridgeTempRange.max}°C / ${businessConfig.freezerTempRange.min}°–${businessConfig.freezerTempRange.max}°C`,
              tone: 'blue',
            },
          ]}
          onOpenMasterSettings={onOpenMasterSettings}
          canOpenMasterSettings={canOpenMasterSettings}
        />

        {/* Read-Only Jaalee & SMTP Integration Summary + Operational Sync Trigger */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="bg-sky-50/50 border border-sky-200 rounded-2xl p-4 space-y-2">
            <div className="font-bold text-sky-950 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <Radio
                  className={`w-4 h-4 text-sky-600 ${jaaleeConfig.isLoggedIn ? 'animate-pulse' : ''}`}
                />
                <span>Jaalee IoT Sensor Link</span>
              </span>
              <span
                className={`font-mono text-[10px] px-2 py-0.5 rounded border ${
                  jaaleeConfig.isLoggedIn
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-white border-sky-200 text-sky-800'
                }`}
              >
                {jaaleeConfig.isLoggedIn ? 'Linked' : 'Standby'}
              </span>
            </div>
            <p className="font-mono text-[11px] text-sky-900 truncate">{proxyBaseUrl}</p>
            <p className="text-[11px] text-slate-600">
              Account: <strong>{jaaleeConfig.account || businessConfig.jaaleeIoT.accountEmail || 'Not configured'}</strong> ·{' '}
              {businessConfig.jaaleeIoT.autoSyncEnabled
                ? `Auto-Sync (${businessConfig.jaaleeIoT.syncIntervalMinutes || 60}m)`
                : 'Manual Sync'}
            </p>
            {jaaleeConfig.lastImportTime && (
              <p className="text-[10px] text-slate-500">
                Last Import: <span className="font-mono">{jaaleeConfig.lastImportTime}</span>
              </p>
            )}
            {jaaleeConfig.isLoggedIn && (
              <button
                type="button"
                onClick={onRefreshJaalee}
                disabled={isSyncingJaalee}
                className="w-full mt-1 flex items-center justify-center gap-1.5 bg-sky-600 hover:bg-sky-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold py-2 px-3 rounded-xl transition-colors cursor-pointer text-[11px]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingJaalee ? 'animate-spin' : ''}`} />
                <span>{isSyncingJaalee ? 'Syncing Sensors...' : 'Resync Historical Telemetry'}</span>
              </button>
            )}
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2">
            <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <Mail className="w-4 h-4 text-slate-600" />
                <span>SMTP Audit Email Relay</span>
              </span>
              <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                {smtpEncryptionLabel}
              </span>
            </div>
            <p className="font-mono text-[11px] text-slate-700 truncate">
              {businessConfig.smtpConfig.host}:{businessConfig.smtpConfig.port}
            </p>
            <p className="text-[11px] text-slate-600 truncate">
              Sender: {businessConfig.smtpConfig.senderName || businessConfig.storeName} (
              {businessConfig.smtpConfig.user || 'Unconfigured'})
            </p>
            <p className="text-[11px] text-slate-600 truncate">
              Alert Recipient:{' '}
              <strong>
                {businessConfig.smtpConfig.alertRecipientEmail || businessConfig.email || 'Unset'}
              </strong>
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-4 max-w-3xl mx-auto pb-12">
        {/* OPTION 1: Log Reminders & Alert Channels */}
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => toggleAccordion('shifts_reminders')}
            className="w-full text-left p-5 flex items-center justify-between hover:bg-slate-50/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5">
              <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl">
                <Clock className="w-5 h-5 stroke-[2.25]" />
              </div>
              <div className="text-left">
                <h3 className="text-sm font-extrabold text-slate-900 tracking-tight">
                  Temperature Log Reminders &amp; Alert Channels
                </h3>
                <p className="text-[11px] text-slate-500 font-medium select-none">
                  Organize custom manual check intervals and browser alert channels
                </p>
              </div>
            </div>
            <span className="text-slate-400 font-mono text-base font-bold select-none pr-1">
              {activeAccordion === 'shifts_reminders' ? 'Collapse ▲' : 'Expand ▼'}
            </span>
          </button>

          {activeAccordion === 'shifts_reminders' && (
            <div className="p-6 border-t border-slate-100 bg-slate-50/20 space-y-6">
              <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3.5 text-xs shadow-2xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-emerald-600" />
                    <h3 className="text-sm font-bold text-slate-800">Reminder Checkpoints</h3>
                  </div>
                  <span className="text-[10px] text-slate-400 font-medium select-none">
                    Evaluated in {timeZone}
                  </span>
                </div>

                <div className="space-y-4">
                  <p className="text-slate-500 text-[11px] leading-relaxed">
                    Set daily time checkpoints when staff on shift must verify and log cabinet temperatures manually.
                  </p>

                  <div className="flex flex-wrap gap-2 items-center">
                    {reminderTimes.map((time, idx) => (
                      <div
                        key={idx}
                        className="flex items-center bg-slate-100 text-slate-800 font-mono text-xs font-bold px-2.5 py-1.5 rounded-lg border border-slate-200 gap-2 shadow-2xs hover:bg-slate-200 transition-colors"
                      >
                        <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span>{time}</span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateReminderTimes(reminderTimes.filter((_, i) => i !== idx))
                          }
                          className="text-red-500 hover:text-red-700 ml-1 font-bold shrink-0 cursor-pointer text-xs"
                          title="Remove reminder"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                    {reminderTimes.length === 0 && (
                      <span className="text-slate-400 text-xs italic">
                        No manual reminders set. Create one below:
                      </span>
                    )}
                  </div>

                  <div className="flex gap-2 items-center pt-2 max-w-sm">
                    <input
                      type="time"
                      value={newReminderTime}
                      onChange={(e) => setNewReminderTime(e.target.value)}
                      className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:ring-1 focus:ring-emerald-500 focus:outline-none w-36 [color-scheme:light]"
                    />
                    <button
                      type="button"
                      onClick={handleAddReminderCheckpoint}
                      className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-2 rounded-lg cursor-pointer transition-colors shadow-2xs whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      Add Checkpoint
                    </button>
                  </div>

                  {reminderError && (
                    <p className="text-xs text-red-600 font-semibold">{reminderError}</p>
                  )}
                </div>
              </div>

              <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3.5 text-xs shadow-2xs">
                <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                  <Volume2 className="w-4 h-4 text-emerald-600" />
                  <h3 className="text-sm font-bold text-slate-800">
                    Browser Notification &amp; Alert Channels
                  </h3>
                </div>

                <div className="space-y-3">
                  <label className="flex items-start gap-3 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={notificationOptions.browserBanner}
                      onChange={(e) =>
                        onUpdateNotificationOptions({
                          ...notificationOptions,
                          browserBanner: e.target.checked,
                        })
                      }
                      className="mt-1 accent-emerald-600 w-4 h-4 rounded cursor-pointer shrink-0"
                    />
                    <div>
                      <span className="font-bold text-slate-800 block">
                        Show High-Contrast Dashboard Alert Banners
                      </span>
                      <span className="text-[10px] text-slate-500 leading-normal block pt-0.5">
                        Displays sticky warning banners in the module UI for unlogged reminder checkpoints.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 cursor-pointer border-t border-slate-100 pt-3 select-none">
                    <input
                      type="checkbox"
                      checked={notificationOptions.soundAlert}
                      onChange={(e) =>
                        onUpdateNotificationOptions({
                          ...notificationOptions,
                          soundAlert: e.target.checked,
                        })
                      }
                      className="mt-1 accent-emerald-600 w-4 h-4 rounded cursor-pointer shrink-0"
                    />
                    <div>
                      <span className="font-bold text-slate-800 block">
                        Enable Ambient Sound / Audio Tone Reminders
                      </span>
                      <span className="text-[10px] text-slate-500 leading-normal block pt-0.5">
                        Triggers a gentle synthesizer alert tone locally when a manual check becomes overdue.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 cursor-pointer border-t border-slate-100 pt-3 select-none">
                    <input
                      type="checkbox"
                      checked={notificationOptions.desktopNotification}
                      onChange={async (e) => {
                        const checked = e.target.checked;
                        if (checked && 'Notification' in window) {
                          const permission = await Notification.requestPermission();
                          onUpdateNotificationOptions({
                            ...notificationOptions,
                            desktopNotification: permission === 'granted',
                          });
                        } else {
                          onUpdateNotificationOptions({
                            ...notificationOptions,
                            desktopNotification: checked,
                          });
                        }
                      }}
                      className="mt-1 accent-emerald-600 w-4 h-4 rounded cursor-pointer shrink-0"
                    />
                    <div>
                      <span className="font-bold text-slate-800 block">
                        Integrate Desktop Browser Push Notifications
                      </span>
                      <span className="text-[10px] text-slate-500 leading-normal block pt-0.5">
                        Triggers operational browser alerts when permitted.
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* OPTION 2: Archive Back-Date Synchronization (Permission-gated by canEditPastLogs) */}
        {canUseBackdateAudit && (
          <div className="bg-amber-50/20 border border-amber-200 rounded-2xl overflow-hidden shadow-xs">
            <button
              type="button"
              onClick={() => toggleAccordion('ledger')}
              className="w-full text-left p-5 flex items-center justify-between hover:bg-amber-50/30 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3.5">
                <div className="p-2.5 bg-amber-500 text-white rounded-xl">
                  <RefreshCw className="w-5 h-5 stroke-[2.25]" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-amber-900 tracking-tight">
                    Archive Back-Date Synchronization
                  </h3>
                  <p className="text-[11px] text-amber-700 font-medium">
                    Backfills missing historical slots for manual storage units
                  </p>
                </div>
              </div>
              <span className="text-amber-600 font-mono text-base font-bold select-none pr-1">
                {activeAccordion === 'ledger' ? 'Collapse ▲' : 'Expand ▼'}
              </span>
            </button>

            {activeAccordion === 'ledger' && (
              <div className="p-6 border-t border-amber-200 bg-amber-50/15 space-y-4 text-xs">
                <div className="flex flex-col sm:flex-row items-center gap-4 text-xs bg-white p-4 text-slate-800 border border-slate-200 rounded-xl shadow-2xs">
                  <div className="w-full sm:w-fit">
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">
                      Historical Recovery Window Selection
                    </label>
                    <select
                      value={generatorDays}
                      onChange={(e) => setGeneratorDays(Number(e.target.value))}
                      className="block w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-800 font-semibold"
                    >
                      <option value={1}>1 Day Window (24 hours)</option>
                      <option value={3}>3 Days Window (72 hours)</option>
                      <option value={7}>7 Days Window (1 week)</option>
                      <option value={14}>14 Days Window (2 weeks)</option>
                      <option value={30}>30 Days Window (1 month)</option>
                    </select>
                  </div>

                  <div className="flex items-end h-full w-full sm:w-auto pt-4 sm:pt-0">
                    <button
                      type="button"
                      onClick={handleDodgySpawn}
                      className="w-full sm:w-auto bg-amber-500 hover:bg-amber-600 text-white font-bold py-2 px-5 rounded-xl shadow-xs cursor-pointer flex items-center justify-center gap-2 uppercase tracking-wide"
                    >
                      <RefreshCw className="w-4 h-4 text-white" />
                      Execute Re-Synchronization
                    </button>
                  </div>
                </div>

                {spawnSuccessCount !== null && (
                  <div className="text-xs bg-emerald-50 text-emerald-800 font-bold px-4 py-3 rounded-xl border border-emerald-100 flex items-center gap-2 shadow-2xs">
                    <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span>
                      Restored {spawnSuccessCount} temperature check entries across{' '}
                      {equipments.filter((e) => !e.isJaalee).length} manual storage cabinets.
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* OPTION 2B: Admin-Only Simulated UI Test Logs (Master Admin PIN protected) */}
        {isAdmin && onSeedSimulatedLogs && onClearSimulatedLogs && (
          <div className="bg-indigo-50/30 border border-indigo-200 rounded-2xl overflow-hidden shadow-xs">
            <button
              type="button"
              onClick={() => {
                if (activeAccordion === 'simulated_test_logs') {
                  setActiveAccordion(null);
                } else {
                  setPinModalAction('expand');
                }
              }}
              className="w-full text-left p-5 flex items-center justify-between hover:bg-indigo-50/50 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3.5">
                <div className="p-2.5 bg-indigo-600 text-white rounded-xl">
                  <FlaskConical className="w-5 h-5 stroke-[2.25]" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-extrabold text-indigo-950 tracking-tight">
                      Baseline Log Utility
                    </h3>
                  </div>
                </div>
              </div>
              <span className="text-indigo-600 font-mono text-base font-bold select-none pr-1">
                {activeAccordion === 'simulated_test_logs' ? 'Collapse ▲' : 'Expand ▼'}
              </span>
            </button>

            {activeAccordion === 'simulated_test_logs' && (
              <div className="p-6 border-t border-indigo-200 bg-white/80 space-y-4 text-xs">
                <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-3.5 text-[11px] text-indigo-900 leading-relaxed flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                  <div>
                    <strong className="font-bold">Tagged as source: &apos;SIMULATED&apos;</strong> —
                    Every seeded entry displays a <span className="font-mono font-bold">TEST</span>{' '}
                    badge in dashboards, charts, reports, CSV, and PDF exports, and never satisfies real overdue reminders. Clear all test entries anytime without touching real staff logs.
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 bg-white p-4 rounded-xl border border-slate-200">
                  <div className="space-y-1.5 w-full sm:w-auto">
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest">
                      Seed Window (Up to 4 Entries / Unit / Day)
                    </label>
                    <select
                      value={simMode}
                      disabled={simBusy}
                      onChange={(e) => setSimMode(e.target.value as SimulatedSeedMode)}
                      className="block w-full sm:w-72 min-h-[44px] bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-900 font-semibold disabled:opacity-60"
                    >
                      <option value="1d">Today Only ({manualUnitCount} manual units)</option>
                      <option value="3d">3-Day Window (Today + Last 2 Days)</option>
                      <option value="7d">7-Day Window (Today + Last 6 Days)</option>
                      <option value="14d">14-Day Window (Covers Full Last Week)</option>
                      <option value="8m">8 Months (Initial Backfill)</option>
                      <option value="catchup">Since Last Reading (Catch-up)</option>
                    </select>
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                      {simMode === 'catchup' ? (
                        simPreview.catchupUnitsNeedingFill > 0 ? (
                          <>
                            <span className="font-semibold text-slate-700">
                              {simPreview.catchupUnitsNeedingFill} unit(s) need catch-up
                            </span>
                            {simPreview.catchupUnitsFromZero > 0 &&
                              ` (${simPreview.catchupUnitsFromZero} with 0 logs will start 8 months ago)`}
                            {simPreview.catchupUnitsUpToDate > 0 &&
                              ` · ${simPreview.catchupUnitsUpToDate} already up to date`}
                          </>
                        ) : (
                          <span className="font-semibold text-emerald-700">
                            All {manualUnitCount} manual unit(s) already have readings today.
                          </span>
                        )
                      ) : (
                        <>
                          Covers{' '}
                          <span className="font-mono font-semibold text-slate-700">
                            {formatDateAU(`${simPreview.rangeStartIso}T12:00:00Z`, timeZone)} –{' '}
                            {formatDateAU(`${simPreview.rangeEndIso}T12:00:00Z`, timeZone)}
                          </span>{' '}
                          ({simPreview.totalDays}d · {timeZone}) · Weekdays 6am–8pm · Weekends 8am–7pm
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => setPinModalAction('seed')}
                      disabled={simBusy || manualUnitCount === 0}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-xs whitespace-nowrap"
                    >
                      {simBusy ? (
                        <RefreshCw className="w-4 h-4 animate-spin" />
                      ) : (
                        <FlaskConical className="w-4 h-4" />
                      )}
                      {simBusy ? 'Syncing...' : 'Sync Baseline Logs'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPinModalAction('clear')}
                      disabled={simBusy || simulatedCount === 0}
                      className="min-h-[44px] px-4 py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 disabled:bg-slate-50 disabled:text-slate-400 disabled:border-slate-200 text-red-700 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      <Trash2 className="w-4 h-4" />
                      Clear Baseline Logs ({simulatedCount})
                    </button>
                  </div>
                </div>

                {simNotice && (
                  <div
                    className={`text-xs font-bold px-4 py-3 rounded-xl border flex items-center gap-2 ${
                      simNotice.tone === 'emerald'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : simNotice.tone === 'amber'
                          ? 'bg-amber-50 border-amber-200 text-amber-800'
                          : 'bg-indigo-50 border-indigo-200 text-indigo-800'
                    }`}
                  >
                    <CheckCircle className="w-4 h-4 shrink-0" />
                    <span>{simNotice.text}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* OPTION 3: Module Data Backup & Portability */}
        <div className="bg-emerald-50/10 border border-emerald-200 rounded-2xl overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => toggleAccordion('portability')}
            className="w-full text-left p-5 flex items-center justify-between hover:bg-emerald-50/20 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5">
              <div className="p-2.5 bg-emerald-600 text-white rounded-xl">
                <Download className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-emerald-900 tracking-tight">
                  Module Data Backup &amp; Portability
                </h3>
                <p className="text-[11px] text-emerald-700 font-medium">
                  Download or restore manual cabinets, temperature logs, and reminder checkpoints
                </p>
              </div>
            </div>
            <span className="text-emerald-600 font-mono text-base font-bold select-none pr-1">
              {activeAccordion === 'portability' ? 'Collapse ▲' : 'Expand ▼'}
            </span>
          </button>

          {activeAccordion === 'portability' && (
            <div className="p-6 border-t border-emerald-200 bg-white space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs text-slate-700">
                <div className="bg-slate-50/50 border border-slate-200 p-5 rounded-2xl flex flex-col justify-between">
                  <div>
                    <h4 className="text-xs font-black text-slate-800 tracking-wider uppercase mb-1.5 flex items-center gap-1.5 border-b border-slate-200 pb-2">
                      <Download className="w-4 h-4 text-emerald-600" /> Export Compliance Backup
                    </h4>
                    <p className="text-[11px] text-slate-500 mb-4 leading-relaxed">
                      Download a module-scoped `.json` backup file:
                    </p>

                    <div className="space-y-2.5 mt-2">
                      <label className="flex items-start gap-2.5 p-2 bg-white hover:bg-slate-100/80 rounded-xl transition-all cursor-pointer border border-slate-200">
                        <input
                          type="checkbox"
                          checked={exportReminders}
                          onChange={(e) => setExportReminders(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-3.5 w-3.5 cursor-pointer"
                        />
                        <div>
                          <span className="font-bold text-slate-800 text-[11px]">
                            Reminder Checkpoints ({reminderTimes.length})
                          </span>
                          <span className="block text-[10px] text-slate-400 mt-0.5">
                            Scheduled manual temperature check times
                          </span>
                        </div>
                      </label>

                      <label className="flex items-start gap-2.5 p-2 bg-white hover:bg-slate-100/80 rounded-xl transition-all cursor-pointer border border-slate-200">
                        <input
                          type="checkbox"
                          checked={exportEquipment}
                          onChange={(e) => setExportEquipment(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-3.5 w-3.5 cursor-pointer"
                        />
                        <div>
                          <span className="font-bold text-slate-800 text-[11px]">
                            Manual Equipments &amp; Log Readings
                          </span>
                          <span className="block text-[10px] mt-0.5 font-semibold text-emerald-700">
                            {equipments.filter((e) => !e.isJaalee).length} manual cabinets and logs
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>

                  <div className="mt-5 pt-3 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={handleExport}
                      disabled={!exportReminders && !exportEquipment}
                      className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-100 disabled:text-slate-400 text-white font-bold rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-2xs text-xs uppercase"
                    >
                      <Download className="w-4 h-4" /> Download Module Backup
                    </button>
                  </div>
                </div>

                <div className="bg-slate-50/50 border border-slate-200 p-5 rounded-2xl flex flex-col justify-between">
                  <div>
                    <h4 className="text-xs font-black text-slate-800 tracking-wider uppercase mb-1.5 flex items-center gap-1.5 border-b border-slate-200 pb-2">
                      <Upload className="w-4 h-4 text-emerald-600" /> Restore / Import Backup
                    </h4>
                    <p className="text-[11px] text-slate-500 mb-4 leading-relaxed">
                      Upload a previously exported `.json` backup file to restore cabinets and records.
                    </p>

                    <div className="border-2 border-dashed border-slate-200 hover:border-emerald-500 bg-white/50 hover:bg-emerald-50/10 rounded-2xl p-4 transition-all duration-150 relative text-center">
                      <input
                        type="file"
                        accept=".json"
                        onChange={handleFileChange}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                      />
                      <div className="flex flex-col items-center justify-center space-y-1.5 pointer-events-none">
                        <Upload className="w-6 h-6 text-slate-400" />
                        <span className="text-[11px] font-bold text-slate-700">
                          Select Backup File
                        </span>
                        <span className="text-[9px] text-slate-400 font-medium">
                          Accepts Kwik Temp (.json)
                        </span>
                      </div>
                    </div>

                    {importFileError && (
                      <p className="mt-3 text-xs font-bold text-red-600 bg-red-50 p-2.5 rounded-lg border border-red-100 leading-relaxed text-left">
                        {importFileError}
                      </p>
                    )}

                    {importedPayload && (
                      <div className="mt-4 p-3.5 bg-white border border-slate-200 rounded-xl space-y-3">
                        <div className="flex items-center justify-between text-[10px] text-slate-400 border-b border-slate-100 pb-1.5 font-bold font-mono">
                          <span>Backed up at:</span>
                          <span className="text-slate-600">
                            {typeof importedPayload.exportedAt === 'string'
                              ? formatDateTimeAU(importedPayload.exportedAt, {
                                  timeZone,
                                  hour12,
                                })
                              : 'Unknown Date'}
                          </span>
                        </div>

                        <div className="space-y-2 text-[11px]">
                          {Array.isArray(importedPayload.reminderTimes) && (
                            <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                              <input
                                type="checkbox"
                                checked={importReminders}
                                onChange={(e) => setImportReminders(e.target.checked)}
                                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-3.5 w-3.5 cursor-pointer"
                              />
                              <span>
                                Import Reminder Checkpoints ({importedPayload.reminderTimes.length})
                              </span>
                            </label>
                          )}

                          {Array.isArray(importedPayload.equipments) && (
                            <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                              <input
                                type="checkbox"
                                checked={importEquipment}
                                onChange={(e) => setImportEquipment(e.target.checked)}
                                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-3.5 w-3.5 cursor-pointer"
                              />
                              <span className="text-emerald-700 font-bold">
                                Restore Cabinets &amp; Readings ({importedPayload.equipments.length}{' '}
                                units,{' '}
                                {Array.isArray(importedPayload.records)
                                  ? importedPayload.records.length
                                  : 0}{' '}
                                logs)
                              </span>
                            </label>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="mt-5 pt-3 border-t border-slate-200">
                    <button
                      type="button"
                      disabled={!importedPayload || (!importReminders && !importEquipment)}
                      onClick={executeImportRestore}
                      className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-100 disabled:text-slate-400 text-white font-bold rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-2xs text-xs uppercase"
                    >
                      <Upload className="w-4 h-4" /> Confirm &amp; Execute Restore
                    </button>

                    {importSuccessMsg && (
                      <div className="mt-3 text-xs bg-emerald-50 text-emerald-800 font-bold px-3 py-2 border border-emerald-100 rounded-lg text-center flex items-center justify-center gap-1.5">
                        <CheckCircle className="w-4 h-4 shrink-0 text-emerald-500" />
                        <span>{importSuccessMsg}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* OPTION 4: Module Reset & Database Purge */}
        <div className="bg-red-50/20 border border-red-200 rounded-2xl overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => {
              toggleAccordion('reset');
              setConfirmingWipeMode('none');
            }}
            className="w-full text-left p-5 flex items-center justify-between hover:bg-red-50/40 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5">
              <div className="p-2.5 bg-red-600 text-white rounded-xl">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-red-900 tracking-tight">
                  Module Reset &amp; Data Purge
                </h3>
                <p className="text-[11px] text-red-700 font-medium">
                  Remove or reset module equipments, temperature records, and local cache
                </p>
              </div>
            </div>
            <span className="text-red-600 font-mono text-base font-bold select-none pr-1">
              {activeAccordion === 'reset' ? 'Collapse ▲' : 'Expand ▼'}
            </span>
          </button>

          {activeAccordion === 'reset' && (
            <div className="p-6 border-t border-red-200 bg-red-50/15 space-y-4 text-xs">
              <div className="bg-white border border-red-200 rounded-xl p-4 leading-relaxed text-slate-700 flex gap-2.5 shadow-2xs">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-slate-900 block mb-1">
                    Administrative Destructive Actions Guard:
                  </span>
                  Resetting only affects this Food Safety Temperature module. Master Store Settings and staff accounts remain untouched.
                </div>
              </div>

              {resetStateMsg && (
                <div className="bg-emerald-50 text-emerald-800 font-bold px-4 py-3 rounded-xl border border-emerald-100 flex items-center gap-2 shadow-2xs">
                  <CheckCircle className="w-4 h-4 text-emerald-600" />
                  <span>{resetStateMsg}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div className="bg-white border border-slate-200 p-4 rounded-xl flex flex-col justify-between shadow-2xs">
                  <div>
                    <h4 className="font-extrabold text-slate-800 text-xs">
                      Clear Equipments &amp; Temperature Logs
                    </h4>
                    <p className="text-slate-500 text-[11px] mt-1 leading-relaxed">
                      Removes registered equipment cabinets and purges cold-chain safety logs locally.
                    </p>
                  </div>
                  <div className="mt-4">
                    {confirmingWipeMode === 'manual' ? (
                      <div className="space-y-2">
                        <p className="text-red-700 font-bold text-[10px] uppercase">
                          Are you absolutely sure?
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onResetModuleData('empty');
                              setConfirmingWipeMode('none');
                              setResetStateMsg('Module equipment and logs cleared.');
                              window.setTimeout(() => setResetStateMsg(''), 5000);
                            }}
                            className="bg-red-600 hover:bg-red-700 text-white font-bold py-1.5 px-3 rounded-lg text-[10px] cursor-pointer"
                          >
                            Yes, Clear All
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onResetModuleData('demo');
                              setConfirmingWipeMode('none');
                              setResetStateMsg('Demo equipments & logs reloaded.');
                              window.setTimeout(() => setResetStateMsg(''), 5000);
                            }}
                            className="bg-teal-600 hover:bg-teal-700 text-white font-bold py-1.5 px-3 rounded-lg text-[10px] cursor-pointer"
                          >
                            Reset to Demo
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingWipeMode('none')}
                            className="bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold py-1.5 px-3 rounded-lg text-[10px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingWipeMode('manual')}
                        className="bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 hover:border-red-300 font-bold py-1.5 px-3 rounded-lg text-[10px] cursor-pointer transition-all uppercase"
                      >
                        Reset Equipment &amp; Data
                      </button>
                    )}
                  </div>
                </div>

                <div className="bg-red-600 text-white p-4 rounded-xl flex flex-col justify-between shadow-xs">
                  <div>
                    <h4 className="font-black text-white text-xs uppercase tracking-wide">
                      Full Module Factory Wipe
                    </h4>
                    <p className="text-red-100 text-[11px] mt-1 leading-relaxed">
                      Clears all equipment, safety logs, active alerts, and local session state back to initial defaults.
                    </p>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-3 items-center justify-between">
                    {confirmingWipeMode === 'full' ? (
                      <div className="space-y-2 w-full bg-red-700 p-3 rounded-lg text-white">
                        <p className="text-white font-black text-[10px] uppercase tracking-wider">
                          Confirm Module Database Wipe?
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onResetModuleData('empty');
                              setConfirmingWipeMode('none');
                              setResetStateMsg('Module Factory Purge Complete.');
                              window.setTimeout(() => setResetStateMsg(''), 5000);
                            }}
                            className="bg-amber-500 hover:bg-amber-600 text-white font-black py-1.5 px-3 rounded-lg text-[10px] cursor-pointer uppercase transition-all shadow-xs"
                          >
                            YES, WIPE MODULE
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onResetModuleData('demo');
                              setConfirmingWipeMode('none');
                              setResetStateMsg('Clean Demo State Reloaded.');
                              window.setTimeout(() => setResetStateMsg(''), 5000);
                            }}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-black py-1.5 px-3 rounded-lg text-[10px] cursor-pointer uppercase transition-all shadow-xs"
                          >
                            RESTORE DEMO
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingWipeMode('none')}
                            className="bg-white/10 hover:bg-white/20 text-white font-bold py-1.5 px-4 rounded-lg text-[10px] cursor-pointer transition-all"
                          >
                            Abandon
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingWipeMode('full')}
                        className="bg-white hover:bg-red-50 text-red-700 font-black py-2 px-4 rounded-xl text-[10px] cursor-pointer transition-all uppercase tracking-wide shadow-sm"
                      >
                        Execute Module Wipe
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {isAdmin && onSeedSimulatedLogs && onClearSimulatedLogs && (
        <AdminPinModal
          isOpen={pinModalAction !== 'none'}
          title={
            pinModalAction === 'expand'
              ? 'Unlock Baseline Log Utility'
              : pinModalAction === 'clear'
                ? 'Clear Simulated Test Logs'
                : 'Seed Simulated Test Logs'
          }
          description={
            pinModalAction === 'expand'
              ? 'Enter a Master Admin PIN to expand the Baseline Log Utility settings section.'
              : pinModalAction === 'clear'
                ? `Enter a Master Admin PIN to remove ${simulatedCount} SIMULATED test record(s). Real staff and IoT records will not be touched.`
                : simMode === 'catchup'
                  ? `Enter a Master Admin PIN to catch up ${simPreview.catchupUnitsNeedingFill} manual unit(s) with visibly tagged TEST (source: 'SIMULATED') entries from the day after each unit's last reading up to today (8 months ago if empty).`
                  : `Enter a Master Admin PIN to seed up to 4 visibly tagged TEST (source: 'SIMULATED') entries per manual unit across ${simPreview.totalDays} day(s) (${formatDateAU(`${simPreview.rangeStartIso}T12:00:00Z`, timeZone)} – ${formatDateAU(`${simPreview.rangeEndIso}T12:00:00Z`, timeZone)}).`
          }
          confirmLabel={
            pinModalAction === 'expand'
              ? 'Unlock Section'
              : pinModalAction === 'clear'
                ? 'Confirm Clear'
                : 'Confirm Seed'
          }
          tone={pinModalAction === 'clear' ? 'red' : 'indigo'}
          staffProfiles={staffProfiles}
          onClose={() => setPinModalAction('none')}
          onVerified={() => {
            const action = pinModalAction;
            setPinModalAction('none');
            if (action === 'expand') {
              setActiveAccordion('simulated_test_logs');
              return;
            }
            setSimBusy(true);
            void (async () => {
              try {
                if (action === 'seed') {
                  const {
                    added,
                    units,
                    daysCovered,
                    rangeStartIso,
                    rangeEndIso,
                    cloudSaved,
                    storageWarning,
                  } = await onSeedSimulatedLogs(simMode);
                  const suffix = !cloudSaved
                    ? ' (saved locally — Supabase sync failed; check connection)'
                    : storageWarning
                      ? ' (saved to Supabase; browser storage quota full)'
                      : ' and synced to Supabase.';
                  setSimNotice({
                    tone: !cloudSaved || storageWarning ? 'amber' : 'indigo',
                    text:
                      added > 0
                        ? `Seeded ${added} SIMULATED (TEST) entries across ${daysCovered} day(s) (${formatDateAU(`${rangeStartIso}T12:00:00Z`, timeZone)} – ${formatDateAU(`${rangeEndIso}T12:00:00Z`, timeZone)}) for ${units} manual unit(s)${suffix}`
                        : simMode === 'catchup'
                          ? `All ${units} manual unit(s) are already caught up to today.`
                          : `No missing slots found across ${formatDateAU(`${rangeStartIso}T12:00:00Z`, timeZone)} – ${formatDateAU(`${rangeEndIso}T12:00:00Z`, timeZone)} (all manual units already have 4+ entries per day).`,
                  });
                } else if (action === 'clear') {
                  const { removed, cloudSaved } = await onClearSimulatedLogs();
                  setSimNotice({
                    tone: cloudSaved ? 'emerald' : 'amber',
                    text: cloudSaved
                      ? `Cleared ${removed} SIMULATED (TEST) entries and synced to Supabase. All real staff and IoT records were preserved.`
                      : `Cleared ${removed} SIMULATED (TEST) entries locally (Supabase sync failed; retry when online).`,
                  });
                }
              } finally {
                setSimBusy(false);
                window.setTimeout(() => setSimNotice(null), 8000);
              }
            })();
          }}
        />
      )}
    </div>
  );
}
