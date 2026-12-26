import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from '../../../shared/supabaseClient';
import { formatDateAU, formatTimeAU } from '../../../shared/formatters';
import type {
  MarkupTiers,
  ProductItem,
  ProductType,
  ScrapeRunRecord,
  ScrapeScheduleConfig,
  SupplierConfig,
} from '../types';

export const SPT_TABLES = {
  catalog: 'spt_master_catalog',
  prices: 'spt_daily_prices',
  settings: 'spt_app_settings',
  runs: 'spt_scrape_runs',
  schedule: 'spt_scrape_schedule',
} as const;

interface SptCatalogRow {
  gtin: string;
  product_name: string;
  retail_barcode: string | null;
  trex_code: string | null;
  campbells_code: string | null;
  onedistribution_code: string | null;
  brand: string | null;
  product_type: string | null;
  master_pack_size: string | null;
  retail_code: string | null;
  trax_code: string | null;
  in_store: boolean | null;
}

interface SptPriceRow {
  gtin: string;
  trax_price: number | string | null;
  campbells_price: number | string | null;
  onedistribution_price: number | string | null;
  updated_at: string | null;
}

interface SptSettingRow {
  key: string;
  value: string;
  updated_at: string | null;
}

export interface SptLoadedSettings {
  markupTiers?: MarkupTiers;
  customBrands?: string[];
  hiddenBrands?: string[];
  suppliers?: SupplierConfig[];
  tableColumns?: Record<string, boolean>;
  lastScrapedTime?: string;
  rawKeys: string[];
}

export interface SptBootstrapResult {
  configured: boolean;
  ok: boolean;
  products: ProductItem[];
  settings: SptLoadedSettings;
  scrapeRuns: ScrapeRunRecord[];
  scrapeSchedule: ScrapeScheduleConfig | null;
  lastScrapedDisplay: string | null;
  error?: string;
}

function normalizeProductType(raw?: string | null): ProductType | undefined {
  if (!raw || !raw.trim()) return undefined;
  const val = raw.trim().toLowerCase();
  if (val.includes('ryo') || val.includes('pouch') || val.includes('tobacco')) {
    return 'Tobacco Pouch (RYO)';
  }
  if (val.includes('cig')) {
    return 'Cigarettes';
  }
  if (val === 'other') {
    return 'Other';
  }
  return undefined;
}

