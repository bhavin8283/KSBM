import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  Globe,
  Heart,
  MessageCircle,
  MoreHorizontal,
  Send,
  Share2,
  ThumbsUp,
  X,
} from 'lucide-react';
import { isVideoMedia } from '../utils/mediaUtils';

interface SocialPostMockupModalProps {
  isOpen: boolean;
  onClose: () => void;
  storeName: string;
  socialHandle: string;
  locationLabel?: string;
  logoUrl?: string;
  caption: string;
  hashtags: string[];
  imageUrl: string;
  mediaType?: 'image' | 'video';
  initialTab?: 'both' | 'facebook' | 'instagram';
  isDryRun?: boolean;
}

export default function SocialPostMockupModal({
  isOpen,
  onClose,
  storeName,
  socialHandle,
  locationLabel = 'Hermit Park, Queensland',
  logoUrl,
  caption,
  hashtags,
  imageUrl,
  mediaType,
  initialTab = 'both',
  isDryRun = true,
}: SocialPostMockupModalProps) {
  const [view, setView] = useState<'both' | 'facebook' | 'instagram'>(initialTab);

  useEffect(() => {
    if (isOpen) {
      setView(initialTab);
    }
  }, [isOpen, initialTab]);

  if (!isOpen || typeof document === 'undefined') return null;

  const cleanHandle = (socialHandle || storeName || 'kwikstop')
    .replace(/^@/, '')
    .toLowerCase()
    .replace(/\s+/g, '');

  const initials =
    storeName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'KS';

  const isVid = isVideoMedia(imageUrl, mediaType);
  const hashtagLine = hashtags
    .map((h) => h.trim())
    .filter(Boolean)
    .map((h) => (h.startsWith('#') ? h : `#${h}`))
    .join(' ');

  const avatarContent = logoUrl ? (
    <img
      src={logoUrl}
      alt={storeName}
      className="w-full h-full object-contain bg-white p-0.5"
    />
  ) : (
    <span>{initials}</span>
  );

  return createPortal(
    <div
      id="social_device_preview_modal"
      className="fixed inset-0 z-[110] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
    >
      <div className="bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 bg-slate-950 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-white">
                Facebook &amp; Instagram Post Preview
              </h3>
              {isDryRun && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10px] font-bold">
                  Dry Run Preview
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              {isDryRun
                ? 'Live publishing is paused until Meta keys are added — preview how your post will look.'
                : 'Live Meta publishing ready.'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center bg-slate-900 border border-slate-800 rounded-xl p-1 text-xs font-bold">
              {(
                [
                  { id: 'both', label: 'Side by Side' },
                  { id: 'facebook', label: 'Facebook' },
                  { id: 'instagram', label: 'Instagram' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setView(tab.id)}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    view === tab.id
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mockup Canvas */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-950/70">
          <div
            className={`grid gap-6 items-start mx-auto ${
              view === 'both' ? 'grid-cols-1 lg:grid-cols-2 max-w-5xl' : 'grid-cols-1 max-w-md'
            }`}
          >
            {/* Facebook Page Post Mockup (Realistic Light Card) */}
            {(view === 'both' || view === 'facebook') && (
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-blue-400">
                    Facebook Page Feed
                  </span>
                  <span className="text-[10px] text-slate-500">Mobile / Desktop Card</span>
                </div>

                <div
                  id="fb_sim_frame"
                  className="bg-white text-slate-900 rounded-2xl shadow-xl border border-slate-200 overflow-hidden font-sans"
                >
                  {/* FB Header */}
                  <div className="p-3.5 flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-10 h-10 rounded-full bg-blue-600 text-white flex items-center justify-center font-black text-sm overflow-hidden border border-slate-200 shrink-0">
                        {avatarContent}
                      </div>
                      <div className="leading-tight">
                        <div className="text-[14px] font-bold text-slate-900">
                          {storeName}
                        </div>
                        <div className="flex items-center gap-1 text-[12px] text-slate-500 mt-0.5">
                          <span>Just now</span>
                          <span>·</span>
                          <Globe className="w-3 h-3" />
                        </div>
                      </div>
                    </div>
                    <MoreHorizontal className="w-5 h-5 text-slate-500 shrink-0" />
                  </div>

                  {/* FB Caption */}
                  <div className="px-3.5 pb-3 text-[13.5px] leading-relaxed text-slate-800 whitespace-pre-wrap break-words">
                    {caption || `Fresh in store today at ${storeName}!`}
                    {hashtagLine && (
                      <div className="text-blue-600 mt-2 font-medium text-[13px]">
                        {hashtagLine}
                      </div>
                    )}
                  </div>

                  {/* FB Media */}
                  <div className="bg-slate-100 border-y border-slate-200 flex items-center justify-center max-h-[460px] overflow-hidden">
                    {imageUrl ? (
                      isVid ? (
                        <video
                          src={imageUrl}
                          controls
                          playsInline
                          className="w-full max-h-[460px] object-contain bg-black"
                        />
                      ) : (
                        <img
                          src={imageUrl}
                          referrerPolicy="no-referrer"
                          alt="Facebook post preview"
                          className="w-full max-h-[460px] object-cover"
                        />
                      )
                    ) : (
                      <div className="h-64 w-full flex items-center justify-center text-xs font-medium text-slate-400">
                        Upload or edit a product photo to preview here
                      </div>
                    )}
                  </div>

                  {/* FB Reactions Row */}
                  <div className="px-3.5 py-2 flex items-center justify-between text-[12px] text-slate-500 border-b border-slate-200">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center -space-x-1">
                        <span className="w-4.5 h-4.5 rounded-full bg-blue-600 text-white flex items-center justify-center ring-1 ring-white">
                          <ThumbsUp className="w-2.5 h-2.5 fill-current" />
                        </span>
                        <span className="w-4.5 h-4.5 rounded-full bg-rose-500 text-white flex items-center justify-center ring-1 ring-white">
                          <Heart className="w-2.5 h-2.5 fill-current" />
                        </span>
                      </span>
                      <span>24</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span>4 comments</span>
                      <span>2 shares</span>
                    </div>
                  </div>

                  {/* FB Action Buttons */}
                  <div className="grid grid-cols-3 py-1.5 px-2 text-[13px] font-semibold text-slate-600">
                    <div className="flex items-center justify-center gap-1.5 py-1.5 rounded-lg">
                      <ThumbsUp className="w-4 h-4" />
                      <span>Like</span>
                    </div>
                    <div className="flex items-center justify-center gap-1.5 py-1.5 rounded-lg">
                      <MessageCircle className="w-4 h-4" />
                      <span>Comment</span>
                    </div>
                    <div className="flex items-center justify-center gap-1.5 py-1.5 rounded-lg">
                      <Share2 className="w-4 h-4" />
                      <span>Share</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Instagram Feed Post Mockup (Realistic Light Card) */}
            {(view === 'both' || view === 'instagram') && (
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-pink-400">
                    Instagram Feed
                  </span>
                  <span className="text-[10px] text-slate-500">1:1 / 4:5 Post Card</span>
                </div>

                <div
                  id="ig_sim_frame"
                  className="bg-white text-slate-900 rounded-2xl shadow-xl border border-slate-200 overflow-hidden font-sans"
                >
                  {/* IG Header */}
                  <div className="px-3.5 py-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 p-[2px] shrink-0">
                        <div className="w-full h-full rounded-full bg-white flex items-center justify-center text-[11px] font-black text-slate-900 overflow-hidden">
                          {avatarContent}
                        </div>
                      </div>
                      <div className="leading-tight min-w-0">
                        <div className="text-[13px] font-bold text-slate-900 truncate">
                          {cleanHandle}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {locationLabel}
                        </div>
                      </div>
                    </div>
                    <MoreHorizontal className="w-5 h-5 text-slate-700 shrink-0" />
                  </div>

                  {/* IG Media */}
                  <div className="aspect-square bg-slate-100 border-y border-slate-200 flex items-center justify-center overflow-hidden">
                    {imageUrl ? (
                      isVid ? (
                        <video
                          src={imageUrl}
                          controls
                          playsInline
                          className="w-full h-full object-cover bg-black"
                        />
                      ) : (
                        <img
                          src={imageUrl}
                          referrerPolicy="no-referrer"
                          alt="Instagram post preview"
                          className="w-full h-full object-cover"
                        />
                      )
                    ) : (
                      <div className="text-xs font-medium text-slate-400 px-4 text-center">
                        Upload or edit a product photo to preview here
                      </div>
                    )}
                  </div>

                  {/* IG Action Icons */}
                  <div className="px-3.5 pt-3 pb-1.5 flex items-center justify-between text-slate-800">
                    <div className="flex items-center gap-4">
                      <Heart className="w-5.5 h-5.5" />
                      <MessageCircle className="w-5.5 h-5.5" />
                      <Send className="w-5.5 h-5.5" />
                    </div>
                    <Bookmark className="w-5.5 h-5.5" />
                  </div>

                  {/* IG Likes + Caption */}
                  <div className="px-3.5 pb-4 text-[13px] leading-snug space-y-1.5">
                    <div className="font-bold text-slate-900">42 likes</div>
                    <div className="text-slate-800 whitespace-pre-wrap break-words">
                      <span className="font-bold mr-1.5 text-slate-900">{cleanHandle}</span>
                      <span>{caption || `Fresh in store today at ${storeName}!`}</span>
                    </div>
                    {hashtagLine && (
                      <div className="text-sky-700 text-[12.5px] font-medium leading-snug break-words">
                        {hashtagLine}
                      </div>
                    )}
                    <div className="text-[10px] uppercase tracking-wide text-slate-400 pt-1">
                      Just now · Preview
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            Sample engagement counts shown for layout preview only.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold cursor-pointer"
          >
            Done Previewing
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
