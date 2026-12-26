import React from 'react';

export interface AudNoteBadgeProps {
  denomination: 20 | 50;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const NOTE_IMAGE_SRC: Record<20 | 50, string> = {
  20: '/assets/aistudio/20note_04f1fe67.jpg',
  50: '/assets/aistudio/50note_c17fae9d.jpg',
};

const SIZE_CLASSES: Record<NonNullable<AudNoteBadgeProps['size']>, string> = {
  xs: 'h-4 aspect-[2.2/1]',
  sm: 'h-5 aspect-[2.2/1]',
  md: 'h-7 aspect-[2.2/1]',
  lg: 'h-9 sm:h-10 aspect-[2.2/1]',
};

/**
 * Reusable Australian $20 and $50 banknote badge backed by local static assets
 * so it loads instantaneously and works offline on store devices.
 */
export const AudNoteBadge: React.FC<AudNoteBadgeProps> = ({
  denomination,
  size = 'sm',
  className = '',
}) => {
  const is20 = denomination === 20;

  return (
    <img
      src={NOTE_IMAGE_SRC[denomination]}
      alt={`$${denomination} AUD banknote`}
      draggable={false}
      className={`${SIZE_CLASSES[size]} inline-block shrink-0 rounded-[3px] object-cover border ${
        is20 ? 'border-[#B63525]/35' : 'border-[#A87700]/40'
      } shadow-xs select-none ${className}`}
    />
  );
};
