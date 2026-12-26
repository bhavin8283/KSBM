import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, FileText, Trash2, X } from 'lucide-react';
import {
  ASSET_CATEGORIES,
  ASSET_LOCATIONS,
  ASSET_STATUSES,
  type AcquisitionType,
  type AssetAttachment,
  type AssetCategory,
  type AssetStatus,
  type StoreAsset,
} from '../types';
import { formatBytes, processAttachmentFile } from '../storage';

export interface AssetFormValues {
  assetTag: string;
  category: AssetCategory;
  productSpecs: string;
  brand: string;
  model: string;
  serialNo: string;
  acquisitionType: AcquisitionType;
  purchaseDate: string;
  purchasePriceAud: number | null;
  supplierName: string;
  supplierPhone: string;
  warrantyExpiryDate: string;
  location: string;
  status: AssetStatus;
  nextServiceDueDate: string;
  serviceNotes: string;
  notes: string;
  attachments: AssetAttachment[];
}

interface AssetFormModalProps {
  mode: 'create' | 'edit';
  initialAsset?: StoreAsset;
  suggestedTag: string;
  actorName: string;
  canViewFinancials: boolean;
  canChangeStatus: boolean;
  onClose: () => void;
  onSave: (values: AssetFormValues) => void;
}

export function AssetFormModal({
  mode,
  initialAsset,
  suggestedTag,
  actorName,
  canViewFinancials,
  canChangeStatus,
  onClose,
  onSave,
}: AssetFormModalProps) {
  const [assetTag, setAssetTag] = useState(initialAsset?.assetTag ?? suggestedTag);
  const [category, setCategory] = useState<AssetCategory>(initialAsset?.category ?? 'FRIDGE');
  const [productSpecs, setProductSpecs] = useState(initialAsset?.productSpecs ?? '');
  const [brand, setBrand] = useState(initialAsset?.brand ?? '');
  const [model, setModel] = useState(initialAsset?.model ?? '');
  const [serialNo, setSerialNo] = useState(initialAsset?.serialNo ?? '');
  const [acquisitionType, setAcquisitionType] = useState<AcquisitionType>(
    initialAsset?.acquisitionType ?? 'Purchased'
  );
  const [purchaseDate, setPurchaseDate] = useState(initialAsset?.purchaseDate ?? '');
  const [purchasePriceInput, setPurchasePriceInput] = useState(
    initialAsset?.purchasePriceAud != null ? String(initialAsset.purchasePriceAud) : ''
  );
  const [supplierName, setSupplierName] = useState(initialAsset?.supplierName ?? '');
  const [supplierPhone, setSupplierPhone] = useState(initialAsset?.supplierPhone ?? '');
  const [warrantyExpiryDate, setWarrantyExpiryDate] = useState(
    initialAsset?.warrantyExpiryDate ?? ''
  );
  const initialLocation = initialAsset?.location ?? 'Shop Floor';
  const isPresetLocation = (ASSET_LOCATIONS as readonly string[]).includes(initialLocation);
  const [locationPreset, setLocationPreset] = useState(
    isPresetLocation ? initialLocation : 'CUSTOM'
  );
  const [customLocation, setCustomLocation] = useState(isPresetLocation ? '' : initialLocation);
  const [status, setStatus] = useState<AssetStatus>(initialAsset?.status ?? 'Active');
  const [nextServiceDueDate, setNextServiceDueDate] = useState(
    initialAsset?.nextServiceDueDate ?? ''
  );
  const [serviceNotes, setServiceNotes] = useState(initialAsset?.serviceNotes ?? '');
  const [notes, setNotes] = useState(initialAsset?.notes ?? '');
  const [attachments, setAttachments] = useState<AssetAttachment[]>(
    initialAsset?.attachments ?? []
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const handleFilePick = async (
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
      if (res.error) {
        setUploadError(res.error);
      } else if (res.attachment) {
        added.push(res.attachment);
      }
    }

    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
    }
    setUploading(false);
    event.target.value = '';
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!productSpecs.trim()) {
      setFormError('Product Specs / Equipment Name is required.');
      return;
    }
    if (!brand.trim()) {
      setFormError('Brand is required.');
      return;
    }
    if (!serialNo.trim()) {
      setFormError('Serial Number is required (use "HIDDEN" or "N/A" if unreadable).');
      return;
    }

    const resolvedLocation =
      locationPreset === 'CUSTOM' ? customLocation.trim() || 'Shop Floor' : locationPreset;

    const parsedPrice =
      canViewFinancials && purchasePriceInput.trim() !== ''
        ? Number(purchasePriceInput)
        : initialAsset?.purchasePriceAud ?? null;

    onSave({
      assetTag: assetTag.trim() || suggestedTag,
      category,
      productSpecs: productSpecs.trim(),
      brand: brand.trim(),
      model: model.trim(),
      serialNo: serialNo.trim(),
      acquisitionType,
      purchaseDate: acquisitionType === 'Came With Store' ? '' : purchaseDate,
      purchasePriceAud:
        parsedPrice !== null && Number.isFinite(parsedPrice) ? Math.max(0, parsedPrice) : null,
      supplierName: supplierName.trim(),
      supplierPhone: supplierPhone.trim(),
      warrantyExpiryDate,
      location: resolvedLocation,
      status,
      nextServiceDueDate,
      serviceNotes: serviceNotes.trim(),
      notes: notes.trim(),
      attachments,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="asset-form-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h3 id="asset-form-modal-title" className="text-base font-bold text-slate-900">
              {mode === 'create' ? 'Register Store Asset' : `Edit ${initialAsset?.assetTag}`}
            </h3>
            <p className="text-xs text-slate-500">
              Equipment details, warranty, location, service interval, and documents
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close asset form"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-5">
          {formError && (
            <div
              role="alert"
              className="px-4 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800"
            >
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Asset Tag / ID</span>
              <input
                type="text"
                value={assetTag}
                onChange={(e) => setAssetTag(e.target.value)}
                placeholder="KS-AST-020"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Category / Type</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as AssetCategory)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 bg-white focus:outline-none focus:border-orange-500"
              >
                {ASSET_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Status</span>
              <select
                value={status}
                disabled={mode === 'edit' && !canChangeStatus}
                onChange={(e) => setStatus(e.target.value as AssetStatus)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 bg-white disabled:bg-slate-100 focus:outline-none focus:border-orange-500"
              >
                {ASSET_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-xs font-semibold text-slate-700">
                Product Specs / Equipment Name *
              </span>
              <input
                type="text"
                required
                value={productSpecs}
                onChange={(e) => setProductSpecs(e.target.value)}
                placeholder="e.g. GLASS DOOR FRIDGE or TWO GROUP COFFEE MACHINE"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Brand *</span>
              <input
                type="text"
                required
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g. SKOPE, ATOSA, EXPOBAR"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Model</span>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. FDM1500i"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Serial Number *</span>
              <input
                type="text"
                required
                value={serialNo}
                onChange={(e) => setSerialNo(e.target.value)}
                placeholder="Serial No."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
              />
            </label>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-700">Physical Location</span>
              <div className="flex gap-2">
                <select
                  value={locationPreset}
                  onChange={(e) => setLocationPreset(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 bg-white focus:outline-none focus:border-orange-500"
                >
                  {ASSET_LOCATIONS.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                  <option value="CUSTOM">Custom Location...</option>
                </select>
                {locationPreset === 'CUSTOM' && (
                  <input
                    type="text"
                    value={customLocation}
                    onChange={(e) => setCustomLocation(e.target.value)}
                    placeholder="Enter location"
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                )}
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-700">Acquisition Type</span>
              <div className="flex p-1 bg-slate-100 rounded-lg">
                {(['Purchased', 'Came With Store'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setAcquisitionType(opt)}
                    className={`flex-1 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      acquisitionType === opt
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Purchase Date {acquisitionType === 'Came With Store' ? '(Optional)' : ''}
              </span>
              <input
                type="date"
                value={purchaseDate}
                disabled={acquisitionType === 'Came With Store'}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono text-slate-900 disabled:bg-slate-100 disabled:text-slate-400 focus:outline-none focus:border-orange-500"
              />
            </label>

            {canViewFinancials ? (
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">
                  Purchase Price (AUD, Optional)
                </span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={purchasePriceInput}
                  onChange={(e) => setPurchasePriceInput(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                />
              </label>
            ) : (
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-700">
                  Purchase Price (AUD)
                </span>
                <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-500">
                  Restricted (Financials permission required)
                </div>
              </div>
            )}

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Supplier / Installer Name
              </span>
              <input
                type="text"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="e.g. Nisbets / CoolTech Townsville"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Supplier / Tech Phone
              </span>
              <input
                type="tel"
                value={supplierPhone}
                onChange={(e) => setSupplierPhone(e.target.value)}
                placeholder="(07) 4700 0000"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Warranty Expiry Date</span>
              <input
                type="date"
                value={warrantyExpiryDate}
                onChange={(e) => setWarrantyExpiryDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
              />
            </label>
          </div>

          <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Next Service / Filter Check Due
              </span>
              <input
                type="date"
                value={nextServiceDueDate}
                onChange={(e) => setNextServiceDueDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
              />
            </label>

            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-xs font-semibold text-slate-700">Maintenance / Service Notes</span>
              <input
                type="text"
                value={serviceNotes}
                onChange={(e) => setServiceNotes(e.target.value)}
                placeholder="e.g. Clean condenser coils every 90 days; check water filter"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
              />
            </label>

            <label className="block space-y-1.5 sm:col-span-3">
              <span className="text-xs font-semibold text-slate-700">General Notes</span>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional asset background, key/remote location, electrical circuit, insurance or ownership notes..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-orange-500 resize-y"
              />
            </label>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-semibold text-slate-900">
                  Photos &amp; Invoices / Receipts
                </h4>
                <p className="text-xs text-slate-500">
                  Images are automatically compressed; PDF receipts up to 1.5 MB supported.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap">
                  <Camera className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>{uploading ? 'Processing...' : 'Add Photos'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => void handleFilePick(e, 'photo')}
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap">
                  <FileText className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>Add Invoice / PDF</span>
                  <input
                    type="file"
                    accept="image/*,application/pdf,.pdf"
                    multiple
                    className="hidden"
                    onChange={(e) => void handleFilePick(e, 'invoice')}
                  />
                </label>
              </div>
            </div>

            {uploadError && (
              <div
                role="alert"
                className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700"
              >
                {uploadError}
              </div>
            )}

            {attachments.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-slate-200 bg-slate-50"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {att.mimeType.startsWith('image/') ? (
                        <img
                          src={att.dataUrl}
                          alt={att.name}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded bg-white border border-slate-200 flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4 text-orange-600" aria-hidden="true" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 truncate">
                          {att.name}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {att.kind === 'photo' ? 'Photo' : 'Invoice / Receipt'} ·{' '}
                          {formatBytes(att.sizeBytes)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                      }
                      aria-label={`Remove ${att.name}`}
                      className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold"
            >
              {mode === 'create' ? 'Save Asset' : 'Update Asset'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
