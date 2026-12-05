import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, LayoutGrid } from 'lucide-react';

export default function MobileBottomNav() {
  const { pathname } = useLocation();
  const isAllTools = pathname === '/all-tools';
  const isHome = pathname === '/';
  const activeIndex = isAllTools ? 1 : 0;

  return (
    <nav
      aria-label="Mobile Navigation"
      style={{ backgroundColor: 'var(--header-bg)' }}
      className="min-[960px]:hidden fixed bottom-0 inset-x-0 z-50 backdrop-blur-md border-t border-[var(--border-subtle)] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="relative grid grid-cols-2 h-14">
        <span
          aria-hidden="true"
          style={{
            transform: `translateX(${activeIndex * 100}%)`,
            opacity: isHome || isAllTools ? 1 : 0.35,
          }}
          className="bottom-nav-indicator pointer-events-none absolute top-0 left-0 w-1/2 h-[2px] bg-[var(--acc)]"
        />

        <Link
          to="/"
          className={`flex items-center justify-center gap-2 text-xs font-semibold transition-colors duration-150 ${
            isHome ? 'text-[var(--tx)]' : 'text-[var(--mu)] hover:text-[var(--tx)]'
          }`}
        >
          <Home className="w-4 h-4" strokeWidth={1.75} />
          <span>Home</span>
        </Link>

        <Link
          to="/all-tools"
          className={`flex items-center justify-center gap-2 text-xs font-semibold transition-colors duration-150 ${
            isAllTools ? 'text-[var(--tx)]' : 'text-[var(--mu)] hover:text-[var(--tx)]'
          }`}
        >
          <LayoutGrid className="w-4 h-4" strokeWidth={1.75} />
          <span>All tools</span>
        </Link>
      </div>
    </nav>
  );
}
