import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  EyeOff,
  Printer,
  RotateCcw,
  Share2,
  ShieldAlert,
  SlidersHorizontal,
  UserCheck,
} from 'lucide-react';
import { copyTextToClipboard } from '../../../shared/exportUtils';
import type { BusinessConfig, StaffProfile } from '../../../types';
import type { ATMTransaction, CycleCountTransaction } from '../types';
import {
  calculateCashTotal,
  calculateCombinedCashBreakdown,
  calculateRejectBinTotal,
  formatCurrencyAUD,
  formatVarianceNoteText,
  sanitizeNoteCount,
} from '../utils/denominations';
import { formatDateTimeAU, formatTransactionShareText } from '../utils/storage';
import { AtmReconciliationSlipModal } from './AtmReconciliationSlipModal';
import { AudNoteBadge } from './AudNoteBadge';

interface CycleCountViewProps {
  currentUser: StaffProfile;
  businessConfig: BusinessConfig;
  canApproveAdjustment: boolean;
  transactions: ATMTransaction[];
  onSubmitCycleCount: (data: {
    staffName: string;
    mainCassette20: number;
    mainCassette50: number;
    rejectBin20: number;
    rejectBin50: number;
    reference: string;
  }) => CycleCountTransaction;
  onAdjustToPhysical: (data: {
    cycleCountId: string;
    supervisorName: string;
    reason: string;
  }) => void;
}

