import React from 'react';
import { Link } from 'react-router-dom';

const CURRENT_YEAR = 2026;

export default function Footer() {
  return (
    <footer className="mt-auto border-t border-[#232D29] bg-[#0B0E0D] py-10 text-[#9CA3AF]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6 pb-8 border-b border-[#232D29]">
          
          {/* Brand Logo & Description on the Left */}
          <div className="space-y-2 max-w-md">
            <Link to="/" className="flex items-center space-x-2.5 group">
              {/* Sharp Geometric D Shield Monogram */}
              <div className="w-8 h-8 rounded-lg bg-[#131816] border border-[#232D29] group-hover:border-[#10B981] flex items-center justify-center transition-colors">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path
                    d="M12 2.5L19.5 5.5V11.5C19.5 16.2 16.2 20.3 12 21.5C7.8 20.3 4.5 16.2 4.5 11.5V5.5L12 2.5Z"
                    fill="#0B0E0D"
                    stroke="#10B981"
                    strokeWidth="1.25"
                  />
                  <path
                    d="M8.5 7H12C14.3 7 16 8.7 16 11C16 13.3 14.3 15 12 15H8.5V7Z"
                    stroke="#FFFFFF"
                    strokeWidth="1.75"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M10.5 9.2H12C13 9.2 13.8 9.9 13.8 11C13.8 12.1 13 12.8 12 12.8H10.5V9.2Z"
                    fill="#10B981"
                  />
                </svg>
              </div>
              <span className="font-doomsday font-black text-lg tracking-wider text-[#F9FAFB] group-hover:text-[#10B981] transition-colors">
                DOOM <span className="text-[#10B981]">PDF</span>
              </span>
            </Link>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              Your Private PDF & Document Fortress. 100% client-side WebAssembly execution running strictly in your browser with zero server uploads.
            </p>
          </div>

          {/* Clean Tool & Legal Links on the Right */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium">
            <Link to="/merge-pdf" className="text-[#9CA3AF] hover:text-[#10B981] transition-colors">
              Merge PDF
            </Link>
            <Link to="/split-pdf" className="text-[#9CA3AF] hover:text-[#10B981] transition-colors">
              Split PDF
            </Link>
            <Link to="/compress-pdf" className="text-[#9CA3AF] hover:text-[#10B981] transition-colors">
              Compress PDF
            </Link>
            <Link to="/pdf-to-word" className="text-[#9CA3AF] hover:text-[#10B981] transition-colors">
              PDF to Word
            </Link>
            <Link to="/word-to-pdf" className="text-[#9CA3AF] hover:text-[#10B981] transition-colors">
              Word to PDF
            </Link>
            <span className="text-[#232D29] hidden sm:inline">|</span>
            <Link to="/privacy-policy" className="text-[#D1D5DB] hover:text-[#10B981] font-semibold transition-colors">
              Privacy Policy
            </Link>
            <Link to="/terms" className="text-[#D1D5DB] hover:text-[#10B981] font-semibold transition-colors">
              Terms & Conditions
            </Link>
            <Link to="/about" className="text-[#9CA3AF] hover:text-[#10B981] transition-colors">
              About
            </Link>
          </div>

        </div>

        {/* Bottom Copyright Row */}
        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between text-xs text-[#6B7280] gap-2">
          <p>© {CURRENT_YEAR} DOOM PDF. All rights reserved. Sovereign Privacy & Zero Retention.</p>
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
            <span className="text-[11px] font-mono text-[#9CA3AF]">10 Browser-Native Tools • 3 Zero-Retention Server Tools</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
