import { useEffect, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { BusinessConfig, StaffProfile } from '../types';
import {
  getSupabaseClient,
  isSupabaseConfigured,
  KSBM_MEDIA_BUCKET,
  KSBM_STORE_SYNC_ID,
} from './supabaseClient';

export type KsbmModuleSyncKey =
  | 'atm_cash'
  | 'temp_logs'
  | 'fb_posts'
  | 'assets'
  | 'pos_cache'
  | 'botg_dockets';

export type CloudSyncStateKind = 'synced' | 'syncing' | 'offline' | 'not_configured';

export interface CloudSyncStatusSnapshot {
  status: CloudSyncStateKind;
  label: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  pendingCount: number;
  storeId: string;
}

export interface StoreCloudPayload {
  businessConfig: BusinessConfig;
  staffProfiles: StaffProfile[];
}

export const KSBM_CLOUD_SYNC_EVENT = 'ksbm-cloud-sync-applied';

const MODULE_LOCAL_READERS = new Map<KsbmModuleSyncKey, () => unknown>();
const MODULE_LOCAL_WRITERS = new Map<KsbmModuleSyncKey, (payload: unknown) => void>();

let storeReader: (() => StoreCloudPayload) | null = null;
let storeWriter: ((payload: StoreCloudPayload) => void) | null = null;

const pendingModuleQueue = new Map<KsbmModuleSyncKey, { payload: unknown; updatedBy?: string }>();
let pendingStoreWrite: { payload: StoreCloudPayload; updatedBy?: string } | null = null;

const recentLocalHashes = new Map<string, { hash: string; at: number }>();
const moduleDebounceTimers = new Map<KsbmModuleSyncKey, number>();
let storeDebounceTimer: number | null = null;

const statusListeners = new Set<(snap: CloudSyncStatusSnapshot) => void>();

let currentSnapshot: CloudSyncStatusSnapshot = {
  status: isSupabaseConfigured()
    ? typeof navigator !== 'undefined' && !navigator.onLine
      ? 'offline'
      : 'synced'
    : 'not_configured',
  label: isSupabaseConfigured()
    ? typeof navigator !== 'undefined' && !navigator.onLine
      ? 'Offline / Local Mode'
      : 'Synced'
    : 'Not Configured',
  lastSyncedAt: null,
  lastError: null,
  pendingCount: 0,
  storeId: KSBM_STORE_SYNC_ID,
};

function getLabelForStatus(status: CloudSyncStateKind): string {
  switch (status) {
    case 'synced':
      return 'Synced';
    case 'syncing':
      return 'Syncing...';
    case 'offline':
      return 'Offline / Local Mode';
    case 'not_configured':
      return 'Not Configured';
  }
}

function updateSnapshot(partial: Partial<CloudSyncStatusSnapshot>) {
  const nextStatus = partial.status ?? currentSnapshot.status;
  currentSnapshot = {
    ...currentSnapshot,
    ...partial,
    status: nextStatus,
    label: partial.label ?? getLabelForStatus(nextStatus),
    pendingCount: pendingModuleQueue.size + (pendingStoreWrite ? 1 : 0),
  };
  statusListeners.forEach((listener) => listener(currentSnapshot));
}

export function getCloudSyncStatus(): CloudSyncStatusSnapshot {
  return currentSnapshot;
}

export function subscribeCloudSyncStatus(
  listener: (snap: CloudSyncStatusSnapshot) => void
): () => void {
  statusListeners.add(listener);
  listener(currentSnapshot);
  return () => {
    statusListeners.delete(listener);
  };
}

export function useCloudSyncStatus(): CloudSyncStatusSnapshot {
  const [snapshot, setSnapshot] = useState<CloudSyncStatusSnapshot>(() => getCloudSyncStatus());

  useEffect(() => {
    return subscribeCloudSyncStatus(setSnapshot);
  }, []);

  return snapshot;
}

function stableHash(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return String(Date.now());
  }
}

function recordLocalHash(key: string, value: unknown) {
  recentLocalHashes.set(key, { hash: stableHash(value), at: Date.now() });
}

