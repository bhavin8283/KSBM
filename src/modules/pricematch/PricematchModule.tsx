import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Database,
  History,
  LayoutDashboard,
  RefreshCw,
  Settings,
  ShieldAlert,
  Store,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import type { AppTheme, BusinessConfig, PricematchSummary } from '../../types';
import { MainDashboard } from './components/MainDashboard';
import { ManualScrapeModal } from './components/ManualScrapeModal';
import { ScrapeHistoryPanel } from './components/ScrapeHistoryPanel';
import { SettingsDatabaseManager } from './components/SettingsDatabaseManager';
import type { ColumnVisibility } from './components/TableView';
import { INITIAL_PRODUCTS } from './constants/mockData';
import { INITIAL_SUPPLIERS } from './constants/mockSuppliers';
import {
  deleteSptProduct,
  fetchSptAllData,
  isSptSupabaseConfigured,
  saveSptPricesBatch,
  saveSptScrapeSchedule,
  saveSptSetting,
  SPT_TABLES,
  subscribeSptRealtime,
  upsertSptProductsBatch,
} from './services/sptSupabase';
import { ThemeProvider, type ThemeId } from './theme';
import type {
  ActiveSection,
  MarkupTiers,
  ProductItem,
  ScrapeRunRecord,
  ScrapeScheduleConfig,
  SptSyncMode,
  SupplierConfig,
} from './types';
import { resolveWholesalePermissions } from './utils/permissions';
import { calculateProductDetails, getBrand, mapConfigMarkupTiers } from './utils/pricing';
import {
  computeWholesaleDashboardSummary,
  DEFAULT_LAST_SCRAPED,
  getWholesaleDashboardSummary,
} from './utils/summaryMetrics';

export interface PricematchModuleProps {
  onBackToDashboard?: () => void;
  onSummaryChange?: (summary: PricematchSummary) => void;
  onOpenMasterSettings?: () => void;
}

export function getPricematchDashboardSummary(businessConfig?: BusinessConfig): PricematchSummary {
  return getWholesaleDashboardSummary(businessConfig);
}

function productSignature(p: ProductItem): string {
  return JSON.stringify({
    gtin: p.gtin,
    product_name: p.product_name,
    brand: p.brand || '',
    product_type: p.product_type || '',
    master_pack_size: p.master_pack_size || '',
    retail_barcode: p.retail_barcode || '',
    retail_code: p.retail_code || '',
    trax_code: p.trax_code || '',
    campbells_code: p.campbells_code || '',
    onedistribution_code: p.onedistribution_code || '',
    in_store: p.in_store,
    trax_price: Number(p.trax_price) || 0,
    campbells_price: Number(p.campbells_price) || 0,
    onedistribution_price: Number(p.onedistribution_price) || 0,
  });
}

