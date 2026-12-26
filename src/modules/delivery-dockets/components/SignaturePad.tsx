import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Eraser, PenTool, X } from 'lucide-react';

interface CanvasPadProps {
  value: string;
  onSave: (dataUrl: string) => void;
  heightClass?: string;
  autoEmitOnStroke?: boolean;
  onHasStrokeChange?: (hasStroke: boolean) => void;
  clearTrigger?: number;
}

function InteractiveSignatureCanvas({
  value,
  onSave,
  heightClass = 'h-40',
  autoEmitOnStroke = true,
  onHasStrokeChange,
  clearTrigger = 0,
}: CanvasPadProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const hasDrawnRef = useRef(Boolean(value));

  const setupCanvasSize = useCallback((preserveDataUrl?: string) => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const cssWidth = Math.max(240, Math.floor(rect.width));
    const cssHeight = Math.max(140, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    canvas.width = Math.floor(cssWidth * dpr);
    canvas.height = Math.floor(cssHeight * dpr);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;

    if (preserveDataUrl) {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, cssWidth, cssHeight);
      };
      img.src = preserveDataUrl;
    }
  }, []);

  useEffect(() => {
    hasDrawnRef.current = Boolean(value);
    onHasStrokeChange?.(Boolean(value));
    setupCanvasSize(value || undefined);
  }, [clearTrigger, setupCanvasSize]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    let prevW = container.clientWidth;
    const obs = new ResizeObserver(() => {
      if (Math.abs(container.clientWidth - prevW) > 12) {
        prevW = container.clientWidth;
        const snapshot =
          hasDrawnRef.current && canvasRef.current
            ? canvasRef.current.toDataURL('image/png')
            : value;
        setupCanvasSize(snapshot || undefined);
      }
    });
    obs.observe(container);
    return () => obs.disconnect();
  }, [setupCanvasSize, value]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const pt = getPoint(e);
    isDrawingRef.current = true;
    lastPointRef.current = pt;
    hasDrawnRef.current = true;
    onHasStrokeChange?.(true);

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 1.3, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const last = lastPointRef.current;
    if (!ctx || !last) return;

    const pt = getPoint(e);
    const midX = (last.x + pt.x) / 2;
    const midY = (last.y + pt.y) / 2;

    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.quadraticCurveTo(last.x, last.y, midX, midY);
    ctx.lineTo(pt.x, pt.y);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    lastPointRef.current = pt;
  };

  const finishStroke = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastPointRef.current = null;
    if (autoEmitOnStroke && canvasRef.current && hasDrawnRef.current) {
      onSave(canvasRef.current.toDataURL('image/png'));
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${heightClass} bg-white border border-slate-300 rounded-xl overflow-hidden select-none`}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        className="w-full h-full block cursor-crosshair touch-none"
      />
      <div className="pointer-events-none absolute inset-x-4 bottom-3 border-b border-dashed border-slate-300" />
      {!hasDrawnRef.current && !value && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs font-medium text-slate-400">
          Sign above the line
        </span>
      )}
    </div>
  );
}

interface SignaturePadProps {
  value: string;
  onChange: (dataUrl: string) => void;
  disabled?: boolean;
}

export function SignaturePad({ value, onChange, disabled = false }: SignaturePadProps) {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [mobileModalOpen, setMobileModalOpen] = useState(false);
  const [inlineClearCount, setInlineClearCount] = useState(0);
  const [modalClearCount, setModalClearCount] = useState(0);
  const [modalTempDataUrl, setModalTempDataUrl] = useState('');
  const [modalHasStroke, setModalHasStroke] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const openMobileModal = () => {
    if (disabled) return;
    setModalTempDataUrl(value);
    setModalHasStroke(Boolean(value));
    setMobileModalOpen(true);
  };

  const handleClearInline = () => {
    if (disabled) return;
    onChange('');
    setInlineClearCount((c) => c + 1);
  };

  const handleClearMobileModal = () => {
    setModalTempDataUrl('');
    setModalHasStroke(false);
    setModalClearCount((c) => c + 1);
  };

  const handleConfirmMobileModal = () => {
    onChange(modalHasStroke ? modalTempDataUrl : '');
    setMobileModalOpen(false);
  };

  if (disabled) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
        {value ? (
          <img
            src={value}
            alt="Customer signature preview"
            className="max-h-24 w-auto object-contain mx-auto"
          />
        ) : (
          <span>Signature capture requires Delivery Completion permission.</span>
        )}
      </div>
    );
  }

  if (isMobile) {
    return (
      <div className="space-y-3">
        {value ? (
          <div className="space-y-2.5">
            <div className="bg-white border border-slate-300 rounded-xl p-2 flex items-center justify-center">
              <img
                src={value}
                alt="Customer signature preview"
                className="max-h-24 w-auto object-contain"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={openMobileModal}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
              >
                <PenTool className="w-4 h-4" />
                <span>Re-sign Docket</span>
              </button>
              <button
                type="button"
                onClick={() => onChange('')}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 text-sm font-semibold hover:bg-slate-100 cursor-pointer"
              >
                <Eraser className="w-4 h-4" />
                <span>Clear</span>
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={openMobileModal}
            className="w-full min-h-[52px] inline-flex items-center justify-center gap-2.5 px-5 py-3 rounded-xl border-2 border-dashed border-amber-500 bg-amber-50/70 text-amber-900 text-base font-semibold hover:bg-amber-100/80 active:scale-[0.99] transition-all cursor-pointer"
          >
            <PenTool className="w-5 h-5" />
            <span>Sign Docket</span>
          </button>
        )}

        {mobileModalOpen && (
          <div
            className="fixed inset-0 z-50 bg-white flex flex-col"
            role="dialog"
            aria-modal="true"
            aria-label="Customer Signature Pad"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Customer Signature
                </h3>
                <p className="text-xs text-slate-500">
                  Ask the receiver to sign inside the box below
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileModalOpen(false)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Close signature pad"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 p-4 flex flex-col justify-center bg-slate-50">
              <InteractiveSignatureCanvas
                value={modalTempDataUrl}
                onSave={(url) => {
                  setModalTempDataUrl(url);
                  setModalHasStroke(Boolean(url));
                }}
                onHasStrokeChange={setModalHasStroke}
                heightClass="h-[62vh] min-h-[260px]"
                autoEmitOnStroke
                clearTrigger={modalClearCount}
              />
            </div>

            <div className="p-4 border-t border-slate-200 bg-white grid grid-cols-2 gap-3 shrink-0">
              <button
                type="button"
                onClick={handleClearMobileModal}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
              >
                <Eraser className="w-4 h-4" />
                <span>Clear Signature</span>
              </button>
              <button
                type="button"
                onClick={handleConfirmMobileModal}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Done / Save Signature</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-600">
          Draw signature directly below
        </span>
        <button
          type="button"
          onClick={handleClearInline}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <Eraser className="w-3.5 h-3.5" />
          <span>Clear</span>
        </button>
      </div>
      <InteractiveSignatureCanvas
        value={value}
        onSave={onChange}
        heightClass="h-44"
        autoEmitOnStroke
        clearTrigger={inlineClearCount}
      />
    </div>
  );
}
