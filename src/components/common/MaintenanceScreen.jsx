import React, { useState } from 'react';
import { RefreshCw, Wrench } from 'lucide-react';
import BrandLogo from './BrandLogo';

export default function MaintenanceScreen({ message, onRetry }) {
  const [isRetrying, setIsRetrying] = useState(false);

  const handleRetryClick = async () => {
    if (!onRetry || isRetrying) return;
    setIsRetrying(true);
    try {
      await onRetry();
    } finally {
      setIsRetrying(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[var(--bg-primary)] text-[var(--text-primary)] flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-7 sm:p-10 text-center space-y-6">
        <div className="flex justify-center">
          <BrandLogo />
        </div>

        <div className="w-16 h-16 rounded-[18px] bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[var(--accent-red)] flex items-center justify-center mx-auto">
          <Wrench className="w-7 h-7" strokeWidth={1.75} />
        </div>

        <div className="space-y-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-red)] block">
            Scheduled Maintenance
          </span>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl uppercase tracking-tight text-[var(--text-primary)]">
            Be right <span className="text-[var(--accent-red)]">back</span>
          </h1>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            {message || 'DOOM PDF is temporarily offline for maintenance. Please try again shortly.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleRetryClick}
          disabled={isRetrying}
          className="w-full sm:w-auto px-7 py-3.5 rounded-[14px] bg-[var(--accent-red)] hover:bg-[var(--accent-red-hover)] text-[var(--accent-text)] font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-all duration-150 active:scale-[0.97] disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${isRetrying ? 'animate-spin' : ''}`} />
          <span>{isRetrying ? 'Checking...' : 'Retry Now'}</span>
        </button>
      </div>
    </div>
  );
}