const PricematchWorkspace: React.FC<PricematchModuleProps> = ({
  onBackToDashboard,
  onSummaryChange,
  onOpenMasterSettings,
}) => {
  const { currentUser } = useAuth();
  const { businessConfig } = useStore();

  const supabaseOverrideUrl = businessConfig.supabaseConfig?.url?.trim() || undefined;
  const currencySymbol = businessConfig.currencySymbol || '$';
  const highSpreadThreshold =
    businessConfig.pricematchConfig?.highSpreadAlertThreshold ?? 2.5;
  const configDefaultTiers = useMemo(
    () => mapConfigMarkupTiers(businessConfig),
    [businessConfig]
  );

  const perms = useMemo(
    () => resolveWholesalePermissions(currentUser),
    [currentUser]
  );

  const canOpenSettings =
    perms.canEditCatalog ||
    perms.canDeleteCatalog ||
    perms.canEditMarkups ||
    perms.canManageBrands ||
    perms.canManageSuppliers ||
    Boolean(currentUser?.permissions.adminSettings);

  const [products, setProducts] = useState<ProductItem[]>(() => {
    try {
      const saved = localStorage.getItem('kwik_stop_products');
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback to defaults
    }
    return INITIAL_PRODUCTS;
  });

  const [lastScrapedTime, setLastScrapedTime] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('kwik_stop_last_scraped');
      if (saved) return saved;
    } catch {
      // Ignore storage error
    }
    return DEFAULT_LAST_SCRAPED;
  });

  const [isScraperModalOpen, setIsScraperModalOpen] = useState(false);

  const [suppliers, setSuppliers] = useState<SupplierConfig[]>(() => {
    try {
      const saved = localStorage.getItem('kwik_stop_suppliers');
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback to defaults
    }
    return INITIAL_SUPPLIERS;
  });

  const [markupTiers, setMarkupTiers] = useState<MarkupTiers>(() => {
    try {
      const saved = localStorage.getItem('kwik_stop_tiers');
      if (saved) {
        return {
          ...configDefaultTiers,
          ...JSON.parse(saved),
        };
      }
    } catch {
      // Fallback to defaults
    }
    return configDefaultTiers;
  });

  const [activeSection, setActiveSection] = useState<ActiveSection>('dashboard');

  const [customBrands, setCustomBrands] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('kwik_stop_custom_brands');
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback
    }
    return [];
  });

  const [hiddenBrands, setHiddenBrands] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('kwik_stop_hidden_brands');
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback
    }
    return [];
  });

  const [tableColumns, setTableColumns] = useState<Partial<ColumnVisibility> | null>(() => {
    try {
      const saved = localStorage.getItem('kwik_stop_table_columns');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Partial<ColumnVisibility>;
        }
      }
    } catch {
      // Fallback to defaults
    }
    return null;
  });

  const [syncMode, setSyncMode] = useState<SptSyncMode>(() =>
    isSptSupabaseConfigured(supabaseOverrideUrl) ? 'connecting' : 'local'
  );
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isRefreshingCloud, setIsRefreshingCloud] = useState(false);
  const [scrapeRuns, setScrapeRuns] = useState<ScrapeRunRecord[]>([]);
  const [scrapeSchedule, setScrapeSchedule] = useState<ScrapeScheduleConfig | null>(null);
  const [writeNotice, setWriteNotice] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const reportWriteError = useCallback((label: string, err?: string) => {
    const msg = `${label} failed in Supabase (${err || 'unknown error'}). Kept locally for now.`;
    setWriteNotice(msg);
    setSyncError(msg);
  }, []);

  const loadFromSupabase = useCallback(
    async (silent = false) => {
      if (!isSptSupabaseConfigured(supabaseOverrideUrl)) {
        if (!isMountedRef.current) return;
        setSyncMode('local');
        setSyncError(null);
        return;
      }

      if (!silent) {
        setIsRefreshingCloud(true);
      }

      const result = await fetchSptAllData(supabaseOverrideUrl);
      if (!isMountedRef.current) return;

      if (!result.configured) {
        setSyncMode('local');
        setSyncError(null);
        setIsRefreshingCloud(false);
        return;
      }

      if (!result.ok) {
        setSyncMode('error');
        setSyncError(result.error || 'Failed to load spt_* tables from Supabase.');
        setIsRefreshingCloud(false);
        return;
      }

      setSyncMode('supabase');
      setSyncError(null);
      setWriteNotice(null);

      setProducts(result.products);
      try {
        localStorage.setItem('kwik_stop_products', JSON.stringify(result.products));
      } catch {
        // Ignore quota errors
      }

      if (result.settings.markupTiers) {
        const merged = { ...configDefaultTiers, ...result.settings.markupTiers };
        setMarkupTiers(merged);
        try {
          localStorage.setItem('kwik_stop_tiers', JSON.stringify(merged));
        } catch {
          // Ignore
        }
      }
      if (result.settings.customBrands) {
        setCustomBrands(result.settings.customBrands);
        try {
          localStorage.setItem('kwik_stop_custom_brands', JSON.stringify(result.settings.customBrands));
        } catch {
          // Ignore
        }
      }
      if (result.settings.hiddenBrands) {
        setHiddenBrands(result.settings.hiddenBrands);
        try {
          localStorage.setItem('kwik_stop_hidden_brands', JSON.stringify(result.settings.hiddenBrands));
        } catch {
          // Ignore
        }
      }
      if (result.settings.suppliers) {
        setSuppliers(result.settings.suppliers);
        try {
          localStorage.setItem('kwik_stop_suppliers', JSON.stringify(result.settings.suppliers));
        } catch {
          // Ignore
        }
      }
      if (result.settings.tableColumns) {
        const cloudCols = result.settings.tableColumns as Partial<ColumnVisibility>;
        setTableColumns(cloudCols);
        try {
          localStorage.setItem('kwik_stop_table_columns', JSON.stringify(cloudCols));
        } catch {
          // Ignore
        }
      }
      if (result.lastScrapedDisplay) {
        setLastScrapedTime(result.lastScrapedDisplay);
        try {
          localStorage.setItem('kwik_stop_last_scraped', result.lastScrapedDisplay);
        } catch {
          // Ignore
        }
      }

      setScrapeRuns(result.scrapeRuns);
      setScrapeSchedule(result.scrapeSchedule);
      setIsRefreshingCloud(false);
    },
    [supabaseOverrideUrl, configDefaultTiers]
  );

  useEffect(() => {
    void loadFromSupabase();
    if (!isSptSupabaseConfigured(supabaseOverrideUrl)) return;
    const unsubscribe = subscribeSptRealtime(() => {
      void loadFromSupabase(true);
    }, supabaseOverrideUrl);
    return unsubscribe;
  }, [loadFromSupabase, supabaseOverrideUrl]);

  useEffect(() => {
    if (syncMode === 'supabase') return;
    try {
      const saved = localStorage.getItem('kwik_stop_tiers');
      if (!saved) {
        setMarkupTiers(configDefaultTiers);
      }
    } catch {
      setMarkupTiers(configDefaultTiers);
    }
  }, [configDefaultTiers, syncMode]);

  useEffect(() => {
    const summary = computeWholesaleDashboardSummary({
      products,
      markupTiers,
      hiddenBrands,
      highSpreadThreshold,
      lastScrapedTime,
    });
    onSummaryChange?.(summary);
  }, [
    products,
    markupTiers,
    hiddenBrands,
    highSpreadThreshold,
    lastScrapedTime,
    onSummaryChange,
  ]);

  const calculatedProducts = useMemo(() => {
    return products.map((p) => calculateProductDetails(p, markupTiers));
  }, [products, markupTiers]);

  const activeStoreCount = useMemo(() => {
    return products.filter((p) => p.in_store).length;
  }, [products]);

  const registeredBrands = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      const b = p.brand && p.brand.trim() ? p.brand.trim().toUpperCase() : getBrand(p.product_name);
      if (b && b !== 'UNKNOWN') set.add(b);
    });
    customBrands.forEach((b) => {
      const trimmed = (b || '').trim().toUpperCase();
      if (trimmed && trimmed !== 'UNKNOWN') set.add(trimmed);
    });
    return Array.from(set).sort();
  }, [products, customBrands]);

  if (!currentUser) {
    return null;
  }

  const persistSettingToCloud = (key: string, value: unknown, label: string) => {
    if (syncMode !== 'supabase') return;
    void saveSptSetting(key, value, supabaseOverrideUrl).then((res) => {
      if (!res.ok) reportWriteError(label, res.error);
    });
  };

  const handleUpdateSupplier = (updated: SupplierConfig) => {
    if (!perms.canManageSuppliers) return;
    const next = suppliers.map((s) => (s.id === updated.id ? updated : s));
    setSuppliers(next);
    localStorage.setItem('kwik_stop_suppliers', JSON.stringify(next));
    persistSettingToCloud('suppliers', next, 'Saving suppliers');
  };

  const handleAddSupplier = (newSupplier: SupplierConfig) => {
    if (!perms.canManageSuppliers) return;
    const next = [...suppliers, newSupplier];
    setSuppliers(next);
    localStorage.setItem('kwik_stop_suppliers', JSON.stringify(next));
    persistSettingToCloud('suppliers', next, 'Adding supplier');
  };

  const handleDeleteSupplier = (supplierId: string) => {
    if (!perms.canManageSuppliers) return;
    const next = suppliers.filter((s) => s.id !== supplierId);
    setSuppliers(next);
    localStorage.setItem('kwik_stop_suppliers', JSON.stringify(next));
    persistSettingToCloud('suppliers', next, 'Deleting supplier');
  };

  const handleResetDefaultSuppliers = () => {
    if (!perms.canManageSuppliers) return;
    setSuppliers(INITIAL_SUPPLIERS);
    localStorage.removeItem('kwik_stop_suppliers');
    persistSettingToCloud('suppliers', INITIAL_SUPPLIERS, 'Resetting suppliers');
  };

  const handleToggleHideBrand = (brandToToggle: string) => {
    if (!perms.canManageBrands) return;
    const upper = brandToToggle.trim().toUpperCase();
    if (!upper) return;
    setHiddenBrands((prev) => {
      const next = prev.includes(upper) ? prev.filter((b) => b !== upper) : [...prev, upper];
      localStorage.setItem('kwik_stop_hidden_brands', JSON.stringify(next));
      persistSettingToCloud('hidden_brands', next, 'Updating hidden brands');
      return next;
    });
  };

  const handleAddBrand = (newBrand: string) => {
    if (!perms.canManageBrands) return;
    const brandUpper = newBrand.trim().toUpperCase();
    if (!brandUpper) return;
    if (!customBrands.includes(brandUpper)) {
      const nextCustom = [...customBrands, brandUpper];
      setCustomBrands(nextCustom);
      localStorage.setItem('kwik_stop_custom_brands', JSON.stringify(nextCustom));
      persistSettingToCloud('custom_brands', nextCustom, 'Adding brand');
    }
  };

  const handleRenameBrand = (oldBrand: string, newBrand: string) => {
    if (!perms.canManageBrands) return;
    const oldUpper = oldBrand.trim().toUpperCase();
    const newUpper = newBrand.trim().toUpperCase();
    if (!oldUpper || !newUpper || oldUpper === newUpper) return;

    const changedProducts: ProductItem[] = [];
    const updatedProducts = products.map((p) => {
      const currentBrand = p.brand && p.brand.trim() ? p.brand.trim().toUpperCase() : getBrand(p.product_name);
      if (currentBrand === oldUpper) {
        const nextItem = { ...p, brand: newUpper };
        changedProducts.push(nextItem);
        return nextItem;
      }
      return p;
    });
    setProducts(updatedProducts);
    localStorage.setItem('kwik_stop_products', JSON.stringify(updatedProducts));

    if (syncMode === 'supabase' && changedProducts.length > 0) {
      void upsertSptProductsBatch(changedProducts, supabaseOverrideUrl).then((res) => {
        if (!res.ok) reportWriteError('Renaming brand in catalog', res.error);
      });
    }

    const updatedCustom = customBrands.map((b) => (b === oldUpper ? newUpper : b));
    if (!updatedCustom.includes(newUpper)) updatedCustom.push(newUpper);
    const deduplicated = Array.from(new Set(updatedCustom));
    setCustomBrands(deduplicated);
    localStorage.setItem('kwik_stop_custom_brands', JSON.stringify(deduplicated));
    persistSettingToCloud('custom_brands', deduplicated, 'Updating custom brands');

    setHiddenBrands((prev) => {
      if (prev.includes(oldUpper)) {
        const next = Array.from(new Set(prev.map((b) => (b === oldUpper ? newUpper : b))));
        localStorage.setItem('kwik_stop_hidden_brands', JSON.stringify(next));
        persistSettingToCloud('hidden_brands', next, 'Updating hidden brands');
        return next;
      }
      return prev;
    });
  };

  const handleDeleteBrand = (brandToDelete: string) => {
    if (!perms.canManageBrands) return;
    const upper = brandToDelete.trim().toUpperCase();
    const nextCustom = customBrands.filter((b) => b !== upper);
    setCustomBrands(nextCustom);
    localStorage.setItem('kwik_stop_custom_brands', JSON.stringify(nextCustom));
    persistSettingToCloud('custom_brands', nextCustom, 'Removing custom brand');

    setHiddenBrands((prev) => {
      const next = prev.filter((b) => b !== upper);
      localStorage.setItem('kwik_stop_hidden_brands', JSON.stringify(next));
      persistSettingToCloud('hidden_brands', next, 'Updating hidden brands');
      return next;
    });
  };

  const handleSaveProducts = (updatedProducts: ProductItem[]) => {
    if (!perms.canEditCatalog && !perms.canDeleteCatalog) return;
    const prevByGtin = new Map<string, ProductItem>();
    products.forEach((p) => {
      const key = String(p.gtin || p.id || '').trim();
      if (key) prevByGtin.set(key, p);
    });

    const nextByGtin = new Map<string, ProductItem>();
    const toUpsert: ProductItem[] = [];
    updatedProducts.forEach((p) => {
      const key = String(p.gtin || p.id || '').trim();
      if (!key) return;
      nextByGtin.set(key, p);
      const prev = prevByGtin.get(key);
      if (!prev || productSignature(prev) !== productSignature(p)) {
        toUpsert.push(p);
      }
    });

    const toDelete: string[] = [];
    prevByGtin.forEach((_val, key) => {
      if (!nextByGtin.has(key)) toDelete.push(key);
    });

    setProducts(updatedProducts);
    localStorage.setItem('kwik_stop_products', JSON.stringify(updatedProducts));

    if (syncMode === 'supabase') {
      if (toUpsert.length > 0) {
        void upsertSptProductsBatch(toUpsert, supabaseOverrideUrl).then((res) => {
          if (!res.ok) reportWriteError('Saving catalog changes', res.error);
        });
      }
      toDelete.forEach((gtin) => {
        void deleteSptProduct(gtin, supabaseOverrideUrl).then((res) => {
          if (!res.ok) reportWriteError(`Deleting ${gtin}`, res.error);
        });
      });
    }
  };

  const handleUpdateMarkupTiers = (newTiers: MarkupTiers) => {
    if (!perms.canEditMarkups) return;
    setMarkupTiers(newTiers);
    localStorage.setItem('kwik_stop_tiers', JSON.stringify(newTiers));
    persistSettingToCloud('markup_tiers', newTiers, 'Saving markup tiers');
  };

  const handleTableColumnsChange = (next: ColumnVisibility) => {
    setTableColumns(next);
    try {
      localStorage.setItem('kwik_stop_table_columns', JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
    persistSettingToCloud('table_columns', next, 'Saving table columns');
  };

  const handleResetDefaults = () => {
    if (!perms.canEditCatalog || !perms.canDeleteCatalog) return;
    if (syncMode === 'supabase') {
      // Avoid overwriting live Supabase catalog with mock defaults
      void loadFromSupabase(false);
      return;
    }
    setProducts(INITIAL_PRODUCTS);
    setMarkupTiers(configDefaultTiers);
    setCustomBrands([]);
    localStorage.removeItem('kwik_stop_products');
    localStorage.removeItem('kwik_stop_tiers');
    localStorage.removeItem('kwik_stop_custom_brands');
  };

  const handleCompleteScrape = (updatedProducts: ProductItem[], scrapeTimestamp: string) => {
    if (!perms.canScrape) return;
    setProducts(updatedProducts);
    setLastScrapedTime(scrapeTimestamp);
    localStorage.setItem('kwik_stop_products', JSON.stringify(updatedProducts));
    localStorage.setItem('kwik_stop_last_scraped', scrapeTimestamp);

    if (syncMode === 'supabase') {
      void saveSptPricesBatch(updatedProducts, supabaseOverrideUrl).then((res) => {
        if (!res.ok) reportWriteError('Saving refreshed prices', res.error);
      });
      persistSettingToCloud('last_scraped_time', scrapeTimestamp, 'Updating last sync timestamp');
    }
  };

  const handleSaveSchedule = async (schedule: ScrapeScheduleConfig) => {
    if (syncMode !== 'supabase') {
      return { ok: false, error: 'Connect Supabase first to update the scrape schedule.' };
    }
    const res = await saveSptScrapeSchedule(schedule, supabaseOverrideUrl);
    if (res.ok && res.schedule) {
      setScrapeSchedule(res.schedule);
    }
    return { ok: res.ok, error: res.error };
  };

  if (!perms.canView) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-8 text-center max-w-lg mx-auto my-8">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-700 mb-3">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h3 className="text-base font-bold text-slate-900">Smoke Price Tracker Access Restricted</h3>
        <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
          Your KSBM profile ({currentUser.name} &bull; {currentUser.role}) does not currently have Smoke Price Tracker permission enabled. Contact your Master Admin to enable access.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-5 text-slate-800 antialiased" id="ksbm-wholesale-module">
      {/* KSBM Module Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Smoke Price Tracker
          </h2>
          <p className="text-sm text-slate-600">
            {businessConfig.storeName} — {businessConfig.address} · Operator:{' '}
            <span className="font-semibold text-slate-900">{currentUser.name}</span> ({currentUser.role})
          </p>
        </div>

        {onBackToDashboard && (
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to Overview</span>
          </button>
        )}
      </div>

      {/* Compact Module-Scoped Action & View Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            id="module-tab-dashboard"
            onClick={() => setActiveSection('dashboard')}
            className={`inline-flex items-center space-x-2 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              activeSection === 'dashboard'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
            <span>Price Match Dashboard</span>
            <span
              className={`ml-0.5 rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                activeSection === 'dashboard'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 text-slate-600 border border-slate-200'
              }`}
            >
              {activeStoreCount}
            </span>
          </button>

          <button
            type="button"
            id="module-tab-scrapes"
            onClick={() => setActiveSection('scrapes')}
            className={`inline-flex items-center space-x-2 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              activeSection === 'scrapes'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>Scrape Runs &amp; Schedule</span>
            <span
              className={`ml-0.5 rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                activeSection === 'scrapes'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 text-slate-600 border border-slate-200'
              }`}
            >
              {scrapeRuns.length}
            </span>
          </button>

          {canOpenSettings && (
            <button
              type="button"
              id="module-tab-settings"
              onClick={() => setActiveSection('settings')}
              className={`inline-flex items-center space-x-2 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                activeSection === 'settings'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
              <span>Catalog, Markups &amp; Settings</span>
              <span
                className={`ml-0.5 rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                  activeSection === 'settings'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                }`}
              >
                {products.length}
              </span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Live Supabase spt_* Data Source Badge */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold ${
              syncMode === 'supabase'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : syncMode === 'connecting'
                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                  : syncMode === 'error'
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
            title={
              syncMode === 'supabase'
                ? `Connected to isolated Supabase tables (${Object.values(SPT_TABLES).join(', ')})`
                : syncError || 'Using browser localStorage fallback until VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are configured.'
            }
          >
            <Database className="h-3 w-3" />
            <span>
              {syncMode === 'supabase'
                ? 'Supabase · spt_*'
                : syncMode === 'connecting'
                  ? 'Connecting...'
                  : syncMode === 'error'
                    ? 'Supabase Error'
                    : 'Local Mode'}
            </span>
          </span>

          {isSptSupabaseConfigured(supabaseOverrideUrl) && (
            <button
              type="button"
              onClick={() => void loadFromSupabase(false)}
              disabled={isRefreshingCloud}
              className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white hover:bg-slate-50 p-1.5 text-slate-600 disabled:opacity-50 transition cursor-pointer"
              title="Refresh data from Supabase spt_* tables"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingCloud ? 'animate-spin' : ''}`} />
            </button>
          )}

          {businessConfig.storeName && (
            <span className="hidden xl:inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
              <Store className="h-3 w-3 text-slate-500" />
              <span>{businessConfig.storeName}</span>
            </span>
          )}

          <div
            className="hidden md:flex items-center space-x-1.5 rounded-full border border-emerald-200/90 bg-emerald-50/70 px-2.5 py-1 text-[11px] text-emerald-800"
            title="Last wholesale price update timestamp"
          >
            <span className="relative flex h-2 w-2">
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600"></span>
            </span>
            <span className="text-emerald-700/80 font-medium">Last Sync:</span>
            <span className="font-bold text-emerald-950 font-mono">{lastScrapedTime}</span>
          </div>

          {perms.canScrape && (
            <button
              type="button"
              id="module-manual-scrape-btn"
              onClick={() => setIsScraperModalOpen(true)}
              className="inline-flex items-center space-x-1.5 rounded-lg border border-emerald-600 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Manual Scrape</span>
            </button>
          )}
        </div>
      </div>

      {/* Honest Supabase Connectivity / Write Error Notice */}
      {(syncMode === 'error' || writeNotice) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{writeNotice || syncError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadFromSupabase(false)}
            className="rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-bold text-rose-800 hover:bg-rose-100 transition cursor-pointer"
          >
            Retry Sync
          </button>
        </div>
      )}

      {syncMode === 'local' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <Database className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              <strong>Local Mode:</strong> Set <code className="font-mono bg-amber-100 px-1 rounded">VITE_SUPABASE_URL</code> and{' '}
              <code className="font-mono bg-amber-100 px-1 rounded">VITE_SUPABASE_ANON_KEY</code> in AI Studio{' '}
              <strong>Settings → Secrets</strong> to load live data from your isolated{' '}
              <code className="font-mono bg-amber-100 px-1 rounded">spt_*</code> Supabase tables.
            </span>
          </div>
        </div>
      )}

      {/* Main Module Workspace */}
      {activeSection === 'scrapes' ? (
        <ScrapeHistoryPanel
          syncMode={syncMode}
          syncError={syncError}
          scrapeRuns={scrapeRuns}
          scrapeSchedule={scrapeSchedule}
          isRefreshing={isRefreshingCloud}
          onRefresh={() => void loadFromSupabase(false)}
          canEditSchedule={perms.canScrape || perms.canManageSuppliers}
          onSaveSchedule={handleSaveSchedule}
        />
      ) : activeSection === 'dashboard' || !canOpenSettings ? (
        <MainDashboard
          products={calculatedProducts}
          markupTiers={markupTiers}
          onNavigateToSettings={canOpenSettings ? () => setActiveSection('settings') : undefined}
          lastScrapedTime={lastScrapedTime}
          onOpenManualScrape={perms.canScrape ? () => setIsScraperModalOpen(true) : undefined}
          hiddenBrands={hiddenBrands}
          canScrape={perms.canScrape}
          canExport={perms.canExport}
          canAccessSettings={canOpenSettings}
          currencySymbol={currencySymbol}
          highSpreadThreshold={highSpreadThreshold}
          businessConfig={businessConfig}
          operatorName={currentUser.name}
          savedTableColumns={tableColumns}
          onTableColumnsChange={handleTableColumnsChange}
        />
      ) : (
        <SettingsDatabaseManager
          products={products}
          markupTiers={markupTiers}
          registeredBrands={registeredBrands}
          suppliers={suppliers}
          onUpdateMarkupTiers={handleUpdateMarkupTiers}
          onSaveProducts={handleSaveProducts}
          onResetDefaults={handleResetDefaults}
          onAddBrand={handleAddBrand}
          onRenameBrand={handleRenameBrand}
          onDeleteBrand={handleDeleteBrand}
          onUpdateSupplier={handleUpdateSupplier}
          onAddSupplier={handleAddSupplier}
          onDeleteSupplier={handleDeleteSupplier}
          onResetDefaultSuppliers={handleResetDefaultSuppliers}
          lastScrapedTime={lastScrapedTime}
          onOpenManualScrape={perms.canScrape ? () => setIsScraperModalOpen(true) : undefined}
          hiddenBrands={hiddenBrands}
          onToggleHideBrand={handleToggleHideBrand}
          canEditMarkups={perms.canEditMarkups}
          canManageBrands={perms.canManageBrands}
          canManageSuppliers={perms.canManageSuppliers}
          canEditCatalog={perms.canEditCatalog}
          canDeleteCatalog={perms.canDeleteCatalog}
          canScrape={perms.canScrape}
          currencySymbol={currencySymbol}
          businessConfig={businessConfig}
          onOpenMasterSettings={onOpenMasterSettings}
          canOpenMasterSettings={Boolean(currentUser?.permissions.adminSettings)}
          syncMode={syncMode}
          syncError={syncError}
        />
      )}

      {perms.canScrape && (
        <ManualScrapeModal
          isOpen={isScraperModalOpen}
          onClose={() => setIsScraperModalOpen(false)}
          suppliers={suppliers}
          products={products}
          onCompleteScrape={handleCompleteScrape}
          currencySymbol={currencySymbol}
        />
      )}
    </div>
  );
};

function mapAppThemeToWholesaleTheme(appTheme?: AppTheme): ThemeId {
  switch (appTheme) {
    case 'blue':
      return 'navy';
    case 'emerald':
      return 'emerald';
    case 'amber':
      return 'warm';
    case 'midnight':
    case 'slate':
    default:
      return 'slate';
  }
}

export function PricematchModule(props: PricematchModuleProps) {
  const { businessConfig } = useStore();
  const mappedTheme = mapAppThemeToWholesaleTheme(businessConfig.theme);
  return (
    <ThemeProvider defaultThemeId={mappedTheme}>
      <PricematchWorkspace {...props} />
    </ThemeProvider>
  );
}
