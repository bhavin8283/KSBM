import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  bootstrapStoreState,
  registerStoreSyncHandlers,
  subscribeStoreState,
  syncStoreState,
} from '../shared/supabaseSync';
import {
  createRolePresetPermissions,
  type BusinessConfig,
  type StaffPermissions,
  type StaffProfile,
} from '../types';

const BUSINESS_CONFIG_STORAGE_KEY = 'ksbm_business_config_v1';
const STAFF_LIST_STORAGE_KEY = 'ksbm_staff_list_v1';

export const DEFAULT_BUSINESS_CONFIG: BusinessConfig = {
  storeId: 'kwik-stop-queens-rd',
  storeCode: 'KS01',
  storeName: 'Kwik Stop',
  address: '92 Queens Rd, Hermit Park QLD 4812',
  phone: '(07) 4725 8910',
  email: 'manager@kwikstopqueensrd.com.au',
  abn: '48 612 930 415',
  website: 'https://kwikstop.com.au',
  socialHandle: '@kwikstopqueensrd',
  storeDescription:
    'Local convenience store, cold drinks, snacks, tobacco & ATM services at 92 Queens Rd, Hermit Park.',
  operatingHours: 'Mon–Sun · 5:30 AM – 10:00 PM',
  timezone: 'Australia/Brisbane',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  currencySymbol: '$',
  theme: 'blue',
  fridgeTempRange: { min: 0, max: 5 },
  freezerTempRange: { min: -22, max: -15 },
  atmLowCashAlert: 1500,
  atmThresholds: {
    minTotalCash: 1500,
    minNotes20: 30,
    minNotes50: 30,
  },
  defaultSuppliers: [
    'Metcash / IGA Wholesale',
    'Coca-Cola Europacific',
    'Bidfood Townsville',
    'Asahi Beverages',
    'Tip Top Bakeries',
  ],
  atmGoogleSync: {
    webhookUrl: '',
    spreadsheetId: '',
    autoSyncEnabled: false,
    autoPullOnOpen: false,
  },
  jaaleeIoT: {
    proxyBaseUrl: '/api/jaalee',
    accountEmail: '',
    autoSyncEnabled: false,
    syncIntervalMinutes: 60,
  },
  smtpConfig: {
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    encryption: 'tls',
    user: '',
    alertRecipientEmail: 'manager@kwikstopqueensrd.com.au',
    senderName: 'Kwik Stop Food Safety',
    webhookUrl:
      typeof import.meta.env.VITE_EMAIL_WEBHOOK_URL === 'string'
        ? import.meta.env.VITE_EMAIL_WEBHOOK_URL
        : '',
    webhookSecret: '',
  },
  posIntegration: {
    apiBaseUrl: '',
    tunnelHostname: '',
    localPort: 14333,
    ingressProtocol: 'tcp',
    originTarget: 'tcp://127.0.0.1:1433',
    tunnelToken: '',
    autoReconnect: true,
    sqlServerHost: '127.0.0.1',
    sqlPort: 14333,
    sqlDatabase: 'IPSTransaction',
    sqlUser: '',
    sqlPassword: '',
    sqlAuthType: 'sql',
    sqlEncrypt: false,
    sqlTrustServerCertificate: true,
    cloudflareTunnelEnabled: false,
    enableAIChatAssistant: true,
    enableDatabaseExplorer: true,
    enableMultiStoreComparison: false,
  },
  socialIntegration: {
    apiBaseUrl: '',
    defaultCTA: 'Pop in to Kwik Stop — 92 Queens Rd today!',
    defaultSignature: '#KwikStop #HermitPark #TownsvilleLocal',
    approvalWorkflow: 'Approval Queue',
    fbAppId: '',
    fbPageId: '',
    igAccountId: '',
  },
  pricematchConfig: {
    highSpreadAlertThreshold: 2.5,
    defaultMarkupTiers: {
      tier1: 15,
      tier2: 12,
      tier3: 10,
      roundTier1: false,
      roundTier2: false,
      roundTier3: false,
    },
  },
  supabaseConfig: {
    url: typeof import.meta.env.VITE_SUPABASE_URL === 'string' ? import.meta.env.VITE_SUPABASE_URL : '',
    enabled: Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY),
  },
  thermalPrintBridgeUrl: 'https://print.kwikstop.com.au',
  thermalPrintBridgeToken: 'ksbm-print-4812',
};

