import { posFetch } from '../services/posApiClient';
import { useEffect, useMemo, useState } from 'react';
import {
  Database,
  CheckCircle,
  XCircle,
  Truck,
  Save,
  Plus,
  Trash2,
  ChevronDown,
  ChevronUp,
  RotateCw,
  Store,
  Layers,
  Sliders,
} from 'lucide-react';
import { MasterSettingsBanner } from '../../../components/MasterSettingsBanner';
import { useStore } from '../../../context/StoreContext';
import { DepartmentManagementSettings } from './DepartmentManagementSettings';
import { StoreManagementSettings } from './StoreManagementSettings';
import { MultiSelectDepartmentDropdown } from './MultiSelectDepartmentDropdown';
import { WEEKDAYS } from '../schemaMap';
import {
  DEFAULT_ORDER_ENGINE_SETTINGS,
  defaultSchedule,
  findConfigForSupplier,
  formatSchedule,
  normalizeOrderEngineSettings,
  normalizeSupplierConfigMap,
} from '../supplierConfigUtils';
import type {
  DeliverySchedule,
  OrderEngineSettings,
  Supplier,
  SupplierConfig,
  SupplierConfigMap,
  SettingsSubTab,
} from '../types';

type DraftEntry = {
  supplierId: string;
  safetyBufferPct: number;
  schedules: DeliverySchedule[];
};

interface SettingsProps {
  onStatusUpdate: () => void;
  allowedSettings?: SettingsSubTab[];
  userRole?: string;
  onOpenMasterSettings?: () => void;
  canOpenMasterSettings?: boolean;
}

const DEFAULT_ALLOWED_SETTINGS: SettingsSubTab[] = ['stores', 'operations', 'departments', 'suppliers'];

