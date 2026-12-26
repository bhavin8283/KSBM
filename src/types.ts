export type ModuleId =
  | 'dashboard'
  | 'pos-orders'
  | 'temp-logs'
  | 'atm-cash'
  | 'fb-posts'
  | 'pricematch'
  | 'assets'
  | 'delivery-dockets'
  | 'settings';

export type StaffRole = 'Admin / Owner' | 'Store Manager' | 'Floor Staff' | (string & {});

export type AppTheme = 'blue' | 'emerald' | 'midnight' | 'amber' | 'slate';

export interface TempRange {
  min: number;
  max: number;
}

export interface AtmThresholdsConfig {
  minTotalCash: number;
  minNotes20: number;
  minNotes50: number;
}

export interface AtmGoogleSyncConfig {
  webhookUrl: string;
  spreadsheetId: string;
  autoSyncEnabled: boolean;
  autoPullOnOpen: boolean;
}

export interface JaaleeIoTConfig {
  proxyBaseUrl: string;
  accountEmail: string;
  autoSyncEnabled: boolean;
  syncIntervalMinutes: number;
}

export interface SmtpAlertConfig {
  host: string;
  port: number;
  secure: boolean;
  encryption?: 'tls' | 'ssl' | 'none';
  user: string;
  alertRecipientEmail: string;
  senderName: string;
  webhookUrl?: string;
  webhookSecret?: string;
}

export interface PosIntegrationConfig {
  apiBaseUrl: string;
  tunnelHostname: string;
  localPort: number;
  ingressProtocol: 'tcp' | 'http' | 'https';
  originTarget: string;
  tunnelToken: string;
  autoReconnect: boolean;
  sqlServerHost: string;
  sqlPort: number;
  sqlDatabase: string;
  sqlUser: string;
  sqlPassword: string;
  sqlAuthType: 'sql' | 'windows';
  sqlEncrypt: boolean;
  sqlTrustServerCertificate: boolean;
  cloudflareTunnelEnabled: boolean;
  enableAIChatAssistant: boolean;
  enableDatabaseExplorer: boolean;
  enableMultiStoreComparison: boolean;
}

export interface SocialIntegrationConfig {
  apiBaseUrl: string;
  defaultCTA: string;
  defaultSignature: string;
  approvalWorkflow: 'Auto Publish' | 'Manual Approval' | 'Approval Queue';
  fbAppId?: string;
  fbPageId?: string;
  igAccountId?: string;
}

export interface MarkupTiersConfig {
  tier1: number;
  tier2: number;
  tier3: number;
  roundTier1: boolean;
  roundTier2: boolean;
  roundTier3: boolean;
}

export interface PricematchConfig {
  highSpreadAlertThreshold: number;
  defaultMarkupTiers: MarkupTiersConfig;
}

export interface SupabaseIntegrationConfig {
  url: string;
  enabled: boolean;
}

export interface BusinessConfig {
  storeId: string;
  storeCode: string;
  storeName: string;
  address: string;
  phone: string;
  email: string;
  abn: string;
  website: string;
  socialHandle: string;
  storeDescription: string;
  operatingHours: string;
  timezone: string;
  dateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
  timeFormat: '12h' | '24h';
  currencySymbol: string;
  theme: AppTheme;
  fridgeTempRange: TempRange;
  freezerTempRange: TempRange;
  atmLowCashAlert: number;
  atmThresholds: AtmThresholdsConfig;
  defaultSuppliers: string[];
  atmGoogleSync: AtmGoogleSyncConfig;
  jaaleeIoT: JaaleeIoTConfig;
  smtpConfig: SmtpAlertConfig;
  posIntegration: PosIntegrationConfig;
  socialIntegration: SocialIntegrationConfig;
  pricematchConfig: PricematchConfig;
  supabaseConfig: SupabaseIntegrationConfig;
  thermalPrintBridgeUrl: string;
  thermalPrintBridgeToken: string;
}

