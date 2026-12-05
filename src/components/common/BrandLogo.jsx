import React from 'react';

export default function BrandLogo({ showText = true }) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span className="w-8 h-8 rounded-[10px] bg-[var(--acc)] text-[var(--ink)] flex items-center justify-center shrink-0">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path
            d="M7 3.5H13.5L18.5 8.5V19.5C18.5 20.05 18.05 20.5 17.5 20.5H7C6.45 20.5 6 20.05 6 19.5V4.5C6 3.95 6.45 3.5 7 3.5Z"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <path
            d="M13 3.5V9H18.5"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <path
            d="M9.5 14H15"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </svg>
      </span>
      {showText && (
        <span className="font-display font-extrabold text-base tracking-tight text-[var(--tx)] uppercase whitespace-nowrap">
          DOOM PDF
        </span>
      )}
    </span>
  );
}
