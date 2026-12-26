import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const KSBM_STORE_SYNC_ID = 'kwik-stop-hermit-park';
export const KSBM_MEDIA_BUCKET = 'ksbm-media';

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';

export function getSupabaseEnvCredentials(overrideUrl?: string): {
  url: string;
  anonKey: string;
} | null {
  const envUrl =
    typeof import.meta.env.VITE_SUPABASE_URL === 'string'
      ? import.meta.env.VITE_SUPABASE_URL.trim()
      : '';
  const envAnonKey =
    typeof import.meta.env.VITE_SUPABASE_ANON_KEY === 'string'
      ? import.meta.env.VITE_SUPABASE_ANON_KEY.trim()
      : '';

  const resolvedUrl = (overrideUrl?.trim() || envUrl).replace(/\/$/, '');
  if (!resolvedUrl || !envAnonKey) {
    return null;
  }

  return {
    url: resolvedUrl,
    anonKey: envAnonKey,
  };
}

export function isSupabaseConfigured(overrideUrl?: string): boolean {
  return getSupabaseEnvCredentials(overrideUrl) !== null;
}

export function getSupabaseClient(overrideUrl?: string): SupabaseClient | null {
  const creds = getSupabaseEnvCredentials(overrideUrl);
  if (!creds) {
    cachedClient = null;
    cachedSignature = '';
    return null;
  }

  const signature = `${creds.url}::${creds.anonKey}`;
  if (cachedClient && cachedSignature === signature) {
    return cachedClient;
  }

  cachedClient = createClient(creds.url, creds.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  });
  cachedSignature = signature;
  return cachedClient;
}
