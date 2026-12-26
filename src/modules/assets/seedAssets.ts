import type { AcquisitionType, AssetCategory, StoreAsset } from './types';

export const ASSETS_STORAGE_KEY = 'ksbm_assets_register_v1';

interface SeedAssetRow {
  tagNumber: number;
  purchaseDate: string; // YYYY-MM-DD or ''
  acquisitionType: AcquisitionType;
  category: AssetCategory;
  productSpecs: string;
  brand: string;
  model: string;
  serialNo: string;
  location: string;
}

const RAW_SEED_ROWS: SeedAssetRow[] = [
  {
    tagNumber: 1,
    purchaseDate: '2023-11-15',
    acquisitionType: 'Purchased',
    category: 'FRIDGE',
    productSpecs: 'GLASS DOOR FRIDGE',
    brand: 'ATOSA',
    model: 'P1000WB',
    serialNo: 'P1000WB2204346',
    location: 'Shop Floor',
  },
  {
    tagNumber: 2,
    purchaseDate: '2023-11-15',
    acquisitionType: 'Purchased',
    category: 'FREEZER',
    productSpecs: 'GLASS DOOR FREEZER',
    brand: 'POLAR',
    model: 'GH507-A-02',
    serialNo: 'GH507-A-02 22033420',
    location: 'Shop Floor',
  },
  {
    tagNumber: 3,
    purchaseDate: '2022-09-19',
    acquisitionType: 'Purchased',
    category: 'FRIDGE',
    productSpecs: 'DISPLAY FRIDGE',
    brand: 'SKOPE',
    model: 'FDM1500i',
    serialNo: 'FDM1500I-A091017378',
    location: 'Shop Floor',
  },
  {
    tagNumber: 4,
    purchaseDate: '2024-01-12',
    acquisitionType: 'Purchased',
    category: 'WARMER',
    productSpecs: 'PID DISPLAY WARMER',
    brand: 'FED',
    model: 'HTH160N',
    serialNo: 'HTH160N 20218831',
    location: 'Front Counter',
  },
  {
    tagNumber: 5,
    purchaseDate: '2022-03-17',
    acquisitionType: 'Purchased',
    category: 'COFFEE MACHINE',
    productSpecs: 'TWO GROUP COFFEE MACHINE',
    brand: 'EXPOBAR',
    model: 'MI-C-2GR',
    serialNo: '62101092',
    location: 'Coffee Bar',
  },
  {
    tagNumber: 6,
    purchaseDate: '2022-03-17',
    acquisitionType: 'Purchased',
    category: 'COFFEE GRINDER',
    productSpecs: 'COFFEE GRINDER',
    brand: 'MAZZER',
    model: 'SUPER JOLLY AUT',
    serialNo: '1139783',
    location: 'Coffee Bar',
  },
  {
    tagNumber: 7,
    purchaseDate: '2023-11-09',
    acquisitionType: 'Purchased',
    category: 'FRIDGE',
    productSpecs: 'GLASS DOOR FRIDGE',
    brand: 'SKOPE',
    model: 'TCE1000N',
    serialNo: 'HA220513717',
    location: 'Shop Floor',
  },
  {
    tagNumber: 8,
    purchaseDate: '2023-03-10',
    acquisitionType: 'Purchased',
    category: 'FREEZER',
    productSpecs: 'CHEST FREEZER',
    brand: 'HISENSE',
    model: 'HRCF500',
    serialNo: 'H2CF001LB502',
    location: 'Shop Floor',
  },
  {
    tagNumber: 9,
    purchaseDate: '2023-03-10',
    acquisitionType: 'Purchased',
    category: 'FREEZER',
    productSpecs: 'CHEST FREEZER',
    brand: 'HISENSE',
    model: 'HRCF500',
    serialNo: 'H04F0120LD12G',
    location: 'Shop Floor',
  },
  {
    tagNumber: 10,
    purchaseDate: '2023-05-01',
    acquisitionType: 'Purchased',
    category: 'DEEPFRYER',
    productSpecs: 'LPG DEEPFRYER',
    brand: 'FRYMAX',
    model: 'RC300ELPG',
    serialNo: '9354525011470',
    location: 'Kitchen',
  },
  {
    tagNumber: 11,
    purchaseDate: '2023-03-27',
    acquisitionType: 'Purchased',
    category: 'LPG GRIDDLE',
    productSpecs: 'LPG GRIDDLE',
    brand: 'GOLDSTEIN',
    model: 'GPGDB24',
    serialNo: '96327LP',
    location: 'Kitchen',
  },
  {
    tagNumber: 12,
    purchaseDate: '2024-03-01',
    acquisitionType: 'Purchased',
    category: 'CUP SEALER',
    productSpecs: 'ELECTRIC CUP SEALER MACHINE',
    brand: 'VEVOR',
    model: 'BM-905',
    serialNo: '2312015860T0017',
    location: 'Coffee Bar',
  },
  {
    tagNumber: 13,
    purchaseDate: '',
    acquisitionType: 'Came With Store',
    category: 'AIR CONDITIONER',
    productSpecs: 'SPLIT SYSTEM AIR CONDITIONER',
    brand: 'LG',
    model: 'S30AHP',
    serialNo: '510KAFX00611',
    location: 'Shop Floor',
  },
  {
    tagNumber: 14,
    purchaseDate: '',
    acquisitionType: 'Came With Store',
    category: 'AIR CONDITIONER',
    productSpecs: 'SPLIT SYSTEM AIR CONDITIONER',
    brand: 'LG',
    model: 'S30AHP',
    serialNo: '510KAMZ00747',
    location: 'Shop Floor',
  },
  {
    tagNumber: 15,
    purchaseDate: '',
    acquisitionType: 'Came With Store',
    category: 'AIR CONDITIONER',
    productSpecs: 'SPLIT SYSTEM AIR CONDITIONER',
    brand: 'PANASONIC',
    model: 'CS-C28DKR',
    serialNo: '7150100645',
    location: 'Shop Floor',
  },
  {
    tagNumber: 16,
    purchaseDate: '',
    acquisitionType: 'Came With Store',
    category: 'AIR CONDITIONER',
    productSpecs: 'SPLIT SYSTEM AIR CONDITIONER',
    brand: 'PANASONIC',
    model: 'CS-C28DKR',
    serialNo: 'HIDDEN (KITCHEN)',
    location: 'Kitchen',
  },
  {
    tagNumber: 17,
    purchaseDate: '2022-09-17',
    acquisitionType: 'Purchased',
    category: 'TV',
    productSpecs: '50" 4K UHD LED SMART TV',
    brand: 'KOGAN',
    model: 'RT9220',
    serialNo: 'KALED50RT9220SVAA1627',
    location: 'Front Counter',
  },
  {
    tagNumber: 18,
    purchaseDate: '2022-09-18',
    acquisitionType: 'Purchased',
    category: 'TV',
    productSpecs: '50" 4K UHD LED SMART TV',
    brand: 'KOGAN',
    model: 'RT9220',
    serialNo: 'KALED50RT9220SVAA1628',
    location: 'Front Counter',
  },
  {
    tagNumber: 19,
    purchaseDate: '2022-10-02',
    acquisitionType: 'Purchased',
    category: 'CCTV',
    productSpecs: 'HIKVISION 16 CAMERA NVR',
    brand: 'HIKVISION',
    model: 'DS-7616NI-K2',
    serialNo: '16P1620210803CCRRG45637024W',
    location: 'Back Storeroom',
  },
];

