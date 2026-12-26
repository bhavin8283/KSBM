import React, { useEffect, useRef, useState } from 'react';
import { Lock, ShieldAlert, X } from 'lucide-react';
import type { StaffProfile } from '../../../types';

interface AdminPinModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'indigo' | 'red';
  staffProfiles: StaffProfile[];
  onClose: () => void;
  onVerified: (admin: StaffProfile) => void;
}

export default function AdminPinModal({
  isOpen,
  title,
  description,
  confirmLabel,
  tone = 'indigo',
  staffProfiles,
  onClose,
  onVerified,
}: AdminPinModalProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPin('');
      setError('');
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pin.trim();
    if (!/^\d{4}$/.test(cleaned)) {
      setError('Enter a valid 4-digit Master Admin PIN.');
      return;
    }

    const matchedAdmin = staffProfiles.find(
      (member) => member.active && member.permissions.adminSettings && member.pin === cleaned
    );

    if (!matchedAdmin) {
      setError('Incorrect Master Admin PIN. No changes were made.');
      setPin('');
      inputRef.current?.focus();
      return;
    }

    onVerified(matchedAdmin);
  };

  const accentBtn =
    tone === 'red'
      ? 'bg-red-600 hover:bg-red-700 text-white'
      : 'bg-indigo-600 hover:bg-indigo-700 text-white';

  const iconBg =
    tone === 'red' ? 'bg-red-100 text-red-700' : 'bg-indigo-100 text-indigo-700';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="temp-admin-pin-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-sm p-6 relative space-y-4">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          aria-label="Close PIN modal"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-start gap-3 pr-6">
          <div className={`p-2.5 rounded-xl shrink-0 ${iconBg}`}>
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h3
              id="temp-admin-pin-title"
              className="text-base font-black text-slate-900 tracking-tight"
            >
              {title}
            </h3>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">{description}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          <div>
            <label
              htmlFor="temp-admin-pin-input"
              className="block text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-1.5"
            >
              Master Admin 4-Digit PIN
            </label>
            <input
              id="temp-admin-pin-input"
              ref={inputRef}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              value={pin}
              onChange={(e) => {
                setPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                if (error) setError('');
              }}
              placeholder="••••"
              className="w-full min-h-[48px] text-center tracking-[0.6em] text-xl font-mono font-black bg-slate-50 border border-slate-300 rounded-xl px-4 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-3 py-2.5 rounded-xl">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`flex-1 min-h-[44px] px-4 py-2 rounded-xl font-bold text-xs cursor-pointer transition-colors shadow-xs ${accentBtn}`}
            >
              {confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
