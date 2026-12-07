import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Scale, Globe } from 'lucide-react';
import { APP_CONFIG } from '../config/appConfig';

function LegalShell({ breadcrumb, titlePrefix, titleAccent, subtitle, Icon, children }) {
  return (
    <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-14">
      <div className="p-6 sm:p-10 rounded-[18px] bg-[var(--s)] border border-[var(--line)] space-y-8 text-left">
        <div className="border-b border-[var(--line)] pb-6 space-y-3">
          <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--mu)] flex items-center gap-2">
            <Link to="/" className="hover:text-[var(--tx)] transition-colors duration-150">
              Home
            </Link>
            <span>/</span>
            <span className="text-[var(--tx)]">{breadcrumb}</span>
          </div>

          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-[12px] bg-[var(--s2)] text-[var(--acc)] flex items-center justify-center shrink-0">
              <Icon className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <div>
              <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-[var(--tx)] tracking-tight">
                {titlePrefix} <span className="text-[var(--acc)]">{titleAccent}</span>
              </h1>
              <p className="text-xs sm:text-sm text-[var(--mu)] mt-0.5">{subtitle}</p>
            </div>
          </div>
        </div>

        <div className="space-y-6 text-xs sm:text-sm text-[var(--mu)] leading-relaxed">
          {children}
        </div>
      </div>
    </div>
  );
}

export function PrivacyPolicy() {
  return (
    <LegalShell
      breadcrumb="Privacy Policy"
      titlePrefix="Privacy"
      titleAccent="Policy"
      subtitle="Effective Date: December 2026 • Client-first processing architecture"
      Icon={ShieldCheck}
    >
      <div className="p-5 rounded-[14px] bg-[var(--s2)] border border-[var(--line)] space-y-2">
        <h2 className="font-display font-bold text-sm text-[var(--tx)]">
          Document Privacy &amp; Zero AI Training
        </h2>
        <p>
          {APP_CONFIG.appName} processes 10 core PDF utilities (Merge, Split, Compress, Organize,
          Sign, Watermark, Protect/Unlock, Scan to PDF, JPG to PDF, and PDF to JPG) locally inside
          your browser memory. Server-assisted precision workflows (Word to PDF, PPT to PDF, PDF to Word, Direct
          PDF Edit) delete temporary files immediately upon completion and are never logged, shared,
          or used for AI training.
        </p>
      </div>

      <section className="space-y-1.5">
        <h2 className="font-display font-bold text-base text-[var(--tx)]">
          1. Information We Do Not Collect
        </h2>
        <p>
          We do not store uploaded documents, converted outputs, signatures, passwords, or form text
          in any persistent database. Closing the tab or starting over clears local object URLs.
        </p>
      </section>

      <section className="space-y-1.5">
        <h2 className="font-display font-bold text-base text-[var(--tx)]">
          2. Operational Metadata &amp; Advertising
        </h2>
        <p>
          Standard HTTP logs and optional ad partner cookies may be processed for uptime, abuse
          prevention, and keeping DOOM PDF free without account paywalls.
        </p>
      </section>

      <section className="space-y-1.5">
        <h2 className="font-display font-bold text-base text-[var(--tx)]">3. Contact</h2>
        <p>
          Questions regarding privacy can be sent to{' '}
          <span className="font-mono text-[var(--tx)]">{APP_CONFIG.links.contact}</span>.
        </p>
      </section>
    </LegalShell>
  );
}

export function TermsOfService() {
  return (
    <LegalShell
      breadcrumb="Terms & Conditions"
      titlePrefix="Terms &"
      titleAccent="Conditions"
      subtitle="Effective Date: December 2026 • Standard Usage Terms"
      Icon={Scale}
    >
      <section className="space-y-1.5">
        <h2 className="font-display font-bold text-base text-[var(--tx)]">
          1. Scope &amp; Acceptable Use
        </h2>
        <p>
          By using {APP_CONFIG.appName}, you confirm that you own or have permission to process any
          uploaded PDF, image, or document file, and agree not to abuse or reverse-engineer the
          service.
        </p>
      </section>

      <section className="space-y-1.5">
        <h2 className="font-display font-bold text-base text-[var(--tx)]">
          2. Ownership &amp; Backups
        </h2>
        <p>
          You retain 100% intellectual property ownership over all processed documents. Always keep a
          backup of critical original files prior to compression or redaction.
        </p>
      </section>

      <section className="space-y-1.5">
        <h2 className="font-display font-bold text-base text-[var(--tx)]">
          3. Disclaimer of Warranties
        </h2>
        <p>
          The tools are provided on an &ldquo;AS IS&rdquo; and &ldquo;AS AVAILABLE&rdquo; basis without
          warranties of any kind.
        </p>
      </section>
    </LegalShell>
  );
}

export function AboutPage() {
  return (
    <LegalShell
      breadcrumb="About"
      titlePrefix="About"
      titleAccent="DOOM PDF"
      subtitle="All 13 essential PDF workflows inside one clean, dark workspace."
      Icon={Globe}
    >
      <p>
        {APP_CONFIG.appName} is built around speed, legibility, and privacy: launch straight into any
        tool, process documents right on your device, customize output filenames before saving, and
        keep moving without dark-pattern upsells.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-4 rounded-[14px] bg-[var(--s2)] border border-[var(--line)] space-y-1">
          <span className="font-display font-bold text-sm text-[var(--tx)] block">
            Client-First Speed
          </span>
          <p className="text-xs">WebAssembly and Canvas rendering directly in your browser tab.</p>
        </div>
        <div className="p-4 rounded-[14px] bg-[var(--s2)] border border-[var(--line)] space-y-1">
          <span className="font-display font-bold text-sm text-[var(--tx)] block">
            Precision Engines
          </span>
          <p className="text-xs">Accurate Word conversions and native-font inline PDF text editing.</p>
        </div>
        <div className="p-4 rounded-[14px] bg-[var(--s2)] border border-[var(--line)] space-y-1">
          <span className="font-display font-bold text-sm text-[var(--tx)] block">
            Zero Clutter
          </span>
          <p className="text-xs">Every tool accessible on the very first screen.</p>
        </div>
      </div>
    </LegalShell>
  );
}
