import { useCallback, useEffect, useState } from 'react';
import { Clock, Delete, LockKeyhole, ShieldCheck, Store, UserCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { STORE_INFO } from '../types';

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function PinLoginScreen() {
  const { loginWithPin, rememberDevice, setRememberDevice } = useAuth();
  const { businessConfig } = useStore();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);

  const attemptLogin = useCallback(
    (candidatePin: string) => {
      if (candidatePin.length < 4) {
        setError('Enter all 4 digits of your staff PIN.');
        return;
      }
      const result = loginWithPin(candidatePin, { rememberOnDevice: rememberDevice });
      if (!result.success) {
        setError(result.error ?? 'Incorrect PIN.');
        setPin('');
      }
    },
    [loginWithPin, rememberDevice]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      setError(null);
      setPin((prev) => {
        if (prev.length >= 4) return prev;
        const next = prev + digit;
        if (next.length === 4) {
          queueMicrotask(() => attemptLogin(next));
        }
        return next;
      });
    },
    [attemptLogin]
  );

  const handleBackspace = useCallback(() => {
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  }, []);

  const handleClear = useCallback(() => {
    setError(null);
    setPin('');
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key >= '0' && event.key <= '9') {
        event.preventDefault();
        handleDigit(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        handleBackspace();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        handleClear();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        attemptLogin(pin);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attemptLogin, handleBackspace, handleClear, handleDigit, pin]);

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="bg-slate-900 text-slate-100 px-5 py-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-orange-600 text-white flex items-center justify-center shrink-0">
            <Store className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold tracking-tight text-white truncate">
              {STORE_INFO.shortName} — {businessConfig.storeName}
            </h1>
            <p className="text-[11px] text-slate-400 truncate">{businessConfig.address}</p>
          </div>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <LockKeyhole className="w-4 h-4 text-orange-600" aria-hidden="true" />
                <span>Enter 4-Digit PIN</span>
              </div>
              <span className="text-[11px] text-slate-500 whitespace-nowrap">
                Keyboard Ready
              </span>
            </div>

            <div className="grid grid-cols-4 gap-2.5" aria-label="PIN entry display">
              {[0, 1, 2, 3].map((index) => {
                const isFilled = index < pin.length;
                const isActive = index === pin.length;
                return (
                  <div
                    key={index}
                    className={`h-13 rounded-lg border flex items-center justify-center font-mono text-xl font-bold transition-colors ${
                      error
                        ? 'border-red-300 bg-red-50 text-red-700'
                        : isActive
                          ? 'border-orange-500 bg-orange-50/40 text-slate-900'
                          : isFilled
                            ? 'border-slate-300 bg-slate-50 text-slate-900'
                            : 'border-slate-200 bg-white text-slate-300'
                    }`}
                  >
                    {isFilled ? '•' : ''}
                  </div>
                );
              })}
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-red-600 text-center">
                {error}
              </p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {KEYPAD_KEYS.map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleDigit(digit)}
                className="h-13 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-lg font-mono font-semibold text-slate-900 tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-orange-500"
              >
                {digit}
              </button>
            ))}

            <button
              type="button"
              onClick={handleClear}
              className="h-13 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 text-sm font-medium text-slate-600 transition-colors focus-visible:outline-2 focus-visible:outline-orange-500"
            >
              Clear
            </button>

            <button
              type="button"
              onClick={() => handleDigit('0')}
              className="h-13 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-lg font-mono font-semibold text-slate-900 tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-orange-500"
            >
              0
            </button>

            <button
              type="button"
              onClick={handleBackspace}
              aria-label="Backspace"
              className="h-13 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 flex items-center justify-center text-slate-600 transition-colors focus-visible:outline-2 focus-visible:outline-orange-500"
            >
              <Delete className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer hover:bg-slate-100/80 transition-colors">
            <input
              type="checkbox"
              checked={rememberDevice}
              onChange={(e) => setRememberDevice(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500 cursor-pointer"
            />
            <span className="leading-snug">
              <span className="block text-xs font-semibold text-slate-900">
                Keep me signed in on this device
              </span>
              <span className="block text-[11px] text-slate-500">
                Stays unlocked until you tap Lock / Switch Staff. Leave unchecked on shared counters.
              </span>
            </span>
          </label>

          <button
            type="button"
            onClick={() => attemptLogin(pin)}
            className="w-full h-11 rounded-lg bg-orange-600 hover:bg-orange-700 active:bg-orange-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 cursor-pointer"
          >
            <UserCheck className="w-4 h-4" aria-hidden="true" />
            <span>Unlock Dashboard</span>
          </button>

          <div className="pt-3 border-t border-slate-100 space-y-1.5 text-center">
            {businessConfig.operatingHours && (
              <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                <span>{businessConfig.operatingHours}</span>
              </p>
            )}
            <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-orange-500 shrink-0" aria-hidden="true" />
              <span>Authorized staff only · Forgot PIN? Ask Store Admin.</span>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
