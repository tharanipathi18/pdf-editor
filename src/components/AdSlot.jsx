import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import {
  getAdSlots,
  getCachedAdSlots,
  sanitizeHttpUrl,
  subscribeAdSlots,
  trackEvent,
} from '../lib/adminService';

export default function AdSlot({ slotKey, className = '' }) {
  const { pathname } = useLocation();
  const [slots, setSlots] = useState(() => getCachedAdSlots());
  const loggedSignatureRef = useRef('');

  useEffect(() => {
    const unsubscribe = subscribeAdSlots((nextSlots) => {
      setSlots(nextSlots);
    });
    getAdSlots().then((fresh) => setSlots(fresh)).catch(() => {});
    return unsubscribe;
  }, []);

  const slot = slots.find((s) => s.slot_key === slotKey);
  const safeImageUrl = sanitizeHttpUrl(slot?.image_url);
  const safeLinkUrl = sanitizeHttpUrl(slot?.link_url);
  const textHeadline = String(slot?.text_ad?.headline || '').trim();
  const textBody = String(slot?.text_ad?.body || '').trim();
  const textCta = String(slot?.text_ad?.cta || '').trim();

  const isBannerRenderable = Boolean(slot?.enabled && slot?.ad_type === 'banner' && safeImageUrl);
  const isTextRenderable = Boolean(
    slot?.enabled && slot?.ad_type === 'text' && (textHeadline || textBody)
  );
  const isRenderable = isBannerRenderable || isTextRenderable;

  useEffect(() => {
    if (!isRenderable) return;
    const signature = `${slotKey}::${pathname}`;
    if (loggedSignatureRef.current === signature) return;
    loggedSignatureRef.current = signature;
    trackEvent({
      event_type: 'ad_impression',
      page_path: pathname,
      tool_name: slotKey,
    });
  }, [isRenderable, slotKey, pathname]);

  if (!isRenderable) {
    return null;
  }

  const handleAdClick = () => {
    trackEvent({
      event_type: 'ad_click',
      page_path: pathname,
      tool_name: slotKey,
    });
  };

  if (isTextRenderable) {
    const textCardContent = (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          {textHeadline && (
            <p className="font-display font-bold text-sm sm:text-base text-[var(--text-primary)] leading-snug">
              {textHeadline}
            </p>
          )}
          {textBody && (
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{textBody}</p>
          )}
        </div>
        {textCta && safeLinkUrl && (
          <span className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[12px] bg-[var(--accent-red)] text-[var(--accent-text)] font-display font-bold text-xs">
            <span>{textCta}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </span>
        )}
      </div>
    );

    return (
      <div
        className={`w-full rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 relative ${className}`}
      >
        <span className="font-mono text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--bg-primary)] text-[var(--text-secondary)] border border-[var(--border-subtle)] inline-block mb-2">
          AD
        </span>
        {safeLinkUrl ? (
          <a
            href={safeLinkUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={handleAdClick}
            className="block w-full focus-visible:outline-2 focus-visible:outline-[var(--accent-red)] rounded-[12px]"
          >
            {textCardContent}
          </a>
        ) : (
          textCardContent
        )}
      </div>
    );
  }

  const bannerImage = (
    <img
      src={safeImageUrl}
      alt={slot.label || 'Sponsored Advertisement'}
      className="w-full max-h-[120px] sm:max-h-[140px] object-contain mx-auto block"
    />
  );

  return (
    <div
      className={`w-full rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden relative p-2 sm:p-3 ${className}`}
    >
      <span className="absolute top-2 right-2 z-10 font-mono text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--bg-primary)]/90 text-[var(--text-secondary)] border border-[var(--border-subtle)] pointer-events-none">
        AD
      </span>

      {safeLinkUrl ? (
        <a
          href={safeLinkUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          onClick={handleAdClick}
          className="block w-full focus-visible:outline-2 focus-visible:outline-[var(--accent-red)] rounded-[12px]"
        >
          {bannerImage}
        </a>
      ) : (
        <div className="w-full">{bannerImage}</div>
      )}
    </div>
  );
}
