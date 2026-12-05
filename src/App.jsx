import React, { useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar';
import MobileBottomNav from './components/MobileBottomNav';
import Footer from './components/Footer';
import RouteTransition from './components/common/RouteTransition';
import ScrollToTop from './components/common/ScrollToTop';
import Home from './pages/Home';
import AllTools from './pages/AllTools';
import DynamicToolPage from './pages/DynamicToolPage';
import { PrivacyPolicy, TermsOfService, AboutPage } from './pages/LegalPages';
import { wakePrecisionServer } from './services/serverApi';

function AppShell() {
  const location = useLocation();
  const [activePdfFile, setActivePdfFile] = useState(null);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--tx)] overflow-x-hidden">
      <RouteTransition />
      <Navbar />

      <main className="flex-1 flex flex-col min-w-0 pt-16 pb-[calc(58px+env(safe-area-inset-bottom))] min-[960px]:pb-0">
        <Routes location={location}>
          <Route path="/" element={<Home />} />
          <Route path="/all-tools" element={<AllTools />} />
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
  useEffect(() => {
    wakePrecisionServer();
  }, []);

  return (
    <Router>
      <ScrollToTop />
      <AppShell />
    </Router>
  );
}
