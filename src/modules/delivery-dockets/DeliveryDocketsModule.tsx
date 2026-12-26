import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  FileText,
  Settings as SettingsIcon,
  Truck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import { dispatchDocketEmail } from '../../services/emailService';
import { AU_TIMEZONE } from '../../shared/formatters';
import {
  print80mmReceipt,
  type ThermalReceiptPayload,
} from '../../shared/thermalPrinter';
import type { DeliveryDocketSummary } from '../../types';
import { A4DocketDocument, A4DocketModal } from './components/A4DocketModal';
import { DashboardView } from './components/DashboardView';
import { DocketFormView } from './components/DocketFormView';
import { ModuleToastContainer, type ToastItem } from './components/ModuleToast';
import { PackingSlip80mmModal } from './components/PackingSlip80mmModal';
import { SettingsView, type SettingsTabKey } from './components/SettingsView';
import {
  DEFAULT_BOTG_SETTINGS,
  deleteBotgCustomer,
  deleteBotgDocket,
  deleteBotgProduct,
  fetchAllBotgData,
  fetchDeliveryDocketsDashboardSummary,
  getDeliveryDocketsDashboardSummary,
  getNextBotgDocketNumber,
  subscribeBotgRealtime,
  uploadBotgLogo,
  upsertBotgCustomer,
  upsertBotgDocket,
  upsertBotgProduct,
  saveBotgSettings,
} from './services/botgSupabase';
import {
  downloadDocketA4Pdf,
  exportDeliveredDocketsCsv,
  exportDeliveredDocketsRegisterPdf,
} from './services/pdfService';
import type {
  BotgCustomer,
  BotgDocket,
  BotgProduct,
  BotgSettings,
} from './types';
import {
  applyPrintPageStyle,
  computeDeliveryDocketSummary,
  formatDateAU,
  formatTime12AU,
  summarizeLineItems,
} from './utils/docketFormatters';

export {
  fetchDeliveryDocketsDashboardSummary,
  getDeliveryDocketsDashboardSummary,
};

export interface DeliveryDocketsModuleProps {
  onBackToDashboard?: () => void;
  onSummaryChange?: (summary: DeliveryDocketSummary) => void;
  onOpenMasterSettings?: () => void;
}

type ModuleViewMode = 'dashboard' | 'form' | 'settings';

