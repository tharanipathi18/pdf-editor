import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Search, ShieldCheck, Zap, Lock } from 'lucide-react';
import { motion } from 'motion/react';
import { TOOLS_REGISTRY, CATEGORIES, getToolsByCategory } from '../config/toolsRegistry';
import ToolIcon from '../components/common/ToolIcon';
import AdBanner from '../components/AdBanner';

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.04,
    },
  },
};

const cardVariants = {
  hidden: { opacity: 0, y: 16 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.28, ease: "easeOut" },
  },
};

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
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="mb-6 flex justify-center"
        >
          <div className="doomsday-top-badge">
            <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
            <span>SOVEREIGN CLIENT-SIDE PRIVACY • ZERO SERVER UPLOADS</span>
          </div>
        </motion.div>

        {/* Avengers Doomsday Styled Cinematic Logo Title with Spring Entrance & Specular Sheen */}
        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 220, damping: 22 }}
          className="relative inline-block mb-6 select-none"
        >
          {/* Main "DOOM" Brushed Steel Metallic Wordmark (Zero green box or background haze) */}
          <h1 className="doomsday-metal-title text-6xl sm:text-8xl md:text-9xl px-4 py-1">
            DOOM
          </h1>

          {/* "P D F" in Dual Glowing Emerald Rails (like DOOMSDAY in the logo) */}
          <div className="doomsday-rails-container mt-1 sm:mt-2">
            <span className="doomsday-rail" />
            <span className="doomsday-sub-text text-xl sm:text-3xl md:text-4xl">
              P D F
            </span>
            <span className="doomsday-rail right" />
          </div>
        </motion.div>
        
        {/* Subtitle in Cinematic Doomsday Typography */}
        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.15 }}
          className="mt-3 text-sm sm:text-base md:text-lg text-[#F9FAFB] font-doomsday font-semibold tracking-wider max-w-2xl mx-auto"
        >
          EVERY TOOL YOU NEED TO MASTER DOCUMENTS IN TOTAL SECURITY.
        </motion.p>

        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.2 }}
          className="mt-2 text-xs sm:text-sm text-[#9CA3AF] max-w-xl mx-auto font-normal leading-relaxed"
        >
          100% Client-Side. Merge, split, compress, convert, edit, and sign PDFs securely in your browser with zero data leakage.
        </motion.p>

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

        {/* Interactive Category Filter Bar with Shared layoutId Spring Sliding Indicator */}
        <div className="mt-7 flex items-center justify-center flex-wrap gap-2">
          {CATEGORIES.map((category) => {
            const isActive = activeCategory === category;
            const count = category === "All" ? TOOLS_REGISTRY.length : getToolsByCategory(category).length;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setActiveCategory(category)}
                className="relative px-4 py-2 rounded-full text-xs font-doomsday font-bold tracking-wider transition-colors flex items-center gap-2 cursor-pointer select-none"
              >
                {isActive && (
                  <motion.span
                    layoutId="activeCategoryPill"
                    className="absolute inset-0 bg-[#10B981] rounded-full shadow-lg shadow-emerald-950/60 z-0"
                    transition={{ type: "spring", stiffness: 350, damping: 30 }}
                  />
                )}
                <span className={`relative z-10 transition-colors ${isActive ? 'text-[#050807]' : 'text-[#9CA3AF] hover:text-[#F9FAFB]'}`}>
                  {category}
                </span>
                <span
                  className={`relative z-10 text-[10px] font-mono px-1.5 py-0.2 rounded-full transition-colors ${
                    isActive
                      ? 'bg-[#050807]/20 text-[#050807]'
                      : 'bg-[#1C2421] text-[#34D399] border border-[#232D29]'
                  }`}
                >
                  {count}
                </span>
                {!isActive && (
                  <span className="absolute inset-0 rounded-full border border-[#232D29] bg-[#131816] -z-10 transition-colors hover:border-[#10B981]/50" />
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Slim Top Ad Placement */}
      <div className="w-full max-w-7xl px-4 sm:px-6 lg:px-8 my-4">
        <AdBanner format="728x90" slotId="home-top-banner" />
      </div>

      {/* Grid of Tool Cards with Armored Obsidian & Emerald Details */}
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
          <motion.div
            variants={containerVariants}
            initial="hidden"
            animate="visible"
            className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5"
          >
            {filteredTools.map((tool) => (
              <motion.div
                key={tool.id}
                variants={cardVariants}
                whileHover={{ y: -4 }}
                whileTap={{ scale: 0.98 }}
                className="h-full"
              >
                <Link
                  to={`/${tool.slug}`}
                  className="group relative flex flex-col justify-between h-full p-6 rounded-2xl bg-[#131816] border border-[#232D29] hover:border-[#10B981] transition-colors text-left shadow-md hover:shadow-xl hover:shadow-emerald-950/30 border-beam-card"
                >
                  {/* Subtle Tech Corner Reticles on Hover */}
                  <span className="tech-corner top-2 left-2 border-t border-l" />
                  <span className="tech-corner top-2 right-2 border-t border-r" />
                  <span className="tech-corner bottom-2 left-2 border-b border-l" />
                  <span className="tech-corner bottom-2 right-2 border-b border-r" />

                  <div className="relative z-10">
                    <div className="flex items-start justify-between mb-4">
                      {/* 44x44px icon badge in Gunmetal Titanium & Emerald */}
                      <div className="w-11 h-11 rounded-xl bg-[#1C2421] border border-[#232D29] text-[#10B981] flex items-center justify-center group-hover:bg-[#10B981] group-hover:text-[#050807] transition-all shadow-xs">
                        <ToolIcon name={tool.icon} className="w-5 h-5" />
                      </div>
                      {tool.badge && (
                        <span className="text-[10px] font-doomsday font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#1C2421] text-[#34D399] border border-[#232D29]">
                          {tool.badge}
                        </span>
                      )}
                    </div>

                    <h3 className="text-base font-doomsday font-black text-[#F9FAFB] tracking-wide group-hover:text-[#10B981] transition-colors">
                      {tool.title}
                    </h3>

                    <p className="mt-2 text-xs sm:text-sm text-[#9CA3AF] leading-relaxed line-clamp-2">
                      {tool.description}
                    </p>
                  </div>

                  <div className="mt-6 pt-4 border-t border-[#232D29] flex items-center justify-between text-xs text-[#9CA3AF] relative z-10">
                    <span className="font-mono text-[10px] font-semibold text-[#6B7280] uppercase tracking-wider">{tool.category}</span>
                    <span className="flex items-center gap-1 font-doomsday font-bold text-[#10B981] group-hover:translate-x-1 transition-transform text-xs tracking-wider">
                      <span>OPEN</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </Link>
              </motion.div>
            ))}
          </motion.div>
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
