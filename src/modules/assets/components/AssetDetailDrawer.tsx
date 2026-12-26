import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileText,
  History,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  formatCurrencyAUD,
  formatDateAU,
  formatDateTimeAU,
  formatISODateAU,
} from '../../../shared/formatters';
import {
  ASSET_STATUSES,
  type AssetAttachment,
  type AssetStatus,
  type StoreAsset,
} from '../types';
import { formatBytes, isServiceDueOrOverdue, processAttachmentFile } from '../storage';

type DrawerTab = 'overview' | 'status' | 'service' | 'docs' | 'audit';

interface AssetDetailDrawerProps {
  asset: StoreAsset;
  actorName: string;
  timeZone: string;
  canEdit: boolean;
  canChangeStatus: boolean;
  canDelete: boolean;
  canViewFinancials: boolean;
  onClose: () => void;
  onOpenEdit: (asset: StoreAsset) => void;
  onDeleteAsset: (assetId: string) => void;
  onChangeStatus: (
    assetId: string,
    payload: {
      nextStatus: AssetStatus;
      statusChangeDate: string;
      disposalValueAud: number | null;
      disposalReasonOrParty: string;
    }
  ) => void;
  onLogService: (
    assetId: string,
    payload: {
      date: string;
      technician: string;
      summary: string;
      costAud: number | null;
      nextDueDate: string;
    }
  ) => void;
  onAddAttachments: (assetId: string, attachments: AssetAttachment[]) => void;
  onRemoveAttachment: (assetId: string, attachmentId: string) => void;
}

function getStatusTextClass(status: AssetStatus): string {
  switch (status) {
    case 'Active':
      return 'text-emerald-700';
    case 'Inactive':
      return 'text-amber-700';
    case 'Broken':
      return 'text-red-700';
    case 'Sold':
      return 'text-slate-700';
    case 'Removed':
      return 'text-slate-500';
  }
}