export interface StaffPermissions {
  posOrders: {
    access: boolean;
    canApproveOrders: boolean;
    canManageSuppliers: boolean;
    canViewFinancialRevenue: boolean;
    canViewCostPrices: boolean;
    canEditInventory: boolean;
    canAccessExplorer: boolean;
    canManageStores: boolean;
  };
  tempLogs: {
    access: boolean;
    canLogTemperature: boolean;
    canSyncIoT: boolean;
    canEditPastLogs: boolean;
    canConfigureUnits: boolean;
    canExportReports: boolean;
    canManageSettings: boolean;
  };
  atmCash: {
    access: boolean;
    canLogFeedings: boolean;
    canRecordWithdrawals: boolean;
    canEditCycleCounts: boolean;
    canApproveAdjustments: boolean;
    canViewHistory: boolean;
    canExportData: boolean;
    canManageSettings: boolean;
  };
  fbPosts: {
    access: boolean;
    canUpload: boolean;
    canEdit: boolean;
    canApprove: boolean;
    canPublishDirectly: boolean;
    canDelete: boolean;
    canManageAssets: boolean;
    canManageSettings: boolean;
  };
  pricematch: {
    access: boolean;
    canExport: boolean;
    canScrape: boolean;
    canEditPrices: boolean;
    canDeleteCatalog: boolean;
    canEditMarkups: boolean;
    canManageBrands: boolean;
    canManageSuppliers: boolean;
  };
  assets: {
    access: boolean;
    canAddEdit: boolean;
    canChangeStatus: boolean;
    canDelete: boolean;
    canViewFinancials: boolean;
    canExport: boolean;
  };
  deliveryDockets: {
    access: boolean;
    canCreateEdit: boolean;
    canMarkDelivered: boolean;
    canDelete: boolean;
    canManageCatalogAndCustomers: boolean;
  };
  adminSettings: boolean;
}

export interface StaffProfile {
  id: string;
  name: string;
  role: StaffRole;
  pin: string;
  active: boolean;
  shiftLabel: string;
  permissions: StaffPermissions;
}

export interface PosOrderSummary {
  todaySalesGross: number;
  todayTransactions: number;
  expiringSoonCount: number;
  expiredBatchesCount: number;
  sqlConnected: boolean;
  pendingOrdersCount?: number;
  sqlErrorCode?: string;
  sqlErrorMessage?: string;
}

export interface TempLogSummary {
  todayComplianceRate: number;
  compliantUnits: number;
  totalUnits: number;
  activeBreachAlerts: number;
  overdueCheckpointsCount: number;
  latestFridgeTempC?: number | null;
  latestFreezerTempC?: number | null;
  lastLoggedAt?: string | null;
}

export interface AtmCashSummary {
  expectedTotalAUD: number;
  expectedNotes20: number;
  expectedNotes50: number;
  isLowCash: boolean;
  lowCashReasons: string[];
  avgDailyWithdrawalAUD: number;
  estimatedRunwayDays: number | null;
  lastCycleCountStatus: 'matched' | 'discrepancy' | 'none';
  lastCycleCountVarianceAUD: number | null;
  lastCycleCountAt: string | null;
}

export interface FbPostSummary {
  awaitingApprovalCount: number;
  scheduledTodayCount: number;
  queuedBatchCount: number;
  unprocessedAssetsCount: number;
  publishedCount: number;
  totalProductsCount: number;
  nextScheduledLabel?: string | null;
}

export interface PricematchSummary {
  activeCatalogCount: number;
  totalCatalogCount: number;
  averageSpread: number;
  highSpreadAlertCount: number;
  maxSavingsOpportunity: {
    amount: number;
    productName: string;
    cheapestSupplier: string;
  } | null;
  topCostLeader: {
    supplierName: string;
    bestQuoteCount: number;
  } | null;
  lastScrapedTime: string | null;
}

export interface AssetRegisterSummary {
  totalAssets: number;
  activeCount: number;
  brokenOrInactiveCount: number;
  serviceDueCount: number;
  missingDocsCount: number;
}

export interface DeliveryDocketSummary {
  draftCount: number;
  deliveredTodayCount: number;
  deliveredMonthCount: number;
  totalDeliveredCount: number;
}

