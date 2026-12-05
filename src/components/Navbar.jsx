import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import BrandLogo from './common/BrandLogo';

const DESKTOP_LINKS = [
  { label: 'Merge PDF', to: '/merge-pdf' },
  { label: 'Split PDF', to: '/split-pdf' },
  { label: 'Compress PDF', to: '/compress-pdf' },
  { label: 'Edit PDF', to: '/edit-pdf' },
];

export default function Navbar() {
  const { pathname } = useLocation();

  return (
    <header className="fixed top-0 inset-x-0 z-50 h-16 bg-[#0B0B0C]/85 backdrop-blur-md border-b border-[var(--line)]">
      <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
        <Link to="/" aria-label="DOOM PDF Home" className="shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--acc)] rounded-[10px]">
          <BrandLogo />
        </Link>

        <nav aria-label="Primary Navigation" className="hidden min-[960px]:flex items-center gap-1.5">
          {DESKTOP_LINKS.map((item) => {
            const active = pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`px-3.5 py-2 rounded-[14px] text-sm font-medium transition-colors duration-150 ${
                  active
                    ? 'bg-[var(--s2)] text-[var(--tx)]'
                    : 'text-[var(--mu)] hover:text-[var(--tx)] hover:bg-[var(--s)]'
                }`}
              >
                {item.label}
              </Link>
            );
          })}

          <Link
            to="/all-tools"
            className="ml-2 px-4 py-2 rounded-[14px] text-sm font-semibold bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] transition-colors duration-150 active:scale-[0.97]"
          >
            All tools
          </Link>
        </nav>
      </div>
    </header>
  );
}
