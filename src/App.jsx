import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar';
import MobileBottomNav from './components/MobileBottomNav';
import Footer from './components/Footer';
import RouteTransition from './components/common/RouteTransition';
import MaintenanceScreen from './components/common/MaintenanceScreen';
import ScrollToTop from './components/common/ScrollToTop';
import Home from './pages/Home';
import AllTools from './pages/AllTools';
import AdminPanel from './pages/AdminPanel';
import DynamicToolPage from './pages/DynamicToolPage';
import { PrivacyPolicy, TermsOfService, AboutPage } from './pages/LegalPages';
import { wakePrecisionServer } from './services/serverApi';
import {
  getAdSlots,
  getCachedSiteConfig,
  getSiteConfig,
  subscribeSiteConfig,
  trackEvent,
} from './lib/adminService';

function AppShell() {
  const location = useLocation();
  const [activePdfFile, setActivePdfFile] = useState(null);
  const [siteConfig, setSiteConfig] = useState(() => getCachedSiteConfig());
  const lastTrackedPathRef = useRef('');

  const refreshSiteConfig = useCallback(async () => {
    try {
      const cfg = await getSiteConfig();
      setSiteConfig(cfg);
      return cfg;
    } catch {
      const fallback = getCachedSiteConfig();
      setSiteConfig(fallback);
      return fallback;
    }
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeSiteConfig((nextCfg) => {
      setSiteConfig(nextCfg);
    });

    (async () => {
      await Promise.allSettled([refreshSiteConfig(), getAdSlots()]);
      wakePrecisionServer();
    })();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshSiteConfig();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubscribe();
    };
  }, [refreshSiteConfig]);

  useEffect(() => {
    if (location.pathname === '/admin') return;
    if (lastTrackedPathRef.current === location.pathname) return;
    lastTrackedPathRef.current = location.pathname;
    trackEvent({
      event_type: 'page_view',
      page_path: location.pathname,
    });
  }, [location.pathname]);

  if (siteConfig?.maintenance_mode && location.pathname !== '/admin') {
    return (
      <MaintenanceScreen
        message={siteConfig.maintenance_message}
        onRetry={refreshSiteConfig}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--tx)] overflow-x-hidden">
      <RouteTransition />
      <Navbar />

      <main className="flex-1 flex flex-col min-w-0 pt-16 pb-[calc(58px+env(safe-area-inset-bottom))] min-[960px]:pb-0">
        <Routes location={location}>
          <Route path="/" element={<Home />} />
          <Route path="/all-tools" element={<AllTools />} />
          <Route path="/admin" element={<AdminPanel />} />
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route path="/terms" element={<TermsOfService />} />
          <Route path="/about" element={<AboutPage />} />
          <Route
            path="/:slug"
            element={
              <DynamicToolPage
                activePdfFile={activePdfFile}
                onActivePdfChange={setActivePdfFile}
              />
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      <div className="pb-[calc(58px+env(safe-area-inset-bottom))] min-[960px]:pb-0">
        <Footer />
      </div>

      <MobileBottomNav />
    </div>
  );
}

export default function App() {
  return (
    <Router>
      <ScrollToTop />
      <AppShell />
    </Router>
  );
}
