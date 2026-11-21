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
    <header className="sticky top-0 z-50 w-full bg-white border-b border-[#E6DFD3] transition-all">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
        
        {/* Left: Brand Wordmark with Royal Blue Icon Badge */}
        <Link to="/" onClick={closeMenus} className="flex items-center space-x-2.5 group">
          <div className="w-8 h-8 rounded-lg bg-[#1D4ED8] flex items-center justify-center text-white font-black text-sm shadow-sm group-hover:bg-[#1E40AF] transition-colors">
            L
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-extrabold text-lg tracking-tight text-[#111827]">
              Leaf<span className="text-[#1D4ED8]">PDF</span>
            </span>
          </div>
        </Link>

        {/* Center: Uppercase Medium-Weight Links */}
        <nav className="hidden lg:flex items-center space-x-1">
          <Link
            to="/merge-pdf"
            onClick={closeMenus}
            className={`px-3.5 py-2 text-xs font-bold tracking-wider uppercase rounded-lg transition-colors ${
              isActive('/merge-pdf')
                ? 'text-[#1D4ED8] bg-[#EFE6D5]/60'
                : 'text-[#4B5563] hover:text-[#1D4ED8] hover:bg-[#F7F3EB]'
            }`}
          >
            MERGE PDF
          </Link>

          <Link
            to="/split-pdf"
            onClick={closeMenus}
            className={`px-3.5 py-2 text-xs font-bold tracking-wider uppercase rounded-lg transition-colors ${
              isActive('/split-pdf')
                ? 'text-[#1D4ED8] bg-[#EFE6D5]/60'
                : 'text-[#4B5563] hover:text-[#1D4ED8] hover:bg-[#F7F3EB]'
            }`}
          >
            SPLIT PDF
          </Link>

          <Link
            to="/compress-pdf"
            onClick={closeMenus}
            className={`px-3.5 py-2 text-xs font-bold tracking-wider uppercase rounded-lg transition-colors ${
              isActive('/compress-pdf')
                ? 'text-[#1D4ED8] bg-[#EFE6D5]/60'
                : 'text-[#4B5563] hover:text-[#1D4ED8] hover:bg-[#F7F3EB]'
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
              className={`flex items-center gap-1 px-3.5 py-2 text-xs font-bold tracking-wider uppercase rounded-lg transition-colors ${
                isConvertActive || isConvertMenuOpen
                  ? 'text-[#1D4ED8] bg-[#EFE6D5]/60'
                  : 'text-[#4B5563] hover:text-[#1D4ED8] hover:bg-[#F7F3EB]'
              }`}
            >
              <span>CONVERT PDF</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isConvertMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {isConvertMenuOpen && (
              <div className="absolute left-0 mt-2 w-64 bg-white border border-[#E6DFD3] rounded-xl shadow-xl p-2 z-50 animate-in fade-in duration-100">
                {CONVERT_TOOLS.map((item) => (
                  <Link
                    key={item.slug}
                    to={`/${item.slug}`}
                    onClick={closeMenus}
                    className="flex flex-col p-2.5 rounded-lg hover:bg-[#F7F3EB] transition-colors group"
                  >
                    <span className="text-xs font-bold text-[#111827] group-hover:text-[#1D4ED8]">
                      {item.title}
                    </span>
                    <span className="text-[11px] text-[#6B7280]">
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
              className={`flex items-center gap-1 px-3.5 py-2 text-xs font-bold tracking-wider uppercase rounded-lg transition-colors ${
                isMegaMenuOpen
                  ? 'text-[#1D4ED8] bg-[#EFE6D5]/60'
                  : 'text-[#4B5563] hover:text-[#1D4ED8] hover:bg-[#F7F3EB]'
              }`}
            >
              <span>ALL PDF TOOLS</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isMegaMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {isMegaMenuOpen && (
              <div className="absolute -left-24 mt-2 w-[760px] bg-white border border-[#E6DFD3] rounded-2xl shadow-2xl p-6 z-50 animate-in fade-in duration-150">
                <div className="grid grid-cols-3 gap-6">
                  {toolCategories.map((category) => {
                    const tools = TOOLS_REGISTRY.filter((t) => t.category === category);
                    return (
                      <div key={category} className="space-y-2.5">
                        <div className="text-[11px] font-mono uppercase tracking-wider text-[#1D4ED8] font-bold border-b border-[#E6DFD3] pb-1.5 flex items-center justify-between">
                          <span>{category}</span>
                          <span className="text-[10px] text-gray-400">({tools.length})</span>
                        </div>
                        <ul className="space-y-1">
                          {tools.map((tool) => (
                            <li key={tool.id}>
                              <Link
                                to={`/${tool.slug}`}
                                onClick={closeMenus}
                                className="group flex items-center gap-2 p-1.5 rounded-lg hover:bg-[#F7F3EB] transition-colors"
                              >
                                <div className="w-6 h-6 rounded bg-[#EFE6D5] text-[#1E3A8A] flex items-center justify-center shrink-0">
                                  <ToolIcon name={tool.icon} className="w-3.5 h-3.5" />
                                </div>
                                <span className="text-xs font-medium text-gray-700 group-hover:text-[#1D4ED8] truncate">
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

                <div className="mt-5 pt-3 border-t border-[#E6DFD3] flex items-center justify-between text-xs text-[#6B7280]">
                  <span>100% Client-Side Engine • Zero Upload Latency</span>
                  <Link to="/" onClick={closeMenus} className="text-[#1D4ED8] font-bold hover:underline flex items-center gap-1">
                    Browse All 12 Tools <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        </nav>

        {/* Right: Subtle "Ad-Free Pro (Soon)" Pill Button & Mobile Toggle */}
        <div className="flex items-center space-x-3">
          <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#EFE6D5] text-[#1E3A8A] border border-[#E6DFD3] shadow-2xs">
            <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8]" />
            <span>Ad-Free Pro</span>
            <span className="text-[10px] uppercase font-mono px-1 py-0.2 rounded bg-[#1D4ED8] text-white">Soon</span>
          </div>

          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="lg:hidden p-2 rounded-lg text-gray-700 hover:text-[#1D4ED8] hover:bg-[#F7F3EB]"
            aria-label="Toggle menu"
          >
            {isMobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {isMobileMenuOpen && (
        <div className="lg:hidden bg-white border-b border-[#E6DFD3] px-4 pt-3 pb-6 space-y-4 max-h-[80vh] overflow-y-auto">
          <div className="font-mono text-xs uppercase tracking-wider text-[#1D4ED8] font-bold">
            All PDF & Document Tools
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {TOOLS_REGISTRY.map((tool) => (
              <Link
                key={tool.id}
                to={`/${tool.slug}`}
                onClick={closeMenus}
                className="flex items-center gap-2.5 p-2 rounded-lg border border-[#E6DFD3] hover:border-[#1D4ED8] text-xs text-gray-900 transition-colors"
              >
                <ToolIcon name={tool.icon} className="w-4 h-4 text-[#1D4ED8]" />
                <span className="font-medium truncate">{tool.title}</span>
              </Link>
            ))}
          </div>

          <div className="pt-3 border-t border-[#E6DFD3] flex flex-col gap-2 text-xs text-gray-500">
            <Link to="/about" onClick={closeMenus} className="hover:text-[#1D4ED8]">About LeafPDF</Link>
            <Link to="/privacy-policy" onClick={closeMenus} className="hover:text-[#1D4ED8]">Privacy Policy</Link>
            <Link to="/terms" onClick={closeMenus} className="hover:text-[#1D4ED8]">Terms of Service</Link>
          </div>
        </div>
      )}
    </header>
  );
}
