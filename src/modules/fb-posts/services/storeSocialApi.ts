import { AU_TIMEZONE, formatISODateAU } from '../../../shared/formatters';
import { syncModuleState } from '../../../shared/supabaseSync';
import { CAPTION_TONES, FB_POST_STORAGE_KEY } from '../constants';
import type {
  AiAnalyzeResult,
  Asset,
  AuditLog,
  BackgroundGenResult,
  BusinessConfig,
  FbPostSummary,
  Folder,
  GeneratedCaption,
  ImageProviderPreference,
  LogoWatermarkConfig,
  NightQueueConfig,
  NightQueueCounts,
  NightQueuePost,
  NightQueueSnapshot,
  Notification,
  Post,
  Product,
  Schedule,
  Settings,
  SocialServerStatus,
  StaffProfile,
  Template,
  TokenUsageLog,
  WatermarkCorner,
} from '../types';
import {
  computeFbPostSummary,
  getComputedBgStyle,
  getOffsetISODateAU,
  sanitizeHashtagContent,
} from '../utils/mediaUtils';

export interface ApiClientContext {
  currentUser?: StaffProfile | null;
  businessConfig?: BusinessConfig;
}

export interface StoreSocialPersistedState {
  products: Product[];
  captionsByProductId: Record<string, GeneratedCaption[]>;
  hashtagsByProductId: Record<string, string[]>;
  templates: Template[];
  schedules: Schedule[];
  posts: Post[];
  settings: Settings;
  logs: AuditLog[];
  notifications: Notification[];
  folders: Folder[];
  assets: Asset[];
  tokenLogs: TokenUsageLog[];
}