function isEchoFromRecentLocalWrite(key: string, remoteValue: unknown): boolean {
  const rec = recentLocalHashes.get(key);
  if (!rec) return false;
  if (Date.now() - rec.at > 8000) return false;
  return rec.hash === stableHash(remoteValue);
}

function dispatchCloudApplied(target: KsbmModuleSyncKey | 'store' | 'all', payload?: unknown) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(KSBM_CLOUD_SYNC_EVENT, {
      detail: { target, payload },
    })
  );
}

function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (!isSupabaseConfigured()) {
      updateSnapshot({ status: 'not_configured' });
      return;
    }
    void flushPendingCloudWrites();
  });

  window.addEventListener('offline', () => {
    if (isSupabaseConfigured()) {
      updateSnapshot({ status: 'offline' });
    }
  });
}

export function registerStoreSyncHandlers(
  reader: () => StoreCloudPayload,
  writer: (payload: StoreCloudPayload) => void
): void {
  storeReader = reader;
  storeWriter = writer;
}

export function registerModuleSyncHandlers<T>(
  moduleKey: KsbmModuleSyncKey,
  reader: () => T,
  writer: (payload: T) => void
): void {
  MODULE_LOCAL_READERS.set(moduleKey, reader as () => unknown);
  MODULE_LOCAL_WRITERS.set(moduleKey, writer as (payload: unknown) => void);
}

export const registerModuleSync = registerModuleSyncHandlers;

let configuredOverrideUrl = '';

const schemaCaps = {
  storeUpdatedBy: true,
  storeUpdatedAt: true,
  storeRequiresId: false,
  storeOnConflict: true,
  moduleUpdatedBy: true,
  moduleUpdatedAt: true,
  moduleRequiresId: false,
  moduleOnConflict: true,
};

const activeModuleBootstraps = new Set<KsbmModuleSyncKey>();
let activeStoreBootstrap = false;

interface PostgrestLikeError {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
}

function formatSupabaseError(err: unknown): string {
  if (!err || typeof err !== 'object') return 'Unknown Supabase error';
  const e = err as PostgrestLikeError;
  const parts = [e.code ? `[${e.code}]` : '', e.message || 'Request failed', e.hint ? `(${e.hint})` : '']
    .filter(Boolean)
    .join(' ');
  return parts || 'Supabase request failed';
}

function isMissingColumnErr(err: unknown, col: string): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as PostgrestLikeError;
  const text = `${e.message || ''} ${e.details || ''} ${e.hint || ''}`.toLowerCase();
  return (
    (e.code === 'PGRST204' || e.code === '42703' || text.includes('column')) &&
    text.includes(col.toLowerCase())
  );
}

function isNotNullColumnErr(err: unknown, col: string): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as PostgrestLikeError;
  const text = `${e.message || ''} ${e.details || ''} ${e.hint || ''}`.toLowerCase();
  return (
    (e.code === '23502' || text.includes('not-null constraint') || text.includes('null value in column')) &&
    text.includes(col.toLowerCase())
  );
}

function isOnConflictErr(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as PostgrestLikeError;
  const text = `${e.message || ''} ${e.details || ''} ${e.hint || ''}`.toLowerCase();
  return (
    e.code === '42P10' ||
    e.code === '23505' ||
    text.includes('on conflict') ||
    text.includes('unique or exclusion constraint') ||
    text.includes('on_conflict')
  );
}

function buildDeterministicUuid(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31 + i), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ (ch + 0x9e3779b9), 0x27d4eb2f) >>> 0;
  }
  const hex =
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    h3.toString(16).padStart(8, '0') +
    h4.toString(16).padStart(8, '0');
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

async function flushPendingCloudWrites(): Promise<void> {
  const client = getSupabaseClient(configuredOverrideUrl || undefined);
  if (!client || !isBrowserOnline()) return;

  if (pendingStoreWrite) {
    const item = pendingStoreWrite;
    pendingStoreWrite = null;
    await pushStoreStateNow(item.payload, item.updatedBy);
  }

  const entries = Array.from(pendingModuleQueue.entries());
  pendingModuleQueue.clear();
  for (const [moduleKey, item] of entries) {
    await pushModuleStateNow(moduleKey, item.payload, item.updatedBy);
  }
}

