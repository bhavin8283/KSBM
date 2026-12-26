import { formatISODateAU } from '../../shared/formatters';
import { syncModuleState, uploadKsbmMedia } from '../../shared/supabaseSync';
import type { AssetRegisterSummary } from '../../types';
import { ASSETS_STORAGE_KEY, createSeedAssets, formatAssetTag } from './seedAssets';
import type { AssetAttachment, AssetRegisterBackup, StoreAsset } from './types';

export function getNextAssetTag(assets: StoreAsset[]): string {
  let maxNum = 0;
  for (const asset of assets) {
    const match = /KS-AST-(\d+)/i.exec(asset.assetTag || '');
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return formatAssetTag(Math.max(maxNum + 1, assets.length + 1));
}

export function loadAssets(): StoreAsset[] {
  try {
    const raw = localStorage.getItem(ASSETS_STORAGE_KEY);
    if (!raw) {
      const seeded = createSeedAssets();
      saveAssets(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      const seeded = createSeedAssets();
      saveAssets(seeded);
      return seeded;
    }
    return (parsed as StoreAsset[]).map((item) => ({
      ...item,
      notes: typeof item.notes === 'string' ? item.notes : '',
    }));
  } catch {
    return createSeedAssets();
  }
}

export function saveAssets(
  assets: StoreAsset[],
  options?: { skipCloudSync?: boolean; actorName?: string }
): { ok: boolean; error?: string } {
  try {
    localStorage.setItem(ASSETS_STORAGE_KEY, JSON.stringify(assets));
    if (!options?.skipCloudSync) {
      syncModuleState('assets', assets, options?.actorName || 'Asset Register');
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error:
        'Browser storage limit reached. Remove or compress large photo/PDF attachments before adding more files.',
    };
  }
}

export function resetAssetsToSeed(actorName: string): StoreAsset[] {
  const seeded = createSeedAssets(actorName);
  saveAssets(seeded, { actorName });
  return seeded;
}

export function isServiceDueOrOverdue(asset: StoreAsset, daysWindow = 14): 'overdue' | 'due_soon' | 'ok' | 'none' {
  if (!asset.nextServiceDueDate) return 'none';
  if (asset.status === 'Sold' || asset.status === 'Removed') return 'none';

  const todayIso = formatISODateAU(new Date());
  if (!todayIso) return 'none';

  const todayMs = Date.parse(`${todayIso}T00:00:00`);
  const dueMs = Date.parse(`${asset.nextServiceDueDate}T00:00:00`);
  if (Number.isNaN(todayMs) || Number.isNaN(dueMs)) return 'none';

  const diffDays = Math.ceil((dueMs - todayMs) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'overdue';
  if (diffDays <= daysWindow) return 'due_soon';
  return 'ok';
}

export function hasMissingPhotoOrInvoice(asset: StoreAsset): boolean {
  const hasPhoto = asset.attachments.some((att) => att.kind === 'photo');
  const hasInvoice = asset.attachments.some((att) => att.kind === 'invoice');
  return !hasPhoto || !hasInvoice;
}

export function computeAssetSummary(assets: StoreAsset[]): AssetRegisterSummary {
  let activeCount = 0;
  let brokenOrInactiveCount = 0;
  let serviceDueCount = 0;
  let missingDocsCount = 0;

  for (const asset of assets) {
    if (asset.status === 'Active') activeCount += 1;
    if (asset.status === 'Broken' || asset.status === 'Inactive') brokenOrInactiveCount += 1;
    const svc = isServiceDueOrOverdue(asset);
    if (svc === 'overdue' || svc === 'due_soon') serviceDueCount += 1;
    if (asset.status === 'Active' && hasMissingPhotoOrInvoice(asset)) {
      missingDocsCount += 1;
    }
  }

  return {
    totalAssets: assets.length,
    activeCount,
    brokenOrInactiveCount,
    serviceDueCount,
    missingDocsCount,
  };
}

export function getAssetRegisterDashboardSummary(): AssetRegisterSummary {
  return computeAssetSummary(loadAssets());
}

export function getStorageUsageInfo(): {
  assetsBytes: number;
  attachmentsBytes: number;
  quotaBytes: number;
  usagePercent: number;
} {
  let assetsBytes = 0;
  try {
    const raw = localStorage.getItem(ASSETS_STORAGE_KEY) || '';
    assetsBytes = new Blob([raw]).size;
  } catch {
    assetsBytes = 0;
  }
  const assets = loadAssets();
  const attachmentsBytes = assets.reduce(
    (sum, asset) =>
      sum +
      asset.attachments.reduce((aSum, att) => {
        if (att.dataUrl.startsWith('http://') || att.dataUrl.startsWith('https://')) {
          return aSum;
        }
        return aSum + (att.sizeBytes || att.dataUrl.length);
      }, 0),
    0
  );
  const quotaBytes = 4.5 * 1024 * 1024;
  return {
    assetsBytes,
    attachmentsBytes,
    quotaBytes,
    usagePercent: Math.min(100, Math.round((assetsBytes / quotaBytes) * 100)),
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function parseAssetBackupJson(rawText: string): {
  ok: boolean;
  assets?: StoreAsset[];
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawText) as Partial<AssetRegisterBackup> | StoreAsset[];
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && Array.isArray(parsed.assets)
        ? parsed.assets
        : null;

    if (!list || list.length === 0) {
      return { ok: false, error: 'Backup file does not contain any asset records.' };
    }

    const valid = list.every(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.productSpecs === 'string' &&
        typeof item.brand === 'string'
    );

    if (!valid) {
      return { ok: false, error: 'Invalid asset record structure inside JSON backup.' };
    }

    return {
      ok: true,
      assets: list.map((item) => ({
        ...item,
        notes: typeof item.notes === 'string' ? item.notes : '',
      })),
    };
  } catch {
    return { ok: false, error: 'Could not parse JSON backup file.' };
  }
}

export async function processAttachmentFile(
  file: File,
  kind: 'photo' | 'invoice',
  actorName: string
): Promise<{ attachment?: AssetAttachment; error?: string }> {
  const isImage = file.type.startsWith('image/');
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

  if (!isImage && !isPdf) {
    return { error: `Unsupported file type "${file.name}". Upload PNG, JPG, WebP, or PDF files.` };
  }

  if (isPdf && file.size > 4 * 1024 * 1024) {
    return {
      error: `PDF "${file.name}" is ${formatBytes(file.size)}. Keep PDF receipts under 4 MB.`,
    };
  }

  try {
    const uploaded = await uploadKsbmMedia(file, `assets/${kind}`);

    return {
      attachment: {
        id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        kind,
        name: file.name,
        mimeType: isImage ? file.type || 'image/jpeg' : 'application/pdf',
        sizeBytes: uploaded.sizeBytes,
        dataUrl: uploaded.url,
        uploadedAt: new Date().toISOString(),
        uploadedBy: actorName,
      },
    };
  } catch {
    return { error: `Failed to read attachment "${file.name}".` };
  }
}