function makeInlineProductArt(
  title: string,
  subtitle: string,
  accentHex: string,
  bgHex = '#0f172a'
): string {
  const safeTitle = title.replace(/[<>&"']/g, '');
  const safeSub = subtitle.replace(/[<>&"']/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${bgHex}"/>
        <stop offset="100%" stop-color="#1e1b4b"/>
      </linearGradient>
    </defs>
    <rect width="800" height="800" fill="url(#g)"/>
    <circle cx="400" cy="360" r="220" fill="${accentHex}" fill-opacity="0.18"/>
    <rect x="275" y="185" width="250" height="360" rx="34" fill="#1e293b" stroke="${accentHex}" stroke-width="5"/>
    <rect x="305" y="220" width="190" height="85" rx="14" fill="${accentHex}" fill-opacity="0.22"/>
    <text x="400" y="274" text-anchor="middle" font-family="system-ui,sans-serif" font-size="24" font-weight="800" fill="#ffffff">${safeSub}</text>
    <text x="400" y="385" text-anchor="middle" font-family="system-ui,sans-serif" font-size="30" font-weight="900" fill="#ffffff">${safeTitle.slice(0, 18)}</text>
    <text x="400" y="425" text-anchor="middle" font-family="system-ui,sans-serif" font-size="20" font-weight="700" fill="${accentHex}">${safeTitle.slice(18, 38)}</text>
    <text x="400" y="655" text-anchor="middle" font-family="system-ui,sans-serif" font-size="22" font-weight="800" letter-spacing="3" fill="#e2e8f0">KWIK STOP HERMIT PARK</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function getThemeColors(theme: string): { start: string; end: string; accent: string } {
  const t = theme.toLowerCase();
  if (t.includes('neon')) return { start: '#090d16', end: '#3b0764', accent: '#22d3ee' };
  if (t.includes('ice')) return { start: '#082f49', end: '#0f172a', accent: '#38bdf8' };
  if (t.includes('fire')) return { start: '#450a0a', end: '#1c1917', accent: '#fb923c' };
  if (t.includes('tropical')) return { start: '#064e3b', end: '#0f172a', accent: '#34d399' };
  if (t.includes('luxury')) return { start: '#1c1917', end: '#09090b', accent: '#fbbf24' };
  if (t.includes('splash')) return { start: '#172554', end: '#0f172a', accent: '#60a5fa' };
  if (t.includes('caf')) return { start: '#292524', end: '#1c1917', accent: '#f59e0b' };
  return { start: '#0f172a', end: '#1e1b4b', accent: '#6366f1' };
}

async function renderStudioCompositeDataUrl(options: {
  title: string;
  brand?: string;
  flavor?: string;
  size?: string;
  theme: string;
  storeName: string;
  bannerText?: string;
  offerBadgeText?: string;
  footerCaption?: string;
  sourceImageUrl?: string;
}): Promise<string> {
  const { start, end, accent } = getThemeColors(options.theme);
  if (typeof document === 'undefined') {
    return makeInlineProductArt(options.title, options.brand || 'SPECIAL', accent, start);
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return makeInlineProductArt(options.title, options.brand || 'SPECIAL', accent, start);
    }

    const grad = ctx.createLinearGradient(0, 0, 1080, 1080);
    grad.addColorStop(0, start);
    grad.addColorStop(1, end);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 1080);

    // Subtle radial highlight
    const glow = ctx.createRadialGradient(540, 500, 40, 540, 500, 420);
    glow.addColorStop(0, `${accent}44`);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 1080, 1080);

    // Draw uploaded image if it's an image data URL or remote Storage HTTPS URL
    if (
      options.sourceImageUrl &&
      (options.sourceImageUrl.startsWith('data:image/') ||
        options.sourceImageUrl.startsWith('https://') ||
        options.sourceImageUrl.startsWith('http://'))
    ) {
      const img = await new Promise<HTMLImageElement | null>((resolve) => {
        const el = new Image();
        if (options.sourceImageUrl!.startsWith('http')) {
          el.crossOrigin = 'anonymous';
        }
        el.onload = () => resolve(el);
        el.onerror = () => resolve(null);
        el.src = options.sourceImageUrl!;
      });
      if (img) {
        const maxBox = 560;
        const scale = Math.min(maxBox / img.width, maxBox / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = 40;
        ctx.drawImage(img, (1080 - w) / 2, (1080 - h) / 2, w, h);
        ctx.restore();
      }
    } else {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.roundRect(290, 270, 500, 500, 42);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.font = 'bold 30px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText((options.brand || 'IN STORE NOW').toUpperCase(), 540, 430);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 46px sans-serif';
      ctx.fillText(options.title.slice(0, 22), 540, 515);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText(
        [options.flavor, options.size].filter(Boolean).join(' · ') || 'Fresh Cold Stock',
        540,
        575
      );
    }

    if (options.bannerText) {
      ctx.fillStyle = '#4f46e5';
      ctx.beginPath();
      ctx.roundRect(290, 74, 500, 68, 20);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 30px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(options.bannerText.toUpperCase().slice(0, 26), 540, 118);
    }

    if (options.offerBadgeText) {
      ctx.save();
      ctx.translate(855, 240);
      ctx.rotate(0.18);
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(0, 0, 88, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 28px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(options.offerBadgeText.toUpperCase().slice(0, 12), 0, 10);
      ctx.restore();
    }

    // Store badge + footer caption
    ctx.fillStyle = '#f59e0b';
    ctx.font = '900 26px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(options.storeName.toUpperCase(), 64, 1005);

    if (options.footerCaption) {
      ctx.fillStyle = '#e2e8f0';
      ctx.font = 'bold 24px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(options.footerCaption.slice(0, 42), 1016, 1005);
    }

    return canvas.toDataURL('image/png');
  } catch {
    return makeInlineProductArt(options.title, options.brand || 'SPECIAL', accent, start);
  }
}

function buildDefaultSettings(businessConfig?: BusinessConfig): Settings {
  return {
    storeName: businessConfig?.storeName || 'Kwik Stop',
    address: businessConfig?.address || '92 Queens Rd, Hermit Park QLD 4812',
    phone: businessConfig?.phone || '(07) 4725 8910',
    email: businessConfig?.email || 'manager@kwikstopqueensrd.com.au',
    website: businessConfig?.website || 'https://kwikstop.com.au',
    openingHours: businessConfig?.operatingHours || 'Mon–Sun · 5:30 AM – 10:00 PM',
    storeDescription:
      businessConfig?.storeDescription ||
      'Local convenience store, cold drinks, snacks, tobacco & ATM services at 92 Queens Rd, Hermit Park.',
    defaultCTA:
      businessConfig?.socialIntegration?.defaultCTA ||
      'Pop in to Kwik Stop — 92 Queens Rd today!',
    defaultSignature:
      businessConfig?.socialIntegration?.defaultSignature ||
      '#KwikStop #HermitPark #TownsvilleLocal',
    fbAppId: '',
    fbAppSecret: '',
    fbPageId: '',
    fbAccessToken: '',
    igAccountId: '',
    igAccessToken: '',
    geminiApiKey: '',
    geminiModel: 'gemini-3.5-flash-lite',
    autoCaption: true,
    autoHashtags: true,
    autoBackgroundTheme: true,
    approvalWorkflow: businessConfig?.socialIntegration?.approvalWorkflow || 'Approval Queue',
    aiAgents: [],
    disableAutoBackgroundRemoval: false,
    imageProviders: [
      { key: 'cloudflare', label: 'Cloudflare Workers AI (flux-1-schnell)', enabled: true, priority: 1 },
      { key: 'ai-horde', label: 'AI Horde (Free Community Overnight Provider)', enabled: false, priority: 2 },
      { key: 'pollinations', label: 'Pollinations.ai (Optional Key / Free)', enabled: true, priority: 3 },
      { key: 'gemini', label: 'Gemini Image Generation (Optional Paid)', enabled: false, priority: 4 },
      { key: 'local', label: 'Local Studio Gradient Canvas (Zero API)', enabled: true, priority: 5 },
    ],
    logoWatermark: {
      enabled: true,
      logoUrl: '',
      corner: 'BR',
      sizePercent: 18,
      opacity: 0.9,
    },
  };
}

function buildFallbackCaptions(
  product: Product,
  settings: Settings
): GeneratedCaption[] {
  const nowIso = new Date().toISOString();
  const cta = settings.defaultCTA || `Visit ${settings.storeName} today!`;
  const sig = settings.defaultSignature || '';
  const suffix = [cta, sig].filter(Boolean).join('\n');
  const itemDesc = [product.brand, product.name, product.flavor, product.size]
    .filter(Boolean)
    .join(' ')
    .trim();

  const templatesByTone: Record<(typeof CAPTION_TONES)[number], string> = {
    Fun: `Need a quick pick-me-up in Hermit Park? Swing past ${settings.storeName} and grab an ice-cold ${itemDesc} straight from the chiller!\n\n${suffix}`,
    Professional: `Now stocked at ${settings.storeName}: ${itemDesc}. Freshly chilled and ready for your daily commute on Queens Rd.\n\n${suffix}`,
    Promotional: `SPECIAL SPOTLIGHT: ${itemDesc} is chilled and waiting in store now! Drop in on your way past ${settings.address}.\n\n${suffix}`,
    Trendy: `Cold fridge energy hits different. Pick up ${itemDesc} right here at ${settings.storeName} — open ${settings.openingHours}.\n\n${suffix}`,
    'Sales Focused': `Stocked and ready! Grab ${itemDesc} today at ${settings.storeName} before today's chiller shelf clears out.\n\n${suffix}`,
  };

  return CAPTION_TONES.map((tone, idx) => ({
    id: `cap_${product.id}_${tone.toLowerCase().replace(/\s+/g, '_')}`,
    productId: product.id,
    platform: 'Both',
    type: tone,
    content: templatesByTone[tone],
    isSelected: idx === 0,
    createdAt: nowIso,
  }));
}

function buildSeedState(businessConfig?: BusinessConfig): StoreSocialPersistedState {
  const timeZone = businessConfig?.timezone || AU_TIMEZONE;
  const todayISO = formatISODateAU(new Date(), timeZone);
  const tomorrowISO = getOffsetISODateAU(1, timeZone);
  const yesterdayISO = getOffsetISODateAU(-1, timeZone);
  const nowIso = new Date().toISOString();
  const settings = buildDefaultSettings(businessConfig);

  const imgMonster = makeInlineProductArt('Monster Energy Ultra Zero', 'MONSTER 500ML', '#22d3ee', '#090d16');
  const imgRedBull = makeInlineProductArt('Red Bull Tropical Edition', 'RED BULL 250ML', '#facc15', '#172554');
  const imgColdBundle = makeInlineProductArt('Weekend Cold Drinks & Ice', 'KWIK STOP COMBO', '#38bdf8', '#082f49');
  const imgCadbury = makeInlineProductArt('Cadbury Dairy Milk 180g', 'CADBURY', '#a855f7', '#2e1065');

  const products: Product[] = [
    {
      id: 'prod-ks-001',
      imageUrl: imgMonster,
      name: 'Monster Energy Ultra Zero',
      brand: 'Monster',
      flavor: 'Zero Sugar Citrus',
      size: '500mL',
      category: 'Energy Drinks',
      packagingType: 'Can',
      promotionalAppeal: 'Ice-cold zero-sugar energy boost for Townsville commuters and late shifts.',
      colorTheme: ['#22d3ee', '#0f172a'],
      targetAudience: 'Commuters, tradies & students in Hermit Park',
      status: 'Draft Scheduled',
      createdAt: nowIso,
      mediaType: 'image',
      isFullyAutomated: true,
      automatedScheduledDate: todayISO,
      automatedScheduledTime: '17:00',
      automatedPlatform: 'Both',
      internetSearchPerformed: true,
      internetSearchNotes:
        'Monster Ultra 500mL Zero Sugar performs strongly during afternoon convenience hours (3 PM–6 PM). Pair with "Ice-cold from the chiller" messaging.',
    },
    {
      id: 'prod-ks-002',
      imageUrl: imgRedBull,
      name: 'Red Bull Tropical Edition',
      brand: 'Red Bull',
      flavor: 'Tropical Fruit',
      size: '250mL',
      category: 'Energy Drinks',
      packagingType: 'Can',
      promotionalAppeal: 'Vibrant tropical pick-me-up queued for tonight’s 9:00 PM AI batch.',
      colorTheme: ['#facc15', '#172554'],
      targetAudience: 'Local shoppers & drivers',
      status: 'Queued',
      createdAt: nowIso,
      mediaType: 'image',
      isFullyAutomated: true,
      automatedScheduledDate: tomorrowISO,
      automatedScheduledTime: '12:00',
      automatedPlatform: 'Facebook',
      extraNotes: 'Highlight chilled 250mL cans on Queens Rd',
    },
    {
      id: 'prod-ks-003',
      imageUrl: imgColdBundle,
      name: 'Weekend Cold Drinks & Ice Bundle',
      brand: 'Kwik Stop',
      flavor: 'Chilled Soft Drinks + 5kg Ice',
      size: 'Bundle',
      category: 'Convenience Store Promotions',
      packagingType: 'Pack',
      promotionalAppeal: 'Ready-to-go esky & weekend BBQ chiller special for Hermit Park locals.',
      colorTheme: ['#38bdf8', '#082f49'],
      targetAudience: 'Townsville weekend shoppers',
      status: 'Scheduled',
      createdAt: nowIso,
      mediaType: 'image',
      automatedScheduledDate: todayISO,
      automatedScheduledTime: '17:00',
      automatedPlatform: 'Both',
    },
    {
      id: 'prod-ks-004',
      imageUrl: imgCadbury,
      name: 'Cadbury Dairy Milk Block',
      brand: 'Cadbury',
      flavor: 'Classic Milk Chocolate',
      size: '180g',
      category: 'Confectionery',
      packagingType: 'Bar',
      promotionalAppeal: 'Evening sweet treat favourite stocked fresh on Queens Rd.',
      colorTheme: ['#a855f7', '#2e1065'],
      targetAudience: 'Families & evening shoppers',
      status: 'Posted',
      createdAt: nowIso,
      mediaType: 'image',
      automatedScheduledDate: yesterdayISO,
      automatedScheduledTime: '15:30',
      automatedPlatform: 'Both',
    },
  ];

  const captionsByProductId: Record<string, GeneratedCaption[]> = {};
  const hashtagsByProductId: Record<string, string[]> = {};
  for (const p of products) {
    captionsByProductId[p.id] = buildFallbackCaptions(p, settings);
    hashtagsByProductId[p.id] = [
      '#KwikStop',
      '#HermitPark',
      '#Townsville',
      `#${p.category.replace(/[^a-zA-Z0-9]/g, '')}`,
      '#QLDLocal',
      '#ConvenienceStore',
    ];
  }

  const schedules: Schedule[] = [
    {
      id: 'sched-ks-001',
      productId: 'prod-ks-003',
      date: todayISO,
      time: '17:00',
      platform: 'Both',
      status: 'pending',
      createdAt: nowIso,
      productName: 'Weekend Cold Drinks & Ice Bundle',
      productImage: imgColdBundle,
      brand: 'Kwik Stop',
      category: 'Convenience Store Promotions',
    },
    {
      id: 'sched-ks-002',
      productId: 'prod-ks-002',
      date: tomorrowISO,
      time: '12:00',
      platform: 'Facebook',
      status: 'pending',
      createdAt: nowIso,
      productName: 'Red Bull Tropical Edition',
      productImage: imgRedBull,
      brand: 'Red Bull',
      category: 'Energy Drinks',
    },
  ];

  const templates: Template[] = [
    {
      id: 'tmpl-ks-01',
      type: 'hashtag',
      title: 'Kwik Stop Local QLD Tags',
      content: '#KwikStop #HermitPark #TownsvilleLocal #QueensRd #SupportLocalQLD',
      createdAt: nowIso,
      alwaysUseAutomated: true,
    },
    {
      id: 'tmpl-ks-02',
      type: 'hashtag',
      title: 'Chilled Energy & Drinks',
      content: '#IceCold #EnergyBoost #ChilledDrinks #GrabAndGo #QLDWeather',
      createdAt: nowIso,
      alwaysUseAutomated: false,
    },
    {
      id: 'tmpl-ks-03',
      type: 'content',
      title: 'Kwik Stop Store Sign-Off',
      content: settings.defaultCTA,
      createdAt: nowIso,
      alwaysUseAutomated: true,
    },
  ];

  const folders: Folder[] = [
    {
      id: 'fold-ks-01',
      name: 'Cold Drinks & Energy',
      description: 'Packshots for energy cans, iced coffees, and soft drink promos at Kwik Stop.',
      createdAt: nowIso,
    },
    {
      id: 'fold-ks-02',
      name: 'Weekend Specials & Ice',
      description: 'Ice bag bundles, snack combos, and Townsville weekend deals.',
      createdAt: nowIso,
    },
  ];

  const assets: Asset[] = [
    {
      id: 'asset-ks-01',
      folderId: 'fold-ks-01',
      name: 'Monster Ultra Chiller Hero',
      imageUrl: imgMonster,
      mediaType: 'image',
      description: '500mL zero-sugar Monster Energy can ready for afternoon chiller promo.',
      createdAt: nowIso,
    },
    {
      id: 'asset-ks-02',
      folderId: 'fold-ks-02',
      name: 'Weekend Ice & Cold Drink Bundle',
      imageUrl: imgColdBundle,
      mediaType: 'image',
      description: '5kg ice & cold drink multipack feature card.',
      createdAt: nowIso,
    },
  ];

  const notifications: Notification[] = [
    {
      id: 'notif-ks-01',
      type: 'warning',
      title: '1 Campaign Draft Ready for Approval',
      message: 'Monster Energy Ultra Zero (500mL) is waiting in Product Studio for manager approval.',
      time: 'Today · Chiller Promo',
    },
    {
      id: 'notif-ks-02',
      type: 'info',
      title: 'Nightly 9:00 PM AI Batch Queued',
      message: 'Red Bull Tropical Edition 250mL is queued for tonight’s automated studio run.',
      time: 'Scheduled 9:00 PM AEST',
    },
  ];

  const logs: AuditLog[] = [
    {
      id: 'log-ks-01',
      userId: 'system',
      userEmail: 'StoreSocial Studio',
      action: 'Published Campaign',
      details: 'Cadbury Dairy Milk Block 180g posted to Facebook & Instagram.',
      timestamp: nowIso,
    },
  ];

  return {
    products,
    captionsByProductId,
    hashtagsByProductId,
    templates,
    schedules,
    posts: [],
    settings,
    logs,
    notifications,
    folders,
    assets,
    tokenLogs: [],
  };
}

export function loadStoreSocialState(businessConfig?: BusinessConfig): StoreSocialPersistedState {
  try {
    const raw = localStorage.getItem(FB_POST_STORAGE_KEY);
    if (!raw) {
      const seeded = buildSeedState(businessConfig);
      saveStoreSocialState(seeded, { skipCloudSync: true });
      return seeded;
    }
    const parsed = JSON.parse(raw) as Partial<StoreSocialPersistedState>;
    const defaults = buildDefaultSettings(businessConfig);
    return {
      products: Array.isArray(parsed.products) ? parsed.products : [],
      captionsByProductId: parsed.captionsByProductId ?? {},
      hashtagsByProductId: parsed.hashtagsByProductId ?? {},
      templates: Array.isArray(parsed.templates) ? parsed.templates : [],
      schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
      posts: Array.isArray(parsed.posts) ? parsed.posts : [],
      settings: {
        ...defaults,
        ...(parsed.settings ?? {}),
        // Never hydrate private credentials from localStorage
        fbAppSecret: '',
        fbAccessToken: '',
        igAccessToken: '',
        geminiApiKey: '',
        imageProviders: (() => {
          const saved = Array.isArray(parsed.settings?.imageProviders) && parsed.settings.imageProviders.length > 0
            ? parsed.settings.imageProviders
            : defaults.imageProviders!;
          if (saved.some((p) => p.key === 'ai-horde')) return saved;
          const next = [...saved];
          next.splice(1, 0, {
            key: 'ai-horde',
            label: 'AI Horde (Free Community Overnight Provider)',
            enabled: false,
            priority: 2,
          });
          return next.map((p, i) => ({ ...p, priority: i + 1 }));
        })(),
        logoWatermark: {
          ...defaults.logoWatermark!,
          ...(parsed.settings?.logoWatermark ?? {}),
        },
      },
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      folders: Array.isArray(parsed.folders) ? parsed.folders : [],
      assets: Array.isArray(parsed.assets) ? parsed.assets : [],
      tokenLogs: Array.isArray(parsed.tokenLogs) ? parsed.tokenLogs : [],
    };
  } catch {
    return buildSeedState(businessConfig);
  }
}

export function saveStoreSocialState(
  state: StoreSocialPersistedState,
  options?: { skipCloudSync?: boolean; actorName?: string }
): void {
  try {
    // Strip any secret token fields before persisting to localStorage or cloud state
    const sanitized: StoreSocialPersistedState = {
      ...state,
      settings: {
        ...state.settings,
        fbAppSecret: '',
        fbAccessToken: '',
        igAccessToken: '',
        geminiApiKey: '',
      },
    };
    localStorage.setItem(FB_POST_STORAGE_KEY, JSON.stringify(sanitized));
    if (!options?.skipCloudSync) {
      syncModuleState('fb_posts', sanitized, options?.actorName || 'StoreSocial AI');
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function loadState(businessConfig?: BusinessConfig): StoreSocialPersistedState {
  return loadStoreSocialState(businessConfig);
}

function saveState(state: StoreSocialPersistedState, actorName?: string): void {
  saveStoreSocialState(state, { actorName });
}

export function getFbPostDashboardSummary(businessConfig?: BusinessConfig): FbPostSummary {
  const state = loadState(businessConfig);
  const timeZone = businessConfig?.timezone || AU_TIMEZONE;
  const hour12 = businessConfig?.timeFormat !== '24h';
  return computeFbPostSummary(state.products, state.schedules, timeZone, hour12);
}

export class StoreSocialApiClient {
  private baseUrl: string;
  private defaultHeaders: Record<string, string>;
  private currentUser?: StaffProfile | null;
  private businessConfig?: BusinessConfig;

  constructor(context?: ApiClientContext) {
    this.currentUser = context?.currentUser;
    this.businessConfig = context?.businessConfig;
    this.baseUrl = (context?.businessConfig?.socialIntegration?.apiBaseUrl || '')
      .trim()
      .replace(/\/$/, '');
    this.defaultHeaders = {
      ...(context?.currentUser?.id ? { 'x-ksbm-user-id': context.currentUser.id } : {}),
      ...(context?.currentUser?.name ? { 'x-ksbm-user-name': context.currentUser.name } : {}),
      ...(context?.currentUser?.role ? { 'x-ksbm-user-role': context.currentUser.role } : {}),
    };
  }

  private get operatorLabel(): string {
    return this.currentUser?.name || 'Kwik Stop Staff';
  }

  private get operatorId(): string {
    return this.currentUser?.id || 'staff';
  }

  private async requestWithFallback<T>(
    path: string,
    init: RequestInit | undefined,
    localHandler: () => Promise<T> | T
  ): Promise<T> {
    if (!this.baseUrl) {
      return await localHandler();
    }
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...this.defaultHeaders,
          ...(init?.headers || {}),
        },
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || data?.message || `Request failed (${response.status})`);
      }
      return data as T;
    } catch (err) {
      // Seamless fallback to localStorage if configured backend is unreachable
      if (err instanceof TypeError || (err instanceof Error && /fetch|network/i.test(err.message))) {
        return await localHandler();
      }
      throw err;
    }
  }

  private appendAuditLog(state: StoreSocialPersistedState, action: string, details: string) {
    state.logs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: this.operatorId,
      userEmail: this.operatorLabel,
      action,
      details,
      timestamp: new Date().toISOString(),
    });
    state.logs = state.logs.slice(0, 80);
  }

  private appendTokenLog(
    state: StoreSocialPersistedState,
    action: string,
    modelName: string,
    promptChars: number,
    completionChars: number
  ) {
    const promptTokens = Math.max(40, Math.round(promptChars / 4));
    const completionTokens = Math.max(25, Math.round(completionChars / 4));
    state.tokenLogs.unshift({
      id: `tok_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: this.operatorId,
      userEmail: this.operatorLabel,
      action,
      agentName: 'Gemini (KSBM)',
      modelName,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      timestamp: new Date().toISOString(),
    });
    state.tokenLogs = state.tokenLogs.slice(0, 80);
  }

  private getEffectiveModel(_settings: Settings): string {
    return 'gemini-3.5-flash-lite';
  }

  private async fetchSocialServer<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`/api/social${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...this.defaultHeaders,
        ...(init?.headers || {}),
      },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        (data as { error?: string; message?: string })?.error ||
          (data as { message?: string })?.message ||
          `Server request failed (${response.status})`
      );
    }
    return data as T;
  }

  getServerStatus(): Promise<SocialServerStatus> {
    return this.fetchSocialServer<SocialServerStatus>('/status', { method: 'GET' });
  }

  uploadSocialMedia(dataUrl: string, filename: string, folder = 'posts') {
    return this.fetchSocialServer<{
      success: boolean;
      url: string;
      path: string;
      contentType: string;
      sizeBytes: number;
      bucket: string;
    }>('/upload-media', {
      method: 'POST',
      body: JSON.stringify({ dataUrl, filename, folder }),
    });
  }

  analyzeProductWithWebSearch(payload: {
    imageDataUrl?: string;
    productName?: string;
    brand?: string;
    flavor?: string;
    price?: string;
    notes?: string;
    category?: string;
  }) {
    const state = loadState(this.businessConfig);
    return this.fetchSocialServer<AiAnalyzeResult>('/ai/analyze', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        storeName: state.settings.storeName,
        address: state.settings.address,
        openingHours: state.settings.openingHours,
        defaultCTA:
          this.businessConfig?.socialIntegration?.defaultCTA || state.settings.defaultCTA,
      }),
    });
  }

  generateStudioBackground(payload: {
    prompt?: string;
    style?: string;
    width?: number;
    height?: number;
    providers?: ImageProviderPreference[];
  }) {
    const state = loadState(this.businessConfig);
    const list = (payload.providers || state.settings.imageProviders || [])
      .slice()
      .sort((a, b) => a.priority - b.priority);
    const providerOrder =
      list.length > 0
        ? list.map((p) => p.key)
        : ['cloudflare', 'ai-horde', 'pollinations', 'gemini', 'local'];
    const enabledProviders: Record<string, boolean> = {};
    for (const p of list) enabledProviders[p.key] = p.enabled;

    return this.fetchSocialServer<BackgroundGenResult>('/ai/generate-background', {
      method: 'POST',
      body: JSON.stringify({
        prompt: payload.prompt,
        style: payload.style,
        width: payload.width,
        height: payload.height,
        providerOrder,
        enabledProviders,
      }),
    });
  }

  // Initial Dashboard & Catalog Feeds
  getProducts(): Promise<Product[]> {
    return this.requestWithFallback('/api/products', undefined, () => loadState(this.businessConfig).products);
  }

  getSchedules(): Promise<Schedule[]> {
    return this.requestWithFallback('/api/schedules', undefined, () => loadState(this.businessConfig).schedules);
  }

  getTemplates(): Promise<Template[]> {
    return this.requestWithFallback('/api/templates', undefined, () => loadState(this.businessConfig).templates);
  }

  getLogs(): Promise<AuditLog[]> {
    return this.requestWithFallback('/api/logs', undefined, () => loadState(this.businessConfig).logs);
  }

  getNotifications(): Promise<Notification[]> {
    return this.requestWithFallback('/api/notifications', undefined, () => loadState(this.businessConfig).notifications);
  }

  getSettings(): Promise<Settings> {
    return this.requestWithFallback('/api/settings', undefined, () => loadState(this.businessConfig).settings);
  }

  getFolders(): Promise<Folder[]> {
    return this.requestWithFallback('/api/folders', undefined, () => loadState(this.businessConfig).folders);
  }

  getAssets(): Promise<Asset[]> {
    return this.requestWithFallback('/api/assets', undefined, () => loadState(this.businessConfig).assets);
  }

  getTokenUsage(): Promise<TokenUsageLog[]> {
    return this.requestWithFallback('/api/token-usage', undefined, () => loadState(this.businessConfig).tokenLogs);
  }

  // Products & Campaigns
  uploadProduct(payload: {
    name: string;
    imageUrl: string;
    category: string;
    mediaType?: 'image' | 'video';
  }) {
    return this.requestWithFallback<{ success: boolean; product: Product }>(
      '/api/products/upload',
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const state = loadState(this.businessConfig);
        const product: Product = {
          id: `prod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          imageUrl: payload.imageUrl,
          name: payload.name,
          brand: this.businessConfig?.storeName || 'Kwik Stop',
          flavor: 'Original',
          size: 'Standard',
          category: payload.category,
          packagingType: 'Pack',
          promotionalAppeal: `Featured ${payload.category} item now in stock.`,
          colorTheme: ['#6366f1', '#0f172a'],
          targetAudience: 'Local Hermit Park shoppers',
          status: 'Ready',
          createdAt: new Date().toISOString(),
          mediaType: payload.mediaType || 'image',
          createdBy: this.operatorLabel,
        };
        state.products.unshift(product);
        this.appendAuditLog(state, 'Imported Studio Asset', `${product.name} (${product.category})`);
        saveState(state);
        return { success: true, product };
      }
    );
  }

  uploadAutomatedCampaign(payload: {
    imageUrl: string;
    category: string;
    mediaType: 'image' | 'video';
    date: string;
    time: string;
    platform: 'Facebook' | 'Instagram' | 'Both';
    extraNotes?: string;
  }) {
    return this.requestWithFallback<{ success: boolean; product: Product }>(
      '/api/products/upload-automated',
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const state = loadState(this.businessConfig);
        const product: Product = {
          id: `prod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          imageUrl: payload.imageUrl,
          originalImageUrl: payload.imageUrl,
          name: `${payload.category} Promo #${state.products.length + 1}`,
          brand: 'Pending AI Scan',
          flavor: 'Pending Scan',
          size: 'Standard',
          category: payload.category,
          packagingType: 'Pack',
          promotionalAppeal: 'Queued for nightly 9:00 PM AI scan and caption drafting.',
          colorTheme: ['#f59e0b', '#0f172a'],
          targetAudience: 'Local convenience store customers',
          status: 'Queued',
          createdAt: new Date().toISOString(),
          mediaType: payload.mediaType,
          isFullyAutomated: true,
          automatedScheduledDate: payload.date,
          automatedScheduledTime: payload.time,
          automatedPlatform: payload.platform,
          extraNotes: payload.extraNotes,
          createdBy: this.operatorLabel,
        };
        state.products.unshift(product);
        this.appendAuditLog(
          state,
          'Queued Automated Post',
          `${product.name} queued for ${payload.date} ${payload.time} (${payload.platform})`
        );
        saveState(state);
        return { success: true, product };
      }
    );
  }

  uploadManualCreative(payload: Record<string, unknown>, signal?: AbortSignal) {
    return this.requestWithFallback<{ success: boolean; product?: Product }>(
      '/api/products/upload-manual',
      { method: 'POST', signal, body: JSON.stringify(payload) },
      async () => {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const state = loadState(this.businessConfig);
        const name = String(payload.name || 'Kwik Stop Special').trim();
        const brand = String(payload.brand || this.businessConfig?.storeName || 'Kwik Stop').trim();
        const flavor = String(payload.flavor || 'Classic').trim();
        const size = String(payload.size || 'Standard').trim();
        const bgStyle = getComputedBgStyle(
          String(payload.backgroundStyle || 'Auto'),
          flavor,
          name
        );
        const sourceImageUrl = String(payload.imageUrl || '');
        const bannerText =
          payload.bannerTitleMode === 'None'
            ? ''
            : String(payload.bannerTitleText || payload.bannerTitlePreset || 'NEW ARRIVAL');
        const offerBadgeText = payload.offerBadgeEnabled
          ? String(payload.offerBadgeText || 'SPECIAL')
          : '';
        const footerCaption = String(
          payload.footerCaption ||
            this.businessConfig?.socialIntegration?.defaultCTA ||
            `Available at ${this.businessConfig?.storeName || 'Kwik Stop'}`
        );

        const compositeUrl = await renderStudioCompositeDataUrl({
          title: name,
          brand,
          flavor,
          size,
          theme: bgStyle,
          storeName: this.businessConfig?.storeName || 'Kwik Stop',
          bannerText,
          offerBadgeText,
          footerCaption,
          sourceImageUrl: sourceImageUrl || undefined,
        });

        const product: Product = {
          id: `prod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          imageUrl: compositeUrl,
          originalImageUrl: sourceImageUrl || compositeUrl,
          name,
          brand,
          flavor,
          size,
          category: 'Convenience Store Promotions',
          packagingType: String(payload.packagingType || 'Pack'),
          promotionalAppeal: String(payload.slogan || payload.extraNotes || `${brand} ${name} now available in store.`),
          colorTheme: ['#6366f1', '#0f172a'],
          targetAudience: 'Hermit Park & Townsville shoppers',
          status: 'Draft Scheduled',
          createdAt: new Date().toISOString(),
          mediaType: 'image',
          isManualCreative: true,
          manualSettings: payload,
          extraNotes: String(payload.extraNotes || ''),
          createdBy: this.operatorLabel,
        };

        state.products.unshift(product);
        state.captionsByProductId[product.id] = buildFallbackCaptions(product, state.settings);
        state.hashtagsByProductId[product.id] = [
          '#KwikStop',
          '#HermitPark',
          '#Townsville',
          `#${brand.replace(/[^a-zA-Z0-9]/g, '') || 'Special'}`,
          '#FreshStock',
        ];
        this.appendAuditLog(state, 'Created Studio Creative', `${brand} ${name} (${bgStyle})`);
        saveState(state);
        return { success: true, product };
      }
    );
  }

  updateProduct(productId: string, updates: Partial<Product>) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/products/${productId}`,
      { method: 'PUT', body: JSON.stringify(updates) },
      () => {
        const state = loadState(this.businessConfig);
        state.products = state.products.map((p) => (p.id === productId ? { ...p, ...updates } : p));
        saveState(state);
        return { success: true };
      }
    );
  }

  deleteProduct(productId: string) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/products/${productId}`,
      { method: 'DELETE' },
      () => {
        const state = loadState(this.businessConfig);
        const removed = state.products.find((p) => p.id === productId);
        state.products = state.products.filter((p) => p.id !== productId);
        state.schedules = state.schedules.filter((s) => s.productId !== productId);
        delete state.captionsByProductId[productId];
        delete state.hashtagsByProductId[productId];
        if (removed) {
          this.appendAuditLog(state, 'Deleted Product Card', removed.name);
        }
        saveState(state);
        return { success: true };
      }
    );
  }

  async processProductNow(productId: string) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/products/${productId}/process-now`,
      { method: 'POST' },
      async () => {
        await this.recognizeProduct(productId);
        await this.generateCaptions(productId, { force: true });
        await this.generateHashtags(productId, 16, true);

        const state = loadState(this.businessConfig);
        const product = state.products.find((p) => p.id === productId);
        if (product) {
          const workflow =
            this.businessConfig?.socialIntegration?.approvalWorkflow ||
            state.settings.approvalWorkflow;
          if (workflow === 'Auto Publish') {
            product.status = 'Scheduled';
            const date =
              product.automatedScheduledDate ||
              formatISODateAU(new Date(), this.businessConfig?.timezone || AU_TIMEZONE);
            const time = product.automatedScheduledTime || '17:00';
            state.schedules.unshift({
              id: `sched_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              productId: product.id,
              date,
              time,
              platform: product.automatedPlatform || 'Both',
              status: 'pending',
              createdAt: new Date().toISOString(),
              productName: product.name,
              productImage: product.imageUrl,
              brand: product.brand,
              category: product.category,
            });
          } else {
            product.status = 'Draft Scheduled';
          }
          this.appendAuditLog(
            state,
            'AI Batch Processed',
            `${product.name} moved to ${product.status}.`
          );
          saveState(state);
        }
        return { success: true };
      }
    );
  }

  stopProductProduction(productId: string) {
    return this.requestWithFallback<{ success: boolean; error?: string }>(
      `/api/products/${productId}/stop`,
      { method: 'POST' },
      () => {
        const state = loadState(this.businessConfig);
        state.products = state.products.map((p) =>
          p.id === productId ? { ...p, status: 'Queued' } : p
        );
        saveState(state);
        return { success: true };
      }
    );
  }

  approveAutomation(productId: string) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/products/${productId}/approve-automation`,
      { method: 'POST' },
      () => {
        const state = loadState(this.businessConfig);
        const product = state.products.find((p) => p.id === productId);
        if (!product) return { success: false };

        const timeZone = this.businessConfig?.timezone || AU_TIMEZONE;
        const scheduleDate = product.automatedScheduledDate || formatISODateAU(new Date(), timeZone);
        const scheduleTime = product.automatedScheduledTime || '17:00';
        const platform = product.automatedPlatform || 'Both';

        product.status = 'Scheduled';
        const alreadyScheduled = state.schedules.some(
          (s) => s.productId === productId && s.date === scheduleDate && s.status === 'pending'
        );
        if (!alreadyScheduled) {
          state.schedules.unshift({
            id: `sched_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            productId: product.id,
            date: scheduleDate,
            time: scheduleTime,
            platform,
            status: 'pending',
            createdAt: new Date().toISOString(),
            productName: product.name,
            productImage: product.imageUrl,
            brand: product.brand,
            category: product.category,
          });
        }
        this.appendAuditLog(
          state,
          'Approved AI Campaign',
          `${product.name} approved for ${scheduleDate} ${scheduleTime} (${platform})`
        );
        saveState(state);
        return { success: true };
      }
    );
  }

  async runDailyBatchNow() {
    return this.requestWithFallback<{ success: boolean; processedCount?: number; message?: string }>(
      '/api/queue/run-batch',
      { method: 'POST' },
      async () => {
        const state = loadState(this.businessConfig);
        const queued = state.products
          .filter((p) => p.status === 'Queued' || (p.status === 'Not Processed' && p.isFullyAutomated))
          .slice(0, 2);
        for (const item of queued) {
          await this.processProductNow(item.id);
        }
        return {
          success: true,
          processedCount: queued.length,
          message: `Processed ${queued.length} queued items.`,
        };
      }
    );
  }

  // AI Engines (routed through src/shared/aiClient.ts when Gemini is configured)
  async recognizeProduct(productId: string) {
    return this.requestWithFallback<{
      success: boolean;
      quotaExceeded?: boolean;
      simulated?: boolean;
      result: Partial<Product>;
      error?: string;
    }>(`/api/products/${productId}/recognize`, { method: 'POST' }, async () => {
      const state = loadState(this.businessConfig);
      const product = state.products.find((p) => p.id === productId);
      if (!product) {
        return { success: false, result: {}, error: 'Product not found' };
      }

      try {
        const aiResult = await this.analyzeProductWithWebSearch({
          imageDataUrl: product.originalImageUrl || product.imageUrl,
          productName: product.name,
          brand: product.brand !== 'Pending AI Scan' ? product.brand : undefined,
          flavor: product.flavor !== 'Pending Scan' ? product.flavor : undefined,
          category: product.category,
          notes: product.extraNotes,
        });

        const updates: Partial<Product> = {
          name: aiResult.product.name || product.name,
          brand: aiResult.product.brand || product.brand,
          flavor: aiResult.product.flavor || product.flavor,
          size: aiResult.product.size || product.size,
          packagingType: aiResult.product.packagingType || product.packagingType,
          promotionalAppeal: aiResult.product.promotionalAppeal || product.promotionalAppeal,
          targetAudience: aiResult.product.targetAudience || product.targetAudience,
          internetSearchPerformed: Boolean(aiResult.grounded),
          internetSearchNotes: aiResult.searchNotes || aiResult.product.promotionalAppeal,
        };
        Object.assign(product, updates);
        this.appendTokenLog(state, 'Recognize Product + Web Search', aiResult.model || 'gemini-3.5-flash-lite', 400, 900);
        saveState(state);
        return { success: true, simulated: !aiResult.grounded, result: updates };
      } catch {
        const fallbackBrand =
          product.brand && product.brand !== 'Pending AI Scan'
            ? product.brand
            : this.businessConfig?.storeName || 'Kwik Stop';
        const updates: Partial<Product> = {
          brand: fallbackBrand,
          flavor: product.flavor === 'Pending Scan' ? 'Original Chilled' : product.flavor,
          promotionalAppeal:
            product.extraNotes ||
            `Fresh chilled ${product.category.toLowerCase()} favourite stocked at ${state.settings.storeName}.`,
          internetSearchNotes: `Local Store Insight: Position ${product.name} with "Ice-cold on Queens Rd" afternoon promo copy.`,
        };
        Object.assign(product, updates);
        saveState(state);
        return { success: true, simulated: true, result: updates };
      }
    });
  }

  async generateCaptions(productId: string, options: { force?: boolean; type?: string } = {}) {
    return this.requestWithFallback<{
      success: boolean;
      quotaExceeded?: boolean;
      simulated?: boolean;
      cached?: boolean;
      captions: GeneratedCaption[];
      error?: string;
    }>(
      `/api/products/${productId}/generate-captions`,
      { method: 'POST', body: JSON.stringify(options) },
      async () => {
        const state = loadState(this.businessConfig);
        const product = state.products.find((p) => p.id === productId);
        if (!product) {
          return { success: false, captions: [], error: 'Product not found' };
        }

        const existing = state.captionsByProductId[productId] || [];
        const requestedTone = options.type;
        if (!options.force && existing.length > 0 && (!requestedTone || existing.some((c) => c.type === requestedTone))) {
          return { success: true, cached: true, captions: existing };
        }

        try {
          const tonesToGenerate = requestedTone ? [requestedTone] : [...CAPTION_TONES];
          const cta =
            this.businessConfig?.socialIntegration?.defaultCTA || state.settings.defaultCTA;
          const sig =
            this.businessConfig?.socialIntegration?.defaultSignature || state.settings.defaultSignature;

          const aiResp = await this.fetchSocialServer<{
            success: boolean;
            fallback?: boolean;
            captions?: Array<{ type: string; content: string }>;
            model?: string;
          }>('/ai/captions', {
            method: 'POST',
            body: JSON.stringify({
              product,
              storeName: state.settings.storeName,
              address: state.settings.address,
              openingHours: state.settings.openingHours,
              cta,
              signature: sig,
              tones: tonesToGenerate,
            }),
          });

          if (aiResp.success && !aiResp.fallback && (aiResp.captions || []).length > 0) {
            const nowIso = new Date().toISOString();
            const generated: GeneratedCaption[] = (aiResp.captions || []).map((c, idx) => {
              const matchedTone =
                CAPTION_TONES.find((t) => t.toLowerCase() === c.type.toLowerCase()) ||
                (requestedTone as GeneratedCaption['type']) ||
                'Fun';
              return {
                id: `cap_${productId}_${matchedTone.toLowerCase().replace(/\s+/g, '_')}_${Date.now()}_${idx}`,
                productId,
                platform: 'Both',
                type: matchedTone,
                content: c.content.trim(),
                isSelected: idx === 0 && existing.length === 0,
                createdAt: nowIso,
              };
            });

            const merged = [...existing];
            for (const g of generated) {
              const existingIdx = merged.findIndex((m) => m.type === g.type);
              if (existingIdx >= 0) merged[existingIdx] = g;
              else merged.push(g);
            }

            state.captionsByProductId[productId] = merged;
            this.appendTokenLog(state, 'Generate Captions', aiResp.model || 'gemini-3.5-flash-lite', 320, JSON.stringify(aiResp).length);
            this.appendAuditLog(state, 'Generated AI Captions', `${product.name} (${tonesToGenerate.join(', ')})`);
            saveState(state);
            return { success: true, captions: merged };
          }
        } catch {
          // Fall through to deterministic Australian copy templates
        }

        const fallback = buildFallbackCaptions(product, state.settings);
        const merged = [...existing];
        for (const f of fallback) {
          if (options.force || !merged.some((m) => m.type === f.type)) {
            const idx = merged.findIndex((m) => m.type === f.type);
            if (idx >= 0) merged[idx] = f;
            else merged.push(f);
          }
        }
        state.captionsByProductId[productId] = merged;
        saveState(state);
        return { success: true, simulated: true, captions: merged };
      }
    );
  }

  updateCaption(productId: string, captionId: string, content: string) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/products/${productId}/captions/${captionId}`,
      { method: 'PUT', body: JSON.stringify({ content }) },
      () => {
        const state = loadState(this.businessConfig);
        const list = state.captionsByProductId[productId] || [];
        state.captionsByProductId[productId] = list.map((c) =>
          c.id === captionId ? { ...c, content } : c
        );
        saveState(state);
        return { success: true };
      }
    );
  }

  async generateHashtags(productId: string, count: number, force = false) {
    return this.requestWithFallback<{
      success: boolean;
      quotaExceeded?: boolean;
      simulated?: boolean;
      cached?: boolean;
      hashtags: string[];
      error?: string;
    }>(
      `/api/products/${productId}/generate-hashtags`,
      { method: 'POST', body: JSON.stringify({ count, force }) },
      async () => {
        const state = loadState(this.businessConfig);
        const product = state.products.find((p) => p.id === productId);
        if (!product) {
          return { success: false, hashtags: [], error: 'Product not found' };
        }

        const existing = state.hashtagsByProductId[productId];
        if (!force && existing && existing.length > 0) {
          return { success: true, cached: true, hashtags: existing };
        }

        const autoTemplateTags = state.templates
          .filter((t) => t.type === 'hashtag' && t.alwaysUseAutomated !== false)
          .flatMap((t) => sanitizeHashtagContent(t.content).split(/\s+/))
          .filter((t) => t.startsWith('#'));

        try {
          const aiResp = await this.fetchSocialServer<{
            success: boolean;
            fallback?: boolean;
            hashtags?: string[];
            model?: string;
          }>('/ai/hashtags', {
            method: 'POST',
            body: JSON.stringify({
              product,
              storeName: state.settings.storeName,
              count: Math.min(count, 20),
            }),
          });

          if (aiResp.success && !aiResp.fallback && (aiResp.hashtags || []).length > 0) {
            const combined = Array.from(
              new Set([
                ...autoTemplateTags,
                ...(aiResp.hashtags || []).map((t) => sanitizeHashtagContent(t)).filter(Boolean),
              ])
            ).slice(0, count);

            state.hashtagsByProductId[productId] = combined;
            this.appendTokenLog(state, 'Generate Hashtags', aiResp.model || 'gemini-3.5-flash-lite', 200, JSON.stringify(aiResp).length);
            saveState(state);
            return { success: true, hashtags: combined };
          }
        } catch {
          // Fall through to deterministic tags
        }

        const fallback = Array.from(
          new Set([
            ...autoTemplateTags,
            '#KwikStop',
            '#HermitPark',
            '#Townsville',
            `#${(product.brand || 'KwikStop').replace(/[^a-zA-Z0-9]/g, '')}`,
            `#${(product.category || 'Specials').replace(/[^a-zA-Z0-9]/g, '')}`,
            '#ColdDrinks',
            '#SnacksQLD',
            '#OpenLate',
          ])
        ).slice(0, count);

        state.hashtagsByProductId[productId] = fallback;
        saveState(state);
        return { success: true, simulated: true, hashtags: fallback };
      }
    );
  }

  enhanceBackground(
    productId: string,
    payload: {
      themeName: string;
      customPrompt?: string;
      placement?: 'left' | 'center' | 'right';
      scale?: number;
      facebookOptimize?: boolean;
    }
  ) {
    return this.requestWithFallback<{
      success: boolean;
      quotaExceeded?: boolean;
      enhancedUrl: string;
      error?: string;
    }>(
      `/api/products/${productId}/enhance-background`,
      { method: 'POST', body: JSON.stringify(payload) },
      async () => {
        const state = loadState(this.businessConfig);
        const product = state.products.find((p) => p.id === productId);
        if (!product) {
          throw new Error('Product not found');
        }
        const enhancedUrl = await renderStudioCompositeDataUrl({
          title: product.name,
          brand: product.brand,
          flavor: product.flavor,
          size: product.size,
          theme: payload.themeName,
          storeName: state.settings.storeName,
          footerCaption: state.settings.defaultCTA,
          sourceImageUrl: product.originalImageUrl || product.imageUrl,
        });
        product.originalImageUrl = product.originalImageUrl || product.imageUrl;
        product.imageUrl = enhancedUrl;
        this.appendAuditLog(
          state,
          'Enhanced Studio Backdrop',
          `${product.name} (${payload.themeName})`
        );
        saveState(state);
        return { success: true, enhancedUrl };
      }
    );
  }

  // Publishing & Schedules (real Meta Graph API v22.0 via server /api/social/publish-now)
  async publishNow(postData: {
    productId: string;
    platform: string;
    caption: string;
    hashtags: string[];
    imageUrl: string;
    mediaType?: 'image' | 'video';
  }) {
    const serverRes = await this.fetchSocialServer<{
      success: boolean;
      dryRun?: boolean;
      partial?: boolean;
      message?: string;
      publicMediaUrl?: string | null;
      results?: {
        facebook?: { ok: boolean; postId?: string; permalink?: string; error?: string };
        instagram?: { ok: boolean; mediaId?: string; error?: string };
      };
      error?: string;
    }>('/publish-now', {
      method: 'POST',
      body: JSON.stringify(postData),
    });

    const state = loadState(this.businessConfig);
    const nowIso = new Date().toISOString();
    const product = state.products.find((p) => p.id === postData.productId);
    if (product && !serverRes.dryRun && serverRes.success) {
      product.status = 'Posted';
    }
    const post: Post = {
      id: `post_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      productId: postData.productId,
      platform: (postData.platform as Post['platform']) || 'Both',
      caption: postData.caption,
      hashtags: postData.hashtags,
      imageUrl: serverRes.publicMediaUrl || postData.imageUrl,
      status: serverRes.dryRun ? 'draft' : serverRes.success ? 'published' : 'failed',
      publishedAt: serverRes.dryRun ? undefined : nowIso,
      scheduledAt: nowIso,
    };
    state.posts.unshift(post);
    if (!serverRes.dryRun && serverRes.success) {
      state.schedules = state.schedules.map((s) =>
        s.productId === postData.productId && s.status === 'pending'
          ? { ...s, status: 'published' }
          : s
      );
    }
    this.appendAuditLog(
      state,
      serverRes.dryRun ? 'Dry Run Social Post' : 'Published Social Post (Live)',
      serverRes.dryRun
        ? `${product?.name || postData.productId} saved locally (Meta secrets not configured).`
        : `${product?.name || postData.productId} published to ${postData.platform}.`
    );
    state.notifications.unshift({
      id: `notif_${Date.now()}`,
      type: serverRes.dryRun ? 'warning' : 'success',
      title: serverRes.dryRun ? 'Dry Run Saved Locally' : `Live Post on ${postData.platform}`,
      message:
        serverRes.message ||
        `${product?.name || 'Campaign'} published by ${this.operatorLabel}.`,
      time: 'Just now',
    });
    saveState(state);
    return serverRes;
  }

  createSchedule(schedData: {
    productId: string;
    date: string;
    time: string;
    platform: 'Facebook' | 'Instagram' | 'Both';
  }) {
    return this.requestWithFallback<{ success: boolean; schedule: Schedule }>(
      '/api/schedules',
      { method: 'POST', body: JSON.stringify(schedData) },
      () => {
        const state = loadState(this.businessConfig);
        const product = state.products.find((p) => p.id === schedData.productId);
        if (product) {
          product.status = 'Scheduled';
          product.automatedScheduledDate = schedData.date;
          product.automatedScheduledTime = schedData.time;
          product.automatedPlatform = schedData.platform;
        }
        const schedule: Schedule = {
          id: `sched_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          productId: schedData.productId,
          date: schedData.date,
          time: schedData.time,
          platform: schedData.platform,
          status: 'pending',
          createdAt: new Date().toISOString(),
          productName: product?.name || 'Kwik Stop Promotion',
          productImage: product?.imageUrl,
          brand: product?.brand,
          category: product?.category,
        };
        state.schedules.unshift(schedule);
        this.appendAuditLog(
          state,
          'Scheduled Post',
          `${schedule.productName} scheduled for ${schedData.date} ${schedData.time} (${schedData.platform})`
        );
        saveState(state);
        return { success: true, schedule };
      }
    );
  }

  deleteSchedule(scheduleId: string) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/schedules/${scheduleId}`,
      { method: 'DELETE' },
      () => {
        const state = loadState(this.businessConfig);
        const removed = state.schedules.find((s) => s.id === scheduleId);
        state.schedules = state.schedules.filter((s) => s.id !== scheduleId);
        if (removed) {
          this.appendAuditLog(
            state,
            'Cancelled Scheduled Post',
            `${removed.productName || removed.id} (${removed.date} ${removed.time})`
          );
        }
        saveState(state);
        return { success: true };
      }
    );
  }

  // Templates
  createTemplate(payload: {
    type: 'content' | 'hashtag';
    title: string;
    content: string;
    alwaysUseAutomated?: boolean;
  }) {
    return this.requestWithFallback<{ success: boolean; template: Template }>(
      '/api/templates',
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const state = loadState(this.businessConfig);
        const template: Template = {
          id: `tmpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: payload.type,
          title: payload.title,
          content: payload.content,
          alwaysUseAutomated: payload.alwaysUseAutomated ?? true,
          createdAt: new Date().toISOString(),
        };
        state.templates.push(template);
        this.appendAuditLog(state, 'Created Template', `${template.title} (${template.type})`);
        saveState(state);
        return { success: true, template };
      }
    );
  }

  updateTemplate(templateId: string, updates: Partial<Template>) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/templates/${templateId}`,
      { method: 'PUT', body: JSON.stringify(updates) },
      () => {
        const state = loadState(this.businessConfig);
        state.templates = state.templates.map((t) =>
          t.id === templateId ? { ...t, ...updates } : t
        );
        saveState(state);
        return { success: true };
      }
    );
  }

  deleteTemplate(templateId: string) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/templates/${templateId}`,
      { method: 'DELETE' },
      () => {
        const state = loadState(this.businessConfig);
        state.templates = state.templates.filter((t) => t.id !== templateId);
        saveState(state);
        return { success: true };
      }
    );
  }

  // Media Assets Vault
  createFolder(payload: { name: string; description: string }) {
    return this.requestWithFallback<{ success: boolean; folder: Folder }>(
      '/api/folders',
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const state = loadState(this.businessConfig);
        const folder: Folder = {
          id: `fold_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: payload.name,
          description: payload.description,
          createdAt: new Date().toISOString(),
        };
        state.folders.unshift(folder);
        this.appendAuditLog(state, 'Created Vault Folder', folder.name);
        saveState(state);
        return { success: true, folder };
      }
    );
  }

  updateFolder(folderId: string, payload: { name: string; description: string }) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/folders/${folderId}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      () => {
        const state = loadState(this.businessConfig);
        state.folders = state.folders.map((f) =>
          f.id === folderId ? { ...f, ...payload } : f
        );
        saveState(state);
        return { success: true };
      }
    );
  }

  deleteFolder(folderId: string) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/folders/${folderId}`,
      { method: 'DELETE' },
      () => {
        const state = loadState(this.businessConfig);
        state.folders = state.folders.filter((f) => f.id !== folderId);
        state.assets = state.assets.filter((a) => a.folderId !== folderId);
        saveState(state);
        return { success: true };
      }
    );
  }

  createAsset(payload: {
    folderId: string;
    name: string;
    imageUrl: string;
    mediaType: 'image' | 'video';
    description: string;
  }) {
    return this.requestWithFallback<{ success: boolean; asset: Asset }>(
      '/api/assets',
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const state = loadState(this.businessConfig);
        const asset: Asset = {
          id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          folderId: payload.folderId,
          name: payload.name,
          imageUrl: payload.imageUrl,
          mediaType: payload.mediaType,
          description: payload.description,
          createdAt: new Date().toISOString(),
        };
        state.assets.unshift(asset);
        this.appendAuditLog(state, 'Added Vault Asset', asset.name);
        saveState(state);
        return { success: true, asset };
      }
    );
  }

  updateAsset(assetId: string, payload: { name: string; folderId: string; description: string }) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/assets/${assetId}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      () => {
        const state = loadState(this.businessConfig);
        state.assets = state.assets.map((a) =>
          a.id === assetId ? { ...a, ...payload } : a
        );
        saveState(state);
        return { success: true };
      }
    );
  }

  deleteAsset(assetId: string) {
    return this.requestWithFallback<{ success: boolean }>(
      `/api/assets/${assetId}`,
      { method: 'DELETE' },
      () => {
        const state = loadState(this.businessConfig);
        state.assets = state.assets.filter((a) => a.id !== assetId);
        saveState(state);
        return { success: true };
      }
    );
  }

  // Settings & Logs
  updateSettings(updates: Partial<Settings>) {
    return this.requestWithFallback<{ success: boolean; settings: Settings }>(
      '/api/settings',
      { method: 'POST', body: JSON.stringify(updates) },
      () => {
        const state = loadState(this.businessConfig);
        state.settings = { ...state.settings, ...updates };
        this.appendAuditLog(state, 'Updated Social Settings', 'StoreSocial automation preferences saved.');
        saveState(state);
        return { success: true, settings: state.settings };
      }
    );
  }

  async testGemini(_apiKey?: string) {
    try {
      return await this.fetchSocialServer<{
        success: boolean;
        message?: string;
        model?: string;
        error?: string;
      }>('/ai/test-gemini', { method: 'POST' });
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to test Gemini server connection.',
      };
    }
  }

  testFacebook(_fbData?: { fbAppId?: string; fbPageId?: string; fbAccessToken?: string }) {
    return this.fetchSocialServer<{
      success: boolean;
      accountName: string;
      pageId: string;
      fanCount: number;
      linkedIgAccountId: string | null;
      graphVersion: string;
      tokenStatus: string;
    }>('/test-facebook', { method: 'POST' });
  }

  testInstagram(_igData?: { igAccountId?: string; igAccessToken?: string }) {
    return this.fetchSocialServer<{
      success: boolean;
      accountId: string;
      username: string;
      followersCount: number;
      mediaCount: number;
      graphVersion: string;
    }>('/test-instagram', { method: 'POST' });
  }

  clearLogs() {
    return this.requestWithFallback<{ success: boolean }>(
      '/api/logs/clear',
      { method: 'POST' },
      () => {
        const state = loadState(this.businessConfig);
        state.logs = [];
        saveState(state);
        return { success: true };
      }
    );
  }

  clearTokenLogs() {
    return this.requestWithFallback<{ success: boolean }>(
      '/api/token-usage/clear',
      { method: 'POST' },
      () => {
        const state = loadState(this.businessConfig);
        state.tokenLogs = [];
        saveState(state);
        return { success: true };
      }
    );
  }

  updateAiHordeConfig(payload: {
    enabled?: boolean;
    apiKey?: string;
    clearSavedKey?: boolean;
  }) {
    return this.fetchSocialServer<{
      success: boolean;
      aiHorde: {
        enabled: boolean;
        hasSavedKey: boolean;
        keySource: 'env' | 'saved' | 'anonymous';
        maxWidth: number;
        maxHeight: number;
      };
    }>('/ai/horde/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  getAutoTiming(category?: string) {
    const qs = category ? `?category=${encodeURIComponent(category)}` : '';
    return this.fetchSocialServer<{
      success: boolean;
      autoTiming: import('../types').AutoTimingRecommendation;
    }>(`/auto-timing${qs}`);
  }

  getNightQueue() {
    return this.fetchSocialServer<{ success: boolean } & NightQueueSnapshot>('/queue');
  }

  updateNightQueueConfig(updates: Partial<NightQueueConfig>) {
    return this.fetchSocialServer<{
      success: boolean;
      config: NightQueueConfig;
      currentHour: number;
      withinWindow: boolean;
      autoTiming?: import('../types').AutoTimingRecommendation;
    }>('/queue/config', {
      method: 'PUT',
      body: JSON.stringify({
        ...updates,
        actor: this.currentUser?.name || 'Store Admin',
      }),
    });
  }

  enqueueNightQueue(input: {
    imageUrl: string;
    productName?: string;
    brand?: string;
    flavor?: string;
    price?: string;
    promoMessage?: string;
    category?: string;
    platform?: 'Facebook' | 'Instagram' | 'Both';
    useLogo?: boolean;
    logoUrl?: string;
    logoCorner?: WatermarkCorner;
    logoSizePercent?: number;
    logoOpacity?: number;
    storeName?: string;
    storeAddress?: string;
    defaultCTA?: string;
    scheduledDate?: string;
    scheduledTime?: string;
  }) {
    return this.fetchSocialServer<{
      success: boolean;
      item: NightQueuePost;
      counts: NightQueueCounts;
    }>('/queue/enqueue', {
      method: 'POST',
      body: JSON.stringify({
        ...input,
        createdBy: this.currentUser?.name || 'Store Staff',
      }),
    });
  }

  runNightQueueNow(options?: { maxItems?: number; postId?: string }) {
    return this.fetchSocialServer<{
      success: boolean;
      skipped: boolean;
      reason?: string;
      processed: number;
      succeeded: number;
      failed: number;
      snapshot: NightQueueSnapshot;
    }>('/queue/process', {
      method: 'POST',
      body: JSON.stringify(options || {}),
    });
  }

  updateNightQueuePost(
    id: string,
    updates: Partial<
      Pick<
        NightQueuePost,
        | 'caption'
        | 'hashtags'
        | 'finalImageUrl'
        | 'platform'
        | 'price'
        | 'promoMessage'
        | 'headline'
        | 'status'
        | 'scheduledDate'
        | 'scheduledTime'
        | 'scheduledAt'
        | 'useLogo'
      >
    >
  ) {
    return this.fetchSocialServer<{
      success: boolean;
      item: NightQueuePost;
      counts: NightQueueCounts;
    }>(`/queue/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        ...updates,
        actor: this.currentUser?.name || 'Store Staff',
      }),
    });
  }

  approveAndPostNightQueue(id: string) {
    return this.fetchSocialServer<{
      success: boolean;
      dryRun: boolean;
      item: NightQueuePost | null;
      message: string;
      error?: string;
      counts: NightQueueCounts;
    }>(`/queue/${encodeURIComponent(id)}/approve-post-now`, {
      method: 'POST',
      body: JSON.stringify({ actor: this.currentUser?.name || 'Store Manager' }),
    });
  }

  regenerateNightQueuePost(id: string, runNow = false) {
    return this.fetchSocialServer<{
      success: boolean;
      item: NightQueuePost;
      counts: NightQueueCounts;
    }>(`/queue/${encodeURIComponent(id)}/regenerate`, {
      method: 'POST',
      body: JSON.stringify({
        runNow,
        actor: this.currentUser?.name || 'Store Staff',
      }),
    });
  }

  deleteNightQueuePost(id: string) {
    return this.fetchSocialServer<{
      success: boolean;
      counts: NightQueueCounts;
    }>(`/queue/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }
}