function buildStoreRow(payload: StoreCloudPayload, updatedBy: string, includeStoreId: boolean) {
  const row: Record<string, unknown> = {
    business_config: payload.businessConfig,
    staff_profiles: payload.staffProfiles,
  };
  if (includeStoreId) {
    row.store_id = KSBM_STORE_SYNC_ID;
    if (schemaCaps.storeRequiresId) {
      row.id = buildDeterministicUuid(`store:${KSBM_STORE_SYNC_ID}`);
    }
  }
  if (schemaCaps.storeUpdatedAt) row.updated_at = new Date().toISOString();
  if (schemaCaps.storeUpdatedBy) row.updated_by = updatedBy;
  return row;
}

async function pushStoreStateNow(
  payload: StoreCloudPayload,
  updatedBy = 'KSBM Shell'
): Promise<boolean> {
  const override = payload.businessConfig?.supabaseConfig?.url?.trim() || configuredOverrideUrl;
  if (override) configuredOverrideUrl = override;
  const client = getSupabaseClient(override || undefined);
  if (!client) {
    updateSnapshot({ status: 'not_configured' });
    return false;
  }
  if (!isBrowserOnline()) {
    pendingStoreWrite = { payload, updatedBy };
    updateSnapshot({ status: 'offline' });
    return false;
  }

  updateSnapshot({ status: 'syncing', lastError: null });
  recordLocalHash('store', payload);

  const runWrite = async (): Promise<PostgrestLikeError | null> => {
    if (schemaCaps.storeOnConflict) {
      const { error } = await client
        .from('ksbm_store_state')
        .upsert(buildStoreRow(payload, updatedBy, true), { onConflict: 'store_id' });
      return error;
    }

    const { data: existing, error: selErr } = await client
      .from('ksbm_store_state')
      .select('store_id')
      .eq('store_id', KSBM_STORE_SYNC_ID)
      .limit(1);
    if (selErr) return selErr;

    if (Array.isArray(existing) && existing.length > 0) {
      const { error } = await client
        .from('ksbm_store_state')
        .update(buildStoreRow(payload, updatedBy, false))
        .eq('store_id', KSBM_STORE_SYNC_ID);
      return error;
    }

    const { error } = await client
      .from('ksbm_store_state')
      .insert(buildStoreRow(payload, updatedBy, true));
    return error;
  };

  try {
    let error = await runWrite();
    for (let attempt = 0; error && attempt < 5; attempt++) {
      let adapted = false;
      if (schemaCaps.storeUpdatedBy && isMissingColumnErr(error, 'updated_by')) {
        schemaCaps.storeUpdatedBy = false;
        adapted = true;
      }
      if (schemaCaps.storeUpdatedAt && isMissingColumnErr(error, 'updated_at')) {
        schemaCaps.storeUpdatedAt = false;
        adapted = true;
      }
      if (!schemaCaps.storeRequiresId && isNotNullColumnErr(error, 'id')) {
        schemaCaps.storeRequiresId = true;
        adapted = true;
      }
      if (schemaCaps.storeOnConflict && isOnConflictErr(error)) {
        schemaCaps.storeOnConflict = false;
        adapted = true;
      }
      if (!adapted) break;
      error = await runWrite();
    }

    if (error) {
      updateSnapshot({ status: 'offline', lastError: formatSupabaseError(error) });
      return false;
    }

    updateSnapshot({
      status: 'synced',
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });
    return true;
  } catch (err) {
    pendingStoreWrite = { payload, updatedBy };
    updateSnapshot({
      status: 'offline',
      lastError: err instanceof Error ? err.message : 'Network error',
    });
    return false;
  }
}

