import {
  clearPosAuthPause,
  normalizePosApiBaseUrl,
  posFetch,
  recordPosDiagnostic,
} from '../services/posApiClient';
import { useState, useEffect, useMemo } from 'react';
import {
  Store,
  Plus,
  Server,
  Cloud,
  CheckCircle,
  AlertCircle,
  Edit2,
  Trash2,
  Star,
  BookOpen,
  Wifi,
  RefreshCw,
  Copy,
  Check,
  Users,
  MapPin,
  ArrowRight,
  Layers,
  X,
  Terminal,
  Search,
  Building,
  Fuel,
  Coffee,
  ShoppingBag,
  Car,
  Receipt,
  Globe,
  Printer,
  FileText,
  AlertTriangle,
  Sliders,
  Eye,
} from 'lucide-react';
import { MasterSettingsBanner } from '../../../components/MasterSettingsBanner';
import { useStore } from '../../../context/StoreContext';
import { StoreLocation } from '../types';
import {
  DEFAULT_CASH_VARIANCE_CONFIG,
  evaluateCashVariance,
  type CashVarianceThresholds,
} from '../varianceUtils';
import { CloudflareTunnelGuideModal } from './CloudflareTunnelGuideModal';

interface StoreManagementSettingsProps {
  currentStoreId?: string;
  onStoreSwitched?: (store: StoreLocation) => void;
  userRole?: string;
  onOpenMasterSettings?: () => void;
  canOpenMasterSettings?: boolean;
}

const THEME_COLORS: { id: string; label: string; bgClass: string; textClass: string; borderClass: string }[] = [
  { id: 'blue', label: 'Classic Blue', bgClass: 'bg-blue-500', textClass: 'text-blue-700', borderClass: 'border-blue-300' },
  { id: 'emerald', label: 'Emerald Green', bgClass: 'bg-emerald-500', textClass: 'text-emerald-700', borderClass: 'border-emerald-300' },
  { id: 'purple', label: 'Royal Purple', bgClass: 'bg-purple-500', textClass: 'text-purple-700', borderClass: 'border-purple-300' },
  { id: 'amber', label: 'Warm Amber', bgClass: 'bg-amber-500', textClass: 'text-amber-700', borderClass: 'border-amber-300' },
  { id: 'rose', label: 'Rose Red', bgClass: 'bg-rose-500', textClass: 'text-rose-700', borderClass: 'border-rose-300' },
  { id: 'indigo', label: 'Deep Indigo', bgClass: 'bg-indigo-500', textClass: 'text-indigo-700', borderClass: 'border-indigo-300' },
];

const STORE_TYPES = [
  { id: 'Flagship', label: 'Flagship Store', icon: Building, desc: 'Large superstore with multi-lane checkouts' },
  { id: 'Standard', label: 'Standard Retail', icon: ShoppingBag, desc: 'Standard neighborhood supermarket / convenience' },
  { id: 'Express', label: 'Express Metro', icon: Coffee, desc: 'High-footfall CBD or transit grab-and-go store' },
  { id: 'Fuel & Retail', label: 'Fuel & Forecourt', icon: Fuel, desc: '24/7 service station with fuel pumps' },
  { id: 'Drive-Thru', label: 'Drive-Thru Branch', icon: Car, desc: 'Drive-through window & quick-service counter' },
];