export const DEFAULT_STAFF_LIST: StaffProfile[] = [
  {
    id: 'staff-01',
    name: 'Bhavin Patel',
    role: 'Admin / Owner',
    pin: '1234',
    active: true,
    shiftLabel: 'Full Store Access',
    permissions: createRolePresetPermissions('Admin / Owner'),
  },
  {
    id: 'staff-02',
    name: 'Sarah Jenkins',
    role: 'Store Manager',
    pin: '5678',
    active: true,
    shiftLabel: 'Shift Supervisor',
    permissions: createRolePresetPermissions('Store Manager'),
  },
  {
    id: 'staff-03',
    name: 'Marcus Chen',
    role: 'Floor Staff',
    pin: '0000',
    active: true,
    shiftLabel: 'Counter & Stock',
    permissions: createRolePresetPermissions('Floor Staff'),
  },
];

export function normalizeBusinessConfig(parsed?: Partial<BusinessConfig> | null): BusinessConfig {
  if (!parsed || typeof parsed !== 'object') return DEFAULT_BUSINESS_CONFIG;
  const atmLowCashAlert =
    typeof parsed.atmLowCashAlert === 'number'
      ? parsed.atmLowCashAlert
      : parsed.atmThresholds?.minTotalCash ?? DEFAULT_BUSINESS_CONFIG.atmLowCashAlert;

  const validTheme =
    parsed.theme === 'blue' ||
    parsed.theme === 'emerald' ||
    parsed.theme === 'midnight' ||
    parsed.theme === 'amber' ||
    parsed.theme === 'slate'
      ? parsed.theme
      : DEFAULT_BUSINESS_CONFIG.theme;

  return {
    ...DEFAULT_BUSINESS_CONFIG,
    ...parsed,
    theme: validTheme,
    atmLowCashAlert,
    fridgeTempRange: {
      ...DEFAULT_BUSINESS_CONFIG.fridgeTempRange,
      ...(parsed.fridgeTempRange ?? {}),
    },
    freezerTempRange: {
      ...DEFAULT_BUSINESS_CONFIG.freezerTempRange,
      ...(parsed.freezerTempRange ?? {}),
    },
    atmThresholds: {
      ...DEFAULT_BUSINESS_CONFIG.atmThresholds,
      ...(parsed.atmThresholds ?? {}),
      minTotalCash: atmLowCashAlert,
    },
    defaultSuppliers: Array.isArray(parsed.defaultSuppliers)
      ? parsed.defaultSuppliers
      : DEFAULT_BUSINESS_CONFIG.defaultSuppliers,
    atmGoogleSync: {
      ...DEFAULT_BUSINESS_CONFIG.atmGoogleSync,
      ...(parsed.atmGoogleSync ?? {}),
    },
    jaaleeIoT: {
      ...DEFAULT_BUSINESS_CONFIG.jaaleeIoT,
      ...(parsed.jaaleeIoT ?? {}),
    },
    smtpConfig: {
      ...DEFAULT_BUSINESS_CONFIG.smtpConfig,
      ...(parsed.smtpConfig ?? {}),
    },
    posIntegration: {
      ...DEFAULT_BUSINESS_CONFIG.posIntegration,
      ...(parsed.posIntegration ?? {}),
      enableAIChatAssistant:
        typeof parsed.posIntegration?.enableAIChatAssistant === 'boolean'
          ? parsed.posIntegration.enableAIChatAssistant
          : DEFAULT_BUSINESS_CONFIG.posIntegration.enableAIChatAssistant,
      enableDatabaseExplorer:
        typeof parsed.posIntegration?.enableDatabaseExplorer === 'boolean'
          ? parsed.posIntegration.enableDatabaseExplorer
          : DEFAULT_BUSINESS_CONFIG.posIntegration.enableDatabaseExplorer,
      enableMultiStoreComparison:
        typeof parsed.posIntegration?.enableMultiStoreComparison === 'boolean'
          ? parsed.posIntegration.enableMultiStoreComparison
          : DEFAULT_BUSINESS_CONFIG.posIntegration.enableMultiStoreComparison,
    },
    socialIntegration: {
      ...DEFAULT_BUSINESS_CONFIG.socialIntegration,
      ...(parsed.socialIntegration ?? {}),
    },
    pricematchConfig: {
      ...DEFAULT_BUSINESS_CONFIG.pricematchConfig,
      ...(parsed.pricematchConfig ?? {}),
      defaultMarkupTiers: {
        ...DEFAULT_BUSINESS_CONFIG.pricematchConfig.defaultMarkupTiers,
        ...(parsed.pricematchConfig?.defaultMarkupTiers ?? {}),
      },
    },
    supabaseConfig: {
      ...DEFAULT_BUSINESS_CONFIG.supabaseConfig,
      ...(parsed.supabaseConfig ?? {}),
    },
    thermalPrintBridgeUrl:
      typeof parsed.thermalPrintBridgeUrl === 'string'
        ? parsed.thermalPrintBridgeUrl
        : DEFAULT_BUSINESS_CONFIG.thermalPrintBridgeUrl,
    thermalPrintBridgeToken:
      typeof parsed.thermalPrintBridgeToken === 'string'
        ? parsed.thermalPrintBridgeToken
        : DEFAULT_BUSINESS_CONFIG.thermalPrintBridgeToken,
  };
}

