import type { LogoWatermarkConfig } from '../types';

export interface ReelExportOptions {
  imageDataUrl: string;
  durationSeconds?: number; // 5 - 8s
  aspect?: '9:16' | '1:1';
  headlineText?: string;
  subText?: string;
  badgeText?: string;
  footerText?: string;
  logo?: LogoWatermarkConfig;
  onProgress?: (pct: number) => void;
}

export interface ReelExportResult {
  blob: Blob;
  dataUrl: string;
  url: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  durationSeconds: number;
}

function pickSupportedMimeType(): { mimeType: string; extension: 'mp4' | 'webm' } {
  const candidates: Array<{ mimeType: string; extension: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: 'video/webm', extension: 'webm' };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (src.startsWith('http://') || src.startsWith('https://')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load source image for reel export.'));
    img.src = src;
  });
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  cw: number,
  ch: number,
  zoom = 1
) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const baseScale = Math.max(cw / iw, ch / ih);
  const scale = baseScale * zoom;
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

export async function exportAnimatedReel(options: ReelExportOptions): Promise<ReelExportResult> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support in-browser video recording (MediaRecorder).');
  }

  const duration = Math.min(Math.max(options.durationSeconds ?? 6, 5), 8);
  const isVertical = (options.aspect || '9:16') === '9:16';
  const cw = isVertical ? 720 : 1080;
  const ch = isVertical ? 1280 : 1080;

  const baseImg = await loadImage(options.imageDataUrl);
  let logoImg: HTMLImageElement | null = null;
  if (options.logo?.enabled && options.logo.logoUrl) {
    try {
      logoImg = await loadImage(options.logo.logoUrl);
    } catch {
      logoImg = null;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize video canvas context.');

  const { mimeType, extension } = pickSupportedMimeType();
  const fps = 30;
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 3_500_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const done = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType }));
    };
    recorder.onerror = () => reject(new Error('MediaRecorder failed while encoding video.'));
  });

  recorder.start();

  const totalFrames = Math.round(duration * fps);
  const frameIntervalMs = 1000 / fps;

  for (let frame = 0; frame <= totalFrames; frame++) {
    const t = frame / totalFrames; // 0..1
    // Smooth ease-in-out Ken Burns subtle zoom
    const ease = t * t * (3 - 2 * t);
    const zoom = 1 + ease * 0.11;

    ctx.clearRect(0, 0, cw, ch);

    // Blurred background fill for vertical 9:16 framing of square photos
    ctx.save();
    ctx.filter = 'blur(26px) brightness(0.45)';
    drawCover(ctx, baseImg, cw, ch, 1.18);
    ctx.restore();

    // Foreground sharp image with subtle zoom
    if (isVertical) {
      const iw = baseImg.naturalWidth || baseImg.width;
      const ih = baseImg.naturalHeight || baseImg.height;
      const fitScale = Math.min(cw / iw, (ch * 0.78) / ih) * zoom;
      const dw = iw * fitScale;
      const dh = ih * fitScale;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 32;
      ctx.drawImage(baseImg, (cw - dw) / 2, (ch - dh) / 2 - 20, dw, dh);
      ctx.restore();
    } else {
      drawCover(ctx, baseImg, cw, ch, zoom);
    }

    // Subtle dark gradient vignette for text readability
    const vignette = ctx.createLinearGradient(0, 0, 0, ch);
    vignette.addColorStop(0, 'rgba(2, 6, 23, 0.55)');
    vignette.addColorStop(0.24, 'rgba(2, 6, 23, 0.0)');
    vignette.addColorStop(0.75, 'rgba(2, 6, 23, 0.0)');
    vignette.addColorStop(1, 'rgba(2, 6, 23, 0.75)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, cw, ch);

    // Animated promo headline fade-in (0.05..0.28)
    const textAlpha = Math.min(Math.max((t - 0.04) / 0.2, 0), 1);
    const slideOffset = (1 - textAlpha) * 24;

    if (options.headlineText?.trim()) {
      ctx.save();
      ctx.globalAlpha = textAlpha;
      const label = options.headlineText.trim().toUpperCase().slice(0, 28);
      ctx.font = `900 ${isVertical ? 34 : 44}px system-ui, sans-serif`;
      const tw = Math.min(ctx.measureText(label).width + 52, cw - 64);
      const bx = (cw - tw) / 2;
      const by = (isVertical ? 110 : 70) + slideOffset;
      ctx.fillStyle = 'rgba(79, 70, 229, 0.94)';
      drawRoundedRect(ctx, bx, by, tw, isVertical ? 66 : 78, 18);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cw / 2, by + (isVertical ? 33 : 39));
      ctx.restore();
    }

    if (options.badgeText?.trim()) {
      const badgeAlpha = Math.min(Math.max((t - 0.12) / 0.18, 0), 1);
      ctx.save();
      ctx.globalAlpha = badgeAlpha;
      const scalePop = 0.82 + badgeAlpha * 0.18;
      ctx.translate(cw - (isVertical ? 105 : 135), (isVertical ? 235 : 210));
      ctx.scale(scalePop, scalePop);
      ctx.rotate(0.14);
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(0, 0, isVertical ? 64 : 78, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${isVertical ? 22 : 26}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(options.badgeText.trim().toUpperCase().slice(0, 12), 0, 0);
      ctx.restore();
    }

    // Animated bottom CTA / subtext
    const footerAlpha = Math.min(Math.max((t - 0.18) / 0.22, 0), 1);
    if (options.subText?.trim() || options.footerText?.trim()) {
      ctx.save();
      ctx.globalAlpha = footerAlpha;
      ctx.textAlign = 'center';
      if (options.subText?.trim()) {
        ctx.fillStyle = '#fde68a';
        ctx.font = `800 ${isVertical ? 26 : 32}px system-ui, sans-serif`;
        ctx.fillText(
          options.subText.trim().slice(0, 40),
          cw / 2,
          ch - (isVertical ? 165 : 120) + (1 - footerAlpha) * 16
        );
      }
      if (options.footerText?.trim()) {
        ctx.fillStyle = '#f8fafc';
        ctx.font = `700 ${isVertical ? 22 : 26}px system-ui, sans-serif`;
        ctx.fillText(
          options.footerText.trim().slice(0, 48),
          cw / 2,
          ch - (isVertical ? 120 : 75) + (1 - footerAlpha) * 16
        );
      }
      ctx.restore();
    }

    // Persistent Business Logo Watermark
    if (logoImg && options.logo?.enabled) {
      const pct = Math.min(Math.max(options.logo.sizePercent || 18, 8), 40) / 100;
      const targetW = cw * pct;
      const ratio = (logoImg.naturalHeight || logoImg.height) / (logoImg.naturalWidth || logoImg.width || 1);
      const targetH = targetW * ratio;
      const pad = Math.round(cw * 0.045);
      let lx = cw - targetW - pad;
      let ly = ch - targetH - pad;
      if (options.logo.corner === 'TL') {
        lx = pad;
        ly = pad;
      } else if (options.logo.corner === 'TR') {
        lx = cw - targetW - pad;
        ly = pad;
      } else if (options.logo.corner === 'BL') {
        lx = pad;
        ly = ch - targetH - pad;
      }
      ctx.save();
      ctx.globalAlpha = Math.min(Math.max(options.logo.opacity ?? 0.9, 0.15), 1);
      ctx.drawImage(logoImg, lx, ly, targetW, targetH);
      ctx.restore();
    }

    if (options.onProgress && frame % 3 === 0) {
      options.onProgress(Math.round((frame / totalFrames) * 100));
    }

    await new Promise((r) => setTimeout(r, frameIntervalMs));
  }

  recorder.stop();
  const blob = await done;
  options.onProgress?.(100);

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not encode video blob.'));
    reader.readAsDataURL(blob);
  });

  return {
    blob,
    dataUrl,
    url: URL.createObjectURL(blob),
    mimeType,
    extension,
    durationSeconds: duration,
  };
}