export function StoreManagementSettings({
  currentStoreId,
  onStoreSwitched,
  userRole = 'admin',
  onOpenMasterSettings,
  canOpenMasterSettings = false,
}: StoreManagementSettingsProps) {
  const [stores, setStores] = useState<StoreLocation[]>([]);
  const [activeStoreId, setActiveStoreId] = useState<string>(currentStoreId || '');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ message: string; success: boolean } | null>(null);

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');

  // Guide Modal
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [guideSelectedStoreId, setGuideSelectedStoreId] = useState<string | undefined>(undefined);

  // Add / Edit Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingStore, setEditingStore] = useState<StoreLocation | null>(null);
  const [modalTab, setModalTab] = useState<'profile' | 'receipt' | 'variance'>('profile');

  // Form Fields - Branch Operational Info
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [storeType, setStoreType] = useState('Standard');
  const [managerName, setManagerName] = useState('');
  const [posTerminalCount, setPosTerminalCount] = useState<number>(2);
  const [taxRate, setTaxRate] = useState<number>(10);
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isDefault, setIsDefault] = useState(false);

  // Form Fields - Receipt Configuration
  const [receiptHeader, setReceiptHeader] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');

  // Form Fields - Cash Variance Thresholds
  const [varianceFlaggingEnabled, setVarianceFlaggingEnabled] = useState(true);
  const [varianceShowEmoji, setVarianceShowEmoji] = useState(true);
  const [tierPerfectThreshold, setTierPerfectThreshold] = useState('0.10');
  const [tierPerfectLabel, setTierPerfectLabel] = useState('Perfect / Spot-On');
  const [tierPerfectEmoji, setTierPerfectEmoji] = useState('🎯');

  const [tierGoodThreshold, setTierGoodThreshold] = useState('0.90');
  const [tierGoodLabel, setTierGoodLabel] = useState('Minor / Acceptable');
  const [tierGoodEmoji, setTierGoodEmoji] = useState('✅');

  const [tierModerateThreshold, setTierModerateThreshold] = useState('5.00');
  const [tierModerateLabel, setTierModerateLabel] = useState('Moderate Discrepancy');
  const [tierModerateEmoji, setTierModerateEmoji] = useState('⚠️');

  const [tierConcernedThreshold, setTierConcernedThreshold] = useState('10.00');
  const [tierConcernedLabel, setTierConcernedLabel] = useState('Concerning Variance');
  const [tierConcernedEmoji, setTierConcernedEmoji] = useState('🔍');

  const [tierRedFlagLabel, setTierRedFlagLabel] = useState('Red Flag / Critical Alert');
  const [tierRedFlagEmoji, setTierRedFlagEmoji] = useState('🚨');

  // Deletion Modal State
  const [storePendingDelete, setStorePendingDelete] = useState<StoreLocation | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const { businessConfig } = useStore();

  // Testing & Diagnostics
  const [testingStoreId, setTestingStoreId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ storeId: string; success: boolean; message: string; latency?: number } | null>(null);
  const [copiedTokenId, setCopiedTokenId] = useState<string | null>(null);

  const fetchStores = async () => {
    try {
      setLoading(true);
      const res = await posFetch('/api/stores');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.stores)) {
        setStores(data.stores);
      }
      if (data.activeStoreId) {
        setActiveStoreId(data.activeStoreId);
      }
    } catch (err) {
      console.warn('Notice: Failed to load stores:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStores();
    const handleBackupRestored = () => {
      void fetchStores();
    };
    window.addEventListener('ksbm-pos-backup-restored', handleBackupRestored);
    return () => {
      window.removeEventListener('ksbm-pos-backup-restored', handleBackupRestored);
    };
  }, []);

  const showFeedback = (message: string, success: boolean = true) => {
    setFeedback({ message, success });
    setTimeout(() => setFeedback(null), 5000);
  };

  const handleOpenAdd = () => {
    setEditingStore(null);
    setModalTab('profile');
    setName('');
    const randomNum = Math.floor(100 + Math.random() * 900);
    setCode(`ST-${randomNum}`);
    setStoreType('Standard');
    setManagerName('');
    setPosTerminalCount(2);
    setTaxRate(10);
    setNotes('');
    setIsActive(true);
    setIsDefault(stores.length === 0);

    setReceiptHeader('');
    setReceiptFooter('');

    setVarianceFlaggingEnabled(true);
    setVarianceShowEmoji(true);
    setTierPerfectThreshold('0.10');
    setTierPerfectLabel('Perfect / Spot-On');
    setTierPerfectEmoji('🎯');
    setTierGoodThreshold('0.90');
    setTierGoodLabel('Minor / Acceptable');
    setTierGoodEmoji('✅');
    setTierModerateThreshold('5.00');
    setTierModerateLabel('Moderate Discrepancy');
    setTierModerateEmoji('⚠️');
    setTierConcernedThreshold('10.00');
    setTierConcernedLabel('Concerning Variance');
    setTierConcernedEmoji('🔍');
    setTierRedFlagLabel('Red Flag / Critical Alert');
    setTierRedFlagEmoji('🚨');

    setIsModalOpen(true);
  };

  const handleOpenEdit = (st: StoreLocation) => {
    setEditingStore(st);
    setModalTab('profile');
    setName(st.name);
    setCode(st.code || '');
    setStoreType(st.storeType || 'Standard');
    setManagerName(st.managerName || '');
    setPosTerminalCount(st.posTerminalCount || 2);
    setTaxRate(st.taxRate !== undefined ? st.taxRate : 10);
    setNotes(st.notes || '');
    setIsActive(st.isActive !== false);
    setIsDefault(st.isDefault || false);

    setReceiptHeader(st.receiptHeader || '');
    setReceiptFooter(st.receiptFooter || '');

    const vt = st.cashVarianceThresholds || DEFAULT_CASH_VARIANCE_CONFIG;
    setVarianceFlaggingEnabled(vt.enabled !== false);
    setVarianceShowEmoji(vt.showEmoji !== false);
    setTierPerfectThreshold(String(vt.perfect?.maxThreshold ?? '0.10'));
    setTierPerfectLabel(vt.perfect?.label || 'Perfect / Spot-On');
    setTierPerfectEmoji(vt.perfect?.emoji || '🎯');

    setTierGoodThreshold(String(vt.good?.maxThreshold ?? '0.90'));
    setTierGoodLabel(vt.good?.label || 'Minor / Acceptable');
    setTierGoodEmoji(vt.good?.emoji || '✅');

    setTierModerateThreshold(String(vt.moderate?.maxThreshold ?? '5.00'));
    setTierModerateLabel(vt.moderate?.label || 'Moderate Discrepancy');
    setTierModerateEmoji(vt.moderate?.emoji || '⚠️');

    setTierConcernedThreshold(String(vt.concerned?.maxThreshold ?? '10.00'));
    setTierConcernedLabel(vt.concerned?.label || 'Concerning Variance');
    setTierConcernedEmoji(vt.concerned?.emoji || '🔍');

    setTierRedFlagLabel(vt.redFlag?.label || 'Red Flag / Critical Alert');
    setTierRedFlagEmoji(vt.redFlag?.emoji || '🚨');

    setIsModalOpen(true);
  };

  const handleDuplicateStore = (sourceStore: StoreLocation) => {
    const randomNum = Math.floor(100 + Math.random() * 900);

    setEditingStore(null);
    setModalTab('profile');
    setName(`${sourceStore.name} (Copy)`);
    setCode(`ST-${randomNum}`);
    setStoreType(sourceStore.storeType || 'Standard');
    setManagerName(sourceStore.managerName || '');
    setPosTerminalCount(sourceStore.posTerminalCount || 2);
    setTaxRate(sourceStore.taxRate || 10);
    setNotes(`Cloned from ${sourceStore.name} (${sourceStore.code})`);
    setIsActive(true);
    setIsDefault(false);

    setReceiptHeader(sourceStore.receiptHeader || '');
    setReceiptFooter(sourceStore.receiptFooter || '');

    setIsModalOpen(true);
    showFeedback(`Cloned template from "${sourceStore.name}". Customize and save below.`);
  };

  const handleSaveStore = async () => {
    if (!name.trim()) {
      showFeedback('Please enter a Store Name', false);
      setModalTab('profile');
      return;
    }
    if (!code.trim()) {
      showFeedback('Please enter a Store Code', false);
      setModalTab('profile');
      return;
    }

    const storeId = editingStore ? editingStore.id : `store_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const nextPort = 14333 + stores.length;

    const newStore: StoreLocation = {
      id: storeId,
      code: code.trim().toUpperCase(),
      name: name.trim(),
      address: editingStore?.address || businessConfig.address,
      city: editingStore?.city || '',
      state: editingStore?.state || 'QLD',
      postcode: editingStore?.postcode || '',
      phone: editingStore?.phone || businessConfig.phone,
      email: editingStore?.email || businessConfig.email,
      managerName: managerName.trim(),
      operatingHours: editingStore?.operatingHours || businessConfig.operatingHours,
      storeType,
      posTerminalCount: Number(posTerminalCount) || 1,
      taxRate: Number(taxRate) || 0,
      notes: notes.trim(),
      themeColor: businessConfig.theme || 'blue',
      isActive,
      isDefault,
      receiptHeader: receiptHeader.trim() || undefined,
      receiptFooter: receiptFooter.trim() || undefined,
      timeZone: businessConfig.timezone || 'Australia/Brisbane',
      dateFormat: businessConfig.dateFormat || 'DD/MM/YYYY',
      timeFormat: businessConfig.timeFormat || '12h',
      cloudflared: editingStore?.cloudflared || {
        tunnelHostname: `mssql-${code.trim().toLowerCase()}.kwikstop.com.au`,
        tunnelToken: '',
        tunnelId: `tunnel_${storeId}`,
        localPort: nextPort,
        protocol: 'tcp',
        originTarget: `tcp://${businessConfig.posIntegration.sqlServerHost || '127.0.0.1'}:${businessConfig.posIntegration.sqlPort || 1433}`,
        status: 'Active',
        lastPing: new Date().toISOString(),
        latencyMs: 18,
        autoReconnect: true,
      },
      sql: editingStore?.sql || {
        server: businessConfig.posIntegration.sqlServerHost || '127.0.0.1',
        port: businessConfig.posIntegration.sqlPort || nextPort,
        database: businessConfig.posIntegration.sqlDatabase || 'IPSTransaction',
        user: '',
        password: '',
        authType: 'sql',
        encrypt: false,
        trustServerCertificate: true,
      },
      cashVarianceThresholds: {
        enabled: varianceFlaggingEnabled,
        showEmoji: varianceShowEmoji,
        perfect: {
          label: tierPerfectLabel.trim() || 'Perfect / Spot-On',
          maxThreshold: Math.abs(parseFloat(tierPerfectThreshold)) || 0.10,
          emoji: tierPerfectEmoji.trim() || '🎯',
        },
        good: {
          label: tierGoodLabel.trim() || 'Minor / Acceptable',
          maxThreshold: Math.abs(parseFloat(tierGoodThreshold)) || 0.90,
          emoji: tierGoodEmoji.trim() || '✅',
        },
        moderate: {
          label: tierModerateLabel.trim() || 'Moderate Discrepancy',
          maxThreshold: Math.abs(parseFloat(tierModerateThreshold)) || 5.00,
          emoji: tierModerateEmoji.trim() || '⚠️',
        },
        concerned: {
          label: tierConcernedLabel.trim() || 'Concerning Variance',
          maxThreshold: Math.abs(parseFloat(tierConcernedThreshold)) || 10.00,
          emoji: tierConcernedEmoji.trim() || '🔍',
        },
        redFlag: {
          label: tierRedFlagLabel.trim() || 'Red Flag / Critical Alert',
          emoji: tierRedFlagEmoji.trim() || '🚨',
        },
      },
      createdAt: editingStore ? editingStore.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    let updatedStores: StoreLocation[];
    if (editingStore) {
      updatedStores = stores.map((s) => (s.id === editingStore.id ? newStore : isDefault ? { ...s, isDefault: false } : s));
    } else {
      updatedStores = isDefault
        ? [...stores.map((s) => ({ ...s, isDefault: false })), newStore]
        : [...stores, newStore];
    }

    try {
      const res = await posFetch('/api/stores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stores: updatedStores }),
      });
      if (!res.ok) throw new Error('Failed to save store profile');
      setStores(updatedStores);
      setIsModalOpen(false);
      showFeedback(`Successfully saved "${newStore.name}" (${newStore.code})!`);
    } catch (err: any) {
      showFeedback(err.message || 'Error saving store', false);
    }
  };

  const handleDeleteStore = (storeToDelete: StoreLocation) => {
    if (stores.length <= 1) {
      showFeedback('Cannot delete the last remaining store branch.', false);
      return;
    }
    setStorePendingDelete(storeToDelete);
  };

  const confirmDeleteStore = async () => {
    if (!storePendingDelete) return;
    setIsDeleting(true);
    const storeToDelete = storePendingDelete;
    const updated = stores.filter((s) => s.id !== storeToDelete.id);
    let newActiveId = activeStoreId;
    if (storeToDelete.id === activeStoreId) {
      newActiveId = updated[0]?.id || '';
      setActiveStoreId(newActiveId);
    }

    try {
      const res = await posFetch('/api/stores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stores: updated, activeStoreId: newActiveId }),
      });
      if (!res.ok) throw new Error('Failed to delete store on server');
      setStores(updated);
      setStorePendingDelete(null);
      showFeedback(`Successfully deleted store branch "${storeToDelete.name}" (${storeToDelete.code}).`);
      if (storeToDelete.id === activeStoreId && updated[0] && onStoreSwitched) {
        onStoreSwitched(updated[0]);
      }
    } catch (err: any) {
      showFeedback(err.message || 'Failed to delete store.', false);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSwitchActiveStore = async (storeToActivate: StoreLocation) => {
    try {
      const res = await posFetch('/api/stores/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeId: storeToActivate.id }),
      });
      if (!res.ok) throw new Error('Failed to switch store');
      setActiveStoreId(storeToActivate.id);
      showFeedback(`Active store switched to "${storeToActivate.name}" (${storeToActivate.code})!`);
      if (onStoreSwitched) {
        onStoreSwitched(storeToActivate);
      }
    } catch (err: any) {
      showFeedback(err.message || 'Error switching store', false);
    }
  };

  const handleTestConnection = async (st: StoreLocation) => {
    setTestingStoreId(st.id);
    setTestResult(null);
    const startTime = Date.now();
    const fallback = businessConfig.posIntegration;
    const tunnelHostname =
      st.cloudflared?.tunnelHostname?.trim() || fallback.tunnelHostname || '';
    const localPort =
      Number(st.cloudflared?.localPort) ||
      Number(st.sql?.port) ||
      Number(fallback.localPort) ||
      14333;

    try {
      const res = await posFetch('/api/tunnel/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId: st.id,
          storeName: st.name,
          tunnelHostname,
          localPort,
          cloudflareTunnelEnabled: Boolean(tunnelHostname),
          server: st.sql?.server?.trim() || fallback.sqlServerHost || '127.0.0.1',
          port: Number(st.sql?.port) || localPort,
          database: st.sql?.database?.trim() || fallback.sqlDatabase || 'IPSTransaction',
          user: st.sql?.user?.trim() || fallback.sqlUser || '',
          password:
            st.sql?.password && !/^•+$/.test(st.sql.password.trim())
              ? st.sql.password
              : fallback.sqlPassword || '',
          trustServerCertificate:
            st.sql?.trustServerCertificate ?? fallback.sqlTrustServerCertificate ?? true,
          forceReconnect: true,
        }),
      });
      const latency = Date.now() - startTime;
      const data = await res.json();
      const base = normalizePosApiBaseUrl(fallback.apiBaseUrl);
      const checkedAt = new Date().toISOString();
      const isSqlLive =
        typeof data.isLive === 'boolean'
          ? data.isLive === true && data.connected === true
          : data.connected === true;
      if (isSqlLive) {
        clearPosAuthPause();
        const okMessage = `Tunnel active & reachable via Cloudflare Zero Trust (${tunnelHostname || data.server} -> ${data.database || st.sql?.database || 'IPSTransaction'})`;
        recordPosDiagnostic({
          ok: true,
          backendReachable: true,
          sqlConnected: true,
          attemptedUrl: `${base}/api/tunnel/connect`,
          httpStatus: res.status,
          contentType: res.headers.get('content-type') || 'application/json',
          reason: okMessage,
          checkedAt,
        });
        setTestResult({
          storeId: st.id,
          success: true,
          latency: data.elapsedMs ?? (latency < 10 ? 15 : latency),
          message: okMessage,
        });
      } else {
        const errMessage =
          data.error ||
          data.message ||
          'Connection failed. Verify cloudflared connector daemon is running.';
        recordPosDiagnostic({
          ok: false,
          backendReachable: true,
          sqlConnected: false,
          attemptedUrl: `${base}/api/tunnel/connect`,
          httpStatus: res.status,
          contentType: res.headers.get('content-type') || 'application/json',
          errorCode: typeof data.errorCode === 'string' ? data.errorCode : undefined,
          reason: errMessage,
          checkedAt,
        });
        setTestResult({
          storeId: st.id,
          success: false,
          message: errMessage,
        });
      }
    } catch (err: any) {
      const errMessage = err?.message
        ? `Could not reach server tunnel endpoint (${err.message}).`
        : 'Could not reach server tunnel endpoint.';
      recordPosDiagnostic({
        ok: false,
        backendReachable: false,
        sqlConnected: false,
        attemptedUrl: `${normalizePosApiBaseUrl(fallback.apiBaseUrl)}/api/tunnel/connect`,
        reason: errMessage,
        checkedAt: new Date().toISOString(),
      });
      setTestResult({
        storeId: st.id,
        success: false,
        message: errMessage,
      });
    } finally {
      setTestingStoreId(null);
    }
  };

  const handleCopyTunnelToken = (token: string, storeId: string) => {
    if (!token) return;
    void navigator.clipboard.writeText(token);
    setCopiedTokenId(storeId);
    setTimeout(() => setCopiedTokenId(null), 2500);
  };

  // Filtered list of stores
  const filteredStores = useMemo(() => {
    return stores.filter((st) => {
      const matchSearch =
        searchQuery === '' ||
        st.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        st.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (st.city && st.city.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (st.managerName && st.managerName.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (st.cloudflared?.tunnelHostname && st.cloudflared.tunnelHostname.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchStatus =
        statusFilter === 'all' ||
        (statusFilter === 'active' && st.isActive) ||
        (statusFilter === 'inactive' && !st.isActive);

      const matchType =
        typeFilter === 'all' || st.storeType === typeFilter;

      return matchSearch && matchStatus && matchType;
    });
  }, [stores, searchQuery, statusFilter, typeFilter]);

  const activeStoresCount = stores.filter((s) => s.isActive).length;
  const connectedTunnelsCount = stores.filter((s) => s.cloudflared?.status === 'Active' || s.cloudflared?.status === 'Connected').length;

  return (
    <div className="space-y-6">
      <MasterSettingsBanner
        compact
        title="Global Tunnels, SQL Credentials, Regional & Backups in Master Settings"
        description="Edit HQ profile, Cloudflare Tunnel API URL, default SQL host/database, timezone, theme, staff PINs, or JSON system restore from Store & Staff Settings."
        statusPills={[
          {
            label: 'Tunnel API',
            value: businessConfig.posIntegration.apiBaseUrl ? 'Configured' : 'Offline / Local',
            tone: businessConfig.posIntegration.apiBaseUrl ? 'emerald' : 'amber',
          },
          {
            label: 'SQL Default',
            value: `${businessConfig.posIntegration.sqlServerHost}:${businessConfig.posIntegration.sqlPort}`,
            tone: 'slate',
          },
          {
            label: 'Theme',
            value: businessConfig.theme,
            tone: 'blue',
          },
        ]}
        onOpenMasterSettings={onOpenMasterSettings}
        canOpenMasterSettings={canOpenMasterSettings}
      />

      {/* Top Banner / Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-blue-600 text-white rounded-2xl shadow-xs">
            <Store className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-black text-slate-900 tracking-tight">Branch Operations &amp; Variance Rules</h2>
              <span className="px-2.5 py-0.5 bg-blue-50 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold">
                {stores.length} Branches
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Switch active POS branch, customize thermal receipt templates, configure cash variance tiers, and generate Windows .BAT tunnel scripts.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setGuideSelectedStoreId(activeStoreId);
              setIsGuideOpen(true);
            }}
            className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
          >
            <BookOpen className="w-4 h-4 text-indigo-600" />
            <span>Tunnel Scripts (.BAT)</span>
          </button>

          {userRole === 'admin' && (
            <button
              type="button"
              onClick={handleOpenAdd}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add New Store</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback Alert */}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl text-xs font-bold border flex items-center gap-2.5 animate-in fade-in duration-200 ${
            feedback.success
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : 'bg-rose-50 text-rose-900 border-rose-200'
          }`}
        >
          {feedback.success ? (
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Overview Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            Total Branches
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-black text-slate-900">{stores.length}</span>
            <span className="text-[11px] text-slate-500 font-medium">Locations</span>
          </div>
        </div>

        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
          <span className="text-[11px] font-bold text-emerald-600 uppercase tracking-wider block">
            Operational Status
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-black text-emerald-700">{activeStoresCount}</span>
            <span className="text-[11px] text-slate-500 font-medium">Active Stores</span>
          </div>
        </div>

        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
          <span className="text-[11px] font-bold text-blue-600 uppercase tracking-wider block">
            Cloudflare Tunnels
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-black text-blue-700">{connectedTunnelsCount}</span>
            <span className="text-[11px] text-emerald-600 font-bold flex items-center gap-1">
              <Wifi className="w-3 h-3" /> Live QUIC
            </span>
          </div>
        </div>

        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
          <span className="text-[11px] font-bold text-indigo-600 uppercase tracking-wider block">
            Current Active Session
          </span>
          <div className="mt-1 truncate">
            <span className="text-xs font-extrabold text-slate-900 truncate block">
              {stores.find((s) => s.id === activeStoreId)?.name || 'Default Store'}
            </span>
            <span className="text-[10px] text-slate-500 font-mono">
              {stores.find((s) => s.id === activeStoreId)?.code || 'ST-4812'}
            </span>
          </div>
        </div>
      </div>

      {/* Cloudflare Tunnel Quick Guide Callout */}
      <div className="p-4.5 bg-gradient-to-r from-indigo-950 via-slate-900 to-indigo-900 text-white rounded-2xl shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-indigo-800/40">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-indigo-400" />
            <span className="text-xs font-bold text-white uppercase tracking-wider">
              Cloudflare Zero Trust Ingress Connector
            </span>
            <span className="px-2 py-0.5 bg-indigo-500/30 text-indigo-200 rounded-md text-[9px] font-bold">
              Automated Script Generator
            </span>
          </div>
          <p className="text-[11px] text-slate-300 max-w-2xl leading-relaxed">
            Connect any physical branch's IdealPOS back-office server without static IPs or open firewall ports. Download customized <code className="text-indigo-300 font-mono font-bold bg-indigo-950/60 px-1 py-0.5 rounded">start-tunnel.bat</code> Windows scripts and <code className="text-indigo-300 font-mono font-bold bg-indigo-950/60 px-1 py-0.5 rounded">config.yml</code> files for instant deployment.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setGuideSelectedStoreId(activeStoreId);
            setIsGuideOpen(true);
          }}
          className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs rounded-xl shadow-xs flex items-center gap-1.5 shrink-0 self-start sm:self-auto cursor-pointer transition-all"
        >
          <BookOpen className="w-4 h-4" />
          <span>Open Guide &amp; Scripts</span>
        </button>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-white border border-slate-200 rounded-2xl shadow-2xs">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search stores, codes, manager, tunnel host..."
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:ring-2 focus:ring-blue-500 outline-hidden"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end flex-wrap">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-hidden"
          >
            <option value="all">All Formats</option>
            <option value="Flagship">Flagship</option>
            <option value="Standard">Standard Retail</option>
            <option value="Express">Express Metro</option>
            <option value="Fuel & Retail">Fuel &amp; Retail</option>
            <option value="Drive-Thru">Drive-Thru</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-hidden"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Only</option>
            <option value="inactive">Inactive Only</option>
          </select>
        </div>
      </div>

      {/* Store Locations List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
            Branch Locations ({filteredStores.length} of {stores.length})
          </h3>
          <span className="text-[11px] text-slate-500">
            Click <strong>"Make Active"</strong> to route POS telemetry and orders to that store
          </span>
        </div>

        {filteredStores.length === 0 ? (
          <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-300 rounded-2xl space-y-3">
            <Store className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-xs text-slate-600 font-medium">
              No store branches found matching your search criteria.
            </p>
            <button
              type="button"
              onClick={handleOpenAdd}
              className="px-4 py-2 bg-blue-600 text-white text-xs font-bold rounded-xl"
            >
              Add New Store
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredStores.map((st) => {
              const isCurrent = st.id === activeStoreId;
              const colorInfo = THEME_COLORS.find((c) => c.id === st.themeColor) || THEME_COLORS[0];

              return (
                <div
                  key={st.id}
                  className={`p-5 rounded-2xl border transition-all duration-200 relative flex flex-col justify-between ${
                    isCurrent
                      ? 'bg-blue-50/40 border-blue-400 shadow-sm ring-2 ring-blue-500/20'
                      : 'bg-white border-slate-200 hover:border-slate-300 shadow-xs'
                  }`}
                >
                  {/* Top Store Header */}
                  <div>
                    <div className="flex items-start justify-between gap-3 mb-3">
                      <div className="flex items-start gap-2.5">
                        <div
                          className={`w-3.5 h-3.5 rounded-full ${colorInfo.bgClass} shrink-0 ring-2 ring-white shadow-xs mt-1`}
                        />
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="font-extrabold text-slate-900 text-sm">{st.name}</h4>
                            <span className="px-2 py-0.5 bg-slate-100 text-slate-700 font-mono font-bold text-[10px] rounded-md border border-slate-200">
                              {st.code}
                            </span>
                            {st.storeType && (
                              <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 font-bold text-[10px] rounded-md border border-indigo-200">
                                {st.storeType}
                              </span>
                            )}
                            {st.isDefault && (
                              <span className="px-1.5 py-0.5 bg-amber-100 text-amber-800 font-bold text-[9px] rounded flex items-center gap-0.5">
                                <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-500" /> Default
                              </span>
                            )}
                          </div>

                          {/* Address & Manager */}
                          <div className="flex flex-col gap-0.5 mt-1 text-[11px] text-slate-500">
                            {st.address && (
                              <div className="flex items-center gap-1">
                                <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                <span className="truncate">{st.address} {st.city ? `, ${st.city}` : ''} {st.state || ''}</span>
                              </div>
                            )}
                            {st.managerName && (
                              <div className="flex items-center gap-1 text-[10px] text-slate-600 font-medium">
                                <Users className="w-3 h-3 text-slate-400 shrink-0" />
                                <span>Manager: <strong>{st.managerName}</strong></span>
                                {st.operatingHours && <span className="text-slate-400">• {st.operatingHours}</span>}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isCurrent ? (
                          <span className="px-2.5 py-1 bg-blue-600 text-white font-extrabold text-[10px] rounded-lg shadow-2xs flex items-center gap-1">
                            <Check className="w-3 h-3" /> Active Store
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleSwitchActiveStore(st)}
                            className="px-2.5 py-1 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 font-bold text-[10px] rounded-lg transition-colors cursor-pointer shadow-2xs"
                          >
                            Make Active
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Technical Matrix: Tunnel, SQL, Timezone & Receipt Config */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50/80 p-3 rounded-xl border border-slate-100 text-[11px] mb-3">
                      <div>
                        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">
                          Cloudflare Host
                        </span>
                        <div className="flex items-center gap-1 font-mono font-bold text-slate-800 truncate">
                          <Wifi className="w-3 h-3 text-emerald-500 shrink-0" />
                          <span className="truncate">{st.cloudflared?.tunnelHostname || 'mssql.kwikstop.com.au'}</span>
                        </div>
                      </div>

                      <div>
                        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">
                          IdealPOS SQL DB
                        </span>
                        <div className="flex items-center gap-1 font-mono font-bold text-slate-800 truncate">
                          <Server className="w-3 h-3 text-indigo-500 shrink-0" />
                          <span className="truncate">{st.sql?.database || 'IPSTransaction'} (:{st.sql?.port || st.cloudflared?.localPort || 14333})</span>
                        </div>
                      </div>

                      <div>
                        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">
                          Timezone &amp; Format
                        </span>
                        <div className="flex items-center gap-1 font-semibold text-slate-700 truncate">
                          <Globe className="w-3 h-3 text-blue-500 shrink-0" />
                          <span className="truncate">{(st.timeZone || 'Australia/Brisbane').split('/')[1] || 'Brisbane'} ({st.dateFormat || 'DD/MM/YYYY'})</span>
                        </div>
                      </div>

                      <div>
                        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">
                          Receipt Template
                        </span>
                        <div className="flex items-center gap-1 font-semibold text-slate-700 truncate">
                          <Receipt className="w-3 h-3 text-amber-500 shrink-0" />
                          <span className="truncate">{st.receiptHeader ? 'Custom Heading' : 'Standard Header'}</span>
                        </div>
                      </div>
                    </div>

                    {/* Test Result Message (if tested) */}
                    {testResult && testResult.storeId === st.id && (
                      <div
                        className={`p-2.5 rounded-xl text-[11px] font-bold border mb-3 flex items-center justify-between gap-2 ${
                          testResult.success
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-rose-50 text-rose-800 border-rose-200'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          {testResult.success ? (
                            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : (
                            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          )}
                          <span>{testResult.message}</span>
                        </div>
                        {testResult.latency && (
                          <span className="px-2 py-0.5 bg-emerald-200/60 text-emerald-900 rounded font-mono text-[10px]">
                            {testResult.latency}ms
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Action Buttons Footer */}
                  <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleTestConnection(st)}
                        disabled={testingStoreId === st.id}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[10px] rounded-lg transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${testingStoreId === st.id ? 'animate-spin text-blue-600' : ''}`}
                        />
                        <span>{testingStoreId === st.id ? 'Testing...' : 'Test Connection'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setGuideSelectedStoreId(st.id);
                          setIsGuideOpen(true);
                        }}
                        className="px-2 py-1 text-indigo-600 hover:bg-indigo-50 font-bold text-[10px] rounded-lg transition-colors flex items-center gap-1"
                      >
                        <Terminal className="w-3 h-3" />
                        <span>Get .BAT Script</span>
                      </button>

                      {st.cloudflared?.tunnelToken && (
                        <button
                          type="button"
                          onClick={() => handleCopyTunnelToken(st.cloudflared?.tunnelToken || '', st.id)}
                          className="px-2 py-1 text-slate-600 hover:bg-slate-100 font-bold text-[10px] rounded-lg transition-colors flex items-center gap-1"
                          title="Copy Cloudflare Tunnel Token"
                        >
                          {copiedTokenId === st.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" />
                              <span className="text-emerald-600">Copied!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy Token</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {userRole === 'admin' && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDuplicateStore(st)}
                          className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                          title="Duplicate / Clone Store Configuration"
                        >
                          <Layers className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(st)}
                          className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                          title="Edit Store & Tunnel Configuration"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteStore(st)}
                          disabled={stores.length <= 1}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                          title="Delete Store"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ADD / EDIT STORE MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="bg-slate-900 text-white p-5 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-600 text-white rounded-xl">
                  <Store className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {editingStore ? `Edit Store: ${editingStore.name}` : 'Add New Store Branch'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Configure store profile, Cloudflare Zero Trust tunnel routing, and IdealPOS SQL database.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Navigation Sub-Tabs */}
            <div className="flex items-center gap-1 px-5 pt-3 border-b border-slate-200 bg-slate-50 shrink-0 overflow-x-auto">
              <button
                type="button"
                onClick={() => setModalTab('profile')}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  modalTab === 'profile'
                    ? 'border-blue-600 text-blue-600 bg-white rounded-t-lg shadow-2xs'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Building className="w-3.5 h-3.5" />
                <span>1. Branch Profile &amp; Status</span>
              </button>

              <button
                type="button"
                onClick={() => setModalTab('receipt')}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  modalTab === 'receipt'
                    ? 'border-amber-600 text-amber-700 bg-white rounded-t-lg shadow-2xs'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>2. Receipt Header/Footer</span>
              </button>

              <button
                type="button"
                onClick={() => setModalTab('variance')}
                className={`px-3 py-2 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  modalTab === 'variance'
                    ? 'border-rose-600 text-rose-700 bg-white rounded-t-lg shadow-2xs'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>3. Cash Variance Thresholds</span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-4 text-xs text-slate-700">
              {/* TAB 1: Branch Operational Identity */}
              {modalTab === 'profile' && (
                <div className="space-y-4">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600">
                    Store HQ address, phone, email, timezone ({businessConfig.timezone}), theme ({businessConfig.theme}), Cloudflare tunnel API, and SQL credentials are inherited from Master Store &amp; Staff Settings.
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Branch Label <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g. Kwik Stop — Hermit Park"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold focus:bg-white focus:ring-2 focus:ring-blue-500 outline-hidden"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Branch Code <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={code}
                        onChange={(e) => setCode(e.target.value.toUpperCase())}
                        placeholder="e.g. KS01"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono font-bold focus:bg-white focus:ring-2 focus:ring-blue-500 outline-hidden"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Store Format / Type
                      </label>
                      <select
                        value={storeType}
                        onChange={(e) => setStoreType(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold focus:bg-white outline-hidden"
                      >
                        {STORE_TYPES.map((t) => (
                          <option key={t.id} value={t.id}>{t.label}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Branch Manager Label
                      </label>
                      <input
                        type="text"
                        value={managerName}
                        onChange={(e) => setManagerName(e.target.value)}
                        placeholder="e.g. Sarah Jenkins"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs focus:bg-white outline-hidden"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        POS Terminals Count
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="20"
                        value={posTerminalCount}
                        onChange={(e) => setPosTerminalCount(Number(e.target.value))}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold focus:bg-white outline-hidden"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Tax / GST %
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="30"
                        value={taxRate}
                        onChange={(e) => setTaxRate(Number(e.target.value))}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold focus:bg-white outline-hidden"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Internal Branch Notes / Remarks
                    </label>
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Register notes, local delivery bay instructions..."
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs focus:bg-white outline-hidden"
                    />
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex flex-wrap gap-5">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isActive}
                        onChange={(e) => setIsActive(e.target.checked)}
                        className="rounded text-blue-600"
                      />
                      <span className="font-bold text-xs text-slate-800">Active Operational Branch</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isDefault}
                        onChange={(e) => setIsDefault(e.target.checked)}
                        className="rounded text-blue-600"
                      />
                      <span className="font-bold text-xs text-slate-800">Primary Default Branch</span>
                    </label>
                  </div>
                </div>
              )}

              {/* TAB 2: Receipt Default Heading & Footer */}
              {modalTab === 'receipt' && (
                <div className="space-y-5">
                  <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <Receipt className="w-4 h-4 text-amber-600" />
                      <span>Custom Receipt Header &amp; Footer for {name || 'this Store'}</span>
                    </div>
                    <p className="text-[11px] text-amber-800 leading-relaxed">
                      Configure the default header lines (business name, address, ABN, trading hours) and the footer message (promotions, exchange policy, return window) printed on thermal receipts and displayed in the Sales History receipt viewer.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {/* Left Side: Inputs */}
                    <div className="space-y-4">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-bold text-slate-800 flex items-center gap-1">
                            <FileText className="w-3.5 h-3.5 text-amber-600" />
                            <span>Default Receipt Heading</span>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setReceiptHeader(
                                `${name || 'KWIKSTOP CONVENIENCE'}\n${editingStore?.address || businessConfig.address}\nPh: ${editingStore?.phone || businessConfig.phone} · ABN: ${businessConfig.abn}\nIdealPOS Register 01`
                              )
                            }
                            className="text-[10px] text-blue-600 hover:underline font-bold cursor-pointer"
                          >
                            Generate from Store Info
                          </button>
                        </div>
                        <textarea
                          rows={4}
                          value={receiptHeader}
                          onChange={(e) => setReceiptHeader(e.target.value)}
                          placeholder={`KWIKSTOP CONVENIENCE STORE\n${editingStore?.address || businessConfig.address}\nPh: ${editingStore?.phone || businessConfig.phone} · ABN: ${businessConfig.abn}\nIdealPOS Register 01`}
                          className="w-full p-3 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono focus:bg-white focus:ring-2 focus:ring-amber-500 outline-hidden leading-relaxed"
                        />
                        <p className="text-[10px] text-slate-500 mt-1">
                          Leave empty to use automatic store title &amp; address header.
                        </p>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-bold text-slate-800 flex items-center gap-1">
                            <FileText className="w-3.5 h-3.5 text-amber-600" />
                            <span>Default Receipt Footer</span>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setReceiptFooter(
                                `*** THANK YOU FOR SHOPPING AT ${(name || 'KWIKSTOP').toUpperCase()} ***\nKeep receipt for returns or exchanges within 14 days.\nFuel discount voucher available on next fill-up!`
                              )
                            }
                            className="text-[10px] text-blue-600 hover:underline font-bold cursor-pointer"
                          >
                            Load Template
                          </button>
                        </div>
                        <textarea
                          rows={4}
                          value={receiptFooter}
                          onChange={(e) => setReceiptFooter(e.target.value)}
                          placeholder={`*** THANK YOU FOR SHOPPING AT ${(name || 'KWIKSTOP').toUpperCase()} ***\nKeep receipt for returns or exchanges within 14 days.\nVisit us at kwikstop.com.au`}
                          className="w-full p-3 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono focus:bg-white focus:ring-2 focus:ring-amber-500 outline-hidden leading-relaxed"
                        />
                        <p className="text-[10px] text-slate-500 mt-1">
                          Appears at the very bottom of printed and exported receipts.
                        </p>
                      </div>
                    </div>

                    {/* Right Side: Live Thermal Receipt Preview */}
                    <div className="space-y-2">
                      <label className="block text-[11px] font-bold text-slate-700 flex items-center gap-1">
                        <Printer className="w-3.5 h-3.5 text-slate-500" />
                        <span>Live Thermal Paper Preview (80mm)</span>
                      </label>
                      <div className="p-4 bg-slate-900 rounded-xl border border-slate-800 shadow-inner">
                        <div className="bg-white text-slate-900 p-4 rounded-lg shadow-sm font-mono text-[10px] leading-tight space-y-2 border border-slate-200">
                          {/* Receipt Header Preview */}
                          <div className="text-center pb-2 border-b border-dashed border-slate-400 font-bold whitespace-pre-line text-slate-900">
                            {receiptHeader || `${name || 'KWIKSTOP CONVENIENCE'}\n${editingStore?.address || businessConfig.address}\nPh: ${editingStore?.phone || businessConfig.phone}`}
                          </div>

                          <div className="space-y-0.5 text-slate-600 text-[9px] py-1 border-b border-dashed border-slate-300">
                            <div className="flex justify-between">
                              <span>Receipt #:</span>
                              <span className="font-bold text-slate-900">REC-98231</span>
                            </div>
                            <div className="flex justify-between">
                              <span>Clerk Name:</span>
                              <span className="font-bold text-blue-700">{managerName || 'Sarah Jenkins'}</span>
                            </div>
                            <div className="flex justify-between">
                              <span>Terminal:</span>
                              <span>Register 01</span>
                            </div>
                          </div>

                          {/* Sample Items */}
                          <div className="space-y-1 py-1 border-b border-dashed border-slate-300">
                            <div className="flex justify-between font-bold">
                              <span>COCA COLA 600ML</span>
                              <span>$4.50</span>
                            </div>
                            <div className="flex justify-between text-slate-500 text-[9px]">
                              <span>1 x $4.50 (Includes GST)</span>
                              <span className="text-purple-700 font-bold">Promo -$0.50</span>
                            </div>
                          </div>

                          <div className="flex justify-between font-extrabold text-xs pt-1">
                            <span>TOTAL PAID:</span>
                            <span>$4.00</span>
                          </div>

                          {/* Receipt Footer Preview */}
                          <div className="text-center pt-2 border-t border-dashed border-slate-400 text-slate-700 whitespace-pre-line text-[9px]">
                            {receiptFooter || '*** THANK YOU FOR SHOPPING ***\nKeep receipt for returns within 14 days.'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: Cash Variance Thresholds */}
              {modalTab === 'variance' && (
                <div className="space-y-4">
                  {/* Info Header */}
                  <div className="bg-rose-50/60 border border-rose-200 rounded-xl p-3.5 flex items-start gap-3">
                    <div className="p-2 bg-rose-100 text-rose-700 rounded-lg shrink-0 mt-0.5">
                      <Sliders className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="font-bold text-xs text-rose-900">
                        Cash Variance Flagging & Shift Audit Thresholds
                      </h4>
                      <p className="text-[11px] text-rose-800 leading-relaxed mt-0.5">
                        Define 5 customized variance tolerance levels for this store. Minor discrepancies can be marked as normal/acceptable, while larger and frequent errors trigger warning alerts or management red flags. Configured emojis reflect dynamically in reports and tables.
                      </p>
                    </div>
                  </div>

                  {/* Master Configuration Controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white border border-slate-200 rounded-xl p-4 shadow-2xs">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={varianceFlaggingEnabled}
                        onChange={(e) => setVarianceFlaggingEnabled(e.target.checked)}
                        className="rounded text-rose-600 mt-0.5"
                      />
                      <div>
                        <span className="font-bold text-xs text-slate-800 block">
                          Enable Cash Variance Flagging
                        </span>
                        <span className="text-[11px] text-slate-500 block leading-tight">
                          Categorize shift cash declarations into 5 tolerance tiers
                        </span>
                      </div>
                    </label>

                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={varianceShowEmoji}
                        onChange={(e) => setVarianceShowEmoji(e.target.checked)}
                        className="rounded text-rose-600 mt-0.5"
                      />
                      <div>
                        <span className="font-bold text-xs text-slate-800 block">
                          Show Emoji in Reports & Tables
                        </span>
                        <span className="text-[11px] text-slate-500 block leading-tight">
                          Display status emojis (e.g. 🎯, ✅, ⚠️, 🔍, 🚨) beside variance amounts
                        </span>
                      </div>
                    </label>
                  </div>

                  {/* 5 Thresholds Configuration */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-slate-800">
                        5-Tier Tolerance Thresholds & Professional Labels
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Absolute variance range: +/- difference from expected drawer cash
                      </span>
                    </div>

                    {/* Tier 1: Perfect */}
                    <div className="bg-emerald-50/40 border border-emerald-200 rounded-xl p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-emerald-500" />
                          <span className="font-bold text-xs text-emerald-900">Tier 1: Perfect Balance</span>
                          <span className="text-[10px] text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full font-medium">Spot-On Reconciled</span>
                        </div>
                        <span className="text-[11px] text-emerald-700 font-semibold">
                          Less than +/- ${tierPerfectThreshold}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Max Deviation ($)</label>
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs">$</span>
                            <input
                              type="number"
                              step="0.05"
                              min="0"
                              value={tierPerfectThreshold}
                              onChange={(e) => setTierPerfectThreshold(e.target.value)}
                              className="w-full pl-6 pr-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-emerald-500"
                              placeholder="0.10"
                            />
                          </div>
                        </div>
                        <div className="sm:col-span-6">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Professional Label</label>
                          <input
                            type="text"
                            value={tierPerfectLabel}
                            onChange={(e) => setTierPerfectLabel(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-emerald-500"
                            placeholder="Perfect / Spot-On"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Emoji Icon</label>
                          <input
                            type="text"
                            value={tierPerfectEmoji}
                            onChange={(e) => setTierPerfectEmoji(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-center"
                            placeholder="🎯"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Tier 2: Good / Minor */}
                    <div className="bg-blue-50/40 border border-blue-200 rounded-xl p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-blue-500" />
                          <span className="font-bold text-xs text-blue-900">Tier 2: Minor / Acceptable</span>
                          <span className="text-[10px] text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-full font-medium">Standard Daily Deviation</span>
                        </div>
                        <span className="text-[11px] text-blue-700 font-semibold">
                          +/- ${tierPerfectThreshold} to +/- ${tierGoodThreshold}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Max Deviation ($)</label>
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs">$</span>
                            <input
                              type="number"
                              step="0.05"
                              min="0"
                              value={tierGoodThreshold}
                              onChange={(e) => setTierGoodThreshold(e.target.value)}
                              className="w-full pl-6 pr-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-blue-500"
                              placeholder="0.90"
                            />
                          </div>
                        </div>
                        <div className="sm:col-span-6">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Professional Label</label>
                          <input
                            type="text"
                            value={tierGoodLabel}
                            onChange={(e) => setTierGoodLabel(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-blue-500"
                            placeholder="Minor / Acceptable"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Emoji Icon</label>
                          <input
                            type="text"
                            value={tierGoodEmoji}
                            onChange={(e) => setTierGoodEmoji(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-center"
                            placeholder="✅"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Tier 3: Moderate */}
                    <div className="bg-amber-50/40 border border-amber-200 rounded-xl p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-amber-500" />
                          <span className="font-bold text-xs text-amber-900">Tier 3: Moderate Discrepancy</span>
                          <span className="text-[10px] text-amber-700 bg-amber-100/80 px-2 py-0.5 rounded-full font-medium">Noticeable Difference</span>
                        </div>
                        <span className="text-[11px] text-amber-700 font-semibold">
                          +/- ${tierGoodThreshold} to +/- ${tierModerateThreshold}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Max Deviation ($)</label>
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs">$</span>
                            <input
                              type="number"
                              step="0.50"
                              min="0"
                              value={tierModerateThreshold}
                              onChange={(e) => setTierModerateThreshold(e.target.value)}
                              className="w-full pl-6 pr-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-amber-500"
                              placeholder="5.00"
                            />
                          </div>
                        </div>
                        <div className="sm:col-span-6">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Professional Label</label>
                          <input
                            type="text"
                            value={tierModerateLabel}
                            onChange={(e) => setTierModerateLabel(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-amber-500"
                            placeholder="Moderate Discrepancy"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Emoji Icon</label>
                          <input
                            type="text"
                            value={tierModerateEmoji}
                            onChange={(e) => setTierModerateEmoji(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-center"
                            placeholder="⚠️"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Tier 4: Concerned */}
                    <div className="bg-orange-50/40 border border-orange-200 rounded-xl p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-orange-500" />
                          <span className="font-bold text-xs text-orange-950">Tier 4: Concerning Variance</span>
                          <span className="text-[10px] text-orange-800 bg-orange-100/80 px-2 py-0.5 rounded-full font-medium">Verification Required</span>
                        </div>
                        <span className="text-[11px] text-orange-800 font-semibold">
                          +/- ${tierModerateThreshold} to +/- ${tierConcernedThreshold}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Max Deviation ($)</label>
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs">$</span>
                            <input
                              type="number"
                              step="1.00"
                              min="0"
                              value={tierConcernedThreshold}
                              onChange={(e) => setTierConcernedThreshold(e.target.value)}
                              className="w-full pl-6 pr-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-orange-500"
                              placeholder="10.00"
                            />
                          </div>
                        </div>
                        <div className="sm:col-span-6">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Professional Label</label>
                          <input
                            type="text"
                            value={tierConcernedLabel}
                            onChange={(e) => setTierConcernedLabel(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-orange-500"
                            placeholder="Concerning Variance"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Emoji Icon</label>
                          <input
                            type="text"
                            value={tierConcernedEmoji}
                            onChange={(e) => setTierConcernedEmoji(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-center"
                            placeholder="🔍"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Tier 5: Red Flag */}
                    <div className="bg-rose-50/40 border border-rose-200 rounded-xl p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-rose-600" />
                          <span className="font-bold text-xs text-rose-950">Tier 5: Red Flag / Critical Alert</span>
                          <span className="text-[10px] text-rose-800 bg-rose-100/80 px-2 py-0.5 rounded-full font-medium">Mandatory Audit</span>
                        </div>
                        <span className="text-[11px] text-rose-700 font-semibold">
                          Exceeds +/- ${tierConcernedThreshold}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Trigger Condition</label>
                          <div className="px-2.5 py-1.5 text-xs bg-slate-100 text-slate-600 font-medium rounded-lg border border-slate-200">
                            &gt; +/- ${tierConcernedThreshold}
                          </div>
                        </div>
                        <div className="sm:col-span-6">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Professional Label</label>
                          <input
                            type="text"
                            value={tierRedFlagLabel}
                            onChange={(e) => setTierRedFlagLabel(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-rose-500"
                            placeholder="Red Flag / Critical Alert"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-bold text-slate-600 block mb-1">Emoji Icon</label>
                          <input
                            type="text"
                            value={tierRedFlagEmoji}
                            onChange={(e) => setTierRedFlagEmoji(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-center"
                            placeholder="🚨"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Real-time Preview Simulator */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-slate-800 flex items-center gap-1.5">
                        <Eye className="w-3.5 h-3.5 text-slate-500" />
                        Live Cash Variance Table Column Preview
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {varianceShowEmoji ? 'Emoji display enabled' : 'Emoji display disabled'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                      {[
                        { label: 'Zero Difference', val: 0.00 },
                        { label: 'Small Rounding', val: -0.45 },
                        { label: 'Register Float Error', val: 3.50 },
                        { label: 'Suspicious Shortage', val: -8.50 },
                        { label: 'Critical Variance', val: -25.00 },
                      ].map((demo, idx) => {
                        const tempConfig: CashVarianceThresholds = {
                          enabled: varianceFlaggingEnabled,
                          showEmoji: varianceShowEmoji,
                          perfect: { label: tierPerfectLabel, maxThreshold: parseFloat(tierPerfectThreshold) || 0.10, emoji: tierPerfectEmoji },
                          good: { label: tierGoodLabel, maxThreshold: parseFloat(tierGoodThreshold) || 0.90, emoji: tierGoodEmoji },
                          moderate: { label: tierModerateLabel, maxThreshold: parseFloat(tierModerateThreshold) || 5.00, emoji: tierModerateEmoji },
                          concerned: { label: tierConcernedLabel, maxThreshold: parseFloat(tierConcernedThreshold) || 10.00, emoji: tierConcernedEmoji },
                          redFlag: { label: tierRedFlagLabel, emoji: tierRedFlagEmoji },
                        };
                        const evaluated = evaluateCashVariance(demo.val, tempConfig);
                        return (
                          <div key={idx} className="bg-white border border-slate-200 rounded-lg p-2 text-center space-y-1 shadow-2xs">
                            <span className="text-[10px] text-slate-400 block truncate">{demo.label}</span>
                            <span className="font-mono font-bold text-xs text-slate-800 block">
                              {demo.val >= 0 ? `+$${demo.val.toFixed(2)}` : `-$${Math.abs(demo.val).toFixed(2)}`}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${evaluated.badgeBg} ${evaluated.badgeText} ${evaluated.badgeBorder}`}
                            >
                              {evaluated.showEmoji && <span>{evaluated.emoji}</span>}
                              <span className="truncate max-w-[85px]">{evaluated.label}</span>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-50 px-5 py-3.5 border-t border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl border border-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
              </div>

              <div className="flex items-center gap-2">
                {modalTab !== 'variance' ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (modalTab === 'profile') setModalTab('receipt');
                      else if (modalTab === 'receipt') setModalTab('variance');
                    }}
                    className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs rounded-xl flex items-center gap-1 cursor-pointer"
                  >
                    <span>Next Step</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={handleSaveStore}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>Save Store Profile</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION DIALOG MODAL */}
      {storePendingDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-5 bg-rose-50 border-b border-rose-100 flex items-start gap-3.5">
              <div className="p-2.5 bg-rose-600 text-white rounded-xl shrink-0 shadow-sm">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Delete Branch Location?
                </h3>
                <p className="text-xs text-rose-800 mt-0.5">
                  Are you sure you want to permanently delete <strong>"{storePendingDelete.name}"</strong> ({storePendingDelete.code})?
                </p>
              </div>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-600">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Store Code:</span>
                  <span className="font-mono font-bold text-slate-900">{storePendingDelete.code}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Cloudflare Tunnel:</span>
                  <span className="font-mono text-slate-800 truncate max-w-[200px]">{storePendingDelete.cloudflared?.tunnelHostname || 'N/A'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">IdealPOS SQL Port:</span>
                  <span className="font-mono text-slate-800">{storePendingDelete.sql?.port || storePendingDelete.cloudflared?.localPort || 14333}</span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                This will remove the store from active sync, live tunnel polling, and the branch selector.
              </p>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setStorePendingDelete(null)}
                disabled={isDeleting}
                className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl border border-slate-200 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteStore}
                disabled={isDeleting}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? 'Deleting...' : 'Confirm Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CLOUDFLARE GUIDE MODAL */}
      <CloudflareTunnelGuideModal
        isOpen={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
        stores={stores}
        selectedStoreId={guideSelectedStoreId || activeStoreId}
      />
    </div>
  );
}
