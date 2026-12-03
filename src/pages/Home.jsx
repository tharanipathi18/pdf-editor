import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Search, ShieldCheck, Zap, Lock } from 'lucide-react';
import { TOOLS_REGISTRY, CATEGORIES, getToolsByCategory } from '../config/toolsRegistry';
import ToolIcon from '../components/common/ToolIcon';
import AdBanner from '../components/AdBanner';

export default function Home() {
  const [activeCategory, setActiveCategory] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");

  const filteredTools = TOOLS_REGISTRY.filter((tool) => {
    const matchesCategory = activeCategory === "All" || tool.category === activeCategory;
    const matchesSearch =
      tool.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tool.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tool.category.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  return (
    <div className="flex-1 flex flex-col items-center bg-[#0B0E0D]">
      {/* Executive Hero Section */}
      <section className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 pt-10 sm:pt-14 pb-8 text-center">
        <div className="mb-5 flex justify-center">
          <div className="brand-top-badge">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
            <span>10 BROWSER TOOLS • 3 ZERO-RETENTION ENGINES</span>
          </div>
        </div>

        <div className="inline-flex flex-col items-center justify-center mb-5 select-none max-w-full">
          <h1 className="brand-metal-title text-5xl sm:text-7xl md:text-8xl px-4 py-1 leading-tight">
            DOOM <span className="text-[#10B981]" style={{ WebkitTextFillColor: '#10B981' }}>PDF</span>
          </h1>
          <div className="brand-rail-bar mt-2" />
        </div>

        <p className="mt-2 text-sm sm:text-base md:text-lg text-[#F9FAFB] font-brand font-semibold tracking-wider max-w-2xl mx-auto">
          PRECISION DOCUMENT EDITING & CONVERSION WITH ZERO RETENTION.
        </p>

        <p className="mt-2 text-xs sm:text-sm text-[#9CA3AF] max-w-xl mx-auto leading-relaxed">
          Merge, split, compress, convert, edit, and sign PDFs cleanly in a distraction-free workspace.
        </p>

        {/* Search Input */}
        <div className="mt-7 max-w-md mx-auto relative">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search all 13 tools..."
            className="w-full h-11 pl-10 pr-4 rounded-xl bg-[#131816] border border-[#232D29] text-[#F9FAFB] placeholder-[#6B7280] text-sm focus:outline-none focus:border-[#10B981] transition-colors duration-150"
          />
        </div>

        {/* Category Filter Bar */}
        <div className="mt-6 flex items-center justify-center flex-wrap gap-2">
          {CATEGORIES.map((category) => {
            const isActive = activeCategory === category;
            const count = category === "All" ? TOOLS_REGISTRY.length : getToolsByCategory(category).length;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setActiveCategory(category)}
                className={`min-h-[40px] px-4 py-2 rounded-full text-xs font-brand font-bold tracking-wider transition-colors duration-150 flex items-center gap-2 cursor-pointer select-none ${
                  isActive
                    ? 'bg-[#10B981] text-[#050807]'
                    : 'bg-[#131816] text-[#9CA3AF] border border-[#232D29] hover:border-[#10B981] hover:text-[#F9FAFB]'
                }`}
              >
                <span>{category}</span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full ${
                    isActive
                      ? 'bg-[#050807]/20 text-[#050807]'
                      : 'bg-[#1C2421] text-[#34D399] border border-[#232D29]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 my-2">
        <AdBanner format="728x90" slotId="home-top-banner" />
      </div>

      {/* Tool Cards Grid */}
      <section className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {filteredTools.length === 0 ? (
          <div className="text-center py-16 bg-[#131816] border border-[#232D29] rounded-2xl p-8 max-w-md mx-auto">
            <p className="text-[#9CA3AF] text-sm">No tools found matching "{searchQuery}".</p>
            <button
              type="button"
              onClick={() => { setSearchQuery(""); setActiveCategory("All"); }}
              className="mt-3 min-h-[44px] px-4 text-sm font-bold text-[#10B981] underline cursor-pointer"
            >
              Reset search filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-5">
            {filteredTools.map((tool) => (
              <Link
                key={tool.id}
                to={`/${tool.slug}`}
                className="group ui-interactive flex flex-col justify-between h-full bg-[#131816] border border-[#232D29] hover:border-[#10B981] rounded-xl p-5 sm:p-6 transition-colors duration-150 text-left"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-4">
                    <div className="w-10 h-10 rounded-lg bg-[#10B981]/15 border border-[#10B981]/30 text-[#10B981] flex items-center justify-center shrink-0 transition-colors duration-150 group-hover:bg-[#10B981] group-hover:text-[#050807]">
                      <ToolIcon name={tool.icon} className="w-5 h-5" />
                    </div>
                    {tool.serverPowered ? (
                      <span className="text-[9px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#10B981]/15 text-[#34D399] border border-[#10B981]/30">
                        Precision Engine
                      </span>
                    ) : tool.badge ? (
                      <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#1C2421] text-[#34D399] border border-[#232D29]">
                        {tool.badge}
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-[#6B7280]">
                        {tool.category}
                      </span>
                    )}
                  </div>

                  <h3 className="text-base sm:text-lg font-bold text-[#F9FAFB] tracking-tight group-hover:text-[#10B981] transition-colors duration-150">
                    {tool.title}
                  </h3>

                  <p className="mt-1.5 text-xs sm:text-sm text-[#9CA3AF] leading-relaxed line-clamp-2">
                    {tool.description}
                  </p>
                </div>

                <div className="mt-5 pt-3.5 border-t border-[#232D29] flex items-center justify-between text-xs">
                  <span className="font-mono text-[11px] text-[#6B7280]">{tool.category}</span>
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#10B981] text-xs transition-transform duration-150 group-hover:translate-x-1">
                    <span>OPEN</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Feature Notes */}
      <section className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-10 border-t border-[#232D29] mt-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-left">
          <div className="space-y-1.5 p-5 sm:p-6 rounded-2xl bg-[#131816] border border-[#232D29]">
            <span className="text-sm font-black text-[#F9FAFB] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#10B981]" />
              Zero Server Retention
            </span>
            <p className="text-xs sm:text-sm text-[#9CA3AF] leading-relaxed">
              Browser-native tools run completely locally, while precision server engines purge files immediately upon completion.
            </p>
          </div>

          <div className="space-y-1.5 p-5 sm:p-6 rounded-2xl bg-[#131816] border border-[#232D29]">
            <span className="text-sm font-black text-[#F9FAFB] flex items-center gap-2">
              <Zap className="w-4 h-4 text-[#10B981]" />
              Instant Processing
            </span>
            <p className="text-xs sm:text-sm text-[#9CA3AF] leading-relaxed">
              Hardware-accelerated canvas rendering and streamlined workflows deliver fast exports on both desktop and mobile.
            </p>
          </div>

          <div className="space-y-1.5 p-5 sm:p-6 rounded-2xl bg-[#131816] border border-[#232D29]">
            <span className="text-sm font-black text-[#F9FAFB] flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#10B981]" />
              Private & Free
            </span>
            <p className="text-xs sm:text-sm text-[#9CA3AF] leading-relaxed">
              All 13 utilities are free to use without mandatory subscription paywalls or added watermarks.
            </p>
          </div>
        </div>
      </section>

      <div className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 pb-12">
        <AdBanner format="728x90" slotId="home-bottom-banner" />
      </div>
    </div>
  );
}
