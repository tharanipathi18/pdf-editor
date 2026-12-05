import React from 'react';
import { Link } from 'react-router-dom';
import BrandLogo from './common/BrandLogo';

const CURRENT_YEAR = 2026;

export default function Footer() {
  return (
    <footer className="mt-auto border-t border-[var(--line)] bg-[var(--bg)] py-8 text-[var(--mu)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col gap-6">
        <div className="flex flex-col min-[760px]:flex-row items-start min-[760px]:items-center justify-between gap-5">
          <Link to="/" aria-label="DOOM PDF Home" className="shrink-0">
            <BrandLogo />
          </Link>

          <nav aria-label="Footer Links" className="flex flex-wrap items-center gap-x-6 gap-y-2.5 text-xs font-medium">
            <Link to="/merge-pdf" className="hover:text-[var(--tx)] transition-colors duration-150">
              Merge PDF
            </Link>
            <Link to="/split-pdf" className="hover:text-[var(--tx)] transition-colors duration-150">
              Split PDF
            </Link>
            <Link to="/compress-pdf" className="hover:text-[var(--tx)] transition-colors duration-150">
              Compress PDF
            </Link>
            <Link to="/privacy" className="hover:text-[var(--tx)] transition-colors duration-150">
              Privacy Policy
            </Link>
            <Link to="/terms" className="hover:text-[var(--tx)] transition-colors duration-150">
              Terms &amp; Conditions
            </Link>
            <Link to="/about" className="hover:text-[var(--tx)] transition-colors duration-150">
              About
            </Link>
          </nav>
        </div>

        <div className="pt-5 border-t border-[var(--line)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs">
          <p>© {CURRENT_YEAR} DOOM PDF. All rights reserved.</p>
          <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--mu)]">
            DOOM PDF STUDIO
          </span>
        </div>
      </div>
    </footer>
  );
}