function loadBusinessConfig(): BusinessConfig {
  try {
    const raw = localStorage.getItem(BUSINESS_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_BUSINESS_CONFIG;
    return normalizeBusinessConfig(JSON.parse(raw) as Partial<BusinessConfig>);
  } catch {
    return DEFAULT_BUSINESS_CONFIG;
  }
}

function normalizeStaffPermissions(
  role: string,
  partial?: Partial<StaffPermissions>
): StaffPermissions {
  const preset = createRolePresetPermissions(role);
  if (!partial) return preset;

  return {
    posOrders: {
      ...preset.posOrders,
      ...(partial.posOrders ?? {}),
    },
    tempLogs: {
      ...preset.tempLogs,
      ...(partial.tempLogs ?? {}),
    },
    atmCash: {
      ...preset.atmCash,
      ...(partial.atmCash ?? {}),
    },
    fbPosts: {
      ...preset.fbPosts,
      ...(partial.fbPosts ?? {}),
    },
    pricematch: {
      ...preset.pricematch,
      ...(partial.pricematch ?? {}),
    },
    assets: {
      ...preset.assets,
      ...(partial.assets ?? {}),
    },
    deliveryDockets: {
      ...preset.deliveryDockets,
      ...(partial.deliveryDockets ?? {}),
    },
    adminSettings:
      typeof partial.adminSettings === 'boolean'
        ? partial.adminSettings
        : preset.adminSettings,
  };
}

export function normalizeStaffList(parsed: unknown): StaffProfile[] {
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return DEFAULT_STAFF_LIST;
  }
  return parsed.map((item) => {
    const staff = item as Partial<StaffProfile>;
    const role = staff.role || 'Floor Staff';
    return {
      id: staff.id || `staff-${Date.now().toString(36)}`,
      name: staff.name || 'Staff Member',
      role,
      pin: staff.pin || '0000',
      active: typeof staff.active === 'boolean' ? staff.active : true,
      shiftLabel: staff.shiftLabel || role,
      permissions: normalizeStaffPermissions(role, staff.permissions),
    };
  });
}

function loadStaffList(): StaffProfile[] {
  try {
    const raw = localStorage.getItem(STAFF_LIST_STORAGE_KEY);
    if (!raw) return DEFAULT_STAFF_LIST;
    return normalizeStaffList(JSON.parse(raw));
  } catch {
    return DEFAULT_STAFF_LIST;
  }
}

