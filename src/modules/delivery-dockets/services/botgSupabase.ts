import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  getSupabaseClient,
  isSupabaseConfigured,
  KSBM_STORE_SYNC_ID,
} from '../../../shared/supabaseClient';
import {
  readKsbmModuleRecord,
  registerModuleSync,
  writeKsbmModuleRecord,
} from '../../../shared/supabaseSync';
import type { DeliveryDocketSummary } from '../../../types';
import type {
  BotgCustomer,
  BotgDocket,
  BotgProduct,
  BotgSettings,
  DocketLineItem,
} from '../types';
import { BOTG_TIMEZONE, computeDeliveryDocketSummary } from '../utils/docketFormatters';

const STORAGE_KEYS = {
  SETTINGS: 'botg_settings_v1',
  CUSTOMERS: 'botg_customers_v1',
  PRODUCTS: 'botg_products_v1',
  DOCKETS: 'botg_dockets_v1',
} as const;

const BROADCAST_CHANNEL_NAME = 'botg_local_realtime_v1';
export const BOTG_DOCKETS_CHANGED_EVENT = 'ksbm-botg-dockets-changed';

export const DEFAULT_BOTG_SETTINGS: BotgSettings = {
  id: 'default',
  business_name: 'Boba On The Go',
  address: '',
  phone: '',
  email: '',
  account_email: '',
  logo_url: null,
  email_webhook_url: '',
  email_webhook_secret: '',
};

export function isBotgSupabaseConfigured(supabaseOverrideUrl?: string): boolean {
  return isSupabaseConfigured(supabaseOverrideUrl);
}

function emitDocketsChangedEvent(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(BOTG_DOCKETS_CHANGED_EVENT));
}

