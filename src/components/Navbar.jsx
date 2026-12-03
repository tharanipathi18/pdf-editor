import React, { useState, useRef, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, Menu, X, ArrowUpRight, ShieldCheck } from 'lucide-react';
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
    <header className="sticky top-0 z-50 w-full bg-[#131816] border-b border-[#232D29]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-4">
        {/* Left: DOOM PDF Brand Wordmark */}
        <Link to="/" onClick={closeMenus} className="flex items-center gap-2.5 group shrink-0">
          <div className="w-8 h-8 md:w-9 md:h-9 rounded-xl bg-[#0B0E0D] border border-[#232D29] group-hover:border-[#10B981] flex items-center justify-center transition-colors duration-150">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="w-5 h-5"
            >
              <path
                d="M12 2.5L19.5 5.5V11.5C19.5 16.2 16.2 20.3 12 21.5C7.8 20.3 4.5 16.2 4.5 11.5V5.5L12 2.5Z"
                fill="#0B0E0D"
                stroke="#10B981"
                strokeWidth="1.4"
              />
              <path
                d="M8.5 7H12C14.3 7 16 8.7 16 11C16 13.3 14.3 15 12 15H8.5V7Z"
                stroke="#F9FAFB"
                strokeWidth="1.75"
                strokeLinejoin="round"
              />
              <path
                d="M10.5 9.2H12C13 9.2 13.8 9.9 13.8 11C13.8 12.1 13 12.8 12 12.8H10.5V9.2Z"
                fill="#10B981"
              />
            </svg>
          </div>

          <span className="nav-brand-title text-base sm:text-lg tracking-wider">
            DOOM <span className="text-[#10B981]">PDF</span>
          </span>
        </Link>

        {/* Center: Clean Navigation Links */}
        <nav className="hidden lg:flex items-center gap-1">
          <Link
            to="/merge-pdf"
            onClick={closeMenus}
            className={`px-3 py-2 text-[11px] font-brand font-bold tracking-wider uppercase rounded-lg transition-colors duration-150 ${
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
            className={`px-3 py-2 text-[11px] font-brand font-bold tracking-wider uppercase rounded-lg transition-colors duration-150 ${
              isActive('/split-pdf')
                ? 'text-[#10B981] bg-[#1C2421] border border-[#232D29]'
                : 'text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421]'
            }`}
          >
            SPLIT PDF
          </Link>

          <Link
            to="/edit-pdf"
            onClick={closeMenus}
            className={`px-3 py-2 text-[11px] font-brand font-bold tracking-wider uppercase rounded-lg transition-colors duration-150 ${
              isActive('/edit-pdf')
                ? 'text-[#10B981] bg-[#1C2421] border border-[#232D29]'
                : 'text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421]'
            }`}
          >
            EDIT PDF
          </Link>

          {/* CONVERT PDF Dropdown */}
          <div className="relative" ref={convertMenuRef}>
            <button
              type="button"
              onClick={() => {
                setIsConvertMenuOpen(!isConvertMenuOpen);
                setIsMegaMenuOpen(false);
              }}
              className={`flex items-center gap-1 px-3 py-2 text-[11px] font-brand font-bold tracking-wider uppercase rounded-lg transition-colors duration-150 cursor-pointer ${
                isConvertActive || isConvertMenuOpen
                  ? 'text-[#10B981] bg-[#1C2421] border border-[#232D29]'
                  : 'text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421]'
              }`}
            >
              <span>CONVERT PDF</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-150 ${isConvertMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {isConvertMenuOpen && (
              <div className="absolute left-0 mt-2 w-64 bg-[#131816] border border-[#232D29] rounded-xl shadow-lg p-2 z-50">
                {CONVERT_TOOLS.map((item) => (
                  <Link
                    key={item.slug}
                    to={`/${item.slug}`}
                    onClick={closeMenus}
                    className="flex flex-col p-2.5 rounded-lg hover:bg-[#1C2421] transition-colors duration-150 group"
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

          {/* ALL PDF TOOLS Mega-Dropdown */}
          <div className="relative" ref={megaMenuRef}>
            <button
              type="button"
              onClick={() => {
                setIsMegaMenuOpen(!isMegaMenuOpen);
                setIsConvertMenuOpen(false);
              }}
              className={`flex items-center gap-1 px-3 py-2 text-[11px] font-brand font-bold tracking-wider uppercase rounded-lg transition-colors duration-150 cursor-pointer ${
                isMegaMenuOpen
                  ? 'text-[#10B981] bg-[#1C2421] border border-[#232D29]'
                  : 'text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421]'
              }`}
            >
              <span>ALL TOOLS</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-150 ${isMegaMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {isMegaMenuOpen && (
              <div className="absolute -left-24 mt-2 w-[740px] bg-[#131816] border border-[#232D29] rounded-2xl shadow-lg p-6 z-50">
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
                                className="group flex items-center gap-2 p-1.5 rounded-lg hover:bg-[#1C2421] transition-colors duration-150"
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
                  <span>100% Private Workspace • Zero Retention</span>
                  <Link to="/" onClick={closeMenus} className="text-[#10B981] font-bold hover:underline flex items-center gap-1">
                    Browse All 13 Tools <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        </nav>

        {/* Right: Privacy Pill & Mobile Drawer Toggle */}
        <div className="flex items-center gap-2.5">
          <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#1C2421] text-[#34D399] border border-[#232D29]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#10B981]" />
            <span>Zero Retention</span>
          </div>

          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="lg:hidden min-h-[44px] min-w-[44px] p-2 rounded-lg text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421] border border-[#232D29] flex items-center justify-center cursor-pointer"
            aria-label="Toggle menu"
          >
            {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {isMobileMenuOpen && (
        <div className="lg:hidden bg-[#131816] border-b border-[#232D29] px-4 pt-3 pb-6 space-y-4 max-h-[80vh] overflow-y-auto">
          <div className="font-mono text-xs uppercase tracking-wider text-[#10B981] font-bold">
            All DOOM PDF Tools
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {TOOLS_REGISTRY.map((tool) => (
              <Link
                key={tool.id}
                to={`/${tool.slug}`}
                onClick={closeMenus}
                className="min-h-[44px] flex items-center gap-2.5 px-3 py-2 rounded-lg border border-[#232D29] bg-[#0B0E0D] hover:border-[#10B981] text-xs text-[#F9FAFB] transition-colors duration-150"
              >
                <ToolIcon name={tool.icon} className="w-4 h-4 text-[#10B981] shrink-0" />
                <span className="font-medium truncate">{tool.title}</span>
              </Link>
            ))}
          </div>

          <div className="pt-3 border-t border-[#232D29] flex flex-wrap gap-4 text-xs text-[#9CA3AF]">
            <Link to="/about" onClick={closeMenus} className="py-1.5 hover:text-[#10B981]">About DOOM PDF</Link>
            <Link to="/privacy-policy" onClick={closeMenus} className="py-1.5 hover:text-[#10B981]">Privacy Policy</Link>
            <Link to="/terms" onClick={closeMenus} className="py-1.5 hover:text-[#10B981]">Terms of Service</Link>
          </div>
        </div>
      )}
    </header>
  );
}
