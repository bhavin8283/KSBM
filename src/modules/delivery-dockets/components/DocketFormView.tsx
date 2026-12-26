import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Plus,
  Save,
  Search,
  Settings as SettingsIcon,
  Trash2,
} from 'lucide-react';
import type {
  BotgCustomer,
  BotgDocket,
  BotgProduct,
  DocketLineItem,
  DocketLineType,
  SorReason,
} from '../types';
import {
  formatDateAU,
  formatTime12AU,
  getCurrentAestDateISO,
  getCurrentAestTime24,
  summarizeLineItems,
} from '../utils/docketFormatters';
import { SignaturePad } from './SignaturePad';

interface DocketFormViewProps {
  initialDraft: BotgDocket | null;
  nextDocketNumber: string;
  customers: BotgCustomer[];
  products: BotgProduct[];
  timeZone?: string;
  canMarkDelivered: boolean;
  canManageCatalog: boolean;
  onSaveDraft: (docket: Omit<BotgDocket, 'id'> & { id?: string }) => Promise<void>;
  onMarkDelivered: (docket: Omit<BotgDocket, 'id'> & { id?: string }) => Promise<void>;
  onCancel: () => void;
  onGoToSettings: (tab: 'customers' | 'products') => void;
}

function createEmptyRow(): DocketLineItem {
  return {
    id: `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    product_id: '',
    product_name: '',
    unit: 'Cup',
    quantity: 1,
    lineType: 'supplied',
    sorReason: '',
  };
}

export function DocketFormView({
  initialDraft,
  nextDocketNumber,
  customers,
  products,
  timeZone,
  canMarkDelivered,
  canManageCatalog,
  onSaveDraft,
  onMarkDelivered,
  onCancel,
  onGoToSettings,
}: DocketFormViewProps) {
  const [docketNumber] = useState<string>(
    initialDraft?.docket_number || nextDocketNumber
  );
  const [docketDate, setDocketDate] = useState<string>(
    initialDraft?.docket_date || getCurrentAestDateISO(timeZone)
  );
  const [docketTime, setDocketTime] = useState<string>(
    initialDraft?.docket_time || getCurrentAestTime24(timeZone)
  );

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    initialDraft?.customer_id || ''
  );
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const [items, setItems] = useState<DocketLineItem[]>(() =>
    initialDraft && initialDraft.items.length > 0
      ? initialDraft.items.map((item) => {
          const isSor = item.lineType === 'sor' || item.quantity < 0;
          return {
            ...item,
            lineType: isSor ? 'sor' : 'supplied',
            quantity: isSor ? -Math.abs(item.quantity) : Math.abs(item.quantity),
            sorReason: isSor ? item.sorReason || '' : '',
          };
        })
      : [createEmptyRow()]
  );

  const [qtyInputMap, setQtyInputMap] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    if (initialDraft && initialDraft.items.length > 0) {
      initialDraft.items.forEach((item) => {
        initial[item.id] = String(item.quantity);
      });
    }
    return initial;
  });

  const [receiverName, setReceiverName] = useState<string>(
    initialDraft?.receiver_name || ''
  );
  const [signatureDataUrl, setSignatureDataUrl] = useState<string>(
    initialDraft?.signature_data_url || ''
  );

  const [submittingAction, setSubmittingAction] = useState<'draft' | 'delivered' | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setCustomerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const selectedCustomer = useMemo(() => {
    if (selectedCustomerId) {
      const found = customers.find((c) => c.id === selectedCustomerId);
      if (found) return found;
    }
    return null;
  }, [customers, selectedCustomerId]);

  const customerSnapshot = useMemo(() => {
    if (selectedCustomer) {
      return {
        customer_id: selectedCustomer.id,
        customer_account_number: selectedCustomer.account_number,
        customer_name: selectedCustomer.name,
        customer_address: selectedCustomer.address,
        customer_phone: selectedCustomer.phone,
        customer_email: selectedCustomer.email,
      };
    }
    if (
      initialDraft &&
      initialDraft.customer_name &&
      selectedCustomerId === (initialDraft.customer_id || '')
    ) {
      return {
        customer_id: initialDraft.customer_id,
        customer_account_number: initialDraft.customer_account_number,
        customer_name: initialDraft.customer_name,
        customer_address: initialDraft.customer_address,
        customer_phone: initialDraft.customer_phone,
        customer_email: initialDraft.customer_email,
      };
    }
    return null;
  }, [selectedCustomer, initialDraft, selectedCustomerId]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.account_number.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
    );
  }, [customers, customerSearch]);

  const validLineItems = useMemo(
    () =>
      items
        .filter(
          (item) =>
            Boolean(item.product_name.trim()) &&
            Number.isFinite(Number(item.quantity)) &&
            Number(item.quantity) !== 0
        )
        .map((item) => {
          const isSor = item.lineType === 'sor' || item.quantity < 0;
          return {
            ...item,
            lineType: (isSor ? 'sor' : 'supplied') as DocketLineType,
            quantity: isSor ? -Math.abs(item.quantity) : Math.abs(item.quantity),
            sorReason: isSor ? item.sorReason || undefined : undefined,
          };
        }),
    [items]
  );

  const summary = useMemo(() => summarizeLineItems(validLineItems), [validLineItems]);

  const hasCustomer = Boolean(customerSnapshot && customerSnapshot.customer_name.trim());
  const hasValidItems = validLineItems.length > 0;
  const hasReceiver = receiverName.trim().length > 0;
  const hasSignature = signatureDataUrl.trim().length > 0;

  const isDeliveredValid =
    canMarkDelivered && hasCustomer && hasValidItems && hasReceiver && hasSignature;

  const missingForDelivery: string[] = [];
  if (!hasCustomer) missingForDelivery.push('Customer');
  if (!hasValidItems) missingForDelivery.push('At least 1 valid product row');
  if (!hasReceiver) missingForDelivery.push('Receiver name');
  if (!hasSignature) missingForDelivery.push('Customer signature');

  const handleSelectCustomer = (customer: BotgCustomer) => {
    setSelectedCustomerId(customer.id);
    setCustomerDropdownOpen(false);
    setCustomerSearch('');
  };

  const handleProductChange = (rowId: string, productId: string) => {
    const product = products.find((p) => p.id === productId);
    setItems((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? {
              ...row,
              product_id: product ? product.id : '',
              product_name: product ? product.name : '',
              unit: product ? product.unit : 'Cup',
            }
          : row
      )
    );
  };

  const handleToggleLineType = (rowId: string, nextType: DocketLineType) => {
    setItems((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const absQty = Math.abs(row.quantity) || 1;
        const nextQty = nextType === 'sor' ? -absQty : absQty;
        setQtyInputMap((m) => ({ ...m, [rowId]: String(nextQty) }));
        return {
          ...row,
          lineType: nextType,
          quantity: nextQty,
          sorReason: nextType === 'sor' ? row.sorReason || '' : '',
        };
      })
    );
  };

  const handleQuantityInputChange = (rowId: string, rawVal: string) => {
    if (!/^-?\d*$/.test(rawVal)) return;
    setQtyInputMap((m) => ({ ...m, [rowId]: rawVal }));

    if (rawVal === '' || rawVal === '-') {
      setItems((prev) =>
        prev.map((row) =>
          row.id === rowId
            ? {
                ...row,
                lineType: rawVal === '-' ? 'sor' : row.lineType || 'supplied',
                quantity: 0,
              }
            : row
        )
      );
      return;
    }

    const parsed = Math.trunc(Number(rawVal));
    if (!Number.isFinite(parsed)) return;

    setItems((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        if (parsed < 0) {
          return {
            ...row,
            lineType: 'sor',
            quantity: parsed,
          };
        }
        const effectiveType: DocketLineType = row.lineType === 'sor' ? 'sor' : 'supplied';
        return {
          ...row,
          lineType: effectiveType,
          quantity: effectiveType === 'sor' ? -Math.abs(parsed) : Math.abs(parsed),
        };
      })
    );
  };

  const handleSorReasonChange = (rowId: string, reason: SorReason | '') => {
    setItems((prev) =>
      prev.map((row) => (row.id === rowId ? { ...row, sorReason: reason } : row))
    );
  };

  const handleAddRow = () => {
    const row = createEmptyRow();
    setItems((prev) => [...prev, row]);
    setQtyInputMap((m) => ({ ...m, [row.id]: '1' }));
  };

  const handleRemoveRow = (rowId: string) => {
    setItems((prev) => {
      const filtered = prev.filter((r) => r.id !== rowId);
      if (filtered.length > 0) return filtered;
      const fresh = createEmptyRow();
      setQtyInputMap((m) => ({ ...m, [fresh.id]: '1' }));
      return [fresh];
    });
  };

  const buildPayload = (
    status: 'draft' | 'delivered'
  ): Omit<BotgDocket, 'id'> & { id?: string } => {
    const itemsToSave = validLineItems;
    const netSummary = summarizeLineItems(itemsToSave);
    return {
      id: initialDraft?.id,
      docket_number: docketNumber,
      status,
      docket_date: docketDate,
      docket_time: docketTime,
      customer_id: customerSnapshot?.customer_id ?? null,
      customer_account_number: customerSnapshot?.customer_account_number ?? '',
      customer_name: customerSnapshot?.customer_name ?? '',
      customer_address: customerSnapshot?.customer_address ?? '',
      customer_phone: customerSnapshot?.customer_phone ?? '',
      customer_email: customerSnapshot?.customer_email ?? '',
      items: itemsToSave,
      total_quantity: netSummary.netTotal,
      receiver_name: receiverName.trim(),
      signature_data_url: signatureDataUrl,
      delivered_at: status === 'delivered' ? new Date().toISOString() : null,
      created_at: initialDraft?.created_at,
    };
  };

  const handleDraftSubmit = async () => {
    if (!hasCustomer || submittingAction) return;
    setSubmittingAction('draft');
    try {
      await onSaveDraft(buildPayload('draft'));
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleDeliveredSubmit = async () => {
    if (!isDeliveredValid || submittingAction) return;
    setSubmittingAction('delivered');
    try {
      await onMarkDelivered(buildPayload('delivered'));
    } finally {
      setSubmittingAction(null);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-8">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
            aria-label="Back to Dockets"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              {initialDraft ? 'Edit Draft Delivery Docket' : 'Create Delivery Docket'}
            </h2>
            <p className="text-xs text-slate-500">
              AEST ({formatDateAU(docketDate, timeZone)} · {formatTime12AU(docketTime, timeZone)})
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-2 self-start sm:self-auto px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200">
          <span className="text-xs font-medium text-amber-800">Docket #</span>
          <span className="font-mono text-base font-bold text-amber-950 tabular-nums">
            {docketNumber}
          </span>
        </div>
      </div>

      {/* Section 1: Date & Time (AEST) + Customer Selection */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="docket-date"
              className="block text-xs font-semibold text-slate-700"
            >
              Delivery Date ({formatDateAU(docketDate, timeZone)})
            </label>
            <input
              id="docket-date"
              type="date"
              value={docketDate}
              onChange={(e) => setDocketDate(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono text-slate-900 focus:bg-white focus:border-amber-600 focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="docket-time"
              className="block text-xs font-semibold text-slate-700"
            >
              Delivery Time AEST ({formatTime12AU(docketTime, timeZone)})
            </label>
            <input
              id="docket-time"
              type="time"
              value={docketTime}
              onChange={(e) => setDocketTime(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono text-slate-900 focus:bg-white focus:border-amber-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Searchable Customer Dropdown */}
        <div className="space-y-2" ref={dropdownRef}>
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-semibold text-slate-700">
              Customer Name *
            </label>
            {customers.length === 0 && canManageCatalog && (
              <button
                type="button"
                onClick={() => onGoToSettings('customers')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
              >
                <SettingsIcon className="w-3.5 h-3.5" />
                <span>Add Customers in Module Settings</span>
              </button>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setCustomerDropdownOpen((o) => !o)}
              className="w-full min-h-[46px] px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-left flex items-center justify-between gap-3 hover:border-slate-400 focus:border-amber-600 focus:outline-none cursor-pointer"
              aria-expanded={customerDropdownOpen}
            >
              <span
                className={`text-sm truncate ${
                  customerSnapshot ? 'font-semibold text-slate-900' : 'text-slate-400'
                }`}
              >
                {customerSnapshot
                  ? `${customerSnapshot.customer_name}${
                      customerSnapshot.customer_account_number
                        ? ` (${customerSnapshot.customer_account_number})`
                        : ''
                    }`
                  : 'Select or search customer...'}
              </span>
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            </button>

            {customerDropdownOpen && (
              <div className="absolute left-0 right-0 mt-1.5 z-30 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
                <div className="p-2.5 border-b border-slate-100 relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    autoFocus
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    placeholder="Type customer name, account #, or phone..."
                    className="w-full min-h-[40px] pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:bg-white focus:border-amber-600 focus:outline-none"
                  />
                </div>

                <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                  {filteredCustomers.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500 space-y-2">
                      <p>No matching customers found.</p>
                      {canManageCatalog && (
                        <button
                          type="button"
                          onClick={() => onGoToSettings('customers')}
                          className="inline-flex items-center gap-1 text-amber-700 font-semibold hover:underline cursor-pointer"
                        >
                          <span>Manage Customers in Settings</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredCustomers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => handleSelectCustomer(c)}
                        className={`w-full text-left px-4 py-3 hover:bg-amber-50/60 transition-colors cursor-pointer ${
                          selectedCustomerId === c.id ? 'bg-amber-50' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900">
                            {c.name}
                          </span>
                          {c.account_number && (
                            <span className="text-xs font-mono text-slate-500 tabular-nums">
                              #{c.account_number}
                            </span>
                          )}
                        </div>
                        {(c.address || c.phone) && (
                          <div className="text-xs text-slate-500 truncate mt-0.5">
                            {[c.address, c.phone].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {customerSnapshot && (
            <div className="mt-3 p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-500 block">Account Number</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {customerSnapshot.customer_account_number || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Phone</span>
                <span className="font-medium text-slate-900 tabular-nums">
                  {customerSnapshot.customer_phone || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Delivery Address</span>
                <span className="font-medium text-slate-900">
                  {customerSnapshot.customer_address || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Email Address</span>
                <span className="font-medium text-slate-900 break-all">
                  {customerSnapshot.customer_email || '—'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Section 2: Products Table with Supplied (+) and SOR / Return (-) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Products &amp; SOR / Returns
            </h3>
            <p className="text-xs text-slate-500">
              Add deliveries or switch a row to SOR / Return (-) for expired or damaged stock
            </p>
          </div>

          <div className="flex items-center gap-2">
            {products.length === 0 && canManageCatalog && (
              <button
                type="button"
                onClick={() => onGoToSettings('products')}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-800 text-xs font-semibold cursor-pointer"
              >
                <SettingsIcon className="w-3.5 h-3.5" />
                <span>Add Products</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleAddRow}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Product Row</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-200">
          <div className="hidden md:grid md:grid-cols-12 gap-3 px-5 py-2.5 bg-slate-50 text-xs font-semibold text-slate-600">
            <div className="col-span-4">Product</div>
            <div className="col-span-3">Type</div>
            <div className="col-span-2">Unit</div>
            <div className="col-span-2 text-right">Qty</div>
            <div className="col-span-1 text-right">Remove</div>
          </div>

          {items.map((row, idx) => {
            const isSor = row.lineType === 'sor' || row.quantity < 0;
            const rawQtyValue =
              qtyInputMap[row.id] !== undefined
                ? qtyInputMap[row.id]
                : row.quantity === 0
                  ? ''
                  : String(row.quantity);

            return (
              <div
                key={row.id}
                className={`p-4 sm:px-5 space-y-3 transition-colors ${
                  isSor ? 'bg-rose-50/75' : 'bg-white'
                }`}
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                  <div className="md:col-span-4 space-y-1">
                    <label className="md:hidden block text-xs font-semibold text-slate-600">
                      Product #{idx + 1}
                    </label>
                    <select
                      value={row.product_id}
                      onChange={(e) => handleProductChange(row.id, e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                    >
                      <option value="">
                        {products.length === 0
                          ? 'No products added yet — open Module Settings'
                          : 'Select product...'}
                      </option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.unit})
                        </option>
                      ))}
                      {row.product_id &&
                        !products.some((p) => p.id === row.product_id) &&
                        row.product_name && (
                          <option value={row.product_id}>
                            {row.product_name} ({row.unit})
                          </option>
                        )}
                    </select>
                  </div>

                  <div className="md:col-span-3">
                    <div
                      className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200"
                      role="group"
                      aria-label={`Line type for item ${idx + 1}`}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleLineType(row.id, 'supplied')}
                        className={`min-h-[36px] px-2 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                          !isSor
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Supplied (+)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleLineType(row.id, 'sor')}
                        className={`min-h-[36px] px-2 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                          isSor
                            ? 'bg-rose-700 text-white shadow-xs'
                            : 'text-slate-600 hover:text-rose-800'
                        }`}
                      >
                        SOR / Return (-)
                      </button>
                    </div>
                  </div>

                  <div className="md:col-span-2 flex items-center justify-between md:justify-start gap-2">
                    <span className="md:hidden text-xs font-semibold text-slate-600">
                      Unit
                    </span>
                    <span className="inline-flex items-center px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700">
                      {row.product_name ? row.unit : '—'}
                    </span>
                  </div>

                  <div className="md:col-span-2 flex items-center gap-2">
                    <label className="md:hidden text-xs font-semibold text-slate-600 shrink-0">
                      Quantity
                    </label>
                    <div className="relative flex-1">
                      <input
                        type="text"
                        inputMode="text"
                        value={rawQtyValue}
                        onChange={(e) => handleQuantityInputChange(row.id, e.target.value)}
                        placeholder={isSor ? '-5' : '1'}
                        className={`w-full min-h-[44px] px-3 py-2 border rounded-xl text-sm font-mono font-bold text-right tabular-nums focus:outline-none ${
                          isSor
                            ? 'bg-white border-rose-300 text-rose-700 focus:border-rose-600'
                            : 'bg-white border-slate-300 text-slate-900 focus:border-amber-600'
                        }`}
                      />
                    </div>
                  </div>

                  <div className="md:col-span-1 flex items-center justify-end gap-2">
                    {isSor && row.quantity < 0 && (
                      <span className="md:hidden inline-flex items-center px-2 py-0.5 rounded-md bg-rose-100 border border-rose-200 text-rose-800 font-mono text-xs font-bold tabular-nums">
                        {row.quantity}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRemoveRow(row.id)}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                      aria-label="Remove product row"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {isSor && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-rose-100 border border-rose-200 text-rose-800 font-mono text-xs font-bold tabular-nums">
                        {row.quantity < 0 ? row.quantity : '-0'} {row.product_name ? row.unit : ''} Credit
                      </span>
                      <span className="text-xs font-medium text-rose-800">
                        Reason:
                      </span>
                      {(['Expired', 'Damaged', 'Other'] as const).map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          onClick={() =>
                            handleSorReasonChange(
                              row.id,
                              row.sorReason === reason ? '' : reason
                            )
                          }
                          className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                            row.sorReason === reason
                              ? 'bg-rose-700 border-rose-700 text-white'
                              : 'bg-white border-rose-200 text-rose-800 hover:bg-rose-100/70'
                          }`}
                        >
                          {reason}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer 3-Line Totals Summary */}
        <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 space-y-1.5">
          <div className="flex items-center justify-between text-xs sm:text-sm text-slate-600">
            <span>Total Supplied</span>
            <span className="font-mono font-semibold tabular-nums text-slate-900">
              {summary.totalSupplied}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs sm:text-sm text-rose-700">
            <span>Total SOR / Returns</span>
            <span className="font-mono font-semibold tabular-nums">
              {summary.totalSor}
            </span>
          </div>
          <div className="pt-1.5 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <span className="text-sm font-bold text-slate-900">
              Net Docket Total
            </span>
            <span className="text-base font-bold font-mono tabular-nums text-slate-900">
              {summary.formattedNetTotal}
            </span>
          </div>
        </div>
      </div>

      {/* Section 3: Receiver Name & Adaptive Signature */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Receiver &amp; Signature
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Required to mark delivery complete and dispatch A4 PDF copy
          </p>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="receiver-name"
            className="block text-xs font-semibold text-slate-700"
          >
            Receiver / Customer Name *
          </label>
          <input
            id="receiver-name"
            type="text"
            value={receiverName}
            disabled={!canMarkDelivered}
            onChange={(e) => setReceiverName(e.target.value)}
            placeholder="Full name of person receiving delivery"
            className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none disabled:bg-slate-50"
          />
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-semibold text-slate-700">
            Customer Signature *
          </span>
          <SignaturePad
            value={signatureDataUrl}
            onChange={setSignatureDataUrl}
            disabled={!canMarkDelivered}
          />
        </div>
      </div>

      {/* Section 4: Form Action Buttons */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        {!canMarkDelivered ? (
          <p className="text-xs text-amber-800">
            Your staff role can prepare drafts, while marking dockets Delivered requires the{' '}
            <strong>Capture Signature &amp; Mark Delivered</strong> permission.
          </p>
        ) : (
          !isDeliveredValid && (
            <p className="text-xs text-slate-500">
              To enable <strong className="text-slate-800">Delivered</strong>, complete:{' '}
              <span className="font-medium text-amber-800">
                {missingForDelivery.join(', ')}
              </span>
            </p>
          )
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={submittingAction !== null}
            className="min-h-[48px] px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold cursor-pointer"
          >
            Cancel
          </button>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={() => void handleDraftSubmit()}
              disabled={!hasCustomer || submittingAction !== null}
              className="min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed text-slate-900 text-sm font-semibold cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>
                {submittingAction === 'draft' ? 'Saving Draft...' : 'Save as Draft'}
              </span>
            </button>

            {canMarkDelivered && (
              <button
                type="button"
                onClick={() => void handleDeliveredSubmit()}
                disabled={!isDeliveredValid || submittingAction !== null}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-sm font-semibold cursor-pointer transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {submittingAction === 'delivered'
                    ? 'Completing & Emailing...'
                    : 'Delivered'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