function safeReadLocal<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function safeWriteLocal<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function postLocalBroadcast(type: string, payload?: unknown): void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    ch.postMessage({ type, payload, at: Date.now() });
    ch.close();
  } catch {
    // Ignore broadcast errors
  }
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `botg-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeItems(raw: unknown): DocketLineItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const rawQty = Math.trunc(Number(obj.quantity));
    const lineType = obj.lineType === 'sor' || rawQty < 0 ? 'sor' : 'supplied';
    const absQty = Number.isFinite(rawQty) && rawQty !== 0 ? Math.abs(rawQty) : 1;
    const quantity = lineType === 'sor' ? -absQty : absQty;
    const rawReason = typeof obj.sorReason === 'string' ? obj.sorReason : '';
    const sorReason =
      lineType === 'sor' &&
      (rawReason === 'Expired' || rawReason === 'Damaged' || rawReason === 'Other')
        ? rawReason
        : undefined;

    return {
      id: typeof obj.id === 'string' && obj.id ? obj.id : `item-${idx}-${Date.now()}`,
      product_id: typeof obj.product_id === 'string' ? obj.product_id : '',
      product_name: typeof obj.product_name === 'string' ? obj.product_name : '',
      unit: typeof obj.unit === 'string' && obj.unit ? obj.unit : 'Cup',
      quantity,
      lineType,
      sorReason,
    };
  });
}

export function normalizeDocketRow(raw: Record<string, unknown>): BotgDocket {
  const items = normalizeItems(raw.items);
  const computedTotal = items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
  return {
    id: String(raw.id || generateId()),
    docket_number: String(raw.docket_number || 'BOTG-1001'),
    status: raw.status === 'delivered' ? 'delivered' : 'draft',
    docket_date: String(raw.docket_date || ''),
    docket_time: String(raw.docket_time || ''),
    customer_id: raw.customer_id ? String(raw.customer_id) : null,
    customer_account_number: String(raw.customer_account_number || ''),
    customer_name: String(raw.customer_name || ''),
    customer_address: String(raw.customer_address || ''),
    customer_phone: String(raw.customer_phone || ''),
    customer_email: String(raw.customer_email || ''),
    items,
    total_quantity:
      typeof raw.total_quantity === 'number' && Number.isFinite(raw.total_quantity)
        ? raw.total_quantity
        : computedTotal,
    receiver_name: String(raw.receiver_name || ''),
    signature_data_url: String(raw.signature_data_url || ''),
    delivered_at: raw.delivered_at ? String(raw.delivered_at) : null,
    created_at: raw.created_at ? String(raw.created_at) : undefined,
    updated_at: raw.updated_at ? String(raw.updated_at) : undefined,
  };
}

export function loadLocalBotgDockets(): BotgDocket[] {
  return safeReadLocal<BotgDocket[]>(STORAGE_KEYS.DOCKETS, []).map((d) =>
    normalizeDocketRow(d as unknown as Record<string, unknown>)
  );
}

export function getDeliveryDocketsDashboardSummary(
  timeZone: string = BOTG_TIMEZONE
): DeliveryDocketSummary {
  return computeDeliveryDocketSummary(loadLocalBotgDockets(), timeZone);
}

export interface BotgCloudBundle {
  settings: BotgSettings;
  customers: BotgCustomer[];
  products: BotgProduct[];
  dockets: BotgDocket[];
}

function readLocalBundle(): BotgCloudBundle {
  return {
    settings: {
      ...DEFAULT_BOTG_SETTINGS,
      ...safeReadLocal<Partial<BotgSettings>>(STORAGE_KEYS.SETTINGS, {}),
    },
    customers: safeReadLocal<BotgCustomer[]>(STORAGE_KEYS.CUSTOMERS, []),
    products: safeReadLocal<BotgProduct[]>(STORAGE_KEYS.PRODUCTS, []),
    dockets: loadLocalBotgDockets(),
  };
}

function applyRemoteBundle(remote: Partial<BotgCloudBundle>): BotgCloudBundle {
  const current = readLocalBundle();
  const settings: BotgSettings =
    remote.settings && typeof remote.settings === 'object'
      ? { ...DEFAULT_BOTG_SETTINGS, ...remote.settings, id: 'default' }
      : current.settings;
  const customers = Array.isArray(remote.customers)
    ? [...remote.customers].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    : current.customers;
  const products = Array.isArray(remote.products)
    ? [...remote.products].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    : current.products;
  const dockets = Array.isArray(remote.dockets)
    ? remote.dockets.map((d) => normalizeDocketRow(d as unknown as Record<string, unknown>))
    : current.dockets;

  safeWriteLocal(STORAGE_KEYS.SETTINGS, settings);
  safeWriteLocal(STORAGE_KEYS.CUSTOMERS, customers);
  safeWriteLocal(STORAGE_KEYS.PRODUCTS, products);
  safeWriteLocal(STORAGE_KEYS.DOCKETS, dockets);
  emitDocketsChangedEvent();

  return { settings, customers, products, dockets };
}

registerModuleSync<BotgCloudBundle>('botg_dockets', readLocalBundle, (payload) => {
  if (payload && typeof payload === 'object') {
    applyRemoteBundle(payload);
  }
});

async function syncLocalBundleToFallback(supabaseOverrideUrl?: string): Promise<boolean> {
  return writeKsbmModuleRecord('botg_dockets', readLocalBundle(), 'BOTG Sync', supabaseOverrideUrl);
}

export async function fetchDeliveryDocketsDashboardSummary(
  supabaseOverrideUrl?: string,
  timeZone: string = BOTG_TIMEZONE
): Promise<DeliveryDocketSummary> {
  const client = getSupabaseClient(supabaseOverrideUrl);
  if (!client) {
    return getDeliveryDocketsDashboardSummary(timeZone);
  }
  try {
    const { data, error } = await client
      .from('botg_dockets')
      .select('id, docket_number, status, docket_date, docket_time, total_quantity, items');
    if (!error && data) {
      const normalized = (data as Record<string, unknown>[]).map(normalizeDocketRow);
      return computeDeliveryDocketSummary(normalized, timeZone);
    }

    if (error && isMissingRelationError(error)) {
      const fallback = await readKsbmModuleRecord<Partial<BotgCloudBundle>>(
        'botg_dockets',
        supabaseOverrideUrl
      );
      if (fallback.ok && fallback.data && Array.isArray(fallback.data.dockets)) {
        const applied = applyRemoteBundle(fallback.data);
        return computeDeliveryDocketSummary(applied.dockets, timeZone);
      }
    }

    return getDeliveryDocketsDashboardSummary(timeZone);
  } catch {
    return getDeliveryDocketsDashboardSummary(timeZone);
  }
}

export interface InitialBotgData {
  settings: BotgSettings;
  customers: BotgCustomer[];
  products: BotgProduct[];
  dockets: BotgDocket[];
  mode: 'supabase' | 'local';
  schemaMissing: boolean;
  errorMessage?: string;
}

function isMissingRelationError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  const msg = (e.message || '').toLowerCase();
  return (
    e.code === '42P01' ||
    e.code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table')
  );
}

export async function fetchAllBotgData(
  supabaseOverrideUrl?: string
): Promise<InitialBotgData> {
  const localFallback: InitialBotgData = {
    settings: {
      ...DEFAULT_BOTG_SETTINGS,
      ...safeReadLocal<Partial<BotgSettings>>(STORAGE_KEYS.SETTINGS, {}),
    },
    customers: safeReadLocal<BotgCustomer[]>(STORAGE_KEYS.CUSTOMERS, []),
    products: safeReadLocal<BotgProduct[]>(STORAGE_KEYS.PRODUCTS, []),
    dockets: loadLocalBotgDockets(),
    mode: 'local',
    schemaMissing: false,
  };

  const client = getSupabaseClient(supabaseOverrideUrl);
  if (!client) {
    return localFallback;
  }

  try {
    const [settingsRes, customersRes, productsRes, docketsRes] = await Promise.all([
      client.from('botg_settings').select('*').eq('id', 'default').maybeSingle(),
      client.from('botg_customers').select('*').order('name', { ascending: true }),
      client.from('botg_products').select('*').order('name', { ascending: true }),
      client.from('botg_dockets').select('*').order('updated_at', { ascending: false }),
    ]);

    const firstError =
      settingsRes.error || customersRes.error || productsRes.error || docketsRes.error;

    if (firstError) {
      const missingBotgTables = isMissingRelationError(firstError);
      if (missingBotgTables) {
        const fallbackRes = await readKsbmModuleRecord<Partial<BotgCloudBundle>>(
          'botg_dockets',
          supabaseOverrideUrl
        );
        if (fallbackRes.ok) {
          if (fallbackRes.data) {
            const applied = applyRemoteBundle(fallbackRes.data);
            return {
              ...applied,
              mode: 'supabase',
              schemaMissing: true,
            };
          }
          await syncLocalBundleToFallback(supabaseOverrideUrl);
          return {
            ...localFallback,
            mode: 'supabase',
            schemaMissing: true,
          };
        }
      }

      return {
        ...localFallback,
        schemaMissing: missingBotgTables,
        errorMessage: firstError.message,
      };
    }

    const settings: BotgSettings = settingsRes.data
      ? {
          id: 'default',
          business_name: settingsRes.data.business_name || 'Boba On The Go',
          address: settingsRes.data.address || '',
          phone: settingsRes.data.phone || '',
          email: settingsRes.data.email || '',
          account_email: settingsRes.data.account_email || '',
          logo_url: settingsRes.data.logo_url || null,
          email_webhook_url: settingsRes.data.email_webhook_url || '',
          email_webhook_secret: settingsRes.data.email_webhook_secret || '',
          updated_at: settingsRes.data.updated_at,
        }
      : DEFAULT_BOTG_SETTINGS;

    const customers = (customersRes.data || []) as BotgCustomer[];
    const products = (productsRes.data || []) as BotgProduct[];
    const dockets = ((docketsRes.data || []) as Record<string, unknown>[]).map(
      normalizeDocketRow
    );

    safeWriteLocal(STORAGE_KEYS.SETTINGS, settings);
    safeWriteLocal(STORAGE_KEYS.CUSTOMERS, customers);
    safeWriteLocal(STORAGE_KEYS.PRODUCTS, products);
    safeWriteLocal(STORAGE_KEYS.DOCKETS, dockets);

    return {
      settings,
      customers,
      products,
      dockets,
      mode: 'supabase',
      schemaMissing: false,
    };
  } catch (err) {
    return {
      ...localFallback,
      errorMessage: err instanceof Error ? err.message : 'Unable to connect to Supabase',
    };
  }
}

export async function getNextBotgDocketNumber(
  existingDockets: BotgDocket[],
  supabaseOverrideUrl?: string
): Promise<string> {
  const client = getSupabaseClient(supabaseOverrideUrl);
  if (client) {
    try {
      const { data, error } = await client.rpc('get_next_botg_docket_number');
      if (!error && typeof data === 'string' && data.trim()) {
        return data.trim();
      }
    } catch {
      // Fallback to local sequential numbering if offline or RPC missing
    }
  }

  let maxNum = 1000;
  for (const docket of existingDockets) {
    const m = /^BOTG-(\d+)$/i.exec(docket.docket_number.trim());
    if (m) {
      const parsed = Number(m[1]);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return `BOTG-${maxNum + 1}`;
}

export async function saveBotgSettings(
  settings: BotgSettings,
  supabaseOverrideUrl?: string
): Promise<{ data: BotgSettings; synced: boolean; error?: string }> {
  const payload: BotgSettings = {
    ...settings,
    id: 'default',
    business_name: settings.business_name.trim() || 'Boba On The Go',
    email: (settings.email || '').trim(),
    account_email: (settings.account_email || '').trim(),
    email_webhook_url: (settings.email_webhook_url || '').trim(),
    email_webhook_secret: (settings.email_webhook_secret || '').trim(),
    updated_at: new Date().toISOString(),
  };

  safeWriteLocal(STORAGE_KEYS.SETTINGS, payload);
  postLocalBroadcast('settings', payload);

  const client = getSupabaseClient(supabaseOverrideUrl);
  if (!client) {
    return { data: payload, synced: false };
  }

  let { data, error } = await client
    .from('botg_settings')
    .upsert(payload, { onConflict: 'id' })
    .select()
    .single();

  if (
    error &&
    (error.message.includes('email_webhook_url') ||
      error.message.includes('email_webhook_secret'))
  ) {
    const { email_webhook_url: _u, email_webhook_secret: _s, ...legacyPayload } = payload;
    const retry = await client
      .from('botg_settings')
      .upsert(legacyPayload, { onConflict: 'id' })
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    if (isMissingRelationError(error)) {
      const synced = await syncLocalBundleToFallback(supabaseOverrideUrl);
      return {
        data: payload,
        synced,
        ...(synced ? {} : { error: error.message }),
      };
    }
    return { data: payload, synced: false, error: error.message };
  }
  const saved: BotgSettings = {
    ...payload,
    ...(data as Partial<BotgSettings>),
  };
  safeWriteLocal(STORAGE_KEYS.SETTINGS, saved);
  return { data: saved, synced: true };
}

function readAndCompressLogo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 640;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(typeof reader.result === 'string' ? reader.result : '');
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Could not decode selected logo image.'));
      if (typeof reader.result === 'string') {
        img.src = reader.result;
      } else {
        reject(new Error('Invalid file data'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read logo file.'));
    reader.readAsDataURL(file);
  });
}

export async function uploadBotgLogo(
  file: File,
  supabaseOverrideUrl?: string
): Promise<{ url: string; fromStorage: boolean; warning?: string }> {
  const client = getSupabaseClient(supabaseOverrideUrl);
  if (client) {
    const ext = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
    const path = `logos/boba-logo-${Date.now()}.${ext}`;
    try {
      const { error } = await client.storage.from('botg-assets').upload(path, file, {
        upsert: true,
        contentType: file.type || 'image/png',
      });
      if (!error) {
        const { data: pub } = client.storage.from('botg-assets').getPublicUrl(path);
        if (pub?.publicUrl) {
          return { url: pub.publicUrl, fromStorage: true };
        }
      } else {
        const fallbackUrl = await readAndCompressLogo(file);
        return {
          url: fallbackUrl,
          fromStorage: false,
          warning: `Supabase Storage bucket 'botg-assets' upload returned "${error.message}". Using embedded logo fallback.`,
        };
      }
    } catch {
      // Fallback below
    }
  }

  const dataUrl = await readAndCompressLogo(file);
  return {
    url: dataUrl,
    fromStorage: false,
    warning: !client
      ? 'Supabase is not configured — logo saved locally in browser.'
      : undefined,
  };
}

export async function upsertBotgCustomer(
  customerInput: Omit<BotgCustomer, 'id'> & { id?: string },
  supabaseOverrideUrl?: string
): Promise<{ data: BotgCustomer; synced: boolean; error?: string }> {
  const now = new Date().toISOString();
  const id = customerInput.id || generateId();
  const row: BotgCustomer = {
    id,
    account_number: customerInput.account_number.trim(),
    name: customerInput.name.trim(),
    address: customerInput.address.trim(),
    email: customerInput.email.trim(),
    phone: customerInput.phone.trim(),
    created_at: customerInput.created_at || now,
    updated_at: now,
  };

  const localList = safeReadLocal<BotgCustomer[]>(STORAGE_KEYS.CUSTOMERS, []);
  const nextLocal = localList.some((c) => c.id === row.id)
    ? localList.map((c) => (c.id === row.id ? row : c))
    : [...localList, row];
  nextLocal.sort((a, b) => a.name.localeCompare(b.name));
  safeWriteLocal(STORAGE_KEYS.CUSTOMERS, nextLocal);
  postLocalBroadcast('customers', nextLocal);

  const client = getSupabaseClient(supabaseOverrideUrl);
  if (!client) {
    return { data: row, synced: false };
  }

  const { data, error } = await client
    .from('botg_customers')
    .upsert(row, { onConflict: 'id' })
    .select()
    .single();

  if (error) {
    if (isMissingRelationError(error)) {
      const synced = await syncLocalBundleToFallback(supabaseOverrideUrl);
      return { data: row, synced, ...(synced ? {} : { error: error.message }) };
    }
    return { data: row, synced: false, error: error.message };
  }

  return { data: data as BotgCustomer, synced: true };
}

export async function deleteBotgCustomer(
  id: string,
  supabaseOverrideUrl?: string
): Promise<{ synced: boolean; error?: string }> {
  const localList = safeReadLocal<BotgCustomer[]>(STORAGE_KEYS.CUSTOMERS, []);
  const nextLocal = localList.filter((c) => c.id !== id);
  safeWriteLocal(STORAGE_KEYS.CUSTOMERS, nextLocal);
  postLocalBroadcast('customers', nextLocal);

  const client = getSupabaseClient(supabaseOverrideUrl);
  if (!client) return { synced: false };

  const { error } = await client.from('botg_customers').delete().eq('id', id);
  if (error) {
    if (isMissingRelationError(error)) {
      const synced = await syncLocalBundleToFallback(supabaseOverrideUrl);
      return { synced, ...(synced ? {} : { error: error.message }) };
    }
    return { synced: false, error: error.message };
  }
  return { synced: true };
}

export async function upsertBotgProduct(
  productInput: Omit<BotgProduct, 'id'> & { id?: string },
  supabaseOverrideUrl?: string
): Promise<{ data: BotgProduct; synced: boolean; error?: string }> {
  const now = new Date().toISOString();
  const id = productInput.id || generateId();
  const row: BotgProduct = {
    id,
    name: productInput.name.trim(),
    unit: productInput.unit.trim() || 'Cup',
    created_at: productInput.created_at || now,
    updated_at: now,
  };

  const localList = safeReadLocal<BotgProduct[]>(STORAGE_KEYS.PRODUCTS, []);
  const nextLocal = localList.some((p) => p.id === row.id)
    ? localList.map((p) => (p.id === row.id ? row : p))
    : [...localList, row];
  nextLocal.sort((a, b) => a.name.localeCompare(b.name));
  safeWriteLocal(STORAGE_KEYS.PRODUCTS, nextLocal);
  postLocalBroadcast('products', nextLocal);

  const client = getSupabaseClient(supabaseOverrideUrl);
  if (!client) {
    return { data: row, synced: false };
  }

  const { data, error } = await client
    .from('botg_products')
    .upsert(row, { onConflict: 'id' })
    .select()
    .single();

  if (error) {
    if (isMissingRelationError(error)) {
      const synced = await syncLocalBundleToFallback(supabaseOverrideUrl);
      return { data: row, synced, ...(synced ? {} : { error: error.message }) };
    }
    return { data: row, synced: false, error: error.message };
  }

  return { data: data as BotgProduct, synced: true };
}

export async function deleteBotgProduct(
  id: string,
  supabaseOverrideUrl?: string
): Promise<{ synced: boolean; error?: string }> {
  const localList = safeReadLocal<BotgProduct[]>(STORAGE_KEYS.PRODUCTS, []);
  const nextLocal = localList.filter((p) => p.id !== id);
  safeWriteLocal(STORAGE_KEYS.PRODUCTS, nextLocal);
  postLocalBroadcast('products', nextLocal);

  const client = getSupabaseClient(supabaseOverrideUrl);
  if (!client) return { synced: false };

  const { error } = await client.from('botg_products').delete().eq('id', id);
  if (error) {
    if (isMissingRelationError(error)) {
      const synced = await syncLocalBundleToFallback(supabaseOverrideUrl);
      return { synced, ...(synced ? {} : { error: error.message }) };
    }
    return { synced: false, error: error.message };
  }
  return { synced: true };
}

export async function upsertBotgDocket(
  docketInput: Omit<BotgDocket, 'id'> & { id?: string },
  supabaseOverrideUrl?: string
): Promise<{ data: BotgDocket; synced: boolean; error?: string }> {
  const now = new Date().toISOString();
  const id = docketInput.id || generateId();
  const totalQuantity = docketInput.items.reduce(
    (sum, item) => sum + (Number(item.quantity) || 0),
    0
  );

  const row: BotgDocket = {
    ...docketInput,
    id,
    total_quantity: totalQuantity,
    created_at: docketInput.created_at || now,
    updated_at: now,
  };

  const localList = safeReadLocal<BotgDocket[]>(STORAGE_KEYS.DOCKETS, []);
  const nextLocal = localList.some((d) => d.id === row.id)
    ? localList.map((d) => (d.id === row.id ? row : d))
    : [row, ...localList];
  safeWriteLocal(STORAGE_KEYS.DOCKETS, nextLocal);
  postLocalBroadcast('dockets', nextLocal);
  emitDocketsChangedEvent();

  const client = getSupabaseClient(supabaseOverrideUrl);
  if (!client) {
    return { data: row, synced: false };
  }

  const { data, error } = await client
    .from('botg_dockets')
    .upsert(row, { onConflict: 'id' })
    .select()
    .single();

  if (error) {
    if (isMissingRelationError(error)) {
      const synced = await syncLocalBundleToFallback(supabaseOverrideUrl);
      return { data: row, synced, ...(synced ? {} : { error: error.message }) };
    }
    return { data: row, synced: false, error: error.message };
  }

  const normalized = normalizeDocketRow(data as Record<string, unknown>);
  return {
    data: normalized,
    synced: true,
  };
}

export async function deleteBotgDocket(
  id: string,
  supabaseOverrideUrl?: string
): Promise<{ synced: boolean; error?: string }> {
  const localList = safeReadLocal<BotgDocket[]>(STORAGE_KEYS.DOCKETS, []);
  const nextLocal = localList.filter((d) => d.id !== id);
  safeWriteLocal(STORAGE_KEYS.DOCKETS, nextLocal);
  postLocalBroadcast('dockets', nextLocal);
  emitDocketsChangedEvent();

  const client = getSupabaseClient(supabaseOverrideUrl);
  if (!client) return { synced: false };

  const { error } = await client.from('botg_dockets').delete().eq('id', id);
  if (error) {
    if (isMissingRelationError(error)) {
      const synced = await syncLocalBundleToFallback(supabaseOverrideUrl);
      return { synced, ...(synced ? {} : { error: error.message }) };
    }
    return { synced: false, error: error.message };
  }
  return { synced: true };
}

export interface RealtimeSubscriptionHandlers {
  onSettingsChange: (settings: BotgSettings) => void;
  onCustomersSync: (updater: (prev: BotgCustomer[]) => BotgCustomer[]) => void;
  onProductsSync: (updater: (prev: BotgProduct[]) => BotgProduct[]) => void;
  onDocketsSync: (updater: (prev: BotgDocket[]) => BotgDocket[]) => void;
  onStatusChange: (status: 'connected' | 'connecting' | 'local' | 'error') => void;
}

export function subscribeBotgRealtime(
  handlers: RealtimeSubscriptionHandlers,
  supabaseOverrideUrl?: string
): () => void {
  const cleanups: Array<() => void> = [];

  // Cross-tab BroadcastChannel sync (works in both local fallback and same-browser tabs)
  if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    const bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    bc.onmessage = (event: MessageEvent<{ type: string; payload: unknown }>) => {
      const { type, payload } = event.data || {};
      if (type === 'settings' && payload) {
        handlers.onSettingsChange(payload as BotgSettings);
      } else if (type === 'customers' && Array.isArray(payload)) {
        handlers.onCustomersSync(() => payload as BotgCustomer[]);
      } else if (type === 'products' && Array.isArray(payload)) {
        handlers.onProductsSync(() => payload as BotgProduct[]);
      } else if (type === 'dockets' && Array.isArray(payload)) {
        handlers.onDocketsSync(() =>
          (payload as Record<string, unknown>[]).map(normalizeDocketRow)
        );
        emitDocketsChangedEvent();
      }
    };
    cleanups.push(() => bc.close());
  }

  const client = getSupabaseClient(supabaseOverrideUrl);
  if (!client) {
    handlers.onStatusChange('local');
    return () => cleanups.forEach((fn) => fn());
  }

  handlers.onStatusChange('connecting');

  const channel: RealtimeChannel = client
    .channel(`botg-realtime-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'botg_settings' },
      (payload) => {
        if (payload.eventType === 'DELETE') return;
        const next = payload.new as BotgSettings | null;
        if (next && next.business_name !== undefined) {
          safeWriteLocal(STORAGE_KEYS.SETTINGS, next);
          handlers.onSettingsChange(next);
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'botg_customers' },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const oldId = (payload.old as { id?: string } | null)?.id;
          if (oldId) {
            handlers.onCustomersSync((prev) => {
              const next = prev.filter((c) => c.id !== oldId);
              safeWriteLocal(STORAGE_KEYS.CUSTOMERS, next);
              return next;
            });
          }
          return;
        }
        const row = payload.new as BotgCustomer | null;
        if (!row?.id) return;
        handlers.onCustomersSync((prev) => {
          const next = prev.some((c) => c.id === row.id)
            ? prev.map((c) => (c.id === row.id ? row : c))
            : [...prev, row];
          next.sort((a, b) => a.name.localeCompare(b.name));
          safeWriteLocal(STORAGE_KEYS.CUSTOMERS, next);
          return next;
        });
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'botg_products' },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const oldId = (payload.old as { id?: string } | null)?.id;
          if (oldId) {
            handlers.onProductsSync((prev) => {
              const next = prev.filter((p) => p.id !== oldId);
              safeWriteLocal(STORAGE_KEYS.PRODUCTS, next);
              return next;
            });
          }
          return;
        }
        const row = payload.new as BotgProduct | null;
        if (!row?.id) return;
        handlers.onProductsSync((prev) => {
          const next = prev.some((p) => p.id === row.id)
            ? prev.map((p) => (p.id === row.id ? row : p))
            : [...prev, row];
          next.sort((a, b) => a.name.localeCompare(b.name));
          safeWriteLocal(STORAGE_KEYS.PRODUCTS, next);
          return next;
        });
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'botg_dockets' },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const oldId = (payload.old as { id?: string } | null)?.id;
          if (oldId) {
            handlers.onDocketsSync((prev) => {
              const next = prev.filter((d) => d.id !== oldId);
              safeWriteLocal(STORAGE_KEYS.DOCKETS, next);
              return next;
            });
            emitDocketsChangedEvent();
          }
          return;
        }
        const raw = payload.new as Record<string, unknown> | null;
        if (!raw?.id) return;
        const row = normalizeDocketRow(raw);
        handlers.onDocketsSync((prev) => {
          const next = prev.some((d) => d.id === row.id)
            ? prev.map((d) => (d.id === row.id ? row : d))
            : [row, ...prev];
          safeWriteLocal(STORAGE_KEYS.DOCKETS, next);
          return next;
        });
        emitDocketsChangedEvent();
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'ksbm_module_records',
        filter: `store_id=eq.${KSBM_STORE_SYNC_ID}`,
      },
      (payload) => {
        const nextRow = payload.new as {
          module_key?: string;
          payload?: Partial<BotgCloudBundle>;
        } | null;
        if (!nextRow || nextRow.module_key !== 'botg_dockets' || !nextRow.payload) return;
        const bundle = applyRemoteBundle(nextRow.payload);
        handlers.onSettingsChange(bundle.settings);
        handlers.onCustomersSync(() => bundle.customers);
        handlers.onProductsSync(() => bundle.products);
        handlers.onDocketsSync(() => bundle.dockets);
      }
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        handlers.onStatusChange('connected');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        handlers.onStatusChange('error');
      }
    });

  cleanups.push(() => {
    void client.removeChannel(channel);
  });

  return () => {
    cleanups.forEach((fn) => fn());
  };
}
