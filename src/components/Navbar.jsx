import React, { useState, useRef, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, Menu, X, ArrowUpRight, Sparkles } from 'lucide-react';
import { TOOLS_REGISTRY, CATEGORIES } from '../config/toolsRegistry';
import ToolIcon from './common/ToolIcon';

const CONVERT_TOOLS = [
  { title: 'Scan to PDF', slug: 'scan-pdf', desc: 'Scan docs with camera to PDF' },
  { title: 'JPG to PDF', slug: 'jpg-to-pdf', desc: 'Convert JPG/PNG to PDF' },
  { title: 'PDF to JPG', slug: 'pdf-to-jpg', desc: 'Extract pages as images' },
  { title: 'PDF to Word', slug: 'pdf-to-word', desc: 'Convert PDF to DOCX' },
  { title: 'Word to PDF', slug: 'word-to-pdf', desc: 'Convert DOCX to PDF' },
];

export default function Navbar() {
  const [isMegaMenuOpen, setIsMegaMenuOpen] = useState(false);
  const [isConvertMenuOpen, setIsConvertMenuOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  
  const megaMenuRef = useRef(null);
  const convertMenuRef = useRef(null);
  const location = useLocation();

  const closeMenus = () => {
    setIsMegaMenuOpen(false);
    setIsConvertMenuOpen(false);
    setIsMobileMenuOpen(false);
  };

  useEffect(() => {
    function handleClickOutside(event) {
      if (megaMenuRef.current && !megaMenuRef.current.contains(event.target)) {
        setIsMegaMenuOpen(false);
      }
      if (convertMenuRef.current && !convertMenuRef.current.contains(event.target)) {
        setIsConvertMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const toolCategories = CATEGORIES.filter((c) => c !== 'All');

  const isActive = (path) => location.pathname === path;
  const isConvertActive = CONVERT_TOOLS.some((t) => location.pathname === `/${t.slug}`);

  return (
    <header className="sticky top-0 z-50 w-full bg-[#131816]/95 backdrop-blur-md border-b border-[#232D29] transition-all">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
        
        {/* Left: Brand Wordmark with Armored Emerald Icon Badge */}
        <Link to="/" onClick={closeMenus} className="flex items-center space-x-3 group">
          <div className="relative w-9 h-9 rounded-xl bg-gradient-to-br from-[#1C2421] to-[#0B0E0D] border border-[#232D29] group-hover:border-[#10B981] flex items-center justify-center shadow-lg transition-all shadow-emerald-950/40 group-hover:shadow-emerald-500/20">
            {/* Sharp Geometric "D" Shield Monogram in Emerald and Brushed Steel */}
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="w-5 h-5 transition-transform group-hover:scale-105"
            >
              <defs>
                <linearGradient id="monogramDSteel" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="50%" stopColor="#D1D5DB" />
                  <stop offset="100%" stopColor="#4B5563" />
                </linearGradient>
                <linearGradient id="monogramDEmerald" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#34D399" />
                  <stop offset="100%" stopColor="#10B981" />
                </linearGradient>
              </defs>
              {/* Outer Chiseled Hex Shield */}
              <path
                d="M12 2.5L19.5 5.5V11.5C19.5 16.2 16.2 20.3 12 21.5C7.8 20.3 4.5 16.2 4.5 11.5V5.5L12 2.5Z"
                fill="#0B0E0D"
                stroke="#232D29"
                strokeWidth="1.25"
                className="group-hover:stroke-[#10B981] transition-colors"
              />
              {/* Geometric 'D' Backbone and Arc */}
              <path
                d="M8.5 7H12C14.3 7 16 8.7 16 11C16 13.3 14.3 15 12 15H8.5V7Z"
                stroke="url(#monogramDSteel)"
                strokeWidth="1.75"
                strokeLinejoin="round"
              />
              {/* Emerald Core Inset */}
              <path
                d="M10.5 9.2H12C13 9.2 13.8 9.9 13.8 11C13.8 12.1 13 12.8 12 12.8H10.5V9.2Z"
                fill="url(#monogramDEmerald)"
              />
              {/* Top Accent Dot */}
              <circle cx="12" cy="2.5" r="1.25" fill="#10B981" />
            </svg>
            <div className="absolute inset-0 rounded-xl border border-[#10B981]/30 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />
          </div>

          <div className="flex flex-col items-start leading-none gap-0.5">
            <span className="nav-doomsday-title text-xl tracking-wider">
              DOOM
            </span>
            <span className="nav-doomsday-sub font-mono">
              P D F
            </span>
          </div>
        </Link>

        {/* Center: Uppercase Medium-Weight Links */}
        <nav className="hidden lg:flex items-center space-x-1">
          <Link
            to="/merge-pdf"
            onClick={closeMenus}
            className={`px-3 py-2 text-[11px] font-doomsday font-bold tracking-wider uppercase rounded-lg transition-colors ${
              isActive('/merge-pdf')
                ? 'text-[#10B981] bg-[#1C2421] border border-[#232D29]'
                : 'text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421]'
            }`}
          >
            MERGE PDF
          </Link>

          <Link
            to="/split-pdf"
            onClick={closeMenus}
            className={`px-3 py-2 text-[11px] font-doomsday font-bold tracking-wider uppercase rounded-lg transition-colors ${
              isActive('/split-pdf')
                ? 'text-[#10B981] bg-[#1C2421] border border-[#232D29]'
                : 'text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421]'
            }`}
          >
            SPLIT PDF
          </Link>

          <Link
            to="/compress-pdf"
            onClick={closeMenus}
            className={`px-3 py-2 text-[11px] font-doomsday font-bold tracking-wider uppercase rounded-lg transition-colors ${
              isActive('/compress-pdf')
                ? 'text-[#10B981] bg-[#1C2421] border border-[#232D29]'
                : 'text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421]'
            }`}
          >
            COMPRESS PDF
          </Link>

          {/* CONVERT PDF ▾ Dropdown */}
          <div className="relative" ref={convertMenuRef}>
            <button
              type="button"
              onClick={() => {
                setIsConvertMenuOpen(!isConvertMenuOpen);
                setIsMegaMenuOpen(false);
              }}
              className={`flex items-center gap-1 px-3 py-2 text-[11px] font-doomsday font-bold tracking-wider uppercase rounded-lg transition-colors cursor-pointer ${
                isConvertActive || isConvertMenuOpen
                  ? 'text-[#10B981] bg-[#1C2421] border border-[#232D29]'
                  : 'text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421]'
              }`}
            >
              <span>CONVERT PDF</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isConvertMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {isConvertMenuOpen && (
              <div className="absolute left-0 mt-2 w-64 bg-[#131816] border border-[#232D29] rounded-xl shadow-2xl shadow-black/80 p-2 z-50 animate-in fade-in duration-100">
                {CONVERT_TOOLS.map((item) => (
                  <Link
                    key={item.slug}
                    to={`/${item.slug}`}
                    onClick={closeMenus}
                    className="flex flex-col p-2.5 rounded-lg hover:bg-[#1C2421] transition-colors group"
                  >
                    <span className="text-xs font-bold text-[#F9FAFB] group-hover:text-[#10B981]">
                      {item.title}
                    </span>
                    <span className="text-[11px] text-[#9CA3AF]">
                      {item.desc}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>

          {/* ALL PDF TOOLS ▾ Mega-Dropdown */}
          <div className="relative" ref={megaMenuRef}>
            <button
              type="button"
              onClick={() => {
                setIsMegaMenuOpen(!isMegaMenuOpen);
                setIsConvertMenuOpen(false);
              }}
              className={`flex items-center gap-1 px-3 py-2 text-[11px] font-doomsday font-bold tracking-wider uppercase rounded-lg transition-colors cursor-pointer ${
                isMegaMenuOpen
                  ? 'text-[#10B981] bg-[#1C2421] border border-[#232D29]'
                  : 'text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421]'
              }`}
            >
              <span>ALL PDF TOOLS</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isMegaMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {isMegaMenuOpen && (
              <div className="absolute -left-24 mt-2 w-[760px] bg-[#131816] border border-[#232D29] rounded-2xl shadow-2xl shadow-black/90 p-6 z-50 animate-in fade-in duration-150">
                <div className="grid grid-cols-3 gap-6">
                  {toolCategories.map((category) => {
                    const tools = TOOLS_REGISTRY.filter((t) => t.category === category);
                    return (
                      <div key={category} className="space-y-2.5">
                        <div className="text-[11px] font-mono uppercase tracking-wider text-[#10B981] font-bold border-b border-[#232D29] pb-1.5 flex items-center justify-between">
                          <span>{category}</span>
                          <span className="text-[10px] text-[#9CA3AF]">({tools.length})</span>
                        </div>
                        <ul className="space-y-1">
                          {tools.map((tool) => (
                            <li key={tool.id}>
                              <Link
                                to={`/${tool.slug}`}
                                onClick={closeMenus}
                                className="group flex items-center gap-2 p-1.5 rounded-lg hover:bg-[#1C2421] transition-colors"
                              >
                                <div className="w-6 h-6 rounded bg-[#1C2421] border border-[#232D29] text-[#10B981] flex items-center justify-center shrink-0">
                                  <ToolIcon name={tool.icon} className="w-3.5 h-3.5" />
                                </div>
                                <span className="text-xs font-medium text-[#D1D5DB] group-hover:text-[#10B981] truncate">
                                  {tool.title}
                                </span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-5 pt-3 border-t border-[#232D29] flex items-center justify-between text-xs text-[#9CA3AF]">
                  <span>100% Client-Side Engine • Zero Upload Latency</span>
                  <Link to="/" onClick={closeMenus} className="text-[#10B981] font-bold hover:underline flex items-center gap-1">
                    Browse All 13 Tools <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        </nav>

        {/* Right: Subtle "Ad-Free Pro (Soon)" Pill Button & Mobile Toggle */}
        <div className="flex items-center space-x-3">
          <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#1C2421] text-[#34D399] border border-[#232D29] shadow-2xs">
            <Sparkles className="w-3.5 h-3.5 text-[#10B981]" />
            <span>Ad-Free Pro</span>
            <span className="text-[10px] uppercase font-mono px-1 py-0.2 rounded bg-[#10B981] text-[#050807] font-bold">Soon</span>
          </div>

          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="lg:hidden p-2 rounded-lg text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421] border border-[#232D29]"
            aria-label="Toggle menu"
          >
            {isMobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {isMobileMenuOpen && (
        <div className="lg:hidden bg-[#131816] border-b border-[#232D29] px-4 pt-3 pb-6 space-y-4 max-h-[80vh] overflow-y-auto">
          <div className="font-mono text-xs uppercase tracking-wider text-[#10B981] font-bold">
            All PDF & Document Tools
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {TOOLS_REGISTRY.map((tool) => (
              <Link
                key={tool.id}
                to={`/${tool.slug}`}
                onClick={closeMenus}
                className="flex items-center gap-2.5 p-2 rounded-lg border border-[#232D29] bg-[#0B0E0D] hover:border-[#10B981] text-xs text-[#F9FAFB] transition-colors"
              >
                <ToolIcon name={tool.icon} className="w-4 h-4 text-[#10B981]" />
                <span className="font-medium truncate">{tool.title}</span>
              </Link>
            ))}
          </div>

          <div className="pt-3 border-t border-[#232D29] flex flex-col gap-2 text-xs text-[#9CA3AF]">
            <Link to="/about" onClick={closeMenus} className="hover:text-[#10B981]">About DOOM PDF</Link>
            <Link to="/privacy-policy" onClick={closeMenus} className="hover:text-[#10B981]">Privacy Policy</Link>
            <Link to="/terms" onClick={closeMenus} className="hover:text-[#10B981]">Terms of Service</Link>
          </div>
        </div>
      )}
    </header>
  );
}
