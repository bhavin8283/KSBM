import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { MasterSettingsBanner } from '../../components/MasterSettingsBanner';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import {
  downloadCSV,
  downloadJSON,
  exportKwikStopPDF,
  triggerPrint,
} from '../../shared/exportUtils';
import { formatCurrencyAUD, formatDateAU, formatISODateAU } from '../../shared/formatters';
import { KSBM_CLOUD_SYNC_EVENT } from '../../shared/supabaseSync';
import type { AssetRegisterSummary } from '../../types';
import { AssetDetailDrawer } from './components/AssetDetailDrawer';
import { AssetFormModal, type AssetFormValues } from './components/AssetFormModal';
import {
  computeAssetSummary,
  formatBytes,
  getAssetRegisterDashboardSummary,
  getNextAssetTag,
  getStorageUsageInfo,
  hasMissingPhotoOrInvoice,
  isServiceDueOrOverdue,
  loadAssets,
  parseAssetBackupJson,
  resetAssetsToSeed,
  saveAssets,
} from './storage';
import {
  ASSET_CATEGORIES,
  ASSET_STATUSES,
  type AssetAttachment,
  type AssetCategory,
  type AssetRegisterBackup,
  type AssetStatus,
  type StoreAsset,
} from './types';

export { getAssetRegisterDashboardSummary };

export interface AssetRegisterModuleProps {
  onBackToDashboard?: () => void;
  onSummaryChange?: (summary: AssetRegisterSummary) => void;
  onOpenMasterSettings?: () => void;
}

type StatusFilter = 'All' | AssetStatus;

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

