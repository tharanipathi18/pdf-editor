import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Wrench } from 'lucide-react';
import ToolIcon from './ToolIcon';

export default function ToolCard({ tool, index = 0, isDisabled = false, isAdmin = false }) {
  const cardRef = useRef(null);
  const [isVisible, setIsVisible] = useState(() => {
    if (typeof window === 'undefined') return true;
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  });

  useEffect(() => {
    const node = cardRef.current;
    if (!node || isVisible) return undefined;

    if (typeof IntersectionObserver === 'undefined') {
      queueMicrotask(() => setIsVisible(true));
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.05, rootMargin: '60px 0px' }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [isVisible]);

  const delayMs = Math.min(index, 12) * 40;
  const isPublicDisabled = isDisabled && !isAdmin;
  const isAdminPreview = isDisabled && isAdmin;

  const cardStyle = {
    transitionDelay: isVisible ? `${delayMs}ms` : '0ms',
    opacity: isVisible ? (isPublicDisabled ? 0.85 : 1) : 0,
    transform: isVisible ? 'translateY(0)' : 'translateY(14px)',
  };

  const innerContent = (
    <>
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div
            className={`tool-card-icon-box w-[50px] h-[50px] rounded-[14px] bg-[var(--s2)] text-[var(--acc)] flex items-center justify-center shrink-0 ${
              isPublicDisabled
                ? 'opacity-65'
                : 'group-hover:bg-[var(--acc)] group-hover:text-[var(--ink)]'
            }`}
          >
            <ToolIcon name={tool.icon} className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--mu)] text-right leading-tight pt-1">
            {tool.category}
          </span>
        </div>

        {isPublicDisabled && (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[99px] bg-[var(--s2)] border border-[var(--acc)]/45 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--acc)] leading-none">
            <Wrench className="w-3 h-3 shrink-0" strokeWidth={1.75} />
            <span>Under Maintenance</span>
          </span>
        )}

        {isAdminPreview && (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[99px] bg-[var(--s2)] border border-[var(--acc)]/55 font-mono text-[10px] font-semibold leading-tight text-[var(--acc)]">
            <Eye className="w-3 h-3 shrink-0" strokeWidth={1.75} />
            <span>Admin Preview (Disabled for Public)</span>
          </span>
        )}
      </div>

      <div className={`space-y-1.5 min-w-0 pt-3 ${isPublicDisabled ? 'opacity-70' : ''}`}>
        <h3 className="font-display font-bold text-[15px] sm:text-base text-[var(--tx)] leading-snug truncate">
          {tool.title}
        </h3>
        {isPublicDisabled ? (
          <p className="text-xs text-[var(--mu)] leading-relaxed">
            Updating this tool — other tools are active
          </p>
        ) : (
          <p className="text-xs text-[var(--mu)] leading-relaxed line-clamp-2">
            {tool.description}
          </p>
        )}
      </div>
    </>
  );

  if (isPublicDisabled) {
    return (
      <div
        ref={cardRef}
        aria-disabled="true"
        title="Updating this tool — other tools are active"
        style={cardStyle}
        className="tool-card-motion flex flex-col justify-between min-h-[168px] p-[18px] rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-left cursor-not-allowed select-none"
      >
        {innerContent}
      </div>
    );
  }

  return (
    <Link
      ref={cardRef}
      to={`/${tool.slug}`}
      style={cardStyle}
      className={`tool-card-motion group flex flex-col justify-between min-h-[168px] p-[18px] rounded-[18px] bg-[var(--bg-surface)] border hover:-translate-y-1 active:scale-[0.97] text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--accent-red)] focus-visible:outline-offset-2 ${
        isAdminPreview
          ? 'border-dashed border-[var(--acc)]/55 hover:border-[var(--acc)]'
          : 'border-[var(--border-subtle)] hover:border-[var(--card-hover-border)]'
      }`}
    >
      {innerContent}
    </Link>
  );
}
