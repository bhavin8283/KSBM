import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertCircle,
  Banknote,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudOff,
  Cpu,
  Database,
  DownloadCloud,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Mail,
  Megaphone,
  Palette,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Server,
  Shield,
  Sparkles,
  Store,
  Tag,
  Thermometer,
  Trash2,
  Unlink,
  UploadCloud,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { PWAInstallButton } from '../../components/PWAInstallButton';
import { useStore } from '../../context/StoreContext';
import { isGeminiConfigured } from '../../shared/aiClient';
import { formatDateTimeAU } from '../../shared/formatters';
import {
  forcePushAllLocalToCloud,
  pullLatestAllFromCloud,
  useCloudSyncStatus,
} from '../../shared/supabaseSync';
import {
  createRolePresetPermissions,
  type AppTheme,
  type BusinessConfig,
  type StaffPermissions,
  type StaffProfile,
} from '../../types';
import {
  buildTunnelConnectPayloadFromConfig,
  getLastPosRemoteDiagnostic,
  isCloudflareTunnelToken,
  normalizePosApiBaseUrl,
  POS_DIAGNOSTIC_EVENT,
  probePosBackendConnection,
  type PosRemoteDiagnostic,
} from '../pos-orders/services/posApiClient';
import { STORAGE_KEYS as TEMP_LOG_STORAGE_KEYS } from '../temp-logs/constants';
import {
  loginJaaleeAccount,
  requestJaaleeVerificationCode,
} from '../temp-logs/services/jaaleeService';
import type { JaaleeConfig } from '../temp-logs/types';
import { sendTestRelayEmail } from '../../services/emailService';
import {
  PRINT_BRIDGE_TARGETS,
  generateKsbmPrintBridgeScript,
  isLoopbackPort9100Url,
  test80mmPrintBridge,
  type PrintBridgeTargetMode,
} from '../../shared/thermalPrinter';
import { MasterBackupRestoreCard } from './MasterBackupRestoreCard';

interface SettingsModuleProps {
  currentUser: StaffProfile;
}

type SettingsTab = 'store' | 'staff' | 'integrations' | 'cloud-backup';

const APP_THEME_OPTIONS: Array<{
  id: AppTheme;
  label: string;
  swatchClass: string;
  description: string;
}> = [
  { id: 'blue', label: 'Navy Blue', swatchClass: 'bg-blue-600', description: 'Classic retail blue' },
  { id: 'emerald', label: 'Emerald', swatchClass: 'bg-emerald-600', description: 'Fresh grocery green' },
  { id: 'midnight', label: 'Midnight', swatchClass: 'bg-indigo-900', description: 'Deep dusk indigo' },
  { id: 'amber', label: 'Warm Amber', swatchClass: 'bg-amber-600', description: 'Kwik Stop warm accent' },
  { id: 'slate', label: 'Slate', swatchClass: 'bg-slate-700', description: 'Neutral high-contrast' },
];

const TIMEZONE_PRESETS = [
  { value: 'Australia/Brisbane', label: 'Australia/Brisbane (AEST)' },
  { value: 'Australia/Sydney', label: 'Australia/Sydney (AEST/AEDT)' },
  { value: 'Australia/Melbourne', label: 'Australia/Melbourne (AEST/AEDT)' },
  { value: 'Australia/Perth', label: 'Australia/Perth (AWST)' },
  { value: 'Australia/Adelaide', label: 'Australia/Adelaide (ACST/ACDT)' },
  { value: 'Australia/Darwin', label: 'Australia/Darwin (ACST)' },
  { value: 'Australia/Hobart', label: 'Australia/Hobart (AEST/AEDT)' },
  { value: 'Pacific/Auckland', label: 'Pacific/Auckland (NZST/NZDT)' },
] as const;

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}

function ToggleSwitch({ checked, onChange, disabled = false, label }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 ${
        disabled
          ? 'cursor-not-allowed opacity-45 bg-slate-200 border-slate-200'
          : checked
            ? 'cursor-pointer bg-orange-600 border-orange-600'
            : 'cursor-pointer bg-slate-200 border-slate-300 hover:bg-slate-300'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-1'
        }`}
      />
    </button>
  );
}

interface SubPermissionRowProps {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

function SubPermissionRow({
  label,
  checked,
  disabled = false,
  onChange,
}: SubPermissionRowProps) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="text-xs font-medium text-slate-700">{label}</span>
      <ToggleSwitch
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        label={label}
      />
    </div>
  );
}

interface SettingsAccordionTileProps {
  id: string;
  title: string;
  description: string;
  badge?: string;
  badgeTone?: 'emerald' | 'amber' | 'slate';
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

function SettingsAccordionTile({
  id,
  title,
  description,
  badge,
  badgeTone = 'slate',
  icon: Icon,
  isOpen,
  onToggle,
  children,
}: SettingsAccordionTileProps) {
  const bodyId = `settings-tile-${id}`;
  const badgeClasses =
    badgeTone === 'emerald'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : badgeTone === 'amber'
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : 'bg-slate-100 text-slate-600 border-slate-200';

  return (
    <div
      className={`bg-white border rounded-xl transition-colors ${
        isOpen ? 'border-orange-300 shadow-xs' : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={bodyId}
        onClick={onToggle}
        className="w-full px-3.5 sm:px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer rounded-xl"
      >
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
              isOpen ? 'bg-orange-50 text-orange-600' : 'bg-slate-100 text-slate-700'
            }`}
          >
            <Icon className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs sm:text-sm font-semibold text-slate-900 leading-snug">
              {title}
            </div>
            <div className="text-[11px] text-slate-500 leading-relaxed mt-0.5">
              {description}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {badge && (
            <span
              className={`hidden sm:inline-flex text-[11px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${badgeClasses}`}
            >
              {badge}
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
              isOpen ? 'rotate-180 text-orange-600' : ''
            }`}
            aria-hidden="true"
          />
        </div>
      </button>

      {isOpen && (
        <div
          id={bodyId}
          className="border-t border-slate-100 bg-slate-50/40 px-4 sm:px-6 py-4 sm:py-5 space-y-4 rounded-b-xl"
        >
          {children}
        </div>
      )}
    </div>
  );
}

const ROLE_PRESETS = ['Admin / Owner', 'Store Manager', 'Floor Staff'] as const;