export function AssetDetailDrawer({
  asset,
  actorName,
  timeZone,
  canEdit,
  canChangeStatus,
  canDelete,
  canViewFinancials,
  onClose,
  onOpenEdit,
  onDeleteAsset,
  onChangeStatus,
  onLogService,
  onAddAttachments,
  onRemoveAttachment,
}: AssetDetailDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('overview');
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Status Change State
  const [nextStatus, setNextStatus] = useState<AssetStatus>(asset.status);
  const [statusChangeDate, setStatusChangeDate] = useState(
    asset.statusChangeDate || formatISODateAU(new Date(), timeZone)
  );
  const [disposalValueInput, setDisposalValueInput] = useState(
    asset.disposalValueAud != null ? String(asset.disposalValueAud) : ''
  );
  const [disposalReasonOrParty, setDisposalReasonOrParty] = useState(
    asset.disposalReasonOrParty || ''
  );

  // Service Entry State
  const [serviceDate, setServiceDate] = useState(formatISODateAU(new Date(), timeZone));
  const [serviceTech, setServiceTech] = useState('');
  const [serviceSummary, setServiceSummary] = useState('');
  const [serviceCostInput, setServiceCostInput] = useState('');
  const [nextServiceDueDate, setNextServiceDueDate] = useState(asset.nextServiceDueDate || '');

  // Attachment Preview State
  const [previewAttachment, setPreviewAttachment] = useState<AssetAttachment | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const serviceAlert = isServiceDueOrOverdue(asset);
  const photos = asset.attachments.filter((a) => a.kind === 'photo');
  const invoices = asset.attachments.filter((a) => a.kind === 'invoice');

  const handleStatusSubmit = (event: FormEvent) => {
    event.preventDefault();
    const parsedVal =
      canViewFinancials && disposalValueInput.trim() !== ''
        ? Number(disposalValueInput)
        : asset.disposalValueAud;

    onChangeStatus(asset.id, {
      nextStatus,
      statusChangeDate: statusChangeDate || formatISODateAU(new Date(), timeZone),
      disposalValueAud:
        parsedVal !== null && Number.isFinite(parsedVal) ? Math.max(0, parsedVal) : null,
      disposalReasonOrParty: disposalReasonOrParty.trim(),
    });
  };

  const handleServiceSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!serviceSummary.trim()) return;
    const parsedCost =
      canViewFinancials && serviceCostInput.trim() !== '' ? Number(serviceCostInput) : null;

    onLogService(asset.id, {
      date: serviceDate || formatISODateAU(new Date(), timeZone),
      technician: serviceTech.trim() || 'In-house / Technician',
      summary: serviceSummary.trim(),
      costAud: parsedCost !== null && Number.isFinite(parsedCost) ? Math.max(0, parsedCost) : null,
      nextDueDate: nextServiceDueDate,
    });
    setServiceSummary('');
    setServiceTech('');
    setServiceCostInput('');
  };

  const handleAttachmentUpload = async (
    event: ChangeEvent<HTMLInputElement>,
    kind: 'photo' | 'invoice'
  ) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    setUploadError(null);
    setUploading(true);

    const added: AssetAttachment[] = [];
    for (const file of Array.from(files)) {
      const res = await processAttachmentFile(file, kind, actorName);
      if (res.error) setUploadError(res.error);
      else if (res.attachment) added.push(res.attachment);
    }

    if (added.length > 0) {
      onAddAttachments(asset.id, added);
    }
    setUploading(false);
    event.target.value = '';
  };

  const triggerAttachmentDownload = (att: AssetAttachment) => {
    const anchor = document.createElement('a');
    anchor.href = att.dataUrl;
    anchor.download = att.name;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="asset-drawer-title"
    >
      <div className="bg-white w-full max-w-2xl h-full border-l border-slate-200 shadow-2xl flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500 font-mono">
              <span className="font-semibold text-slate-900">{asset.assetTag}</span>
              <span aria-hidden="true">·</span>
              <span>{asset.category}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-sans font-semibold ${getStatusTextClass(asset.status)}`}>
                {asset.status}
              </span>
            </div>
            <h3 id="asset-drawer-title" className="text-lg font-bold text-slate-900 truncate">
              {asset.productSpecs}
            </h3>
            <p className="text-xs text-slate-600">
              {asset.brand} {asset.model ? `· Model ${asset.model}` : ''} · Serial{' '}
              <span className="font-mono text-slate-800">{asset.serialNo}</span>
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {canEdit && (
              <button
                type="button"
                onClick={() => onOpenEdit(asset)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Edit</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close asset details"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="px-6 pt-3 border-b border-slate-200 flex items-center gap-1 overflow-x-auto">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'status', label: 'Status & Disposal' },
              { id: 'service', label: `Service (${asset.serviceHistory.length})` },
              { id: 'docs', label: `Photos & Invoices (${asset.attachments.length})` },
              { id: 'audit', label: `Audit Trail (${asset.auditTrail.length})` },
            ] as Array<{ id: DrawerTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'border-orange-600 text-orange-600'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <div className="text-slate-500">Acquisition</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {asset.acquisitionType}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Purchase Date</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {asset.acquisitionType === 'Came With Store'
                      ? 'Came With Store'
                      : asset.purchaseDate
                        ? formatDateAU(asset.purchaseDate, timeZone)
                        : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Purchase Price (AUD)</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {!canViewFinancials
                      ? 'Restricted'
                      : asset.purchasePriceAud != null
                        ? formatCurrencyAUD(asset.purchasePriceAud)
                        : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Physical Location</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{asset.location}</div>
                </div>
                <div>
                  <div className="text-slate-500">Warranty Expiry</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {asset.warrantyExpiryDate
                      ? formatDateAU(asset.warrantyExpiryDate, timeZone)
                      : 'Not specified'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Next Service Due</div>
                  <div
                    className={`font-mono tabular-nums font-semibold mt-0.5 ${
                      serviceAlert === 'overdue'
                        ? 'text-red-700'
                        : serviceAlert === 'due_soon'
                          ? 'text-amber-700'
                          : 'text-slate-900'
                    }`}
                  >
                    {asset.nextServiceDueDate
                      ? `${formatDateAU(asset.nextServiceDueDate, timeZone)}${
                          serviceAlert === 'overdue'
                            ? ' (Overdue)'
                            : serviceAlert === 'due_soon'
                              ? ' (Due Soon)'
                              : ''
                        }`
                      : 'Not scheduled'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Supplier / Installer</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {asset.supplierName || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Installer Phone</div>
                  <div className="font-mono text-slate-900 mt-0.5">
                    {asset.supplierPhone || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Last Service Date</div>
                  <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                    {asset.lastServiceDate ? formatDateAU(asset.lastServiceDate, timeZone) : '—'}
                  </div>
                </div>
              </div>

              {asset.serviceNotes && (
                <div className="pt-4 border-t border-slate-100 space-y-1">
                  <div className="text-xs font-semibold text-slate-700">
                    Maintenance / Service Notes
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                    {asset.serviceNotes}
                  </p>
                </div>
              )}

              {asset.notes && (
                <div className="pt-4 border-t border-slate-100 space-y-1">
                  <div className="text-xs font-semibold text-slate-700">General Notes</div>
                  <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                    {asset.notes}
                  </p>
                </div>
              )}

              {(asset.status === 'Sold' ||
                asset.status === 'Broken' ||
                asset.status === 'Removed') && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                  <div className="font-semibold text-slate-900">
                    Disposal / Lifecycle Record ({asset.status})
                  </div>
                  <div className="text-slate-600">
                    Date:{' '}
                    <span className="font-mono">
                      {asset.statusChangeDate
                        ? formatDateAU(asset.statusChangeDate, timeZone)
                        : '—'}
                    </span>
                    {canViewFinancials && asset.disposalValueAud != null && (
                      <>
                        {' '}
                        · Value:{' '}
                        <span className="font-mono font-semibold">
                          {formatCurrencyAUD(asset.disposalValueAud)}
                        </span>
                      </>
                    )}
                  </div>
                  {asset.disposalReasonOrParty && (
                    <div className="text-slate-600">
                      Buyer / Tech / Reason: {asset.disposalReasonOrParty}
                    </div>
                  )}
                </div>
              )}

              {canDelete && (
                <div className="pt-4 border-t border-slate-200">
                  {!confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:text-red-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Delete Asset Record</span>
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-red-50 border border-red-200">
                      <span className="text-xs font-medium text-red-800">
                        Permanently remove {asset.assetTag} ({asset.productSpecs})?
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="px-3 py-1 rounded bg-white border border-slate-200 text-xs font-semibold text-slate-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteAsset(asset.id)}
                          className="px-3 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                        >
                          Confirm Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'status' && (
            <div className="space-y-4">
              {!canChangeStatus ? (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                  Your account is view-only for asset status changes. Ask a Store Manager or Admin
                  to mark this unit Sold, Broken, Inactive, or Removed.
                </div>
              ) : (
                <form onSubmit={handleStatusSubmit} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">New Status</span>
                      <select
                        value={nextStatus}
                        onChange={(e) => setNextStatus(e.target.value as AssetStatus)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white text-slate-900 focus:outline-none focus:border-orange-500"
                      >
                        {ASSET_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">
                        Status Change Date
                      </span>
                      <input
                        type="date"
                        value={statusChangeDate}
                        onChange={(e) => setStatusChangeDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                      />
                    </label>

                    {canViewFinancials && (
                      <label className="block space-y-1.5">
                        <span className="text-xs font-semibold text-slate-700">
                          Sale / Scrap Value (AUD)
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={disposalValueInput}
                          onChange={(e) => setDisposalValueInput(e.target.value)}
                          placeholder="0.00"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                        />
                      </label>
                    )}

                    <label className="block space-y-1.5 sm:col-span-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Buyer / Technician / Disposal Reason
                      </span>
                      <input
                        type="text"
                        value={disposalReasonOrParty}
                        onChange={(e) => setDisposalReasonOrParty(e.target.value)}
                        placeholder="e.g. Compressor fault — replaced with new SKOPE, or Sold via Marketplace"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                      />
                    </label>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <span className="text-xs text-slate-500">
                      Audit trail entry attributed to <strong className="text-slate-800">{actorName}</strong>
                    </span>
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold"
                    >
                      Save Status Change
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {activeTab === 'service' && (
            <div className="space-y-6">
              {canEdit && (
                <form
                  onSubmit={handleServiceSubmit}
                  className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-4"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <Wrench className="w-3.5 h-3.5 text-orange-600" aria-hidden="true" />
                    <span>Log Maintenance / Gas &amp; Filter Service</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-700">Service Date</span>
                      <input
                        type="date"
                        required
                        value={serviceDate}
                        onChange={(e) => setServiceDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-700">
                        Next Service Due Date
                      </span>
                      <input
                        type="date"
                        value={nextServiceDueDate}
                        onChange={(e) => setNextServiceDueDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-700">
                        Technician / Contractor
                      </span>
                      <input
                        type="text"
                        value={serviceTech}
                        onChange={(e) => setServiceTech(e.target.value)}
                        placeholder="e.g. Townsville Refrigeration"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
                      />
                    </label>

                    {canViewFinancials && (
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-slate-700">Cost (AUD)</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={serviceCostInput}
                          onChange={(e) => setServiceCostInput(e.target.value)}
                          placeholder="0.00"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-mono tabular-nums text-slate-900"
                        />
                      </label>
                    )}

                    <label className="block space-y-1 sm:col-span-2">
                      <span className="text-xs font-medium text-slate-700">Service Notes *</span>
                      <input
                        type="text"
                        required
                        value={serviceSummary}
                        onChange={(e) => setServiceSummary(e.target.value)}
                        placeholder="e.g. Descaled boiler, replaced water filter, tested gas regulator"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
                      />
                    </label>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                    >
                      Add Service Record
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold text-slate-900">Service History</h4>
                {asset.serviceHistory.length === 0 ? (
                  <p className="text-xs text-slate-500">No service entries logged yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {asset.serviceHistory.map((entry) => (
                      <div key={entry.id} className="p-3.5 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {formatDateAU(entry.date, timeZone)} · {entry.technician}
                          </span>
                          {canViewFinancials && entry.costAud != null && (
                            <span className="font-mono tabular-nums font-semibold text-slate-700">
                              {formatCurrencyAUD(entry.costAud)}
                            </span>
                          )}
                        </div>
                        <p className="text-slate-600">{entry.summary}</p>
                        <div className="text-[11px] text-slate-400">
                          Logged by {entry.loggedBy}
                          {entry.nextDueDate
                            ? ` · Next due ${formatDateAU(entry.nextDueDate, timeZone)}`
                            : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'docs' && (
            <div className="space-y-5">
              {canEdit && (
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg bg-slate-50 border border-slate-200">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Attach Equipment Photos or Invoices
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Photos auto-compressed · PDF invoices up to 1.5 MB
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap">
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{uploading ? 'Uploading...' : 'Upload Photo'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => void handleAttachmentUpload(e, 'photo')}
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap">
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Upload Invoice / PDF</span>
                      <input
                        type="file"
                        accept="image/*,application/pdf,.pdf"
                        multiple
                        className="hidden"
                        onChange={(e) => void handleAttachmentUpload(e, 'invoice')}
                      />
                    </label>
                  </div>
                </div>
              )}

              {uploadError && (
                <div
                  role="alert"
                  className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700"
                >
                  {uploadError}
                </div>
              )}

              <div className="space-y-3">
                <h4 className="text-xs font-semibold text-slate-900">
                  Photos ({photos.length})
                </h4>
                {photos.length === 0 ? (
                  <p className="text-xs text-slate-500 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                    <span>No photos attached yet.</span>
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {photos.map((att) => (
                      <div
                        key={att.id}
                        className="border border-slate-200 rounded-lg overflow-hidden bg-white"
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewAttachment(att)}
                          className="block w-full aspect-4/3 bg-slate-100 overflow-hidden"
                        >
                          <img
                            src={att.dataUrl}
                            alt={att.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                        <div className="p-2 flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate text-slate-700 font-medium">{att.name}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => triggerAttachmentDownload(att)}
                              aria-label={`Download ${att.name}`}
                              className="p-1 text-slate-500 hover:text-slate-900"
                            >
                              <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => onRemoveAttachment(asset.id, att.id)}
                                aria-label={`Delete ${att.name}`}
                                className="p-1 text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-3 pt-3 border-t border-slate-100">
                <h4 className="text-xs font-semibold text-slate-900">
                  Invoices &amp; Receipts ({invoices.length})
                </h4>
                {invoices.length === 0 ? (
                  <p className="text-xs text-slate-500 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                    <span>No invoice or receipt attached yet.</span>
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {invoices.map((att) => (
                      <div
                        key={att.id}
                        className="p-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText className="w-4 h-4 text-orange-600 shrink-0" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 truncate">{att.name}</div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {formatBytes(att.sizeBytes)} · {att.uploadedBy}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setPreviewAttachment(att)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                          >
                            <Eye className="w-3 h-3" aria-hidden="true" />
                            <span>Preview</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => triggerAttachmentDownload(att)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                          >
                            <Download className="w-3 h-3" aria-hidden="true" />
                            <span>Save</span>
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => onRemoveAttachment(asset.id, att.id)}
                              aria-label={`Delete ${att.name}`}
                              className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'audit' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <History className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span>Lifecycle Audit History</span>
              </div>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {[...asset.auditTrail].reverse().map((entry) => (
                  <div key={entry.id} className="p-3.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                        <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                        <span>{entry.action}</span>
                        {entry.toStatus && (
                          <span className={getStatusTextClass(entry.toStatus)}>
                            · {entry.fromStatus ? `${entry.fromStatus} → ` : ''}
                            {entry.toStatus}
                          </span>
                        )}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500">
                        {formatDateTimeAU(entry.timestamp, { timeZone })}
                      </span>
                    </div>
                    <p className="text-slate-600">{entry.note}</p>
                    <div className="text-[11px] text-slate-500">
                      By {entry.actor}
                      {entry.statusChangeDate
                        ? ` · Effective ${formatDateAU(entry.statusChangeDate, timeZone)}`
                        : ''}
                      {canViewFinancials && entry.disposalValueAud != null
                        ? ` · Value ${formatCurrencyAUD(entry.disposalValueAud)}`
                        : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {previewAttachment && (
        <div
          className="fixed inset-0 z-60 bg-slate-950/80 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewAttachment.name}`}
        >
          <div className="bg-white rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="text-sm font-semibold text-slate-900 truncate">
                {previewAttachment.name}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => triggerAttachmentDownload(previewAttachment)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewAttachment(null)}
                  aria-label="Close preview"
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center">
              {previewAttachment.mimeType.startsWith('image/') ? (
                <img
                  src={previewAttachment.dataUrl}
                  alt={previewAttachment.name}
                  referrerPolicy="no-referrer"
                  className="max-w-full max-h-[75vh] object-contain rounded"
                />
              ) : (
                <iframe
                  title={previewAttachment.name}
                  src={previewAttachment.dataUrl}
                  className="w-full h-[75vh] bg-white rounded border border-slate-200"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
