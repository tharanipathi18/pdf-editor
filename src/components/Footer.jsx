import React from 'react';
import { Link } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { TOOLS_REGISTRY } from '../config/toolsRegistry';

const CURRENT_YEAR = 2026;

export default function Footer() {
  return (
    <footer className="mt-auto border-t border-[#232D29] bg-[#131816] text-[#9CA3AF]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12">
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-8">
          
          {/* Brand Wordmark & Summary */}
          <div className="col-span-2 space-y-3">
            <Link to="/" className="flex items-center space-x-2.5">
              <div className="w-7 h-7 rounded-lg bg-[#0B0E0D] border border-[#232D29] flex items-center justify-center text-[#10B981]">
                <Shield className="w-3.5 h-3.5 fill-[#10B981]/20 stroke-[2.2]" />
              </div>
              <span className="font-extrabold text-base tracking-tight text-[#F9FAFB]">
                DOOM <span className="text-[#10B981]">PDF</span>
              </span>
            </Link>
            <p className="text-xs text-[#9CA3AF] leading-relaxed max-w-sm">
              Your Private PDF & Document Fortress. 100% client-side WebAssembly execution running strictly in your browser with zero server uploads.
            </p>
            <div className="flex items-center gap-2 pt-1 text-[11px] text-[#9CA3AF] font-mono">
              <span className="w-2 h-2 rounded-full bg-[#10B981] shadow-xs shadow-emerald-500/50" />
              <span>13 Client Engines Active</span>
            </div>
          </div>

          {/* Group 1: Organize & Optimize */}
          <div className="space-y-2.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#10B981] font-bold block">
              Organize
            </span>
            <ul className="space-y-2 text-xs">
              {TOOLS_REGISTRY.filter((t) => t.category === "Organize" || t.category === "Optimize").map((tool) => (
                <li key={tool.id}>
                  <Link to={`/${tool.slug}`} className="hover:text-[#10B981] transition-colors">
                    {tool.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Group 2: Edit & Sign */}
          <div className="space-y-2.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#10B981] font-bold block">
              Edit & Sign
            </span>
            <ul className="space-y-2 text-xs">
              {TOOLS_REGISTRY.filter((t) => t.category === "Edit & Sign").map((tool) => (
                <li key={tool.id}>
                  <Link to={`/${tool.slug}`} className="hover:text-[#10B981] transition-colors">
                    {tool.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Group 3: Convert & Security */}
          <div className="space-y-2.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#10B981] font-bold block">
              Convert & Security
            </span>
            <ul className="space-y-2 text-xs">
              {TOOLS_REGISTRY.filter((t) => t.category === "Convert" || t.category === "Security").map((tool) => (
                <li key={tool.id}>
                  <Link to={`/${tool.slug}`} className="hover:text-[#10B981] transition-colors">
                    {tool.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Group 4: Legal */}
          <div className="space-y-2.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[#10B981] font-bold block">
              Legal
            </span>
            <ul className="space-y-2 text-xs">
              <li>
                <Link to="/about" className="hover:text-[#10B981] transition-colors">
                  About DOOM PDF
                </Link>
              </li>
              <li>
                <Link to="/privacy-policy" className="hover:text-[#10B981] transition-colors font-semibold text-[#F9FAFB]">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="hover:text-[#10B981] transition-colors">
                  Terms of Service
                </Link>
              </li>
            </ul>
          </div>

        </div>

        <div className="mt-12 pt-6 border-t border-[#232D29] flex flex-col sm:flex-row items-center justify-between text-xs text-[#9CA3AF] gap-4">
          <p>© {CURRENT_YEAR} DOOM PDF — Sovereign Client-Side Document Suite. Zero server uploads.</p>
          <div className="flex items-center space-x-6">
            <Link to="/privacy-policy" className="hover:text-[#10B981]">Privacy</Link>
            <Link to="/terms" className="hover:text-[#10B981]">Terms</Link>
            <Link to="/about" className="hover:text-[#10B981]">About</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