export function SettingsModule({ currentUser }: SettingsModuleProps) {
  const {
    businessConfig,
    updateBusinessConfig,
    staffList,
    addStaffMember,
    updateStaffMember,
    deleteStaffMember,
  } = useStore();

  const [activeTab, setActiveTab] = useState<SettingsTab>('store');
  const [expandedIntegration, setExpandedIntegration] = useState<string | null>(null);
  const [expandedStoreSection, setExpandedStoreSection] = useState<
    'identity' | 'thresholds' | 'suppliers' | null
  >(null);
  const [expandedStaffSection, setExpandedStaffSection] = useState<
    'directory' | 'permissions' | null
  >(null);
  const [expandedPermModule, setExpandedPermModule] = useState<string | null>(null);
  const [expandedCloudSection, setExpandedCloudSection] = useState<
    'endpoint' | 'sync' | 'backup' | null
  >(null);
  const [selectedStaffId, setSelectedStaffId] = useState<string>(
    () => staffList[0]?.id ?? currentUser.id
  );
  const [revealedPins, setRevealedPins] = useState<Record<string, boolean>>({});
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Add Staff modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('Floor Staff');
  const [newPin, setNewPin] = useState('');
  const [newShiftLabel, setNewShiftLabel] = useState('');
  const [addFormError, setAddFormError] = useState<string | null>(null);

  // Edit Staff / Reset PIN modal state
  const [editingStaff, setEditingStaff] = useState<StaffProfile | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editPin, setEditPin] = useState('');
  const [editShiftLabel, setEditShiftLabel] = useState('');
  const [editFormError, setEditFormError] = useState<string | null>(null);

  // Business Config draft state
  const [configDraft, setConfigDraft] = useState<BusinessConfig>(businessConfig);
  const [newSupplierInput, setNewSupplierInput] = useState('');
  const [customTimezoneMode, setCustomTimezoneMode] = useState<boolean>(
    () => !TIMEZONE_PRESETS.some((tz) => tz.value === businessConfig.timezone)
  );

  // Centralized Jaalee IoT verification/linking state
  const [jaaleeLinkedState, setJaaleeLinkedState] = useState<JaaleeConfig | null>(() => {
    try {
      const raw = localStorage.getItem(TEMP_LOG_STORAGE_KEYS.JAALEE_CONFIG);
      return raw ? (JSON.parse(raw) as JaaleeConfig) : null;
    } catch {
      return null;
    }
  });
  const [jaaleeCodeInput, setJaaleeCodeInput] = useState('');
  const [jaaleeBusy, setJaaleeBusy] = useState<'code' | 'login' | null>(null);
  const [jaaleeNotice, setJaaleeNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Live IdealPOS Backend / Tunnel diagnostic test state
  const [posTestBusy, setPosTestBusy] = useState(false);
  const [posTestResult, setPosTestResult] = useState<PosRemoteDiagnostic | null>(() =>
    getLastPosRemoteDiagnostic()
  );
  const [livePosStatus, setLivePosStatus] = useState<PosRemoteDiagnostic | null>(() =>
    getLastPosRemoteDiagnostic()
  );
  const [showTunnelToken, setShowTunnelToken] = useState(false);
  const [showSqlPassword, setShowSqlPassword] = useState(false);
  const [showRelaySecret, setShowRelaySecret] = useState(false);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [testEmailStatus, setTestEmailStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [showPrintBridgeToken, setShowPrintBridgeToken] = useState(false);
  const [printBridgeTargetMode, setPrintBridgeTargetMode] =
    useState<PrintBridgeTargetMode>('wifi');
  const [testing80mmPrinter, setTesting80mmPrinter] = useState(false);
  const [testPrintStatus, setTestPrintStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const skipConfigDraftResetRef = useRef(false);

  useEffect(() => {
    if (skipConfigDraftResetRef.current) {
      skipConfigDraftResetRef.current = false;
      return;
    }
    setConfigDraft(businessConfig);
    setCustomTimezoneMode(
      !TIMEZONE_PRESETS.some((tz) => tz.value === businessConfig.timezone)
    );
  }, [businessConfig]);

  const handlePosFeatureToggle = (
    key: 'enableAIChatAssistant' | 'enableDatabaseExplorer' | 'enableMultiStoreComparison',
    label: string,
    next: boolean
  ) => {
    setConfigDraft((prev) => ({
      ...prev,
      posIntegration: {
        ...prev.posIntegration,
        [key]: next,
      },
    }));
    skipConfigDraftResetRef.current = true;
    updateBusinessConfig({
      ...businessConfig,
      posIntegration: {
        ...businessConfig.posIntegration,
        [key]: next,
      },
    });
    setFeedbackBanner({
      type: 'success',
      message: `${label} ${next ? 'enabled' : 'disabled'} and saved.`,
    });
  };

  useEffect(() => {
    const handleDiagnostic = (event: Event) => {
      const detail = (event as CustomEvent<PosRemoteDiagnostic>).detail;
      if (!detail) return;
      setLivePosStatus(detail);
      setPosTestResult(detail);
    };
    window.addEventListener(POS_DIAGNOSTIC_EVENT, handleDiagnostic);
    return () => window.removeEventListener(POS_DIAGNOSTIC_EVENT, handleDiagnostic);
  }, []);

  useEffect(() => {
    if (activeTab !== 'integrations') return;
    let cancelled = false;
    const refreshLivePosStatus = () => {
      if (posTestBusy) return;
      void probePosBackendConnection(businessConfig.posIntegration.apiBaseUrl).then((diag) => {
        if (!cancelled) {
          setLivePosStatus(diag);
          setPosTestResult(diag);
        }
      });
    };
    refreshLivePosStatus();
    const intervalId = window.setInterval(refreshLivePosStatus, 25_000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [activeTab, businessConfig.posIntegration.apiBaseUrl, posTestBusy]);

  useEffect(() => {
    if (!staffList.some((member) => member.id === selectedStaffId)) {
      setSelectedStaffId(staffList[0]?.id ?? currentUser.id);
    }
  }, [currentUser.id, selectedStaffId, staffList]);

  useEffect(() => {
    if (!feedbackBanner) return;
    const timer = window.setTimeout(() => setFeedbackBanner(null), 4000);
    return () => window.clearTimeout(timer);
  }, [feedbackBanner]);

  const selectedStaff =
    staffList.find((member) => member.id === selectedStaffId) ?? staffList[0] ?? currentUser;

  const activeAdminCount = staffList.filter(
    (member) => member.active && member.permissions.adminSettings
  ).length;

  const isSelectedLastAdmin =
    selectedStaff.active && selectedStaff.permissions.adminSettings && activeAdminCount <= 1;

  const [serverGeminiReady, setServerGeminiReady] = useState<boolean>(false);
  useEffect(() => {
    let active = true;
    fetch('/api/social/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { geminiConfigured?: boolean } | null) => {
        if (active && data && typeof data.geminiConfigured === 'boolean') {
          setServerGeminiReady(data.geminiConfigured);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const geminiReady = serverGeminiReady || isGeminiConfigured();
  const supabaseEnvReady = Boolean(
    import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
  );
  const cloudSync = useCloudSyncStatus();
  const [cloudActionBusy, setCloudActionBusy] = useState<'push' | 'pull' | null>(null);
  const [showSyncSql, setShowSyncSql] = useState(false);
  const [copiedSyncSql, setCopiedSyncSql] = useState(false);

  const KSBM_SUPABASE_SETUP_SQL = `-- Run once in Supabase SQL Editor for KSBM Cross-Device Sync
CREATE TABLE IF NOT EXISTS public.ksbm_store_state (
  store_id TEXT PRIMARY KEY,
  business_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  staff_profiles JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS public.ksbm_module_records (
  store_id TEXT NOT NULL,
  module_key TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT,
  PRIMARY KEY (store_id, module_key)
);

-- Ensure columns & unique constraints exist if tables were created earlier
ALTER TABLE public.ksbm_store_state ADD COLUMN IF NOT EXISTS updated_by TEXT;
ALTER TABLE public.ksbm_store_state ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
CREATE UNIQUE INDEX IF NOT EXISTS ksbm_store_state_store_id_uidx ON public.ksbm_store_state (store_id);

ALTER TABLE public.ksbm_module_records ADD COLUMN IF NOT EXISTS updated_by TEXT;
ALTER TABLE public.ksbm_module_records ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
CREATE UNIQUE INDEX IF NOT EXISTS ksbm_module_records_store_mod_uidx ON public.ksbm_module_records (store_id, module_key);

ALTER TABLE public.ksbm_store_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ksbm_module_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ksbm_store_state_anon_all" ON public.ksbm_store_state;
CREATE POLICY "ksbm_store_state_anon_all" ON public.ksbm_store_state FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "ksbm_module_records_anon_all" ON public.ksbm_module_records;
CREATE POLICY "ksbm_module_records_anon_all" ON public.ksbm_module_records FOR ALL USING (true) WITH CHECK (true);

INSERT INTO storage.buckets (id, name, public) VALUES ('ksbm-media', 'ksbm-media', true) ON CONFLICT (id) DO NOTHING;

ALTER PUBLICATION supabase_realtime ADD TABLE public.ksbm_store_state;
ALTER PUBLICATION supabase_realtime ADD TABLE public.ksbm_module_records;`;

  const handleForcePushToCloud = async () => {
    setCloudActionBusy('push');
    try {
      const res = await forcePushAllLocalToCloud(currentUser.name);
      setFeedbackBanner({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
    } finally {
      setCloudActionBusy(null);
    }
  };

  const handlePullLatestFromCloud = async () => {
    setCloudActionBusy('pull');
    try {
      const res = await pullLatestAllFromCloud();
      setFeedbackBanner({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
    } finally {
      setCloudActionBusy(null);
    }
  };

  const handleToggleRevealPin = (staffId: string) => {
    setRevealedPins((prev) => ({ ...prev, [staffId]: !prev[staffId] }));
  };

  const handleToggleStaffActive = (staff: StaffProfile, nextActive: boolean) => {
    const result = updateStaffMember(staff.id, { active: nextActive });
    if (!result.success) {
      setFeedbackBanner({
        type: 'error',
        message: result.error ?? 'Unable to update staff status.',
      });
      return;
    }
    setFeedbackBanner({
      type: 'success',
      message: `${staff.name} marked as ${nextActive ? 'active' : 'inactive'}.`,
    });
  };

  const handleDeleteStaff = (staff: StaffProfile) => {
    const result = deleteStaffMember(staff.id);
    if (!result.success) {
      setFeedbackBanner({
        type: 'error',
        message: result.error ?? 'Unable to delete staff member.',
      });
      return;
    }
    setFeedbackBanner({
      type: 'success',
      message: `${staff.name} removed from staff directory.`,
    });
  };

  const handleUpdatePermissions = (
    staff: StaffProfile,
    updater: (prev: StaffPermissions) => StaffPermissions
  ) => {
    const nextPermissions = updater(staff.permissions);
    const result = updateStaffMember(staff.id, { permissions: nextPermissions });
    if (!result.success) {
      setFeedbackBanner({
        type: 'error',
        message: result.error ?? 'Unable to update permissions.',
      });
    }
  };

  const handleResetStaffPermissions = (staff: StaffProfile) => {
    const preset = createRolePresetPermissions(staff.role);
    const result = updateStaffMember(staff.id, { permissions: preset });
    if (!result.success) {
      setFeedbackBanner({
        type: 'error',
        message: result.error ?? 'Unable to reset permissions.',
      });
      return;
    }
    setFeedbackBanner({
      type: 'success',
      message: `Reset permissions for ${staff.name} to ${staff.role} defaults.`,
    });
  };

  const openAddModal = () => {
    setNewName('');
    setNewRole('Floor Staff');
    setNewPin('');
    setNewShiftLabel('');
    setAddFormError(null);
    setShowAddModal(true);
  };

  const handleCreateStaff = (event: FormEvent) => {
    event.preventDefault();
    setAddFormError(null);

    const result = addStaffMember({
      name: newName,
      role: newRole,
      pin: newPin,
      active: true,
      shiftLabel: newShiftLabel.trim() || newRole.trim(),
      permissions: createRolePresetPermissions(newRole),
    });

    if (!result.success || !result.staff) {
      setAddFormError(result.error ?? 'Could not add staff member.');
      return;
    }

    setSelectedStaffId(result.staff.id);
    setShowAddModal(false);
    setFeedbackBanner({
      type: 'success',
      message: `${result.staff.name} added with PIN ${result.staff.pin}.`,
    });
  };

  const openEditModal = (staff: StaffProfile) => {
    setEditingStaff(staff);
    setEditName(staff.name);
    setEditRole(staff.role);
    setEditPin(staff.pin);
    setEditShiftLabel(staff.shiftLabel);
    setEditFormError(null);
  };

  const handleSaveStaffEdit = (event: FormEvent) => {
    event.preventDefault();
    if (!editingStaff) return;
    setEditFormError(null);

    const result = updateStaffMember(editingStaff.id, {
      name: editName,
      role: editRole,
      pin: editPin,
      shiftLabel: editShiftLabel.trim() || editRole.trim(),
    });

    if (!result.success) {
      setEditFormError(result.error ?? 'Could not save staff changes.');
      return;
    }

    setEditingStaff(null);
    setFeedbackBanner({
      type: 'success',
      message: `Updated ${editName.trim()}'s profile and PIN.`,
    });
  };

  const handleAddSupplier = () => {
    const trimmed = newSupplierInput.trim();
    if (!trimmed) return;
    if (
      configDraft.defaultSuppliers.some(
        (existing) => existing.toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      setFeedbackBanner({
        type: 'error',
        message: `${trimmed} is already in the default suppliers list.`,
      });
      return;
    }
    setConfigDraft((prev) => ({
      ...prev,
      defaultSuppliers: [...prev.defaultSuppliers, trimmed],
    }));
    setNewSupplierInput('');
  };

  const handleRemoveSupplier = (supplierName: string) => {
    setConfigDraft((prev) => ({
      ...prev,
      defaultSuppliers: prev.defaultSuppliers.filter((item) => item !== supplierName),
    }));
  };

  const handleSaveBusinessConfig = (event: FormEvent) => {
    event.preventDefault();
    if (!configDraft.storeName.trim() || !configDraft.address.trim()) {
      setFeedbackBanner({
        type: 'error',
        message: 'Store Name and Street Address are required.',
      });
      return;
    }
    if (configDraft.fridgeTempRange.min >= configDraft.fridgeTempRange.max) {
      setFeedbackBanner({
        type: 'error',
        message: 'Display fridge min temperature must be lower than max temperature.',
      });
      return;
    }
    if (configDraft.freezerTempRange.min >= configDraft.freezerTempRange.max) {
      setFeedbackBanner({
        type: 'error',
        message: 'Freezer min temperature must be lower than max temperature.',
      });
      return;
    }

    const normalizedPosUrl = normalizePosApiBaseUrl(configDraft.posIntegration.apiBaseUrl);
    const savedConfig: BusinessConfig = {
      ...configDraft,
      storeId: configDraft.storeId.trim() || 'kwik-stop-queens-rd',
      storeCode: configDraft.storeCode.trim() || 'KS01',
      storeName: configDraft.storeName.trim(),
      address: configDraft.address.trim(),
      phone: configDraft.phone.trim(),
      email: configDraft.email.trim(),
      abn: configDraft.abn.trim(),
      website: configDraft.website.trim(),
      socialHandle: configDraft.socialHandle.trim(),
      storeDescription: configDraft.storeDescription.trim(),
      operatingHours: configDraft.operatingHours.trim(),
      timezone: configDraft.timezone.trim() || 'Australia/Brisbane',
      currencySymbol: configDraft.currencySymbol.trim() || '$',
      posIntegration: {
        ...configDraft.posIntegration,
        apiBaseUrl: normalizedPosUrl,
        tunnelHostname: configDraft.posIntegration.tunnelHostname.trim(),
        originTarget: configDraft.posIntegration.originTarget.trim() || 'tcp://127.0.0.1:1433',
        tunnelToken: configDraft.posIntegration.tunnelToken.trim(),
        sqlServerHost: configDraft.posIntegration.sqlServerHost.trim() || '127.0.0.1',
        sqlDatabase: configDraft.posIntegration.sqlDatabase.trim() || 'IPSTransaction',
        sqlUser: configDraft.posIntegration.sqlUser.trim(),
      },
    };

    updateBusinessConfig(savedConfig);

    if (
      activeTab === 'integrations' &&
      (savedConfig.posIntegration.tunnelHostname || savedConfig.posIntegration.sqlUser)
    ) {
      void probePosBackendConnection(
        normalizedPosUrl,
        buildTunnelConnectPayloadFromConfig(savedConfig)
      ).then((diag) => setPosTestResult(diag));
    }

    setFeedbackBanner({
      type: 'success',
      message:
        activeTab === 'integrations'
          ? 'Centralized integration endpoints, Cloudflare Tunnel, and SQL settings saved.'
          : activeTab === 'cloud-backup'
            ? 'Supabase cloud sync settings saved.'
            : 'Store profile, regional settings, and operational thresholds saved.',
    });
  };

  const handleTestPosTunnel = async () => {
    setPosTestBusy(true);
    try {
      const raw = configDraft.posIntegration.apiBaseUrl;
      const diag = await probePosBackendConnection(
        raw,
        buildTunnelConnectPayloadFromConfig(configDraft, { forceReconnect: true })
      );
      if (!isCloudflareTunnelToken(raw)) {
        const normalized = normalizePosApiBaseUrl(raw);
        if (normalized !== raw) {
          setConfigDraft((prev) => ({
            ...prev,
            posIntegration: {
              ...prev.posIntegration,
              apiBaseUrl: normalized,
            },
          }));
        }
      }
      setPosTestResult(diag);
    } finally {
      setPosTestBusy(false);
    }
  };

  const handleRequestJaaleeCode = async () => {
    const account = configDraft.jaaleeIoT.accountEmail.trim();
    if (!account) {
      setJaaleeNotice({ type: 'error', text: 'Enter a Jaalee account email first.' });
      return;
    }
    setJaaleeBusy('code');
    setJaaleeNotice(null);
    try {
      const res = await requestJaaleeVerificationCode(account, configDraft.jaaleeIoT.proxyBaseUrl);
      if (res.code === 0 || res.code === '0') {
        setJaaleeNotice({
          type: 'success',
          text: res.message || `Verification code sent to ${account}.`,
        });
      } else {
        setJaaleeNotice({
          type: 'error',
          text: res.message || 'Could not request verification code.',
        });
      }
    } finally {
      setJaaleeBusy(null);
    }
  };

  const handleLinkJaaleeAccount = async () => {
    const account = configDraft.jaaleeIoT.accountEmail.trim();
    const code = jaaleeCodeInput.trim();
    if (!account || !code) {
      setJaaleeNotice({
        type: 'error',
        text: 'Both Jaalee account email and verification code are required.',
      });
      return;
    }
    setJaaleeBusy('login');
    setJaaleeNotice(null);
    try {
      const res = await loginJaaleeAccount(
        account,
        code,
        configDraft.timezone || 'Australia/Brisbane',
        configDraft.jaaleeIoT.proxyBaseUrl
      );
      if ((res.code === 0 || res.code === '0') && res.data?.token) {
        const linked: JaaleeConfig = {
          account,
          token: res.data.token,
          isLoggedIn: true,
          autoImportHour: configDraft.jaaleeIoT.autoSyncEnabled,
          lastImportTime: jaaleeLinkedState?.lastImportTime,
        };
        localStorage.setItem(TEMP_LOG_STORAGE_KEYS.JAALEE_CONFIG, JSON.stringify(linked));
        setJaaleeLinkedState(linked);
        setJaaleeCodeInput('');
        updateBusinessConfig({
          ...configDraft,
          jaaleeIoT: {
            ...configDraft.jaaleeIoT,
            accountEmail: account,
          },
        });
        window.dispatchEvent(new Event('ksbm-jaalee-config-updated'));
        setJaaleeNotice({
          type: 'success',
          text: `Jaalee IoT account linked (${account}). Temperature Logger sensor sync is active.`,
        });
      } else {
        setJaaleeNotice({
          type: 'error',
          text: res.message || 'Verification code invalid or Jaalee login failed.',
        });
      }
    } finally {
      setJaaleeBusy(null);
    }
  };

  const handleUnlinkJaaleeAccount = () => {
    localStorage.removeItem(TEMP_LOG_STORAGE_KEYS.JAALEE_CONFIG);
    setJaaleeLinkedState(null);
    setJaaleeCodeInput('');
    window.dispatchEvent(new Event('ksbm-jaalee-config-updated'));
    setJaaleeNotice({
      type: 'success',
      text: 'Jaalee IoT token cleared. Manual temperature logging remains active.',
    });
  };

  const integrationPanels = [
    {
      id: 'idealpos',
      name: 'IdealPOS SQL & Cloudflare Tunnel',
      detail: 'Tunnel hostname, port, token, SQL credentials, test & connect, and POS feature toggles.',
      status: livePosStatus
        ? livePosStatus.ok
          ? 'Connected'
          : 'Offline'
        : configDraft.posIntegration.tunnelHostname.trim()
          ? 'Checking...'
          : 'Built-in Server',
      healthy: livePosStatus
        ? livePosStatus.ok
        : Boolean(
            configDraft.posIntegration.tunnelHostname.trim() ||
              configDraft.posIntegration.apiBaseUrl.trim()
          ),
      icon: Server,
    },
    {
      id: 'jaalee',
      name: 'Jaalee IoT Sensors & Proxy',
      detail: 'Proxy path, polling interval, email verification code, link/unlink, and auto-sync.',
      status: jaaleeLinkedState?.isLoggedIn
        ? 'Connected'
        : configDraft.jaaleeIoT.autoSyncEnabled
          ? 'Auto-Sync On'
          : 'Manual Sync',
      healthy: Boolean(jaaleeLinkedState?.isLoggedIn || configDraft.jaaleeIoT.proxyBaseUrl),
      icon: Thermometer,
    },
    {
      id: 'atm',
      name: 'ATM Apps Script Sync & Backup',
      detail: 'Google Apps Script webhook URL, Sheet ID, auto-sync, and backup pull toggles.',
      status: configDraft.atmGoogleSync.webhookUrl ? 'Configured' : 'Local Only',
      healthy: Boolean(configDraft.atmGoogleSync.webhookUrl),
      icon: Banknote,
    },
    {
      id: 'smtp',
      name: 'Automated Email & SMTP Alert Relay',
      detail: 'Relay URL, secret token, SMTP host/port/auth, sender name, recipient email, and test send.',
      status: configDraft.smtpConfig.webhookUrl?.trim()
        ? 'Relay Ready'
        : configDraft.smtpConfig.host?.trim()
          ? 'SMTP Configured'
          : 'Not Configured',
      healthy: Boolean(
        configDraft.smtpConfig.webhookUrl?.trim() || configDraft.smtpConfig.host?.trim()
      ),
      icon: Mail,
    },
    {
      id: 'social',
      name: 'StoreSocial AI & Meta Channels',
      detail: 'API URL, approval workflow, default post CTA/signature, and Facebook/Instagram IDs.',
      status: configDraft.socialIntegration.approvalWorkflow,
      healthy: true,
      icon: Megaphone,
    },
    {
      id: 'pricematch',
      name: 'Wholesale Pricematch Defaults',
      detail: 'High-spread alert ($), default Tier 1/2/3 markup percentages, and .99/.95 rounding flags.',
      status: 'Configured',
      healthy: true,
      icon: Tag,
    },
    {
      id: 'printer',
      name: '80mm Thermal Print Bridge (Port 9101)',
      detail: 'Bridge URL, security token, PowerShell 9101 script download, target mode, and test print.',
      status: configDraft.thermalPrintBridgeUrl.trim() ? 'Bridge Configured' : 'Browser Only',
      healthy: Boolean(configDraft.thermalPrintBridgeUrl.trim()),
      icon: Printer,
    },
    {
      id: 'supabase',
      name: 'Supabase Database & Sync',
      detail: 'Live cloud connection status with quick link to Cloud Sync & Backup controls.',
      status: supabaseEnvReady
        ? cloudSync.status === 'synced'
          ? 'Connected'
          : cloudSync.status === 'syncing'
            ? 'Syncing...'
            : cloudSync.status === 'offline'
              ? 'Offline'
              : 'Configured'
        : 'Local Fallback',
      healthy: supabaseEnvReady && cloudSync.status !== 'offline',
      icon: Database,
    },
    {
      id: 'gemini',
      name: 'Gemini AI Client',
      detail: 'Environment-managed AI key readiness status (read-only for security).',
      status: geminiReady ? 'Ready' : 'Env Missing',
      healthy: geminiReady,
      icon: Cpu,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Store &amp; Staff Settings
          </h2>
          <p className="text-sm text-slate-600">
            {businessConfig.storeName} — {businessConfig.address} · Admin:{' '}
            <span className="font-semibold text-slate-900">{currentUser.name}</span>
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Master settings sections"
          className="inline-flex flex-wrap items-center p-1 bg-slate-200/80 rounded-lg gap-1 self-start lg:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'store'}
            onClick={() => setActiveTab('store')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'store'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Store className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Store &amp; Regional</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'staff'}
            onClick={() => setActiveTab('staff')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'staff'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Staff &amp; Permissions</span>
          </button>

          {currentUser.permissions.adminSettings && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'integrations'}
              onClick={() => setActiveTab('integrations')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'integrations'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Activity className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Integrations &amp; APIs</span>
            </button>
          )}

          {currentUser.permissions.adminSettings && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'cloud-backup'}
              onClick={() => setActiveTab('cloud-backup')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'cloud-backup'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Cloud Sync &amp; Backup</span>
            </button>
          )}
        </div>
      </div>

      {feedbackBanner && (
        <div
          role={feedbackBanner.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-sm font-medium ${
            feedbackBanner.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedbackBanner.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{feedbackBanner.message}</span>
          </div>

          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            aria-label="Dismiss notification"
            className="p-1 rounded hover:bg-black/5"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {activeTab === 'staff' ? (
        <div className="space-y-3 max-w-4xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Staff Accounts &amp; Module Permissions
              </h3>
              <p className="text-xs text-slate-500">
                Tap a section to roll down its options. One section and one permission module open at a time.
              </p>
            </div>
            {expandedStaffSection && (
              <button
                type="button"
                onClick={() => setExpandedStaffSection(null)}
                className="self-start sm:self-auto text-xs font-semibold text-orange-600 hover:text-orange-700 cursor-pointer whitespace-nowrap"
              >
                Collapse Open Panel
              </button>
            )}
          </div>

          {/* 1. Staff Directory */}
          <SettingsAccordionTile
            id="staff-directory"
            title="Staff Directory"
            description="Add, select, edit, reveal PINs, or deactivate staff profiles, roles, and shift labels."
            badge={`${staffList.filter((s) => s.active).length} active / ${staffList.length} total`}
            badgeTone="emerald"
            icon={Users}
            isOpen={expandedStaffSection === 'directory'}
            onToggle={() =>
              setExpandedStaffSection((prev) => (prev === 'directory' ? null : 'directory'))
            }
          >
            <div className="flex items-center justify-between gap-3 pb-2">
              <p className="text-xs text-slate-600">
                Selected profile:{' '}
                <strong className="font-semibold text-slate-900">{selectedStaff.name}</strong> ({selectedStaff.role})
              </p>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add New Staff</span>
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
              {staffList.map((member) => {
                const isSelected = member.id === selectedStaff.id;
                const isRevealed = Boolean(revealedPins[member.id]);
                const isLastAdmin =
                  member.active && member.permissions.adminSettings && activeAdminCount <= 1;

                return (
                  <div
                    key={member.id}
                    className={`p-4 transition-colors ${
                      isSelected ? 'bg-orange-50/50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setSelectedStaffId(member.id)}
                        className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-orange-500 rounded"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-slate-900">
                            {member.name}
                          </span>
                          <span
                            className={`text-xs font-medium px-2 py-0.5 rounded border ${
                              member.permissions.adminSettings
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {member.role}
                          </span>
                        </div>

                        <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                          <span
                            className={
                              member.active
                                ? 'text-emerald-700 font-medium'
                                : 'text-slate-400 font-medium'
                            }
                          >
                            {member.active ? 'Active' : 'Inactive'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            PIN {isRevealed ? member.pin : '••••'}
                          </span>
                        </div>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <ToggleSwitch
                          checked={member.active}
                          onChange={(next) => handleToggleStaffActive(member, next)}
                          disabled={isLastAdmin && member.active}
                          label={`Toggle active status for ${member.name}`}
                        />
                      </div>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => handleToggleRevealPin(member.id)}
                          className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium"
                        >
                          {isRevealed ? (
                            <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{isRevealed ? 'Hide PIN' : 'Show PIN'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openEditModal(member)}
                          className="inline-flex items-center gap-1 text-orange-600 hover:text-orange-700 font-semibold"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Edit / Reset PIN</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setSelectedStaffId(member.id)}
                          className={`font-semibold ${
                            isSelected ? 'text-orange-600' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {isSelected ? 'Editing Permissions' : 'Permissions'}
                        </button>

                        <button
                          type="button"
                          disabled={isLastAdmin}
                          onClick={() => handleDeleteStaff(member)}
                          aria-label={`Delete ${member.name}`}
                          title={
                            isLastAdmin
                              ? 'Cannot delete the last active Store Admin'
                              : `Delete ${member.name}`
                          }
                          className={`p-1 rounded transition-colors ${
                            isLastAdmin
                              ? 'text-slate-300 cursor-not-allowed'
                              : 'text-slate-400 hover:text-red-600 hover:bg-red-50'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </SettingsAccordionTile>

          {/* 2. Granular Module & Sub-App Permission Matrix */}
          <SettingsAccordionTile
            id="staff-permissions"
            title={`Module & Sub-App Permissions · ${selectedStaff.name}`}
            description="Toggle module access and tap any module below to expand its individual action permissions."
            badge={selectedStaff.role}
            icon={Shield}
            isOpen={expandedStaffSection === 'permissions'}
            onToggle={() =>
              setExpandedStaffSection((prev) => (prev === 'permissions' ? null : 'permissions'))
            }
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-600">
                Configuring{' '}
                <strong className="font-semibold text-slate-900">{selectedStaff.name}</strong> ·{' '}
                {selectedStaff.role} ·{' '}
                <span className="font-mono tabular-nums">PIN {selectedStaff.pin}</span>
              </p>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleResetStaffPermissions(selectedStaff)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>Reset Role Defaults</span>
                </button>

                <button
                  type="button"
                  onClick={() => openEditModal(selectedStaff)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-orange-600" aria-hidden="true" />
                  <span>Edit Profile / PIN</span>
                </button>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
              {/* 1. POS & Order Manager */}
              <div>
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    aria-expanded={expandedPermModule === 'posOrders'}
                    onClick={() =>
                      setExpandedPermModule((prev) => (prev === 'posOrders' ? null : 'posOrders'))
                    }
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                        expandedPermModule === 'posOrders' ? 'rotate-180 text-orange-600' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900">
                        POS &amp; Order Manager
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Order approvals, suppliers, revenue/costs, inventory, SQL explorer, and multi-store
                      </div>
                    </div>
                  </button>
                  <ToggleSwitch
                    checked={selectedStaff.permissions.posOrders.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        posOrders: {
                          ...prev.posOrders,
                          access: next,
                          canApproveOrders: next ? prev.posOrders.canApproveOrders : false,
                          canManageSuppliers: next ? prev.posOrders.canManageSuppliers : false,
                          canViewFinancialRevenue: next
                            ? prev.posOrders.canViewFinancialRevenue
                            : false,
                          canViewCostPrices: next ? prev.posOrders.canViewCostPrices : false,
                          canEditInventory: next ? prev.posOrders.canEditInventory : false,
                          canAccessExplorer: next ? prev.posOrders.canAccessExplorer : false,
                          canManageStores: next ? prev.posOrders.canManageStores : false,
                        },
                      }))
                    }
                    label="POS & Order Manager module access"
                  />
                </div>

                {expandedPermModule === 'posOrders' && (
                <div className="px-4 pb-4 pt-2 border-t border-slate-100 bg-slate-50/40 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
                  <SubPermissionRow
                    label="Create & Approve Supplier Orders"
                    checked={selectedStaff.permissions.posOrders.canApproveOrders}
                    disabled={!selectedStaff.permissions.posOrders.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        posOrders: { ...prev.posOrders, canApproveOrders: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Manage Suppliers & Schedules"
                    checked={selectedStaff.permissions.posOrders.canManageSuppliers}
                    disabled={!selectedStaff.permissions.posOrders.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        posOrders: { ...prev.posOrders, canManageSuppliers: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="View Revenue, Profit & Variance"
                    checked={selectedStaff.permissions.posOrders.canViewFinancialRevenue}
                    disabled={!selectedStaff.permissions.posOrders.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        posOrders: { ...prev.posOrders, canViewFinancialRevenue: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="View Cost Prices & Margins"
                    checked={selectedStaff.permissions.posOrders.canViewCostPrices}
                    disabled={!selectedStaff.permissions.posOrders.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        posOrders: { ...prev.posOrders, canViewCostPrices: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Edit Inventory, Photos & Expiry"
                    checked={selectedStaff.permissions.posOrders.canEditInventory}
                    disabled={!selectedStaff.permissions.posOrders.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        posOrders: { ...prev.posOrders, canEditInventory: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Access IdealPOS SQL Explorer"
                    checked={selectedStaff.permissions.posOrders.canAccessExplorer}
                    disabled={!selectedStaff.permissions.posOrders.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        posOrders: { ...prev.posOrders, canAccessExplorer: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Manage Multi-Store & Tunnels"
                    checked={selectedStaff.permissions.posOrders.canManageStores}
                    disabled={!selectedStaff.permissions.posOrders.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        posOrders: { ...prev.posOrders, canManageStores: next },
                      }))
                    }
                  />
                </div>
                )}
              </div>

              {/* 2. Temperature Logging */}
              <div>
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    aria-expanded={expandedPermModule === 'tempLogs'}
                    onClick={() =>
                      setExpandedPermModule((prev) => (prev === 'tempLogs' ? null : 'tempLogs'))
                    }
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                        expandedPermModule === 'tempLogs' ? 'rotate-180 text-orange-600' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900">
                        Temperature Logging
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Manual logs, Jaalee cloud sync, unit thresholds, audit exports, and archive sync
                      </div>
                    </div>
                  </button>
                  <ToggleSwitch
                    checked={selectedStaff.permissions.tempLogs.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        tempLogs: {
                          ...prev.tempLogs,
                          access: next,
                          canLogTemperature: next ? prev.tempLogs.canLogTemperature : false,
                          canSyncIoT: next ? prev.tempLogs.canSyncIoT : false,
                          canEditPastLogs: next ? prev.tempLogs.canEditPastLogs : false,
                          canConfigureUnits: next ? prev.tempLogs.canConfigureUnits : false,
                          canExportReports: next ? prev.tempLogs.canExportReports : false,
                          canManageSettings: next ? prev.tempLogs.canManageSettings : false,
                        },
                      }))
                    }
                    label="Temperature Logging module access"
                  />
                </div>

                {expandedPermModule === 'tempLogs' && (
                <div className="px-4 pb-4 pt-2 border-t border-slate-100 bg-slate-50/40 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
                  <SubPermissionRow
                    label="Submit Manual Temp Logs"
                    checked={selectedStaff.permissions.tempLogs.canLogTemperature}
                    disabled={!selectedStaff.permissions.tempLogs.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        tempLogs: { ...prev.tempLogs, canLogTemperature: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Trigger Jaalee IoT Cloud Sync"
                    checked={selectedStaff.permissions.tempLogs.canSyncIoT}
                    disabled={!selectedStaff.permissions.tempLogs.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        tempLogs: { ...prev.tempLogs, canSyncIoT: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Configure Equipment & Thresholds"
                    checked={selectedStaff.permissions.tempLogs.canConfigureUnits}
                    disabled={!selectedStaff.permissions.tempLogs.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        tempLogs: { ...prev.tempLogs, canConfigureUnits: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Export CSV / PDF / Email Audits"
                    checked={selectedStaff.permissions.tempLogs.canExportReports}
                    disabled={!selectedStaff.permissions.tempLogs.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        tempLogs: { ...prev.tempLogs, canExportReports: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Run Back-Date Archive Sync"
                    checked={selectedStaff.permissions.tempLogs.canEditPastLogs}
                    disabled={!selectedStaff.permissions.tempLogs.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        tempLogs: { ...prev.tempLogs, canEditPastLogs: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Manage Module Alerts & Backup"
                    checked={selectedStaff.permissions.tempLogs.canManageSettings}
                    disabled={!selectedStaff.permissions.tempLogs.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        tempLogs: { ...prev.tempLogs, canManageSettings: next },
                      }))
                    }
                  />
                </div>
                )}
              </div>

              {/* 3. ATM Cash Manager */}
              <div>
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    aria-expanded={expandedPermModule === 'atmCash'}
                    onClick={() =>
                      setExpandedPermModule((prev) => (prev === 'atmCash' ? null : 'atmCash'))
                    }
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                        expandedPermModule === 'atmCash' ? 'rotate-180 text-orange-600' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900">
                        ATM Cash Manager
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Cash loads, EOD withdrawals, cycle counts, approvals, ledger, exports, and sync
                      </div>
                    </div>
                  </button>
                  <ToggleSwitch
                    checked={selectedStaff.permissions.atmCash.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        atmCash: {
                          ...prev.atmCash,
                          access: next,
                          canLogFeedings: next ? prev.atmCash.canLogFeedings : false,
                          canRecordWithdrawals: next ? prev.atmCash.canRecordWithdrawals : false,
                          canEditCycleCounts: next ? prev.atmCash.canEditCycleCounts : false,
                          canApproveAdjustments: next ? prev.atmCash.canApproveAdjustments : false,
                          canViewHistory: next ? prev.atmCash.canViewHistory : false,
                          canExportData: next ? prev.atmCash.canExportData : false,
                          canManageSettings: next ? prev.atmCash.canManageSettings : false,
                        },
                      }))
                    }
                    label="ATM Cash Manager module access"
                  />
                </div>

                {expandedPermModule === 'atmCash' && (
                <div className="px-4 pb-4 pt-2 border-t border-slate-100 bg-slate-50/40 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
                  <SubPermissionRow
                    label="Log Cash Feedings & Loads"
                    checked={selectedStaff.permissions.atmCash.canLogFeedings}
                    disabled={!selectedStaff.permissions.atmCash.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        atmCash: { ...prev.atmCash, canLogFeedings: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Record Daily EOD Withdrawals"
                    checked={selectedStaff.permissions.atmCash.canRecordWithdrawals}
                    disabled={!selectedStaff.permissions.atmCash.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        atmCash: { ...prev.atmCash, canRecordWithdrawals: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Run Blind Physical Cycle Counts"
                    checked={selectedStaff.permissions.atmCash.canEditCycleCounts}
                    disabled={!selectedStaff.permissions.atmCash.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        atmCash: { ...prev.atmCash, canEditCycleCounts: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Approve Discrepancy Adjustments"
                    checked={selectedStaff.permissions.atmCash.canApproveAdjustments}
                    disabled={!selectedStaff.permissions.atmCash.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        atmCash: { ...prev.atmCash, canApproveAdjustments: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="View Full Ledger History"
                    checked={selectedStaff.permissions.atmCash.canViewHistory}
                    disabled={!selectedStaff.permissions.atmCash.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        atmCash: { ...prev.atmCash, canViewHistory: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Export ATM CSV & JSON Backups"
                    checked={selectedStaff.permissions.atmCash.canExportData}
                    disabled={!selectedStaff.permissions.atmCash.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        atmCash: { ...prev.atmCash, canExportData: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Manage ATM Sync & Ledger Reset"
                    checked={selectedStaff.permissions.atmCash.canManageSettings}
                    disabled={!selectedStaff.permissions.atmCash.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        atmCash: { ...prev.atmCash, canManageSettings: next },
                      }))
                    }
                  />
                </div>
                )}
              </div>

              {/* 4. AI Facebook Manager */}
              <div>
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    aria-expanded={expandedPermModule === 'fbPosts'}
                    onClick={() =>
                      setExpandedPermModule((prev) => (prev === 'fbPosts' ? null : 'fbPosts'))
                    }
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                        expandedPermModule === 'fbPosts' ? 'rotate-180 text-orange-600' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900">
                        AI Facebook Manager
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Uploads, AI studio, campaign approvals, direct publishing, media vault, and templates
                      </div>
                    </div>
                  </button>
                  <ToggleSwitch
                    checked={selectedStaff.permissions.fbPosts.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        fbPosts: {
                          ...prev.fbPosts,
                          access: next,
                          canUpload: next ? prev.fbPosts.canUpload : false,
                          canEdit: next ? prev.fbPosts.canEdit : false,
                          canApprove: next ? prev.fbPosts.canApprove : false,
                          canPublishDirectly: next ? prev.fbPosts.canPublishDirectly : false,
                          canDelete: next ? prev.fbPosts.canDelete : false,
                          canManageAssets: next ? prev.fbPosts.canManageAssets : false,
                          canManageSettings: next ? prev.fbPosts.canManageSettings : false,
                        },
                      }))
                    }
                    label="AI Facebook Manager module access"
                  />
                </div>

                {expandedPermModule === 'fbPosts' && (
                <div className="px-4 pb-4 pt-2 border-t border-slate-100 bg-slate-50/40 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
                  <SubPermissionRow
                    label="Upload Media & Queue Campaigns"
                    checked={selectedStaff.permissions.fbPosts.canUpload}
                    disabled={!selectedStaff.permissions.fbPosts.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        fbPosts: { ...prev.fbPosts, canUpload: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Edit Specs & Run AI Studio"
                    checked={selectedStaff.permissions.fbPosts.canEdit}
                    disabled={!selectedStaff.permissions.fbPosts.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        fbPosts: { ...prev.fbPosts, canEdit: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Approve AI Draft Campaigns"
                    checked={selectedStaff.permissions.fbPosts.canApprove}
                    disabled={!selectedStaff.permissions.fbPosts.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        fbPosts: { ...prev.fbPosts, canApprove: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Publish Directly to Facebook/IG"
                    checked={selectedStaff.permissions.fbPosts.canPublishDirectly}
                    disabled={!selectedStaff.permissions.fbPosts.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        fbPosts: { ...prev.fbPosts, canPublishDirectly: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Delete Campaigns & Schedules"
                    checked={selectedStaff.permissions.fbPosts.canDelete}
                    disabled={!selectedStaff.permissions.fbPosts.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        fbPosts: { ...prev.fbPosts, canDelete: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Manage Media Vault Folders"
                    checked={selectedStaff.permissions.fbPosts.canManageAssets}
                    disabled={!selectedStaff.permissions.fbPosts.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        fbPosts: { ...prev.fbPosts, canManageAssets: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Manage Social Templates & Rules"
                    checked={selectedStaff.permissions.fbPosts.canManageSettings}
                    disabled={!selectedStaff.permissions.fbPosts.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        fbPosts: { ...prev.fbPosts, canManageSettings: next },
                      }))
                    }
                  />
                </div>
                )}
              </div>

              {/* 5. Smoke Price Tracker */}
              <div>
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    aria-expanded={expandedPermModule === 'pricematch'}
                    onClick={() =>
                      setExpandedPermModule((prev) =>
                        prev === 'pricematch' ? null : 'pricematch'
                      )
                    }
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                        expandedPermModule === 'pricematch' ? 'rotate-180 text-orange-600' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900">
                        Smoke Price Tracker
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        CSV exports, supplier scrape, SKU editing/deletes, markups, brands, and distributors
                      </div>
                    </div>
                  </button>
                  <ToggleSwitch
                    checked={selectedStaff.permissions.pricematch.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        pricematch: {
                          ...prev.pricematch,
                          access: next,
                          canExport: next ? prev.pricematch.canExport : false,
                          canScrape: next ? prev.pricematch.canScrape : false,
                          canEditPrices: next ? prev.pricematch.canEditPrices : false,
                          canDeleteCatalog: next ? prev.pricematch.canDeleteCatalog : false,
                          canEditMarkups: next ? prev.pricematch.canEditMarkups : false,
                          canManageBrands: next ? prev.pricematch.canManageBrands : false,
                          canManageSuppliers: next ? prev.pricematch.canManageSuppliers : false,
                        },
                      }))
                    }
                    label="Smoke Price Tracker module access"
                  />
                </div>

                {expandedPermModule === 'pricematch' && (
                <div className="px-4 pb-4 pt-2 border-t border-slate-100 bg-slate-50/40 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
                  <SubPermissionRow
                    label="Export Wholesale CSV"
                    checked={selectedStaff.permissions.pricematch.canExport}
                    disabled={!selectedStaff.permissions.pricematch.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        pricematch: { ...prev.pricematch, canExport: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Run Manual Supplier Scrape"
                    checked={selectedStaff.permissions.pricematch.canScrape}
                    disabled={!selectedStaff.permissions.pricematch.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        pricematch: { ...prev.pricematch, canScrape: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Add / Edit Smoke SKUs"
                    checked={selectedStaff.permissions.pricematch.canEditPrices}
                    disabled={!selectedStaff.permissions.pricematch.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        pricematch: { ...prev.pricematch, canEditPrices: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Delete Catalog SKUs / Reset"
                    checked={selectedStaff.permissions.pricematch.canDeleteCatalog}
                    disabled={!selectedStaff.permissions.pricematch.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        pricematch: { ...prev.pricematch, canDeleteCatalog: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Adjust 3-Tier Markup & Rounding"
                    checked={selectedStaff.permissions.pricematch.canEditMarkups}
                    disabled={!selectedStaff.permissions.pricematch.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        pricematch: { ...prev.pricematch, canEditMarkups: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Manage & Merge Brands"
                    checked={selectedStaff.permissions.pricematch.canManageBrands}
                    disabled={!selectedStaff.permissions.pricematch.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        pricematch: { ...prev.pricematch, canManageBrands: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Configure Wholesale Distributors"
                    checked={selectedStaff.permissions.pricematch.canManageSuppliers}
                    disabled={!selectedStaff.permissions.pricematch.access}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        pricematch: { ...prev.pricematch, canManageSuppliers: next },
                      }))
                    }
                  />
                </div>
                )}
              </div>

              {/* 6. Asset Register */}
              <div>
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    aria-expanded={expandedPermModule === 'assets'}
                    onClick={() =>
                      setExpandedPermModule((prev) => (prev === 'assets' ? null : 'assets'))
                    }
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                        expandedPermModule === 'assets' ? 'rotate-180 text-orange-600' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900">
                        Asset Register &amp; Equipment Lifecycle
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Add/edit assets, status changes, purchase values, exports, and deletes/resets
                      </div>
                    </div>
                  </button>
                  <ToggleSwitch
                    checked={selectedStaff.permissions.assets?.access ?? false}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        assets: {
                          ...prev.assets,
                          access: next,
                          canAddEdit: next ? prev.assets.canAddEdit : false,
                          canChangeStatus: next ? prev.assets.canChangeStatus : false,
                          canDelete: next ? prev.assets.canDelete : false,
                          canViewFinancials: next ? prev.assets.canViewFinancials : false,
                          canExport: next ? prev.assets.canExport : false,
                        },
                      }))
                    }
                    label="Asset Register module access"
                  />
                </div>

                {expandedPermModule === 'assets' && (
                <div className="px-4 pb-4 pt-2 border-t border-slate-100 bg-slate-50/40 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
                  <SubPermissionRow
                    label="Add & Edit Assets / Service Logs"
                    checked={selectedStaff.permissions.assets?.canAddEdit ?? false}
                    disabled={!(selectedStaff.permissions.assets?.access ?? false)}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        assets: { ...prev.assets, canAddEdit: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Change Status (Sold / Broken / Removed)"
                    checked={selectedStaff.permissions.assets?.canChangeStatus ?? false}
                    disabled={!(selectedStaff.permissions.assets?.access ?? false)}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        assets: { ...prev.assets, canChangeStatus: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="View Purchase & Disposal Values (AUD)"
                    checked={selectedStaff.permissions.assets?.canViewFinancials ?? false}
                    disabled={!(selectedStaff.permissions.assets?.access ?? false)}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        assets: { ...prev.assets, canViewFinancials: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Export CSV / A4 PDF / Print Register"
                    checked={selectedStaff.permissions.assets?.canExport ?? false}
                    disabled={!(selectedStaff.permissions.assets?.access ?? false)}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        assets: { ...prev.assets, canExport: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Delete Assets & Reset Seed Data"
                    checked={selectedStaff.permissions.assets?.canDelete ?? false}
                    disabled={!(selectedStaff.permissions.assets?.access ?? false)}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        assets: { ...prev.assets, canDelete: next },
                      }))
                    }
                  />
                </div>
                )}
              </div>

              {/* 7. Delivery Dockets (Boba On The Go) */}
              <div>
                <div className="px-4 py-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    aria-expanded={expandedPermModule === 'deliveryDockets'}
                    onClick={() =>
                      setExpandedPermModule((prev) =>
                        prev === 'deliveryDockets' ? null : 'deliveryDockets'
                      )
                    }
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                        expandedPermModule === 'deliveryDockets'
                          ? 'rotate-180 text-orange-600'
                          : ''
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900">
                        Delivery Dockets (Boba On The Go)
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Draft dockets, signatures, delivery status, customers/products, and deletes
                      </div>
                    </div>
                  </button>
                  <ToggleSwitch
                    checked={selectedStaff.permissions.deliveryDockets?.access ?? false}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        deliveryDockets: {
                          ...prev.deliveryDockets,
                          access: next,
                          canCreateEdit: next ? prev.deliveryDockets.canCreateEdit : false,
                          canMarkDelivered: next ? prev.deliveryDockets.canMarkDelivered : false,
                          canDelete: next ? prev.deliveryDockets.canDelete : false,
                          canManageCatalogAndCustomers: next
                            ? prev.deliveryDockets.canManageCatalogAndCustomers
                            : false,
                        },
                      }))
                    }
                    label="Delivery Dockets module access"
                  />
                </div>

                {expandedPermModule === 'deliveryDockets' && (
                <div className="px-4 pb-4 pt-2 border-t border-slate-100 bg-slate-50/40 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
                  <SubPermissionRow
                    label="Create & Edit Draft Dockets"
                    checked={selectedStaff.permissions.deliveryDockets?.canCreateEdit ?? false}
                    disabled={!(selectedStaff.permissions.deliveryDockets?.access ?? false)}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        deliveryDockets: { ...prev.deliveryDockets, canCreateEdit: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Capture Signature & Mark Delivered"
                    checked={selectedStaff.permissions.deliveryDockets?.canMarkDelivered ?? false}
                    disabled={!(selectedStaff.permissions.deliveryDockets?.access ?? false)}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        deliveryDockets: { ...prev.deliveryDockets, canMarkDelivered: next },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Manage Customers, Products & BOTG Profile"
                    checked={
                      selectedStaff.permissions.deliveryDockets?.canManageCatalogAndCustomers ?? false
                    }
                    disabled={!(selectedStaff.permissions.deliveryDockets?.access ?? false)}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        deliveryDockets: {
                          ...prev.deliveryDockets,
                          canManageCatalogAndCustomers: next,
                        },
                      }))
                    }
                  />
                  <SubPermissionRow
                    label="Delete Draft Dockets"
                    checked={selectedStaff.permissions.deliveryDockets?.canDelete ?? false}
                    disabled={!(selectedStaff.permissions.deliveryDockets?.access ?? false)}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        deliveryDockets: { ...prev.deliveryDockets, canDelete: next },
                      }))
                    }
                  />
                </div>
                )}
              </div>

              {/* 8. Admin Settings */}
              <div className="px-4 py-3.5 bg-slate-50/70">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Shield className="w-4 h-4 text-orange-600 mt-0.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900">
                        Store &amp; Staff Settings (Master Admin)
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        {isSelectedLastAdmin
                          ? 'Protected: at least one active Store Admin must retain Settings access.'
                          : 'Allows editing business profile, integrations, staff PINs, and permission matrix.'}
                      </div>
                    </div>
                  </div>

                  <ToggleSwitch
                    checked={selectedStaff.permissions.adminSettings}
                    disabled={isSelectedLastAdmin}
                    onChange={(next) =>
                      handleUpdatePermissions(selectedStaff, (prev) => ({
                        ...prev,
                        adminSettings: next,
                      }))
                    }
                    label="Store & Staff Settings admin access"
                  />
                </div>
              </div>
            </div>
          </SettingsAccordionTile>
        </div>
      ) : activeTab === 'store' ? (
        <form onSubmit={handleSaveBusinessConfig} className="space-y-4 max-w-4xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Store &amp; Regional Configuration
              </h3>
              <p className="text-xs text-slate-500">
                Tap any section to roll down its options. One section opens at a time.
              </p>
            </div>
            {expandedStoreSection && (
              <button
                type="button"
                onClick={() => setExpandedStoreSection(null)}
                className="self-start sm:self-auto text-xs font-semibold text-orange-600 hover:text-orange-700 cursor-pointer whitespace-nowrap"
              >
                Collapse Open Panel
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {/* Store Identity & Appearance Accordion Tile */}
            <SettingsAccordionTile
              id="store-identity"
              title="Store Identity & Global Appearance"
              description="Store name, code, ABN, address, phone, currency, timezone, date format, and theme."
              badge={`${configDraft.storeCode || 'KS'} · ${configDraft.currencySymbol || '$'}`}
              icon={Store}
              isOpen={expandedStoreSection === 'identity'}
              onToggle={() =>
                setExpandedStoreSection((prev) => (prev === 'identity' ? null : 'identity'))
              }
            >

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Store Name</span>
                  <input
                    type="text"
                    required
                    value={configDraft.storeName}
                    onChange={(e) =>
                      setConfigDraft((prev) => ({ ...prev, storeName: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Store Code</span>
                    <input
                      type="text"
                      value={configDraft.storeCode}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({ ...prev, storeCode: e.target.value }))
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Social Handle</span>
                    <input
                      type="text"
                      value={configDraft.socialHandle}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({ ...prev, socialHandle: e.target.value }))
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                    />
                  </label>
                </div>

                <label className="block space-y-1.5 sm:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">Store Address</span>
                  <input
                    type="text"
                    required
                    value={configDraft.address}
                    onChange={(e) =>
                      setConfigDraft((prev) => ({ ...prev, address: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Store Phone</span>
                  <input
                    type="text"
                    value={configDraft.phone}
                    onChange={(e) =>
                      setConfigDraft((prev) => ({ ...prev, phone: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">ABN</span>
                  <input
                    type="text"
                    value={configDraft.abn}
                    onChange={(e) =>
                      setConfigDraft((prev) => ({ ...prev, abn: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Store Contact Email</span>
                  <input
                    type="email"
                    value={configDraft.email}
                    onChange={(e) =>
                      setConfigDraft((prev) => ({ ...prev, email: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Website</span>
                  <input
                    type="url"
                    value={configDraft.website}
                    onChange={(e) =>
                      setConfigDraft((prev) => ({ ...prev, website: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>

                <label className="block space-y-1.5 sm:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">Operating Hours</span>
                  <input
                    type="text"
                    value={configDraft.operatingHours}
                    onChange={(e) =>
                      setConfigDraft((prev) => ({ ...prev, operatingHours: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>

                <label className="block space-y-1.5 sm:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Store Brand Description (used by StoreSocial AI)
                  </span>
                  <textarea
                    rows={2}
                    value={configDraft.storeDescription}
                    onChange={(e) =>
                      setConfigDraft((prev) => ({ ...prev, storeDescription: e.target.value }))
                    }
                    placeholder="Neighborhood convenience store offering fresh snacks, cold drinks, hot pies, and local essentials."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>
              </div>

              {/* Global Theme Selector */}
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Palette className="w-4 h-4 text-orange-600" aria-hidden="true" />
                  <span className="text-xs font-semibold text-slate-700">
                    Global Module Theme (propagates to Pricematch &amp; Sub-Modules)
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {APP_THEME_OPTIONS.map((option) => {
                    const selected = configDraft.theme === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() =>
                          setConfigDraft((prev) => ({ ...prev, theme: option.id }))
                        }
                        className={`flex flex-col items-start gap-1.5 p-2.5 rounded-lg border text-left transition-all ${
                          selected
                            ? 'border-orange-600 bg-orange-50/70 ring-1 ring-orange-500/30'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span className={`w-3.5 h-3.5 rounded-full ${option.swatchClass}`} />
                          <span className="text-xs font-semibold text-slate-900">
                            {option.label}
                          </span>
                        </span>
                        <span className="text-[10px] text-slate-500 leading-tight">
                          {option.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Regional Formatting */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 text-orange-600" aria-hidden="true" />
                  <span className="text-xs font-semibold text-slate-700">
                    Regional Formatting &amp; Currency
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Timezone</span>
                    <select
                      value={customTimezoneMode ? '__custom__' : configDraft.timezone}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__custom__') {
                          setCustomTimezoneMode(true);
                        } else {
                          setCustomTimezoneMode(false);
                          setConfigDraft((prev) => ({ ...prev, timezone: val }));
                        }
                      }}
                      className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                    >
                      {TIMEZONE_PRESETS.map((tz) => (
                        <option key={tz.value} value={tz.value}>
                          {tz.label}
                        </option>
                      ))}
                      <option value="__custom__">Custom IANA Timezone...</option>
                    </select>
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Currency Symbol</span>
                    <input
                      type="text"
                      maxLength={5}
                      value={configDraft.currencySymbol}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({ ...prev, currencySymbol: e.target.value }))
                      }
                      placeholder="$"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                    />
                  </label>

                  {customTimezoneMode && (
                    <label className="block space-y-1.5 sm:col-span-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Custom IANA Timezone Identifier
                      </span>
                      <input
                        type="text"
                        value={configDraft.timezone}
                        onChange={(e) =>
                          setConfigDraft((prev) => ({ ...prev, timezone: e.target.value }))
                        }
                        placeholder="Australia/Brisbane"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                      />
                    </label>
                  )}

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Date Format</span>
                    <select
                      value={configDraft.dateFormat}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          dateFormat: e.target.value as BusinessConfig['dateFormat'],
                        }))
                      }
                      className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                    >
                      <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                      <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                      <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                    </select>
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Time Format</span>
                    <select
                      value={configDraft.timeFormat}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          timeFormat: e.target.value as BusinessConfig['timeFormat'],
                        }))
                      }
                      className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                    >
                      <option value="12h">12h (AM/PM)</option>
                      <option value="24h">24h (Military)</option>
                    </select>
                  </label>
                </div>
              </div>
            </SettingsAccordionTile>

            {/* Operational Thresholds Accordion Tile */}
            <SettingsAccordionTile
              id="store-thresholds"
              title="Operational Thresholds"
              description="Display fridge & freezer temperature alert ranges, ATM low-cash alert, and $20/$50 note minimums."
              badge={`${configDraft.fridgeTempRange.min}–${configDraft.fridgeTempRange.max}°C`}
              icon={Thermometer}
              isOpen={expandedStoreSection === 'thresholds'}
              onToggle={() =>
                setExpandedStoreSection((prev) => (prev === 'thresholds' ? null : 'thresholds'))
              }
            >

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Display Fridge Safe Range (°C)
                  </span>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">Min °C</span>
                      <input
                        type="number"
                        step="0.5"
                        value={configDraft.fridgeTempRange.min}
                        onChange={(e) =>
                          setConfigDraft((prev) => ({
                            ...prev,
                            fridgeTempRange: {
                              ...prev.fridgeTempRange,
                              min: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">Max °C</span>
                      <input
                        type="number"
                        step="0.5"
                        value={configDraft.fridgeTempRange.max}
                        onChange={(e) =>
                          setConfigDraft((prev) => ({
                            ...prev,
                            fridgeTempRange: {
                              ...prev.fridgeTempRange,
                              max: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                      />
                    </label>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Freezer Safe Range (°C)
                  </span>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">Min °C</span>
                      <input
                        type="number"
                        step="0.5"
                        value={configDraft.freezerTempRange.min}
                        onChange={(e) =>
                          setConfigDraft((prev) => ({
                            ...prev,
                            freezerTempRange: {
                              ...prev.freezerTempRange,
                              min: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">Max °C</span>
                      <input
                        type="number"
                        step="0.5"
                        value={configDraft.freezerTempRange.max}
                        onChange={(e) =>
                          setConfigDraft((prev) => ({
                            ...prev,
                            freezerTempRange: {
                              ...prev.freezerTempRange,
                              max: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                      />
                    </label>
                  </div>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    ATM Low-Cash Alert Threshold (AUD $)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={50}
                    value={configDraft.atmLowCashAlert}
                    onChange={(e) => {
                      const val = Math.max(0, Number(e.target.value));
                      setConfigDraft((prev) => ({
                        ...prev,
                        atmLowCashAlert: val,
                        atmThresholds: { ...prev.atmThresholds, minTotalCash: val },
                      }));
                    }}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">Min $20 Notes</span>
                    <input
                      type="number"
                      min={0}
                      value={configDraft.atmThresholds.minNotes20}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          atmThresholds: {
                            ...prev.atmThresholds,
                            minNotes20: Math.max(0, Number(e.target.value)),
                          },
                        }))
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">Min $50 Notes</span>
                    <input
                      type="number"
                      min={0}
                      value={configDraft.atmThresholds.minNotes50}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          atmThresholds: {
                            ...prev.atmThresholds,
                            minNotes50: Math.max(0, Number(e.target.value)),
                          },
                        }))
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                    />
                  </label>
                </div>
              </div>
            </SettingsAccordionTile>

            {/* Default Suppliers Accordion Tile */}
            <SettingsAccordionTile
              id="store-suppliers"
              title="Default Wholesale Suppliers"
              description="Add or remove pre-populated suppliers used in POS receiving and Wholesale Price Tracker."
              badge={`${configDraft.defaultSuppliers.length} suppliers`}
              icon={Tag}
              isOpen={expandedStoreSection === 'suppliers'}
              onToggle={() =>
                setExpandedStoreSection((prev) => (prev === 'suppliers' ? null : 'suppliers'))
              }
            >

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                placeholder="Add supplier name (e.g., Gilmours Wholesale)"
                value={newSupplierInput}
                onChange={(e) => setNewSupplierInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddSupplier();
                  }
                }}
                className="flex-1 h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
              />
              <button
                type="button"
                onClick={handleAddSupplier}
                className="inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Add Supplier</span>
              </button>
            </div>

            {configDraft.defaultSuppliers.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No default suppliers configured. Add your first supplier above.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {configDraft.defaultSuppliers.map((supplier) => (
                  <li
                    key={supplier}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm text-slate-800"
                  >
                    <span>{supplier}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveSupplier(supplier)}
                      className="text-xs font-medium text-slate-500 hover:text-red-600 transition-colors"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            </SettingsAccordionTile>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setConfigDraft(businessConfig)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 transition-colors"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>Reset Unsaved</span>
            </button>

            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold transition-colors"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>Save Store Settings</span>
            </button>
          </div>
        </form>
      ) : activeTab === 'integrations' ? (
        <form onSubmit={handleSaveBusinessConfig} className="space-y-5 max-w-4xl">
          {/* Centralized Collapsible System Health & Service Readiness Accordion */}
          <section className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Centralized System Health &amp; Service Readiness
                </h3>
                <p className="text-xs text-slate-500">
                  Tap any service to roll down its settings. One panel opens at a time.
                </p>
              </div>
              {expandedIntegration && (
                <button
                  type="button"
                  onClick={() => setExpandedIntegration(null)}
                  className="self-start sm:self-auto text-xs font-semibold text-orange-600 hover:text-orange-700 cursor-pointer whitespace-nowrap"
                >
                  Collapse Open Panel
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              {integrationPanels.map((panel) => {
                const Icon = panel.icon;
                const isOpen = expandedIntegration === panel.id;
                const bodyId = `integration-panel-${panel.id}`;

                return (
                  <div
                    key={panel.id}
                    className={`bg-white border rounded-xl transition-colors ${
                      isOpen
                        ? 'border-orange-300 shadow-xs'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={bodyId}
                      onClick={() =>
                        setExpandedIntegration((prev) => (prev === panel.id ? null : panel.id))
                      }
                      className="w-full px-3.5 sm:px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer rounded-xl"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                            isOpen
                              ? 'bg-orange-50 text-orange-600'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          <Icon className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs sm:text-sm font-semibold text-slate-900 leading-snug">
                            {panel.name}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {panel.detail}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`hidden min-[380px]:inline-flex text-[11px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${
                            panel.healthy
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {panel.status}
                        </span>
                        <span
                          className={`min-[380px]:hidden w-2.5 h-2.5 rounded-full shrink-0 ${
                            panel.healthy ? 'bg-emerald-500' : 'bg-amber-500'
                          }`}
                          title={panel.status}
                        />
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                            isOpen ? 'rotate-180 text-orange-600' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </div>
                    </button>

                    {isOpen && (
                      <div
                        id={bodyId}
                        className="border-t border-slate-100 bg-slate-50/40 px-4 sm:px-6 py-4 sm:py-5 space-y-4 rounded-b-xl"
                      >
                        {panel.id === 'idealpos' && (
                          <>
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <p className="text-xs text-slate-600 leading-relaxed">
                                Built-in Cloudflare TCP bridge + MSSQL credentials (or optional external API URL).
                              </p>
                              <button
                                type="button"
                                disabled={posTestBusy}
                                onClick={() => void handleTestPosTunnel()}
                                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 whitespace-nowrap self-start sm:self-auto shrink-0 cursor-pointer"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${posTestBusy ? 'animate-spin' : ''}`}
                                  aria-hidden="true"
                                />
                                <span>{posTestBusy ? 'Connecting...' : 'Test & Connect'}</span>
                              </button>
                            </div>

                            <div className="space-y-3">
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <label className="block space-y-1 sm:col-span-2">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Cloudflare Public Tunnel Hostname
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="mssql.kwikstop.com.au"
                                    value={configDraft.posIntegration.tunnelHostname}
                                    onChange={(e) => {
                                      setPosTestResult(null);
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        posIntegration: {
                                          ...prev.posIntegration,
                                          tunnelHostname: e.target.value,
                                          cloudflareTunnelEnabled:
                                            Boolean(e.target.value.trim()) ||
                                            prev.posIntegration.cloudflareTunnelEnabled,
                                        },
                                      }));
                                    }}
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Local Forwarding Port
                                  </span>
                                  <input
                                    type="number"
                                    value={configDraft.posIntegration.localPort}
                                    onChange={(e) => {
                                      const nextPort = Number(e.target.value) || 14333;
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        posIntegration: {
                                          ...prev.posIntegration,
                                          localPort: nextPort,
                                          sqlPort: nextPort,
                                        },
                                      }));
                                    }}
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Ingress Protocol
                                  </span>
                                  <select
                                    value={configDraft.posIntegration.ingressProtocol}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        posIntegration: {
                                          ...prev.posIntegration,
                                          ingressProtocol: e.target.value as 'tcp' | 'http' | 'https',
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                                  >
                                    <option value="tcp">TCP (MS SQL Server 1433)</option>
                                    <option value="https">HTTPS</option>
                                    <option value="http">HTTP</option>
                                  </select>
                                </label>

                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Origin Target URL
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="tcp://127.0.0.1:1433"
                                    value={configDraft.posIntegration.originTarget}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        posIntegration: {
                                          ...prev.posIntegration,
                                          originTarget: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>

                              <label className="block space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Cloudflare Tunnel Token (Service Authentication)
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setShowTunnelToken((v) => !v)}
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-600 hover:text-orange-700 cursor-pointer whitespace-nowrap"
                                  >
                                    {showTunnelToken ? (
                                      <EyeOff className="w-3 h-3" />
                                    ) : (
                                      <Eye className="w-3 h-3" />
                                    )}
                                    <span>{showTunnelToken ? 'Hide Token' : 'Show Token'}</span>
                                  </button>
                                </div>
                                <input
                                  type={showTunnelToken ? 'text' : 'password'}
                                  placeholder="eyJh... (Connector token from Cloudflare Zero Trust)"
                                  value={configDraft.posIntegration.tunnelToken}
                                  onChange={(e) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      posIntegration: {
                                        ...prev.posIntegration,
                                        tunnelToken: e.target.value,
                                      },
                                    }))
                                  }
                                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                />
                              </label>

                              <div className="pt-2 border-t border-slate-200/70 grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <label className="block space-y-1 sm:col-span-2">
                                  <span className="text-xs font-semibold text-slate-700">
                                    SQL Host
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="127.0.0.1 (or mssql.kwikstop.com.au)"
                                    value={configDraft.posIntegration.sqlServerHost}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        posIntegration: {
                                          ...prev.posIntegration,
                                          sqlServerHost: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    SQL Port
                                  </span>
                                  <input
                                    type="number"
                                    value={configDraft.posIntegration.sqlPort}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        posIntegration: {
                                          ...prev.posIntegration,
                                          sqlPort: Number(e.target.value) || 14333,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    SQL Database
                                  </span>
                                  <input
                                    type="text"
                                    value={configDraft.posIntegration.sqlDatabase}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        posIntegration: {
                                          ...prev.posIntegration,
                                          sqlDatabase: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    SQL Username
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="kwikorder"
                                    value={configDraft.posIntegration.sqlUser}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        posIntegration: {
                                          ...prev.posIntegration,
                                          sqlUser: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <div className="flex items-center justify-between">
                                    <span className="text-xs font-semibold text-slate-700">
                                      SQL Password
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setShowSqlPassword((v) => !v)}
                                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-600 hover:text-orange-700 cursor-pointer"
                                    >
                                      {showSqlPassword ? (
                                        <EyeOff className="w-3 h-3" />
                                      ) : (
                                        <Eye className="w-3 h-3" />
                                      )}
                                    </button>
                                  </div>
                                  <input
                                    type={showSqlPassword ? 'text' : 'password'}
                                    placeholder="••••••••"
                                    value={configDraft.posIntegration.sqlPassword}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        posIntegration: {
                                          ...prev.posIntegration,
                                          sqlPassword: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>

                              <div className="pt-2 border-t border-slate-200/70 space-y-1.5">
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    External POS Backend API Base URL (Optional Override)
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="Leave blank to use built-in KSBM server (/api/*)"
                                    value={configDraft.posIntegration.apiBaseUrl}
                                    onChange={(e) => {
                                      setPosTestResult(null);
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        posIntegration: {
                                          ...prev.posIntegration,
                                          apiBaseUrl: e.target.value,
                                        },
                                      }));
                                    }}
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <p className="text-[11px] text-slate-500 leading-relaxed">
                                  KSBM now includes a built-in Express + Cloudflare TCP bridge server. Leave this blank unless forwarding requests to a separate external POS API server.
                                </p>
                                {isCloudflareTunnelToken(configDraft.posIntegration.apiBaseUrl) && (
                                  <div className="text-xs px-3 py-2 rounded-lg border bg-amber-50 border-amber-200 text-amber-900">
                                    <span className="font-semibold">
                                      Cloudflare Token detected in API URL:
                                    </span>{' '}
                                    Move this <code className="font-mono">eyJh...</code> token into the{' '}
                                    <strong>Cloudflare Tunnel Token</strong> field above and leave API Base URL blank.
                                  </div>
                                )}
                              </div>

                              {posTestResult && (
                                <div
                                  className={`text-xs px-3 py-2.5 rounded-lg border space-y-1 ${
                                    posTestResult.ok
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                      : 'bg-amber-50 border-amber-200 text-amber-900'
                                  }`}
                                >
                                  <div className="font-semibold flex items-center gap-1.5">
                                    {posTestResult.ok ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    ) : (
                                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                    )}
                                    <span>
                                      {posTestResult.ok
                                        ? 'Live POS Backend & SQL Tunnel Online'
                                        : 'POS Backend / Tunnel Diagnostic'}
                                    </span>
                                  </div>
                                  <p>{posTestResult.reason}</p>
                                  {posTestResult.attemptedUrl && (
                                    <p className="text-[11px] font-mono opacity-80 break-all">
                                      {posTestResult.attemptedUrl}
                                      {posTestResult.httpStatus
                                        ? ` → HTTP ${posTestResult.httpStatus}`
                                        : ''}
                                    </p>
                                  )}
                                </div>
                              )}

                              <div className="pt-2 border-t border-slate-200/70 space-y-2">
                                <SubPermissionRow
                                  label="Cloudflare Zero Trust Tunnel Enabled"
                                  checked={configDraft.posIntegration.cloudflareTunnelEnabled}
                                  onChange={(next) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      posIntegration: {
                                        ...prev.posIntegration,
                                        cloudflareTunnelEnabled: next,
                                      },
                                    }))
                                  }
                                />
                                <SubPermissionRow
                                  label="Auto-Reconnect & Keepalive Health Checks"
                                  checked={configDraft.posIntegration.autoReconnect}
                                  onChange={(next) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      posIntegration: {
                                        ...prev.posIntegration,
                                        autoReconnect: next,
                                      },
                                    }))
                                  }
                                />
                                <SubPermissionRow
                                  label="Trust SQL Server Certificate"
                                  checked={configDraft.posIntegration.sqlTrustServerCertificate}
                                  onChange={(next) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      posIntegration: {
                                        ...prev.posIntegration,
                                        sqlTrustServerCertificate: next,
                                      },
                                    }))
                                  }
                                />
                                <SubPermissionRow
                                  label="Enable POS AI Store Chat Assistant"
                                  checked={configDraft.posIntegration.enableAIChatAssistant}
                                  onChange={(next) =>
                                    handlePosFeatureToggle(
                                      'enableAIChatAssistant',
                                      'POS AI Store Chat Assistant',
                                      next
                                    )
                                  }
                                />
                                <SubPermissionRow
                                  label="Enable IdealPOS SQL Database Explorer"
                                  checked={configDraft.posIntegration.enableDatabaseExplorer}
                                  onChange={(next) =>
                                    handlePosFeatureToggle(
                                      'enableDatabaseExplorer',
                                      'IdealPOS SQL Database Explorer',
                                      next
                                    )
                                  }
                                />
                                <SubPermissionRow
                                  label="Enable Multi-Store Comparison Dashboard"
                                  checked={configDraft.posIntegration.enableMultiStoreComparison}
                                  onChange={(next) =>
                                    handlePosFeatureToggle(
                                      'enableMultiStoreComparison',
                                      'Multi-Store Comparison Dashboard',
                                      next
                                    )
                                  }
                                />
                              </div>
                            </div>
                          </>
                        )}

                        {panel.id === 'jaalee' && (
                          <>
                            <p className="text-xs text-slate-600 leading-relaxed">
                              Centralized sensor proxy, polling interval, and Jaalee account verification.
                            </p>
                            <div className="space-y-3">
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <label className="block space-y-1 sm:col-span-2">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Jaalee Proxy Path
                                  </span>
                                  <input
                                    type="text"
                                    value={configDraft.jaaleeIoT.proxyBaseUrl}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        jaaleeIoT: {
                                          ...prev.jaaleeIoT,
                                          proxyBaseUrl: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Sync Interval (min)
                                  </span>
                                  <input
                                    type="number"
                                    min={5}
                                    value={configDraft.jaaleeIoT.syncIntervalMinutes}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        jaaleeIoT: {
                                          ...prev.jaaleeIoT,
                                          syncIntervalMinutes: Math.max(
                                            5,
                                            Number(e.target.value) || 60
                                          ),
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>

                              <label className="block space-y-1">
                                <span className="text-xs font-semibold text-slate-700">
                                  Jaalee Account Email (use demo@jaalee.com + code 1234 for sandbox)
                                </span>
                                <div className="flex flex-col sm:flex-row gap-2">
                                  <input
                                    type="email"
                                    placeholder="sensors@kwikstop.com.au"
                                    value={configDraft.jaaleeIoT.accountEmail}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        jaaleeIoT: {
                                          ...prev.jaaleeIoT,
                                          accountEmail: e.target.value,
                                        },
                                      }))
                                    }
                                    className="flex-1 h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                  <button
                                    type="button"
                                    disabled={jaaleeBusy !== null}
                                    onClick={() => void handleRequestJaaleeCode()}
                                    className="px-3.5 h-10 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
                                  >
                                    {jaaleeBusy === 'code' ? 'Sending...' : 'Get Code'}
                                  </button>
                                </div>
                              </label>

                              <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
                                <label className="block space-y-1 flex-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Verification Code
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="Enter 4–6 digit code"
                                    value={jaaleeCodeInput}
                                    onChange={(e) => setJaaleeCodeInput(e.target.value)}
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <button
                                  type="button"
                                  disabled={jaaleeBusy !== null}
                                  onClick={() => void handleLinkJaaleeAccount()}
                                  className="inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>
                                    {jaaleeBusy === 'login' ? 'Linking...' : 'Link Jaalee Account'}
                                  </span>
                                </button>
                                {jaaleeLinkedState?.isLoggedIn && (
                                  <button
                                    type="button"
                                    onClick={handleUnlinkJaaleeAccount}
                                    className="inline-flex items-center justify-center gap-1.5 px-3 h-10 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold whitespace-nowrap cursor-pointer"
                                  >
                                    <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Unlink</span>
                                  </button>
                                )}
                              </div>

                              {jaaleeLinkedState?.isLoggedIn && (
                                <p className="text-[11px] text-slate-600">
                                  Linked account:{' '}
                                  <span className="font-semibold text-slate-900">
                                    {jaaleeLinkedState.account}
                                  </span>
                                  {jaaleeLinkedState.lastImportTime
                                    ? ` · Last telemetry sync: ${formatDateTimeAU(jaaleeLinkedState.lastImportTime, { timeZone: configDraft.timezone })}`
                                    : ''}
                                </p>
                              )}

                              {jaaleeNotice && (
                                <p
                                  className={`text-xs font-medium px-3 py-2 rounded-lg border ${
                                    jaaleeNotice.type === 'error'
                                      ? 'bg-red-50 border-red-200 text-red-700'
                                      : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  }`}
                                >
                                  {jaaleeNotice.text}
                                </p>
                              )}

                              <div className="pt-2 border-t border-slate-200/70">
                                <SubPermissionRow
                                  label="Hourly Jaalee Cloud Auto-Sync"
                                  checked={configDraft.jaaleeIoT.autoSyncEnabled}
                                  onChange={(next) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      jaaleeIoT: { ...prev.jaaleeIoT, autoSyncEnabled: next },
                                    }))
                                  }
                                />
                              </div>
                            </div>
                          </>
                        )}

                        {panel.id === 'atm' && (
                          <>
                            <p className="text-xs text-slate-600 leading-relaxed">
                              Centralized Google Sheets ledger &amp; Drive JSON backup endpoint for ATM Cash Manager.
                            </p>
                            <div className="space-y-3">
                              <label className="block space-y-1">
                                <span className="text-xs font-semibold text-slate-700">
                                  Google Apps Script Web App URL
                                </span>
                                <input
                                  type="url"
                                  placeholder="https://script.google.com/macros/s/.../exec"
                                  value={configDraft.atmGoogleSync.webhookUrl}
                                  onChange={(e) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      atmGoogleSync: {
                                        ...prev.atmGoogleSync,
                                        webhookUrl: e.target.value,
                                      },
                                    }))
                                  }
                                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                />
                              </label>

                              <label className="block space-y-1">
                                <span className="text-xs font-semibold text-slate-700">
                                  Target Google Sheet URL or Spreadsheet ID
                                </span>
                                <input
                                  type="text"
                                  placeholder="1AbC... or full Google Sheets URL"
                                  value={configDraft.atmGoogleSync.spreadsheetId}
                                  onChange={(e) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      atmGoogleSync: {
                                        ...prev.atmGoogleSync,
                                        spreadsheetId: e.target.value,
                                      },
                                    }))
                                  }
                                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                />
                              </label>

                              <div className="pt-2 border-t border-slate-200/70 space-y-2">
                                <SubPermissionRow
                                  label="Auto-Sync ATM Entries to Google Sheets"
                                  checked={configDraft.atmGoogleSync.autoSyncEnabled}
                                  onChange={(next) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      atmGoogleSync: {
                                        ...prev.atmGoogleSync,
                                        autoSyncEnabled: next,
                                      },
                                    }))
                                  }
                                />
                                <SubPermissionRow
                                  label="Auto-Pull Latest Backup on Module Open"
                                  checked={configDraft.atmGoogleSync.autoPullOnOpen}
                                  onChange={(next) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      atmGoogleSync: {
                                        ...prev.atmGoogleSync,
                                        autoPullOnOpen: next,
                                      },
                                    }))
                                  }
                                />
                              </div>
                            </div>
                          </>
                        )}

                        {panel.id === 'smtp' && (
                          <>
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <p className="text-xs text-slate-600 leading-relaxed">
                                Centralized relay for Delivery Docket A4 PDF dispatches, food-safety exports, and breach alerts.
                              </p>
                              <button
                                type="button"
                                disabled={sendingTestEmail}
                                onClick={async () => {
                                  setSendingTestEmail(true);
                                  setTestEmailStatus(null);
                                  try {
                                    const result = await sendTestRelayEmail(configDraft);
                                    setTestEmailStatus(result);
                                  } finally {
                                    setSendingTestEmail(false);
                                  }
                                }}
                                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-800 whitespace-nowrap self-start sm:self-auto shrink-0 cursor-pointer"
                              >
                                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  {sendingTestEmail ? 'Sending Test...' : 'Send Test Email'}
                                </span>
                              </button>
                            </div>

                            <div className="space-y-3">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="block space-y-1 sm:col-span-2">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Automated Email Relay URL (Google Apps Script /exec or Supabase Edge Function)
                                  </span>
                                  <input
                                    type="url"
                                    placeholder="https://script.google.com/macros/s/.../exec"
                                    value={configDraft.smtpConfig.webhookUrl ?? ''}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        smtpConfig: {
                                          ...prev.smtpConfig,
                                          webhookUrl: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>

                                <label className="block space-y-1 sm:col-span-2">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Relay Secret Token (Optional)
                                  </span>
                                  <div className="relative">
                                    <input
                                      type={showRelaySecret ? 'text' : 'password'}
                                      placeholder="Shared secret token verified by your email relay"
                                      value={configDraft.smtpConfig.webhookSecret ?? ''}
                                      onChange={(e) =>
                                        setConfigDraft((prev) => ({
                                          ...prev,
                                          smtpConfig: {
                                            ...prev.smtpConfig,
                                            webhookSecret: e.target.value,
                                          },
                                        }))
                                      }
                                      className="w-full h-10 pl-3 pr-10 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => setShowRelaySecret((prev) => !prev)}
                                      aria-label={
                                        showRelaySecret ? 'Hide secret token' : 'Show secret token'
                                      }
                                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                                    >
                                      {showRelaySecret ? (
                                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                                      ) : (
                                        <Eye className="w-4 h-4" aria-hidden="true" />
                                      )}
                                    </button>
                                  </div>
                                </label>
                              </div>

                              {testEmailStatus && (
                                <p
                                  className={`text-xs font-medium px-3 py-2 rounded-lg border ${
                                    testEmailStatus.ok
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                      : 'bg-red-50 border-red-200 text-red-700'
                                  }`}
                                >
                                  {testEmailStatus.message}
                                </p>
                              )}

                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200/70">
                                <label className="block space-y-1 sm:col-span-2">
                                  <span className="text-xs font-semibold text-slate-700">
                                    SMTP Host
                                  </span>
                                  <input
                                    type="text"
                                    value={configDraft.smtpConfig.host}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        smtpConfig: { ...prev.smtpConfig, host: e.target.value },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    SMTP Port
                                  </span>
                                  <input
                                    type="number"
                                    value={configDraft.smtpConfig.port}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        smtpConfig: {
                                          ...prev.smtpConfig,
                                          port: Number(e.target.value) || 587,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Encryption
                                  </span>
                                  <select
                                    value={
                                      configDraft.smtpConfig.encryption ??
                                      (configDraft.smtpConfig.secure ? 'ssl' : 'tls')
                                    }
                                    onChange={(e) => {
                                      const nextEnc = e.target.value as 'tls' | 'ssl' | 'none';
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        smtpConfig: {
                                          ...prev.smtpConfig,
                                          encryption: nextEnc,
                                          secure: nextEnc === 'ssl',
                                        },
                                      }));
                                    }}
                                    className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                                  >
                                    <option value="tls">STARTTLS (Port 587)</option>
                                    <option value="ssl">SSL/TLS (Port 465)</option>
                                    <option value="none">None (Plain)</option>
                                  </select>
                                </label>

                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Sender Name
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="Kwik Stop Compliance"
                                    value={configDraft.smtpConfig.senderName}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        smtpConfig: {
                                          ...prev.smtpConfig,
                                          senderName: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    SMTP Username
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="alerts@kwikstop.com.au"
                                    value={configDraft.smtpConfig.user}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        smtpConfig: { ...prev.smtpConfig, user: e.target.value },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Alert Recipient Email
                                  </span>
                                  <input
                                    type="email"
                                    value={configDraft.smtpConfig.alertRecipientEmail}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        smtpConfig: {
                                          ...prev.smtpConfig,
                                          alertRecipientEmail: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>
                            </div>
                          </>
                        )}

                        {panel.id === 'social' && (
                          <>
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <p className="text-xs text-slate-600 leading-relaxed">
                                Publishing workflow, default post CTA/signature, and Facebook/Instagram IDs.
                              </p>
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded border self-start sm:self-auto shrink-0 ${
                                  geminiReady
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                <Sparkles className="w-3 h-3" aria-hidden="true" />
                                <span>
                                  {geminiReady ? 'AI Key Active' : 'Env Missing — Local Mode'}
                                </span>
                              </span>
                            </div>

                            <div className="space-y-3">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    StoreSocial API Base URL
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="Same-origin /api"
                                    value={configDraft.socialIntegration.apiBaseUrl}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        socialIntegration: {
                                          ...prev.socialIntegration,
                                          apiBaseUrl: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>

                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Social Approval Workflow
                                  </span>
                                  <select
                                    value={configDraft.socialIntegration.approvalWorkflow}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        socialIntegration: {
                                          ...prev.socialIntegration,
                                          approvalWorkflow: e.target
                                            .value as BusinessConfig['socialIntegration']['approvalWorkflow'],
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                                  >
                                    <option value="Approval Queue">Approval Queue</option>
                                    <option value="Manual Approval">Manual Approval</option>
                                    <option value="Auto Publish">Auto Publish</option>
                                  </select>
                                </label>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Default Post CTA
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="Drop in today while stocks last!"
                                    value={configDraft.socialIntegration.defaultCTA}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        socialIntegration: {
                                          ...prev.socialIntegration,
                                          defaultCTA: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>

                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Default Footer Signature
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="— Kwik Stop Crew"
                                    value={configDraft.socialIntegration.defaultSignature}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        socialIntegration: {
                                          ...prev.socialIntegration,
                                          defaultSignature: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Facebook App ID
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="Optional App ID"
                                    value={configDraft.socialIntegration.fbAppId ?? ''}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        socialIntegration: {
                                          ...prev.socialIntegration,
                                          fbAppId: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>

                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Facebook Page ID
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="Optional Page ID"
                                    value={configDraft.socialIntegration.fbPageId ?? ''}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        socialIntegration: {
                                          ...prev.socialIntegration,
                                          fbPageId: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>

                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Instagram Account ID
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="Optional IG ID"
                                    value={configDraft.socialIntegration.igAccountId ?? ''}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        socialIntegration: {
                                          ...prev.socialIntegration,
                                          igAccountId: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>
                            </div>
                          </>
                        )}

                        {panel.id === 'pricematch' && (
                          <>
                            <p className="text-xs text-slate-600 leading-relaxed">
                              Spread alert thresholds, default markup percentages, and .99/.95 rounding flags.
                            </p>
                            <div className="space-y-3">
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    High Spread ($)
                                  </span>
                                  <input
                                    type="number"
                                    step="0.25"
                                    min={0}
                                    value={configDraft.pricematchConfig.highSpreadAlertThreshold}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        pricematchConfig: {
                                          ...prev.pricematchConfig,
                                          highSpreadAlertThreshold: Math.max(
                                            0,
                                            Number(e.target.value)
                                          ),
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Tier 1 (%)
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    value={configDraft.pricematchConfig.defaultMarkupTiers.tier1}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        pricematchConfig: {
                                          ...prev.pricematchConfig,
                                          defaultMarkupTiers: {
                                            ...prev.pricematchConfig.defaultMarkupTiers,
                                            tier1: Math.max(0, Number(e.target.value)),
                                          },
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Tier 2 (%)
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    value={configDraft.pricematchConfig.defaultMarkupTiers.tier2}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        pricematchConfig: {
                                          ...prev.pricematchConfig,
                                          defaultMarkupTiers: {
                                            ...prev.pricematchConfig.defaultMarkupTiers,
                                            tier2: Math.max(0, Number(e.target.value)),
                                          },
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-xs font-semibold text-slate-700">
                                    Tier 3 (%)
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    value={configDraft.pricematchConfig.defaultMarkupTiers.tier3}
                                    onChange={(e) =>
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        pricematchConfig: {
                                          ...prev.pricematchConfig,
                                          defaultMarkupTiers: {
                                            ...prev.pricematchConfig.defaultMarkupTiers,
                                            tier3: Math.max(0, Number(e.target.value)),
                                          },
                                        },
                                      }))
                                    }
                                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                </label>
                              </div>

                              <div className="pt-2 border-t border-slate-200/70 space-y-2">
                                <SubPermissionRow
                                  label="Round Tier 1 Sell Price (.99 / .95)"
                                  checked={
                                    configDraft.pricematchConfig.defaultMarkupTiers.roundTier1
                                  }
                                  onChange={(next) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      pricematchConfig: {
                                        ...prev.pricematchConfig,
                                        defaultMarkupTiers: {
                                          ...prev.pricematchConfig.defaultMarkupTiers,
                                          roundTier1: next,
                                        },
                                      },
                                    }))
                                  }
                                />
                                <SubPermissionRow
                                  label="Round Tier 2 Sell Price (.99 / .95)"
                                  checked={
                                    configDraft.pricematchConfig.defaultMarkupTiers.roundTier2
                                  }
                                  onChange={(next) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      pricematchConfig: {
                                        ...prev.pricematchConfig,
                                        defaultMarkupTiers: {
                                          ...prev.pricematchConfig.defaultMarkupTiers,
                                          roundTier2: next,
                                        },
                                      },
                                    }))
                                  }
                                />
                                <SubPermissionRow
                                  label="Round Tier 3 Sell Price (.99 / .95)"
                                  checked={
                                    configDraft.pricematchConfig.defaultMarkupTiers.roundTier3
                                  }
                                  onChange={(next) =>
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      pricematchConfig: {
                                        ...prev.pricematchConfig,
                                        defaultMarkupTiers: {
                                          ...prev.pricematchConfig.defaultMarkupTiers,
                                          roundTier3: next,
                                        },
                                      },
                                    }))
                                  }
                                />
                              </div>
                            </div>
                          </>
                        )}

                        {panel.id === 'printer' && (
                          <>
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                              <p className="text-xs text-slate-600 leading-relaxed">
                                Routes{' '}
                                <code className="font-mono text-slate-700">
                                  print.kwikstop.com.au
                                </code>{' '}
                                strictly to{' '}
                                <code className="font-mono text-slate-700">
                                  http://127.0.0.1:9101
                                </code>{' '}
                                (never port <code className="font-mono text-slate-700">9100</code>). Never sends{' '}
                                <code className="font-mono text-slate-700">1B 70</code> drawer-kick commands or touches WinSpool / USB POS80 directly.
                              </p>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const script = generateKsbmPrintBridgeScript({
                                      targetMode: printBridgeTargetMode,
                                      token:
                                        configDraft.thermalPrintBridgeToken || 'ksbm-print-4812',
                                    });
                                    const blob = new Blob([script], {
                                      type: 'text/plain;charset=utf-8',
                                    });
                                    const url = URL.createObjectURL(blob);
                                    const a = document.createElement('a');
                                    a.href = url;
                                    a.download = `ksbm-print-bridge-9101-${printBridgeTargetMode}.ps1`;
                                    document.body.appendChild(a);
                                    a.click();
                                    document.body.removeChild(a);
                                    URL.revokeObjectURL(url);
                                  }}
                                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
                                >
                                  <DownloadCloud className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Download 9101 Script</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={testing80mmPrinter}
                                  onClick={async () => {
                                    setTesting80mmPrinter(true);
                                    setTestPrintStatus(null);
                                    try {
                                      const result = await test80mmPrintBridge({
                                        thermalPrintBridgeUrl: configDraft.thermalPrintBridgeUrl,
                                        thermalPrintBridgeToken:
                                          configDraft.thermalPrintBridgeToken,
                                        businessName: configDraft.storeName,
                                        abn: configDraft.abn,
                                        address: configDraft.address,
                                        phone: configDraft.phone,
                                        timeZone: configDraft.timezone,
                                      });
                                      setTestPrintStatus(result);
                                    } finally {
                                      setTesting80mmPrinter(false);
                                    }
                                  }}
                                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
                                >
                                  <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>
                                    {testing80mmPrinter ? 'Sending Test Slip...' : 'Test 80mm Printer'}
                                  </span>
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <label className="block space-y-1">
                                <span className="text-xs font-semibold text-slate-700">
                                  Thermal Print Bridge URL
                                </span>
                                <input
                                  type="url"
                                  placeholder="https://print.kwikstop.com.au"
                                  value={configDraft.thermalPrintBridgeUrl}
                                  onChange={(e) => {
                                    setTestPrintStatus(null);
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      thermalPrintBridgeUrl: e.target.value,
                                    }));
                                  }}
                                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                />
                              </label>

                              <label className="block space-y-1">
                                <span className="text-xs font-semibold text-slate-700">
                                  Print Bridge Security Token
                                </span>
                                <div className="relative">
                                  <input
                                    type={showPrintBridgeToken ? 'text' : 'password'}
                                    placeholder="ksbm-print-4812"
                                    value={configDraft.thermalPrintBridgeToken}
                                    onChange={(e) => {
                                      setTestPrintStatus(null);
                                      setConfigDraft((prev) => ({
                                        ...prev,
                                        thermalPrintBridgeToken: e.target.value,
                                      }));
                                    }}
                                    className="w-full h-10 pl-3 pr-10 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setShowPrintBridgeToken((prev) => !prev)}
                                    aria-label={
                                      showPrintBridgeToken
                                        ? 'Hide print bridge security token'
                                        : 'Show print bridge security token'
                                    }
                                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                                  >
                                    {showPrintBridgeToken ? (
                                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                                    ) : (
                                      <Eye className="w-4 h-4" aria-hidden="true" />
                                    )}
                                  </button>
                                </div>
                              </label>
                            </div>

                            {isLoopbackPort9100Url(configDraft.thermalPrintBridgeUrl) && (
                              <div className="text-xs px-3 py-2 rounded-lg border bg-amber-50 border-amber-200 text-amber-900">
                                <span className="font-semibold">
                                  Port 9100 is reserved for IdealPOS:
                                </span>{' '}
                                KSBM automatically redirects local{' '}
                                <code className="font-mono">:9100</code> URLs to{' '}
                                <code className="font-mono">:9101</code> so IdealPOS cash drawer kicks stay isolated. Use{' '}
                                <code className="font-mono">https://print.kwikstop.com.au</code> or{' '}
                                <code className="font-mono">http://127.0.0.1:9101/print</code>.
                              </div>
                            )}

                            <div className="p-3.5 rounded-lg bg-white border border-slate-200 space-y-2">
                              <label className="block space-y-1">
                                <span className="text-xs font-semibold text-slate-700">
                                  9101 Bridge Script Target (for downloadable PowerShell bridge)
                                </span>
                                <select
                                  value={printBridgeTargetMode}
                                  onChange={(e) =>
                                    setPrintBridgeTargetMode(
                                      e.target.value as PrintBridgeTargetMode
                                    )
                                  }
                                  className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                                >
                                  <option value="wifi">
                                    {PRINT_BRIDGE_TARGETS.wifi.label} — Default
                                  </option>
                                  <option value="local-pos80">
                                    {PRINT_BRIDGE_TARGETS['local-pos80'].label} — via PrintBridge_Fast_50ms.ps1
                                  </option>
                                </select>
                              </label>
                              <p className="text-[11px] text-slate-600">
                                {PRINT_BRIDGE_TARGETS[printBridgeTargetMode].description}
                              </p>
                            </div>

                            {testPrintStatus && (
                              <p
                                className={`text-xs font-medium px-3 py-2 rounded-lg border ${
                                  testPrintStatus.ok
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                    : 'bg-red-50 border-red-200 text-red-700'
                                }`}
                              >
                                {testPrintStatus.message}
                              </p>
                            )}

                            <p className="text-[11px] text-slate-500 leading-relaxed">
                              Leave Thermal Print Bridge URL blank to always use the built-in browser 80mm print dialog. When configured, KSBM sends{' '}
                              <code className="font-mono">POST</code> requests with{' '}
                              <code className="font-mono">Content-Type: text/plain;charset=utf-8</code> and automatically falls back to browser 80mm printing if the tunnel or printer is offline.
                            </p>
                          </>
                        )}

                        {panel.id === 'supabase' && (
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="space-y-1 text-xs text-slate-600">
                              <p className="leading-relaxed">
                                {supabaseEnvReady
                                  ? 'Supabase environment keys are configured. Manage the project URL, remote sync toggle, manual push/pull, and backups inside the Cloud Sync & Backup tab.'
                                  : 'Supabase environment variables are not set yet. The app is running in local storage fallback mode.'}
                              </p>
                              <p className="text-[11px] font-mono text-slate-500 break-all">
                                Status: {panel.status}
                                {configDraft.supabaseConfig.url
                                  ? ` · ${configDraft.supabaseConfig.url}`
                                  : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveTab('cloud-backup')}
                              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap self-start sm:self-auto shrink-0 cursor-pointer"
                            >
                              <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Open Cloud Sync &amp; Backup</span>
                            </button>
                          </div>
                        )}

                        {panel.id === 'gemini' && (
                          <div className="space-y-1.5 text-xs text-slate-600">
                            <p className="leading-relaxed">
                              {geminiReady
                                ? 'The server-side Gemini AI client is ready and detected via Settings > Secrets. No manual key entry is needed here.'
                                : 'AI features are currently in local fallback mode. Add GEMINI_API_KEY in Settings > Secrets to enable live Gemini features.'}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              API keys are managed strictly on the server in Settings &gt; Secrets rather than in this UI.
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setConfigDraft(businessConfig)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 transition-colors"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>Reset Unsaved</span>
            </button>

            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold transition-colors"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>Save Integration Settings</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4 max-w-4xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Cloud Sync, App Install &amp; Backup
              </h3>
              <p className="text-xs text-slate-500">
                Tap any section to roll down its options. One section opens at a time.
              </p>
            </div>
            {expandedCloudSection && (
              <button
                type="button"
                onClick={() => setExpandedCloudSection(null)}
                className="self-start sm:self-auto text-xs font-semibold text-orange-600 hover:text-orange-700 cursor-pointer whitespace-nowrap"
              >
                Collapse Open Panel
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {/* 1. Supabase Endpoint Configuration */}
            <SettingsAccordionTile
              id="cloud-endpoint"
              title="Supabase Endpoint & Remote Sync Policy"
              description="Cloud project URL and cross-device remote synchronization toggle."
              badge={configDraft.supabaseConfig.enabled ? 'Enabled' : 'Disabled'}
              badgeTone={configDraft.supabaseConfig.enabled ? 'emerald' : 'amber'}
              icon={Database}
              isOpen={expandedCloudSection === 'endpoint'}
              onToggle={() =>
                setExpandedCloudSection((prev) => (prev === 'endpoint' ? null : 'endpoint'))
              }
            >
              <form onSubmit={handleSaveBusinessConfig} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                  <label className="block space-y-1 md:col-span-7">
                    <span className="text-xs font-semibold text-slate-700">
                      Supabase Project URL
                    </span>
                    <input
                      type="url"
                      placeholder="https://<project-ref>.supabase.co"
                      value={configDraft.supabaseConfig.url}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          supabaseConfig: { ...prev.supabaseConfig, url: e.target.value },
                        }))
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-orange-500"
                    />
                  </label>

                  <div className="md:col-span-5 flex items-center justify-between gap-3 h-10 px-3 rounded-lg border border-slate-200 bg-white">
                    <span className="text-xs font-medium text-slate-700">
                      Enable Remote Sync
                    </span>
                    <ToggleSwitch
                      checked={configDraft.supabaseConfig.enabled}
                      onChange={(next) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          supabaseConfig: { ...prev.supabaseConfig, enabled: next },
                        }))
                      }
                      label="Enable Supabase Remote Sync"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setConfigDraft(businessConfig)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reset Unsaved</span>
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Save Cloud Endpoint</span>
                  </button>
                </div>
              </form>
            </SettingsAccordionTile>

            {/* 2. Unified Cross-Device Cloud Sync & PWA App Install */}
            <SettingsAccordionTile
              id="cloud-sync"
              title="Unified Cross-Device Sync & App Install"
              description="Push or pull store data across devices, install app on Windows/Android, and view setup SQL."
              badge={cloudSync.label}
              badgeTone={
                cloudSync.status === 'synced'
                  ? 'emerald'
                  : cloudSync.status === 'offline'
                    ? 'amber'
                    : 'slate'
              }
              icon={cloudSync.status === 'synced' ? Cloud : CloudOff}
              isOpen={expandedCloudSection === 'sync'}
              onToggle={() =>
                setExpandedCloudSection((prev) => (prev === 'sync' ? null : 'sync'))
              }
            >
              <div className="space-y-4">
                <div className="space-y-1">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Syncs Store Config, Staff PINs, ATM Cash, Temp Logs, StoreSocial AI, Asset
                    Register, and POS Cache across store devices ({cloudSync.storeId}).
                    {cloudSync.lastSyncedAt
                      ? ` Last synced: ${new Date(cloudSync.lastSyncedAt).toLocaleString()}.`
                      : ''}
                  </p>
                  {cloudSync.lastError && (
                    <p className="text-xs text-amber-700 font-medium">
                      Sync notice: {cloudSync.lastError}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={cloudActionBusy !== null}
                    onClick={() => void handleForcePushToCloud()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 transition-colors cursor-pointer"
                  >
                    <UploadCloud className="w-3.5 h-3.5 text-orange-600" aria-hidden="true" />
                    <span>
                      {cloudActionBusy === 'push' ? 'Pushing...' : 'Force Push Local to Cloud'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={cloudActionBusy !== null}
                    onClick={() => void handlePullLatestFromCloud()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 transition-colors cursor-pointer"
                  >
                    <DownloadCloud className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                    <span>
                      {cloudActionBusy === 'pull' ? 'Pulling...' : 'Pull Latest from Cloud'}
                    </span>
                  </button>

                  <PWAInstallButton variant="settings" />
                </div>

                <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSyncSql((prev) => !prev)}
                    className="text-xs font-semibold text-slate-600 hover:text-orange-600 transition-colors cursor-pointer"
                  >
                    {showSyncSql ? 'Hide Supabase Setup SQL' : 'View / Copy Supabase Setup SQL'}
                  </button>
                  {showSyncSql && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(KSBM_SUPABASE_SETUP_SQL).then(() => {
                          setCopiedSyncSql(true);
                          window.setTimeout(() => setCopiedSyncSql(false), 2500);
                        });
                      }}
                      className="text-xs font-semibold text-orange-600 hover:text-orange-700 cursor-pointer"
                    >
                      {copiedSyncSql ? 'Copied SQL!' : 'Copy SQL to Clipboard'}
                    </button>
                  )}
                </div>

                {showSyncSql && (
                  <pre className="p-3.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                    {KSBM_SUPABASE_SETUP_SQL}
                  </pre>
                )}
              </div>
            </SettingsAccordionTile>

            {/* 3. Master Backup & Restore */}
            <SettingsAccordionTile
              id="cloud-backup"
              title="Full Settings Backup & JSON Import"
              description="Export or import complete JSON backups for staff PINs, branches, tunnels, SQL, and integrations."
              badge="JSON Backup"
              icon={DownloadCloud}
              isOpen={expandedCloudSection === 'backup'}
              onToggle={() =>
                setExpandedCloudSection((prev) => (prev === 'backup' ? null : 'backup'))
              }
            >
              <MasterBackupRestoreCard
                embedded
                onImported={(message) => setFeedbackBanner({ type: 'success', message })}
                onError={(message) => setFeedbackBanner({ type: 'error', message })}
              />
            </SettingsAccordionTile>
          </div>
        </div>
      )}

      {/* Add New Staff Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-staff-title"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 id="add-staff-title" className="text-base font-semibold text-slate-900">
                Add New Staff Member
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateStaff} className="p-6 space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Full Name</span>
                <input
                  type="text"
                  required
                  placeholder="e.g., Priya Nair"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                />
              </label>

              <div className="space-y-1.5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Role Label</span>
                  <input
                    type="text"
                    required
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {ROLE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setNewRole(preset)}
                      className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                        newRole === preset
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">4-Digit PIN</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    required
                    placeholder="4321"
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono tabular-nums text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Shift Note</span>
                  <input
                    type="text"
                    placeholder="Evening Counter"
                    value={newShiftLabel}
                    onChange={(e) => setNewShiftLabel(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>
              </div>

              {addFormError && (
                <p role="alert" className="text-xs font-medium text-red-600">
                  {addFormError}
                </p>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold"
                >
                  Create Staff Profile
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Staff / Reset PIN Modal */}
      {editingStaff && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-staff-title"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 id="edit-staff-title" className="text-base font-semibold text-slate-900">
                Edit Staff Profile &amp; PIN
              </h3>
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveStaffEdit} className="p-6 space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Full Name</span>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Role Label</span>
                <input
                  type="text"
                  required
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">4-Digit PIN</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    required
                    value={editPin}
                    onChange={(e) => setEditPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono tabular-nums text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Shift Note</span>
                  <input
                    type="text"
                    value={editShiftLabel}
                    onChange={(e) => setEditShiftLabel(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-orange-500"
                  />
                </label>
              </div>

              {editFormError && (
                <p role="alert" className="text-xs font-medium text-red-600">
                  {editFormError}
                </p>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditingStaff(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
