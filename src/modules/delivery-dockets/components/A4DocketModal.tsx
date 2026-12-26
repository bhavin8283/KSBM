import { Download, Mail, Printer, X } from 'lucide-react';
import type { BotgDocket, BotgSettings } from '../types';
import {
  formatDateAU,
  formatTime12AU,
  formatTimestampAest,
  summarizeLineItems,
} from '../utils/docketFormatters';
import { BotgLogo } from './BotgLogo';

interface A4DocketDocumentProps {
  docket: BotgDocket;
  settings: BotgSettings;
  timeZone?: string;
}

export function A4DocketDocument({
  docket,
  settings,
  timeZone,
}: A4DocketDocumentProps) {
  const summary = summarizeLineItems(docket.items);

  return (
    <div className="bg-white text-slate-900 w-full max-w-[186mm] mx-auto p-6 sm:p-8 print:p-0 text-sm">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 pb-6 border-b border-slate-200">
        <div className="flex items-start gap-4">
          <BotgLogo
            logoUrl={settings.logo_url}
            businessName={settings.business_name}
            className="w-16 h-16 rounded-xl"
          />
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              {settings.business_name || 'Boba On The Go'}
            </h1>
            {settings.address && (
              <p className="text-xs text-slate-600 whitespace-pre-line max-w-xs">
                {settings.address}
              </p>
            )}
            <div className="text-xs text-slate-600 space-y-0.5">
              {settings.phone && <div>Phone: {settings.phone}</div>}
              {settings.email && <div>Email: {settings.email}</div>}
            </div>
          </div>
        </div>

        <div className="sm:text-right space-y-1">
          <div className="text-xs font-bold tracking-widest uppercase text-amber-700">
            Delivery Docket
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {docket.docket_number}
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums">
            Date: {formatDateAU(docket.docket_date, timeZone)}
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums">
            Time (AEST): {formatTime12AU(docket.docket_time, timeZone)}
          </div>
          {docket.delivered_at && (
            <div className="text-xs text-emerald-700 font-medium font-mono tabular-nums">
              Delivered: {formatTimestampAest(docket.delivered_at, timeZone)}
            </div>
          )}
        </div>
      </div>

      {/* Customer Details */}
      <div className="my-6 p-4 bg-slate-50 border border-slate-200 rounded-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Deliver To (Customer)
          </span>
          {docket.customer_account_number && (
            <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
              Account #: {docket.customer_account_number}
            </span>
          )}
        </div>
        <div className="text-base font-bold text-slate-900">
          {docket.customer_name || '—'}
        </div>
        {docket.customer_address && (
          <p className="text-xs text-slate-700 mt-1 whitespace-pre-line">
            {docket.customer_address}
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
          {docket.customer_phone && <span>Phone: {docket.customer_phone}</span>}
          {docket.customer_email && <span>Email: {docket.customer_email}</span>}
        </div>
      </div>

      {/* Items Table */}
      <div className="border border-slate-200 rounded-xl overflow-hidden mb-6">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-slate-900 text-white text-xs uppercase tracking-wider">
              <th className="py-2.5 px-3 w-12 font-semibold">#</th>
              <th className="py-2.5 px-3 font-semibold">Product Description</th>
              <th className="py-2.5 px-3 w-28 font-semibold">Unit</th>
              <th className="py-2.5 px-3 w-32 text-right font-semibold">Qty Supplied</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-sm">
            {docket.items.map((item, idx) => {
              const isSor = item.lineType === 'sor' || item.quantity < 0;
              const signedQty = isSor ? -Math.abs(item.quantity) : Math.abs(item.quantity);
              return (
                <tr
                  key={item.id}
                  className={
                    isSor
                      ? 'bg-rose-50/75'
                      : idx % 2 === 1
                        ? 'bg-slate-50/70'
                        : 'bg-white'
                  }
                >
                  <td className="py-2.5 px-3 text-slate-500 font-mono tabular-nums text-xs">
                    {idx + 1}
                  </td>
                  <td className="py-2.5 px-3 font-medium text-slate-900">
                    <div>{item.product_name}</div>
                    {isSor && (
                      <div className="text-xs font-semibold text-rose-700 mt-0.5">
                        SOR / Return{item.sorReason ? ` · ${item.sorReason}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-slate-600">{item.unit}</td>
                  <td
                    className={`py-2.5 px-3 text-right font-semibold font-mono tabular-nums ${
                      isSor ? 'text-rose-700' : 'text-slate-900'
                    }`}
                  >
                    {signedQty}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-slate-50 border-t-2 border-slate-300 text-sm">
            <tr>
              <td colSpan={3} className="pt-2.5 pb-1 px-3 text-xs text-slate-600">
                Total Supplied
              </td>
              <td className="pt-2.5 pb-1 px-3 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                {summary.totalSupplied}
              </td>
            </tr>
            <tr>
              <td colSpan={3} className="py-1 px-3 text-xs text-rose-700">
                Total SOR / Returns
              </td>
              <td className="py-1 px-3 text-right font-mono tabular-nums text-xs font-semibold text-rose-700">
                {summary.totalSor}
              </td>
            </tr>
            <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
              <td colSpan={3} className="py-3 px-3 text-sm">
                Net Docket Total
              </td>
              <td className="py-3 px-3 text-right font-mono tabular-nums text-sm whitespace-nowrap">
                {summary.formattedNetTotal}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Proof of Delivery */}
      <div className="p-4 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Proof of Delivery
          </div>
          <div className="text-xs text-slate-500">Receiver / Customer Name</div>
          <div className="text-base font-bold text-slate-900">
            {docket.receiver_name || '—'}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums pt-1">
            {docket.delivered_at
              ? `Signed ${formatTimestampAest(docket.delivered_at, timeZone)} AEST`
              : 'Pending signature'}
          </div>
        </div>

        <div className="space-y-1">
          <div className="bg-white border border-slate-300 rounded-lg h-28 flex items-center justify-center p-2">
            {docket.signature_data_url ? (
              <img
                src={docket.signature_data_url}
                alt={`Signature of ${docket.receiver_name || 'customer'}`}
                className="max-h-24 w-auto object-contain"
              />
            ) : (
              <span className="text-xs text-slate-400">No signature captured</span>
            )}
          </div>
          <div className="text-[11px] text-center text-slate-500">
            Customer Signature
          </div>
        </div>
      </div>
    </div>
  );
}

interface A4DocketModalProps {
  docket: BotgDocket;
  settings: BotgSettings;
  timeZone?: string;
  onPrint: () => void;
  onDownloadPdf: () => void;
  onEmail: () => void;
  isEmailing: boolean;
  onClose: () => void;
}

export function A4DocketModal({
  docket,
  settings,
  timeZone,
  onPrint,
  onDownloadPdf,
  onEmail,
  isEmailing,
  onClose,
}: A4DocketModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/60 backdrop-blur-xs print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`A4 Delivery Docket ${docket.docket_number}`}
    >
      <div className="bg-slate-100 border border-slate-200 rounded-2xl shadow-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="bg-white px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              A4 Delivery Docket Preview
            </h3>
            <p className="text-xs text-slate-500 font-mono tabular-nums">
              {docket.docket_number} · {docket.customer_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="Close A4 preview"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="bg-white shadow-sm border border-slate-200 rounded-lg overflow-hidden">
            <A4DocketDocument
              docket={docket}
              settings={settings}
              timeZone={timeZone}
            />
          </div>
        </div>

        <div className="bg-white px-5 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
          >
            Close
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onDownloadPdf}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download PDF</span>
            </button>
            <button
              type="button"
              onClick={onEmail}
              disabled={isEmailing}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-amber-700 bg-amber-700 text-white text-sm font-semibold hover:bg-amber-800 disabled:opacity-60 cursor-pointer"
            >
              <Mail className="w-4 h-4" />
              <span>{isEmailing ? 'Sending...' : 'Email Docket'}</span>
            </button>
            <button
              type="button"
              onClick={onPrint}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Print A4 Docket</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
