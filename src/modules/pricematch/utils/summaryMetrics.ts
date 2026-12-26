import type { BusinessConfig, PricematchSummary } from '../../../types';
import { INITIAL_PRODUCTS } from '../constants/mockData';
import type { CalculatedProduct, MarkupTiers, ProductItem } from '../types';
import { calculateProductDetails, getBrand, mapConfigMarkupTiers } from './pricing';

export const DEFAULT_LAST_SCRAPED = '13 Sep 2026 at 05:42 AM';

export function computeWholesaleDashboardSummary(params: {
  products: ProductItem[];
  markupTiers: MarkupTiers;
  hiddenBrands: string[];
  highSpreadThreshold: number;
  lastScrapedTime: string | null;
}): PricematchSummary {
  const { products, markupTiers, hiddenBrands, highSpreadThreshold, lastScrapedTime } = params;

  const calculated: CalculatedProduct[] = (products || []).map((p) =>
    calculateProductDetails(p, markupTiers)
  );

  const activeProducts = calculated.filter((p) => {
    if (!p.in_store) return false;
    const b = p.brand && p.brand.trim() ? p.brand.trim().toUpperCase() : getBrand(p.product_name);
    return !hiddenBrands.includes(b);
  });

  const averageSpread =
    activeProducts.length > 0
      ? Number(
          (activeProducts.reduce((sum, item) => sum + item.spread, 0) / activeProducts.length).toFixed(2)
        )
      : 0;

  const sortedBySpread = [...activeProducts].sort((a, b) => b.spread - a.spread);
  const topSpread = sortedBySpread[0] || null;

  const leaderCounts: Record<string, number> = {
    Trax: 0,
    Campbells: 0,
    'One Distribution': 0,
  };
  activeProducts.forEach((p) => {
    if (leaderCounts[p.cheapest_supplier] !== undefined) {
      leaderCounts[p.cheapest_supplier]++;
    }
  });
  const topLeaderEntry = Object.entries(leaderCounts).sort((a, b) => b[1] - a[1])[0];

  const highSpreadAlertCount = activeProducts.filter(
    (p) => p.spread >= highSpreadThreshold
  ).length;

  return {
    activeCatalogCount: activeProducts.length,
    totalCatalogCount: calculated.length,
    averageSpread,
    highSpreadAlertCount,
    maxSavingsOpportunity: topSpread
      ? {
          amount: topSpread.spread,
          productName: topSpread.product_name,
          cheapestSupplier: topSpread.cheapest_supplier,
        }
      : null,
    topCostLeader: topLeaderEntry
      ? { supplierName: topLeaderEntry[0], bestQuoteCount: topLeaderEntry[1] }
      : { supplierName: 'Trax', bestQuoteCount: 0 },
    lastScrapedTime: lastScrapedTime || DEFAULT_LAST_SCRAPED,
  };
}

export function getWholesaleDashboardSummary(businessConfig?: BusinessConfig): PricematchSummary {
  let products: ProductItem[] = INITIAL_PRODUCTS;
  try {
    const saved = localStorage.getItem('kwik_stop_products');
    if (saved) products = JSON.parse(saved);
  } catch {
    products = INITIAL_PRODUCTS;
  }

  const configDefaults = mapConfigMarkupTiers(businessConfig);
  let markupTiers: MarkupTiers = configDefaults;
  try {
    const saved = localStorage.getItem('kwik_stop_tiers');
    if (saved) markupTiers = { ...configDefaults, ...JSON.parse(saved) };
  } catch {
    markupTiers = configDefaults;
  }

  let hiddenBrands: string[] = [];
  try {
    const saved = localStorage.getItem('kwik_stop_hidden_brands');
    if (saved) hiddenBrands = JSON.parse(saved);
  } catch {
    hiddenBrands = [];
  }

  let lastScrapedTime = DEFAULT_LAST_SCRAPED;
  try {
    lastScrapedTime = localStorage.getItem('kwik_stop_last_scraped') || DEFAULT_LAST_SCRAPED;
  } catch {
    // Ignore storage error
  }

  const highSpreadThreshold = businessConfig?.pricematchConfig?.highSpreadAlertThreshold ?? 2.5;

  return computeWholesaleDashboardSummary({
    products,
    markupTiers,
    hiddenBrands,
    highSpreadThreshold,
    lastScrapedTime,
  });
}