export const CycleCountView: React.FC<CycleCountViewProps> = ({
  currentUser,
  businessConfig,
  canApproveAdjustment,
  transactions,
  onSubmitCycleCount,
  onAdjustToPhysical,
}) => {
  const [main20Input, setMain20Input] = useState<string>('');
  const [main50Input, setMain50Input] = useState<string>('');
  const [reject20Input, setReject20Input] = useState<string>('0');
  const [reject50Input, setReject50Input] = useState<string>('0');
  const [reference, setReference] = useState<string>('');
  const [formError, setFormError] = useState<string>('');

  const [submittedAudit, setSubmittedAudit] = useState<CycleCountTransaction | null>(null);
  const [showAdjustForm, setShowAdjustForm] = useState<boolean>(false);
  const [adjustReason, setAdjustReason] = useState<string>('');
  const [adjustError, setAdjustError] = useState<string>('');
  const [copiedSummary, setCopiedSummary] = useState<boolean>(false);
  const [showSlipModal, setShowSlipModal] = useState<boolean>(false);

  const main20 = sanitizeNoteCount(main20Input);
  const main50 = sanitizeNoteCount(main50Input);
  const reject20 = sanitizeNoteCount(reject20Input);
  const reject50 = sanitizeNoteCount(reject50Input);

  const countBreakdown = calculateCombinedCashBreakdown(main20, main50, reject20, reject50);
  const mainCassetteTotal = countBreakdown.mainCassetteTotal;
  const rejectBinTotal = countBreakdown.rejectBinTotal;
  const physical20 = countBreakdown.combinedNotes20;
  const physical50 = countBreakdown.combinedNotes50;
  const physicalTotal = countBreakdown.combinedTotal;

  const handleSubmitAudit = (e: React.FormEvent) => {
    e.preventDefault();
    if (main20Input.trim() === '' || main50Input.trim() === '') {
      setFormError('Enter both Main Cassette $20 and $50 note counts (enter 0 if empty).');
      return;
    }

    const result = onSubmitCycleCount({
      staffName: currentUser.name,
      mainCassette20: main20,
      mainCassette50: main50,
      rejectBin20: reject20,
      rejectBin50: reject50,
      reference: reference.trim(),
    });

    setSubmittedAudit(result);
    setShowAdjustForm(false);
    setAdjustReason('');
    setAdjustError('');
    setFormError('');
  };

  const handleStartNewAudit = () => {
    setSubmittedAudit(null);
    setMain20Input('');
    setMain50Input('');
    setReject20Input('0');
    setReject50Input('0');
    setReference('');
    setShowAdjustForm(false);
    setAdjustReason('');
    setAdjustError('');
    setFormError('');
  };

  const handleConfirmAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!submittedAudit || !canApproveAdjustment) return;
    if (adjustReason.trim().length < 5) {
      setAdjustError('Enter a clear supervisor reason note (minimum 5 characters).');
      return;
    }

    onAdjustToPhysical({
      cycleCountId: submittedAudit.id,
      supervisorName: currentUser.name,
      reason: adjustReason.trim(),
    });

    setSubmittedAudit({
      ...submittedAudit,
      adjusted: true,
      adjustedBy: currentUser.name,
      adjustmentReason: adjustReason.trim(),
      adjustedAt: new Date().toISOString(),
    });
    setShowAdjustForm(false);
    setAdjustError('');
  };

  const handleShareOrCopyAudit = async (audit: CycleCountTransaction, useNativeShare: boolean) => {
    const summary = formatTransactionShareText(audit);
    if (useNativeShare && typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'Kwik Stop ATM Cycle Count',
          text: summary,
        });
        return;
      } catch {
        // User cancelled or share unsupported, fall back to clipboard
      }
    }
    const copied = await copyTextToClipboard(summary);
    if (copied) {
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    }
  };

  const entriesSincePreviousCycleCount = (() => {
    if (!submittedAudit) return [];
    const currentIndex = transactions.findIndex((tx) => tx.id === submittedAudit.id);
    const sliceAfterCurrent = currentIndex >= 0 ? transactions.slice(currentIndex + 1) : transactions;
    const prevAuditIndex = sliceAfterCurrent.findIndex((tx) => tx.type === 'cycle_count');
    const windowEntries =
      prevAuditIndex >= 0 ? sliceAfterCurrent.slice(0, prevAuditIndex) : sliceAfterCurrent;

    return windowEntries.filter((tx) => tx.type === 'feed' || tx.type === 'withdrawal');
  })();

  const liveAuditRecord =
    submittedAudit
      ? (transactions.find((t): t is CycleCountTransaction => t.id === submittedAudit.id) ??
        submittedAudit)
      : null;

  return (
    <div className="max-w-4xl mx-auto space-y-4 sm:space-y-6">
      {!liveAuditRecord ? (
        <form
          onSubmit={handleSubmitAudit}
          className="bg-white border border-slate-200 rounded-xl p-4 sm:p-7 space-y-4 sm:space-y-5"
        >
          {/* Blind Audit Notice */}
          <div className="bg-slate-100 border border-slate-200 rounded-xl p-3 sm:p-4 flex items-start gap-2.5 sm:gap-3">
            <EyeOff className="w-4 h-4 sm:w-5 sm:h-5 text-slate-700 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs sm:text-sm font-bold text-slate-900">Blind Physical Audit Mode</p>
              <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
                Expected balances stay hidden until you verify and submit your physical count.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-5">
            <div className="min-w-0">
              <span className="block text-xs sm:text-sm font-semibold text-slate-900 mb-1.5 truncate">
                Counted By (Signed-in Operator)
              </span>
              <div className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-900 text-xs sm:text-sm font-semibold flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                <span className="truncate">{currentUser.name}</span>
                <span className="ml-auto text-[11px] font-medium text-slate-500 shrink-0">
                  {currentUser.role}
                </span>
              </div>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="ksbm-cc-ref"
                className="block text-xs sm:text-sm font-semibold text-slate-900 mb-1.5 truncate"
              >
                Audit Note <span className="font-normal text-slate-500">(Opt.)</span>
              </label>
              <input
                id="ksbm-cc-ref"
                type="text"
                placeholder="e.g., Spot check"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="w-full min-h-[44px] px-2.5 sm:px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
              />
            </div>
          </div>

          {/* Main Cassette & Reject Bin Sections */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
            {/* Main Cassette Section */}
            <div className="border border-slate-200 rounded-xl p-3.5 sm:p-5 bg-white shadow-xs space-y-3.5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div>
                  <h2 className="text-xs sm:text-sm font-bold text-slate-900">
                    Main Cassette Physical Notes
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Dispenser cassettes inside the ATM
                  </p>
                </div>
                <span className="text-sm sm:text-base font-extrabold font-mono tabular-nums text-slate-900 shrink-0">
                  {formatCurrencyAUD(mainCassetteTotal)}
                </span>
              </div>

              <div className="space-y-3">
                {/* Main $20 */}
                <div className="border border-[#D84A38]/30 rounded-xl p-3 sm:p-3.5 bg-[#FFF7F5] space-y-2.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="ksbm-cc-main-20"
                      className="flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-900 min-w-0"
                    >
                      <AudNoteBadge denomination={20} size="md" />
                      <span className="truncate">Main $20 Notes</span>
                    </label>
                    <span className="text-xs sm:text-sm font-extrabold font-mono tabular-nums text-[#B63525] shrink-0">
                      {formatCurrencyAUD(main20 * 20)}
                    </span>
                  </div>
                  <input
                    id="ksbm-cc-main-20"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    required
                    placeholder="0"
                    value={main20Input}
                    onChange={(e) => {
                      setMain20Input(e.target.value);
                      setFormError('');
                    }}
                    className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-[#D84A38]/50 bg-white text-slate-900 text-xl font-bold font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D84A38] focus:border-[#D84A38]"
                  />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {[5, 10, 25, 50].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => {
                          setMain20Input(String(main20 + amt));
                          setFormError('');
                        }}
                        className="min-h-[48px] px-2 py-1.5 rounded-lg border border-[#D84A38]/35 bg-white hover:bg-[#FDECE8] text-xs font-bold font-mono tabular-nums text-[#8F2619] transition-colors flex items-center justify-center gap-1.5"
                      >
                        <AudNoteBadge denomination={20} size="xs" />
                        <span>+{amt}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Main $50 */}
                <div className="border border-[#D99B00]/40 rounded-xl p-3 sm:p-3.5 bg-[#FFFDF2] space-y-2.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="ksbm-cc-main-50"
                      className="flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-900 min-w-0"
                    >
                      <AudNoteBadge denomination={50} size="md" />
                      <span className="truncate">Main $50 Notes</span>
                    </label>
                    <span className="text-xs sm:text-sm font-extrabold font-mono tabular-nums text-[#8C6200] shrink-0">
                      {formatCurrencyAUD(main50 * 50)}
                    </span>
                  </div>
                  <input
                    id="ksbm-cc-main-50"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    required
                    placeholder="0"
                    value={main50Input}
                    onChange={(e) => {
                      setMain50Input(e.target.value);
                      setFormError('');
                    }}
                    className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-[#D99B00]/60 bg-white text-slate-900 text-xl font-bold font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D99B00] focus:border-[#D99B00]"
                  />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {[5, 10, 25, 50].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => {
                          setMain50Input(String(main50 + amt));
                          setFormError('');
                        }}
                        className="min-h-[48px] px-2 py-1.5 rounded-lg border border-[#D99B00]/45 bg-white hover:bg-[#FEF6D8] text-xs font-bold font-mono tabular-nums text-[#5C4100] transition-colors flex items-center justify-center gap-1.5"
                      >
                        <AudNoteBadge denomination={50} size="xs" />
                        <span>+{amt}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs">
                <span className="font-semibold text-slate-700 flex items-center gap-2">
                  <span>Main Cassette Total ($)</span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-500 font-normal">
                    <AudNoteBadge denomination={20} size="xs" />
                    {main20}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-500 font-normal">
                    <AudNoteBadge denomination={50} size="xs" />
                    {main50}
                  </span>
                </span>
                <span className="text-sm font-extrabold font-mono tabular-nums text-slate-900">
                  {formatCurrencyAUD(mainCassetteTotal)}
                </span>
              </div>
            </div>

            {/* Reject Bin (Divert Cassette) Section */}
            <div className="border-2 border-dashed border-amber-400/80 rounded-xl p-3.5 sm:p-5 bg-amber-50/55 space-y-3.5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-amber-200">
                <div>
                  <h2 className="text-xs sm:text-sm font-bold text-slate-900">
                    Reject Bin (Divert Cassette)
                  </h2>
                  <p className="text-[11px] text-amber-900/90">
                    Rejected / diverted notes — kept separate from main cassettes
                  </p>
                </div>
                <span className="text-sm sm:text-base font-extrabold font-mono tabular-nums text-amber-950 shrink-0">
                  {formatCurrencyAUD(rejectBinTotal)}
                </span>
              </div>

              <div className="space-y-3">
                {/* Reject $20 */}
                <div className="border border-[#D84A38]/35 rounded-xl p-3 sm:p-3.5 bg-white space-y-2.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="ksbm-cc-rej-20"
                      className="flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-900 min-w-0"
                    >
                      <AudNoteBadge denomination={20} size="md" />
                      <span className="truncate">Reject Bin $20 Notes</span>
                    </label>
                    <span className="text-xs sm:text-sm font-extrabold font-mono tabular-nums text-[#B63525] shrink-0">
                      {formatCurrencyAUD(reject20 * 20)}
                    </span>
                  </div>
                  <input
                    id="ksbm-cc-rej-20"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    value={reject20Input}
                    onChange={(e) => setReject20Input(e.target.value)}
                    className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-[#D84A38]/50 bg-white text-slate-900 text-xl font-bold font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D84A38] focus:border-[#D84A38]"
                  />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {[1, 2, 5, 10].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setReject20Input(String(reject20 + amt))}
                        className="min-h-[48px] px-2 py-1.5 rounded-lg border border-[#D84A38]/35 bg-[#FFF7F5] hover:bg-[#FDECE8] text-xs font-bold font-mono tabular-nums text-[#8F2619] transition-colors flex items-center justify-center gap-1.5"
                      >
                        <AudNoteBadge denomination={20} size="xs" />
                        <span>+{amt}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Reject $50 */}
                <div className="border border-[#D99B00]/45 rounded-xl p-3 sm:p-3.5 bg-white space-y-2.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="ksbm-cc-rej-50"
                      className="flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-900 min-w-0"
                    >
                      <AudNoteBadge denomination={50} size="md" />
                      <span className="truncate">Reject Bin $50 Notes</span>
                    </label>
                    <span className="text-xs sm:text-sm font-extrabold font-mono tabular-nums text-[#8C6200] shrink-0">
                      {formatCurrencyAUD(reject50 * 50)}
                    </span>
                  </div>
                  <input
                    id="ksbm-cc-rej-50"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    value={reject50Input}
                    onChange={(e) => setReject50Input(e.target.value)}
                    className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-[#D99B00]/60 bg-white text-slate-900 text-xl font-bold font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D99B00] focus:border-[#D99B00]"
                  />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {[1, 2, 5, 10].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setReject50Input(String(reject50 + amt))}
                        className="min-h-[48px] px-2 py-1.5 rounded-lg border border-[#D99B00]/45 bg-[#FFFDF2] hover:bg-[#FEF6D8] text-xs font-bold font-mono tabular-nums text-[#5C4100] transition-colors flex items-center justify-center gap-1.5"
                      >
                        <AudNoteBadge denomination={50} size="xs" />
                        <span>+{amt}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-amber-200/90 text-xs">
                <span className="font-semibold text-amber-950 flex items-center gap-2">
                  <span>Reject Bin Total ($)</span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-900/80 font-normal">
                    <AudNoteBadge denomination={20} size="xs" />
                    {reject20}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-900/80 font-normal">
                    <AudNoteBadge denomination={50} size="xs" />
                    {reject50}
                  </span>
                </span>
                <span className="text-sm font-extrabold font-mono tabular-nums text-amber-950">
                  {formatCurrencyAUD(rejectBinTotal)}
                </span>
              </div>
            </div>
          </div>

          {/* Counted Physical Total Summary Card */}
          <div className="border border-slate-200 rounded-xl p-4 sm:p-5 bg-slate-900 text-white space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-4">
              <div>
                <p className="text-[11px] sm:text-xs text-slate-300">Main Cassette Total</p>
                <p className="text-lg font-bold font-mono tabular-nums text-white mt-0.5">
                  {formatCurrencyAUD(mainCassetteTotal)}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px] font-mono tabular-nums text-slate-300">
                  <span className="inline-flex items-center gap-1">
                    <AudNoteBadge denomination={20} size="xs" />
                    {main20}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <AudNoteBadge denomination={50} size="xs" />
                    {main50}
                  </span>
                </div>
              </div>
              <div>
                <p className="text-[11px] sm:text-xs text-amber-200">Reject Bin Total</p>
                <p className="text-lg font-bold font-mono tabular-nums text-amber-300 mt-0.5">
                  {formatCurrencyAUD(rejectBinTotal)}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px] font-mono tabular-nums text-slate-300">
                  <span className="inline-flex items-center gap-1">
                    <AudNoteBadge denomination={20} size="xs" />
                    {reject20}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <AudNoteBadge denomination={50} size="xs" />
                    {reject50}
                  </span>
                </div>
              </div>
              <div className="sm:text-right pt-3 sm:pt-0 border-t sm:border-t-0 border-slate-700 flex items-center justify-between sm:block">
                <div>
                  <p className="text-[11px] sm:text-xs text-emerald-300 font-semibold">
                    Combined Total Cash
                  </p>
                  <div className="mt-1 flex flex-wrap items-center sm:justify-end gap-2.5 text-[11px] font-mono tabular-nums text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <AudNoteBadge denomination={20} size="xs" />
                      {physical20}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <AudNoteBadge denomination={50} size="xs" />
                      {physical50}
                    </span>
                  </div>
                </div>
                <p className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-emerald-400 sm:mt-0.5">
                  {formatCurrencyAUD(physicalTotal)}
                </p>
              </div>
            </div>
          </div>

          {formError && (
            <p
              role="alert"
              className="text-xs sm:text-sm font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
            >
              {formError}
            </p>
          )}

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              className="w-full sm:w-auto min-h-[48px] px-6 py-2.5 rounded-lg bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <ClipboardCheck className="w-4 h-4 shrink-0" />
              <span>Verify &amp; Submit Count</span>
            </button>
          </div>
        </form>
      ) : (
        /* Post-Submission Comparison Panel */
        <div className="space-y-4 sm:space-y-6">
          {liveAuditRecord.varianceTotal === 0 &&
          liveAuditRecord.varianceNotes20 === 0 &&
          liveAuditRecord.varianceNotes50 === 0 ? (
            <div
              role="status"
              className="bg-emerald-50 border border-emerald-300 rounded-xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4"
            >
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 sm:w-6 sm:h-6 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm sm:text-base font-extrabold text-emerald-950">
                    EXACT MATCH — Cash Balanced
                  </h2>
                  <p className="text-xs sm:text-sm text-emerald-900 mt-1">
                    Physical count of{' '}
                    <span className="font-mono font-bold tabular-nums">
                      {formatCurrencyAUD(liveAuditRecord.physicalTotal)}
                    </span>{' '}
                    matches expected ATM balance across all $20 and $50 notes.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowSlipModal(true)}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-emerald-400 bg-white text-emerald-950 text-xs font-bold hover:bg-emerald-100 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print EOD Slip</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleShareOrCopyAudit(liveAuditRecord, false);
                  }}
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-emerald-300 bg-white text-emerald-900 text-xs font-semibold hover:bg-emerald-100 flex items-center gap-1.5 whitespace-nowrap"
                >
                  {copiedSummary ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedSummary ? 'Copied' : 'Copy Summary'}</span>
                </button>
                {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleShareOrCopyAudit(liveAuditRecord, true);
                    }}
                    className="min-h-[44px] px-3 py-2 rounded-lg border border-emerald-300 bg-white text-emerald-900 text-xs font-semibold hover:bg-emerald-100 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Share</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleStartNewAudit}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg bg-emerald-800 text-white text-xs font-semibold hover:bg-emerald-900 transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>New Count</span>
                </button>
              </div>
            </div>
          ) : (
            <div
              role="alert"
              className="bg-red-50 border border-red-300 rounded-xl p-4 sm:p-6 space-y-3.5"
            >
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 sm:w-6 sm:h-6 text-red-700 shrink-0 mt-0.5" />
                  <div>
                    <h2 className="text-sm sm:text-base font-extrabold text-red-950">
                      {liveAuditRecord.varianceTotal === 0
                        ? 'DENOMINATION MIX VARIANCE DETECTED'
                        : 'DISCREPANCY DETECTED'}
                    </h2>
                    <p className="text-xs sm:text-sm font-semibold text-red-900 mt-1 font-mono tabular-nums">
                      Total Variance: {liveAuditRecord.varianceTotal >= 0 ? '+' : ''}
                      {formatCurrencyAUD(liveAuditRecord.varianceTotal)}
                    </p>
                    <ul className="mt-1.5 space-y-0.5 text-xs sm:text-sm text-red-900 font-mono tabular-nums">
                      {formatVarianceNoteText(
                        liveAuditRecord.varianceNotes20,
                        liveAuditRecord.varianceNotes50
                      ).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 self-start">
                  <button
                    type="button"
                    onClick={() => setShowSlipModal(true)}
                    className="min-h-[44px] px-3.5 py-2 rounded-lg border border-red-400 bg-white text-red-950 text-xs font-bold hover:bg-red-100 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print EOD Slip</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleShareOrCopyAudit(liveAuditRecord, false);
                    }}
                    className="min-h-[44px] px-3 py-2 rounded-lg border border-red-300 bg-white text-red-900 text-xs font-semibold hover:bg-red-100 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {copiedSummary ? (
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedSummary ? 'Copied' : 'Copy Summary'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleStartNewAudit}
                    className="min-h-[44px] px-3.5 py-2 rounded-lg border border-red-300 bg-white text-red-900 text-xs font-semibold hover:bg-red-100 transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>New Count</span>
                  </button>
                </div>
              </div>

              {liveAuditRecord.adjusted ? (
                <div className="bg-white border border-red-200 rounded-lg p-3.5 text-xs sm:text-sm text-slate-900">
                  <p className="font-bold text-emerald-800">
                    Expected Balance Adjusted to Physical Count
                  </p>
                  <p className="text-xs text-slate-600 mt-1">
                    Authorised by {liveAuditRecord.adjustedBy} · Reason:{' '}
                    {liveAuditRecord.adjustmentReason}
                  </p>
                </div>
              ) : canApproveAdjustment ? (
                !showAdjustForm && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowAdjustForm(true)}
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-red-700 text-white text-xs sm:text-sm font-bold hover:bg-red-800 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <SlidersHorizontal className="w-4 h-4" />
                      <span>Adjust Expected Balance to Physical Count</span>
                    </button>
                  </div>
                )
              ) : (
                <p className="text-xs font-semibold text-red-900 bg-white/80 border border-red-200 rounded-lg px-3 py-2">
                  Supervisor approval permission (<code className="font-mono">canApproveAdjustments</code>) is required in Staff Permissions to reconcile expected balance to this physical count.
                </p>
              )}

              {showAdjustForm && canApproveAdjustment && !liveAuditRecord.adjusted && (
                <form
                  onSubmit={handleConfirmAdjustment}
                  className="bg-white border border-red-200 rounded-xl p-4 space-y-3.5"
                >
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                    Supervisor Balance Adjustment Authorisation
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <span className="block text-xs font-semibold text-slate-700 mb-1">
                        Authorising Supervisor
                      </span>
                      <div className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-sm font-semibold text-slate-900 flex items-center gap-2">
                        <UserCheck className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                        <span className="truncate">{currentUser.name}</span>
                        <span className="ml-auto text-xs font-medium text-slate-500 shrink-0">
                          {currentUser.role}
                        </span>
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="ksbm-adj-reason"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Mandatory Supervisor Reason Note <span className="text-red-600">*</span>
                      </label>
                      <input
                        id="ksbm-adj-reason"
                        type="text"
                        required
                        placeholder="e.g., Unlogged Tuesday EOD receipt"
                        value={adjustReason}
                        onChange={(e) => {
                          setAdjustReason(e.target.value);
                          setAdjustError('');
                        }}
                        className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-600"
                      />
                    </div>
                  </div>
                  {adjustError && (
                    <p className="text-xs font-semibold text-red-700">{adjustError}</p>
                  )}
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAdjustForm(false)}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-red-700 text-white text-xs sm:text-sm font-bold hover:bg-red-800"
                    >
                      Confirm Adjustment &amp; Sync
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Detailed Comparison Table & Settlement Breakdown */}
          {(() => {
            const auditMainTotal = calculateCashTotal(
              liveAuditRecord.mainCassette20,
              liveAuditRecord.mainCassette50
            );
            const auditReject20 = sanitizeNoteCount(liveAuditRecord.rejectBin20);
            const auditReject50 = sanitizeNoteCount(liveAuditRecord.rejectBin50);
            const auditRejectTotal =
              typeof liveAuditRecord.rejectBinTotal === 'number'
                ? liveAuditRecord.rejectBinTotal
                : calculateRejectBinTotal(auditReject20, auditReject50);

            return (
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-200">
                  <h3 className="text-sm sm:text-base font-bold text-slate-900">
                    Audit Comparison: Expected vs. Physical
                  </h3>
                  <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
                    {liveAuditRecord.id} · {formatDateTimeAU(liveAuditRecord.timestamp)} ·{' '}
                    {liveAuditRecord.staffName}
                  </p>
                </div>

                {/* Main Cassette / Reject Bin / Combined Total Breakdown */}
                <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/70">
                  <div className="px-4 py-3 sm:px-6">
                    <p className="text-[11px] font-semibold text-slate-500">Main Cassette Total</p>
                    <p className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {formatCurrencyAUD(auditMainTotal)}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px] font-mono tabular-nums text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <AudNoteBadge denomination={20} size="xs" />
                        {liveAuditRecord.mainCassette20}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <AudNoteBadge denomination={50} size="xs" />
                        {liveAuditRecord.mainCassette50}
                      </span>
                    </div>
                  </div>
                  <div className="px-4 py-3 sm:px-6 bg-amber-50/50">
                    <p className="text-[11px] font-semibold text-amber-800">
                      Reject Bin Total (Divert Cassette)
                    </p>
                    <p className="text-base sm:text-lg font-bold font-mono tabular-nums text-amber-950 mt-0.5">
                      {formatCurrencyAUD(auditRejectTotal)}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px] font-mono tabular-nums text-amber-900/90">
                      <span className="inline-flex items-center gap-1">
                        <AudNoteBadge denomination={20} size="xs" />
                        {auditReject20}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <AudNoteBadge denomination={50} size="xs" />
                        {auditReject50}
                      </span>
                    </div>
                  </div>
                  <div className="px-4 py-3 sm:px-6">
                    <p className="text-[11px] font-semibold text-emerald-800">Combined Total Cash</p>
                    <p className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {formatCurrencyAUD(liveAuditRecord.physicalTotal)}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px] font-mono tabular-nums text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <AudNoteBadge denomination={20} size="xs" />
                        {liveAuditRecord.physicalNotes20}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <AudNoteBadge denomination={50} size="xs" />
                        {liveAuditRecord.physicalNotes50}
                      </span>
                    </div>
                  </div>
                </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] sm:text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3 sm:px-6">Note</th>
                    <th className="py-2.5 px-2.5 sm:px-4 text-right">Expected</th>
                    <th className="py-2.5 px-2.5 sm:px-4 text-right">Physical</th>
                    <th className="py-2.5 px-3 sm:px-6 text-right">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                  <tr>
                    <td className="py-3 px-3 sm:px-6 font-semibold text-slate-900">
                      <span className="inline-flex items-center gap-2">
                        <AudNoteBadge denomination={20} size="sm" />
                        <span>$20 AUD</span>
                      </span>
                    </td>
                    <td className="py-3 px-2.5 sm:px-4 text-right font-mono tabular-nums text-slate-700">
                      {liveAuditRecord.expectedNotes20} (
                      {formatCurrencyAUD(liveAuditRecord.expectedNotes20 * 20)})
                    </td>
                    <td className="py-3 px-2.5 sm:px-4 text-right font-mono tabular-nums text-slate-900 font-semibold">
                      {liveAuditRecord.physicalNotes20} (
                      {formatCurrencyAUD(liveAuditRecord.physicalNotes20 * 20)})
                      <span className="block text-[10px] sm:text-xs font-normal text-slate-500">
                        {liveAuditRecord.mainCassette20}m + {auditReject20}r
                      </span>
                    </td>
                    <td
                      className={`py-3 px-3 sm:px-6 text-right font-mono tabular-nums font-bold ${
                        liveAuditRecord.varianceNotes20 === 0
                          ? 'text-emerald-700'
                          : 'text-red-700'
                      }`}
                    >
                      {liveAuditRecord.varianceNotes20 > 0 ? '+' : ''}
                      {liveAuditRecord.varianceNotes20} (
                      {liveAuditRecord.varianceNotes20 >= 0 ? '+' : ''}
                      {formatCurrencyAUD(liveAuditRecord.varianceNotes20 * 20)})
                    </td>
                  </tr>

                  <tr>
                    <td className="py-3 px-3 sm:px-6 font-semibold text-slate-900">
                      <span className="inline-flex items-center gap-2">
                        <AudNoteBadge denomination={50} size="sm" />
                        <span>$50 AUD</span>
                      </span>
                    </td>
                    <td className="py-3 px-2.5 sm:px-4 text-right font-mono tabular-nums text-slate-700">
                      {liveAuditRecord.expectedNotes50} (
                      {formatCurrencyAUD(liveAuditRecord.expectedNotes50 * 50)})
                    </td>
                    <td className="py-3 px-2.5 sm:px-4 text-right font-mono tabular-nums text-slate-900 font-semibold">
                      {liveAuditRecord.physicalNotes50} (
                      {formatCurrencyAUD(liveAuditRecord.physicalNotes50 * 50)})
                      <span className="block text-[10px] sm:text-xs font-normal text-slate-500">
                        {liveAuditRecord.mainCassette50}m + {auditReject50}r
                      </span>
                    </td>
                    <td
                      className={`py-3 px-3 sm:px-6 text-right font-mono tabular-nums font-bold ${
                        liveAuditRecord.varianceNotes50 === 0
                          ? 'text-emerald-700'
                          : 'text-red-700'
                      }`}
                    >
                      {liveAuditRecord.varianceNotes50 > 0 ? '+' : ''}
                      {liveAuditRecord.varianceNotes50} (
                      {liveAuditRecord.varianceNotes50 >= 0 ? '+' : ''}
                      {formatCurrencyAUD(liveAuditRecord.varianceNotes50 * 50)})
                    </td>
                  </tr>

                  <tr className="bg-slate-50 font-bold">
                    <td className="py-3 px-3 sm:px-6 text-slate-900">Total AUD</td>
                    <td className="py-3 px-2.5 sm:px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatCurrencyAUD(liveAuditRecord.expectedTotal)}
                    </td>
                    <td className="py-3 px-2.5 sm:px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatCurrencyAUD(liveAuditRecord.physicalTotal)}
                    </td>
                    <td
                      className={`py-3 px-3 sm:px-6 text-right font-mono tabular-nums ${
                        liveAuditRecord.varianceTotal === 0
                          ? 'text-emerald-700'
                          : 'text-red-700'
                      }`}
                    >
                      {liveAuditRecord.varianceTotal > 0 ? '+' : ''}
                      {formatCurrencyAUD(liveAuditRecord.varianceTotal)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
              </section>
            );
          })()}

          {/* Investigation Feed & Withdrawal Entries Since Last Cycle Count */}
          {(liveAuditRecord.varianceTotal !== 0 ||
            liveAuditRecord.varianceNotes20 !== 0 ||
            liveAuditRecord.varianceNotes50 !== 0) && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-200">
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Movements Since Previous Cycle Count
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
                  Review all Feed and Withdrawal entries since the prior audit
                </p>
              </div>

              {entriesSincePreviousCycleCount.length === 0 ? (
                <div className="p-4 sm:p-6 text-xs sm:text-sm text-slate-600">
                  No Feed or Withdrawal transactions were recorded between the previous cycle count
                  and this audit.
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {entriesSincePreviousCycleCount.map((tx) => (
                    <div
                      key={tx.id}
                      className="px-4 py-3 sm:px-6 sm:py-3.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                          {tx.type === 'feed' ? 'Cash Feed' : 'Daily Withdrawal'} · {tx.staffName}
                        </p>
                        <p className="text-[11px] sm:text-xs text-slate-600 font-mono tabular-nums mt-0.5 truncate">
                          {formatDateTimeAU(tx.timestamp)} · {tx.notes20}×$20 · {tx.notes50}×$50
                          {tx.reference ? ` · ${tx.reference}` : ''}
                        </p>
                      </div>
                      <p
                        className={`text-xs sm:text-sm font-bold font-mono tabular-nums shrink-0 ${
                          tx.type === 'feed' ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {tx.type === 'feed' ? '+' : '-'}
                        {formatCurrencyAUD(tx.totalAmount)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      <AtmReconciliationSlipModal
        audit={showSlipModal ? liveAuditRecord : null}
        businessConfig={businessConfig}
        generatedBy={currentUser.name}
        onClose={() => setShowSlipModal(false)}
      />
    </div>
  );
};
