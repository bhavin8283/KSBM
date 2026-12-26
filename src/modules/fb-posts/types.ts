import type { BusinessConfig, FbPostSummary, StaffProfile } from '../../types';

export type { BusinessConfig, FbPostSummary, StaffProfile };

export interface ModulePermissions {
  canView: boolean;
  canUpload: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canApprove: boolean;
  canPublish: boolean;
  canManageAssets: boolean;
  canManageSettings: boolean;
}

export type ModuleViewId = 'dashboard' | 'upload' | 'queue' | 'assets' | 'calendar' | 'settings';

export interface FbPostModuleProps {
  currentUser?: StaffProfile;
  initialView?: ModuleViewId;
  onBackToDashboard?: () => void;
  onSummaryChange?: (summary: FbPostSummary) => void;
  onOpenMasterSettings?: () => void;
}

export interface Product {
  id: string;
  imageUrl: string;
  name: string;
  brand: string;
  flavor: string;
  size: string;
  category: string;
  packagingType: string;
  promotionalAppeal: string;
  colorTheme: string[];
  targetAudience: string;
  status: 'Not Processed' | 'Processing' | 'Ready' | 'Scheduled' | 'Posted' | 'Draft Scheduled' | 'Queued';
  createdAt: string;
  mediaType?: 'image' | 'video';
  isFullyAutomated?: boolean;
  automatedScheduledDate?: string;
  automatedScheduledTime?: string;
  automatedPlatform?: 'Facebook' | 'Instagram' | 'Both';
  originalImageUrl?: string;
  isManualCreative?: boolean;
  manualSettings?: Record<string, unknown>;
  quotaExceeded?: boolean;
  quotaWarningMessage?: string;
  internetSearchNotes?: string;
  internetSearchPerformed?: boolean;
  extraNotes?: string;
  createdBy?: string;
}

export interface GeneratedCaption {
  id: string;
  productId: string;
  platform: 'Facebook' | 'Instagram' | 'Both';
  type: 'Professional' | 'Fun' | 'Promotional' | 'Trendy' | 'Sales Focused';
  content: string;
  isSelected: boolean;
  createdAt: string;
}

export interface Template {
  id: string;
  type: 'content' | 'hashtag';
  title: string;
  content: string;
  colors?: string[];
  createdAt: string;
  alwaysUseAutomated?: boolean;
}

export interface Schedule {
  id: string;
  productId: string;
  date: string;
  time: string;
  platform: 'Facebook' | 'Instagram' | 'Both';
  status: 'pending' | 'published' | 'failed';
  createdAt: string;
  productName?: string;
  productImage?: string;
  brand?: string;
  category?: string;
}

export interface Post {
  id: string;
  productId: string;
  platform: 'Facebook' | 'Instagram' | 'Both';
  caption: string;
  hashtags: string[];
  imageUrl: string;
  status: 'draft' | 'scheduled' | 'published' | 'failed';
  publishedAt?: string;
  scheduledAt: string;
}

export interface AIAgentConfig {
  id: string;
  name: string;
  apiKey: string;
  model: string;
  priority: number;
  enabled: boolean;
}

export type ImageProviderKey = 'cloudflare' | 'ai-horde' | 'gemini' | 'pollinations' | 'local';

export interface AiHordeStatus {
  enabled: boolean;
  hasSavedKey: boolean;
  keySource: 'env' | 'saved' | 'anonymous';
  maxWidth: number;
  maxHeight: number;
}

export interface AutoTimingSlot {
  date: string;
  time: string;
  label: string;
  reason: string;
}

export interface AutoTimingRecommendation {
  enabled: boolean;
  timezone: string;
  generationWindowLabel: string;
  recommendedGenHour: number;
  recommendedDate: string;
  recommendedTime: string;
  recommendedLabel: string;
  recommendedPlatform: 'Both' | 'Facebook' | 'Instagram';
  reason: string;
  alternativeSlots: AutoTimingSlot[];
}

export interface ImageProviderPreference {
  key: ImageProviderKey;
  label: string;
  enabled: boolean;
  priority: number;
}

export type WatermarkCorner = 'TL' | 'TR' | 'BL' | 'BR';

export interface LogoWatermarkConfig {
  enabled: boolean;
  logoUrl: string;
  corner: WatermarkCorner;
  sizePercent: number; // 8 - 40%
  opacity: number; // 0.15 - 1
}

export interface SocialServerStatus {
  mode: 'live' | 'dry-run';
  graphVersion: string;
  geminiConfigured: boolean;
  geminiModel: string;
  supabaseConfigured: boolean;
  supabaseUsingServiceRole: boolean;
  supabaseSource?: 'server-secret' | 'existing-ksbm' | 'not-configured';
  mediaBucket: string;
  metaConfigured: {
    appId: boolean;
    appSecret: boolean;
    pageId: boolean;
    pageToken: boolean;
    igAccountId: boolean;
    facebookReady: boolean;
    instagramReady: boolean;
  };
  imageProviders: {
    cloudflare: boolean;
    aiHorde?: AiHordeStatus;
    gemini: boolean;
    geminiKeyPresent: boolean;
    pollinations: boolean;
    pollinationsAvailable: boolean;
    local: boolean;
  };
}

