import {
  buildPosSettingsBackup,
  parsePosSettingsBackup,
  restorePosSettingsBackup,
  triggerJsonDownload,
  type PosSettingsBackupPayload,
} from '../pos-orders/utils/posSettingsBackup';
import {
  createRolePresetPermissions,
  type BusinessConfig,
  type StaffProfile,
} from '../../types';

export const MASTER_BACKUP_FORMAT_V1 = 'ksbm-master-settings-backup-v1' as const;

export interface MasterSettingsBackupPayload {
  format: typeof MASTER_BACKUP_FORMAT_V1;
  version: 1;
  exportedAt: string;
  sourceApp: string;
  businessConfig?: Partial<BusinessConfig>;
  staffProfiles?: StaffProfile[];
  posSettings?: PosSettingsBackupPayload;
}

export interface ParsedMasterBackupPreview {
  valid: boolean;
  error?: string;
  detectedFormatLabel: string;
  exportedAt?: string;
  sourceApp?: string;
  businessConfig?: Partial<BusinessConfig>;
  staffProfiles?: StaffProfile[];
  posSettings?: PosSettingsBackupPayload;
  warnings: string[];
  summary?: {
    branchCount: number;
    branchNames: string[];
    tunnelHostnames: string[];
    staffCount: number;
    staffNames: string[];
    hasBusinessConfig: boolean;
    supplierConfigCount: number;
    departmentSettingsCount: number;
    hasSensitiveCredentials: boolean;
  };
}

export interface MasterRestoreSelection {
  importBranchesAndTunnels: boolean;
  syncActiveBranchSqlToMaster: boolean;
  syncActiveBranchIdentityToMaster: boolean;
  importStaffDirectory: boolean;
  importBusinessAndIntegrations: boolean;
}

function mapImportedStaffRole(rawRole: unknown): string {
  const str = typeof rawRole === 'string' ? rawRole.trim() : '';
  const lower = str.toLowerCase();
  if (!str) return 'Floor Staff';
  if (lower === 'admin' || lower.includes('owner')) return 'Admin / Owner';
  if (lower === 'manager' || lower.includes('supervisor')) return 'Store Manager';
  if (lower === 'staff' || lower === 'cashier' || lower === 'stock_clerk') return 'Floor Staff';
  return str;
}

function normalizeImportedStaffList(rawList: unknown[]): StaffProfile[] {
  const usedPins = new Set<string>();
  const result: StaffProfile[] = [];

  rawList.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, any>;
    const name = String(obj.name || obj.fullName || obj.username || `Staff ${idx + 1}`).trim();
    if (!name) return;

    const role = mapImportedStaffRole(obj.role);
    const presetPerms = createRolePresetPermissions(role);

    // Ensure unique 4-digit PIN
    let pin = String(obj.pin ?? '').replace(/\D/g, '').slice(0, 4);
    if (!/^\d{4}$/.test(pin) || usedPins.has(pin)) {
      let candidate = 1000 + ((idx * 137 + 421) % 8999);
      while (usedPins.has(String(candidate))) {
        candidate = candidate >= 9999 ? 1000 : candidate + 1;
      }
      pin = String(candidate);
    }
    usedPins.add(pin);

    // Merge permissions safely whether it came from KSBM or standalone POS format
    const rawPerms = obj.permissions && typeof obj.permissions === 'object' ? obj.permissions : {};
    const hasKsbmStructure =
      typeof rawPerms.adminSettings === 'boolean' || Boolean(rawPerms.posOrders);

    const permissions = hasKsbmStructure
      ? {
          ...presetPerms,
          ...rawPerms,
          posOrders: { ...presetPerms.posOrders, ...(rawPerms.posOrders ?? {}) },
          tempLogs: { ...presetPerms.tempLogs, ...(rawPerms.tempLogs ?? {}) },
          atmCash: { ...presetPerms.atmCash, ...(rawPerms.atmCash ?? {}) },
          fbPosts: { ...presetPerms.fbPosts, ...(rawPerms.fbPosts ?? {}) },
          pricematch: { ...presetPerms.pricematch, ...(rawPerms.pricematch ?? {}) },
          assets: { ...presetPerms.assets, ...(rawPerms.assets ?? {}) },
          deliveryDockets: {
            ...presetPerms.deliveryDockets,
            ...(rawPerms.deliveryDockets ?? {}),
          },
        }
      : {
          ...presetPerms,
          posOrders: {
            ...presetPerms.posOrders,
            canViewCostPrices:
              typeof rawPerms.canViewCostPrices === 'boolean'
                ? rawPerms.canViewCostPrices
                : presetPerms.posOrders.canViewCostPrices,
            canEditInventory:
              typeof rawPerms.canEditInventory === 'boolean'
                ? rawPerms.canEditInventory
                : presetPerms.posOrders.canEditInventory,
            canApproveOrders:
              typeof rawPerms.canCreateOrders === 'boolean'
                ? rawPerms.canCreateOrders
                : presetPerms.posOrders.canApproveOrders,
            canViewFinancialRevenue:
              typeof rawPerms.canViewFinancialRevenue === 'boolean'
                ? rawPerms.canViewFinancialRevenue
                : presetPerms.posOrders.canViewFinancialRevenue,
          },
        };

    result.push({
      id: String(obj.id || `staff-imp-${Date.now().toString(36)}-${idx}`),
      name,
      role,
      pin,
      active:
        typeof obj.active === 'boolean'
          ? obj.active
          : typeof obj.isActive === 'boolean'
          ? obj.isActive
          : true,
      shiftLabel: String(obj.shiftLabel || obj.department || role),
      permissions,
    });
  });

  return result;
}

