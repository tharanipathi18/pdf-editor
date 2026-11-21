import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import ScrollToTop from './components/common/ScrollToTop';
import DoomsdayDomeBackground from './components/common/DoomsdayDomeBackground';
import Home from './pages/Home';
import DynamicToolPage from './pages/DynamicToolPage';
import { PrivacyPolicy, TermsOfService, AboutPage } from './pages/LegalPages';

function AnimatedRoutes() {
  const location = useLocation();

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="flex-1 flex flex-col"
      >
        <Routes location={location}>
          <Route path="/" element={<Home />} />
          
          {/* Legal Pages for AdSense Compliance */}
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route path="/terms" element={<TermsOfService />} />
          <Route path="/about" element={<AboutPage />} />

          {/* Dynamic Tool Workspace Route (handles all 12 tools) */}
          <Route path="/:slug" element={<DynamicToolPage />} />

          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

export default function App() {
  return (
    <Router>
      <ScrollToTop />
      <div className="min-h-screen flex flex-col bg-[#0B0E0D] text-[#F9FAFB] selection:bg-[#10B981] selection:text-[#050807] relative">
        {/* Minimal Latverian Forcefield Dome Background & Particles */}
        <DoomsdayDomeBackground />

        {/* Sticky Navbar */}
        <Navbar />

        {/* Dynamic Route Content with Smooth Transition */}
        <main className="flex-1 flex flex-col">
          <AnimatedRoutes />
        </main>

        {/* Minimal Swiss Footer */}
        <Footer />
      </div>
    </Router>
  );
}