export interface AiAnalyzeResult {
  success: boolean;
  grounded?: boolean;
  model?: string;
  error?: string;
  product: {
    name: string;
    brand: string;
    flavor: string;
    size: string;
    category: string;
    packagingType: string;
    flavorProfile?: string;
    highlights?: string[];
    sellingPoints?: string[];
    promotionalAppeal: string;
    targetAudience: string;
  };
  scenePrompts: string[];
  captions: Array<{ type: string; content: string }>;
  hashtags: string[];
  sources: Array<{ url: string; title?: string }>;
  searchNotes: string;
}

export interface BackgroundGenResult {
  success: boolean;
  providerUsed: ImageProviderKey;
  imageDataUrl: string | null;
  attempts: Array<{
    provider: ImageProviderKey;
    status: 'success' | 'skipped' | 'failed';
    detail: string;
  }>;
}

export interface Settings {
  storeName: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  openingHours: string;
  storeDescription: string;
  defaultCTA: string;
  defaultSignature: string;
  fbAppId: string;
  fbAppSecret: string;
  fbPageId: string;
  fbAccessToken: string;
  igAccountId: string;
  igAccessToken: string;
  geminiApiKey: string;
  geminiModel: string;
  autoCaption: boolean;
  autoHashtags: boolean;
  autoBackgroundTheme: boolean;
  approvalWorkflow: 'Auto Publish' | 'Manual Approval' | 'Approval Queue';
  aiAgents?: AIAgentConfig[];
  disableAutoBackgroundRemoval?: boolean;
  imageProviders?: ImageProviderPreference[];
  logoWatermark?: LogoWatermarkConfig;
}

export interface AuditLog {
  id: string;
  userId: string;
  userEmail: string;
  action: string;
  details: string;
  timestamp: string;
}

export interface Notification {
  id: string;
  type: 'success' | 'info' | 'warning' | 'error';
  title: string;
  message: string;
  time: string;
}

export interface Folder {
  id: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface Asset {
  id: string;
  folderId: string;
  name: string;
  imageUrl: string;
  mediaType: 'image' | 'video';
  description: string;
  createdAt: string;
}

export interface TokenUsageLog {
  id: string;
  userId: string;
  userEmail: string;
  action: string;
  agentName: string;
  modelName: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  timestamp: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

export type NightQueueStatus =
  | 'queued_for_ai'
  | 'processing'
  | 'pending_approval'
  | 'scheduled'
  | 'published'
  | 'dry_run_posted'
  | 'failed';

export interface NightQueueConfig {
  enabled: boolean;
  autoTimingEnabled: boolean;
  startHour: number;
  endHour: number;
  timezone: string;
  lastRunAt: string | null;
  lastRunSummary: string | null;
}

export interface NightQueueCounts {
  queued: number;
  processing: number;
  pendingApproval: number;
  scheduled: number;
  published: number;
  failed: number;
}

export interface NightQueueAuditEntry {
  id: string;
  action: string;
  details: string;
  actor: string;
  timestamp: string;
}

export interface NightQueuePost {
  id: string;
  productName: string;
  brand: string;
  flavor: string;
  price: string;
  promoMessage: string;
  category: string;
  platform: 'Facebook' | 'Instagram' | 'Both';
  useLogo: boolean;
  logoUrl?: string;
  logoCorner?: WatermarkCorner;
  logoSizePercent?: number;
  logoOpacity?: number;
  storeName: string;
  storeAddress: string;
  defaultCTA: string;
  rawImageUrl: string;
  finalImageUrl?: string;
  backgroundPrompt?: string;
  brandColors: string[];
  headline?: string;
  caption: string;
  captions: Array<{ type: string; content: string }>;
  hashtags: string[];
  searchNotes?: string;
  grounded?: boolean;
  providerUsed?: 'cloudflare' | 'ai-horde' | 'local';
  status: NightQueueStatus;
  retryCount: number;
  maxRetries: number;
  lastError?: string;
  scheduledDate?: string;
  scheduledTime?: string;
  scheduledAt?: string;
  autoTimingReason?: string;
  publishedAt?: string;
  fbPostId?: string;
  igMediaId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface NightQueueSnapshot {
  config: NightQueueConfig;
  currentHour: number;
  withinWindow: boolean;
  isProcessing: boolean;
  autoTiming?: AutoTimingRecommendation;
  aiHorde?: AiHordeStatus;
  counts: NightQueueCounts;
  items: NightQueuePost[];
  auditTrail: NightQueueAuditEntry[];
}

