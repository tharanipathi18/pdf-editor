import React, { useEffect, useRef, useState } from 'react';
import { Search, MousePointerClick, Upload, Download, X } from 'lucide-react';
import { CATEGORIES, TOOLS_REGISTRY, getToolsByCategory } from '../config/toolsRegistry';
import ToolCard from '../components/common/ToolCard';
import AdSlot from '../components/AdSlot';
import {
  getAdminAuthState,
  getCachedSiteConfig,
  isToolDisabled,
  subscribeAdminAuth,
  subscribeSiteConfig,
  verifyAdminSession,
} from '../lib/adminService';

const HOW_IT_WORKS = [
  {
    step: '01',
    title: 'Choose a tool',
    desc: `Pick any of the ${TOOLS_REGISTRY.length} PDF utilities from the grid above.`,
    Icon: MousePointerClick,
  },
  {
    step: '02',
    title: 'Add your files',
    desc: 'Select or drop PDFs, images, PowerPoint, or Word documents directly in your browser.',
    Icon: Upload,
  },
  {
    step: '03',
    title: 'Download',
    desc: 'Rename your output file if needed and save it immediately.',
    Icon: Download,
  },
];

export default function Home() {
  const [activeCategory, setActiveCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [siteConfig, setSiteConfig] = useState(() => getCachedSiteConfig());
  const [isAdmin, setIsAdmin] = useState(() => getAdminAuthState().isAdmin);
  const searchInputRef = useRef(null);

  useEffect(() => {
    const unsubConfig = subscribeSiteConfig(setSiteConfig);
    const unsubAdmin = subscribeAdminAuth((authState) => setIsAdmin(Boolean(authState.isAdmin)));
    verifyAdminSession().catch(() => {});
    return () => {
      unsubConfig();
      unsubAdmin();
    };
  }, []);

  useEffect(() => {
    const handleSlashShortcut = (e) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable) return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', handleSlashShortcut);
    return () => window.removeEventListener('keydown', handleSlashShortcut);
  }, []);

  const q = searchQuery.trim().toLowerCase();
  const filteredTools = TOOLS_REGISTRY.filter((tool) => {
    const matchesCategory = activeCategory === 'All' || tool.category === activeCategory;
    if (!matchesCategory) return false;
    if (!q) return true;
    return (
      tool.title.toLowerCase().includes(q) ||
      tool.description.toLowerCase().includes(q) ||
      tool.category.toLowerCase().includes(q)
    );
  });

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8 pb-12 space-y-6">
      {/* Compact Centred Hero + Live Search */}
      <section className="text-center max-w-2xl mx-auto space-y-3">
        <h1 className="font-display font-extrabold text-3xl sm:text-5xl uppercase tracking-tight leading-[1.05] text-[var(--tx)]">
          Every PDF tool.{' '}
          <span className="text-[var(--acc)] whitespace-nowrap">One place.</span>
        </h1>

        <p className="text-sm sm:text-base text-[var(--mu)]">
          Fast PDF editing, conversion, merging, and security without clutter or uploads getting in the way.
        </p>

        <div className="pt-2 relative max-w-xl mx-auto">
          <Search
            className="w-4 h-4 text-[var(--mu)] absolute left-4 top-[calc(50%+4px)] -translate-y-1/2 pointer-events-none"
            strokeWidth={1.75}
          />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search PDF tools (merge, compress, word, edit)..."
            aria-label="Search PDF tools"
            className="w-full h-14 pl-11 pr-14 rounded-[14px] bg-[var(--s)] border border-[var(--line)] focus:border-[var(--acc)] text-sm text-[var(--tx)] placeholder-[var(--mu)] outline-none transition-colors duration-150"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-3.5 top-[calc(50%+4px)] -translate-y-1/2 w-7 h-7 rounded-full bg-[var(--s2)] text-[var(--mu)] hover:text-[var(--tx)] flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd className="hidden min-[960px]:inline-flex items-center justify-center w-7 h-7 rounded-[8px] bg-[var(--s2)] border border-[var(--line)] font-mono text-[11px] text-[var(--mu)] absolute right-3.5 top-[calc(50%+4px)] -translate-y-1/2 pointer-events-none">
              /
            </kbd>
          )}
        </div>
      </section>

      {/* Category Filter Chips (Horizontal scroll on mobile) */}
      <section aria-label="Tool categories" className="-mx-4 px-4 sm:mx-0 sm:px-0">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar sm:flex-wrap sm:justify-center pb-1 sm:pb-0">
          {CATEGORIES.map((category) => {
            const isActive = activeCategory === category;
            const count =
              category === 'All' ? TOOLS_REGISTRY.length : getToolsByCategory(category).length;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setActiveCategory(category)}
                className={`shrink-0 h-9 px-3.5 rounded-[99px] text-xs font-semibold inline-flex items-center gap-2 transition-colors duration-150 cursor-pointer ${
                  isActive
                    ? 'bg-[var(--text-primary)] text-[var(--bg-primary)]'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--card-hover-border)]'
                }`}
              >
                <span>{category}</span>
                <span
                  className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded-[99px] ${
                    isActive
                      ? 'bg-[var(--bg-primary)]/15 text-[var(--bg-primary)]'
                      : 'bg-[var(--bg-surface-hover)] text-[var(--text-secondary)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Tool Grid */}
      <section aria-label="PDF Tools">
        {filteredTools.length === 0 ? (
          <div className="max-w-md mx-auto text-center py-12 px-6 rounded-[18px] bg-[var(--s)] border border-[var(--line)] space-y-3">
            <div className="w-12 h-12 rounded-[14px] bg-[var(--s2)] text-[var(--acc)] flex items-center justify-center mx-auto">
              <Search className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <h2 className="font-display font-bold text-lg text-[var(--tx)]">No tools found</h2>
            <p className="text-xs text-[var(--mu)]">
              Nothing matched &ldquo;{searchQuery}&rdquo; in {activeCategory}.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setActiveCategory('All');
              }}
              className="px-4 py-2 rounded-[14px] bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] text-xs font-semibold cursor-pointer transition-colors duration-150"
            >
              Show all tools
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 min-[760px]:grid-cols-3 min-[960px]:grid-cols-4 gap-3 sm:gap-4">
            {filteredTools.map((tool, index) => (
              <ToolCard
                key={tool.id}
                tool={tool}
                index={index}
                isDisabled={isToolDisabled(tool.slug, siteConfig)}
                isAdmin={isAdmin}
              />
            ))}
          </div>
        )}
      </section>

      <AdSlot slotKey="home_banner" />

      {/* 3-Step How It Works Strip */}
      <section aria-label="How it works" className="pt-4">
        <div className="grid grid-cols-1 min-[760px]:grid-cols-3 gap-3 sm:gap-4">
          {HOW_IT_WORKS.map((item) => {
            const StepIcon = item.Icon;
            return (
              <div
                key={item.step}
                className="p-[18px] rounded-[18px] bg-[var(--s)] border border-[var(--line)] flex items-start gap-3.5"
              >
                <div className="w-10 h-10 rounded-[12px] bg-[var(--s2)] text-[var(--acc)] flex items-center justify-center shrink-0">
                  <StepIcon className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--acc)]">
                      Step {item.step}
                    </span>
                    <h2 className="font-display font-bold text-sm text-[var(--tx)]">
                      {item.title}
                    </h2>
                  </div>
                  <p className="text-xs text-[var(--mu)] leading-relaxed">{item.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