export function syncStoreState(
  payload: StoreCloudPayload,
  updatedBy = 'KSBM Shell'
): void {
  const override = payload.businessConfig?.supabaseConfig?.url?.trim() || configuredOverrideUrl;
  if (override) configuredOverrideUrl = override;
  if (!isSupabaseConfigured(override || undefined)) {
    updateSnapshot({ status: 'not_configured' });
    return;
  }

  if (storeDebounceTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(storeDebounceTimer);
  }

  if (typeof window === 'undefined') {
    void pushStoreStateNow(payload, updatedBy);
    return;
  }

  storeDebounceTimer = window.setTimeout(() => {
    storeDebounceTimer = null;
    void pushStoreStateNow(payload, updatedBy);
  }, 350);
}

export async function bootstrapStoreState(
  localFallback: StoreCloudPayload,
  onRemoteApply: (remote: Partial<StoreCloudPayload>) => void
): Promise<void> {
  const override = localFallback.businessConfig?.supabaseConfig?.url?.trim() || configuredOverrideUrl;
  if (override) configuredOverrideUrl = override;
  const client = getSupabaseClient(override || undefined);
  if (!client) {
    updateSnapshot({ status: 'not_configured' });
    return;
  }
  if (!isBrowserOnline()) {
    updateSnapshot({ status: 'offline' });
    return;
  }

  if (activeStoreBootstrap) return;
  activeStoreBootstrap = true;
  updateSnapshot({ status: 'syncing', lastError: null });

  try {
    const { data, error } = await client
      .from('ksbm_store_state')
      .select('business_config, staff_profiles')
      .eq('store_id', KSBM_STORE_SYNC_ID)
      .limit(1)
      .maybeSingle();

    if (error) {
      updateSnapshot({ status: 'offline', lastError: formatSupabaseError(error) });
      return;
    }

    const hasRemoteConfig =
      data?.business_config &&
      typeof data.business_config === 'object' &&
      Object.keys(data.business_config).length > 0;
    const hasRemoteStaff =
      Array.isArray(data?.staff_profiles) && data.staff_profiles.length > 0;

    if (!data || (!hasRemoteConfig && !hasRemoteStaff)) {
      // Safe first-time cloud bootstrap: seed Supabase from local state rather than wiping local data
      await pushStoreStateNow(localFallback, 'Initial Seed');
      return;
    }

    const remotePayload: Partial<StoreCloudPayload> = {};
    if (hasRemoteConfig) {
      remotePayload.businessConfig = data.business_config as BusinessConfig;
    }
    if (hasRemoteStaff) {
      remotePayload.staffProfiles = data.staff_profiles as StaffProfile[];
    }

    recordLocalHash('store', {
      businessConfig: remotePayload.businessConfig ?? localFallback.businessConfig,
      staffProfiles: remotePayload.staffProfiles ?? localFallback.staffProfiles,
    });
    onRemoteApply(remotePayload);
    dispatchCloudApplied('store', remotePayload);
    updateSnapshot({
      status: 'synced',
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });
  } catch (err) {
    updateSnapshot({
      status: 'offline',
      lastError: err instanceof Error ? err.message : 'Store sync failed',
    });
  } finally {
    activeStoreBootstrap = false;
  }
}