function parseNumericPrice(val: number | string | null | undefined): number {
  if (val === null || val === undefined || val === '') return 0;
  const num = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function safeJsonParse<T>(raw: string | undefined | null): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function formatIsoTimestampForDisplay(iso?: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${formatDateAU(date)} ${formatTimeAU(date)}`;
}

export function isSptSupabaseConfigured(overrideUrl?: string): boolean {
  return isSupabaseConfigured(overrideUrl);
}

function mapCatalogAndPriceToProduct(cat: SptCatalogRow, price?: SptPriceRow): ProductItem {
  const gtin = String(cat.gtin || '').trim();
  const traxCode = (cat.trax_code || cat.trex_code || '').trim();
  const retailCode = (cat.retail_code || cat.retail_barcode || '').trim();

  return {
    id: gtin,
    gtin,
    product_name: String(cat.product_name || '').trim(),
    brand: cat.brand?.trim() ? cat.brand.trim().toUpperCase() : undefined,
    product_type: normalizeProductType(cat.product_type),
    master_pack_size: cat.master_pack_size?.trim() || undefined,
    retail_barcode: cat.retail_barcode?.trim() || undefined,
    retail_code: retailCode,
    trax_code: traxCode,
    campbells_code: (cat.campbells_code || '').trim(),
    onedistribution_code: (cat.onedistribution_code || '').trim(),
    in_store: cat.in_store !== false,
    trax_price: parseNumericPrice(price?.trax_price),
    campbells_price: parseNumericPrice(price?.campbells_price),
    onedistribution_price: parseNumericPrice(price?.onedistribution_price),
    price_updated_at: price?.updated_at || undefined,
  };
}

function mapProductToCatalogRow(product: ProductItem): SptCatalogRow {
  const gtin = String(product.gtin || product.id || '').trim();
  const traxCode = product.trax_code?.trim() || null;
  const retailCode = product.retail_code?.trim() || null;
  return {
    gtin,
    product_name: String(product.product_name || '').trim(),
    retail_barcode: product.retail_barcode?.trim() || retailCode,
    trex_code: traxCode,
    trax_code: traxCode,
    campbells_code: product.campbells_code?.trim() || null,
    onedistribution_code: product.onedistribution_code?.trim() || null,
    brand: product.brand?.trim() ? product.brand.trim().toUpperCase() : null,
    product_type: product.product_type || null,
    master_pack_size: product.master_pack_size?.trim() || null,
    retail_code: retailCode,
    in_store: product.in_store !== false,
  };
}

function mapProductToPriceRow(product: ProductItem, updatedAt?: string) {
  const gtin = String(product.gtin || product.id || '').trim();
  return {
    gtin,
    trax_price: Number(product.trax_price) > 0 ? Number(product.trax_price) : null,
    campbells_price: Number(product.campbells_price) > 0 ? Number(product.campbells_price) : null,
    onedistribution_price:
      Number(product.onedistribution_price) > 0 ? Number(product.onedistribution_price) : null,
    updated_at: updatedAt || product.price_updated_at || new Date().toISOString(),
  };
}

function parseSettingsRows(rows: SptSettingRow[]): SptLoadedSettings {
  const map = new Map<string, string>();
  const rawKeys: string[] = [];
  for (const row of rows) {
    if (!row?.key) continue;
    rawKeys.push(row.key);
    map.set(row.key, row.value);
  }

  const parsedTiers =
    safeJsonParse<MarkupTiers>(map.get('markup_tiers')) ||
    safeJsonParse<MarkupTiers>(map.get('spt_markup_tiers'));

  const parsedCustomBrands = safeJsonParse<string[]>(map.get('custom_brands'));
  const parsedHiddenBrands = safeJsonParse<string[]>(map.get('hidden_brands'));
  const parsedSuppliers = safeJsonParse<SupplierConfig[]>(map.get('suppliers'));
  const parsedTableColumns = safeJsonParse<Record<string, boolean>>(map.get('table_columns'));
  const lastScrapedRaw = map.get('last_scraped_time') || map.get('last_scraped');

  return {
    markupTiers: parsedTiers,
    customBrands: Array.isArray(parsedCustomBrands) ? parsedCustomBrands : undefined,
    hiddenBrands: Array.isArray(parsedHiddenBrands) ? parsedHiddenBrands : undefined,
    suppliers: Array.isArray(parsedSuppliers) && parsedSuppliers.length > 0 ? parsedSuppliers : undefined,
    tableColumns:
      parsedTableColumns && typeof parsedTableColumns === 'object' && !Array.isArray(parsedTableColumns)
        ? parsedTableColumns
        : undefined,
    lastScrapedTime: lastScrapedRaw || undefined,
    rawKeys,
  };
}

export async function fetchSptAllData(overrideUrl?: string): Promise<SptBootstrapResult> {
  const client = getSupabaseClient(overrideUrl);
  if (!client) {
    return {
      configured: false,
      ok: false,
      products: [],
      settings: { rawKeys: [] },
      scrapeRuns: [],
      scrapeSchedule: null,
      lastScrapedDisplay: null,
      error: 'Supabase environment variables (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) are not configured.',
    };
  }

  try {
    const [catalogRes, pricesRes, settingsRes, runsRes, scheduleRes] = await Promise.all([
      client.from(SPT_TABLES.catalog).select('*').order('product_name', { ascending: true }),
      client.from(SPT_TABLES.prices).select('*'),
      client.from(SPT_TABLES.settings).select('key, value, updated_at'),
      client
        .from(SPT_TABLES.runs)
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100),
      client.from(SPT_TABLES.schedule).select('*').order('id', { ascending: true }).limit(1),
    ]);

    if (catalogRes.error) {
      throw new Error(`Catalog load failed (${SPT_TABLES.catalog}): ${catalogRes.error.message}`);
    }
    if (pricesRes.error) {
      throw new Error(`Prices load failed (${SPT_TABLES.prices}): ${pricesRes.error.message}`);
    }

    const priceMap = new Map<string, SptPriceRow>();
    let latestPriceIso: string | null = null;
    for (const row of (pricesRes.data || []) as SptPriceRow[]) {
      const gtin = String(row.gtin || '').trim();
      if (!gtin) continue;
      priceMap.set(gtin, row);
      if (row.updated_at && (!latestPriceIso || row.updated_at > latestPriceIso)) {
        latestPriceIso = row.updated_at;
      }
    }

    const products = ((catalogRes.data || []) as SptCatalogRow[]).map((cat) =>
      mapCatalogAndPriceToProduct(cat, priceMap.get(String(cat.gtin || '').trim()))
    );

    const settings = settingsRes.error
      ? { rawKeys: [] }
      : parseSettingsRows((settingsRes.data || []) as SptSettingRow[]);

    const scrapeRuns: ScrapeRunRecord[] = runsRes.error
      ? []
      : ((runsRes.data || []) as ScrapeRunRecord[]).map((r) => ({
          id: String(r.id),
          source: String(r.source || 'manual'),
          schedule_date: r.schedule_date || null,
          schedule_time: r.schedule_time || null,
          status: String(r.status || 'unknown'),
          created_at: r.created_at,
          started_at: r.started_at || null,
          finished_at: r.finished_at || null,
          suppliers: r.suppliers && typeof r.suppliers === 'object' ? r.suppliers : {},
          message: String(r.message || ''),
          workflow_url: r.workflow_url || null,
        }));

    const scheduleRow =
      !scheduleRes.error && Array.isArray(scheduleRes.data) && scheduleRes.data.length > 0
        ? (scheduleRes.data[0] as ScrapeScheduleConfig)
        : null;

    const latestRunFinished =
      scrapeRuns.find((r) => r.finished_at && /success|complete|ok/i.test(r.status))?.finished_at ||
      scrapeRuns.find((r) => r.finished_at)?.finished_at ||
      null;

    const lastScrapedIso = latestPriceIso && latestRunFinished
      ? latestPriceIso > latestRunFinished
        ? latestPriceIso
        : latestRunFinished
      : latestPriceIso || latestRunFinished;

    const lastScrapedDisplay =
      formatIsoTimestampForDisplay(lastScrapedIso) || settings.lastScrapedTime || null;

    return {
      configured: true,
      ok: true,
      products,
      settings,
      scrapeRuns,
      scrapeSchedule: scheduleRow,
      lastScrapedDisplay,
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      products: [],
      settings: { rawKeys: [] },
      scrapeRuns: [],
      scrapeSchedule: null,
      lastScrapedDisplay: null,
      error: err instanceof Error ? err.message : 'Unable to connect to Supabase spt_* tables.',
    };
  }
}

export async function fetchSptScrapeRuns(
  limit = 100,
  overrideUrl?: string
): Promise<{ ok: boolean; runs: ScrapeRunRecord[]; error?: string }> {
  const client = getSupabaseClient(overrideUrl);
  if (!client) return { ok: false, runs: [], error: 'Supabase not configured' };

  const { data, error } = await client
    .from(SPT_TABLES.runs)
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) return { ok: false, runs: [], error: error.message };
  return {
    ok: true,
    runs: ((data || []) as ScrapeRunRecord[]).map((r) => ({
      ...r,
      id: String(r.id),
      suppliers: r.suppliers && typeof r.suppliers === 'object' ? r.suppliers : {},
      message: String(r.message || ''),
    })),
  };
}

export async function upsertSptProduct(
  product: ProductItem,
  overrideUrl?: string
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient(overrideUrl);
  if (!client) return { ok: false, error: 'Supabase not configured' };

  const gtin = String(product.gtin || product.id || '').trim();
  if (!gtin) return { ok: false, error: 'Product GTIN is required.' };

  const catalogRow = mapProductToCatalogRow({ ...product, gtin });
  const { error: catErr } = await client
    .from(SPT_TABLES.catalog)
    .upsert(catalogRow, { onConflict: 'gtin' });
  if (catErr) return { ok: false, error: catErr.message };

  const priceRow = mapProductToPriceRow({ ...product, gtin });
  const { error: priceErr } = await client
    .from(SPT_TABLES.prices)
    .upsert(priceRow, { onConflict: 'gtin' });
  if (priceErr) return { ok: false, error: priceErr.message };

  return { ok: true };
}

export async function upsertSptProductsBatch(
  products: ProductItem[],
  overrideUrl?: string
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient(overrideUrl);
  if (!client) return { ok: false, error: 'Supabase not configured' };
  if (products.length === 0) return { ok: true };

  const valid = products.filter((p) => String(p.gtin || p.id || '').trim().length > 0);
  if (valid.length === 0) return { ok: true };

  const catalogRows = valid.map(mapProductToCatalogRow);
  const { error: catErr } = await client
    .from(SPT_TABLES.catalog)
    .upsert(catalogRows, { onConflict: 'gtin' });
  if (catErr) return { ok: false, error: catErr.message };

  const nowIso = new Date().toISOString();
  const priceRows = valid.map((p) => mapProductToPriceRow(p, p.price_updated_at || nowIso));
  const { error: priceErr } = await client
    .from(SPT_TABLES.prices)
    .upsert(priceRows, { onConflict: 'gtin' });
  if (priceErr) return { ok: false, error: priceErr.message };

  return { ok: true };
}

export async function saveSptPricesBatch(
  products: ProductItem[],
  overrideUrl?: string
): Promise<{ ok: boolean; updatedAt?: string; error?: string }> {
  const client = getSupabaseClient(overrideUrl);
  if (!client) return { ok: false, error: 'Supabase not configured' };

  const nowIso = new Date().toISOString();
  const valid = products.filter((p) => String(p.gtin || p.id || '').trim().length > 0);
  if (valid.length === 0) return { ok: true, updatedAt: nowIso };

  const priceRows = valid.map((p) => mapProductToPriceRow(p, nowIso));
  const { error } = await client
    .from(SPT_TABLES.prices)
    .upsert(priceRows, { onConflict: 'gtin' });
  if (error) return { ok: false, error: error.message };

  return { ok: true, updatedAt: nowIso };
}

export async function deleteSptProduct(
  gtin: string,
  overrideUrl?: string
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient(overrideUrl);
  if (!client) return { ok: false, error: 'Supabase not configured' };

  const trimmed = String(gtin || '').trim();
  if (!trimmed) return { ok: false, error: 'Product GTIN is required.' };

  const { error } = await client.from(SPT_TABLES.catalog).delete().eq('gtin', trimmed);
  if (error) return { ok: false, error: error.message };

  return { ok: true };
}

export async function saveSptSetting(
  key: string,
  value: unknown,
  overrideUrl?: string
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient(overrideUrl);
  if (!client) return { ok: false, error: 'Supabase not configured' };

  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  const { error } = await client
    .from(SPT_TABLES.settings)
    .upsert(
      {
        key,
        value: serialized,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function saveSptScrapeSchedule(
  schedule: ScrapeScheduleConfig,
  overrideUrl?: string
): Promise<{ ok: boolean; schedule?: ScrapeScheduleConfig; error?: string }> {
  const client = getSupabaseClient(overrideUrl);
  if (!client) return { ok: false, error: 'Supabase not configured' };

  const updatedAt = new Date().toISOString();
  const payload = {
    id: schedule.id || 1,
    enabled: Boolean(schedule.enabled),
    local_time: schedule.local_time || '04:00:00',
    local_times:
      Array.isArray(schedule.local_times) && schedule.local_times.length > 0
        ? schedule.local_times
        : null,
    timezone: schedule.timezone || 'Australia/Brisbane',
    updated_at: updatedAt,
  };

  const { data, error } = await client
    .from(SPT_TABLES.schedule)
    .upsert(payload, { onConflict: 'id' })
    .select('*')
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, schedule: data as ScrapeScheduleConfig };
}

export function subscribeSptRealtime(
  onDataChange: () => void,
  overrideUrl?: string
): () => void {
  const client = getSupabaseClient(overrideUrl);
  if (!client) return () => {};

  let debounceTimer: number | null = null;
  const triggerDebounced = () => {
    if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      onDataChange();
    }, 500);
  };

  const channel: RealtimeChannel = client
    .channel(`spt-sync-${Math.random().toString(36).slice(2, 8)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: SPT_TABLES.catalog }, triggerDebounced)
    .on('postgres_changes', { event: '*', schema: 'public', table: SPT_TABLES.prices }, triggerDebounced)
    .on('postgres_changes', { event: '*', schema: 'public', table: SPT_TABLES.settings }, triggerDebounced)
    .on('postgres_changes', { event: '*', schema: 'public', table: SPT_TABLES.runs }, triggerDebounced)
    .on('postgres_changes', { event: '*', schema: 'public', table: SPT_TABLES.schedule }, triggerDebounced)
    .subscribe();

  return () => {
    if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    void client.removeChannel(channel);
  };
}
