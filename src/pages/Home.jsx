import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Search, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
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
    <div className="flex-1 flex flex-col items-center bg-[#F7F3EB]">
      
      {/* Compact Typographic Hero Section in Warm Soft Beige */}
      <section className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 pt-16 pb-10 text-center">
        <motion.h1
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="text-4xl sm:text-5xl md:text-6xl font-black text-[#111827] tracking-tight leading-tight"
        >
          Every tool you need to work with PDFs in one place.
        </motion.h1>
        
        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.05 }}
          className="mt-3 text-base sm:text-lg text-[#4B5563] max-w-2xl mx-auto font-normal leading-relaxed"
        >
          100% Client-Side. Merge, split, compress, convert, edit, and sign PDFs securely in your browser.
        </motion.p>

        {/* Search Input */}
        <div className="mt-8 max-w-sm mx-auto relative">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search all 12 tools..."
            className="w-full pl-10 pr-4 py-3 rounded-2xl bg-white border border-[#E6DFD3] text-[#111827] placeholder-gray-400 text-sm focus:outline-none focus:border-[#1D4ED8] transition-colors shadow-2xs"
          />
        </div>

        {/* Pill-Style Category Filter Bar in Royal Blue */}
        <div className="mt-7 flex items-center justify-center flex-wrap gap-2">
          {CATEGORIES.map((category) => {
            const isActive = activeCategory === category;
            const count = category === "All" ? TOOLS_REGISTRY.length : getToolsByCategory(category).length;
            return (
              <motion.button
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.98 }}
                key={category}
                onClick={() => setActiveCategory(category)}
                className={`px-4 py-2 rounded-full text-xs sm:text-sm font-bold transition-all flex items-center gap-2 cursor-pointer ${
                  isActive
                    ? 'bg-[#1D4ED8] text-white shadow-md shadow-blue-900/15'
                    : 'bg-white text-[#4B5563] border border-[#E6DFD3] hover:border-[#1D4ED8]'
                }`}
              >
                <span>{category}</span>
                <span className={`text-[11px] font-mono px-1.5 py-0.2 rounded-full ${
                  isActive ? 'bg-white/20 text-white' : 'bg-[#EFE6D5] text-[#1E3A8A]'
                }`}>
                  {count}
                </span>
              </motion.button>
            );
          })}
        </div>
      </section>

      {/* Slim Top Ad Placement */}
      <div className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 my-4">
        <AdBanner format="728x90" slotId="home-top-banner" />
      </div>

      {/* Grid of Tool Cards with Royal Blue & Warm Peach Details */}
      <section className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
        {filteredTools.length === 0 ? (
          <div className="text-center py-20 bg-white border border-[#E6DFD3] rounded-3xl p-8 max-w-md mx-auto shadow-2xs">
            <p className="text-gray-500 text-sm">No tools found matching "{searchQuery}".</p>
            <button
              onClick={() => { setSearchQuery(""); setActiveCategory("All"); }}
              className="mt-3 text-sm font-bold text-[#1D4ED8] underline cursor-pointer"
            >
              Reset search filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
            {filteredTools.map((tool, index) => (
              <motion.div
                key={tool.id}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, delay: Math.min(index * 0.03, 0.3) }}
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.98 }}
              >
                <Link
                  to={`/${tool.slug}`}
                  className="group relative flex flex-col justify-between h-full p-6 rounded-2xl bg-white border border-[#E6DFD3] hover:border-[#1D4ED8] transition-all text-left shadow-2xs hover:shadow-lg hover:shadow-blue-900/5"
                >
                  <div>
                    <div className="flex items-start justify-between mb-4">
                      {/* 44x44px icon badge in Warm Peach-Beige */}
                      <div className="w-11 h-11 rounded-xl bg-[#EFE6D5] text-[#1E3A8A] flex items-center justify-center group-hover:bg-[#1D4ED8] group-hover:text-white transition-colors shadow-2xs">
                        <ToolIcon name={tool.icon} className="w-5 h-5" />
                      </div>
                      {tool.badge && (
                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#EFE6D5] text-[#1E3A8A] border border-[#E6DFD3]">
                          {tool.badge}
                        </span>
                      )}
                    </div>

                    <h3 className="text-[17px] font-black text-[#111827] tracking-tight group-hover:text-[#1D4ED8] transition-colors">
                      {tool.title}
                    </h3>

                    <p className="mt-2 text-sm text-[#4B5563] leading-relaxed line-clamp-2">
                      {tool.description}
                    </p>
                  </div>

                  <div className="mt-6 pt-4 border-t border-[#E6DFD3] flex items-center justify-between text-xs text-[#6B7280]">
                    <span className="font-mono text-[11px] font-semibold">{tool.category}</span>
                    <span className="flex items-center gap-1 font-bold text-[#1D4ED8] group-hover:translate-x-1 transition-transform text-xs">
                      <span>Open</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </Link>
              </motion.div>
            ))}
          </div>
        )}
      </section>

      {/* Feature Notes in Warm Surface */}
      <section className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-12 border-t border-[#E6DFD3] mt-8">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 text-left">
          <div className="space-y-1.5 p-6 rounded-2xl bg-white border border-[#E6DFD3] shadow-2xs">
            <span className="text-sm font-black text-[#111827] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#1D4ED8]" />
              Zero Server Uploads
            </span>
            <p className="text-xs sm:text-sm text-[#4B5563] leading-relaxed">
              Files are processed in memory using client-side WebAssembly and JavaScript engines. No files ever touch an external server.
            </p>
          </div>

          <div className="space-y-1.5 p-6 rounded-2xl bg-white border border-[#E6DFD3] shadow-2xs">
            <span className="text-sm font-black text-[#111827] block">
              Instant Native Processing
            </span>
            <p className="text-xs sm:text-sm text-[#4B5563] leading-relaxed">
              No server upload latency or waiting queues. Work directly on your device CPU with zero rate limits.
            </p>
          </div>

          <div className="space-y-1.5 p-6 rounded-2xl bg-white border border-[#E6DFD3] shadow-2xs">
            <span className="text-sm font-black text-[#111827] block">
              Ad-Supported & Free
            </span>
            <p className="text-xs sm:text-sm text-[#4B5563] leading-relaxed">
              All 12 utilities are free to use without mandatory subscription paywalls or watermarks.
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
