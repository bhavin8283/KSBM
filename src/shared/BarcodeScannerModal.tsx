import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BarcodeFormat,
  BrowserMultiFormatReader,
  DecodeHintType,
  NotFoundException,
} from '@zxing/library';
import {
  Camera,
  CheckCircle2,
  Flashlight,
  Keyboard,
  RefreshCw,
  ScanBarcode,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

export interface BarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScan: (barcode: string) => void;
  title?: string;
  subtitle?: string;
  preferredMode?: 'camera' | 'keyboard';
  allowImageUpload?: boolean;
}

type ScannerMode = 'camera' | 'keyboard';

function playScanBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1800, ctx.currentTime);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.13);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 200);
  } catch {
    // Ignore audio context restrictions
  }
}

export function BarcodeScannerModal({
  isOpen,
  onClose,
  onScan,
  title = 'Scan Product Barcode',
  subtitle = 'Use your USB/Bluetooth scanner, live camera, or upload a barcode image.',
  preferredMode = 'keyboard',
  allowImageUpload = true,
}: BarcodeScannerModalProps) {
  const [mode, setMode] = useState<ScannerMode>(preferredMode);
  const [manualCode, setManualCode] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [lastScanned, setLastScanned] = useState<string | null>(null);
  const [isScanningFile, setIsScanningFile] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const wedgeInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);
  const handledRef = useRef(false);

  const stopCamera = useCallback(() => {
    try {
      readerRef.current?.reset();
    } catch {
      // Ignore reset errors
    }
    const videoEl = videoRef.current;
    if (videoEl && videoEl.srcObject) {
      const stream = videoEl.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      videoEl.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const commitScan = useCallback(
    (rawValue: string) => {
      const cleaned = rawValue.trim();
      if (!cleaned || handledRef.current) return;
      handledRef.current = true;

      if (soundEnabled) {
        playScanBeep();
      }
      setLastScanned(cleaned);
      stopCamera();
      onScan(cleaned);
      onClose();
    },
    [onClose, onScan, soundEnabled, stopCamera]
  );

  // Reset modal state whenever opened/closed
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return;
    }
    handledRef.current = false;
    setMode(preferredMode);
    setManualCode('');
    setCameraError(null);
    setLastScanned(null);
  }, [isOpen, preferredMode, stopCamera]);

  // Focus keyboard-wedge input when in keyboard mode
  useEffect(() => {
    if (!isOpen || mode !== 'keyboard') return;
    const timer = window.setTimeout(() => {
      wedgeInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, mode]);

  // Global keyboard-wedge burst listener while modal is open (even in camera mode)
  useEffect(() => {
    if (!isOpen) return;

    let buffer = '';
    let lastKeyTime = 0;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }

      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') {
        return;
      }

      const now = Date.now();
      if (now - lastKeyTime > 120) {
        buffer = '';
      }
      lastKeyTime = now;

      if (event.key === 'Enter') {
        if (buffer.length >= 4) {
          event.preventDefault();
          commitScan(buffer);
        }
        buffer = '';
        return;
      }

      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        buffer += event.key;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [commitScan, isOpen, onClose]);

  // Camera scanner lifecycle
  useEffect(() => {
    if (!isOpen || mode !== 'camera') {
      stopCamera();
      return;
    }

    let cancelled = false;
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.ITF,
      BarcodeFormat.QR_CODE,
    ]);

    const reader = new BrowserMultiFormatReader(hints, 250);
    readerRef.current = reader;
    setCameraError(null);

    const startCamera = async () => {
      try {
        const devices = await reader.listVideoInputDevices();
        if (cancelled) return;
        setCameras(devices);

        if (devices.length === 0) {
          setCameraError(
            'No camera detected on this device. Switch to USB/Keyboard Wedge or upload an image.'
          );
          return;
        }

        const preferredDevice =
          devices.find((d) => d.deviceId === selectedDeviceId) ||
          devices.find((d) => /back|rear|environment/i.test(d.label)) ||
          devices[0];

        if (preferredDevice.deviceId !== selectedDeviceId) {
          setSelectedDeviceId(preferredDevice.deviceId);
        }

        if (!videoRef.current) return;

        await reader.decodeFromVideoDevice(
          preferredDevice.deviceId,
          videoRef.current,
          (result, error) => {
            if (cancelled) return;
            if (result) {
              commitScan(result.getText());
              return;
            }
            if (error && !(error instanceof NotFoundException)) {
              // Ignore transient frame decode misses
            }
          }
        );

        // Inspect torch support once stream is attached
        window.setTimeout(() => {
          if (cancelled || !videoRef.current?.srcObject) return;
          const stream = videoRef.current.srcObject as MediaStream;
          const track = stream.getVideoTracks()[0];
          const caps = track?.getCapabilities?.() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          setTorchSupported(Boolean(caps?.torch));
        }, 400);
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to access camera. Check browser permissions or use USB/Keyboard Wedge.';
        setCameraError(message);
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [commitScan, isOpen, mode, selectedDeviceId, stopCamera]);

  const handleToggleTorch = async () => {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    const track = stream?.getVideoTracks()[0];
    if (!track) return;
    const nextTorch = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextTorch } as MediaTrackConstraintSet],
      });
      setTorchOn(nextTorch);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleCycleCamera = () => {
    if (cameras.length < 2) return;
    const idx = cameras.findIndex((c) => c.deviceId === selectedDeviceId);
    const next = cameras[(idx + 1) % cameras.length];
    setSelectedDeviceId(next.deviceId);
  };

  const handleManualSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!manualCode.trim()) return;
    commitScan(manualCode);
  };

  const handleImageUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setIsScanningFile(true);
    setCameraError(null);
    const imageUrl = URL.createObjectURL(file);

    try {
      const reader = new BrowserMultiFormatReader();
      const result = await reader.decodeFromImageUrl(imageUrl);
      commitScan(result.getText());
    } catch {
      setCameraError(
        'Could not detect a readable barcode in that image. Try a clearer photo or enter the code manually.'
      );
    } finally {
      URL.revokeObjectURL(imageUrl);
      setIsScanningFile(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ksbm-scanner-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
              <ScanBarcode className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 id="ksbm-scanner-title" className="text-sm font-semibold text-slate-900 truncate">
                {title}
              </h3>
              <p className="text-xs text-slate-500 truncate">{subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled((prev) => !prev)}
              aria-label={soundEnabled ? 'Mute scan beep' : 'Enable scan beep'}
              title={soundEnabled ? 'Beep On' : 'Beep Muted'}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors"
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <VolumeX className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close barcode scanner"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="px-5 pt-4 flex items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Barcode input mode"
            className="inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'keyboard'}
              onClick={() => setMode('keyboard')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                mode === 'keyboard'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" aria-hidden="true" />
              <span>USB / Keyboard Wedge</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'camera'}
              onClick={() => setMode('camera')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                mode === 'camera'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Camera Scanner</span>
            </button>
          </div>

          {allowImageUpload && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={isScanningFile}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span>{isScanningFile ? 'Reading...' : 'Scan Image'}</span>
              </button>
            </>
          )}
        </div>

        <div className="p-5 space-y-4">
          {mode === 'camera' ? (
            <div className="space-y-3">
              <div className="relative aspect-video w-full rounded-xl bg-slate-950 overflow-hidden border border-slate-800 flex items-center justify-center">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className="w-full h-full object-cover"
                />
                {!cameraError && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-64 h-28 border-2 border-orange-500/90 rounded-lg shadow-[0_0_0_9999px_rgba(2,6,23,0.38)]" />
                  </div>
                )}

                {cameras.length > 1 || torchSupported ? (
                  <div className="absolute bottom-3 right-3 flex items-center gap-2">
                    {torchSupported && (
                      <button
                        type="button"
                        onClick={handleToggleTorch}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold backdrop-blur-xs transition-colors ${
                          torchOn
                            ? 'bg-orange-600 text-white'
                            : 'bg-slate-900/75 text-white hover:bg-slate-900'
                        }`}
                      >
                        <Flashlight className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{torchOn ? 'Light On' : 'Light'}</span>
                      </button>
                    )}
                    {cameras.length > 1 && (
                      <button
                        type="button"
                        onClick={handleCycleCamera}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white text-xs font-semibold backdrop-blur-xs"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Switch Camera</span>
                      </button>
                    )}
                  </div>
                ) : null}
              </div>

              {cameraError && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  {cameraError}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center space-y-2">
              <div className="w-10 h-10 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center mx-auto">
                <ScanBarcode className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="text-sm font-semibold text-slate-900">
                Ready for USB / Bluetooth Scanner
              </p>
              <p className="text-xs text-slate-600 max-w-sm mx-auto">
                Point your handheld scanner at any EAN-13, UPC, or Code-128 barcode — it will
                auto-submit on scan.
              </p>
            </div>
          )}

          {/* Manual / Keyboard-wedge input always accessible */}
          <form onSubmit={handleManualSubmit} className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Barcode / GTIN / Stock Code
            </label>
            <div className="flex gap-2">
              <input
                ref={wedgeInputRef}
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Scan or type barcode (e.g., 9300675001113)"
                className="flex-1 h-10 px-3 rounded-lg border border-slate-300 bg-white font-mono text-sm text-slate-900 focus:outline-none focus:border-orange-500"
              />
              <button
                type="submit"
                disabled={!manualCode.trim()}
                className="px-4 h-10 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                Use Code
              </button>
            </div>
          </form>

          {lastScanned && (
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Scanned: <strong className="font-mono">{lastScanned}</strong>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
