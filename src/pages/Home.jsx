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
    <div className="flex-1 flex flex-col items-center bg-[#0B0E0D] relative z-10">
      
      {/* Typographic Hero Section in Avengers Doomsday Theme */}
      <section className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 pt-12 pb-10 text-center relative z-10">
        
        {/* Top Marvel Studios Style Framed Tag */}
        <div className="mb-6 flex justify-center">
          <div className="doomsday-top-badge">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
            <span>10 BROWSER TOOLS • 3 ZERO-RETENTION PRECISION ENGINES</span>
          </div>
        </div>

        {/* Avengers Doomsday Styled Cinematic Logo Title */}
        <div className="relative inline-flex flex-col items-center justify-center mb-6 select-none max-w-full">
          {/* Main "DOOM" Brushed Steel Metallic Wordmark */}
          <h1 className="doomsday-metal-title text-6xl sm:text-8xl md:text-9xl px-6 py-1 leading-tight">
            DOOM
          </h1>

          {/* Subtitle Framed Between Dual Emerald Rails (Matching official Avengers Doomsday title) */}
          <div className="doomsday-rails-wrapper mt-1 sm:mt-2">
            <div className="doomsday-rail-bar" />
            <div className="doomsday-sub-text text-xl sm:text-3xl md:text-4xl">
              DOOMSDAY • PDF
            </div>
            <div className="doomsday-rail-bar" />
          </div>
        </div>
        
        {/* Subtitle in Cinematic Doomsday Typography */}
        <p className="mt-3 text-sm sm:text-base md:text-lg text-[#F9FAFB] font-doomsday font-semibold tracking-wider max-w-2xl mx-auto">
          EVERY TOOL YOU NEED TO MASTER DOCUMENTS IN TOTAL SECURITY.
        </p>

        <p className="mt-2 text-xs sm:text-sm text-[#9CA3AF] max-w-xl mx-auto font-normal leading-relaxed">
          100% Client-Side. Merge, split, compress, convert, edit, and sign PDFs securely in your browser with zero data leakage.
        </p>

        {/* Search Input */}
        <div className="mt-8 max-w-md mx-auto relative">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search all 13 tools..."
            className="w-full pl-10 pr-4 py-3 rounded-2xl bg-[#131816] border border-[#232D29] text-[#F9FAFB] placeholder-[#6B7280] text-sm focus:outline-none focus:border-[#10B981] transition-colors shadow-inner"
          />
        </div>

        {/* Clean, Instant Category Filter Bar (No sliding lag) */}
        <div className="mt-7 flex items-center justify-center flex-wrap gap-2">
          {CATEGORIES.map((category) => {
            const isActive = activeCategory === category;
            const count = category === "All" ? TOOLS_REGISTRY.length : getToolsByCategory(category).length;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setActiveCategory(category)}
                className={`px-4 py-2 rounded-full text-xs font-doomsday font-bold tracking-wider transition-colors duration-150 flex items-center gap-2 cursor-pointer select-none ${
                  isActive
                    ? 'bg-[#10B981] text-[#050807] shadow-md shadow-emerald-950/40'
                    : 'bg-[#131816] text-[#9CA3AF] border border-[#232D29] hover:border-[#10B981] hover:text-[#F9FAFB]'
                }`}
              >
                <span>{category}</span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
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

      {/* Slim Top Ad Placement */}
      <div className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 my-4">
        <AdBanner format="728x90" slotId="home-top-banner" />
      </div>

      {/* Grid of Tool Cards with Clean, Static, High-Craft Dark Slate Styling */}
      <section className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
        {filteredTools.length === 0 ? (
          <div className="text-center py-20 bg-[#131816] border border-[#232D29] rounded-3xl p-8 max-w-md mx-auto shadow-2xs">
            <p className="text-[#9CA3AF] text-sm">No tools found matching "{searchQuery}".</p>
            <button
              onClick={() => { setSearchQuery(""); setActiveCategory("All"); }}
              className="mt-3 text-sm font-bold text-[#10B981] underline cursor-pointer"
            >
              Reset search filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
            {filteredTools.map((tool) => (
              <Link
                key={tool.id}
                to={`/${tool.slug}`}
                className="group flex flex-col justify-between h-full bg-[#131816] border border-[#232D29] hover:border-[#10B981] rounded-xl p-6 transition-colors duration-150 text-left shadow-xs"
              >
                <div>
                  {/* Top row: Clean emerald icon badge on left, subtle category/tag pill on right */}
                  <div className="flex items-start justify-between mb-4">
                    <div className="w-11 h-11 rounded-lg bg-[#10B981]/15 border border-[#10B981]/30 text-[#10B981] flex items-center justify-center transition-colors group-hover:bg-[#10B981] group-hover:text-[#050807]">
                      <ToolIcon name={tool.icon} className="w-5 h-5" />
                    </div>
                    {tool.serverPowered ? (
                      <span className="text-[9px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#10B981]/15 text-[#34D399] border border-[#10B981]/30">
                        Server-powered · files auto-deleted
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

                  {/* Middle: Crisp white bold title and full 2-line description */}
                  <h3 className="text-lg font-bold text-[#F9FAFB] tracking-tight group-hover:text-[#10B981] transition-colors">
                    {tool.title}
                  </h3>

                  <p className="mt-2 text-sm text-[#9CA3AF] leading-relaxed line-clamp-2">
                    {tool.description}
                  </p>
                </div>

                {/* Bottom: Clean OPEN -> link in #10B981 */}
                <div className="mt-6 pt-4 border-t border-[#232D29] flex items-center justify-between text-xs">
                  <span className="font-mono text-[11px] text-[#6B7280]">{tool.category}</span>
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#10B981] text-xs transition-transform group-hover:translate-x-1">
                    <span>OPEN</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Feature Notes in Armored Dark Slate */}
      <section className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-12 border-t border-[#232D29] mt-8">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 text-left">
          <div className="space-y-1.5 p-6 rounded-2xl bg-[#131816] border border-[#232D29] shadow-xs">
            <span className="text-sm font-black text-[#F9FAFB] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#10B981]" />
              Zero Server Uploads
            </span>
            <p className="text-xs sm:text-sm text-[#9CA3AF] leading-relaxed">
              Files are processed in memory using client-side WebAssembly and JavaScript engines. No files ever touch an external server.
            </p>
          </div>

          <div className="space-y-1.5 p-6 rounded-2xl bg-[#131816] border border-[#232D29] shadow-xs">
            <span className="text-sm font-black text-[#F9FAFB] flex items-center gap-2">
              <Zap className="w-4 h-4 text-[#10B981]" />
              Instant Native Processing
            </span>
            <p className="text-xs sm:text-sm text-[#9CA3AF] leading-relaxed">
              No server upload latency or waiting queues. Work directly on your device CPU with zero rate limits.
            </p>
          </div>

          <div className="space-y-1.5 p-6 rounded-2xl bg-[#131816] border border-[#232D29] shadow-xs">
            <span className="text-sm font-black text-[#F9FAFB] flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#10B981]" />
              Private & Free
            </span>
            <p className="text-xs sm:text-sm text-[#9CA3AF] leading-relaxed">
              All 13 utilities are completely free to use without mandatory subscription paywalls or watermarks.
            </p>
          </div>
        </div>
      </section>

      {/* Slim Bottom Ad Placement */}
      <div className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 pb-14">
        <AdBanner format="728x90" slotId="home-bottom-banner" />
      </div>

    </div>
  );
}