export function DeliveryDocketsModule({
  onBackToDashboard,
  onSummaryChange,
  onOpenMasterSettings,
}: DeliveryDocketsModuleProps) {
  const { currentUser } = useAuth();
  const { businessConfig } = useStore();

  const timeZone = businessConfig.timezone || AU_TIMEZONE;
  const supabaseOverrideUrl = businessConfig.supabaseConfig?.url;
  const canOpenMasterSettings = Boolean(currentUser?.permissions.adminSettings);

  const perms = useMemo(
    () =>
      currentUser?.permissions.deliveryDockets ?? {
        access: true,
        canCreateEdit: false,
        canMarkDelivered: false,
        canDelete: false,
        canManageCatalogAndCustomers: false,
      },
    [currentUser]
  );

  const [viewMode, setViewMode] = useState<ModuleViewMode>('dashboard');
  const [settingsTab, setSettingsTab] = useState<SettingsTabKey>('business');

  const [isLoading, setIsLoading] = useState(true);
  const [syncMode, setSyncMode] = useState<'supabase' | 'local'>('local');
  const [realtimeStatus, setRealtimeStatus] = useState<
    'connected' | 'connecting' | 'local' | 'error'
  >('local');
  const [schemaMissing, setSchemaMissing] = useState(false);

  const [settings, setSettings] = useState<BotgSettings>(DEFAULT_BOTG_SETTINGS);
  const [customers, setCustomers] = useState<BotgCustomer[]>([]);
  const [products, setProducts] = useState<BotgProduct[]>([]);
  const [dockets, setDockets] = useState<BotgDocket[]>([]);

  const [editingDraft, setEditingDraft] = useState<BotgDocket | null>(null);
  const [nextDocketNumber, setNextDocketNumber] = useState('BOTG-1001');

  const [packingSlipDocket, setPackingSlipDocket] = useState<BotgDocket | null>(null);
  const [a4ModalDocket, setA4ModalDocket] = useState<BotgDocket | null>(null);
  const [a4PrintDocket, setA4PrintDocket] = useState<BotgDocket | null>(null);

  const [emailingDocketId, setEmailingDocketId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((type: ToastItem['type'], message: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    let active = true;

    const load = async () => {
      setIsLoading(true);
      const data = await fetchAllBotgData(supabaseOverrideUrl);
      if (!active) return;

      setSettings(data.settings);
      setCustomers(data.customers);
      setProducts(data.products);
      setDockets(data.dockets);
      setSyncMode(data.mode);
      setSchemaMissing(data.schemaMissing);
      setIsLoading(false);

      if (data.schemaMissing && data.mode !== 'supabase') {
        pushToast(
          'info',
          'Supabase connected, but botg_* tables are not yet created. Using local persistence until schema.sql is applied.'
        );
      }
    };

    void load();

    const unsub = subscribeBotgRealtime(
      {
        onSettingsChange: (next) => setSettings(next),
        onCustomersSync: (updater) => setCustomers(updater),
        onProductsSync: (updater) => setProducts(updater),
        onDocketsSync: (updater) => setDockets(updater),
        onStatusChange: (status) => setRealtimeStatus(status),
      },
      supabaseOverrideUrl
    );

    return () => {
      active = false;
      unsub();
    };
  }, [supabaseOverrideUrl, pushToast]);

  const onSummaryChangeRef = useRef(onSummaryChange);
  onSummaryChangeRef.current = onSummaryChange;

  useEffect(() => {
    onSummaryChangeRef.current?.(computeDeliveryDocketSummary(dockets, timeZone));
  }, [dockets, timeZone]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleAfterPrint = () => {
      document.body.classList.remove('botg-printing');
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      document.body.classList.remove('botg-printing');
    };
  }, []);

  const triggerA4Print = useCallback((docket: BotgDocket) => {
    applyPrintPageStyle();
    setA4PrintDocket(docket);
    document.body.classList.add('botg-printing');
    window.setTimeout(() => {
      window.print();
      window.setTimeout(() => {
        document.body.classList.remove('botg-printing');
      }, 1500);
    }, 100);
  }, []);

  const printing80mmRef = useRef(false);

  const handlePrint80mm = useCallback(
    async (docket: BotgDocket) => {
      if (printing80mmRef.current) return;
      printing80mmRef.current = true;

      const summary = summarizeLineItems(docket.items);
      const payload: ThermalReceiptPayload = {
        businessName: settings.business_name || businessConfig.storeName || 'Boba On The Go',
        abn: businessConfig.abn || '',
        address: settings.address || businessConfig.address || '',
        phone: settings.phone || businessConfig.phone || '',
        docketNumber: docket.docket_number,
        date: formatDateAU(docket.docket_date, timeZone),
        time: formatTime12AU(docket.docket_time, timeZone),
        customerAccountNumber: docket.customer_account_number || '',
        customerName: docket.customer_name || 'Customer',
        customerAddress: docket.customer_address || '',
        customerPhone: docket.customer_phone || '',
        logoUrl: settings.logo_url,
        items: docket.items.map((item) => {
          const isSor = item.lineType === 'sor' || item.quantity < 0;
          return {
            id: item.id,
            productName: item.product_name,
            unit: item.unit,
            quantity: isSor ? -Math.abs(item.quantity) : Math.abs(item.quantity),
            lineType: isSor ? 'sor' : 'supplied',
            sorReason: item.sorReason || undefined,
          };
        }),
        totalSupplied: summary.totalSupplied,
        totalSor: summary.totalSor,
        netTotal: summary.netTotal,
        netBreakdownText: summary.netBreakdownText || undefined,
        footerNote: `Packed In-Store · ${docket.docket_number}`,
      };

      try {
        const result = await print80mmReceipt(payload, {
          thermalPrintBridgeUrl: businessConfig.thermalPrintBridgeUrl,
          thermalPrintBridgeToken: businessConfig.thermalPrintBridgeToken,
        });
        if (result.printedVia === 'bridge') {
          pushToast('success', 'Packing slip sent to 80mm thermal printer');
        } else if (result.fallbackUsed) {
          pushToast('info', result.message);
        }
      } catch (err) {
        pushToast(
          'error',
          err instanceof Error ? err.message : 'Unable to print 80mm thermal slip.'
        );
      } finally {
        printing80mmRef.current = false;
      }
    },
    [
      businessConfig.abn,
      businessConfig.address,
      businessConfig.phone,
      businessConfig.storeName,
      businessConfig.thermalPrintBridgeToken,
      businessConfig.thermalPrintBridgeUrl,
      pushToast,
      settings,
      timeZone,
    ]
  );

  const handleOpenCreateDocket = async () => {
    if (!perms.canCreateEdit) return;
    const nextNum = await getNextBotgDocketNumber(dockets, supabaseOverrideUrl);
    setNextDocketNumber(nextNum);
    setEditingDraft(null);
    setViewMode('form');
  };

  const handleEditDraft = (docket: BotgDocket) => {
    if (!perms.canCreateEdit) return;
    setEditingDraft(docket);
    setNextDocketNumber(docket.docket_number);
    setViewMode('form');
  };

  const handleSaveDraft = async (
    payload: Omit<BotgDocket, 'id'> & { id?: string }
  ) => {
    const res = await upsertBotgDocket(payload, supabaseOverrideUrl);
    setDockets((prev) =>
      prev.some((d) => d.id === res.data.id)
        ? prev.map((d) => (d.id === res.data.id ? res.data : d))
        : [res.data, ...prev]
    );
    setViewMode('dashboard');
    setEditingDraft(null);
    pushToast(
      res.synced ? 'success' : 'info',
      res.synced
        ? `Draft ${res.data.docket_number} saved and synced.`
        : `Draft ${res.data.docket_number} saved locally.`
    );
  };

  const handleMarkDelivered = async (
    payload: Omit<BotgDocket, 'id'> & { id?: string }
  ) => {
    const res = await upsertBotgDocket(payload, supabaseOverrideUrl);
    setDockets((prev) =>
      prev.some((d) => d.id === res.data.id)
        ? prev.map((d) => (d.id === res.data.id ? res.data : d))
        : [res.data, ...prev]
    );
    setViewMode('dashboard');
    setEditingDraft(null);

    try {
      const emailRes = await dispatchDocketEmail(res.data, settings, businessConfig);
      pushToast('success', `${res.data.docket_number} delivered. ${emailRes.message}`);
    } catch {
      pushToast(
        'success',
        `Docket ${res.data.docket_number} marked delivered. Open View A4 Docket to download or email PDF.`
      );
    }
  };

  const handleDeleteDraft = async (docket: BotgDocket) => {
    if (!perms.canDelete) return;
    const res = await deleteBotgDocket(docket.id, supabaseOverrideUrl);
    setDockets((prev) => prev.filter((d) => d.id !== docket.id));
    pushToast(
      res.synced ? 'success' : 'info',
      `Draft ${docket.docket_number} deleted.`
    );
  };

  const handleEmailDocket = async (docket: BotgDocket) => {
    setEmailingDocketId(docket.id);
    try {
      const res = await dispatchDocketEmail(docket, settings, businessConfig);
      pushToast(res.dispatchedVia === 'relay' ? 'success' : 'info', res.message);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Unable to prepare docket PDF email.'
      );
    } finally {
      setEmailingDocketId(null);
    }
  };

  const handleDownloadA4Pdf = async (docket: BotgDocket) => {
    try {
      const res = await downloadDocketA4Pdf(docket, settings, timeZone);
      pushToast('success', `Downloaded ${res.filename}.`);
    } catch {
      pushToast('error', 'Failed to generate A4 PDF.');
    }
  };

  const handleExportCsv = (deliveredDockets: BotgDocket[]) => {
    exportDeliveredDocketsCsv(deliveredDockets, timeZone);
    pushToast('success', `Exported ${deliveredDockets.length} delivered dockets to CSV.`);
  };

  const handleExportRegisterPdf = (deliveredDockets: BotgDocket[]) => {
    exportDeliveredDocketsRegisterPdf(
      deliveredDockets,
      settings,
      businessConfig,
      currentUser?.name || 'Staff'
    );
    pushToast('success', 'Downloaded A4 Delivery Dockets Register PDF.');
  };

  const handleSaveSettings = async (next: BotgSettings) => {
    const res = await saveBotgSettings(next, supabaseOverrideUrl);
    setSettings(res.data);
    pushToast(
      res.synced ? 'success' : 'info',
      res.synced ? 'Boba On The Go trading profile saved.' : 'Trading profile saved locally.'
    );
  };

  const handleUploadLogo = async (file: File): Promise<string | null> => {
    try {
      const res = await uploadBotgLogo(file, supabaseOverrideUrl);
      if (res.warning) {
        pushToast('info', res.warning);
      } else {
        pushToast('success', 'Logo uploaded to botg-assets storage.');
      }
      return res.url;
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to upload logo.'
      );
      return null;
    }
  };

  const handleSaveCustomer = async (
    customer: Omit<BotgCustomer, 'id'> & { id?: string }
  ) => {
    const res = await upsertBotgCustomer(customer, supabaseOverrideUrl);
    setCustomers((prev) => {
      const next = prev.some((c) => c.id === res.data.id)
        ? prev.map((c) => (c.id === res.data.id ? res.data : c))
        : [...prev, res.data];
      return [...next].sort((a, b) => a.name.localeCompare(b.name));
    });
    pushToast('success', `Customer "${res.data.name}" saved.`);
  };

  const handleDeleteCustomer = async (id: string) => {
    await deleteBotgCustomer(id, supabaseOverrideUrl);
    setCustomers((prev) => prev.filter((c) => c.id !== id));
    pushToast('info', 'Customer removed.');
  };

  const handleSaveProduct = async (
    product: Omit<BotgProduct, 'id'> & { id?: string }
  ) => {
    const res = await upsertBotgProduct(product, supabaseOverrideUrl);
    setProducts((prev) => {
      const next = prev.some((p) => p.id === res.data.id)
        ? prev.map((p) => (p.id === res.data.id ? res.data : p))
        : [...prev, res.data];
      return [...next].sort((a, b) => a.name.localeCompare(b.name));
    });
    pushToast('success', `Product "${res.data.name}" saved.`);
  };

  const handleDeleteProduct = async (id: string) => {
    await deleteBotgProduct(id, supabaseOverrideUrl);
    setProducts((prev) => prev.filter((p) => p.id !== id));
    pushToast('info', 'Product removed.');
  };

  const syncLabel =
    realtimeStatus === 'connected'
      ? schemaMissing
        ? 'Cloud Synced (Realtime)'
        : 'Realtime Synced'
      : realtimeStatus === 'connecting'
        ? 'Connecting Sync...'
        : syncMode === 'supabase'
          ? 'Cloud Synced'
          : 'Local Mode';

  return (
    <div className="space-y-6">
      {/* KSBM Sub-Module Header & Sub-Navigation */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 print:hidden">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          {onBackToDashboard && (
            <button
              type="button"
              onClick={onBackToDashboard}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Overview</span>
            </button>
          )}

          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
            <Truck className="w-5 h-5" aria-hidden="true" />
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900 tracking-tight truncate">
                {settings.business_name || 'Boba On The Go'} · Delivery Dockets
              </h2>
              <span className="text-xs font-medium text-slate-500">
                {syncLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              Draft packing lists, 80mm thermal slips, SOR deductions, digital POD signatures &amp; A4 PDFs
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start lg:self-auto shrink-0">
          <button
            type="button"
            onClick={() => {
              setEditingDraft(null);
              setViewMode('dashboard');
            }}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              viewMode === 'dashboard' || viewMode === 'form'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Dockets Queue</span>
          </button>

          {perms.canManageCatalogAndCustomers && (
            <button
              type="button"
              onClick={() => {
                setSettingsTab('business');
                setViewMode('settings');
              }}
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                viewMode === 'settings'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <SettingsIcon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Profile &amp; Catalog</span>
            </button>
          )}
        </div>
      </div>

      {/* Active Sub-View */}
      {viewMode === 'dashboard' && (
        <DashboardView
          dockets={dockets}
          isLoading={isLoading}
          timeZone={timeZone}
          canCreateEdit={perms.canCreateEdit}
          canDelete={perms.canDelete}
          onCreateDocket={() => void handleOpenCreateDocket()}
          onEditDraft={handleEditDraft}
          onPrint80mm={(d) => setPackingSlipDocket(d)}
          onDeleteDraft={handleDeleteDraft}
          onViewA4={(d) => setA4ModalDocket(d)}
          onPrintA4={(d) => triggerA4Print(d)}
          onEmailA4={handleEmailDocket}
          onExportCsv={handleExportCsv}
          onExportRegisterPdf={handleExportRegisterPdf}
          emailingDocketId={emailingDocketId}
        />
      )}

      {viewMode === 'form' && (
        <DocketFormView
          key={editingDraft?.id || nextDocketNumber}
          initialDraft={editingDraft}
          nextDocketNumber={nextDocketNumber}
          customers={customers}
          products={products}
          timeZone={timeZone}
          canMarkDelivered={perms.canMarkDelivered}
          canManageCatalog={perms.canManageCatalogAndCustomers}
          onSaveDraft={handleSaveDraft}
          onMarkDelivered={handleMarkDelivered}
          onCancel={() => {
            setEditingDraft(null);
            setViewMode('dashboard');
          }}
          onGoToSettings={(tab) => {
            setSettingsTab(tab);
            setViewMode('settings');
          }}
        />
      )}

      {viewMode === 'settings' && perms.canManageCatalogAndCustomers && (
        <SettingsView
          key={settingsTab}
          initialTab={settingsTab}
          settings={settings}
          businessConfig={businessConfig}
          canOpenMasterSettings={canOpenMasterSettings}
          onOpenMasterSettings={onOpenMasterSettings}
          customers={customers}
          products={products}
          syncMode={syncMode}
          schemaMissing={schemaMissing}
          onSaveSettings={handleSaveSettings}
          onUploadLogo={handleUploadLogo}
          onSaveCustomer={handleSaveCustomer}
          onDeleteCustomer={handleDeleteCustomer}
          onSaveProduct={handleSaveProduct}
          onDeleteProduct={handleDeleteProduct}
        />
      )}

      {/* Modals */}
      {packingSlipDocket && (
        <PackingSlip80mmModal
          docket={packingSlipDocket}
          settings={settings}
          timeZone={timeZone}
          onPrint={() => void handlePrint80mm(packingSlipDocket)}
          onClose={() => setPackingSlipDocket(null)}
        />
      )}

      {a4ModalDocket && (
        <A4DocketModal
          docket={a4ModalDocket}
          settings={settings}
          timeZone={timeZone}
          onPrint={() => triggerA4Print(a4ModalDocket)}
          onDownloadPdf={() => void handleDownloadA4Pdf(a4ModalDocket)}
          onEmail={() => void handleEmailDocket(a4ModalDocket)}
          isEmailing={emailingDocketId === a4ModalDocket.id}
          onClose={() => setA4ModalDocket(null)}
        />
      )}

      {/* A4 Print Portal mounted directly on document.body so KSBM shell hides only during A4 docket print */}
      {a4PrintDocket &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="print-only-root">
            <A4DocketDocument
              docket={a4PrintDocket}
              settings={settings}
              timeZone={timeZone}
            />
          </div>,
          document.body
        )}

      <ModuleToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
