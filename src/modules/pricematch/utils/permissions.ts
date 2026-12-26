import type { StaffProfile } from '../../../types';
import type { ResolvedWholesalePermissions, WholesalePermission } from '../types';

export function resolveWholesalePermissions(
  user: StaffProfile | null | undefined
): ResolvedWholesalePermissions {
  if (!user) {
    return {
      canView: false,
      canScrape: false,
      canEditCatalog: false,
      canDeleteCatalog: false,
      canEditMarkups: false,
      canManageBrands: false,
      canManageSuppliers: false,
      canExport: false,
    };
  }

  const p = user.permissions.pricematch;
  return {
    canView: Boolean(p.access),
    canScrape: Boolean(p.access && p.canScrape),
    canEditCatalog: Boolean(p.access && p.canEditPrices),
    canDeleteCatalog: Boolean(p.access && p.canDeleteCatalog),
    canEditMarkups: Boolean(p.access && p.canEditMarkups),
    canManageBrands: Boolean(p.access && p.canManageBrands),
    canManageSuppliers: Boolean(p.access && p.canManageSuppliers),
    canExport: Boolean(p.access && p.canExport),
  };
}

export function hasWholesalePermission(
  user: StaffProfile | null | undefined,
  permission: WholesalePermission
): boolean {
  const resolved = resolveWholesalePermissions(user);
  switch (permission) {
    case 'wholesale.view':
      return resolved.canView;
    case 'wholesale.scrape':
      return resolved.canScrape;
    case 'wholesale.catalog.edit':
      return resolved.canEditCatalog;
    case 'wholesale.catalog.delete':
      return resolved.canDeleteCatalog;
    case 'wholesale.markups.edit':
      return resolved.canEditMarkups;
    case 'wholesale.brands.manage':
      return resolved.canManageBrands;
    case 'wholesale.suppliers.manage':
      return resolved.canManageSuppliers;
    case 'wholesale.export':
      return resolved.canExport;
  }
}
