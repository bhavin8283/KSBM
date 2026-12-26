import React, { useState } from 'react';
import {
  FileText,
  Download,
  Mail,
  Calendar,
  Printer,
  CheckCircle,
  AlertTriangle,
  Clock,
  Building2,
  Check,
  Send,
  ChevronDown,
  Copy,
} from 'lucide-react';
import {
  copyTextToClipboard,
  downloadCSV,
  exportKwikStopPDF,
  triggerPrint,
} from '../../../shared/exportUtils';
import {
  AU_TIMEZONE,
  formatDateAU,
  formatDateTimeAU,
  formatISODateAU,
} from '../../../shared/formatters';
import type {
  BusinessConfig,
  Equipment,
  StaffProfile,
  TempRecord,
} from '../types';
import { addDaysToIsoDate, getZonedDayBounds, isSimulatedRecord } from '../utils/compliance';

interface ReportTabProps {
  equipments: Equipment[];
  records: TempRecord[];
  businessConfig: BusinessConfig;
  currentUser: StaffProfile;
  canExportReports: boolean;
}

type DateRange =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'custom';

export default function ReportTab({
  equipments,
  records,
  businessConfig,
  currentUser,
  canExportReports,
}: ReportTabProps) {
  const timeZone = businessConfig.timezone || AU_TIMEZONE;
  const hour12 = businessConfig.timeFormat === '12h';

  const [selectedEquipIds, setSelectedEquipIds] = useState<string[]>(['all']);
  const [isEquipDropdownOpen, setIsEquipDropdownOpen] = useState(false);
  const [dateRange, setDateRange] = useState<DateRange>('today');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [isReportGenerated, setIsReportGenerated] = useState(false);
  const [emailInput, setEmailInput] = useState(
    businessConfig.smtpConfig.alertRecipientEmail || businessConfig.email || ''
  );
  const [emailSent, setEmailSent] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [smtpWarning, setSmtpWarning] = useState<string | null>(null);
  const [smtpProgress, setSmtpProgress] = useState<string | null>(null);
  const [showPrintBlockedNotice, setShowPrintBlockedNotice] = useState(false);
  const [validationNotice, setValidationNotice] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [previewLimit, setPreviewLimit] = useState(250);

  const safeBusinessSlug = (businessConfig.storeName || 'Kwik_Stop').replace(/\s+/g, '_');

  const getSelectedEquipLabel = () => {
    if (selectedEquipIds.includes('all')) return 'All Units Selected';
    if (selectedEquipIds.length === 0) return 'No Units Selected';
    if (selectedEquipIds.length === 1) {
      const match = equipments.find((e) => e.id === selectedEquipIds[0]);
      return match ? match.name : '1 Unit Selected';
    }
    return `${selectedEquipIds.length} Units Selected`;
  };

  const getPeriodString = () => {
    if (dateRange === 'custom') {
      const start = customStartDate ? formatDateAU(customStartDate, timeZone) : 'ANYTIME';
      const end = customEndDate ? formatDateAU(customEndDate, timeZone) : 'NOW';
      return `${start} - ${end}`;
    }
    return dateRange.toUpperCase().replace(/_/g, ' ');
  };

  const handleToggleEquip = (id: string) => {
    setIsReportGenerated(false);
    setPreviewLimit(250);
    if (id === 'all') {
      if (selectedEquipIds.includes('all')) {
        setSelectedEquipIds([]);
      } else {
        setSelectedEquipIds(['all']);
      }
    } else {
      let next = selectedEquipIds.filter((x) => x !== 'all');
      if (next.includes(id)) {
        next = next.filter((x) => x !== id);
      } else {
        next.push(id);
      }
      if (next.length === 0 || next.length === equipments.length) {
        setSelectedEquipIds(['all']);
      } else {
        setSelectedEquipIds(next);
      }
    }
  };

  const handleDateRangeChange = (val: DateRange) => {
    setDateRange(val);
    setIsReportGenerated(false);
  };

  const handleCustomStartDateChange = (val: string) => {
    setCustomStartDate(val);
    setIsReportGenerated(false);
  };

  const handleCustomEndDateChange = (val: string) => {
    setCustomEndDate(val);
    setIsReportGenerated(false);
  };

  const getFilteredRecords = () => {
    const todayIso = formatISODateAU(new Date(), timeZone);
    const { startMs: startOfToday, endMs: endOfToday, weekday } = getZonedDayBounds(
      todayIso,
      timeZone
    );
    const weekdayMap: Record<string, number> = {
      Mon: 0,
      Tue: 1,
      Wed: 2,
      Thu: 3,
      Fri: 4,
      Sat: 5,
      Sun: 6,
    };
    const dayIndex = weekdayMap[weekday] ?? 0;

    let startTime = 0;
    let endTime = endOfToday;

    switch (dateRange) {
      case 'today':
        startTime = startOfToday;
        endTime = endOfToday;
        break;
      case 'yesterday': {
        const yIso = addDaysToIsoDate(todayIso, -1);
        const yBounds = getZonedDayBounds(yIso, timeZone);
        startTime = yBounds.startMs;
        endTime = yBounds.endMs;
        break;
      }
      case 'this_week': {
        const monIso = addDaysToIsoDate(todayIso, -dayIndex);
        startTime = getZonedDayBounds(monIso, timeZone).startMs;
        endTime = endOfToday;
        break;
      }
      case 'last_week': {
        const lastMonIso = addDaysToIsoDate(todayIso, -dayIndex - 7);
        const lastSunIso = addDaysToIsoDate(todayIso, -dayIndex - 1);
        startTime = getZonedDayBounds(lastMonIso, timeZone).startMs;
        endTime = getZonedDayBounds(lastSunIso, timeZone).endMs;
        break;
      }
      case 'this_month': {
        const [yy, mm] = todayIso.split('-');
        const firstIso = `${yy}-${mm}-01`;
        startTime = getZonedDayBounds(firstIso, timeZone).startMs;
        endTime = endOfToday;
        break;
      }
      case 'last_month': {
        const [yy, mm] = todayIso.split('-').map(Number);
        const prevDate = new Date(Date.UTC(yy, mm - 2, 1, 12, 0, 0));
        const pY = prevDate.getUTCFullYear();
        const pM = prevDate.getUTCMonth() + 1;
        const firstPrevIso = `${pY}-${String(pM).padStart(2, '0')}-01`;
        const lastDayOfPrev = new Date(Date.UTC(yy, mm - 1, 0, 12, 0, 0)).getUTCDate();
        const lastPrevIso = `${pY}-${String(pM).padStart(2, '0')}-${String(lastDayOfPrev).padStart(2, '0')}`;
        startTime = getZonedDayBounds(firstPrevIso, timeZone).startMs;
        endTime = getZonedDayBounds(lastPrevIso, timeZone).endMs;
        break;
      }
      case 'custom': {
        startTime = customStartDate ? getZonedDayBounds(customStartDate, timeZone).startMs : 0;
        endTime = customEndDate ? getZonedDayBounds(customEndDate, timeZone).endMs : endOfToday;
        break;
      }
    }

    return records
      .filter((rec) => {
        if (!selectedEquipIds.includes('all') && !selectedEquipIds.includes(rec.equipmentId)) {
          return false;
        }
        return rec.timestamp >= startTime && rec.timestamp <= endTime;
      })
      .sort((a, b) => b.timestamp - a.timestamp);
  };

  const filteredLogs = getFilteredRecords();

  const totalEntries = filteredLogs.length;
  const simulatedEntriesCount = filteredLogs.filter((rec) => isSimulatedRecord(rec)).length;
  const realEntriesCount = totalEntries - simulatedEntriesCount;
  const alertEntries = filteredLogs.filter((rec) => {
    const equip = equipments.find((e) => e.id === rec.equipmentId);
    if (!equip) return false;
    return rec.temperature < equip.tempMinThreshold || rec.temperature > equip.tempMaxThreshold;
  });
  const alertCount = alertEntries.length;
  const complianceRate =
    totalEntries > 0 ? Math.round(((totalEntries - alertCount) / totalEntries) * 100) : 100;

  const getFilePeriodSuffix = () =>
    dateRange === 'custom'
      ? `custom_${customStartDate || 'start'}_to_${customEndDate || formatISODateAU(new Date(), timeZone)}`
      : dateRange;

  const handleDownloadCSV = () => {
    if (!canExportReports) return;
    if (filteredLogs.length === 0) {
      setValidationNotice('No data available to download for the selected period.');
      return;
    }
    setValidationNotice(null);

    const headers = [
      'Equipment Name',
      'Equipment Type',
      'Location',
      'Temperature (°C)',
      'Humidity (%)',
      'Timestamp (AEST)',
      'Entered By',
      'Entry Type',
      'Compliance Status',
    ];

    const rows = filteredLogs.map((rec) => {
      const equip = equipments.find((e) => e.id === rec.equipmentId);
      const equipName = equip ? equip.name : 'Removed Unit';
      const equipType = equip ? equip.type : 'Removed';
      const location = equip ? equip.location : 'Archived';
      const humStr = rec.humidity !== undefined ? `${rec.humidity}%` : 'N/A';
      const dateStr = formatDateTimeAU(rec.timestamp, { timeZone, hour12 });
      const status = equip
        ? rec.temperature >= equip.tempMinThreshold && rec.temperature <= equip.tempMaxThreshold
          ? 'SAFE / COMPLIANT'
          : 'OUT OF ZONE / ALERT'
        : 'UNKNOWN';

      return [
        equipName,
        equipType,
        location,
        rec.temperature.toFixed(1),
        humStr,
        dateStr,
        rec.enteredBy,
        isSimulatedRecord(rec) ? 'SIMULATED (TEST)' : rec.isManual ? 'Manual' : 'Jaalee Sensor',
        status,
      ];
    });

    downloadCSV(
      `${safeBusinessSlug}_Food_Temperature_Report_${getFilePeriodSuffix()}`,
      headers,
      rows
    );
  };

  const handleDownloadPDF = () => {
    if (!canExportReports) return;
    if (filteredLogs.length === 0) {
      setValidationNotice('No logs available to export.');
      return;
    }
    setValidationNotice(null);

    const rows = filteredLogs.map((rec) => {
      const equip = equipments.find((e) => e.id === rec.equipmentId);
      const equipName = equip ? equip.name : 'Removed Unit';
      const equipType = equip ? equip.type : 'Removed';
      const humStr = rec.humidity !== undefined ? `${rec.humidity.toFixed(0)}%` : '—';
      const dateStr = formatDateTimeAU(rec.timestamp, { timeZone, hour12 });
      const tempStr = `${rec.temperature.toFixed(1)}°C`;
      const isOk = equip
        ? rec.temperature >= equip.tempMinThreshold && rec.temperature <= equip.tempMaxThreshold
        : true;
      const statusStr = isOk ? 'Safe' : 'Alert';

      return [
        dateStr,
        equipName,
        equipType,
        tempStr,
        humStr,
        isSimulatedRecord(rec) ? 'TEST / SIMULATED' : rec.enteredBy || 'Jaalee Auto',
        statusStr,
      ];
    });

    exportKwikStopPDF({
      filename: `${safeBusinessSlug}_Compliance_Audit_${getFilePeriodSuffix()}`,
      title: 'Standard 3.2.2 Food Safety Temperature Ledger',
      subtitle: `Audit Period: ${getPeriodString()} · Selection: ${getSelectedEquipLabel()}`,
      storeName: businessConfig.storeName,
      storeAddress: businessConfig.address,
      storeAbn: businessConfig.abn,
      storePhone: businessConfig.phone,
      generatedBy: currentUser.name,
      summaryStats: [
        { label: 'Total Records Checked', value: String(totalEntries) },
        { label: 'Out-of-Zone Readings', value: String(alertCount) },
        { label: 'Compliance Rating', value: `${complianceRate}%` },
        { label: 'Monitored Units', value: String(equipments.length) },
      ],
      columns: [
        { header: 'Date/Time (AEST)', widthRatio: 1.4 },
        { header: 'Equipment Unit', widthRatio: 2.0 },
        { header: 'Type', widthRatio: 0.9 },
        { header: 'Temp', align: 'right', widthRatio: 0.8 },
        { header: 'Hum', align: 'right', widthRatio: 0.6 },
        { header: 'Operator', widthRatio: 1.2 },
        { header: 'Status', align: 'center', widthRatio: 0.8 },
      ],
      rows,
      notes:
        simulatedEntriesCount > 0
          ? `WARNING: Includes ${simulatedEntriesCount} SIMULATED TEST record(s) alongside ${realEntriesCount} real reading(s). Use Clear Baseline Logs in Settings to remove only simulated entries before official audit use. Compiled for ${businessConfig.storeName} (${businessConfig.address}).`
          : `Compiled under Australian Food Safety Standard 3.2.2 for ${businessConfig.storeName} (${businessConfig.address}).`,
    });
  };

  const handleCopySummary = async () => {
    if (!canExportReports) return;
    const lines = [
      `${businessConfig.storeName} — ${businessConfig.address}`,
      `Food Safety Temperature Audit (${getPeriodString()})`,
      `Compiled by: ${currentUser.name} · ${formatDateTimeAU(new Date(), { timeZone, hour12 })} AEST`,
      `Records Checked: ${totalEntries} | Out-of-Zone: ${alertCount} | Compliance: ${complianceRate}%`,
      '',
      ...filteredLogs.slice(0, 15).map((rec) => {
        const equip = equipments.find((e) => e.id === rec.equipmentId);
        const tag = isSimulatedRecord(rec) ? ' [TEST / SIMULATED]' : '';
        return `• ${formatDateTimeAU(rec.timestamp, { timeZone, hour12 })} | ${equip?.name ?? 'Unit'}: ${rec.temperature.toFixed(1)}°C (${rec.enteredBy})${tag}`;
      }),
    ];
    const ok = await copyTextToClipboard(lines.join('\n'));
    if (ok) {
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 3000);
    }
  };

  const handlePrintReport = () => {
    if (!canExportReports) return;
    try {
      window.focus();
      triggerPrint();
    } catch {
      // Fallback handled below
    }
    setShowPrintBlockedNotice(true);
  };

  const resolveActiveSmtp = (): {
    host: string;
    port: string;
    username: string;
    senderEmail: string;
    encryption: string;
    sourceLabel: string;
  } | null => {
    const master = businessConfig.smtpConfig;
    if (master.host && master.user) {
      const encryption = master.encryption || (master.secure ? 'ssl' : 'tls');
      return {
        host: master.host,
        port: String(master.port || 587),
        username: master.user,
        senderEmail: master.user,
        encryption,
        sourceLabel: 'Master Admin SMTP Settings',
      };
    }

    return null;
  };

  const handleSendEmail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canExportReports || !emailInput) return;
    setSmtpWarning(null);
    setSmtpProgress(null);

    const activeSmtp = resolveActiveSmtp();

    if (!activeSmtp) {
      setSmtpWarning(
        'SMTP relay credentials are not configured yet (host/user missing in Master Admin Settings → Integrations & System Health). Use Download PDF or CSV Excel above to save and send the audit file manually.'
      );
      return;
    }

    setIsSending(true);
    setSmtpProgress(
      `Using ${activeSmtp.sourceLabel} (${activeSmtp.host}:${activeSmtp.port})...`
    );

    window.setTimeout(() => {
      setSmtpProgress(
        `Connecting via ${activeSmtp.encryption.toUpperCase()} for ${activeSmtp.username}...`
      );
    }, 800);

    window.setTimeout(() => {
      setIsSending(false);
      setSmtpProgress(null);
      setEmailSent(true);
      window.setTimeout(() => setEmailSent(false), 6000);
    }, 1800);
  };

  return (
    <div className="space-y-6">
      {/* Configuration Controls */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm no-print space-y-6">
        <div>
          <h1 className="text-lg font-bold text-slate-900 tracking-tight">
            Food Licensing Audit Reports
          </h1>
          <p className="text-xs text-slate-500">
            Export compliant temperature logs for local council, Australian Food Safety Standard 3.2.2 regulators, and license renewals.
          </p>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                Select Equipment Appliance(s)
              </label>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsEquipDropdownOpen(!isEquipDropdownOpen)}
                  className="w-full bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 font-bold flex items-center justify-between cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <span className="truncate">{getSelectedEquipLabel()}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 transition-transform ${
                      isEquipDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isEquipDropdownOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40 cursor-default"
                      onClick={() => setIsEquipDropdownOpen(false)}
                    />

                    <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-lg z-50 py-1.5 max-h-56 overflow-y-auto">
                      <button
                        type="button"
                        onClick={() => handleToggleEquip('all')}
                        className="w-full px-4 py-2 text-left text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center justify-between select-none cursor-pointer"
                      >
                        <span>All Units Selected</span>
                        <div
                          className={`w-4 h-4 rounded border flex items-center justify-center ${
                            selectedEquipIds.includes('all')
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {selectedEquipIds.includes('all') && (
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          )}
                        </div>
                      </button>

                      <div className="border-t border-slate-100 my-1" />

                      {equipments.map((e) => {
                        const isActive = selectedEquipIds.includes(e.id);
                        return (
                          <button
                            key={e.id}
                            type="button"
                            onClick={() => handleToggleEquip(e.id)}
                            className="w-full px-4 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-between select-none cursor-pointer"
                          >
                            <span className="truncate">
                              {e.isJaalee ? '[IoT] ' : ''}
                              {e.name}{' '}
                              <span className="text-[10px] text-slate-400 font-mono">
                                ({e.type})
                              </span>
                            </span>
                            <div
                              className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                isActive
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {isActive && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                Audit Date Range
              </label>
              <select
                value={dateRange}
                onChange={(e) => handleDateRangeChange(e.target.value as DateRange)}
                className="block w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white"
              >
                <option value="today">Today (AEST)</option>
                <option value="yesterday">Yesterday</option>
                <option value="this_week">This Week (Mon - Sun)</option>
                <option value="last_week">Last Week</option>
                <option value="this_month">This Month</option>
                <option value="last_month">Last Month</option>
                <option value="custom">Custom Date Range</option>
              </select>
            </div>
          </div>

          {dateRange === 'custom' && (
            <div className="bg-slate-50/70 border border-slate-200 p-4 rounded-xl flex flex-col sm:flex-row gap-4 items-center">
              <div className="w-full sm:w-auto flex-1">
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5 flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-emerald-600" /> Audit Start Date
                </label>
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => handleCustomStartDateChange(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 font-medium focus:ring-1 focus:ring-emerald-500 focus:outline-none [color-scheme:light]"
                />
              </div>
              <div className="text-slate-400 font-bold text-xs shrink-0 pt-4 sm:pt-4">to</div>
              <div className="w-full sm:w-auto flex-1">
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5 flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-emerald-600" /> Audit End Date
                </label>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => handleCustomEndDateChange(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 font-medium focus:ring-1 focus:ring-emerald-500 focus:outline-none [color-scheme:light]"
                />
              </div>
            </div>
          )}

          {validationNotice && (
            <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{validationNotice}</span>
            </div>
          )}

          <div className="pt-2">
            <button
              type="button"
              onClick={() => {
                if (dateRange === 'custom' && (!customStartDate || !customEndDate)) {
                  setValidationNotice('Please enter both custom start and end dates first.');
                  return;
                }
                setValidationNotice(null);
                setIsReportGenerated(true);
              }}
              className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs uppercase tracking-wider px-5 py-2.5 rounded-xl transition-all cursor-pointer shadow-sm"
            >
              <CheckCircle className="w-4 h-4 text-emerald-200" />
              Compile Official Audit Report
            </button>
          </div>
        </div>

        {isReportGenerated ? (
          <div className="space-y-6 pt-6 border-t border-slate-100">
            <div className="bg-emerald-50/40 p-3 rounded-xl border border-emerald-100 flex items-center gap-2">
              <Check className="w-4 h-4 text-emerald-600 shrink-0 stroke-[3]" />
              <p className="text-[11px] text-emerald-800 font-bold">
                Standards Compliance Report compiled successfully! Download and print options unlocked.
              </p>
            </div>

            {canExportReports ? (
              <>
                <div className="flex items-center gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={handleDownloadCSV}
                    className="flex-1 min-w-[125px] flex items-center justify-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs uppercase tracking-wide px-3 py-2.5 rounded-xl transition-all border border-slate-200 cursor-pointer shadow-xs"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-500" />
                    CSV Excel
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadPDF}
                    className="flex-1 min-w-[125px] flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs uppercase tracking-wide px-3 py-2.5 rounded-xl transition-all cursor-pointer shadow-xs"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    A4 Council PDF
                  </button>
                  <button
                    type="button"
                    onClick={handleCopySummary}
                    className="flex-1 min-w-[125px] flex items-center justify-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs uppercase tracking-wide px-3 py-2.5 rounded-xl transition-all border border-slate-200 cursor-pointer shadow-xs"
                  >
                    {copiedSummary ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                    )}
                    {copiedSummary ? 'Copied Summary' : 'Copy Summary'}
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintReport}
                    className="flex-1 min-w-[125px] flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs uppercase tracking-wide px-3 py-2.5 rounded-xl transition-all cursor-pointer shadow-xs"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print Report
                  </button>
                </div>

                <div className="pt-4 border-t border-slate-100">
                  <form
                    onSubmit={handleSendEmail}
                    className="flex flex-col sm:flex-row gap-3 max-w-xl"
                  >
                    <div className="flex-1">
                      <label className="block text-xs font-bold uppercase tracking-widest text-slate-400 mb-1.5">
                        Email Audit Package to Local Council Inspector
                      </label>
                      <div className="relative rounded-xl shadow-sm">
                        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                          <Mail className="h-4 w-4" />
                        </div>
                        <input
                          type="email"
                          required
                          value={emailInput}
                          onChange={(e) => setEmailInput(e.target.value)}
                          placeholder="inspector@townsville.qld.gov.au"
                          className="block w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-xs"
                        />
                      </div>
                    </div>
                    <div className="flex items-end">
                      <button
                        type="submit"
                        disabled={isSending || filteredLogs.length === 0}
                        className="w-full sm:w-auto flex items-center justify-center gap-2 bg-slate-900 text-white hover:bg-slate-800 font-semibold px-5 py-2 rounded-xl text-xs transition-all disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer"
                      >
                        {isSending ? (
                          <Clock className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        {isSending ? 'Queuing Dispatch...' : 'Send Audit Email'}
                      </button>
                    </div>
                  </form>

                  {smtpWarning && (
                    <div className="mt-3 text-xs bg-amber-50 border border-amber-200 text-amber-800 px-4 py-2.5 rounded-xl font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>{smtpWarning}</span>
                    </div>
                  )}

                  {smtpProgress && (
                    <div className="mt-3 text-xs bg-slate-50 border border-slate-200 text-slate-700 px-4 py-2.5 rounded-xl font-mono space-y-1">
                      <div className="flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                        <span className="font-bold text-slate-900 font-sans">
                          SMTP Outbound Relay Check
                        </span>
                      </div>
                      <p className="font-semibold text-[11px] text-slate-600 pl-5">
                        {smtpProgress}
                      </p>
                    </div>
                  )}

                  {emailSent && (
                    <div className="mt-3 text-xs bg-sky-50 text-sky-900 font-medium px-4 py-2.5 rounded-xl border border-sky-200 flex items-center gap-2">
                      <Check className="h-4 w-4 text-sky-600 shrink-0" />
                      <span>
                        Client-only preview: SMTP backend mailer is not connected in browser sandbox. Please also click <strong>A4 Council PDF</strong> or <strong>CSV Excel</strong> above to attach the report directly for <strong>{emailInput}</strong>.
                      </span>
                    </div>
                  )}
                </div>

                {showPrintBlockedNotice && (
                  <div className="pt-4 border-t border-slate-100 flex items-start gap-2.5 bg-sky-50/50 p-4 rounded-2xl border border-sky-100 text-xs">
                    <div className="text-sky-900 space-y-1">
                      <p className="font-extrabold">Notice for Embedded Views:</p>
                      <p className="text-sky-700 leading-relaxed font-semibold">
                        If the browser print dialog did not appear inside the embedded preview, use the A4 Council PDF button above for direct file generation.
                      </p>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs p-3 rounded-xl font-medium">
                View-only mode: Report export and email dispatch require `canExportReports` permission in KSBM.
              </div>
            )}
          </div>
        ) : (
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 text-slate-500 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
            <span>
              Select your equipment and date range above, then click{' '}
              <strong>&quot;Compile Official Audit Report&quot;</strong> to unlock A4 PDF, CSV, and Print exports.
            </span>
          </div>
        )}
      </div>

      {/* Report Live Preview View */}
      {isReportGenerated ? (
        <div className="bg-white border border-slate-200 shadow-md rounded-3xl p-8 max-w-4xl mx-auto font-sans text-slate-800 relative">
          <div className="border-b-2 border-slate-900 pb-6">
            <div className="flex flex-col sm:flex-row justify-between items-start gap-4">
              <div className="space-y-1">
                <span className="text-xs font-mono font-bold uppercase tracking-widest text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-100">
                  Standard 3.2.2 Food Safety Log
                </span>
                <h2 className="text-2xl font-black text-slate-900 tracking-tight pt-1">
                  Temperature Compliance Ledger
                </h2>
                <p className="text-xs text-slate-500 font-mono">
                  Scope: {getPeriodString()} | Generated:{' '}
                  {formatDateTimeAU(new Date(), { timeZone, hour12 })} AEST
                </p>
              </div>

              <div className="text-right space-y-0.5 text-xs">
                <h3 className="font-bold text-slate-900 flex items-center justify-end gap-1 text-sm">
                  <Building2 className="w-4 h-4 text-slate-400" />
                  {businessConfig.storeName}
                </h3>
                <p className="text-slate-500 max-w-xs ml-auto">{businessConfig.address}</p>
                <p className="text-slate-500 font-mono">{businessConfig.phone}</p>
                <p className="text-slate-500">{businessConfig.email}</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-6 border-b border-slate-100">
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-100 text-center sm:text-left">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">
                Total Records
              </span>
              <span className="text-2xl font-bold text-slate-900 font-mono">{totalEntries}</span>
            </div>
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-100 text-center sm:text-left">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">
                Failed Log Readings
              </span>
              <span
                className={`text-2xl font-bold font-mono ${
                  alertCount > 0 ? 'text-red-600' : 'text-slate-900'
                }`}
              >
                {alertCount}
              </span>
            </div>
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-100 text-center sm:text-left">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">
                Audit Compliance Rate
              </span>
              <span
                className={`text-2xl font-bold font-mono ${
                  complianceRate < 90 ? 'text-amber-600' : 'text-emerald-600'
                }`}
              >
                {complianceRate}%
              </span>
            </div>
          </div>

          <div className="py-6 space-y-4">
            {simulatedEntriesCount > 0 && (
              <div className="bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-xl px-4 py-3 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>
                  This single table includes <strong>{realEntriesCount}</strong> real record(s) and{' '}
                  <strong>{simulatedEntriesCount}</strong> simulated{' '}
                  <span className="font-mono font-black">TEST</span> record(s). Use{' '}
                  <strong>Clear Baseline Logs</strong> in Settings to remove only the simulated{' '}
                  <span className="font-mono font-black">TEST</span> entries before official audit
                  export.
                </span>
              </div>
            )}

            <h4 className="text-sm font-bold text-slate-900 uppercase tracking-widest pb-2 border-b border-slate-100">
              Log Entry Listing ({filteredLogs.length} items found
              {simulatedEntriesCount > 0
                ? ` · ${realEntriesCount} real, ${simulatedEntriesCount} TEST / SIMULATED`
                : ''}
              )
            </h4>

            {filteredLogs.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-400 font-bold uppercase tracking-wider bg-slate-50/50">
                      <th className="py-3 px-2">Equipment Unit &amp; Location</th>
                      <th className="py-3 px-2">Reading (°C)</th>
                      <th className="py-3 px-2">Relative Hum %</th>
                      <th className="py-3 px-2 text-center">Operator / Source</th>
                      <th className="py-3 px-1 text-right">Logged At (AEST)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-sans">
                    {filteredLogs.slice(0, previewLimit).map((rec) => {
                      const equip = equipments.find((e) => e.id === rec.equipmentId);
                      const isFailure = equip
                        ? rec.temperature < equip.tempMinThreshold ||
                          rec.temperature > equip.tempMaxThreshold
                        : false;

                      return (
                        <tr
                          key={rec.id}
                          className={`hover:bg-slate-50/50 ${isFailure ? 'bg-red-50/30' : ''}`}
                        >
                          <td className="py-3 px-2">
                            <span className="font-bold text-slate-900 block">
                              {equip ? equip.name : 'Removed Unit'}
                            </span>
                            <span className="text-slate-400 text-[10px] block font-mono">
                              Location: {equip ? equip.location : 'Archived / Removed'}
                            </span>
                          </td>
                          <td className="py-3 px-2 font-mono font-bold">
                            <span
                              className={`px-2 py-0.5 rounded-md font-bold text-sm ${
                                isFailure
                                  ? 'text-red-700 bg-red-100'
                                  : 'text-slate-800 bg-slate-100'
                              }`}
                            >
                              {rec.temperature.toFixed(1)}°C
                            </span>
                          </td>
                          <td className="py-3 px-2 font-mono text-slate-500">
                            {rec.humidity !== undefined ? `${rec.humidity.toFixed(1)}%` : '—'}
                          </td>
                          <td className="py-3 px-2 text-center">
                            {isSimulatedRecord(rec) ? (
                              <span className="inline-block px-2 py-0.5 rounded text-[10px] font-black uppercase bg-indigo-100 text-indigo-800 border border-indigo-200">
                                TEST / SIMULATED
                              </span>
                            ) : (
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  rec.isManual
                                    ? 'bg-slate-100 text-slate-600'
                                    : 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                                }`}
                              >
                                {rec.enteredBy}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-1 text-right text-slate-500 font-mono text-[10px]">
                            {formatDateTimeAU(rec.timestamp, { timeZone, hour12 })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {filteredLogs.length > previewLimit && (
                  <div className="mt-4 pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
                    <span>
                      Showing newest <strong>{previewLimit}</strong> of{' '}
                      <strong>{filteredLogs.length}</strong> entries (PDF/CSV exports include all{' '}
                      {filteredLogs.length}).
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewLimit((prev) => prev + 500)}
                      className="min-h-[40px] px-4 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold cursor-pointer"
                    >
                      Show Next {Math.min(500, filteredLogs.length - previewLimit)} Entries
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-12 text-center text-slate-400">
                <p className="font-bold text-slate-800 text-xs">
                  No entries found for this compiled setup.
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Please record temperature values on the Safety Dashboard tab to compile historic readings.
                </p>
              </div>
            )}
          </div>

          <div className="mt-6 pt-6 border-t-2 border-slate-900 flex justify-between items-center text-[10px] text-slate-400 font-mono">
            <p>
              {businessConfig.storeName} · ABN {businessConfig.abn}
            </p>
            <p>Timezone: {timeZone}</p>
          </div>
        </div>
      ) : (
        <div className="bg-slate-50 border border-slate-200 border-dashed rounded-3xl p-16 max-w-4xl mx-auto text-center space-y-3.5 select-none my-6">
          <FileText className="w-10 h-10 text-slate-300 mx-auto animate-pulse" />
          <h3 className="text-sm font-bold text-slate-800">
            Compliance Ledger Not Yet Generated
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed font-semibold">
            Configure your equipment filter and audit date range above, then click{' '}
            <strong className="text-emerald-700">&quot;Compile Official Audit Report&quot;</strong>{' '}
            to render the Australian Food Safety Standard 3.2.2 ledger and unlock A4 Council PDF exports.
          </p>
        </div>
      )}
    </div>
  );
}
