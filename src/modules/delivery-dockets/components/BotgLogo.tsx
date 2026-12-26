import { useState } from 'react';

interface BotgLogoProps {
  logoUrl?: string | null;
  businessName?: string;
  className?: string;
  monochrome?: boolean;
}

export function BotgLogo({
  logoUrl,
  businessName = 'Boba On The Go',
  className = 'w-10 h-10',
  monochrome = false,
}: BotgLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  if (logoUrl && !imgFailed) {
    return (
      <img
        src={logoUrl}
        alt={businessName}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${className} object-contain shrink-0 ${monochrome ? 'grayscale contrast-150' : ''}`}
      />
    );
  }

  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label={businessName}
      className={`${className} shrink-0`}
    >
      <rect
        x="2"
        y="2"
        width="44"
        height="44"
        rx="12"
        fill={monochrome ? '#ffffff' : '#FEF3C7'}
        stroke={monochrome ? '#000000' : '#D97706'}
        strokeWidth="2"
      />
      <path
        d="M27 7L24 20"
        stroke={monochrome ? '#000000' : '#92400E'}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M14 19C14 14.5 18.5 11.5 24 11.5C29.5 11.5 34 14.5 34 19"
        stroke={monochrome ? '#000000' : '#78350F'}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M13 19H35L32.2 38.5C32 39.9 30.8 41 29.4 41H18.6C17.2 41 16 39.9 15.8 38.5L13 19Z"
        fill={monochrome ? '#ffffff' : '#FFFBEB'}
        stroke={monochrome ? '#000000' : '#78350F'}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M15.4 27H32.6L31.4 37.5C31.3 38.3 30.6 39 29.8 39H18.2C17.4 39 16.7 38.3 16.6 37.5L15.4 27Z"
        fill={monochrome ? '#e5e5e5' : '#D97706'}
        fillOpacity={monochrome ? '1' : '0.35'}
      />
      <circle cx="20" cy="35" r="2" fill={monochrome ? '#000000' : '#451A03'} />
      <circle cx="24.5" cy="36" r="2" fill={monochrome ? '#000000' : '#451A03'} />
      <circle cx="28.5" cy="34.5" r="2" fill={monochrome ? '#000000' : '#451A03'} />
      <circle cx="22.5" cy="31.5" r="1.7" fill={monochrome ? '#000000' : '#451A03'} />
      <circle cx="27" cy="31" r="1.7" fill={monochrome ? '#000000' : '#451A03'} />
    </svg>
  );
}
