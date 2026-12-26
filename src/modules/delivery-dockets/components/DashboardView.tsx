import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Mail,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { BotgDocket } from '../types';
import {
  formatDateAU,
  formatDocketDateTime,
  getCurrentAestDateISO,
  summarizeLineItems,
} from '../utils/docketFormatters';

interface DashboardViewProps {
  dockets: BotgDocket[];
  isLoading: boolean;
  timeZone?: string;
  canCreateEdit: boolean;
  canDelete: boolean;
  onCreateDocket: () => void;
  onEditDraft: (docket: BotgDocket) => void;
  onPrint80mm: (docket: BotgDocket) => void;
  onDeleteDraft: (docket: BotgDocket) => Promise<void>;
  onViewA4: (docket: BotgDocket) => void;
  onPrintA4: (docket: BotgDocket) => void;
  onEmailA4: (docket: BotgDocket) => Promise<void>;
  onExportCsv: (deliveredDockets: BotgDocket[]) => void;
  onExportRegisterPdf: (deliveredDockets: BotgDocket[]) => void;
  emailingDocketId: string | null;
}

export function DashboardView({
  dockets,
  isLoading,
  timeZone,
  canCreateEdit,
  canDelete,
  onCreateDocket,
  onEditDraft,
  onPrint80mm,
  onDeleteDraft,
  onViewA4,
  onPrintA4,
  onEmailA4,
  onExportCsv,
  onExportRegisterPdf,
  emailingDocketId,
}: DashboardViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [confirmDeleteDocket, setConfirmDeleteDocket] = useState<BotgDocket | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const todayAestISO = getCurrentAestDateISO(timeZone);

  const draftDockets = useMemo(() => {
    return dockets
      .filter((d) => d.status === 'draft')
      .sort((a, b) =>
        (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || '')
      );
  }, [dockets]);

  const allDeliveredDockets = useMemo(() => {
    return dockets
      .filter((d) => d.status === 'delivered')
      .sort((a, b) =>
        (b.delivered_at || b.updated_at || '').localeCompare(
          a.delivered_at || a.updated_at || ''
        )
      );
  }, [dockets]);

  const filteredDeliveredDockets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allDeliveredDockets.filter((d) => {
      if (dateFilter && d.docket_date !== dateFilter) return false;
      if (!q) return true;
      return (
        d.docket_number.toLowerCase().includes(q) ||
        d.customer_name.toLowerCase().includes(q) ||
        d.receiver_name.toLowerCase().includes(q)
      );
    });
  }, [allDeliveredDockets, searchQuery, dateFilter]);

  const deliveredTodayCount = useMemo(
    () => allDeliveredDockets.filter((d) => d.docket_date === todayAestISO).length,
    [allDeliveredDockets, todayAestISO]
  );

  const handleConfirmDelete = async () => {
    if (!confirmDeleteDocket) return;
    setDeletingId(confirmDeleteDocket.id);
    try {
      await onDeleteDraft(confirmDeleteDocket);
      setConfirmDeleteDocket(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-600">
          <span className="tabular-nums">
            <strong className="font-semibold text-slate-900">{draftDockets.length}</strong>{' '}
            Drafts Waiting
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="tabular-nums">
            <strong className="font-semibold text-slate-900">{deliveredTodayCount}</strong>{' '}
            Delivered Today ({formatDateAU(todayAestISO, timeZone)})
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="tabular-nums">
            <strong className="font-semibold text-slate-900">{allDeliveredDockets.length}</strong>{' '}
            Total Delivered
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {allDeliveredDockets.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => onExportCsv(filteredDeliveredDockets)}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => onExportRegisterPdf(filteredDeliveredDockets)}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                <span>Register PDF</span>
              </button>
            </>
          )}

          {canCreateEdit && (
            <button
              type="button"
              onClick={onCreateDocket}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Create Delivery Docket</span>
            </button>
          )}
        </div>
      </div>

      {/* Two Live Panels */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* PANEL 1: Draft Dockets */}
        <section
          className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden"
          aria-labelledby="draft-dockets-heading"
        >
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h2
                id="draft-dockets-heading"
                className="text-base font-semibold text-slate-900"
              >
                Draft Dockets
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Pack in-store, print 80mm slip, or continue to sign
              </p>
            </div>
            <span className="text-xs font-mono font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md tabular-nums">
              {draftDockets.length}
            </span>
          </div>

          {isLoading ? (
            <div className="p-5 space-y-3">
              <div className="h-24 rounded-xl bg-slate-100 animate-pulse" />
              <div className="h-24 rounded-xl bg-slate-100 animate-pulse" />
            </div>
          ) : draftDockets.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <FileText className="w-9 h-9 text-slate-300 mx-auto stroke-[1.5]" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-800">No draft dockets</p>
                <p className="text-xs text-slate-500">
                  Start a new delivery docket and save as draft while packing orders.
                </p>
              </div>
              {canCreateEdit && (
                <button
                  type="button"
                  onClick={onCreateDocket}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Delivery Docket</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {draftDockets.map((docket) => {
                const summary = summarizeLineItems(docket.items);
                return (
                  <div key={docket.id} className="p-4 sm:p-5 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                            {docket.docket_number}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-xs font-medium text-amber-700">Draft</span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900 truncate">
                          {docket.customer_name || 'No customer selected'}
                        </div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums">
                          {formatDocketDateTime(docket.docket_date, docket.docket_time, timeZone)}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-xs text-slate-500">
                          {docket.items.length} {docket.items.length === 1 ? 'line' : 'lines'}
                        </div>
                        <div className="text-sm font-semibold font-mono tabular-nums text-slate-900">
                          {summary.netTotal} net qty
                        </div>
                        {summary.hasSor && (
                          <div className="text-[11px] font-mono tabular-nums text-rose-700">
                            +{summary.totalSupplied} / {summary.totalSor} SOR
                          </div>
                        )}
                      </div>
                    </div>

                    {summary.netBreakdownText && (
                      <div className="text-xs text-slate-500 tabular-nums">
                        Net: {summary.netBreakdownText}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {canCreateEdit && (
                        <button
                          type="button"
                          onClick={() => onEditDraft(docket)}
                          className="min-h-[40px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit / Continue</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onPrint80mm(docket)}
                        className="min-h-[40px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>80mm Packing Slip</span>
                      </button>

                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteDocket(docket)}
                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl border border-red-200 bg-red-50/60 hover:bg-red-100 text-red-700 text-xs font-semibold transition-colors cursor-pointer"
                          title="Delete Draft"
                          aria-label={`Delete draft ${docket.docket_number}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span className="sm:hidden">Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* PANEL 2: Delivered Dockets */}
        <section
          className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden"
          aria-labelledby="delivered-dockets-heading"
        >
          <div className="px-5 py-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2
                  id="delivered-dockets-heading"
                  className="text-base font-semibold text-slate-900"
                >
                  Delivered Dockets
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Signed deliveries synced across devices
                </p>
              </div>
              <span className="text-xs font-mono font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md tabular-nums">
                {filteredDeliveredDockets.length}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Docket #, Customer, or Receiver..."
                  className="w-full min-h-[44px] pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-amber-600 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  aria-label="Filter delivered dockets by date"
                  className="min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 font-mono focus:bg-white focus:border-amber-600 focus:outline-none"
                />
                {dateFilter && (
                  <button
                    type="button"
                    onClick={() => setDateFilter('')}
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    All Dates
                  </button>
                )}
              </div>
            </div>
          </div>

          {isLoading ? (
            <div className="p-5 space-y-3">
              <div className="h-24 rounded-xl bg-slate-100 animate-pulse" />
              <div className="h-24 rounded-xl bg-slate-100 animate-pulse" />
            </div>
          ) : filteredDeliveredDockets.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <CheckCircle2 className="w-9 h-9 text-slate-300 mx-auto stroke-[1.5]" />
              <p className="text-sm font-semibold text-slate-800">
                {searchQuery || dateFilter
                  ? 'No delivered dockets match your filter'
                  : 'No delivered dockets yet'}
              </p>
              <p className="text-xs text-slate-500">
                {searchQuery || dateFilter
                  ? 'Try clearing your search or date filter.'
                  : 'Completed dockets with receiver name and signature appear here.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredDeliveredDockets.map((docket) => {
                const summary = summarizeLineItems(docket.items);
                const isSending = emailingDocketId === docket.id;

                return (
                  <div key={docket.id} className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                            {docket.docket_number}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {formatDocketDateTime(
                              docket.docket_date,
                              docket.docket_time,
                              timeZone
                            )}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Delivered</span>
                          </span>
                        </div>

                        <div className="text-sm font-semibold text-slate-900">
                          {docket.customer_name}
                        </div>
                        <div className="text-xs text-slate-500">
                          Receiver:{' '}
                          <strong className="font-medium text-slate-700">
                            {docket.receiver_name || '—'}
                          </strong>
                        </div>
                      </div>

                      <div className="sm:text-right shrink-0">
                        <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                          {summary.netTotal} net qty
                        </div>
                        {summary.hasSor && (
                          <div className="text-xs font-mono tabular-nums text-rose-700">
                            Supplied {summary.totalSupplied} · SOR {summary.totalSor}
                          </div>
                        )}
                        {summary.netBreakdownText && (
                          <div className="text-xs text-slate-500 tabular-nums">
                            Net: {summary.netBreakdownText}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onViewA4(docket)}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View A4 Docket</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onPrintA4(docket)}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Print A4 Docket</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void onEmailA4(docket)}
                        disabled={isSending}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>{isSending ? 'Preparing PDF...' : 'Email Docket'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Delete Draft Confirmation Modal */}
      {confirmDeleteDocket && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs print:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete draft docket"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              Delete Draft {confirmDeleteDocket.docket_number}?
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              This will permanently remove the draft docket for{' '}
              <strong className="text-slate-900">
                {confirmDeleteDocket.customer_name || 'this customer'}
              </strong>
              . This action cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteDocket(null)}
                disabled={deletingId !== null}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deletingId !== null}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {deletingId ? 'Deleting...' : 'Delete Draft'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