export async function exportFullKsbmBackup(params: {
  businessConfig: BusinessConfig;
  staffList: StaffProfile[];
  includeSensitiveCredentials: boolean;
}): Promise<MasterSettingsBackupPayload> {
  const { businessConfig, staffList, includeSensitiveCredentials } = params;
  const posSettings = await buildPosSettingsBackup({
    includeCredentials: includeSensitiveCredentials,
    businessConfig,
  });

  const safeStaff = includeSensitiveCredentials
    ? staffList
    : staffList.map((member) => ({
        ...member,
        pin: '0000',
      }));

  const payload: MasterSettingsBackupPayload = {
    format: MASTER_BACKUP_FORMAT_V1,
    version: 1,
    exportedAt: new Date().toISOString(),
    sourceApp: 'Kwik Stop Business Manager',
    businessConfig,
    staffProfiles: safeStaff,
    posSettings,
  };

  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerJsonDownload(payload, `ksbm-full-backup-${dateStamp}.json`);
  return payload;
}

export function parseMasterSettingsBackup(rawText: string): ParsedMasterBackupPreview {
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      valid: false,
      error: 'The selected file is not valid JSON. Please choose a valid .json backup file.',
      detectedFormatLabel: 'Invalid JSON',
      warnings: [],
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      valid: false,
      error: 'Unsupported backup structure. Expected a JSON object or array.',
      detectedFormatLabel: 'Unknown Structure',
      warnings: [],
    };
  }

  const warnings: string[] = [];
  let detectedFormatLabel = 'Settings Backup JSON';
  let exportedAt: string | undefined =
    typeof (parsed.exportedAt || parsed.exportDate) === 'string'
      ? parsed.exportedAt || parsed.exportDate
      : undefined;
  let sourceApp: string | undefined =
    typeof parsed.sourceApp === 'string' ? parsed.sourceApp : undefined;

  // 1. Extract BusinessConfig if present
  const businessConfig: Partial<BusinessConfig> | undefined =
    parsed.businessConfig && typeof parsed.businessConfig === 'object'
      ? parsed.businessConfig
      : undefined;

  // 2. Extract Staff list if present (`staffProfiles`, `staffList`, `staff`, or `users`)
  const rawStaffArray = Array.isArray(parsed.staffProfiles)
    ? parsed.staffProfiles
    : Array.isArray(parsed.staffList)
    ? parsed.staffList
    : Array.isArray(parsed.staff)
    ? parsed.staff
    : Array.isArray(parsed.users)
    ? parsed.users
    : undefined;

  const staffProfiles =
    rawStaffArray && rawStaffArray.length > 0
      ? normalizeImportedStaffList(rawStaffArray)
      : undefined;

  if (
    rawStaffArray &&
    staffProfiles &&
    !staffProfiles.some((m) => m.active && m.permissions.adminSettings)
  ) {
    warnings.push(
      'Imported staff list has no Store Admin account — your current active Admin account will automatically be kept so you are never locked out.'
    );
  }

  // 3. Extract POS settings / branches / Cloudflare tunnels
  let posSettings: PosSettingsBackupPayload | undefined;
  const posCandidate =
    parsed.posSettings && typeof parsed.posSettings === 'object'
      ? parsed.posSettings
      : parsed;

  const parsedPos = parsePosSettingsBackup(JSON.stringify(posCandidate));
  if (parsedPos.valid && parsedPos.payload) {
    posSettings = parsedPos.payload;
    if (!exportedAt && parsedPos.exportedAt) exportedAt = parsedPos.exportedAt;
    if (!sourceApp && parsedPos.sourceApp) sourceApp = parsedPos.sourceApp;
  }

  if (parsed.format === MASTER_BACKUP_FORMAT_V1) {
    detectedFormatLabel = 'KSBM Complete Backup (Staff + Business + Tunnels)';
  } else if (parsedPos.valid) {
    detectedFormatLabel = parsedPos.detectedFormatLabel;
  } else if (businessConfig || staffProfiles) {
    detectedFormatLabel = 'KSBM Store & Staff Backup';
  }

  const branchCount = posSettings?.stores.length || 0;
  const staffCount = staffProfiles?.length || 0;
  const hasBusinessConfig = Boolean(businessConfig);

  if (branchCount === 0 && staffCount === 0 && !hasBusinessConfig && !posSettings) {
    return {
      valid: false,
      error:
        'No recognizable store branches, tunnel settings, business config, or staff profiles were found in this JSON file.',
      detectedFormatLabel: 'Unrecognized JSON',
      warnings: [],
    };
  }

  const tunnelHostnames = (posSettings?.stores || [])
    .map((s) => s.cloudflared?.tunnelHostname)
    .filter((h): h is string => Boolean(h));

  const hasSensitiveCredentials = Boolean(
    (posSettings?.stores || []).some(
      (s) => Boolean(s.sql?.password) || Boolean(s.cloudflared?.tunnelToken)
    ) || (staffProfiles && staffProfiles.some((m) => m.pin !== '0000'))
  );

  if (parsedPos.warnings.length > 0) {
    warnings.push(...parsedPos.warnings);
  }

  return {
    valid: true,
    detectedFormatLabel,
    exportedAt,
    sourceApp,
    businessConfig,
    staffProfiles,
    posSettings,
    warnings: Array.from(new Set(warnings)),
    summary: {
      branchCount,
      branchNames: (posSettings?.stores || []).map((s) => `${s.name} (${s.code})`),
      tunnelHostnames,
      staffCount,
      staffNames: (staffProfiles || []).map((m) => `${m.name} (${m.role})`),
      hasBusinessConfig,
      supplierConfigCount: posSettings?.supplierConfigs
        ? Object.keys(posSettings.supplierConfigs).length
        : 0,
      departmentSettingsCount: posSettings?.departmentSettings
        ? Object.keys(posSettings.departmentSettings).length
        : 0,
      hasSensitiveCredentials,
    },
  };
}

