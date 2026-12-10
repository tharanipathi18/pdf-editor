import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldAlert, Wrench } from 'lucide-react';
import {
  getAdminAuthState,
  getCachedSiteConfig,
  isToolDisabled,
  subscribeAdminAuth,
  subscribeSiteConfig,
  verifyAdminSession,
} from '../../lib/adminService';

export default function ToolGuard({ toolKey, toolName = '', children }) {
  const [siteConfig, setSiteConfig] = useState(() => getCachedSiteConfig());
  const [isAdmin, setIsAdmin] = useState(() => getAdminAuthState().isAdmin);

  useEffect(() => {
    const unsubConfig = subscribeSiteConfig(setSiteConfig);
    const unsubAdmin = subscribeAdminAuth((authState) => setIsAdmin(Boolean(authState.isAdmin)));
    verifyAdminSession().catch(() => {});
    return () => {
      unsubConfig();
      unsubAdmin();
    };
  }, []);

  const disabled = isToolDisabled(toolKey, siteConfig);
  if (!disabled) {
    return <>{children}</>;
  }

  if (isAdmin) {
    return (
      <>
        <div
          role="status"
          className="w-full bg-[var(--bg-surface)] border-b border-[var(--accent-red)]/45 px-4 sm:px-6 py-2.5"
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-[var(--text-primary)] min-w-0">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-[8px] bg-[var(--bg-surface-hover)] border border-[var(--accent-red)]/40 text-[var(--accent-red)] shrink-0">
                <ShieldAlert className="w-3.5 h-3.5" strokeWidth={1.75} />
              </span>
              <span className="font-medium leading-snug">
                Admin Test Mode: This tool is currently hidden from public users
              </span>
            </div>

            <Link
              to="/admin"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[99px] bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--accent-red)] font-semibold text-[var(--text-primary)] hover:text-[var(--accent-red)] transition-colors duration-150 shrink-0"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Back to /admin</span>
            </Link>
          </div>
        </div>
        {children}
      </>
    );
  }

  const displayName = String(toolName || toolKey || 'This Tool').trim();

  return (
    <div className="flex-1 flex flex-col items-center justify-center px-4 py-12 text-center">
      <div className="w-full max-w-lg rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-7 sm:p-10 space-y-6">
        <div className="w-16 h-16 rounded-[18px] bg-[var(--bg-surface-hover)] border border-[var(--accent-red)]/35 text-[var(--accent-red)] flex items-center justify-center mx-auto">
          <Wrench className="w-7 h-7" strokeWidth={1.75} />
        </div>

        <div className="space-y-2.5">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-red)] block">
            Under Maintenance
          </span>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl tracking-tight text-[var(--text-primary)] leading-tight">
            {displayName} is Currently Being Updated
          </h1>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            We&apos;re upgrading this tool for better accuracy. All other DOOM PDF tools are online
            and ready to use.
          </p>
        </div>

        <div className="pt-1">
          <Link
            to="/"
            className="inline-flex items-center justify-center px-6 py-3 rounded-[14px] bg-[var(--accent-red)] hover:bg-[var(--accent-red-hover)] text-[var(--accent-text)] font-display font-bold text-sm transition-all duration-150 active:scale-[0.97]"
          >
            Explore Active Tools
          </Link>
        </div>
      </div>
    </div>
  );
}