export function AssetRegisterModule({
  onBackToDashboard,
  onSummaryChange,
  onOpenMasterSettings,
}: AssetRegisterModuleProps) {
  const { currentUser } = useAuth();
  const { businessConfig } = useStore();
  const canOpenMasterSettings = Boolean(currentUser?.permissions.adminSettings);

  const [assets, setAssets] = useState<StoreAsset[]>(() => loadAssets());
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [categoryFilter, setCategoryFilter] = useState<'All' | AssetCategory>('All');
  const [brandFilter, setBrandFilter] = useState<string>('All');
  const [locationFilter, setLocationFilter] = useState<string>('All');
  const [onlyMissingDocs, setOnlyMissingDocs] = useState(false);
  const [onlyServiceDue, setOnlyServiceDue] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [formModalState, setFormModalState] = useState<{
    mode: 'create' | 'edit';
    asset?: StoreAsset;
  } | null>(null);
  const [showDataModal, setShowDataModal] = useState(false);
  const [confirmResetSeed, setConfirmResetSeed] = useState(false);

  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);

  const actorName = currentUser?.name ?? 'Store Staff';
  const timeZone = businessConfig.timezone || 'Australia/Brisbane';
  const perms = currentUser?.permissions.assets ?? {
    access: true,
    canAddEdit: false,
    canChangeStatus: false,
    canDelete: false,
    canViewFinancials: false,
    canExport: false,
  };

  useEffect(() => {
    onSummaryChange?.(computeAssetSummary(assets));
  }, [assets, onSummaryChange]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(assets.map((a) => a.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [assets]);

  useEffect(() => {
    const handleCloudSync = (event: Event) => {
      const detail = (event as CustomEvent<{ target?: string }>).detail;
      if (detail?.target === 'assets' || detail?.target === 'all') {
        setAssets(loadAssets());
      }
    };
    window.addEventListener(KSBM_CLOUD_SYNC_EVENT, handleCloudSync);
    return () => window.removeEventListener(KSBM_CLOUD_SYNC_EVENT, handleCloudSync);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const persistAssets = (next: StoreAsset[], successMessage?: string) => {
    const result = saveAssets(next, { actorName });
    if (!result.ok) {
      setNotice({
        type: 'error',
        message: result.error ?? 'Failed to save asset register.',
      });
      return false;
    }
    setAssets(next);
    if (successMessage) {
      setNotice({ type: 'success', message: successMessage });
    }
    return true;
  };

  const summary = useMemo(() => computeAssetSummary(assets), [assets]);
  const storageInfo = useMemo(() => getStorageUsageInfo(), [assets]);

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = {
      All: assets.length,
      Active: 0,
      Inactive: 0,
      Sold: 0,
      Broken: 0,
      Removed: 0,
    };
    for (const item of assets) {
      counts[item.status] += 1;
    }
    return counts;
  }, [assets]);

  const distinctBrands = useMemo(() => {
    const map = new Map<string, string>();
    for (const asset of assets) {
      const trimmed = asset.brand.trim();
      if (trimmed && !map.has(trimmed.toLowerCase())) {
        map.set(trimmed.toLowerCase(), trimmed);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [assets]);

  const distinctLocations = useMemo(() => {
    const map = new Map<string, string>();
    for (const asset of assets) {
      const trimmed = asset.location.trim();
      if (trimmed && !map.has(trimmed.toLowerCase())) {
        map.set(trimmed.toLowerCase(), trimmed);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [assets]);

  const distinctCategories = useMemo(() => {
    const present = new Set<AssetCategory>();
    for (const asset of assets) {
      present.add(asset.category);
    }
    return ASSET_CATEGORIES.filter((cat) => present.has(cat));
  }, [assets]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      statusFilter !== 'All' ||
      categoryFilter !== 'All' ||
      brandFilter !== 'All' ||
      locationFilter !== 'All' ||
      onlyMissingDocs ||
      onlyServiceDue
  );

  const handleClearFilters = () => {
    setSearchQuery('');
    setStatusFilter('All');
    setCategoryFilter('All');
    setBrandFilter('All');
    setLocationFilter('All');
    setOnlyMissingDocs(false);
    setOnlyServiceDue(false);
  };

  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return assets.filter((asset) => {
      if (statusFilter !== 'All' && asset.status !== statusFilter) return false;
      if (categoryFilter !== 'All' && asset.category !== categoryFilter) return false;
      if (
        brandFilter !== 'All' &&
        asset.brand.trim().toLowerCase() !== brandFilter.toLowerCase()
      ) {
        return false;
      }
      if (
        locationFilter !== 'All' &&
        asset.location.trim().toLowerCase() !== locationFilter.toLowerCase()
      ) {
        return false;
      }
      if (onlyMissingDocs && !hasMissingPhotoOrInvoice(asset)) return false;
      if (onlyServiceDue) {
        const svc = isServiceDueOrOverdue(asset);
        if (svc !== 'overdue' && svc !== 'due_soon') return false;
      }
      if (!q) return true;

      const haystack = [
        asset.assetTag,
        asset.category,
        asset.productSpecs,
        asset.brand,
        asset.model,
        asset.serialNo,
        asset.location,
        asset.supplierName,
        asset.serviceNotes,
        asset.notes || '',
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [
    assets,
    searchQuery,
    statusFilter,
    categoryFilter,
    brandFilter,
    locationFilter,
    onlyMissingDocs,
    onlyServiceDue,
  ]);

  const selectedAssets = useMemo(
    () => assets.filter((a) => selectedIds.has(a.id)),
    [assets, selectedIds]
  );

  const exportTargets = selectedAssets.length > 0 ? selectedAssets : filteredAssets;

  const allVisibleSelected =
    filteredAssets.length > 0 && filteredAssets.every((a) => selectedIds.has(a.id));
  const someVisibleSelected =
    filteredAssets.some((a) => selectedIds.has(a.id)) && !allVisibleSelected;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredAssets.forEach((a) => next.delete(a.id));
      } else {
        filteredAssets.forEach((a) => next.add(a.id));
      }
      return next;
    });
  };

  const toggleRowSelection = (assetId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });
  };

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? null,
    [assets, selectedAssetId]
  );

  const handleSaveAssetForm = (values: AssetFormValues) => {
    const nowIso = new Date().toISOString();

    if (formModalState?.mode === 'edit' && formModalState.asset) {
      const target = formModalState.asset;
      const statusChanged = target.status !== values.status;

      const updatedAsset: StoreAsset = {
        ...target,
        ...values,
        statusChangeDate: statusChanged
          ? formatISODateAU(new Date(), timeZone)
          : target.statusChangeDate,
        updatedAt: nowIso,
        auditTrail: [
          ...target.auditTrail,
          {
            id: `aud-${Date.now().toString(36)}`,
            timestamp: nowIso,
            actor: actorName,
            action: statusChanged ? 'Status Changed' : 'Updated',
            fromStatus: statusChanged ? target.status : undefined,
            toStatus: statusChanged ? values.status : undefined,
            note: statusChanged
              ? `Updated asset details and changed status from ${target.status} to ${values.status}`
              : 'Updated asset specification & lifecycle details',
          },
        ],
      };

      const nextList = assets.map((item) => (item.id === target.id ? updatedAsset : item));
      if (persistAssets(nextList, `Updated ${updatedAsset.assetTag} (${updatedAsset.productSpecs}).`)) {
        setFormModalState(null);
      }
      return;
    }

    const newAsset: StoreAsset = {
      id: `asset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      ...values,
      statusChangeDate: values.status === 'Active' ? '' : formatISODateAU(new Date(), timeZone),
      disposalValueAud: null,
      disposalReasonOrParty: '',
      lastServiceDate: '',
      serviceHistory: [],
      auditTrail: [
        {
          id: `aud-${Date.now().toString(36)}`,
          timestamp: nowIso,
          actor: actorName,
          action: 'Created',
          toStatus: values.status,
          note: `Registered ${values.brand} ${values.model || values.productSpecs} (${values.acquisitionType})`,
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const nextList = [...assets, newAsset];
    if (persistAssets(nextList, `Registered ${newAsset.assetTag} (${newAsset.productSpecs}).`)) {
      setFormModalState(null);
      setSelectedAssetId(newAsset.id);
    }
  };

  const handleChangeStatus = (
    assetId: string,
    payload: {
      nextStatus: AssetStatus;
      statusChangeDate: string;
      disposalValueAud: number | null;
      disposalReasonOrParty: string;
    }
  ) => {
    const nowIso = new Date().toISOString();
    const nextList = assets.map((item) => {
      if (item.id !== assetId) return item;
      return {
        ...item,
        status: payload.nextStatus,
        statusChangeDate: payload.statusChangeDate,
        disposalValueAud: payload.disposalValueAud,
        disposalReasonOrParty: payload.disposalReasonOrParty,
        updatedAt: nowIso,
        auditTrail: [
          ...item.auditTrail,
          {
            id: `aud-${Date.now().toString(36)}`,
            timestamp: nowIso,
            actor: actorName,
            action: 'Status Changed' as const,
            fromStatus: item.status,
            toStatus: payload.nextStatus,
            statusChangeDate: payload.statusChangeDate,
            disposalValueAud: payload.disposalValueAud,
            partyOrReason: payload.disposalReasonOrParty,
            note: payload.disposalReasonOrParty
              ? `${item.status} → ${payload.nextStatus}: ${payload.disposalReasonOrParty}`
              : `Status updated from ${item.status} to ${payload.nextStatus}`,
          },
        ],
      };
    });

    persistAssets(nextList, `Updated asset status to ${payload.nextStatus}.`);
  };

  const handleLogService = (
    assetId: string,
    payload: {
      date: string;
      technician: string;
      summary: string;
      costAud: number | null;
      nextDueDate: string;
    }
  ) => {
    const nowIso = new Date().toISOString();
    const nextList = assets.map((item) => {
      if (item.id !== assetId) return item;
      const entry = {
        id: `svc-${Date.now().toString(36)}`,
        date: payload.date,
        technician: payload.technician,
        summary: payload.summary,
        costAud: payload.costAud,
        nextDueDate: payload.nextDueDate || undefined,
        loggedBy: actorName,
        loggedAt: nowIso,
      };
      return {
        ...item,
        lastServiceDate: payload.date,
        nextServiceDueDate: payload.nextDueDate || item.nextServiceDueDate,
        serviceHistory: [entry, ...item.serviceHistory],
        updatedAt: nowIso,
        auditTrail: [
          ...item.auditTrail,
          {
            id: `aud-${Date.now().toString(36)}`,
            timestamp: nowIso,
            actor: actorName,
            action: 'Service Logged' as const,
            note: `${payload.technician}: ${payload.summary}`,
          },
        ],
      };
    });

    persistAssets(nextList, 'Service & maintenance record logged.');
  };

  const handleAddAttachments = (assetId: string, added: AssetAttachment[]) => {
    const nowIso = new Date().toISOString();
    const nextList = assets.map((item) => {
      if (item.id !== assetId) return item;
      return {
        ...item,
        attachments: [...item.attachments, ...added],
        updatedAt: nowIso,
        auditTrail: [
          ...item.auditTrail,
          {
            id: `aud-${Date.now().toString(36)}`,
            timestamp: nowIso,
            actor: actorName,
            action: 'Attachment Added' as const,
            note: `Added ${added.length} file(s): ${added.map((a) => a.name).join(', ')}`,
          },
        ],
      };
    });

    persistAssets(nextList, `Attached ${added.length} file(s).`);
  };

  const handleRemoveAttachment = (assetId: string, attachmentId: string) => {
    const nowIso = new Date().toISOString();
    const nextList = assets.map((item) => {
      if (item.id !== assetId) return item;
      const targetAtt = item.attachments.find((a) => a.id === attachmentId);
      return {
        ...item,
        attachments: item.attachments.filter((a) => a.id !== attachmentId),
        updatedAt: nowIso,
        auditTrail: [
          ...item.auditTrail,
          {
            id: `aud-${Date.now().toString(36)}`,
            timestamp: nowIso,
            actor: actorName,
            action: 'Attachment Removed' as const,
            note: `Removed attachment: ${targetAtt?.name ?? attachmentId}`,
          },
        ],
      };
    });

    persistAssets(nextList, 'Attachment removed.');
  };

  const handleDeleteAsset = (assetId: string) => {
    const target = assets.find((a) => a.id === assetId);
    const nextList = assets.filter((a) => a.id !== assetId);
    if (persistAssets(nextList, `Deleted ${target?.assetTag ?? 'asset'} from register.`)) {
      setSelectedAssetId(null);
    }
  };

  const handleExportCsv = () => {
    const dateStamp = formatISODateAU(new Date(), timeZone);
    const headers = [
      'Asset Tag',
      'Status',
      'Category',
      'Product Specs',
      'Brand',
      'Model',
      'Serial No',
      'Acquisition Type',
      'Purchase Date',
      ...(perms.canViewFinancials ? ['Purchase Price (AUD)'] : []),
      'Location',
      'Warranty Expiry',
      'Next Service Due',
      'Maintenance Notes',
      'General Notes',
      'Photos',
      'Invoices',
    ];

    const rows = exportTargets.map((asset) => [
      asset.assetTag,
      asset.status,
      asset.category,
      asset.productSpecs,
      asset.brand,
      asset.model,
      asset.serialNo,
      asset.acquisitionType,
      asset.acquisitionType === 'Came With Store'
        ? 'CAME WITH STORE'
        : asset.purchaseDate
          ? formatDateAU(asset.purchaseDate, timeZone)
          : '',
      ...(perms.canViewFinancials
        ? [asset.purchasePriceAud != null ? asset.purchasePriceAud.toFixed(2) : '']
        : []),
      asset.location,
      asset.warrantyExpiryDate ? formatDateAU(asset.warrantyExpiryDate, timeZone) : '',
      asset.nextServiceDueDate ? formatDateAU(asset.nextServiceDueDate, timeZone) : '',
      asset.serviceNotes || '',
      asset.notes || '',
      asset.attachments.filter((a) => a.kind === 'photo').length,
      asset.attachments.filter((a) => a.kind === 'invoice').length,
    ]);

    downloadCSV(`kwik-stop-asset-register-${dateStamp}.csv`, headers, rows);
    setNotice({
      type: 'success',
      message: `Exported ${exportTargets.length} ${
        selectedAssets.length > 0 ? 'selected ' : ''
      }asset(s) to CSV.`,
    });
  };

  const handleExportPdf = () => {
    const dateStamp = formatISODateAU(new Date(), timeZone);
    const selectionScope =
      selectedAssets.length > 0
        ? `Selected assets (${exportTargets.length} of ${assets.length})`
        : `Filtered view (${exportTargets.length} of ${assets.length} registered assets) · Status: ${statusFilter}`;

    exportKwikStopPDF({
      filename: `kwik-stop-asset-register-${dateStamp}.pdf`,
      title: 'Store Equipment & Asset Register',
      subtitle: selectionScope,
      storeName: businessConfig.storeName,
      storeAddress: businessConfig.address,
      storeAbn: businessConfig.abn,
      storePhone: businessConfig.phone,
      generatedBy: actorName,
      summaryStats: [
        { label: 'Exported Rows', value: String(exportTargets.length) },
        { label: 'Active Units', value: String(summary.activeCount) },
        { label: 'Broken / Inactive', value: String(summary.brokenOrInactiveCount) },
        { label: 'Service Due', value: String(summary.serviceDueCount) },
      ],
      columns: [
        { header: 'Tag / Date', widthRatio: 1.1 },
        { header: 'Category / Specs', widthRatio: 2.1 },
        { header: 'Brand / Model', widthRatio: 1.5 },
        { header: 'Serial No.', widthRatio: 1.6 },
        { header: 'Location', widthRatio: 1.1 },
        { header: 'Status', widthRatio: 0.9 },
      ],
      rows: exportTargets.map((a) => [
        `${a.assetTag}\n${
          a.acquisitionType === 'Came With Store'
            ? 'CAME WITH STORE'
            : a.purchaseDate
              ? formatDateAU(a.purchaseDate, timeZone)
              : '—'
        }`,
        `${a.category}\n${a.productSpecs}`,
        `${a.brand}${a.model ? `\n${a.model}` : ''}`,
        a.serialNo,
        a.location,
        a.status,
      ]),
      notes:
        'Includes Kwik Stop fixed & commercial equipment register. Serial numbers and acquisition records retained for insurance, warranty, and council audits.',
    });
    setNotice({
      type: 'success',
      message: `Generated A4 Asset Register PDF (${exportTargets.length} asset${
        exportTargets.length === 1 ? '' : 's'
      }).`,
    });
  };

  const handleExportJson = () => {
    const dateStamp = formatISODateAU(new Date(), timeZone);
    const payload: AssetRegisterBackup = {
      version: 1,
      exportedAt: new Date().toISOString(),
      storeId: businessConfig.storeId,
      assets: exportTargets,
    };
    downloadJSON(`kwik-stop-assets-${dateStamp}.json`, payload);
    setNotice({
      type: 'success',
      message: `Exported ${exportTargets.length} ${
        selectedAssets.length > 0 ? 'selected ' : ''
      }asset(s) to JSON.`,
    });
  };

  const handleExportFullJsonBackup = () => {
    const dateStamp = formatISODateAU(new Date(), timeZone);
    const payload: AssetRegisterBackup = {
      version: 1,
      exportedAt: new Date().toISOString(),
      storeId: businessConfig.storeId,
      assets,
    };
    downloadJSON(`kwik-stop-assets-full-backup-${dateStamp}.json`, payload);
    setNotice({ type: 'success', message: 'Downloaded full JSON backup including all assets.' });
  };

  const handleRestoreJsonFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = parseAssetBackupJson(text);
      if (!parsed.ok || !parsed.assets) {
        setNotice({ type: 'error', message: parsed.error ?? 'Invalid JSON backup.' });
        return;
      }
      if (
        persistAssets(
          parsed.assets,
          `Restored ${parsed.assets.length} asset records from JSON backup.`
        )
      ) {
        setShowDataModal(false);
      }
    } catch {
      setNotice({ type: 'error', message: 'Could not read selected backup file.' });
    }
  };

  const handleConfirmResetDefaults = () => {
    const seeded = resetAssetsToSeed(actorName);
    setAssets(seeded);
    setSelectedAssetId(null);
    setConfirmResetSeed(false);
    setShowDataModal(false);
    setNotice({
      type: 'success',
      message: 'Asset register reset to all 19 default Kwik Stop store assets.',
    });
  };

  return (
    <div className="space-y-6">
      {/* Header & Primary Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          {onBackToDashboard && (
            <button
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 mb-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to Overview</span>
            </button>
          )}
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Asset Register &amp; Equipment Lifecycle
          </h2>
          <p className="text-sm text-slate-600">
            {businessConfig.storeName} — {businessConfig.address} · Serial numbers, warranties,
            servicing &amp; receipts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 print:hidden">
          {perms.canExport && (
            <>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span>
                  {selectedAssets.length > 0
                    ? `Export Selected (${selectedAssets.length}) CSV`
                    : 'Export CSV'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span>
                  {selectedAssets.length > 0
                    ? `Export Selected (${selectedAssets.length}) PDF`
                    : 'Export A4 PDF'}
                </span>
              </button>

              <button
                type="button"
                onClick={triggerPrint}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span>
                  {selectedAssets.length > 0
                    ? `Print Selected (${selectedAssets.length})`
                    : 'Print'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span>
                  {selectedAssets.length > 0
                    ? `Export Selected (${selectedAssets.length}) JSON`
                    : 'Export JSON'}
                </span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowDataModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap"
          >
            <Database className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            <span>Backup / Reset</span>
          </button>

          {perms.canAddEdit && (
            <button
              type="button"
              onClick={() => setFormModalState({ mode: 'create' })}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Register Asset</span>
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            notice.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{notice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notification"
            className="p-1 rounded hover:bg-black/5"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Active Equipment</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {summary.activeCount}{' '}
            <span className="text-sm font-normal text-slate-400">/ {summary.totalAssets}</span>
          </div>
          <div className="text-xs text-emerald-700 font-medium">Operational on site</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Broken / Inactive</div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              summary.brokenOrInactiveCount > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {summary.brokenOrInactiveCount}
          </div>
          <div className="text-xs text-slate-500">Units needing repair or review</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Service Due / Overdue</div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              summary.serviceDueCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {summary.serviceDueCount}
          </div>
          <div className="text-xs text-slate-500">Due within 14 days or overdue</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Missing Photo / Invoice</div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              summary.missingDocsCount > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {summary.missingDocsCount}
          </div>
          <div className="text-xs text-slate-500">Active assets missing documents</div>
        </div>
      </section>

      {/* Search, Filter Tabs & Register Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3 print:hidden">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['All', ...ASSET_STATUSES] as StatusFilter[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st}{' '}
                  <span className="font-mono tabular-nums text-slate-400 ml-1">
                    {statusCounts[st]}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[210px]">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search brand, model, serial, location, notes..."
                  aria-label="Search assets"
                  className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-orange-500"
                />
              </div>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'All' | AssetCategory)}
                aria-label="Filter by product type"
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-orange-500"
              >
                <option value="All">All Types</option>
                {distinctCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <select
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value)}
                aria-label="Filter by brand"
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-orange-500"
              >
                <option value="All">All Brands</option>
                {distinctBrands.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>

              <select
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                aria-label="Filter by location"
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-orange-500"
              >
                <option value="All">All Locations</option>
                {distinctLocations.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setOnlyMissingDocs((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium transition-colors whitespace-nowrap ${
                  onlyMissingDocs
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Missing Photo / Invoice</span>
              </button>

              <button
                type="button"
                onClick={() => setOnlyServiceDue((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium transition-colors whitespace-nowrap ${
                  onlyServiceDue
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Service Due</span>
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear Filters</span>
                </button>
              )}
            </div>

            <div className="font-mono tabular-nums text-slate-500">
              Showing {filteredAssets.length} of {assets.length} assets
            </div>
          </div>
        </div>

        {selectedAssets.length > 0 && (
          <div className="px-4 py-2.5 bg-orange-50/80 border-b border-orange-200 flex flex-wrap items-center justify-between gap-3 text-xs print:hidden">
            <div className="flex items-center gap-3">
              <span className="font-semibold text-orange-950 font-mono tabular-nums">
                {selectedAssets.length} selected
              </span>
              <span className="text-orange-800">
                Export and Print buttons will include only the ticked assets.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="font-semibold text-orange-700 hover:text-orange-900 underline underline-offset-2"
            >
              Clear Selection
            </button>
          </div>
        )}

        {filteredAssets.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-900">No matching store assets</p>
            <p className="text-xs text-slate-500">
              Clear active search or column filters, or register a new piece of equipment.
            </p>
            <button
              type="button"
              onClick={handleClearFilters}
              className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
            >
              Clear Filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 pl-4 pr-2 w-10 print:hidden">
                    <input
                      ref={selectAllCheckboxRef}
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      aria-label="Select All (Visible)"
                      title="Select All (Visible)"
                      className="h-4 w-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500 cursor-pointer"
                    />
                  </th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Tag / Acquired</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Equipment &amp; Type</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Brand / Model</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Serial No.</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Location</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Service &amp; Docs</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Status</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap print:hidden">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredAssets.map((asset) => {
                  const photoCount = asset.attachments.filter((a) => a.kind === 'photo').length;
                  const invoiceCount = asset.attachments.filter(
                    (a) => a.kind === 'invoice'
                  ).length;
                  const serviceState = isServiceDueOrOverdue(asset);
                  const isTicked = selectedIds.has(asset.id);
                  const hideOnPrint = selectedAssets.length > 0 && !isTicked;

                  return (
                    <tr
                      key={asset.id}
                      onClick={() => setSelectedAssetId(asset.id)}
                      className={`cursor-pointer transition-colors ${
                        isTicked ? 'bg-orange-50/40 hover:bg-orange-50/70' : 'hover:bg-slate-50'
                      } ${hideOnPrint ? 'print:hidden' : ''}`}
                    >
                      <td
                        className="py-3 pl-4 pr-2 w-10 print:hidden"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isTicked}
                          onChange={() => toggleRowSelection(asset.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Select ${asset.assetTag} ${asset.productSpecs}`}
                          className="h-4 w-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500 cursor-pointer"
                        />
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">
                          {asset.assetTag}
                        </div>
                        <div className="font-mono tabular-nums text-[11px] text-slate-500">
                          {asset.acquisitionType === 'Came With Store'
                            ? 'CAME WITH STORE'
                            : asset.purchaseDate
                              ? formatDateAU(asset.purchaseDate, timeZone)
                              : '—'}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{asset.productSpecs}</div>
                        <div className="text-[11px] text-slate-500">
                          {asset.category}
                          {perms.canViewFinancials && asset.purchasePriceAud != null
                            ? ` · ${formatCurrencyAUD(asset.purchasePriceAud)}`
                            : ''}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-medium text-slate-900">{asset.brand}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {asset.model || '—'}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                        {asset.serialNo}
                      </td>

                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {asset.location}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono tabular-nums text-slate-600">
                          {photoCount} photo · {invoiceCount} inv
                        </div>
                        {serviceState === 'overdue' ? (
                          <div className="text-[11px] font-semibold text-red-700">
                            Service Overdue
                          </div>
                        ) : serviceState === 'due_soon' ? (
                          <div className="text-[11px] font-semibold text-amber-700">
                            Service Due Soon
                          </div>
                        ) : asset.nextServiceDueDate ? (
                          <div className="text-[11px] font-mono text-slate-400">
                            Due {formatDateAU(asset.nextServiceDueDate, timeZone)}
                          </div>
                        ) : null}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`font-semibold ${getStatusTextClass(asset.status)}`}>
                          {asset.status}
                        </span>
                      </td>

                      <td
                        className="py-3 px-4 text-right whitespace-nowrap print:hidden"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedAssetId(asset.id)}
                          className="font-semibold text-orange-600 hover:text-orange-700"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Asset Form Modal */}
      {formModalState && (
        <AssetFormModal
          mode={formModalState.mode}
          initialAsset={formModalState.asset}
          suggestedTag={getNextAssetTag(assets)}
          actorName={actorName}
          canViewFinancials={perms.canViewFinancials}
          canChangeStatus={perms.canChangeStatus}
          onClose={() => setFormModalState(null)}
          onSave={handleSaveAssetForm}
        />
      )}

      {/* Asset Detail Drawer */}
      {selectedAsset && (
        <AssetDetailDrawer
          asset={selectedAsset}
          actorName={actorName}
          timeZone={timeZone}
          canEdit={perms.canAddEdit}
          canChangeStatus={perms.canChangeStatus}
          canDelete={perms.canDelete}
          canViewFinancials={perms.canViewFinancials}
          onClose={() => setSelectedAssetId(null)}
          onOpenEdit={(assetToEdit) =>
            setFormModalState({ mode: 'edit', asset: assetToEdit })
          }
          onDeleteAsset={handleDeleteAsset}
          onChangeStatus={handleChangeStatus}
          onLogService={handleLogService}
          onAddAttachments={handleAddAttachments}
          onRemoveAttachment={handleRemoveAttachment}
        />
      )}

      {/* Backup, Restore & Reset Modal */}
      {showDataModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="asset-data-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 id="asset-data-modal-title" className="text-base font-bold text-slate-900">
                Asset Register Backup &amp; Storage
              </h3>
              <button
                type="button"
                onClick={() => {
                  setConfirmResetSeed(false);
                  setShowDataModal(false);
                }}
                aria-label="Close backup modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-xs">
              <MasterSettingsBanner
                compact
                title="Store Identity, Timezone & System-Wide Backup in Master Settings"
                statusPills={[
                  { label: 'Store', value: businessConfig.storeName || 'Kwik Stop', tone: 'slate' },
                  { label: 'Timezone', value: businessConfig.timezone || 'Australia/Brisbane', tone: 'blue' },
                ]}
                onOpenMasterSettings={() => {
                  setShowDataModal(false);
                  onOpenMasterSettings?.();
                }}
                canOpenMasterSettings={canOpenMasterSettings}
              />

              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Local Storage Usage</span>
                  <span className="font-mono tabular-nums text-slate-600">
                    {formatBytes(storageInfo.assetsBytes)} / {formatBytes(storageInfo.quotaBytes)}{' '}
                    ({storageInfo.usagePercent}%)
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      storageInfo.usagePercent > 80 ? 'bg-red-600' : 'bg-orange-600'
                    }`}
                    style={{ width: `${storageInfo.usagePercent}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Attachments account for {formatBytes(storageInfo.attachmentsBytes)}. Export a
                  JSON backup regularly to preserve photos and PDF receipts.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handleExportFullJsonBackup}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-semibold text-slate-800"
                >
                  <Download className="w-4 h-4 text-slate-500" aria-hidden="true" />
                  <span>Full JSON Backup</span>
                </button>

                {perms.canAddEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => restoreInputRef.current?.click()}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-semibold text-slate-800"
                    >
                      <Upload className="w-4 h-4 text-slate-500" aria-hidden="true" />
                      <span>Restore JSON Backup</span>
                    </button>
                    <input
                      ref={restoreInputRef}
                      type="file"
                      accept="application/json,.json"
                      className="hidden"
                      onChange={(e) => void handleRestoreJsonFile(e)}
                    />
                  </>
                )}
              </div>

              {perms.canDelete && (
                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <div className="font-semibold text-slate-900">Reset / Re-seed 19 Defaults</div>
                  <p className="text-slate-500">
                    Restores the 19 original Kwik Stop equipment entries (fridges, freezers, coffee
                    machine, deepfryer, griddle, AC units, TVs, and Hikvision CCTV NVR).
                  </p>

                  {!confirmResetSeed ? (
                    <button
                      type="button"
                      onClick={() => setConfirmResetSeed(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 font-semibold text-red-700"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Reset to 19 Default Assets</span>
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-red-50 border border-red-200">
                      <span className="font-medium text-red-800">
                        Overwrite current register with 19 defaults?
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmResetSeed(false)}
                          className="px-3 py-1 rounded bg-white border border-slate-200 font-semibold text-slate-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleConfirmResetDefaults}
                          className="px-3 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-semibold"
                        >
                          Confirm Reset
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