export async function applyMasterSettingsBackup(
  preview: ParsedMasterBackupPreview,
  selection: MasterRestoreSelection,
  context: {
    businessConfig: BusinessConfig;
    importMasterStoreState: (payload: {
      businessConfig?: Partial<BusinessConfig> | null;
      staffProfiles?: unknown;
    }) => { businessConfig: BusinessConfig; staffList: StaffProfile[] };
    actorName?: string;
  }
): Promise<{ success: boolean; message: string; warnings: string[] }> {
  const warnings: string[] = [];
  let updatedBusiness: Partial<BusinessConfig> | undefined =
    selection.importBusinessAndIntegrations && preview.businessConfig
      ? { ...preview.businessConfig }
      : undefined;

  let currentWorkingConfig = context.businessConfig;

  // 1. Apply Master Business Config and/or Staff Directory first
  if (updatedBusiness || (selection.importStaffDirectory && preview.staffProfiles)) {
    const res = context.importMasterStoreState({
      businessConfig: updatedBusiness,
      staffProfiles:
        selection.importStaffDirectory && preview.staffProfiles
          ? preview.staffProfiles
          : undefined,
    });
    currentWorkingConfig = res.businessConfig;
  }

  // 2. Apply POS Branches, Cloudflare Tunnels, SQL & Module Settings
  let posRestoredCount = 0;
  if (selection.importBranchesAndTunnels && preview.posSettings) {
    const posRes = await restorePosSettingsBackup(preview.posSettings, {
      syncActiveStoreToKsbm: selection.syncActiveBranchSqlToMaster,
      syncStoreIdentityToKsbm: selection.syncActiveBranchIdentityToMaster,
      businessConfig: currentWorkingConfig,
      updateBusinessConfig: (nextCfg) => {
        context.importMasterStoreState({ businessConfig: nextCfg });
      },
      actorName: context.actorName || 'Settings Backup Import',
    });
    posRestoredCount = posRes.restoredStoresCount;
    warnings.push(...posRes.warnings);
  }

  const parts: string[] = [];
  if (posRestoredCount > 0) {
    parts.push(`${posRestoredCount} branch${posRestoredCount === 1 ? '' : 'es'} & tunnel configs`);
  }
  if (selection.importStaffDirectory && preview.staffProfiles?.length) {
    parts.push(`${preview.staffProfiles.length} staff profiles`);
  }
  if (selection.importBusinessAndIntegrations && preview.businessConfig) {
    parts.push('business profile & integrations');
  } else if (selection.syncActiveBranchSqlToMaster && posRestoredCount > 0) {
    parts.push('master POS tunnel/SQL config');
  }

  return {
    success: true,
    message:
      parts.length > 0
        ? `Imported ${parts.join(', ')} successfully.`
        : 'Backup import completed.',
    warnings,
  };
}
