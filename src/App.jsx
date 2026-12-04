import React, { useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import ScrollToTop from './components/common/ScrollToTop';
import Home from './pages/Home';
import DynamicToolPage from './pages/DynamicToolPage';
import { PrivacyPolicy, TermsOfService, AboutPage } from './pages/LegalPages';
import { getToolBySlug } from './config/toolsRegistry';
import { wakePrecisionServer } from './services/serverApi';

function AppShell() {
  const location = useLocation();
  const slug = location.pathname.replace(/^\/+|\/+$/g, '');
  const isToolWorkspace = Boolean(slug && getToolBySlug(slug));
  const [activePdfFile, setActivePdfFile] = useState(null);

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0E0D] text-[#F9FAFB] selection:bg-[#10B981] selection:text-[#050807] overflow-x-hidden">
      {!isToolWorkspace && <Navbar />}

      <main className="flex-1 flex flex-col min-w-0">
        <Routes location={location}>
          <Route path="/" element={<Home />} />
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

      {!isToolWorkspace && <Footer />}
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
