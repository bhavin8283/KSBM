import type { DeliveryDocketSummary } from '../../types';

export type DocketStatus = 'draft' | 'delivered';

export type DocketLineType = 'supplied' | 'sor';
export type SorReason = 'Expired' | 'Damaged' | 'Other';

export interface BotgSettings {
  id: string;
  business_name: string;
  address: string;
  phone: string;
  email: string;
  account_email: string;
  logo_url: string | null;
  email_webhook_url?: string;
  email_webhook_secret?: string;
  updated_at?: string;
}

export interface BotgCustomer {
  id: string;
  account_number: string;
  name: string;
  address: string;
  email: string;
  phone: string;
  created_at?: string;
  updated_at?: string;
}

export interface BotgProduct {
  id: string;
  name: string;
  unit: string;
  created_at?: string;
  updated_at?: string;
}

export interface DocketLineItem {
  id: string;
  product_id: string;
  product_name: string;
  unit: string;
  quantity: number; // Positive for supplied (+), negative for SOR / Return (-)
  lineType?: DocketLineType;
  sorReason?: SorReason | '';
}

export interface BotgDocket {
  id: string;
  docket_number: string;
  status: DocketStatus;
  docket_date: string; // YYYY-MM-DD (AEST)
  docket_time: string; // HH:mm (24h stored, formatted hh:mm A in UI)
  customer_id: string | null;
  customer_account_number: string;
  customer_name: string;
  customer_address: string;
  customer_phone: string;
  customer_email: string;
  items: DocketLineItem[];
  total_quantity: number; // Net docket total (Supplied + SOR negative)
  receiver_name: string;
  signature_data_url: string;
  delivered_at: string | null;
  created_at?: string;
  updated_at?: string;
}

export type PrintDocumentTarget = { kind: 'a4'; docket: BotgDocket };

export interface DeliveryDocketsModuleProps {
  onBackToDashboard?: () => void;
  onOpenMasterSettings?: () => void;
  onSummaryChange?: (summary: DeliveryDocketSummary) => void;
}
