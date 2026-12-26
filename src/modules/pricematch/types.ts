import type { PricematchSummary } from '../../types';

export type ProductType = 'Cigarettes' | 'Tobacco Pouch (RYO)' | 'Other';

export interface ProductItem {
  id: string;
  gtin: string;
  product_name: string;
  brand?: string;
  product_type?: ProductType;
  master_pack_size?: string;
  retail_barcode?: string;
  retail_code: string;
  trax_code: string;
  campbells_code: string;
  onedistribution_code: string;
  in_store: boolean;
  trax_price: number;
  campbells_price: number;
  onedistribution_price: number;
  price_updated_at?: string;
}

export interface MarkupTiers {
  tier1: number;
  tier2: number;
  tier3: number;
  round_tier1?: boolean;
  round_tier2?: boolean;
  round_tier3?: boolean;
}

export type CategoryFilter = 'all' | 'cigarettes' | 'ryo' | 'other';

export type ViewMode = 'table' | 'card';

export type ActiveSection = 'dashboard' | 'scrapes' | 'settings';

export interface ScrapeRunRecord {
  id: string;
  source: string;
  schedule_date: string | null;
  schedule_time: string | null;
  status: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  suppliers: Record<string, unknown>;
  message: string;
  workflow_url: string | null;
}

export interface ScrapeScheduleConfig {
  id: number;
  enabled: boolean;
  local_time: string;
  local_times: string[] | null;
  timezone: string;
  updated_at: string | null;
}

export type SptSyncMode = 'supabase' | 'local' | 'connecting' | 'error';

export interface SupplierRank {
  name: 'Trax' | 'Campbells' | 'One Distribution';
  code: string;
  price: number;
  rank: 'lowest' | 'middle' | 'highest';
}

export interface CalculatedProduct extends ProductItem {
  brand: string;
  product_type: ProductType;
  master_pack_size: string;
  highest_cost: number;
  lowest_cost: number;
  spread: number;
  spread_percent: number;
  cheapest_supplier: string;
  highest_supplier: string;
  retail_tier1: number;
  retail_tier2: number;
  retail_tier3: number;
  suppliers: SupplierRank[];
  category: 'Cigarettes' | 'RYO / Tobacco' | 'Other';
}

export type ScraperEngine =
  | 'Playwright (Stealth)'
  | 'Requests / HTTP Session'
  | 'Scrapy Headless'
  | 'Selenium Chrome';

export interface SupplierSelectorConfig {
  cardSelector: string;
  priceSelector: string;
  skuSelector: string;
  stockSelector?: string;
  paginationSelector?: string;
  ageGateSelector?: string;
}

export interface SupplierCredentialsConfig {
  accountNumber?: string;
  usernameEnvKey: string;
  passwordEnvKey: string;
  pinOrTokenKey?: string;
}

export interface SupplierSpecialHandling {
  ageGateBypass: boolean;
  stealthMode: boolean;
  sessionCookiesPersist: boolean;
  rateLimitDelayMs: number;
}

export interface SupplierTestResult {
  status: 'success' | 'failed' | 'warning';
  timestamp: string;
  latencyMs: number;
  itemsExtracted: number;
  message: string;
}

export interface SupplierConfig {
  id: string;
  name: string;
  codePrefix: string;
  portalUrl: string;
  loginUrl: string;
  status: 'active' | 'inactive' | 'testing' | 'maintenance';
  engine: ScraperEngine;
  schedule: string;
  credentials: SupplierCredentialsConfig;
  selectors: SupplierSelectorConfig;
  specialHandling: SupplierSpecialHandling;
  lastScraped?: string;
  lastTestResult?: SupplierTestResult;
}

export interface ScraperLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'success' | 'warn' | 'error' | 'auth' | 'extract';
  text: string;
  detail?: string;
}

export interface SupplierTestSimulation {
  supplierId: string;
  isRunning: boolean;
  logs: ScraperLogEntry[];
  result?: {
    success: boolean;
    latencyMs: number;
    itemsFound: number;
    statusCode: number;
    message: string;
    samplePayload?: Array<{
      gtin: string;
      sku: string;
      product_name: string;
      extracted_price: number;
      stock_status: string;
    }>;
  };
}

export type WholesalePermission =
  | 'wholesale.view'
  | 'wholesale.scrape'
  | 'wholesale.catalog.edit'
  | 'wholesale.catalog.delete'
  | 'wholesale.markups.edit'
  | 'wholesale.brands.manage'
  | 'wholesale.suppliers.manage'
  | 'wholesale.export';

export interface ResolvedWholesalePermissions {
  canView: boolean;
  canScrape: boolean;
  canEditCatalog: boolean;
  canDeleteCatalog: boolean;
  canEditMarkups: boolean;
  canManageBrands: boolean;
  canManageSuppliers: boolean;
  canExport: boolean;
}

export type WholesaleDashboardSummary = PricematchSummary;
