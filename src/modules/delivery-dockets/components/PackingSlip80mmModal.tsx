import { Printer, X } from 'lucide-react';
import type { BotgDocket, BotgSettings } from '../types';
import {
  formatDateAU,
  formatTime12AU,
  summarizeLineItems,
} from '../utils/docketFormatters';
import { BotgLogo } from './BotgLogo';

interface PackingSlip80mmDocumentProps {
  docket: BotgDocket;
  settings: BotgSettings;
  timeZone?: string;
}

function PackingSlip80mmDocument({
  docket,
  settings,
  timeZone,
}: PackingSlip80mmDocumentProps) {
  const summary = summarizeLineItems(docket.items);

  return (
    <div className="w-[76mm] mx-auto bg-white text-black font-mono text-[11px] leading-snug p-2">
      <div className="text-center border-b border-dashed border-black pb-2 mb-2">
        <div className="flex justify-center mb-1.5">
          <BotgLogo
            logoUrl={settings.logo_url}
            businessName={settings.business_name}
            className="w-10 h-10"
            monochrome
          />
        </div>
        <div className="text-sm font-bold tracking-tight uppercase">
          {settings.business_name || 'Boba On The Go'}
        </div>
        {settings.phone && <div className="text-[10px]">Tel: {settings.phone}</div>}
        <div className="mt-1.5 text-xs font-bold tracking-wider uppercase border-y border-black py-0.5">
          80mm Packing Slip
        </div>
      </div>

      <div className="space-y-0.5 border-b border-dashed border-black pb-2 mb-2 text-[11px]">
        <div className="flex justify-between">
          <span className="font-bold">Docket #:</span>
          <span className="font-bold tabular-nums">{docket.docket_number}</span>
        </div>
        <div className="flex justify-between">
          <span>Date:</span>
          <span className="tabular-nums">{formatDateAU(docket.docket_date, timeZone)}</span>
        </div>
        <div className="flex justify-between">
          <span>Time (AEST):</span>
          <span className="tabular-nums">{formatTime12AU(docket.docket_time, timeZone)}</span>
        </div>
      </div>

      <div className="border-b border-dashed border-black pb-2 mb-2">
        <div className="text-[10px] font-bold uppercase">Deliver To:</div>
        <div className="font-bold text-xs">{docket.customer_name || 'Customer'}</div>
        {docket.customer_account_number && (
          <div className="text-[10px]">Acc #: {docket.customer_account_number}</div>
        )}
        {docket.customer_address && (
          <div className="text-[10px] whitespace-pre-wrap">{docket.customer_address}</div>
        )}
        {docket.customer_phone && (
          <div className="text-[10px]">Ph: {docket.customer_phone}</div>
        )}
      </div>

      <table className="w-full border-collapse text-[11px] mb-2">
        <thead>
          <tr className="border-b border-black text-left">
            <th className="py-1 pr-1 font-bold">Product</th>
            <th className="py-1 px-1 font-bold">Unit</th>
            <th className="py-1 pl-1 text-right font-bold">Qty</th>
          </tr>
        </thead>
        <tbody>
          {docket.items.map((item) => {
            const isSor = item.lineType === 'sor' || item.quantity < 0;
            const signedQty = isSor ? -Math.abs(item.quantity) : Math.abs(item.quantity);
            return (
              <tr key={item.id} className="border-b border-dotted border-black/40 align-top">
                <td className="py-1 pr-1 font-semibold">
                  <div>{item.product_name}</div>
                  {isSor && (
                    <div className="text-[9px] font-bold uppercase">
                      [SOR / Return{item.sorReason ? `: ${item.sorReason}` : ''}]
                    </div>
                  )}
                </td>
                <td className="py-1 px-1 whitespace-nowrap">{item.unit}</td>
                <td className="py-1 pl-1 text-right font-bold tabular-nums">
                  {signedQty}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="border-t-2 border-black pt-1.5 space-y-0.5 text-[11px]">
        <div className="flex justify-between">
          <span>Total Supplied:</span>
          <span className="font-bold tabular-nums">{summary.totalSupplied}</span>
        </div>
        <div className="flex justify-between">
          <span>Total SOR / Returns:</span>
          <span className="font-bold tabular-nums">{summary.totalSor}</span>
        </div>
        <div className="border-t border-black pt-1 mt-1 flex justify-between items-baseline text-xs font-bold">
          <span>NET DOCKET TOTAL</span>
          <span className="tabular-nums">{summary.netTotal}</span>
        </div>
      </div>
      {summary.netBreakdownText && (
        <div className="text-right text-[10px] mt-0.5 tabular-nums">
          (Net: {summary.netBreakdownText})
        </div>
      )}

      <div className="mt-3 pt-2 border-t border-dashed border-black text-center text-[10px]">
        Packed In-Store · {docket.docket_number}
      </div>
    </div>
  );
}

interface PackingSlip80mmModalProps {
  docket: BotgDocket;
  settings: BotgSettings;
  timeZone?: string;
  onPrint: () => void;
  onClose: () => void;
}

export function PackingSlip80mmModal({
  docket,
  settings,
  timeZone,
  onPrint,
  onClose,
}: PackingSlip80mmModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`80mm Packing Slip ${docket.docket_number}`}
    >
      <div className="bg-slate-100 border border-slate-200 rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden">
        <div className="bg-white px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              80mm Thermal Packing Slip
            </h3>
            <p className="text-xs text-slate-500 font-mono tabular-nums">
              {docket.docket_number} · 80mm receipt width
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="Close packing slip"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 flex justify-center">
          <div className="shadow-md border border-slate-300 bg-white">
            <PackingSlip80mmDocument
              docket={docket}
              settings={settings}
              timeZone={timeZone}
            />
          </div>
        </div>

        <div className="bg-white px-5 py-3.5 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onPrint}
            className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Print 80mm Slip</span>
          </button>
        </div>
      </div>
    </div>
  );
}
