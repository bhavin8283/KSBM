import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, FileText, Printer, ShieldAlert, X } from 'lucide-react';
import type { BusinessConfig } from '../../../types';
import type { CycleCountTransaction } from '../types';
import {
  calculateCashTotal,
  calculateRejectBinTotal,
  formatCurrencyAUD,
  sanitizeNoteCount,
} from '../utils/denominations';
import { exportAtmReconciliationSlipPDF, formatDateTimeAU } from '../utils/storage';
import { AudNoteBadge } from './AudNoteBadge';

interface AtmReconciliationSlipModalProps {
  audit: CycleCountTransaction | null;
  businessConfig: BusinessConfig;
  generatedBy: string;
  onClose: () => void;
}

export const AtmReconciliationSlipModal: React.FC<AtmReconciliationSlipModalProps> = ({
  audit,
  businessConfig,
  generatedBy,
  onClose,
}) => {
  useEffect(() => {
    if (!audit) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [audit, onClose]);

  useEffect(() => {
    return () => {
      document.body.classList.remove('atm-printing');
    };
  }, []);

  if (!audit) return null;

  const mainTotal = calculateCashTotal(audit.mainCassette20, audit.mainCassette50);
  const reject20 = sanitizeNoteCount(audit.rejectBin20);
  const reject50 = sanitizeNoteCount(audit.rejectBin50);
  const rejectTotal =
    typeof audit.rejectBinTotal === 'number'
      ? audit.rejectBinTotal
      : calculateRejectBinTotal(reject20, reject50);
  const isMatched =
    audit.varianceTotal === 0 && audit.varianceNotes20 === 0 && audit.varianceNotes50 === 0;

  const handlePrint = () => {
    document.body.classList.add('atm-printing');
    const cleanup = () => {
      document.body.classList.remove('atm-printing');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.setTimeout(() => {
      window.print();
      window.setTimeout(cleanup, 1000);
    }, 60);
  };

  const handleDownloadPdf = () => {
    exportAtmReconciliationSlipPDF(audit, businessConfig, generatedBy);
  };

  const slipContent = (
    <div className="bg-white text-slate-900 font-sans text-xs sm:text-sm space-y-4">
      <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
            ATM EOD Reconciliation Slip
          </h2>
          <p className="text-xs font-semibold text-slate-700 mt-0.5">{businessConfig.storeName}</p>
          <p className="text-[11px] text-slate-600">{businessConfig.address}</p>
          {(businessConfig.abn || businessConfig.phone) && (
            <p className="text-[11px] text-slate-500 font-mono">
              {businessConfig.abn ? `ABN ${businessConfig.abn}` : ''}
              {businessConfig.abn && businessConfig.phone ? ' · ' : ''}
              {businessConfig.phone ? `Tel ${businessConfig.phone}` : ''}
            </p>
          )}
        </div>
        <div className="text-right font-mono tabular-nums shrink-0">
          <p className="text-xs font-bold text-slate-900">{audit.id}</p>
          <p className="text-[11px] text-slate-600">{formatDateTimeAU(audit.timestamp)}</p>
          <p className="text-[11px] text-slate-600 mt-0.5">By: {audit.staffName}</p>
        </div>
      </div>

      <div
        className={`rounded-lg border px-3 py-2 flex items-center gap-2 text-xs font-bold ${
          isMatched
            ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
            : 'bg-red-50 border-red-300 text-red-900'
        }`}
      >
        {isMatched ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
        ) : (
          <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
        )}
        <span>
          {isMatched
            ? 'EXACT MATCH — Cash Balanced'
            : `DISCREPANCY DETECTED — Variance ${audit.varianceTotal >= 0 ? '+' : ''}${formatCurrencyAUD(audit.varianceTotal)}`}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="border border-slate-200 rounded-lg p-3 space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Main Cassette
          </p>
          <div className="flex items-center justify-between text-xs font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <AudNoteBadge denomination={20} size="xs" />
              <span>{audit.mainCassette20} × $20</span>
            </span>
            <span>{formatCurrencyAUD(audit.mainCassette20 * 20)}</span>
          </div>
          <div className="flex items-center justify-between text-xs font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <AudNoteBadge denomination={50} size="xs" />
              <span>{audit.mainCassette50} × $50</span>
            </span>
            <span>{formatCurrencyAUD(audit.mainCassette50 * 50)}</span>
          </div>
          <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between text-xs font-bold font-mono tabular-nums">
            <span>Main Subtotal</span>
            <span>{formatCurrencyAUD(mainTotal)}</span>
          </div>
        </div>

        <div className="border border-amber-300 bg-amber-50/50 rounded-lg p-3 space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-amber-900">
            Reject Bin (Divert Cassette)
          </p>
          <div className="flex items-center justify-between text-xs font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <AudNoteBadge denomination={20} size="xs" />
              <span>{reject20} × $20</span>
            </span>
            <span>{formatCurrencyAUD(reject20 * 20)}</span>
          </div>
          <div className="flex items-center justify-between text-xs font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <AudNoteBadge denomination={50} size="xs" />
              <span>{reject50} × $50</span>
            </span>
            <span>{formatCurrencyAUD(reject50 * 50)}</span>
          </div>
          <div className="pt-1.5 border-t border-amber-200 flex items-center justify-between text-xs font-bold font-mono tabular-nums text-amber-950">
            <span>Reject Subtotal</span>
            <span>{formatCurrencyAUD(rejectTotal)}</span>
          </div>
        </div>
      </div>

      <table className="w-full text-left border-collapse border border-slate-200 text-xs">
        <thead>
          <tr className="bg-slate-100 border-b border-slate-200 font-semibold text-slate-700">
            <th className="py-2 px-3">Denomination</th>
            <th className="py-2 px-2 text-right">Expected</th>
            <th className="py-2 px-2 text-right">Physical</th>
            <th className="py-2 px-3 text-right">Variance</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
          <tr>
            <td className="py-2 px-3 font-sans font-semibold text-slate-900">$20 AUD Notes</td>
            <td className="py-2 px-2 text-right">
              {audit.expectedNotes20} ({formatCurrencyAUD(audit.expectedNotes20 * 20)})
            </td>
            <td className="py-2 px-2 text-right font-semibold">
              {audit.physicalNotes20} ({formatCurrencyAUD(audit.physicalNotes20 * 20)})
            </td>
            <td
              className={`py-2 px-3 text-right font-bold ${
                audit.varianceNotes20 === 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {audit.varianceNotes20 > 0 ? '+' : ''}
              {audit.varianceNotes20} ({audit.varianceNotes20 >= 0 ? '+' : ''}
              {formatCurrencyAUD(audit.varianceNotes20 * 20)})
            </td>
          </tr>
          <tr>
            <td className="py-2 px-3 font-sans font-semibold text-slate-900">$50 AUD Notes</td>
            <td className="py-2 px-2 text-right">
              {audit.expectedNotes50} ({formatCurrencyAUD(audit.expectedNotes50 * 50)})
            </td>
            <td className="py-2 px-2 text-right font-semibold">
              {audit.physicalNotes50} ({formatCurrencyAUD(audit.physicalNotes50 * 50)})
            </td>
            <td
              className={`py-2 px-3 text-right font-bold ${
                audit.varianceNotes50 === 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {audit.varianceNotes50 > 0 ? '+' : ''}
              {audit.varianceNotes50} ({audit.varianceNotes50 >= 0 ? '+' : ''}
              {formatCurrencyAUD(audit.varianceNotes50 * 50)})
            </td>
          </tr>
          <tr className="bg-slate-50 font-bold">
            <td className="py-2 px-3 font-sans text-slate-900">Combined Total</td>
            <td className="py-2 px-2 text-right">{formatCurrencyAUD(audit.expectedTotal)}</td>
            <td className="py-2 px-2 text-right">{formatCurrencyAUD(audit.physicalTotal)}</td>
            <td
              className={`py-2 px-3 text-right ${
                audit.varianceTotal === 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {audit.varianceTotal > 0 ? '+' : ''}
              {formatCurrencyAUD(audit.varianceTotal)}
            </td>
          </tr>
        </tbody>
      </table>

      {audit.reference && (
        <p className="text-xs text-slate-700">
          <span className="font-semibold">Audit Note:</span> {audit.reference}
        </p>
      )}

      {audit.adjusted && (
        <div className="border border-slate-200 bg-slate-50 rounded-lg px-3 py-2 text-xs text-slate-700">
          <span className="font-bold text-slate-900">Balance Adjusted:</span> Authorised by{' '}
          {audit.adjustedBy || 'Supervisor'}
          {audit.adjustmentReason ? ` · Reason: ${audit.adjustmentReason}` : ''}
        </div>
      )}

      <div className="grid grid-cols-2 gap-6 pt-5 border-t border-slate-200 text-[11px] text-slate-600">
        <div>
          <div className="border-b border-slate-400 h-7" />
          <p className="mt-1 font-semibold text-slate-800">Counted By ({audit.staffName})</p>
          <p className="text-[10px] text-slate-500">Signature &amp; Time</p>
        </div>
        <div>
          <div className="border-b border-slate-400 h-7" />
          <p className="mt-1 font-semibold text-slate-800">Verified By Manager / Supervisor</p>
          <p className="text-[10px] text-slate-500">Signature &amp; Date</p>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5"
        role="dialog"
        aria-modal="true"
        aria-label="ATM EOD Reconciliation Slip"
        onClick={onClose}
      >
        <div
          className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
            <div>
              <h3 className="text-sm font-bold text-slate-900">EOD Reconciliation Slip Preview</h3>
              <p className="text-[11px] text-slate-500 font-mono">{audit.id}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close slip preview"
              className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 sm:p-6 overflow-y-auto flex-1">{slipContent}</div>

          <div className="px-4 sm:px-6 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs sm:text-sm font-semibold text-slate-700"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs sm:text-sm font-bold text-slate-900 inline-flex items-center gap-1.5"
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>Download PDF</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5"
            >
              <Printer className="w-4 h-4 shrink-0" />
              <span>Print Slip</span>
            </button>
          </div>
        </div>
      </div>

      {typeof document !== 'undefined' &&
        createPortal(
          <div className="atm-print-root p-6 max-w-2xl mx-auto">{slipContent}</div>,
          document.body
        )}
    </>
  );
};
