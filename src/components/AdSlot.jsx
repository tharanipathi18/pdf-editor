import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  getAdSlots,
  getCachedAdSlots,
  subscribeAdSlots,
  trackEvent,
} from '../lib/adminService';

function normalizeHref(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function ScriptAdEmbed({ scriptCode }) {
  const hostRef = useRef(null);

  useEffect(() => {
    const container = hostRef.current;
    if (!container || !scriptCode) return undefined;

    container.innerHTML = '';
    const temp = document.createElement('div');
    temp.innerHTML = scriptCode;

    const nodes = Array.from(temp.childNodes);
    nodes.forEach((node) => {
      if (node.nodeName && node.nodeName.toLowerCase() === 'script') {
        const scriptEl = document.createElement('script');
        Array.from(node.attributes || []).forEach((attr) => {
          scriptEl.setAttribute(attr.name, attr.value);
        });
        if (node.textContent) {
          scriptEl.textContent = node.textContent;
        }
        container.appendChild(scriptEl);
      } else {
        container.appendChild(node.cloneNode(true));
      }
    });

    return () => {
      if (container) {
        container.innerHTML = '';
      }
    };
  }, [scriptCode]);

  return <div ref={hostRef} className="w-full flex justify-center overflow-hidden" />;
}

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
  const isRenderable = Boolean(
    slot &&
      slot.enabled &&
      ((slot.ad_type === 'banner' && slot.image_url) ||
        (slot.ad_type === 'script' && slot.script_code?.trim()))
  );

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

  const handleBannerClick = () => {
    trackEvent({
      event_type: 'ad_click',
      page_path: pathname,
      tool_name: slotKey,
    });
  };

  if (slot.ad_type === 'script') {
    return (
      <div
        className={`w-full rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3 relative ${className}`}
      >
        <span className="font-mono text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--bg-primary)] text-[var(--text-secondary)] border border-[var(--border-subtle)] inline-block mb-2">
          AD
        </span>
        <ScriptAdEmbed key={`${slotKey}-${pathname}`} scriptCode={slot.script_code} />
      </div>
    );
  }

  const targetHref = normalizeHref(slot.link_url);
  const bannerImage = (
    <img
      src={slot.image_url}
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

      {targetHref ? (
        <a
          href={targetHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleBannerClick}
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
