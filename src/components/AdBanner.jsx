import React from 'react';
import { APP_CONFIG } from '../config/appConfig';

/**
 * AdBanner Component (Royal Blue & Warm Beige theme)
 * Formats: '728x90' (leaderboard), '160x600' (sidebar skyscraper rail), '336x280' (rectangle)
 */
export default function AdBanner({ format = "728x90", slotId = "default-slot", className = "" }) {
  if (!APP_CONFIG.enableAds || APP_CONFIG.isProVersion) {
    return null;
  }

  const formatConfigs = {
    "728x90": {
      label: "728 × 90 Ad Placement",
      containerClass: "w-full max-w-[728px] mx-auto my-3",
      slotClass: "w-full h-[76px] sm:h-[90px]",
    },
    "160x600": {
      label: "160 × 600 Ad Rail",
      containerClass: "w-[160px] shrink-0",
      slotClass: "w-[160px] h-[600px]",
    },
    "336x280": {
      label: "336 × 280 Ad Placement",
      containerClass: "w-full max-w-[336px] mx-auto my-3",
      slotClass: "w-full h-[250px] sm:h-[280px]",
    }
  };

  const config = formatConfigs[format] || formatConfigs["728x90"];

  return (
    <div className={`ad-wrapper flex flex-col items-center justify-center ${config.containerClass} ${className}`}>
      <div
        className={`relative flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D4C9BA] bg-[#EFE6D5]/40 p-3 text-center transition-colors hover:border-[#1D4ED8]/60 ${config.slotClass}`}
        data-ad-client="ca-pub-LEAFPDF-PLACEHOLDER"
        data-ad-slot={slotId}
        data-ad-format={format}
      >
        <span className="text-[10px] uppercase font-mono tracking-wider text-[#6B7280]">
          ADVERTISEMENT
        </span>
        <span className="text-xs font-semibold text-[#1E3A8A] mt-0.5">
          {config.label}
        </span>
      </div>
    </div>
  );
}