export interface ModuleSummaryState {
  posOrders?: PosOrderSummary;
  tempLogs?: TempLogSummary;
  atmCash?: AtmCashSummary;
  fbPosts?: FbPostSummary;
  pricematch?: PricematchSummary;
  assets?: AssetRegisterSummary;
  deliveryDockets?: DeliveryDocketSummary;
}

export interface NavModuleItem {
  id: ModuleId;
  label: string;
  shortLabel: string;
  description: string;
}

export const STORE_INFO = {
  shortName: 'KSBM',
  fullTitle: 'Kwik Stop Business Manager',
} as const;

export const NAV_MODULES: NavModuleItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard Overview',
    shortLabel: 'Overview',
    description: 'Storewide live status across counter, cold chain, ATM, social, and wholesale.',
  },
  {
    id: 'pos-orders',
    label: 'POS & Order Manager',
    shortLabel: 'POS & Orders',
    description: 'Counter checkout queue, pickup orders, and shift register totals.',
  },
  {
    id: 'temp-logs',
    label: 'Temperature Logging',
    shortLabel: 'Temp Logs',
    description: 'Daily compliance checks for display fridges, beverage chillers, and freezers.',
  },
  {
    id: 'atm-cash',
    label: 'ATM Cash Manager',
    shortLabel: 'ATM Cash',
    description: 'Cassette balance tracking for $20 and $50 notes and replenishment logs.',
  },
  {
    id: 'fb-posts',
    label: 'AI Facebook Manager',
    shortLabel: 'Facebook AI',
    description: 'Promotional post drafting, store specials scheduling, and page calendar.',
  },
  {
    id: 'pricematch',
    label: 'Smoke Price Tracker',
    shortLabel: 'Smoke Prices',
    description: 'Tobacco & smoke SKU wholesale pricing, RRP tracking, and margin alerts.',
  },
  {
    id: 'assets',
    label: 'Asset Register',
    shortLabel: 'Asset Register',
    description: 'Store equipment lifecycle, serial numbers, warranties, servicing, and receipts.',
  },
  {
    id: 'delivery-dockets',
    label: 'Delivery Dockets (BOTG)',
    shortLabel: 'Delivery Dockets',
    description: 'Boba On The Go wholesale delivery dockets, 80mm packing slips, SOR returns & A4 PDFs.',
  },
  {
    id: 'settings',
    label: 'Store & Staff Settings',
    shortLabel: 'Settings',
    description: 'Manage store profile, operational thresholds, integrations, staff PINs, and permissions.',
  },
];

export function hasModuleAccess(user: StaffProfile | null, moduleId: ModuleId): boolean {
  if (!user) return false;
  switch (moduleId) {
    case 'dashboard':
      return true;
    case 'pos-orders':
      return user.permissions.posOrders.access;
    case 'temp-logs':
      return user.permissions.tempLogs.access;
    case 'atm-cash':
      return user.permissions.atmCash.access;
    case 'fb-posts':
      return user.permissions.fbPosts.access;
    case 'pricematch':
      return user.permissions.pricematch.access;
    case 'assets':
      return user.permissions.assets?.access ?? false;
    case 'delivery-dockets':
      return user.permissions.deliveryDockets?.access ?? false;
    case 'settings':
      return user.permissions.adminSettings;
  }
}

