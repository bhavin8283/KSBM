import { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Monitor,
  MoreVertical,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../shared/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'settings';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isAndroid, isWindows, isInIframe, install } =
    usePWAInstall();
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled) {
    return variant === 'settings' ? (
      <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
        <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Installed on This Device</span>
      </span>
    ) : null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        return;
      }
      return;
    }
    setShowHelpModal(true);
  };

  const handleCopyUrl = () => {
    if (typeof window === 'undefined') return;
    void navigator.clipboard.writeText(window.location.origin).then(() => {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={
          variant === 'settings'
            ? 'inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer'
            : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer'
        }
        title="Install Kwik Stop Business Manager on Windows, Android, or iOS"
      >
        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Install App</span>
      </button>

      {showHelpModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
          onClick={() => setShowHelpModal(false)}
        >
          <div
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                {isWindows ? (
                  <Monitor className="w-4 h-4 text-orange-600" aria-hidden="true" />
                ) : (
                  <Smartphone className="w-4 h-4 text-orange-600" aria-hidden="true" />
                )}
                <h3 id="pwa-install-guide-title" className="text-sm font-semibold text-slate-900">
                  Install Kwik Stop Business Manager
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowHelpModal(false)}
                aria-label="Close install instructions"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm text-slate-700">
              {isInIframe && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                  <p className="font-semibold">
                    Open the app directly in its own browser tab to install
                  </p>
                  <p className="text-amber-800">
                    Browsers block one-click app installation inside embedded previews. Copy the app
                    URL below and open it in Chrome or Edge on Windows or Android.
                  </p>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition cursor-pointer"
                  >
                    {copiedUrl ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied App URL</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy App URL</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Windows Desktop Guide */}
              <div
                className={`rounded-lg border p-3.5 space-y-1.5 ${
                  isWindows ? 'border-orange-200 bg-orange-50/50' : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <Monitor className="w-3.5 h-3.5 text-orange-600" />
                  <span>Windows PC (Chrome or Edge)</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600">
                  <li>
                    Open this app URL in <strong className="text-slate-900">Google Chrome</strong> or{' '}
                    <strong className="text-slate-900">Microsoft Edge</strong>.
                  </li>
                  <li>
                    Click the <strong className="text-slate-900">Install</strong> icon in the right
                    side of the address bar (or menu <strong className="text-slate-900">⋮ / ⋯</strong> →{' '}
                    <strong className="text-slate-900">Apps</strong> →{' '}
                    <strong className="text-slate-900">Install this site as an app</strong>).
                  </li>
                  <li>
                    Pin it to your <strong className="text-slate-900">Taskbar</strong> or{' '}
                    <strong className="text-slate-900">Start Menu</strong> for one-click launch.
                  </li>
                </ol>
              </div>

              {/* Android Guide */}
              <div
                className={`rounded-lg border p-3.5 space-y-1.5 ${
                  isAndroid ? 'border-orange-200 bg-orange-50/50' : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <Smartphone className="w-3.5 h-3.5 text-orange-600" />
                  <span>Android Phone (Chrome)</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600">
                  <li>
                    Open the app URL in <strong className="text-slate-900">Chrome</strong> on your
                    Android phone.
                  </li>
                  <li>
                    Tap the{' '}
                    <MoreVertical
                      className="w-3 h-3 inline text-slate-900 -mt-0.5"
                      aria-hidden="true"
                    />{' '}
                    <strong className="text-slate-900">menu</strong> button in the top-right corner.
                  </li>
                  <li>
                    Tap <strong className="text-slate-900">Install app</strong> (or{' '}
                    <strong className="text-slate-900">Add to Home screen</strong>) and confirm.
                  </li>
                </ol>
              </div>

              {isIOS && (
                <div className="rounded-lg border border-orange-200 bg-orange-50/50 p-3.5 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <Share className="w-3.5 h-3.5 text-orange-600" />
                    <span>iPhone / iPad (Safari)</span>
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600">
                    <li>
                      Tap <strong className="text-slate-900">Share</strong> in Safari&apos;s toolbar.
                    </li>
                    <li>
                      Select <strong className="text-slate-900">Add to Home Screen</strong> and tap{' '}
                      <strong className="text-slate-900">Add</strong>.
                    </li>
                  </ol>
                </div>
              )}

              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowHelpModal(false)}
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                >
                  Got it
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
