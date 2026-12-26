import { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  Database,
  Edit3,
  Package,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import schemaSqlText from '../../../../supabase/schema.sql?raw';
import { MasterSettingsBanner } from '../../../components/MasterSettingsBanner';
import type { BusinessConfig } from '../../../types';
import { resolveEmailRelayConfig } from '../../../services/emailService';
import type { BotgCustomer, BotgProduct, BotgSettings } from '../types';
import { BotgLogo } from './BotgLogo';

export type SettingsTabKey = 'business' | 'customers' | 'products';

interface SettingsViewProps {
  initialTab?: SettingsTabKey;
  settings: BotgSettings;
  businessConfig: BusinessConfig;
  canOpenMasterSettings: boolean;
  onOpenMasterSettings?: () => void;
  customers: BotgCustomer[];
  products: BotgProduct[];
  syncMode: 'supabase' | 'local';
  schemaMissing: boolean;
  onSaveSettings: (next: BotgSettings) => Promise<void>;
  onUploadLogo: (file: File) => Promise<string | null>;
  onSaveCustomer: (customer: Omit<BotgCustomer, 'id'> & { id?: string }) => Promise<void>;
  onDeleteCustomer: (id: string) => Promise<void>;
  onSaveProduct: (product: Omit<BotgProduct, 'id'> & { id?: string }) => Promise<void>;
  onDeleteProduct: (id: string) => Promise<void>;
}

const PRESET_UNITS = ['Cup', 'Bag'] as const;

export function SettingsView({
  initialTab = 'business',
  settings,
  businessConfig,
  canOpenMasterSettings,
  onOpenMasterSettings,
  customers,
  products,
  syncMode,
  schemaMissing,
  onSaveSettings,
  onUploadLogo,
  onSaveCustomer,
  onDeleteCustomer,
  onSaveProduct,
  onDeleteProduct,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabKey>(initialTab);
  const [bizForm, setBizForm] = useState<BotgSettings>(settings);

  useEffect(() => {
    setBizForm(settings);
  }, [settings]);

  const [savingBiz, setSavingBiz] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [copiedSqlNotice, setCopiedSqlNotice] = useState(false);

  // Customers state
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<BotgCustomer | null>(null);
  const [custAccount, setCustAccount] = useState('');
  const [custName, setCustName] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [savingCust, setSavingCust] = useState(false);
  const [confirmDeleteCust, setConfirmDeleteCust] = useState<BotgCustomer | null>(null);

  // Products state
  const [productSearch, setProductSearch] = useState('');
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<BotgProduct | null>(null);
  const [prodName, setProdName] = useState('');
  const [unitPreset, setUnitPreset] = useState<'Cup' | 'Bag' | 'Custom'>('Cup');
  const [customUnit, setCustomUnit] = useState('');
  const [savingProd, setSavingProd] = useState(false);
  const [confirmDeleteProd, setConfirmDeleteProd] = useState<BotgProduct | null>(null);

  const relayStatus = useMemo(
    () => resolveEmailRelayConfig(businessConfig, settings),
    [businessConfig, settings]
  );

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.account_number.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
    );
  }, [customers, customerSearch]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) || p.unit.toLowerCase().includes(q)
    );
  }, [products, productSearch]);

  const handleBusinessSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBiz(true);
    try {
      await onSaveSettings(bizForm);
    } finally {
      setSavingBiz(false);
    }
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    try {
      const url = await onUploadLogo(file);
      if (url) {
        const next = { ...bizForm, logo_url: url };
        setBizForm(next);
        await onSaveSettings(next);
      }
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const openAddCustomer = () => {
    setEditingCustomer(null);
    setCustAccount('');
    setCustName('');
    setCustAddress('');
    setCustEmail('');
    setCustPhone('');
    setCustomerModalOpen(true);
  };

  const openEditCustomer = (c: BotgCustomer) => {
    setEditingCustomer(c);
    setCustAccount(c.account_number);
    setCustName(c.name);
    setCustAddress(c.address);
    setCustEmail(c.email);
    setCustPhone(c.phone);
    setCustomerModalOpen(true);
  };

  const handleCustomerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!custName.trim()) return;
    setSavingCust(true);
    try {
      await onSaveCustomer({
        id: editingCustomer?.id,
        account_number: custAccount,
        name: custName,
        address: custAddress,
        email: custEmail,
        phone: custPhone,
        created_at: editingCustomer?.created_at,
      });
      setCustomerModalOpen(false);
    } finally {
      setSavingCust(false);
    }
  };

  const openAddProduct = () => {
    setEditingProduct(null);
    setProdName('');
    setUnitPreset('Cup');
    setCustomUnit('');
    setProductModalOpen(true);
  };

  const openEditProduct = (p: BotgProduct) => {
    setEditingProduct(p);
    setProdName(p.name);
    if (p.unit === 'Cup' || p.unit === 'Bag') {
      setUnitPreset(p.unit);
      setCustomUnit('');
    } else {
      setUnitPreset('Custom');
      setCustomUnit(p.unit);
    }
    setProductModalOpen(true);
  };

  const resolvedUnit =
    unitPreset === 'Custom' ? customUnit.trim() || 'Unit' : unitPreset;

  const handleProductSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prodName.trim()) return;
    if (unitPreset === 'Custom' && !customUnit.trim()) return;
    setSavingProd(true);
    try {
      await onSaveProduct({
        id: editingProduct?.id,
        name: prodName,
        unit: resolvedUnit,
        created_at: editingProduct?.created_at,
      });
      setProductModalOpen(false);
    } finally {
      setSavingProd(false);
    }
  };

  const handleCopySchemaHint = async () => {
    try {
      await navigator.clipboard.writeText(schemaSqlText);
      setCopiedSqlNotice(true);
      window.setTimeout(() => setCopiedSqlNotice(false), 2500);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="space-y-6 pb-8">
      <MasterSettingsBanner
        title="Email Relay, Timezone & Supabase Sync in KSBM Master Settings"
        description="Automated Email Relay URL, test email dispatch, regional timezone, and Supabase cloud credentials are managed centrally for all KSBM modules."
        statusPills={[
          {
            label: 'Email Relay',
            value: relayStatus.relayUrl ? 'Webhook Configured' : 'PDF + Mailto Fallback',
            tone: relayStatus.relayUrl ? 'emerald' : 'amber',
          },
          {
            label: 'Timezone',
            value: businessConfig.timezone || 'Australia/Brisbane',
            tone: 'slate',
          },
          {
            label: 'BOTG Tables',
            value:
              syncMode === 'supabase'
                ? 'Supabase Realtime'
                : schemaMissing
                  ? 'Schema Pending'
                  : 'Local Storage',
            tone: syncMode === 'supabase' ? 'emerald' : 'slate',
          },
        ]}
        canOpenMasterSettings={canOpenMasterSettings}
        onOpenMasterSettings={onOpenMasterSettings}
      />

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
            Boba On The Go · Trading Profile &amp; Catalog
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage trading details, logo, customer accounts, and wholesale product catalog
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('business')}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'business'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Trading Profile</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('customers')}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'customers'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Customers ({customers.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('products')}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'products'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            <span>Products ({products.length})</span>
          </button>
        </div>
      </div>

      {/* TAB 1: TRADING PROFILE */}
      {activeTab === 'business' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleBusinessSave(e)}
            className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-center gap-5 pb-6 border-b border-slate-200">
              <div className="w-20 h-20 rounded-2xl border border-slate-200 bg-slate-50 flex items-center justify-center p-2 shrink-0">
                <BotgLogo
                  logoUrl={bizForm.logo_url}
                  businessName={bizForm.business_name}
                  className="w-16 h-16"
                />
              </div>

              <div className="space-y-2">
                <div className="text-sm font-semibold text-slate-900">
                  Trading Logo (Boba On The Go)
                </div>
                <p className="text-xs text-slate-500">
                  Uploaded to <code className="font-mono">botg-assets</code> storage and printed on A4 Dockets &amp; 80mm Packing Slips.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <label className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingLogo ? 'Uploading...' : 'Upload Logo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleLogoFileChange(e)}
                      disabled={uploadingLogo}
                      className="sr-only"
                    />
                  </label>
                  {bizForm.logo_url && (
                    <button
                      type="button"
                      onClick={() => setBizForm((prev) => ({ ...prev, logo_url: null }))}
                      className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                    >
                      Remove Logo
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5 sm:col-span-2">
                <label
                  htmlFor="biz-name"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Trading / Business Name
                </label>
                <input
                  id="biz-name"
                  type="text"
                  required
                  value={bizForm.business_name}
                  onChange={(e) =>
                    setBizForm((prev) => ({ ...prev, business_name: e.target.value }))
                  }
                  placeholder="Boba On The Go"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label
                  htmlFor="biz-address"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Dispatch / Business Address
                </label>
                <textarea
                  id="biz-address"
                  rows={2}
                  value={bizForm.address}
                  onChange={(e) =>
                    setBizForm((prev) => ({ ...prev, address: e.target.value }))
                  }
                  placeholder="e.g. Townsville QLD 4810"
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="biz-phone"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Phone
                </label>
                <input
                  id="biz-phone"
                  type="tel"
                  value={bizForm.phone}
                  onChange={(e) =>
                    setBizForm((prev) => ({ ...prev, phone: e.target.value }))
                  }
                  placeholder="0400 000 000"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="biz-email"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Dispatch Email
                </label>
                <input
                  id="biz-email"
                  type="email"
                  value={bizForm.email}
                  onChange={(e) =>
                    setBizForm((prev) => ({ ...prev, email: e.target.value }))
                  }
                  placeholder="orders@bobaonthego.com.au"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label
                  htmlFor="biz-account-email"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Account Email (Invoicing Copy on Delivered Dockets)
                </label>
                <input
                  id="biz-account-email"
                  type="email"
                  value={bizForm.account_email}
                  onChange={(e) =>
                    setBizForm((prev) => ({ ...prev, account_email: e.target.value }))
                  }
                  placeholder="accounts@bobaonthego.com.au"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                />
                <p className="text-xs text-slate-500">
                  When a docket is emailed or marked delivered, the customer receives their copy and a separate accounting copy is sent here with fixed subject{' '}
                  <code className="font-mono text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">
                    BOTG Delivery Docket [Customer Name]
                  </code>{' '}
                  for email filtering (Make.com / Xero sales invoicing).
                </p>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={savingBiz}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {savingBiz ? 'Saving...' : 'Save Trading Profile'}
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Database className="w-5 h-5 text-slate-500 mt-0.5 shrink-0" />
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-900">
                  {syncMode === 'supabase' && !schemaMissing
                    ? 'Connected to Supabase Realtime (botg_* tables)'
                    : syncMode === 'supabase' && schemaMissing
                      ? 'Connected to Supabase Cloud Sync (ksbm_module_records)'
                      : schemaMissing
                        ? 'Supabase Connected — BOTG Tables Not Yet Created'
                        : 'Local Browser Persistence Mode'}
                </div>
                <p className="text-xs text-slate-500">
                  {syncMode === 'supabase' && !schemaMissing
                    ? 'Dockets, customers, products, and BOTG trading details sync across phones, tablets, and desktops.'
                    : syncMode === 'supabase' && schemaMissing
                      ? 'Multi-device cloud sync is active via ksbm_module_records. Optionally copy & run schema.sql in Supabase SQL Editor to upgrade to dedicated botg_* tables and botg-assets storage.'
                      : schemaMissing
                        ? 'Run supabase/schema.sql in your Supabase SQL Editor to activate multi-device Realtime sync for Delivery Dockets.'
                        : 'Configure Supabase in Master Admin Settings (VITE_SUPABASE_URL & ANON KEY) and run supabase/schema.sql.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleCopySchemaHint()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shrink-0 cursor-pointer"
            >
              {copiedSqlNotice ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedSqlNotice ? 'Copied schema.sql' : 'Copy schema.sql'}</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: CUSTOMERS */}
      {activeTab === 'customers' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Search customers by name, account #, phone, or email..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 focus:bg-white focus:border-amber-600 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={openAddCustomer}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Customer</span>
            </button>
          </div>

          {filteredCustomers.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <Users className="w-9 h-9 text-slate-300 mx-auto stroke-[1.5]" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-800">
                  {customerSearch ? 'No customers match your search' : 'No customers added yet'}
                </p>
                <p className="text-xs text-slate-500">
                  Add customer accounts to populate the delivery docket dropdown.
                </p>
              </div>
              {!customerSearch && (
                <button
                  type="button"
                  onClick={openAddCustomer}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add First Customer</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredCustomers.map((c) => (
                <div
                  key={c.id}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-sm font-semibold text-slate-900">
                        {c.name}
                      </span>
                      {c.account_number && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-xs font-mono text-slate-600 tabular-nums">
                            Acc #{c.account_number}
                          </span>
                        </>
                      )}
                    </div>
                    {c.address && (
                      <div className="text-xs text-slate-500 truncate">{c.address}</div>
                    )}
                    <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5">
                      {c.phone && <span className="tabular-nums">{c.phone}</span>}
                      {c.email && <span>{c.email}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditCustomer(c)}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteCust(c)}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-100 text-red-700 cursor-pointer"
                      aria-label={`Delete ${c.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PRODUCTS */}
      {activeTab === 'products' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Search products by name or unit..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 focus:bg-white focus:border-amber-600 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={openAddProduct}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Product</span>
            </button>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <Package className="w-9 h-9 text-slate-300 mx-auto stroke-[1.5]" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-800">
                  {productSearch ? 'No products match your search' : 'No products added yet'}
                </p>
                <p className="text-xs text-slate-500">
                  Add your boba drinks, pearls, syrups, and supplies with Cup, Bag, or custom units.
                </p>
              </div>
              {!productSearch && (
                <button
                  type="button"
                  onClick={openAddProduct}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add First Product</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredProducts.map((p) => (
                <div
                  key={p.id}
                  className="p-4 sm:px-5 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0 flex items-center gap-3">
                    <span className="text-sm font-semibold text-slate-900 truncate">
                      {p.name}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-xs font-medium text-slate-600 whitespace-nowrap">
                      Unit: {p.unit}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditProduct(p)}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteProd(p)}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-100 text-red-700 cursor-pointer"
                      aria-label={`Delete ${p.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CUSTOMER ADD / EDIT MODAL */}
      {customerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={editingCustomer ? 'Edit Customer' : 'Add Customer'}
        >
          <form
            onSubmit={(e) => void handleCustomerSubmit(e)}
            className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingCustomer ? 'Edit Customer' : 'Add Customer'}
              </h3>
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                aria-label="Close customer modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Account Number
                </label>
                <input
                  type="text"
                  value={custAccount}
                  onChange={(e) => setCustAccount(e.target.value)}
                  placeholder="e.g. ACC-104"
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Customer Name *
                </label>
                <input
                  type="text"
                  required
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  placeholder="Business or store name"
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Address
                </label>
                <textarea
                  rows={2}
                  value={custAddress}
                  onChange={(e) => setCustAddress(e.target.value)}
                  placeholder="Street address, suburb, QLD"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Email Address
                </label>
                <input
                  type="email"
                  value={custEmail}
                  onChange={(e) => setCustEmail(e.target.value)}
                  placeholder="accounts@customer.com.au"
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Phone
                </label>
                <input
                  type="tel"
                  value={custPhone}
                  onChange={(e) => setCustPhone(e.target.value)}
                  placeholder="0400 000 000"
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm focus:border-amber-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCust || !custName.trim()}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {savingCust ? 'Saving...' : editingCustomer ? 'Save Changes' : 'Add Customer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PRODUCT ADD / EDIT MODAL */}
      {productModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={editingProduct ? 'Edit Product' : 'Add Product'}
        >
          <form
            onSubmit={(e) => void handleProductSubmit(e)}
            className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingProduct ? 'Edit Product' : 'Add Product'}
              </h3>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                aria-label="Close product modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Product Name *
                </label>
                <input
                  type="text"
                  required
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  placeholder="e.g. Brown Sugar Boba Cup or Tapioca Pearls 3kg"
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-700">Unit *</span>
                <div className="grid grid-cols-3 gap-2">
                  {[...PRESET_UNITS, 'Custom' as const].map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setUnitPreset(option)}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-sm font-semibold transition-colors cursor-pointer ${
                        unitPreset === option
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {option}
                    </button>
                  ))}
                </div>

                {unitPreset === 'Custom' && (
                  <input
                    type="text"
                    required
                    value={customUnit}
                    onChange={(e) => setCustomUnit(e.target.value)}
                    placeholder="Enter custom unit (e.g. Box, Carton, Tub, Kg)"
                    className="w-full min-h-[44px] mt-2 px-3 py-2 border border-slate-300 rounded-xl text-sm focus:border-amber-600 focus:outline-none"
                  />
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  savingProd ||
                  !prodName.trim() ||
                  (unitPreset === 'Custom' && !customUnit.trim())
                }
                className="min-h-[44px] px-5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {savingProd ? 'Saving...' : editingProduct ? 'Save Changes' : 'Add Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CONFIRM DELETE CUSTOMER */}
      {confirmDeleteCust && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              Delete Customer {confirmDeleteCust.name}?
            </h3>
            <p className="text-sm text-slate-600">
              Existing historical dockets will keep their saved customer snapshot, but this customer will no longer appear in the dropdown.
            </p>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteCust(null)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDeleteCust.id;
                  setConfirmDeleteCust(null);
                  await onDeleteCustomer(id);
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
              >
                Delete Customer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE PRODUCT */}
      {confirmDeleteProd && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              Delete Product {confirmDeleteProd.name}?
            </h3>
            <p className="text-sm text-slate-600">
              Past dockets referencing this product remain intact, but it will be removed from the product picker.
            </p>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteProd(null)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDeleteProd.id;
                  setConfirmDeleteProd(null);
                  await onDeleteProduct(id);
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
              >
                Delete Product
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