export default function Settings({
  onStatusUpdate,
  allowedSettings = DEFAULT_ALLOWED_SETTINGS,
  userRole = 'admin',
  onOpenMasterSettings,
  canOpenMasterSettings = false,
}: SettingsProps) {
  const { businessConfig } = useStore();
  const [activeSubTab, setActiveSubTab] = useState<SettingsSubTab>(() => {
    return allowedSettings[0] || 'stores';
  });

  // Ensure activeSubTab is always allowed
  useEffect(() => {
    if (allowedSettings.length > 0 && !allowedSettings.includes(activeSubTab)) {
      setActiveSubTab(allowedSettings[0]);
    }
  }, [allowedSettings, activeSubTab]);

  // Supplier & Live Mode state
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [configs, setConfigs] = useState<SupplierConfigMap>({});
  const [drafts, setDrafts] = useState<DraftEntry[]>([]);
  const [addSupplierId, setAddSupplierId] = useState('');
  const [configSaving, setConfigSaving] = useState(false);
  const [configMessage, setConfigMessage] = useState<{ success: boolean; text: string } | null>(null);
  const [connected, setConnected] = useState(false);
  const [forceLiveMode, setForceLiveMode] = useState(true);
  const [showClearConfirmModal, setShowClearConfirmModal] = useState(false);
  const [actionNotice, setActionNotice] = useState<{ success: boolean; message: string } | null>(null);
  const [expandedSuppliers, setExpandedSuppliers] = useState<Record<string, boolean>>({});
  const [availableStores, setAvailableStores] = useState<Array<{ id: string; name: string; code: string }>>([]);
  const [availableDepartmentNames, setAvailableDepartmentNames] = useState<string[]>([]);
  const [engineSettings, setEngineSettings] = useState<OrderEngineSettings>(DEFAULT_ORDER_ENGINE_SETTINGS);
  const [savingEngineSettings, setSavingEngineSettings] = useState(false);
  const [engineNotice, setEngineNotice] = useState<{ success: boolean; text: string } | null>(null);

  const toggleSupplierExpanded = (id: string) => {
    setExpandedSuppliers((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  useEffect(() => {
    void refreshConnectionAndSuppliers();
    void fetchAvailableStores();
    void fetchOrderEngineSettingsAndDepartments();
  }, []);

  const fetchOrderEngineSettingsAndDepartments = async () => {
    try {
      const [oeRes, deptRes] = await Promise.all([
        posFetch('/api/order-engine-settings'),
        posFetch('/api/pos/departments'),
      ]);
      if (oeRes.ok) {
        const oeData = await oeRes.json();
        setEngineSettings(normalizeOrderEngineSettings(oeData.settings));
      }
      if (deptRes.ok) {
        const deptData = await deptRes.json();
        if (Array.isArray(deptData.departments)) {
          const names = Array.from(
            new Set(
              deptData.departments
                .filter((d: any) => d.isCore !== false || d.isGeneral !== false)
                .map((d: any) => String(d.departmentName || d.name || '').trim())
                .filter(Boolean)
            )
          ).sort() as string[];
          setAvailableDepartmentNames(names);
        }
      }
    } catch {
      // Keep default order engine settings
    }
  };

  const saveOrderEngineSettings = async () => {
    setSavingEngineSettings(true);
    setEngineNotice(null);
    try {
      const res = await posFetch('/api/order-engine-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: engineSettings }),
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.message || 'Failed to save Order Engine settings');
      }
      setEngineSettings(normalizeOrderEngineSettings(data.settings ?? engineSettings));
      setEngineNotice({
        success: true,
        text: 'Order Engine rules & prediction settings saved.',
      });
    } catch (err: any) {
      setEngineNotice({
        success: false,
        text: err?.message || 'Failed to save Order Engine settings.',
      });
    } finally {
      setSavingEngineSettings(false);
    }
  };

  const fetchAvailableStores = async () => {
    try {
      const res = await posFetch('/api/stores');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.stores)) {
          setAvailableStores(
            data.stores.map((st: any) => ({
              id: String(st.id),
              name: st.name || `Store #${st.id}`,
              code: st.code || '',
            }))
          );
        }
      }
    } catch (e) {
      console.warn('Notice: Failed to load stores in Settings', e);
    }
  };

  const refreshConnectionAndSuppliers = async () => {
    try {
      const statusRes = await posFetch('/api/status');
      const status = await statusRes.json();
      setConnected(!!status.connected);
      if (typeof status.forceLiveMode !== 'undefined') {
        setForceLiveMode(Boolean(status.forceLiveMode));
      }

      const [supRes, cfgRes] = await Promise.all([
        posFetch('/api/suppliers'),
        posFetch('/api/supplier-configs'),
      ]);
      const supData = await supRes.json();
      const cfgData = normalizeSupplierConfigMap(await cfgRes.json());
      const rawSuppliers = supData.suppliers || [];
      const normalizedSuppliers = rawSuppliers.map((s: any) => ({
        ...s,
        id: String(s.id ?? s.supplierId ?? s.SupplierID ?? ''),
        name: s.name ?? s.SupplierName ?? '',
        code: s.code ?? s.SupplierCode ?? '',
      }));
      if (!supData.error) setSuppliers(normalizedSuppliers);
      setConfigs(cfgData);
      setDrafts(configsToDrafts(cfgData));
    } catch {
      setConnected(false);
    }
  };

  const unconfiguredSuppliers = useMemo(() => {
    const configured = new Set(drafts.map((d) => String(d.supplierId)));
    return suppliers.filter((s: any) => {
      const sId = String(s.id ?? s.supplierId ?? s.SupplierID ?? '');
      return !configured.has(sId);
    });
  }, [suppliers, drafts]);

  const addSupplierDraft = () => {
    if (!addSupplierId) return;
    if (drafts.some((d) => d.supplierId === addSupplierId)) return;
    const existing = findConfigForSupplier(addSupplierId, configs, suppliers);
    setDrafts((prev) => [
      ...prev,
      existing
        ? configToDraft(addSupplierId, existing)
        : {
            supplierId: addSupplierId,
            safetyBufferPct: 20,
            schedules: [defaultSchedule()],
          },
    ]);
    setAddSupplierId('');
    setConfigMessage(null);
  };

  const updateDraft = (supplierId: string, patch: Partial<DraftEntry>) => {
    setDrafts((prev) =>
      prev.map((d) => (d.supplierId === supplierId ? { ...d, ...patch } : d))
    );
  };

  const updateSchedule = (
    supplierId: string,
    index: number,
    patch: Partial<DeliverySchedule>
  ) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.supplierId !== supplierId) return d;
        const schedules = d.schedules.map((s, i) => (i === index ? { ...s, ...patch } : s));
        return { ...d, schedules };
      })
    );
  };

  const addSchedule = (supplierId: string) => {
    setDrafts((prev) =>
      prev.map((d) =>
        d.supplierId === supplierId
          ? { ...d, schedules: [...d.schedules, defaultSchedule()] }
          : d
      )
    );
  };

  const removeSchedule = (supplierId: string, index: number) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.supplierId !== supplierId) return d;
        if (d.schedules.length <= 1) return d;
        return { ...d, schedules: d.schedules.filter((_, i) => i !== index) };
      })
    );
  };

  const removeSupplierDraft = async (supplierId: string) => {
    const wasSaved = !!configs[supplierId];
    if (wasSaved) {
      const res = await posFetch(`/api/supplier-configs/${encodeURIComponent(supplierId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!data.success) {
        setConfigMessage({ success: false, text: data.message || 'Failed to remove supplier' });
        return;
      }
      setConfigs((prev) => {
        const next = { ...prev };
        delete next[supplierId];
        return next;
      });
    }
    setDrafts((prev) => prev.filter((d) => d.supplierId !== supplierId));
    setConfigMessage({ success: true, text: 'Supplier removed from config.' });
  };

  const saveAllConfigs = async () => {
    if (drafts.length === 0) {
      setConfigMessage({ success: false, text: 'Add at least one supplier to save.' });
      return;
    }
    setConfigSaving(true);
    setConfigMessage(null);

    try {
      const nextConfigs: SupplierConfigMap = { ...configs };
      for (const draft of drafts) {
        if (!draft.schedules.length) {
          throw new Error(`Add at least one schedule for ${supplierName(draft.supplierId)}`);
        }
        const payload = {
          supplierId: draft.supplierId,
          schedules: draft.schedules,
          safetyMultiplier: 1 + Math.max(0, Number(draft.safetyBufferPct) || 0) / 100,
        };
        const response = await posFetch('/api/supplier-configs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await response.json();
        if (!data.success) throw new Error(data.message || 'Save failed');
        nextConfigs[draft.supplierId] = data.config || {
          schedules: draft.schedules,
          safetyMultiplier: payload.safetyMultiplier,
        };
      }
      setConfigs(nextConfigs);
      setDrafts(configsToDrafts(nextConfigs));
      setConfigMessage({
        success: true,
        text: `Saved ${drafts.length} supplier configuration${drafts.length === 1 ? '' : 's'}.`,
      });
    } catch (err: any) {
      setConfigMessage({ success: false, text: err.message || 'Failed to save configurations' });
    } finally {
      setConfigSaving(false);
    }
  };

  const supplierName = (id: string) => {
    if (!id) return 'Supplier';
    const s = suppliers.find((sup: any) => {
      const supId = String(sup.id ?? sup.supplierId ?? sup.SupplierID ?? '');
      const supCode = String(sup.code ?? sup.SupplierCode ?? '');
      const supName = String(sup.name ?? sup.SupplierName ?? '');
      return (
        supId === String(id) ||
        (supCode && supCode.toLowerCase() === String(id).toLowerCase()) ||
        (supName && supName.toLowerCase() === String(id).toLowerCase())
      );
    });

    if (s) {
      const name = (s as any).name || (s as any).SupplierName;
      if (name) {
        const code = (s as any).code || (s as any).SupplierCode;
        return code ? `${name} (${code})` : name;
      }
    }

    if (isNaN(Number(id))) {
      return id;
    }

    return `Supplier #${id}`;
  };

  const tunnelConfigured = Boolean(businessConfig.posIntegration.apiBaseUrl?.trim());

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <MasterSettingsBanner
        title="IdealPOS Tunnel, SQL & Store Profile Managed in Master Settings"
        description="API tunnel endpoints, default SQL host/database settings, store identity, regional formatting, theme, staff PINs, and global backups live exclusively in Store & Staff Settings."
        statusPills={[
          {
            label: 'IdealPOS Tunnel',
            value: tunnelConfigured ? 'Configured' : 'Offline / Cached',
            tone: tunnelConfigured ? 'emerald' : 'amber',
          },
          {
            label: 'SQL Target',
            value: `${businessConfig.posIntegration.sqlServerHost}:${businessConfig.posIntegration.sqlPort} / ${businessConfig.posIntegration.sqlDatabase}`,
            tone: 'slate',
          },
          {
            label: 'Regional',
            value: `${businessConfig.timezone} · ${businessConfig.dateFormat}`,
            tone: 'blue',
          },
        ]}
        onOpenMasterSettings={onOpenMasterSettings}
        canOpenMasterSettings={canOpenMasterSettings}
      />

      {/* Subtab Navigation Buttons */}
      <div className="bg-white p-2.5 rounded-2xl shadow-xs border border-slate-200">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs font-bold">
          {allowedSettings.includes('stores') && (
            <button
              type="button"
              onClick={() => setActiveSubTab('stores')}
              className={`px-3 py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 border ${
                activeSubTab === 'stores'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs font-extrabold'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Store className="w-4 h-4 shrink-0" />
              <span>Branch Operations</span>
            </button>
          )}

          {allowedSettings.includes('operations') && (
            <button
              type="button"
              onClick={() => setActiveSubTab('operations')}
              className={`px-3 py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 border ${
                activeSubTab === 'operations'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs font-extrabold'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Sliders className="w-4 h-4 shrink-0" />
              <span>POS Operations</span>
            </button>
          )}

          {allowedSettings.includes('departments') && (
            <button
              type="button"
              onClick={() => setActiveSubTab('departments')}
              className={`px-3 py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 border ${
                activeSubTab === 'departments'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs font-extrabold'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Layers className="w-4 h-4 shrink-0" />
              <span>Department Mgmt</span>
            </button>
          )}

          {allowedSettings.includes('suppliers') && (
            <button
              type="button"
              onClick={() => setActiveSubTab('suppliers')}
              className={`px-3 py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 border ${
                activeSubTab === 'suppliers'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs font-extrabold'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Truck className="w-4 h-4 shrink-0" />
              <span>Supplier Schedules</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub Tab: POS Operational Modes & Test Data */}
      {activeSubTab === 'operations' && (
        <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 space-y-5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-600" />
              Live IdealPOS Query Mode &amp; Sample Data Cleanup
            </h3>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${
                forceLiveMode
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${forceLiveMode ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              {forceLiveMode ? 'Live IdealPOS SQL Only' : 'Demo Mode Fallback Enabled'}
            </span>
          </div>

          {actionNotice && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                actionNotice.success
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {actionNotice.success ? (
                  <CheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                )}
                <span className="font-semibold">{actionNotice.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionNotice(null)}
                className="text-xs text-slate-400 hover:text-slate-600 font-bold"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div>
                <p className="text-xs font-bold text-slate-800">
                  Force Live Database Mode (Disable Demo / Test Data Fallback)
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  When enabled, the module queries exclusively from your configured{' '}
                  <code className="bg-slate-200 text-slate-800 px-1 rounded">
                    {businessConfig.posIntegration.sqlDatabase || 'IPSTransaction'}
                  </code>{' '}
                  SQL database and disables mock/simulated items.
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const nextMode = !forceLiveMode;
                  try {
                    const res = await posFetch('/api/settings/live-mode', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ forceLiveMode: nextMode }),
                    });
                    const data = await res.json();
                    if (data.success) {
                      setForceLiveMode(nextMode);
                      setActionNotice({
                        success: true,
                        message: nextMode
                          ? 'Live IdealPOS Database Mode Enabled! The app will query exclusively from your live SQL Server instance.'
                          : 'Demo Fallback Mode Enabled.',
                      });
                      onStatusUpdate();
                      void refreshConnectionAndSuppliers();
                    }
                  } catch {
                    setActionNotice({ success: false, message: 'Failed to update live mode setting.' });
                  }
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all shadow-xs flex-shrink-0 ${
                  forceLiveMode
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-slate-800 hover:bg-slate-900 text-white'
                }`}
              >
                {forceLiveMode ? '✓ Live Mode Active' : 'Enable Live Database Only'}
              </button>
            </div>

            <div className="pt-3 border-t border-slate-200/80 flex items-center justify-between gap-4 flex-wrap">
              <div>
                <p className="text-xs font-bold text-slate-800">
                  Clear Sample / Test Supplier Data
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Remove sample test supplier schedules (e.g. Bega, Tip Top) so you can configure your own IdealPOS suppliers from scratch.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowClearConfirmModal(true)}
                className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 rounded-lg text-xs font-bold transition-colors flex-shrink-0"
              >
                Clear Sample Test Data
              </button>
            </div>
          </div>

          {showClearConfirmModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
              <div className="bg-white rounded-2xl p-6 max-w-md w-full border border-slate-200 shadow-xl space-y-4 animate-fade-in">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-rose-100 text-rose-600 rounded-xl">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Clear Sample Test Data</h3>
                    <p className="text-xs text-slate-500">Reset sample supplier configurations</p>
                  </div>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">
                  Are you sure you want to clear all sample test supplier configurations? You will be able to configure your live IdealPOS suppliers from scratch.
                </p>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowClearConfirmModal(false)}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setShowClearConfirmModal(false);
                      try {
                        const res = await posFetch('/api/settings/clear-test-data', { method: 'POST' });
                        const data = await res.json();
                        if (data.success) {
                          setConfigs({});
                          setDrafts([]);
                          setActionNotice({
                            success: true,
                            message: 'Sample test supplier data cleared successfully! You can now add your live IdealPOS suppliers.',
                          });
                          onStatusUpdate();
                          void refreshConnectionAndSuppliers();
                        } else {
                          setActionNotice({ success: false, message: data.message || 'Failed to clear test data.' });
                        }
                      } catch {
                        setActionNotice({ success: false, message: 'Failed to clear test data.' });
                      }
                    }}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition-colors shadow-xs"
                  >
                    Yes, Clear Test Data
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sub Tab: Department Management */}
      {activeSubTab === 'departments' && (
        <DepartmentManagementSettings />
      )}

      {/* Sub Tab 2: Supplier Config & Order Engine Rules */}
      {activeSubTab === 'suppliers' && (
        <div className="space-y-5">
          {/* Order Engine Rules & Prediction Card */}
          <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 space-y-5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <Sliders className="w-5 h-5 text-indigo-600" />
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Order Engine Rules &amp; Prediction</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Control supplier dropdown filtering, IdealPOS negative stock handling, and demand prediction behavior.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void saveOrderEngineSettings()}
                disabled={savingEngineSettings}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg text-xs transition-colors disabled:opacity-50 flex items-center gap-1.5 shadow-xs"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingEngineSettings ? 'Saving…' : 'Save Order Engine Rules'}</span>
              </button>
            </div>

            {engineNotice && (
              <div
                className={`p-3 rounded-lg text-xs border font-medium flex items-center justify-between gap-2 ${
                  engineNotice.success
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}
              >
                <span>{engineNotice.text}</span>
                <button
                  type="button"
                  onClick={() => setEngineNotice(null)}
                  className="text-xs opacity-60 hover:opacity-100 font-bold"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  Supplier Dropdown Mode
                </label>
                <select
                  value={engineSettings.supplierDropdownMode}
                  onChange={(e) =>
                    setEngineSettings((prev) => ({
                      ...prev,
                      supplierDropdownMode:
                        e.target.value === 'all_prioritized' ? 'all_prioritized' : 'configured_only',
                    }))
                  }
                  className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-800"
                >
                  <option value="configured_only">Configured Suppliers Only (Default)</option>
                  <option value="all_prioritized">Configured First + Other IdealPOS Suppliers</option>
                </select>
                <p className="text-[11px] text-slate-500">
                  Keep Order Engine focused on scheduled suppliers, or include all IdealPOS creditors.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  Negative POS Stock Handling
                </label>
                <select
                  value={engineSettings.negativeStockMode}
                  onChange={(e) =>
                    setEngineSettings((prev) => ({
                      ...prev,
                      negativeStockMode:
                        e.target.value === 'add_back_deficit' ? 'add_back_deficit' : 'treat_as_zero',
                    }))
                  }
                  className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-800"
                >
                  <option value="treat_as_zero">Treat negative stock as 0 on hand (Default)</option>
                  <option value="add_back_deficit">Add back negative stock deficit to order</option>
                </select>
                <p className="text-[11px] text-slate-500">
                  When POS stock is negative, keep shelf count blank and default to 0 on hand unless counted.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  Demand Lookback Model
                </label>
                <select
                  value={engineSettings.lookbackMode}
                  onChange={(e) =>
                    setEngineSettings((prev) => ({
                      ...prev,
                      lookbackMode:
                        e.target.value === '4w_equal' || e.target.value === '8w_weighted'
                          ? e.target.value
                          : '4w_weighted',
                    }))
                  }
                  className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-800"
                >
                  <option value="4w_weighted">4 Weeks Recency-Weighted (4/3/2/1)</option>
                  <option value="4w_equal">4 Weeks Equal Average</option>
                  <option value="8w_weighted">8 Weeks Recency-Weighted (Exponential)</option>
                </select>
                <p className="text-[11px] text-slate-500">
                  Matches matching weekdays across prior weeks (with 12-week fallback if zero sales).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={engineSettings.outlierSmoothing}
                  onChange={(e) =>
                    setEngineSettings((prev) => ({ ...prev, outlierSmoothing: e.target.checked }))
                  }
                  className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                />
                <div>
                  <span className="text-xs font-bold text-slate-800 block">Outlier Spike Smoothing</span>
                  <span className="text-[11px] text-slate-500">
                    Caps abnormal one-off bulk sales so they don’t inflate the next order.
                  </span>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={engineSettings.shelfLifeCapEnabled}
                  onChange={(e) =>
                    setEngineSettings((prev) => ({ ...prev, shelfLifeCapEnabled: e.target.checked }))
                  }
                  className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                />
                <div>
                  <span className="text-xs font-bold text-slate-800 block">Shelf-Life Protection Cap</span>
                  <span className="text-[11px] text-slate-500">
                    Caps perishable items (&lt;30d shelf life) in min-pack multiples.
                  </span>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={engineSettings.enableAiNotes}
                  onChange={(e) =>
                    setEngineSettings((prev) => ({ ...prev, enableAiNotes: e.target.checked }))
                  }
                  className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                />
                <div>
                  <span className="text-xs font-bold text-slate-800 block">AI Reason Notes</span>
                  <span className="text-[11px] text-slate-500">
                    Summarize calculation reasons concisely while keeping pack math exact.
                  </span>
                </div>
              </label>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 space-y-6">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <Truck className="w-5 h-5 text-blue-600" />
              <div>
                <h2 className="text-lg font-bold text-slate-900">Supplier Delivery & Lead Time Schedules</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure delivery days and cut-off times for live IdealPOS database suppliers.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={refreshConnectionAndSuppliers}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 shrink-0"
            >
              <RotateCw className="w-3.5 h-3.5" />
              Refresh Suppliers from DB
            </button>
          </div>

          {!connected ? (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-4">
              Demo mode or SQL disconnected. Configure your IdealPOS Tunnel URL &amp; SQL settings in Master Admin Settings to load live suppliers.
            </p>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700 flex items-center justify-between">
                    <span>Add Supplier</span>
                    <span className="text-slate-500 font-normal text-[11px]">
                      ({suppliers.length} live supplier{suppliers.length === 1 ? '' : 's'} fetched from IdealPOS)
                    </span>
                  </label>
                  <select
                    value={addSupplierId}
                    onChange={(e) => setAddSupplierId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none bg-white"
                  >
                    <option value="">
                      {suppliers.length === 0
                        ? 'Fetching suppliers from live IdealPOS database…'
                        : 'Select supplier to add…'}
                    </option>
                    {unconfiguredSuppliers.map((s, idx) => (
                      <option key={`unconf-sup-${s.id}-${idx}`} value={String(s.id)}>
                        {s.name || `Supplier ${s.id}`} {s.code ? `(${s.code})` : ''} - {s.productCount} product{s.productCount === 1 ? '' : 's'}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={addSupplierDraft}
                  disabled={!addSupplierId}
                  className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 flex items-center justify-center gap-2 text-sm font-semibold"
                >
                  <Plus className="w-4 h-4" />
                  Add
                </button>
              </div>

              {drafts.length === 0 && (
                <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-4">
                  No suppliers configured yet. Select one above.
                </p>
              )}

              <div className="space-y-3">
                {drafts.map((draft) => {
                  const isExpanded = !!expandedSuppliers[draft.supplierId];
                  const sName = supplierName(draft.supplierId);
                  const firstSched = draft.schedules[0];
                  const schedSummary = firstSched ? formatSchedule(firstSched) : 'No schedule set';

                  return (
                    <div
                      key={draft.supplierId}
                      className="border border-slate-200 rounded-xl bg-white shadow-2xs overflow-hidden transition-all"
                    >
                      {/* Supplier Card Header / Compact Bar */}
                      <div
                        onClick={() => toggleSupplierExpanded(draft.supplierId)}
                        className="px-4 py-3 bg-slate-50/90 hover:bg-slate-100 transition-colors flex items-center justify-between cursor-pointer select-none gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center font-bold shrink-0">
                            <Truck className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="font-bold text-slate-900 text-xs sm:text-sm truncate">
                                {sName}
                              </h3>
                              <span className="px-2 py-0.5 bg-blue-100/80 text-blue-800 rounded-md text-[11px] font-bold">
                                {draft.schedules.length} schedule{draft.schedules.length === 1 ? '' : 's'}
                              </span>
                              <span className="px-2 py-0.5 bg-slate-200/70 text-slate-700 rounded-md text-[11px] font-medium hidden sm:inline-block truncate">
                                📅 {schedSummary}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5 sm:hidden truncate">
                              📅 {schedSummary}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] text-slate-600 font-semibold bg-white px-2 py-0.5 border border-slate-200 rounded-md hidden sm:inline-block">
                            Buffer: {draft.safetyBufferPct}%
                          </span>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSupplierExpanded(draft.supplierId);
                            }}
                            className="px-2.5 py-1 text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors flex items-center gap-1 text-xs font-bold shadow-2xs"
                          >
                            <span>{isExpanded ? 'Minimize' : 'View Schedule'}</span>
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-slate-500" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-500" />}
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void removeSupplierDraft(draft.supplierId);
                            }}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                            title="Remove supplier"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Expanded Section */}
                      {isExpanded && (
                        <div className="p-4 border-t border-slate-200/80 space-y-4 bg-white animate-fade-in">
                          <div className="flex items-center justify-between gap-3 flex-wrap">
                            <p className="text-xs text-slate-500 font-medium">
                              Configure cut-off day/time and delivery day schedule for <strong className="text-slate-800">{sName}</strong>.
                            </p>
                            <label className="text-xs text-slate-700 font-semibold flex items-center gap-2 shrink-0">
                              Safety Buffer %
                              <input
                                type="number"
                                min={0}
                                max={200}
                                step={5}
                                value={draft.safetyBufferPct}
                                onChange={(e) =>
                                  updateDraft(draft.supplierId, {
                                    safetyBufferPct: Number(e.target.value),
                                  })
                                }
                                className="w-20 px-2 py-1 border border-slate-300 rounded-md bg-white text-xs font-bold"
                              />
                            </label>
                          </div>

                          <div className="space-y-3">
                            {draft.schedules.map((schedule, index) => (
                              <div
                                key={`sched-${draft.supplierId}-${index}`}
                                className="bg-slate-50/70 border border-slate-200 rounded-lg p-3 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-[1.5fr_1fr_auto_1fr_auto] gap-3 items-end"
                              >
                                <div className="col-span-full pb-1 border-b border-slate-200/60 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-800">
                                  <div className="flex items-center gap-2">
                                    <span>Supplier: {sName} — Schedule Window #{index + 1}</span>
                                    {schedule.storeName && (
                                      <span className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded font-semibold text-[10px]">
                                        📍 {schedule.storeName}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-600">
                                    Target Store Branch
                                  </label>
                                  <select
                                    value={schedule.storeId || 'all'}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const matchedStore = availableStores.find((st) => st.id === val);
                                      updateSchedule(draft.supplierId, index, {
                                        storeId: val,
                                        storeIds: val === 'all' ? [] : [val],
                                        storeName: matchedStore ? `${matchedStore.name} (${matchedStore.code})` : (val === 'all' ? 'All Stores' : undefined),
                                      });
                                    }}
                                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white font-medium text-slate-800"
                                  >
                                    <option value="all">🏢 All Stores (Global)</option>
                                    {availableStores.map((st) => (
                                      <option key={st.id} value={st.id}>
                                        📍 {st.name} ({st.code})
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-600">
                                    Cut-off day
                                  </label>
                                  <select
                                    value={schedule.cutOffDay}
                                    onChange={(e) =>
                                      updateSchedule(draft.supplierId, index, {
                                        cutOffDay: e.target.value,
                                      })
                                    }
                                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white font-medium"
                                  >
                                    {WEEKDAYS.map((d) => (
                                      <option key={d} value={d}>
                                        {d}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-600">Time</label>
                                  <input
                                    type="time"
                                    value={schedule.cutOffTime}
                                    onChange={(e) =>
                                      updateSchedule(draft.supplierId, index, {
                                        cutOffTime: e.target.value,
                                      })
                                    }
                                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-medium"
                                    required
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-600">
                                    Delivery day
                                  </label>
                                  <select
                                    value={schedule.deliveryDay}
                                    onChange={(e) =>
                                      updateSchedule(draft.supplierId, index, {
                                        deliveryDay: e.target.value,
                                      })
                                    }
                                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white font-medium"
                                  >
                                    {WEEKDAYS.map((d) => (
                                      <option key={d} value={d}>
                                        {d}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeSchedule(draft.supplierId, index)}
                                  disabled={draft.schedules.length <= 1}
                                  className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-30 disabled:cursor-not-allowed self-end"
                                  title="Remove schedule option"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>

                                {/* Optional Active Days & Department Scope */}
                                <div className="col-span-full pt-2 mt-1 border-t border-slate-200/70 grid grid-cols-1 md:grid-cols-2 gap-3">
                                  <div className="space-y-1">
                                    <label className="text-[11px] font-semibold text-slate-600 block">
                                      Coverage Days Override <span className="font-normal text-slate-400">(optional — blank uses delivery-to-delivery cycle)</span>
                                    </label>
                                    <div className="flex flex-wrap gap-1">
                                      {WEEKDAYS.map((day) => {
                                        const activeList = schedule.activeDays || [];
                                        const isOn = activeList.includes(day);
                                        return (
                                          <button
                                            key={day}
                                            type="button"
                                            onClick={() => {
                                              const next = isOn
                                                ? activeList.filter((d) => d !== day)
                                                : WEEKDAYS.filter((wd) => wd === day || activeList.includes(wd));
                                              updateSchedule(draft.supplierId, index, { activeDays: next });
                                            }}
                                            className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                                              isOn
                                                ? 'bg-blue-600 text-white border-blue-600'
                                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                                            }`}
                                          >
                                            {day.slice(0, 3)}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  <div className="space-y-1">
                                    <label className="text-[11px] font-semibold text-slate-600 block">
                                      Schedule Departments <span className="font-normal text-slate-400">(optional — blank includes all)</span>
                                    </label>
                                    <MultiSelectDepartmentDropdown
                                      departments={availableDepartmentNames}
                                      selectedDepartments={schedule.departments || []}
                                      onChange={(depts) =>
                                        updateSchedule(draft.supplierId, index, { departments: depts })
                                      }
                                      placeholder="All Supplier Departments"
                                    />
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>

                          <button
                            type="button"
                            onClick={() => addSchedule(draft.supplierId)}
                            className="text-xs text-blue-600 hover:text-blue-800 font-bold flex items-center gap-1"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add schedule option
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>


              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => void saveAllConfigs()}
                  disabled={configSaving || drafts.length === 0}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg text-xs transition-colors disabled:opacity-50 flex items-center gap-2 shadow-sm"
                >
                  <Save className="w-4 h-4" />
                  {configSaving ? 'Saving…' : 'Save Supplier Configurations'}
                </button>
              </div>

              {configMessage && (
                <div
                  className={`p-3 rounded-lg text-xs border font-medium ${
                    configMessage.success
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-red-50 text-red-800 border-red-200'
                  }`}
                >
                  {configMessage.text}
                </div>
              )}
            </div>
          )}
        </div>
        </div>
      )}

      {/* Sub Tab: Branch Operations */}
      {activeSubTab === 'stores' && (
        <StoreManagementSettings
          userRole={userRole}
          onStoreSwitched={() => onStatusUpdate()}
          onOpenMasterSettings={onOpenMasterSettings}
          canOpenMasterSettings={canOpenMasterSettings}
        />
      )}
    </div>
  );
}

function configToDraft(supplierId: string, config: SupplierConfig): DraftEntry {
  return {
    supplierId,
    safetyBufferPct: Math.round(((config.safetyMultiplier || 1.2) - 1) * 100),
    schedules: config.schedules?.length
      ? config.schedules.map((s) => ({ ...s }))
      : [defaultSchedule()],
  };
}

function configsToDrafts(configs: SupplierConfigMap): DraftEntry[] {
  return Object.entries(configs).map(([supplierId, config]) => configToDraft(supplierId, config));
}
