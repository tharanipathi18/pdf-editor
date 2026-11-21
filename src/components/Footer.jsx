import React from 'react';
import { Link } from 'react-router-dom';
import { TOOLS_REGISTRY } from '../config/toolsRegistry';

const CURRENT_YEAR = 2026;

export default function Footer() {
  return (
    <footer className="mt-auto border-t border-[#E6DFD3] bg-white text-[#4B5563]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12">
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-8">
          
          {/* Brand Wordmark & Summary */}
          <div className="col-span-2 space-y-3">
            <Link to="/" className="flex items-center space-x-2">
              <div className="w-7 h-7 rounded-lg bg-[#1D4ED8] flex items-center justify-center text-white font-black text-xs">
                L
              </div>
              <span className="font-extrabold text-base tracking-tight text-[#111827]">
                Leaf<span className="text-[#1D4ED8]">PDF</span>
              </span>
            </Link>
            <p className="text-xs text-[#4B5563] leading-relaxed max-w-sm">
              Your Private PDF Studio. All-in-one client-side PDF utility running directly in your browser with zero server uploads.
            </p>
            <div className="flex items-center gap-2 pt-1 text-[11px] text-[#6B7280] font-mono">
              <span className="w-2 h-2 rounded-full bg-[#1D4ED8]" />
              <span>13 Client Engines Active</span>
            </div>
          </div>

          {/* Group 1: Organize & Optimize */}
          <div className="space-y-2.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#1D4ED8] font-bold block">
              Organize
            </span>
            <ul className="space-y-2 text-xs">
              {TOOLS_REGISTRY.filter((t) => t.category === "Organize" || t.category === "Optimize").map((tool) => (
                <li key={tool.id}>
                  <Link to={`/${tool.slug}`} className="hover:text-[#1D4ED8] transition-colors">
                    {tool.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Group 2: Edit & Sign */}
          <div className="space-y-2.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#1D4ED8] font-bold block">
              Edit & Sign
            </span>
            <ul className="space-y-2 text-xs">
              {TOOLS_REGISTRY.filter((t) => t.category === "Edit & Sign").map((tool) => (
                <li key={tool.id}>
                  <Link to={`/${tool.slug}`} className="hover:text-[#1D4ED8] transition-colors">
                    {tool.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Group 3: Convert & Security */}
          <div className="space-y-2.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#1D4ED8] font-bold block">
              Convert & Security
            </span>
            <ul className="space-y-2 text-xs">
              {TOOLS_REGISTRY.filter((t) => t.category === "Convert" || t.category === "Security").map((tool) => (
                <li key={tool.id}>
                  <Link to={`/${tool.slug}`} className="hover:text-[#1D4ED8] transition-colors">
                    {tool.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Group 4: Legal */}
          <div className="space-y-2.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#1D4ED8] font-bold block">
              Legal
            </span>
            <ul className="space-y-2 text-xs">
              <li>
                <Link to="/about" className="hover:text-[#1D4ED8] transition-colors">
                  About LeafPDF
                </Link>
              </li>
              <li>
                <Link to="/privacy-policy" className="hover:text-[#1D4ED8] transition-colors font-semibold text-[#111827]">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="hover:text-[#1D4ED8] transition-colors">
                  Terms of Service
                </Link>
              </li>
            </ul>
          </div>

        </div>

        <div className="mt-12 pt-6 border-t border-[#E6DFD3] flex flex-col sm:flex-row items-center justify-between text-xs text-[#6B7280] gap-4">
          <p>© {CURRENT_YEAR} — Your Private PDF Studio. Zero server uploads.</p>
          <div className="flex items-center space-x-6">
            <Link to="/privacy-policy" className="hover:text-[#1D4ED8]">Privacy</Link>
            <Link to="/terms" className="hover:text-[#1D4ED8]">Terms</Link>
            <Link to="/about" className="hover:text-[#1D4ED8]">About</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
