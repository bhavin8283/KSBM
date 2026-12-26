import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Download,
  Eye,
  Film,
  Image as ImageIcon,
  Layers,
  Scissors,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import type { StoreSocialApiClient } from '../services/storeSocialApi';
import type {
  BackgroundGenResult,
  ImageProviderPreference,
  LogoWatermarkConfig,
  SocialServerStatus,
} from '../types';
import { exportAnimatedReel, type ReelExportResult } from '../utils/reelMaker';
import SocialPostMockupModal from './SocialPostMockupModal';

interface ProPhotoEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  api: StoreSocialApiClient;
  productImageUrl: string;
  productName?: string;
  initialPrompt?: string;
  suggestedPrompts?: string[];
  initialBanner?: string;
  initialBadge?: string;
  initialFooter?: string;
  providers?: ImageProviderPreference[];
  logoWatermark?: LogoWatermarkConfig;
  serverStatus?: SocialServerStatus | null;
  storeName?: string;
  socialHandle?: string;
  previewCaption?: string;
  previewHashtags?: string[];
  onApplyMedia: (result: { dataUrl: string; mediaType: 'image' | 'video'; uploadedUrl?: string }) => void;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const GRADIENT_PRESETS = [
  { id: 'slate', label: 'Studio Slate', from: '#0f172a', to: '#1e1b4b', accent: '#6366f1' },
  { id: 'ice', label: 'Chiller Ice', from: '#082f49', to: '#0f172a', accent: '#38bdf8' },
  { id: 'neon', label: 'Dark Neon', from: '#090d16', to: '#3b0764', accent: '#22d3ee' },
  { id: 'luxury', label: 'Luxury Gold', from: '#1c1917', to: '#09090b', accent: '#f59e0b' },
  { id: 'tropical', label: 'Tropical', from: '#064e3b', to: '#0f172a', accent: '#34d399' },
  { id: 'fire', label: 'Fire Energy', from: '#450a0a', to: '#1c1917', accent: '#fb923c' },
] as const;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    if (src.startsWith('http://') || src.startsWith('https://')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export default function ProPhotoEditorModal({
  isOpen,
  onClose,
  api,
  productImageUrl,
  productName = 'Product',
  initialPrompt = '',
  suggestedPrompts = [],
  initialBanner = '',
  initialBadge = '',
  initialFooter = 'Available at Kwik Stop — 92 Queens Rd',
  providers,
  logoWatermark,
  serverStatus,
  storeName = 'Kwik Stop',
  socialHandle = '@kwikstopqueensrd',
  previewCaption,
  previewHashtags = [],
  onApplyMedia,
  onNotify,
}: ProPhotoEditorModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [format, setFormat] = useState<'1080x1080' | '1080x1350'>('1080x1080');
  const [bgPrompt, setBgPrompt] = useState(initialPrompt);
  const [bgImageUrl, setBgImageUrl] = useState<string>('');
  const [gradientId, setGradientId] = useState<(typeof GRADIENT_PRESETS)[number]['id']>('ice');
  const [isGeneratingBg, setIsGeneratingBg] = useState(false);
  const [bgResultInfo, setBgResultInfo] = useState<BackgroundGenResult | null>(null);

  const [useCutout, setUseCutout] = useState(false);
  const [cutoutDataUrl, setCutoutDataUrl] = useState<string>('');
  const [isRemovingBg, setIsRemovingBg] = useState(false);
  const [removeBgStatus, setRemoveBgStatus] = useState('');

  const [productScale, setProductScale] = useState(66);
  const [productOffsetY, setProductOffsetY] = useState(2);
  const [softShadow, setSoftShadow] = useState(true);

  const [bannerText, setBannerText] = useState(initialBanner);
  const [badgeText, setBadgeText] = useState(initialBadge);
  const [footerText, setFooterText] = useState(initialFooter);
  const [applyLogo, setApplyLogo] = useState(logoWatermark?.enabled !== false);

  const [isSaving, setIsSaving] = useState(false);

  // Reel / Video maker state
  const [reelDuration, setReelDuration] = useState(6);
  const [reelAspect, setReelAspect] = useState<'9:16' | '1:1'>('9:16');
  const [isExportingReel, setIsExportingReel] = useState(false);
  const [reelProgress, setReelProgress] = useState(0);
  const [reelResult, setReelResult] = useState<ReelExportResult | null>(null);
  const [mockupPreview, setMockupPreview] = useState<{
    isOpen: boolean;
    imageUrl: string;
    mediaType: 'image' | 'video';
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setBgPrompt(
        initialPrompt ||
          `Commercial studio backdrop for ${productName}, crisp lighting, clean empty center podium, no text, no logos`
      );
      setBannerText(initialBanner);
      setBadgeText(initialBadge);
      setFooterText(initialFooter);
      setApplyLogo(logoWatermark?.enabled !== false);
      setReelResult(null);
    }
  }, [isOpen, initialPrompt, productName, initialBanner, initialBadge, initialFooter, logoWatermark?.enabled]);

  useEffect(() => {
    return () => {
      if (reelResult?.url) URL.revokeObjectURL(reelResult.url);
    };
  }, [reelResult]);

  const drawComposite = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = 1080;
    const height = format === '1080x1350' ? 1350 : 1080;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Layer 1: Background (AI image or local gradient studio canvas)
    const preset = GRADIENT_PRESETS.find((g) => g.id === gradientId) || GRADIENT_PRESETS[0];
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, preset.from);
    grad.addColorStop(1, preset.to);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(width / 2, height * 0.5, 40, width / 2, height * 0.5, width * 0.45);
    glow.addColorStop(0, `${preset.accent}44`);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    if (bgImageUrl) {
      const bgImg = await loadImage(bgImageUrl);
      if (bgImg) {
        const scale = Math.max(width / bgImg.width, height / bgImg.height);
        const dw = bgImg.width * scale;
        const dh = bgImg.height * scale;
        ctx.drawImage(bgImg, (width - dw) / 2, (height - dh) / 2, dw, dh);
        // Subtle dark veil for product pop & readability
        ctx.fillStyle = 'rgba(2, 6, 23, 0.22)';
        ctx.fillRect(0, 0, width, height);
      }
    }

    // Layer 2: Real sharp product photo (never AI redrawn!)
    const activeProductSrc = useCutout && cutoutDataUrl ? cutoutDataUrl : productImageUrl;
    const prodImg = await loadImage(activeProductSrc);
    if (prodImg) {
      const maxDim = width * (productScale / 100);
      const scale = Math.min(maxDim / prodImg.width, (height * (productScale / 100)) / prodImg.height);
      const dw = prodImg.width * scale;
      const dh = prodImg.height * scale;
      const dx = (width - dw) / 2;
      const dy = (height - dh) / 2 + (productOffsetY / 100) * height;

      if (softShadow) {
        // Grounded elliptical studio contact shadow
        ctx.save();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
        ctx.filter = 'blur(26px)';
        ctx.beginPath();
        ctx.ellipse(width / 2, dy + dh - 8, dw * 0.36, 28, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      if (softShadow) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
        ctx.shadowBlur = 32;
        ctx.shadowOffsetY = 14;
      }
      if (!useCutout) {
        ctx.beginPath();
        ctx.roundRect(dx, dy, dw, dh, 28);
        ctx.clip();
      }
      ctx.drawImage(prodImg, dx, dy, dw, dh);
      ctx.restore();
    }

    // Layer 3: Promotional banner headline, price/offer badge, footer CTA
    if (bannerText.trim()) {
      const text = bannerText.trim().toUpperCase().slice(0, 28);
      ctx.font = '900 42px system-ui, sans-serif';
      const tw = Math.min(ctx.measureText(text).width + 64, width - 96);
      const bx = (width - tw) / 2;
      const by = 64;
      ctx.save();
      ctx.fillStyle = 'rgba(79, 70, 229, 0.94)';
      ctx.shadowColor = 'rgba(0,0,0,0.4)';
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, 76, 22);
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 40px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, width / 2, by + 39);
    }

    if (badgeText.trim()) {
      ctx.save();
      ctx.translate(width - 140, 220);
      ctx.rotate(0.16);
      ctx.fillStyle = '#dc2626';
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.arc(0, 0, 86, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 30px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText.trim().toUpperCase().slice(0, 12), 0, 2);
      ctx.restore();
    }

    if (footerText.trim()) {
      ctx.save();
      ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
      ctx.fillRect(0, height - 92, width, 92);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '800 28px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(footerText.trim().slice(0, 54), width / 2, height - 46);
      ctx.restore();
    }

    // Automatic Business Logo Watermark
    if (applyLogo && logoWatermark?.logoUrl) {
      const logoImg = await loadImage(logoWatermark.logoUrl);
      if (logoImg) {
        const pct = Math.min(Math.max(logoWatermark.sizePercent || 18, 8), 40) / 100;
        const lw = width * pct;
        const lh = lw * (logoImg.height / (logoImg.width || 1));
        const pad = 34;
        let lx = width - lw - pad;
        let ly = height - lh - (footerText.trim() ? 104 : pad);
        if (logoWatermark.corner === 'TL') {
          lx = pad;
          ly = pad;
        } else if (logoWatermark.corner === 'TR') {
          lx = width - lw - pad;
          ly = pad;
        } else if (logoWatermark.corner === 'BL') {
          lx = pad;
          ly = height - lh - (footerText.trim() ? 104 : pad);
        }
        ctx.save();
        ctx.globalAlpha = Math.min(Math.max(logoWatermark.opacity ?? 0.9, 0.15), 1);
        ctx.drawImage(logoImg, lx, ly, lw, lh);
        ctx.restore();
      }
    }
  }, [
    format,
    gradientId,
    bgImageUrl,
    useCutout,
    cutoutDataUrl,
    productImageUrl,
    productScale,
    productOffsetY,
    softShadow,
    bannerText,
    badgeText,
    footerText,
    applyLogo,
    logoWatermark,
  ]);

  useEffect(() => {
    if (isOpen) void drawComposite();
  }, [isOpen, drawComposite]);

  const handleGenerateBg = async () => {
    setIsGeneratingBg(true);
    try {
      const res = await api.generateStudioBackground({
        prompt: bgPrompt,
        style: gradientId,
        width: 1024,
        height: format === '1080x1350' ? 1280 : 1024,
        providers,
      });
      setBgResultInfo(res);
      if (res.imageDataUrl) {
        setBgImageUrl(res.imageDataUrl);
        onNotify?.(`Background generated via ${res.providerUsed.toUpperCase()}.`, 'success');
      } else {
        setBgImageUrl('');
        onNotify?.('Using Local Studio Gradient Canvas (zero-API fallback).', 'info');
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Background generation failed.', 'error');
    } finally {
      setIsGeneratingBg(false);
    }
  };

  const handleToggleCutout = async (next: boolean) => {
    if (!next) {
      setUseCutout(false);
      return;
    }
    if (cutoutDataUrl) {
      setUseCutout(true);
      return;
    }
    if (!productImageUrl) {
      onNotify?.('Upload a product photo first to remove its background.', 'info');
      return;
    }
    setIsRemovingBg(true);
    setRemoveBgStatus('Loading cutout engine in browser...');
    try {
      const bgRemoveMod = await import('@imgly/background-removal');
      const removeBackground = bgRemoveMod.removeBackground;
      setRemoveBgStatus('Removing background (keeping product label sharp)...');
      const blob = await removeBackground(productImageUrl);
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not convert cutout image.'));
        reader.readAsDataURL(blob);
      });
      setCutoutDataUrl(dataUrl);
      setUseCutout(true);
      onNotify?.('Background removed cleanly! Real packaging text preserved.', 'success');
    } catch (err) {
      console.warn('Background removal fallback:', err);
      setUseCutout(false);
      onNotify?.(
        'In-browser background removal could not run on this device — keeping clean rounded photo overlay with soft shadow.',
        'info'
      );
    } finally {
      setIsRemovingBg(false);
      setRemoveBgStatus('');
    }
  };

  const exportJpegDataUrl = () => {
    const canvas = canvasRef.current;
    if (!canvas) throw new Error('Canvas not ready.');
    return canvas.toDataURL('image/jpeg', 0.92);
  };

  const handleDownloadJpeg = () => {
    try {
      const dataUrl = exportJpegDataUrl();
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${productName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${format}.jpg`;
      a.click();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Download failed.', 'error');
    }
  };

  const handleOpenMockupPreview = () => {
    try {
      if (reelResult?.url) {
        setMockupPreview({
          isOpen: true,
          imageUrl: reelResult.url,
          mediaType: 'video',
        });
        return;
      }
      const dataUrl = exportJpegDataUrl();
      setMockupPreview({
        isOpen: true,
        imageUrl: dataUrl,
        mediaType: 'image',
      });
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Could not render preview.', 'error');
    }
  };

  const handleSaveToPost = async (uploadToBucket = false) => {
    setIsSaving(true);
    try {
      const dataUrl = exportJpegDataUrl();
      let uploadedUrl: string | undefined;
      if (uploadToBucket || serverStatus?.supabaseConfigured) {
        try {
          const uploaded = await api.uploadSocialMedia(
            dataUrl,
            `${productName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${format}.jpg`,
            'edited'
          );
          uploadedUrl = uploaded.url;
          if (uploadToBucket) {
            onNotify?.(`Uploaded to Supabase "${uploaded.bucket}" bucket!`, 'success');
          }
        } catch (err) {
          if (uploadToBucket) {
            onNotify?.(err instanceof Error ? err.message : 'Bucket upload failed.', 'error');
          }
        }
      }
      onApplyMedia({ dataUrl, mediaType: 'image', uploadedUrl });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateReel = async () => {
    setIsExportingReel(true);
    setReelProgress(0);
    try {
      const snapshotDataUrl = exportJpegDataUrl();
      const result = await exportAnimatedReel({
        imageDataUrl: snapshotDataUrl,
        durationSeconds: reelDuration,
        aspect: reelAspect,
        headlineText: bannerText || undefined,
        badgeText: badgeText || undefined,
        subText: productName || undefined,
        footerText: footerText || undefined,
        logo: applyLogo ? logoWatermark : undefined,
        onProgress: setReelProgress,
      });
      setReelResult(result);
      onNotify?.(`Animated ${result.durationSeconds}s ${result.extension.toUpperCase()} reel ready!`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Reel export failed.', 'error');
    } finally {
      setIsExportingReel(false);
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-6xl max-h-[94vh] overflow-hidden flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600/20 border border-indigo-500/40 text-indigo-300 flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                Pro 3-Layer Photo Editor &amp; Free Reel Maker
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                Real product photo stays sharp · Zero-cost fallback backdrops · Auto logo watermark
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5 p-5">
          {/* Left Canvas Preview */}
          <div className="lg:col-span-6 flex flex-col items-center gap-3">
            <div className="w-full flex items-center justify-between gap-2 text-xs">
              <div className="flex gap-1.5">
                {(['1080x1080', '1080x1350'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFormat(f)}
                    className={`px-3 py-1 rounded-lg font-bold border cursor-pointer ${
                      format === f
                        ? 'bg-indigo-600 border-indigo-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {f === '1080x1080' ? '1:1 Square (1080×1080)' : '4:5 Portrait (1080×1350)'}
                  </button>
                ))}
              </div>
              {bgResultInfo && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 uppercase">
                  BG: {bgResultInfo.providerUsed}
                </span>
              )}
            </div>

            <div className="w-full bg-slate-950 border border-slate-800 rounded-2xl p-3 flex items-center justify-center">
              <canvas
                ref={canvasRef}
                className="max-h-[460px] w-auto max-w-full rounded-xl shadow-2xl border border-slate-800"
              />
            </div>

            {reelResult && (
              <div className="w-full p-3.5 rounded-2xl bg-slate-950 border border-indigo-500/30 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-indigo-300 flex items-center gap-1.5">
                    <Film className="w-3.5 h-3.5" />
                    Preview Reel ({reelResult.durationSeconds}s · {reelResult.extension.toUpperCase()})
                  </span>
                  <div className="flex gap-2">
                    <a
                      href={reelResult.url}
                      download={`${productName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-reel.${reelResult.extension}`}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold inline-flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> Download
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyMedia({ dataUrl: reelResult.dataUrl, mediaType: 'video' });
                        onClose();
                      }}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold cursor-pointer"
                    >
                      Attach Video
                    </button>
                  </div>
                </div>
                <video
                  src={reelResult.url}
                  controls
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="w-full max-h-60 rounded-xl bg-black"
                />
              </div>
            )}
          </div>

          {/* Right Controls */}
          <div className="lg:col-span-6 space-y-4 text-xs">
            {/* Layer 1 */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">Layer 1: Studio Background</span>
                {bgImageUrl && (
                  <button
                    type="button"
                    onClick={() => setBgImageUrl('')}
                    className="text-[10px] text-rose-400 hover:text-rose-300 font-bold cursor-pointer"
                  >
                    Reset to Gradient
                  </button>
                )}
              </div>

              <textarea
                rows={2}
                value={bgPrompt}
                onChange={(e) => setBgPrompt(e.target.value)}
                placeholder="Describe background scenery (empty center, no text)..."
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 focus:outline-none focus:border-indigo-500 resize-none"
              />

              {suggestedPrompts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {suggestedPrompts.slice(0, 3).map((sp, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setBgPrompt(sp)}
                      className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[10px] text-indigo-300 cursor-pointer"
                    >
                      Use AI Scene #{i + 1}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isGeneratingBg}
                  onClick={() => void handleGenerateBg()}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {isGeneratingBg ? 'Generating...' : 'Generate AI Background'}
                </button>
                <div className="flex flex-wrap gap-1">
                  {GRADIENT_PRESETS.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setGradientId(g.id);
                        setBgImageUrl('');
                      }}
                      title={g.label}
                      style={{ background: `linear-gradient(135deg, ${g.from}, ${g.accent})` }}
                      className={`w-6 h-6 rounded-full border-2 cursor-pointer ${
                        gradientId === g.id && !bgImageUrl ? 'border-white scale-110' : 'border-slate-700'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {bgResultInfo && (
                <div className="text-[10px] text-slate-400 space-y-0.5 pt-1 border-t border-slate-800/70">
                  {bgResultInfo.attempts.map((a, idx) => (
                    <div key={idx}>
                      <span className="font-mono uppercase text-slate-300">{a.provider}</span>:{' '}
                      <span
                        className={
                          a.status === 'success'
                            ? 'text-emerald-400'
                            : a.status === 'failed'
                              ? 'text-rose-400'
                              : 'text-slate-500'
                        }
                      >
                        {a.status}
                      </span>{' '}
                      — {a.detail}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Layer 2 */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-white">Layer 2: Sharp Real Product Photo</span>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={softShadow}
                    onChange={(e) => setSoftShadow(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-indigo-600"
                  />
                  Soft shadow
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isRemovingBg}
                  onClick={() => void handleToggleCutout(!useCutout)}
                  className={`px-3.5 py-2 rounded-xl border font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                    useCutout
                      ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                  }`}
                >
                  <Scissors className="w-3.5 h-3.5" />
                  {isRemovingBg
                    ? 'Cutting Out...'
                    : useCutout
                      ? 'Background Removed (ON)'
                      : 'Remove Background (Browser)'}
                </button>
                {removeBgStatus && (
                  <span className="text-[10px] text-indigo-300">{removeBgStatus}</span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                    <span>Scale</span>
                    <span className="font-mono text-slate-200">{productScale}%</span>
                  </div>
                  <input
                    type="range"
                    min={30}
                    max={100}
                    value={productScale}
                    onChange={(e) => setProductScale(Number(e.target.value))}
                    className="w-full accent-indigo-500"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                    <span>Vertical Position</span>
                    <span className="font-mono text-slate-200">{productOffsetY}%</span>
                  </div>
                  <input
                    type="range"
                    min={-20}
                    max={20}
                    value={productOffsetY}
                    onChange={(e) => setProductOffsetY(Number(e.target.value))}
                    className="w-full accent-indigo-500"
                  />
                </div>
              </div>
            </div>

            {/* Layer 3 */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-white">Layer 3: Promo Text, Price Badge &amp; Logo</span>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applyLogo}
                    onChange={(e) => setApplyLogo(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-indigo-600"
                  />
                  Stamp Logo
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={bannerText}
                  onChange={(e) => setBannerText(e.target.value)}
                  placeholder="Headline banner (e.g. NEW ARRIVAL)"
                  className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 focus:outline-none focus:border-indigo-500"
                />
                <input
                  type="text"
                  value={badgeText}
                  onChange={(e) => setBadgeText(e.target.value)}
                  placeholder="Price/Offer badge (e.g. 2 FOR $7)"
                  className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 focus:outline-none focus:border-indigo-500"
                />
                <input
                  type="text"
                  value={footerText}
                  onChange={(e) => setFooterText(e.target.value)}
                  placeholder="Footer CTA strip"
                  className="sm:col-span-2 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {/* Free Reel Maker */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-indigo-500/20 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-indigo-300 inline-flex items-center gap-1.5">
                  <Film className="w-3.5 h-3.5" />
                  Free Animated Reel / Video Maker (Zero API)
                </span>
                <div className="flex items-center gap-2">
                  <select
                    value={reelDuration}
                    onChange={(e) => setReelDuration(Number(e.target.value))}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-slate-200"
                  >
                    <option value={5}>5s</option>
                    <option value={6}>6s</option>
                    <option value={8}>8s</option>
                  </select>
                  <select
                    value={reelAspect}
                    onChange={(e) => setReelAspect(e.target.value as '9:16' | '1:1')}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-slate-200"
                  >
                    <option value="9:16">9:16 Reel/Story</option>
                    <option value="1:1">1:1 Feed Video</option>
                  </select>
                </div>
              </div>
              <button
                type="button"
                disabled={isExportingReel}
                onClick={() => void handleCreateReel()}
                className="w-full py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Film className="w-4 h-4" />
                {isExportingReel
                  ? `Rendering Reel... ${reelProgress}%`
                  : `Export ${reelDuration}s Animated Video (Subtle Zoom + Text Fade + Logo)`}
              </button>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-950/60">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownloadJpeg}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download JPEG
            </button>
            <button
              type="button"
              onClick={handleOpenMockupPreview}
              className="px-4 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              Preview FB &amp; IG
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {serverStatus?.supabaseConfigured && (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSaveToPost(true)}
                className="px-4 py-2 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-cyan-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <UploadCloud className="w-3.5 h-3.5" />
                Upload to social-media &amp; Apply
              </button>
            )}
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSaveToPost(false)}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              {isSaving ? 'Saving...' : 'Apply Edited JPEG to Post'}
            </button>
          </div>
        </div>
      </div>

      <SocialPostMockupModal
        isOpen={Boolean(mockupPreview?.isOpen)}
        onClose={() => setMockupPreview(null)}
        storeName={storeName}
        socialHandle={socialHandle}
        logoUrl={applyLogo ? logoWatermark?.logoUrl : undefined}
        caption={
          previewCaption ||
          [bannerText, badgeText, productName, footerText].filter(Boolean).join(' — ')
        }
        hashtags={previewHashtags}
        imageUrl={mockupPreview?.imageUrl || ''}
        mediaType={mockupPreview?.mediaType}
        initialTab="both"
        isDryRun={serverStatus?.mode !== 'live'}
      />
    </div>,
    document.body
  );
}