export interface StaffActionResult {
  success: boolean;
  error?: string;
  staff?: StaffProfile;
}

interface StoreContextValue {
  businessConfig: BusinessConfig;
  updateBusinessConfig: (newConfig: BusinessConfig) => void;
  staffList: StaffProfile[];
  addStaffMember: (input: Omit<StaffProfile, 'id'>) => StaffActionResult;
  updateStaffMember: (
    id: string,
    updates: Partial<Omit<StaffProfile, 'id'>>
  ) => StaffActionResult;
  deleteStaffMember: (id: string) => StaffActionResult;
  importMasterStoreState: (payload: {
    businessConfig?: Partial<BusinessConfig> | null;
    staffProfiles?: unknown;
  }) => { businessConfig: BusinessConfig; staffList: StaffProfile[] };
}

const StoreContext = createContext<StoreContextValue | undefined>(undefined);

function isAdminAccount(staff: StaffProfile): boolean {
  return staff.active && staff.permissions.adminSettings;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [businessConfig, setBusinessConfig] = useState<BusinessConfig>(loadBusinessConfig);
  const [staffList, setStaffList] = useState<StaffProfile[]>(loadStaffList);

  const businessConfigRef = useRef(businessConfig);
  const staffListRef = useRef(staffList);
  businessConfigRef.current = businessConfig;
  staffListRef.current = staffList;

  const applyRemoteStorePayload = useCallback(
    (remote: { businessConfig?: BusinessConfig; staffProfiles?: StaffProfile[] }) => {
      if (remote.businessConfig) {
        const nextConfig = normalizeBusinessConfig(remote.businessConfig);
        if (JSON.stringify(nextConfig) !== JSON.stringify(businessConfigRef.current)) {
          setBusinessConfig(nextConfig);
        }
      }
      if (remote.staffProfiles) {
        const nextStaff = normalizeStaffList(remote.staffProfiles);
        if (JSON.stringify(nextStaff) !== JSON.stringify(staffListRef.current)) {
          setStaffList(nextStaff);
        }
      }
    },
    []
  );

  useEffect(() => {
    registerStoreSyncHandlers(
      () => ({
        businessConfig: businessConfigRef.current,
        staffProfiles: staffListRef.current,
      }),
      (payload) => applyRemoteStorePayload(payload)
    );
  }, [applyRemoteStorePayload]);

  useEffect(() => {
    void bootstrapStoreState(
      {
        businessConfig: businessConfigRef.current,
        staffProfiles: staffListRef.current,
      },
      applyRemoteStorePayload
    );

    return subscribeStoreState(
      applyRemoteStorePayload,
      businessConfig.supabaseConfig?.url
    );
  }, [applyRemoteStorePayload, businessConfig.supabaseConfig?.url]);

  useEffect(() => {
    try {
      localStorage.setItem(BUSINESS_CONFIG_STORAGE_KEY, JSON.stringify(businessConfig));
    } catch {
      // Ignore storage quota errors in restricted sandboxes
    }
  }, [businessConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(STAFF_LIST_STORAGE_KEY, JSON.stringify(staffList));
    } catch {
      // Ignore storage quota errors in restricted sandboxes
    }
  }, [staffList]);

  const updateBusinessConfig = useCallback((newConfig: BusinessConfig) => {
    const syncedAtmLowCash = Math.max(0, newConfig.atmLowCashAlert);
    const nextConfig: BusinessConfig = {
      ...newConfig,
      atmLowCashAlert: syncedAtmLowCash,
      atmThresholds: {
        ...newConfig.atmThresholds,
        minTotalCash: syncedAtmLowCash,
      },
      defaultSuppliers: newConfig.defaultSuppliers
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    };
    businessConfigRef.current = nextConfig;
    try {
      localStorage.setItem(BUSINESS_CONFIG_STORAGE_KEY, JSON.stringify(nextConfig));
    } catch {
      // Ignore storage quota errors in restricted sandboxes
    }
    setBusinessConfig(nextConfig);
    syncStoreState(
      {
        businessConfig: nextConfig,
        staffProfiles: staffListRef.current,
      },
      'Store Settings'
    );
  }, []);

  const addStaffMember = useCallback((input: Omit<StaffProfile, 'id'>): StaffActionResult => {
    const currentStaff = staffListRef.current;
    const name = input.name.trim();
    const role = input.role.trim();
    const pin = input.pin.trim();

    if (!name) {
      return { success: false, error: 'Staff member name is required.' };
    }
    if (!role) {
      return { success: false, error: 'Staff role label is required.' };
    }
    if (!/^\d{4}$/.test(pin)) {
      return { success: false, error: 'PIN must be exactly 4 numeric digits.' };
    }
    if (currentStaff.some((member) => member.pin === pin)) {
      return { success: false, error: `PIN ${pin} is already assigned to another staff member.` };
    }

    const newStaff: StaffProfile = {
      ...input,
      id: `staff-${Date.now().toString(36)}`,
      name,
      role,
      pin,
      shiftLabel: input.shiftLabel?.trim() || role,
    };

    const nextList = [...currentStaff, newStaff];
    setStaffList(nextList);
    syncStoreState(
      {
        businessConfig: businessConfigRef.current,
        staffProfiles: nextList,
      },
      'Staff Directory'
    );
    return { success: true, staff: newStaff };
  }, []);

  const updateStaffMember = useCallback(
    (id: string, updates: Partial<Omit<StaffProfile, 'id'>>): StaffActionResult => {
      const currentStaff = staffListRef.current;
      const target = currentStaff.find((member) => member.id === id);
      if (!target) {
        return { success: false, error: 'Staff member not found.' };
      }

      const nextPin = updates.pin !== undefined ? updates.pin.trim() : target.pin;
      if (!/^\d{4}$/.test(nextPin)) {
        return { success: false, error: 'PIN must be exactly 4 numeric digits.' };
      }
      if (currentStaff.some((member) => member.id !== id && member.pin === nextPin)) {
        return {
          success: false,
          error: `PIN ${nextPin} is already assigned to another staff member.`,
        };
      }

      const nextName = updates.name !== undefined ? updates.name.trim() : target.name;
      const nextRole = updates.role !== undefined ? updates.role.trim() : target.role;
      if (!nextName) {
        return { success: false, error: 'Staff member name cannot be empty.' };
      }
      if (!nextRole) {
        return { success: false, error: 'Staff role cannot be empty.' };
      }

      const nextProfile: StaffProfile = {
        ...target,
        ...updates,
        name: nextName,
        role: nextRole,
        pin: nextPin,
        permissions: updates.permissions ?? target.permissions,
        active: updates.active !== undefined ? updates.active : target.active,
      };

      const activeAdminsAfterUpdate = currentStaff.filter((member) =>
        member.id === id ? isAdminAccount(nextProfile) : isAdminAccount(member)
      );

      if (activeAdminsAfterUpdate.length === 0) {
        return {
          success: false,
          error: 'At least one active Store Admin with Settings access must remain.',
        };
      }

      const nextList = currentStaff.map((member) => (member.id === id ? nextProfile : member));
      setStaffList(nextList);
      syncStoreState(
        {
          businessConfig: businessConfigRef.current,
          staffProfiles: nextList,
        },
        'Staff Directory'
      );
      return { success: true, staff: nextProfile };
    },
    []
  );

  const deleteStaffMember = useCallback((id: string): StaffActionResult => {
    const currentStaff = staffListRef.current;
    const target = currentStaff.find((member) => member.id === id);
    if (!target) {
      return { success: false, error: 'Staff member not found.' };
    }

    const remainingAdmins = currentStaff.filter(
      (member) => member.id !== id && isAdminAccount(member)
    );
    if (remainingAdmins.length === 0) {
      return {
        success: false,
        error: 'Cannot delete the last active Store Admin account.',
      };
    }

    const nextList = currentStaff.filter((member) => member.id !== id);
    setStaffList(nextList);
    syncStoreState(
      {
        businessConfig: businessConfigRef.current,
        staffProfiles: nextList,
      },
      'Staff Directory'
    );
    return { success: true };
  }, []);

  const importMasterStoreState = useCallback(
    (payload: {
      businessConfig?: Partial<BusinessConfig> | null;
      staffProfiles?: unknown;
    }): { businessConfig: BusinessConfig; staffList: StaffProfile[] } => {
      const nextConfig = payload.businessConfig
        ? normalizeBusinessConfig({
            ...businessConfigRef.current,
            ...payload.businessConfig,
            fridgeTempRange: {
              ...businessConfigRef.current.fridgeTempRange,
              ...(payload.businessConfig.fridgeTempRange ?? {}),
            },
            freezerTempRange: {
              ...businessConfigRef.current.freezerTempRange,
              ...(payload.businessConfig.freezerTempRange ?? {}),
            },
            atmThresholds: {
              ...businessConfigRef.current.atmThresholds,
              ...(payload.businessConfig.atmThresholds ?? {}),
            },
            atmGoogleSync: {
              ...businessConfigRef.current.atmGoogleSync,
              ...(payload.businessConfig.atmGoogleSync ?? {}),
            },
            jaaleeIoT: {
              ...businessConfigRef.current.jaaleeIoT,
              ...(payload.businessConfig.jaaleeIoT ?? {}),
            },
            smtpConfig: {
              ...businessConfigRef.current.smtpConfig,
              ...(payload.businessConfig.smtpConfig ?? {}),
            },
            posIntegration: {
              ...businessConfigRef.current.posIntegration,
              ...(payload.businessConfig.posIntegration ?? {}),
            },
            socialIntegration: {
              ...businessConfigRef.current.socialIntegration,
              ...(payload.businessConfig.socialIntegration ?? {}),
            },
            pricematchConfig: {
              ...businessConfigRef.current.pricematchConfig,
              ...(payload.businessConfig.pricematchConfig ?? {}),
              defaultMarkupTiers: {
                ...businessConfigRef.current.pricematchConfig.defaultMarkupTiers,
                ...(payload.businessConfig.pricematchConfig?.defaultMarkupTiers ?? {}),
              },
            },
            supabaseConfig: {
              ...businessConfigRef.current.supabaseConfig,
              ...(payload.businessConfig.supabaseConfig ?? {}),
            },
          })
        : businessConfigRef.current;

      let nextStaffList = staffListRef.current;
      if (Array.isArray(payload.staffProfiles) && payload.staffProfiles.length > 0) {
        const normalized = normalizeStaffList(payload.staffProfiles);
        const hasActiveAdmin = normalized.some((member) => isAdminAccount(member));
        if (hasActiveAdmin) {
          nextStaffList = normalized;
        } else {
          const currentAdmin = staffListRef.current.find((member) => isAdminAccount(member));
          nextStaffList = currentAdmin ? [currentAdmin, ...normalized] : normalized;
        }
      }

      setBusinessConfig(nextConfig);
      setStaffList(nextStaffList);
      syncStoreState(
        {
          businessConfig: nextConfig,
          staffProfiles: nextStaffList,
        },
        'Settings Backup Import'
      );

      return { businessConfig: nextConfig, staffList: nextStaffList };
    },
    []
  );

  const contextValue = useMemo<StoreContextValue>(
    () => ({
      businessConfig,
      updateBusinessConfig,
      staffList,
      addStaffMember,
      updateStaffMember,
      deleteStaffMember,
      importMasterStoreState,
    }),
    [
      businessConfig,
      updateBusinessConfig,
      staffList,
      addStaffMember,
      updateStaffMember,
      deleteStaffMember,
      importMasterStoreState,
    ]
  );

  return (
    <StoreContext.Provider value={contextValue}>
      {children}
    </StoreContext.Provider>
  );
}

export function useStore(): StoreContextValue {
  const context = useContext(StoreContext);
  if (!context) {
    throw new Error('useStore must be used within a StoreProvider');
  }
  return context;
}
