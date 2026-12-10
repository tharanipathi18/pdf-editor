import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CATEGORIES, getToolsByCategory } from '../config/toolsRegistry';
import ToolCard from '../components/common/ToolCard';
import {
  getAdminAuthState,
  getCachedSiteConfig,
  isToolDisabled,
  subscribeAdminAuth,
  subscribeSiteConfig,
  verifyAdminSession,
} from '../lib/adminService';

export default function AllTools() {
  const [siteConfig, setSiteConfig] = useState(() => getCachedSiteConfig());
  const [isAdmin, setIsAdmin] = useState(() => getAdminAuthState().isAdmin);

  useEffect(() => {
    const unsubConfig = subscribeSiteConfig(setSiteConfig);
    const unsubAdmin = subscribeAdminAuth((authState) => setIsAdmin(Boolean(authState.isAdmin)));
    verifyAdminSession().catch(() => {});
    return () => {
      unsubConfig();
      unsubAdmin();
    };
  }, []);

  const groupedCategories = CATEGORIES.filter((cat) => cat !== 'All');

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-14 space-y-10">
      <div className="space-y-2">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--mu)] flex items-center gap-2">
          <Link to="/" className="hover:text-[var(--tx)] transition-colors duration-150">
            Home
          </Link>
          <span>/</span>
          <span className="text-[var(--tx)]">All tools</span>
        </div>
        <h1 className="font-display font-extrabold text-3xl sm:text-4xl uppercase tracking-tight text-[var(--tx)]">
          All PDF <span className="text-[var(--acc)]">tools</span>
        </h1>
        <p className="text-sm text-[var(--mu)]">
          Every workflow organized by category — pick any tool to get started.
        </p>
      </div>

      <div className="space-y-10">
        {groupedCategories.map((category) => {
          const categoryTools = getToolsByCategory(category);
          return (
            <section key={category} className="space-y-4">
              <div className="flex items-baseline justify-between pb-3 border-b border-[var(--line)]">
                <h2 className="font-display font-bold text-xl text-[var(--tx)]">{category}</h2>
                <span className="font-mono text-xs uppercase tracking-wider text-[var(--mu)]">
                  {categoryTools.length} {categoryTools.length === 1 ? 'tool' : 'tools'}
                </span>
              </div>

              <div className="grid grid-cols-2 min-[760px]:grid-cols-3 min-[960px]:grid-cols-4 gap-3 sm:gap-4">
                {categoryTools.map((tool, index) => (
                  <ToolCard
                    key={tool.id}
                    tool={tool}
                    index={index}
                    isDisabled={isToolDisabled(tool.slug, siteConfig)}
                    isAdmin={isAdmin}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