export function createRolePresetPermissions(role: string): StaffPermissions {
  const normalized = role.toLowerCase();
  if (normalized.includes('admin') || normalized.includes('owner')) {
    return {
      posOrders: {
        access: true,
        canApproveOrders: true,
        canManageSuppliers: true,
        canViewFinancialRevenue: true,
        canViewCostPrices: true,
        canEditInventory: true,
        canAccessExplorer: true,
        canManageStores: true,
      },
      tempLogs: {
        access: true,
        canLogTemperature: true,
        canSyncIoT: true,
        canEditPastLogs: true,
        canConfigureUnits: true,
        canExportReports: true,
        canManageSettings: true,
      },
      atmCash: {
        access: true,
        canLogFeedings: true,
        canRecordWithdrawals: true,
        canEditCycleCounts: true,
        canApproveAdjustments: true,
        canViewHistory: true,
        canExportData: true,
        canManageSettings: true,
      },
      fbPosts: {
        access: true,
        canUpload: true,
        canEdit: true,
        canApprove: true,
        canPublishDirectly: true,
        canDelete: true,
        canManageAssets: true,
        canManageSettings: true,
      },
      pricematch: {
        access: true,
        canExport: true,
        canScrape: true,
        canEditPrices: true,
        canDeleteCatalog: true,
        canEditMarkups: true,
        canManageBrands: true,
        canManageSuppliers: true,
      },
      assets: {
        access: true,
        canAddEdit: true,
        canChangeStatus: true,
        canDelete: true,
        canViewFinancials: true,
        canExport: true,
      },
      deliveryDockets: {
        access: true,
        canCreateEdit: true,
        canMarkDelivered: true,
        canDelete: true,
        canManageCatalogAndCustomers: true,
      },
      adminSettings: true,
    };
  }
  if (normalized.includes('manager') || normalized.includes('supervisor')) {
    return {
      posOrders: {
        access: true,
        canApproveOrders: true,
        canManageSuppliers: true,
        canViewFinancialRevenue: true,
        canViewCostPrices: true,
        canEditInventory: true,
        canAccessExplorer: true,
        canManageStores: false,
      },
      tempLogs: {
        access: true,
        canLogTemperature: true,
        canSyncIoT: true,
        canEditPastLogs: false,
        canConfigureUnits: true,
        canExportReports: true,
        canManageSettings: true,
      },
      atmCash: {
        access: true,
        canLogFeedings: true,
        canRecordWithdrawals: true,
        canEditCycleCounts: true,
        canApproveAdjustments: true,
        canViewHistory: true,
        canExportData: true,
        canManageSettings: false,
      },
      fbPosts: {
        access: true,
        canUpload: true,
        canEdit: true,
        canApprove: true,
        canPublishDirectly: true,
        canDelete: true,
        canManageAssets: true,
        canManageSettings: false,
      },
      pricematch: {
        access: true,
        canExport: true,
        canScrape: true,
        canEditPrices: true,
        canDeleteCatalog: false,
        canEditMarkups: true,
        canManageBrands: true,
        canManageSuppliers: false,
      },
      assets: {
        access: true,
        canAddEdit: true,
        canChangeStatus: true,
        canDelete: false,
        canViewFinancials: true,
        canExport: true,
      },
      deliveryDockets: {
        access: true,
        canCreateEdit: true,
        canMarkDelivered: true,
        canDelete: false,
        canManageCatalogAndCustomers: true,
      },
      adminSettings: false,
    };
  }
  return {
    posOrders: {
      access: false,
      canApproveOrders: false,
      canManageSuppliers: false,
      canViewFinancialRevenue: false,
      canViewCostPrices: false,
      canEditInventory: false,
      canAccessExplorer: false,
      canManageStores: false,
    },
    tempLogs: {
      access: true,
      canLogTemperature: true,
      canSyncIoT: true,
      canEditPastLogs: false,
      canConfigureUnits: false,
      canExportReports: true,
      canManageSettings: false,
    },
    atmCash: {
      access: true,
      canLogFeedings: false,
      canRecordWithdrawals: false,
      canEditCycleCounts: false,
      canApproveAdjustments: false,
      canViewHistory: false,
      canExportData: false,
      canManageSettings: false,
    },
    fbPosts: {
      access: false,
      canUpload: false,
      canEdit: false,
      canApprove: false,
      canPublishDirectly: false,
      canDelete: false,
      canManageAssets: false,
      canManageSettings: false,
    },
    pricematch: {
      access: false,
      canExport: true,
      canScrape: false,
      canEditPrices: false,
      canDeleteCatalog: false,
      canEditMarkups: false,
      canManageBrands: false,
      canManageSuppliers: false,
    },
    assets: {
      access: true,
      canAddEdit: false,
      canChangeStatus: false,
      canDelete: false,
      canViewFinancials: false,
      canExport: false,
    },
    deliveryDockets: {
      access: true,
      canCreateEdit: true,
      canMarkDelivered: true,
      canDelete: false,
      canManageCatalogAndCustomers: false,
    },
    adminSettings: false,
  };
}
