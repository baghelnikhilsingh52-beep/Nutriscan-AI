import { useState } from 'react';

interface BrandLogoProps {
  variant?: 'hero' | 'header' | 'compact' | 'svg';
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

/**
 * Custom minimalist geometric SVG brand emblem:
 * Fresh emerald green leaf (#10B981) merged with a circular plate arc (#18181B) and warm gold AI accent dot (#D97706).
 */
export function NutriScanSvgMark({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Circular plate arc in deep charcoal */}
      <path
        d="M32.5 22.5C31.3 28.8 25.8 33.5 19.2 33.5C11.8 33.5 5.8 27.5 5.8 20C5.8 13.3 10.6 7.7 17 6.7"
        stroke="#18181B"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      {/* Inner subtle bowl rim curve */}
      <path
        d="M11.2 22.8C12.5 26.2 15.7 28.5 19.5 28.5C23.6 28.5 27.1 25.8 28.1 22"
        stroke="#18181B"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeOpacity="0.45"
      />
      {/* Fresh geometric emerald leaf */}
      <path
        d="M21 22.5C21 14.5 26.5 9.2 34 8.5C33.4 16 28.6 22.5 21 22.5Z"
        fill="#10B981"
      />
      {/* Leaf central vein */}
      <path
        d="M21.8 21.8C24.8 18.2 28.2 14.8 32 11.2"
        stroke="#FFFFFF"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Modern AI intelligence dot */}
      <circle cx="15.5" cy="14.5" r="2.7" fill="#D97706" />
    </svg>
  );
}

export function BrandLogo({
  variant = 'header',
  size = 'md',
  showWordmark = true,
}: BrandLogoProps) {
  const [imgError, setImgError] = useState(false);

  if (variant === 'svg') {
    return (
      <div className="inline-flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-2xl bg-white border border-black/[0.08] shadow-xs flex items-center justify-center shrink-0">
          <NutriScanSvgMark className="w-6 h-6" />
        </div>
        {showWordmark && (
          <span className="font-display font-bold text-[17px] tracking-tight text-[#111111] whitespace-nowrap">
            NutriScan <span className="text-[#10B981]">AI</span>
          </span>
        )}
      </div>
    );
  }

  if (variant === 'hero') {
    return (
      <div className="flex flex-col items-center gap-2.5">
        <div className="relative flex items-center justify-center">
          <div className="w-16 h-16 rounded-[20px] bg-white p-1 shadow-[0_10px_28px_rgba(17,17,17,0.08)] border border-black/[0.06] overflow-hidden flex items-center justify-center">
            {!imgError ? (
              <img
                src="/assets/aistudio/ai_wellness_thali_icon_b37679_d123742b.png"
                alt="NutriScan AI official logo"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-cover rounded-[16px]"
              />
            ) : (
              <NutriScanSvgMark className="w-10 h-10" />
            )}
          </div>
          <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-white shadow-sm border border-black/[0.06] flex items-center justify-center">
            <NutriScanSvgMark className="w-4 h-4" />
          </div>
        </div>
        {showWordmark && (
          <div className="flex items-center gap-1.5">
            <span className="font-display font-bold text-[18px] tracking-tight text-[#111111]">
              NutriScan <span className="text-[#10B981]">AI</span>
            </span>
          </div>
        )}
      </div>
    );
  }

  const dim = size === 'sm' ? 'w-8 h-8 rounded-[10px]' : size === 'lg' ? 'w-12 h-12 rounded-[15px]' : 'w-10 h-10 rounded-[13px]';

  return (
    <div className="inline-flex items-center gap-2.5 shrink-0">
      <div
        className={`${dim} bg-white p-0.5 shadow-[0_4px_14px_rgba(17,17,17,0.08)] border border-black/[0.06] overflow-hidden flex items-center justify-center shrink-0`}
      >
        {!imgError ? (
          <img
            src="/assets/aistudio/ai_wellness_thali_icon_b37679_d123742b.png"
            alt="NutriScan AI logo"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover rounded-[10px]"
          />
        ) : (
          <NutriScanSvgMark className="w-6 h-6" />
        )}
      </div>
      {showWordmark && (
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="font-display font-bold text-[16px] tracking-tight text-[#111111]">
            NutriScan <span className="text-[#10B981]">AI</span>
          </span>
        </div>
      )}
    </div>
  );
}