export function subscribeStoreState(
  onRemoteUpdate: (remote: Partial<StoreCloudPayload>) => void,
  overrideUrl?: string
): () => void {
  const client = getSupabaseClient(overrideUrl);
  if (!client) return () => {};

  const channel: RealtimeChannel = client
    .channel(`ksbm-store-state-${Math.random().toString(36).slice(2, 7)}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'ksbm_store_state',
        filter: `store_id=eq.${KSBM_STORE_SYNC_ID}`,
      },
      (payload) => {
        const nextRow = payload.new as {
          business_config?: BusinessConfig;
          staff_profiles?: StaffProfile[];
        } | null;
        if (!nextRow) return;

        const remote: Partial<StoreCloudPayload> = {};
        if (nextRow.business_config && typeof nextRow.business_config === 'object') {
          remote.businessConfig = nextRow.business_config;
        }
        if (Array.isArray(nextRow.staff_profiles) && nextRow.staff_profiles.length > 0) {
          remote.staffProfiles = nextRow.staff_profiles;
        }

        if (Object.keys(remote).length === 0) return;
        if (isEchoFromRecentLocalWrite('store', remote)) return;

        onRemoteUpdate(remote);
        dispatchCloudApplied('store', remote);
        updateSnapshot({
          status: 'synced',
          lastSyncedAt: new Date().toISOString(),
        });
      }
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

function buildModuleRow(
  moduleKey: KsbmModuleSyncKey,
  payload: unknown,
  updatedBy: string,
  includeKeys: boolean
) {
  const row: Record<string, unknown> = {
    payload,
  };
  if (includeKeys) {
    row.store_id = KSBM_STORE_SYNC_ID;
    row.module_key = moduleKey;
    if (schemaCaps.moduleRequiresId) {
      row.id = buildDeterministicUuid(`module:${KSBM_STORE_SYNC_ID}:${moduleKey}`);
    }
  }
  if (schemaCaps.moduleUpdatedAt) row.updated_at = new Date().toISOString();
  if (schemaCaps.moduleUpdatedBy) row.updated_by = updatedBy;
  return row;
}

async function pushModuleStateNow(
  moduleKey: KsbmModuleSyncKey,
  payload: unknown,
  updatedBy = 'KSBM Staff'
): Promise<boolean> {
  const client = getSupabaseClient(configuredOverrideUrl || undefined);
  if (!client) {
    updateSnapshot({ status: 'not_configured' });
    return false;
  }
  if (!isBrowserOnline()) {
    pendingModuleQueue.set(moduleKey, { payload, updatedBy });
    updateSnapshot({ status: 'offline' });
    return false;
  }

  updateSnapshot({ status: 'syncing', lastError: null });
  recordLocalHash(moduleKey, payload);

  const runWrite = async (): Promise<PostgrestLikeError | null> => {
    if (schemaCaps.moduleOnConflict) {
      const { error } = await client
        .from('ksbm_module_records')
        .upsert(buildModuleRow(moduleKey, payload, updatedBy, true), {
          onConflict: 'store_id,module_key',
        });
      return error;
    }

    const { data: existing, error: selErr } = await client
      .from('ksbm_module_records')
      .select('module_key')
      .eq('store_id', KSBM_STORE_SYNC_ID)
      .eq('module_key', moduleKey)
      .limit(1);
    if (selErr) return selErr;

    if (Array.isArray(existing) && existing.length > 0) {
      const { error } = await client
        .from('ksbm_module_records')
        .update(buildModuleRow(moduleKey, payload, updatedBy, false))
        .eq('store_id', KSBM_STORE_SYNC_ID)
        .eq('module_key', moduleKey);
      return error;
    }

    const { error } = await client
      .from('ksbm_module_records')
      .insert(buildModuleRow(moduleKey, payload, updatedBy, true));
    return error;
  };

  try {
    let error = await runWrite();
    for (let attempt = 0; error && attempt < 5; attempt++) {
      let adapted = false;
      if (schemaCaps.moduleUpdatedBy && isMissingColumnErr(error, 'updated_by')) {
        schemaCaps.moduleUpdatedBy = false;
        adapted = true;
      }
      if (schemaCaps.moduleUpdatedAt && isMissingColumnErr(error, 'updated_at')) {
        schemaCaps.moduleUpdatedAt = false;
        adapted = true;
      }
      if (!schemaCaps.moduleRequiresId && isNotNullColumnErr(error, 'id')) {
        schemaCaps.moduleRequiresId = true;
        adapted = true;
      }
      if (schemaCaps.moduleOnConflict && isOnConflictErr(error)) {
        schemaCaps.moduleOnConflict = false;
        adapted = true;
      }
      if (!adapted) break;
      error = await runWrite();
    }

    if (error) {
      updateSnapshot({ status: 'offline', lastError: formatSupabaseError(error) });
      return false;
    }

    updateSnapshot({
      status: 'synced',
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });
    return true;
  } catch (err) {
    pendingModuleQueue.set(moduleKey, { payload, updatedBy });
    updateSnapshot({
      status: 'offline',
      lastError: err instanceof Error ? err.message : 'Network error',
    });
    return false;
  }
}

export async function readKsbmModuleRecord<T>(
  moduleKey: KsbmModuleSyncKey,
  overrideUrl?: string
): Promise<{ ok: boolean; data: T | null; error?: string }> {
  const client = getSupabaseClient(overrideUrl || configuredOverrideUrl || undefined);
  if (!client) return { ok: false, data: null, error: 'Supabase not configured' };
  if (!isBrowserOnline()) return { ok: false, data: null, error: 'Offline' };

  try {
    const { data, error } = await client
      .from('ksbm_module_records')
      .select('payload')
      .eq('store_id', KSBM_STORE_SYNC_ID)
      .eq('module_key', moduleKey)
      .limit(1)
      .maybeSingle();

    if (error) {
      return { ok: false, data: null, error: formatSupabaseError(error) };
    }
    return {
      ok: true,
      data: data && hasMeaningfulPayload(data.payload) ? (data.payload as T) : null,
    };
  } catch (err) {
    return {
      ok: false,
      data: null,
      error: err instanceof Error ? err.message : 'Unable to read ksbm_module_records',
    };
  }
}

export async function writeKsbmModuleRecord<T>(
  moduleKey: KsbmModuleSyncKey,
  payload: T,
  updatedBy = 'KSBM Staff',
  overrideUrl?: string
): Promise<boolean> {
  if (overrideUrl && !configuredOverrideUrl) {
    configuredOverrideUrl = overrideUrl;
  }
  return pushModuleStateNow(moduleKey, payload, updatedBy);
}

export function syncModuleState<T>(
  moduleKey: KsbmModuleSyncKey,
  payload: T,
  updatedBy = 'KSBM Staff'
): void {
  if (!isSupabaseConfigured(configuredOverrideUrl || undefined)) {
    updateSnapshot({ status: 'not_configured' });
    return;
  }

  const existingTimer = moduleDebounceTimers.get(moduleKey);
  if (existingTimer !== undefined && typeof window !== 'undefined') {
    window.clearTimeout(existingTimer);
  }

  if (typeof window === 'undefined') {
    void pushModuleStateNow(moduleKey, payload, updatedBy);
    return;
  }

  const timerId = window.setTimeout(() => {
    moduleDebounceTimers.delete(moduleKey);
    void pushModuleStateNow(moduleKey, payload, updatedBy);
  }, 450);

  moduleDebounceTimers.set(moduleKey, timerId);
}

function hasMeaningfulPayload(payload: unknown): boolean {
  if (payload === null || payload === undefined) return false;
  if (Array.isArray(payload)) return payload.length > 0;
  if (typeof payload === 'object') return Object.keys(payload as object).length > 0;
  return true;
}

export async function bootstrapModuleState<T>(
  moduleKey: KsbmModuleSyncKey,
  localFallback: T,
  onRemoteApply: (remote: T) => void
): Promise<void> {
  const client = getSupabaseClient(configuredOverrideUrl || undefined);
  if (!client) {
    updateSnapshot({ status: 'not_configured' });
    return;
  }
  if (!isBrowserOnline()) {
    updateSnapshot({ status: 'offline' });
    return;
  }

  if (activeModuleBootstraps.has(moduleKey)) return;
  activeModuleBootstraps.add(moduleKey);
  updateSnapshot({ status: 'syncing', lastError: null });

  try {
    const { data, error } = await client
      .from('ksbm_module_records')
      .select('payload')
      .eq('store_id', KSBM_STORE_SYNC_ID)
      .eq('module_key', moduleKey)
      .limit(1)
      .maybeSingle();

    if (error) {
      updateSnapshot({ status: 'offline', lastError: formatSupabaseError(error) });
      return;
    }

    if (!data || !hasMeaningfulPayload(data.payload)) {
      // Safe first-time bootstrap: seed Supabase from local module state
      if (hasMeaningfulPayload(localFallback)) {
        await pushModuleStateNow(moduleKey, localFallback, 'Initial Seed');
      } else {
        updateSnapshot({ status: 'synced', lastSyncedAt: new Date().toISOString() });
      }
      return;
    }

    const remotePayload = data.payload as T;
    if (stableHash(remotePayload) !== stableHash(localFallback)) {
      recordLocalHash(moduleKey, remotePayload);
      onRemoteApply(remotePayload);
      dispatchCloudApplied(moduleKey, remotePayload);
    }

    updateSnapshot({
      status: 'synced',
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });
  } catch (err) {
    updateSnapshot({
      status: 'offline',
      lastError: err instanceof Error ? err.message : 'Module sync failed',
    });
  } finally {
    activeModuleBootstraps.delete(moduleKey);
  }
}

export function subscribeModuleState<T>(
  moduleKey: KsbmModuleSyncKey,
  onRemoteUpdate: (remote: T) => void
): () => void {
  const client = getSupabaseClient(configuredOverrideUrl || undefined);
  if (!client) return () => {};

  const channel: RealtimeChannel = client
    .channel(`ksbm-mod-${moduleKey}-${Math.random().toString(36).slice(2, 7)}`)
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
          payload?: T;
        } | null;

        if (!nextRow || nextRow.module_key !== moduleKey) return;
        if (!hasMeaningfulPayload(nextRow.payload)) return;
        if (isEchoFromRecentLocalWrite(moduleKey, nextRow.payload)) return;

        onRemoteUpdate(nextRow.payload as T);
        dispatchCloudApplied(moduleKey, nextRow.payload);
        updateSnapshot({
          status: 'synced',
          lastSyncedAt: new Date().toISOString(),
        });
      }
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

export async function forcePushAllLocalToCloud(
  updatedBy = 'Master Admin'
): Promise<{ ok: boolean; pushedCount: number; message: string }> {
  const client = getSupabaseClient(configuredOverrideUrl || undefined);
  if (!client) {
    updateSnapshot({ status: 'not_configured' });
    return {
      ok: false,
      pushedCount: 0,
      message: 'Supabase env vars (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) are not configured.',
    };
  }
  if (!isBrowserOnline()) {
    updateSnapshot({ status: 'offline' });
    return { ok: false, pushedCount: 0, message: 'Device is currently offline.' };
  }

  let pushedCount = 0;
  if (storeReader) {
    const ok = await pushStoreStateNow(storeReader(), updatedBy);
    if (ok) pushedCount += 1;
  }

  const keys: KsbmModuleSyncKey[] = ['atm_cash', 'temp_logs', 'fb_posts', 'assets', 'pos_cache', 'botg_dockets'];
  for (const key of keys) {
    const reader = MODULE_LOCAL_READERS.get(key);
    if (reader) {
      const ok = await pushModuleStateNow(key, reader(), updatedBy);
      if (ok) pushedCount += 1;
    }
  }

  return {
    ok: pushedCount > 0,
    pushedCount,
    message:
      pushedCount > 0
        ? `Pushed ${pushedCount} synced dataset(s) from this device to Supabase.`
        : 'No local datasets registered or upload failed.',
  };
}

export async function pullLatestAllFromCloud(): Promise<{
  ok: boolean;
  pulledCount: number;
  message: string;
}> {
  const client = getSupabaseClient(configuredOverrideUrl || undefined);
  if (!client) {
    updateSnapshot({ status: 'not_configured' });
    return {
      ok: false,
      pulledCount: 0,
      message: 'Supabase env vars (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) are not configured.',
    };
  }
  if (!isBrowserOnline()) {
    updateSnapshot({ status: 'offline' });
    return { ok: false, pulledCount: 0, message: 'Device is currently offline.' };
  }

  updateSnapshot({ status: 'syncing', lastError: null });
  let pulledCount = 0;

  try {
    const { data: storeRow, error: storeErr } = await client
      .from('ksbm_store_state')
      .select('business_config, staff_profiles')
      .eq('store_id', KSBM_STORE_SYNC_ID)
      .maybeSingle();

    if (storeErr) {
      updateSnapshot({ status: 'offline', lastError: storeErr.message });
      return { ok: false, pulledCount: 0, message: storeErr.message };
    }

    if (storeRow && storeWriter && storeReader) {
      const current = storeReader();
      const nextPayload: StoreCloudPayload = {
        businessConfig:
          storeRow.business_config && Object.keys(storeRow.business_config).length > 0
            ? (storeRow.business_config as BusinessConfig)
            : current.businessConfig,
        staffProfiles:
          Array.isArray(storeRow.staff_profiles) && storeRow.staff_profiles.length > 0
            ? (storeRow.staff_profiles as StaffProfile[])
            : current.staffProfiles,
      };
      recordLocalHash('store', nextPayload);
      storeWriter(nextPayload);
      pulledCount += 1;
    }

    const { data: moduleRows, error: modErr } = await client
      .from('ksbm_module_records')
      .select('module_key, payload')
      .eq('store_id', KSBM_STORE_SYNC_ID);

    if (modErr) {
      updateSnapshot({ status: 'offline', lastError: modErr.message });
      return { ok: false, pulledCount, message: modErr.message };
    }

    if (Array.isArray(moduleRows)) {
      for (const row of moduleRows) {
        const key = row.module_key as KsbmModuleSyncKey;
        if (!hasMeaningfulPayload(row.payload)) continue;
        recordLocalHash(key, row.payload);
        const writer = MODULE_LOCAL_WRITERS.get(key);
        if (writer) {
          writer(row.payload);
        }
        dispatchCloudApplied(key, row.payload);
        pulledCount += 1;
      }
    }

    dispatchCloudApplied('all');
    updateSnapshot({
      status: 'synced',
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });

    return {
      ok: true,
      pulledCount,
      message:
        pulledCount > 0
          ? `Pulled ${pulledCount} dataset(s) from Supabase.`
          : 'Cloud database connected; no existing remote records found yet.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to pull from Supabase';
    updateSnapshot({ status: 'offline', lastError: msg });
    return { ok: false, pulledCount, message: msg };
  }
}

export async function retryCloudSync(): Promise<{ ok: boolean; message: string }> {
  await flushPendingCloudWrites();
  const pullRes = await pullLatestAllFromCloud();
  if (!pullRes.ok) {
    return { ok: false, message: pullRes.message };
  }
  return { ok: true, message: pullRes.message };
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to encode file'));
    };
    reader.onerror = () => reject(new Error('File read error'));
    reader.readAsDataURL(file);
  });
}

function compressImageDataUrl(file: File, maxDimension = 1280, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Image decode failed'));
      if (typeof reader.result === 'string') img.src = reader.result;
      else reject(new Error('Invalid image data'));
    };
    reader.onerror = () => reject(new Error('Image read failed'));
    reader.readAsDataURL(file);
  });
}

export async function uploadKsbmMedia(
  file: File,
  folder = 'general'
): Promise<{ url: string; fromCloud: boolean; sizeBytes: number }> {
  const isImage = file.type.startsWith('image/');
  const cleanFolder = folder.replace(/[^a-zA-Z0-9/_-]/g, '').replace(/^\/+|\/+$/g, '') || 'general';
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const objectPath = `${KSBM_STORE_SYNC_ID}/${cleanFolder}/${Date.now()}-${safeName}`;

  const client = getSupabaseClient();
  if (client && isBrowserOnline()) {
    try {
      const { error } = await client.storage.from(KSBM_MEDIA_BUCKET).upload(objectPath, file, {
        upsert: true,
        contentType: file.type || undefined,
      });

      if (!error) {
        const { data: pub } = client.storage.from(KSBM_MEDIA_BUCKET).getPublicUrl(objectPath);
        if (pub?.publicUrl) {
          return {
            url: pub.publicUrl,
            fromCloud: true,
            sizeBytes: file.size,
          };
        }
      }
    } catch {
      // Fall through cleanly to local compressed data URL fallback
    }
  }

  const dataUrl = isImage
    ? await compressImageDataUrl(file, 1280, 0.78)
    : await readFileAsDataUrl(file);
  const approxBytes = Math.round((dataUrl.length * 3) / 4);

  return {
    url: dataUrl,
    fromCloud: false,
    sizeBytes: approxBytes,
  };
}
