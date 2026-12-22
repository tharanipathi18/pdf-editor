import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Sun, Moon } from 'lucide-react';
import BrandLogo from './common/BrandLogo';

const DESKTOP_LINKS = [
  { label: 'Merge PDF', to: '/merge-pdf' },
  { label: 'Split PDF', to: '/split-pdf' },
  { label: 'Compress PDF', to: '/compress-pdf' },
  { label: 'Edit PDF', to: '/edit-pdf' },
];

const THEME_STORAGE_KEY = 'doom-pdf-theme';

function readInitialTheme() {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

export default function Navbar() {
  const { pathname } = useLocation();
  const [theme, setTheme] = useState(readInitialTheme);

  const handleToggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
    // Intentional localStorage use: persists only the user's UI theme ('dark' | 'light')
    // so index.html can restore data-theme before first paint and avoid a flash. No PII/file data.
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      // Ignore storage access errors
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', nextTheme === 'light' ? '#f5efe6' : '#0a0a0a');
    }
  };

  const isDark = theme === 'dark';

  return (
    <header
      style={{ backgroundColor: 'var(--header-bg)' }}
      className="fixed top-0 inset-x-0 z-50 h-16 backdrop-blur-md border-b border-[var(--border-subtle)]"
    >
      <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
        <Link
          to="/"
          aria-label="DOOM PDF Home"
          className="shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--accent-red)] rounded-[10px]"
        >
          <BrandLogo />
        </Link>

        {/* Mobile header compact theme toggle */}
        <div className="min-[960px]:hidden flex items-center">
          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Switch to Light (Beige) theme' : 'Switch to Dark theme'}
            className="w-9 h-9 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-red)] flex items-center justify-center transition-colors duration-150 cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4 text-[var(--accent-red)]" /> : <Moon className="w-4 h-4 text-[var(--accent-red)]" />}
          </button>
        </div>

        {/* Desktop navigation + theme toggle */}
        <nav aria-label="Primary Navigation" className="hidden min-[960px]:flex items-center gap-1.5">
          {DESKTOP_LINKS.map((item) => {
            const active = pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`px-3.5 py-2 rounded-[14px] text-sm font-medium transition-colors duration-150 ${
                  active
                    ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                {item.label}
              </Link>
            );
          })}

          <Link
            to="/all-tools"
            className="ml-2 px-4 py-2 rounded-[14px] text-sm font-semibold bg-[var(--accent-red)] hover:bg-[var(--accent-red-hover)] text-[var(--accent-text)] transition-colors duration-150 active:scale-[0.97]"
          >
            All tools
          </Link>

          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Switch to Light (Beige) theme' : 'Switch to Dark theme'}
            className="ml-1 w-9 h-9 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-red)] flex items-center justify-center transition-colors duration-150 cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4 text-[var(--accent-red)]" /> : <Moon className="w-4 h-4 text-[var(--accent-red)]" />}
          </button>
        </nav>
      </div>
    </header>
  );
}
