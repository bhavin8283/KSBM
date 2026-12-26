import { loadAssets, saveAssets } from '../modules/assets/storage';
import type { StoreAsset } from '../modules/assets/types';
import type { ATMModuleState } from '../modules/atm-cash/types';
import {
  loadATMModuleState,
  mergeBusinessConfig,
  saveATMModuleState,
} from '../modules/atm-cash/utils/storage';
import {
  loadStoreSocialState,
  saveStoreSocialState,
  type StoreSocialPersistedState,
} from '../modules/fb-posts/services/storeSocialApi';
import {
  applyRemotePosLocalState,
  loadPosLocalState,
} from '../modules/pos-orders/services/posApiClient';
import {
  applyRemoteTempLogPayload,
  loadTempLogCloudPayload,
  type TempLogCloudPayload,
} from '../modules/temp-logs/utils/syncStorage';
import type { BusinessConfig } from '../types';
import {
  bootstrapModuleState,
  registerModuleSyncHandlers,
  subscribeModuleState,
} from './supabaseSync';

export function initKsbmModuleCloudSync(businessConfig: BusinessConfig): () => void {
  const writeAssets = (remote: StoreAsset[]) => {
    if (!Array.isArray(remote)) return;
    saveAssets(remote, { skipCloudSync: true });
  };

  const writeAtm = (remote: ATMModuleState) => {
    if (!remote || typeof remote !== 'object') return;
    const normalized: ATMModuleState = {
      inventory: {
        expectedNotes20: Number(remote.inventory?.expectedNotes20) || 0,
        expectedNotes50: Number(remote.inventory?.expectedNotes50) || 0,
      },
      transactions: Array.isArray(remote.transactions) ? remote.transactions : [],
      settings: mergeBusinessConfig(
        remote.settings ?? loadATMModuleState(businessConfig).settings,
        businessConfig
      ),
    };
    saveATMModuleState(normalized, businessConfig.storeId, { skipCloudSync: true });
  };

  const writeTempLogs = (remote: TempLogCloudPayload) => {
    if (!remote || typeof remote !== 'object') return;
    applyRemoteTempLogPayload(remote);
  };

  const writeFbPosts = (remote: StoreSocialPersistedState) => {
    if (!remote || typeof remote !== 'object') return;
    saveStoreSocialState(remote, { skipCloudSync: true });
  };

  const writePosCache = (remote: unknown) => {
    if (!remote || typeof remote !== 'object') return;
    applyRemotePosLocalState(remote as Record<string, unknown>);
  };

  registerModuleSyncHandlers('assets', () => loadAssets(), writeAssets);
  registerModuleSyncHandlers('atm_cash', () => loadATMModuleState(businessConfig), writeAtm);
  registerModuleSyncHandlers(
    'temp_logs',
    () => loadTempLogCloudPayload(businessConfig),
    writeTempLogs
  );
  registerModuleSyncHandlers(
    'fb_posts',
    () => loadStoreSocialState(businessConfig),
    writeFbPosts
  );
  registerModuleSyncHandlers('pos_cache', () => loadPosLocalState(businessConfig), writePosCache);

  void bootstrapModuleState('assets', loadAssets(), writeAssets);
  void bootstrapModuleState('atm_cash', loadATMModuleState(businessConfig), writeAtm);
  void bootstrapModuleState('temp_logs', loadTempLogCloudPayload(businessConfig), writeTempLogs);
  void bootstrapModuleState('fb_posts', loadStoreSocialState(businessConfig), writeFbPosts);
  void bootstrapModuleState('pos_cache', loadPosLocalState(businessConfig), writePosCache);

  const unsubs = [
    subscribeModuleState('assets', writeAssets),
    subscribeModuleState('atm_cash', writeAtm),
    subscribeModuleState('temp_logs', writeTempLogs),
    subscribeModuleState('fb_posts', writeFbPosts),
    subscribeModuleState('pos_cache', writePosCache),
  ];

  return () => {
    unsubs.forEach((unsub) => unsub());
  };
}