export function formatAssetTag(num: number): string {
  return `KS-AST-${String(num).padStart(3, '0')}`;
}

export function createSeedAssets(actorName = 'System Seed'): StoreAsset[] {
  const nowIso = new Date().toISOString();

  return RAW_SEED_ROWS.map((row) => {
    const assetTag = formatAssetTag(row.tagNumber);
    return {
      id: `asset-${String(row.tagNumber).padStart(3, '0')}`,
      assetTag,
      category: row.category,
      productSpecs: row.productSpecs,
      brand: row.brand,
      model: row.model,
      serialNo: row.serialNo,
      acquisitionType: row.acquisitionType,
      purchaseDate: row.purchaseDate,
      purchasePriceAud: null,
      supplierName: '',
      supplierPhone: '',
      warrantyExpiryDate: '',
      location: row.location,
      status: 'Active',
      statusChangeDate: '',
      disposalValueAud: null,
      disposalReasonOrParty: '',
      lastServiceDate: '',
      nextServiceDueDate: '',
      serviceNotes: '',
      notes: '',
      serviceHistory: [],
      attachments: [],
      auditTrail: [
        {
          id: `aud-seed-${row.tagNumber}`,
          timestamp: nowIso,
          actor: actorName,
          action: 'Created',
          toStatus: 'Active',
          note:
            row.acquisitionType === 'Came With Store'
              ? 'Pre-seeded Kwik Stop asset (Came With Store)'
              : `Pre-seeded Kwik Stop asset (Purchased ${row.purchaseDate})`,
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  });
}
