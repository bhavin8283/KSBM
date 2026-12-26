export type AssetCategory =
  | 'FRIDGE'
  | 'FREEZER'
  | 'WARMER'
  | 'COFFEE MACHINE'
  | 'COFFEE GRINDER'
  | 'DEEPFRYER'
  | 'LPG GRIDDLE'
  | 'CUP SEALER'
  | 'AIR CONDITIONER'
  | 'TV'
  | 'CCTV'
  | 'POS / ATM HARDWARE'
  | 'OTHER';

export const ASSET_CATEGORIES: AssetCategory[] = [
  'FRIDGE',
  'FREEZER',
  'WARMER',
  'COFFEE MACHINE',
  'COFFEE GRINDER',
  'DEEPFRYER',
  'LPG GRIDDLE',
  'CUP SEALER',
  'AIR CONDITIONER',
  'TV',
  'CCTV',
  'POS / ATM HARDWARE',
  'OTHER',
];

export type AssetStatus = 'Active' | 'Inactive' | 'Sold' | 'Broken' | 'Removed';

export const ASSET_STATUSES: AssetStatus[] = [
  'Active',
  'Inactive',
  'Sold',
  'Broken',
  'Removed',
];

export type AcquisitionType = 'Purchased' | 'Came With Store';

export const ASSET_LOCATIONS = [
  'Front Counter',
  'Shop Floor',
  'Coffee Bar',
  'Kitchen',
  'Back Storeroom',
  'External / Roof',
] as const;

export type AttachmentKind = 'photo' | 'invoice';

export interface AssetAttachment {
  id: string;
  kind: AttachmentKind;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface AssetServiceEntry {
  id: string;
  date: string; // YYYY-MM-DD
  technician: string;
  summary: string;
  costAud?: number | null;
  nextDueDate?: string; // YYYY-MM-DD
  loggedBy: string;
  loggedAt: string;
}

export interface AssetAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: 'Created' | 'Updated' | 'Status Changed' | 'Service Logged' | 'Attachment Added' | 'Attachment Removed';
  fromStatus?: AssetStatus;
  toStatus?: AssetStatus;
  statusChangeDate?: string;
  disposalValueAud?: number | null;
  partyOrReason?: string;
  note: string;
}

export interface StoreAsset {
  id: string;
  assetTag: string;
  category: AssetCategory;
  productSpecs: string;
  brand: string;
  model: string;
  serialNo: string;
  acquisitionType: AcquisitionType;
  purchaseDate: string; // YYYY-MM-DD or '' when Came With Store
  purchasePriceAud: number | null;
  supplierName: string;
  supplierPhone: string;
  warrantyExpiryDate: string; // YYYY-MM-DD or ''
  location: string;
  status: AssetStatus;
  statusChangeDate: string; // YYYY-MM-DD or ''
  disposalValueAud: number | null;
  disposalReasonOrParty: string;
  lastServiceDate: string; // YYYY-MM-DD or ''
  nextServiceDueDate: string; // YYYY-MM-DD or ''
  serviceNotes: string;
  notes?: string;
  serviceHistory: AssetServiceEntry[];
  attachments: AssetAttachment[];
  auditTrail: AssetAuditEntry[];
  createdAt: string;
  updatedAt: string;
}

export type AssetRecord = StoreAsset;

export interface AssetRegisterBackup {
  version: 1;
  exportedAt: string;
  storeId: string;
  assets: StoreAsset[];
}
