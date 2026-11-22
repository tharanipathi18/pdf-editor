import React from 'react';
import { ShieldCheck, Globe, Cpu, Scale } from 'lucide-react';
import { APP_CONFIG } from '../config/appConfig';

/**
 * 10-Section Comprehensive Privacy Policy with Zero AI Training Guarantee
 */
export function PrivacyPolicy() {
  return (
    <div className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-12">
      <div className="p-8 sm:p-12 rounded-3xl bg-white border border-[#E6DFD3] space-y-8 text-left shadow-xs">
        
        {/* Header */}
        <div className="border-b border-[#E6DFD3] pb-6 space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#EFE6D5] text-[#1E3A8A] border border-[#E6DFD3]">
            <ShieldCheck className="w-4 h-4 text-[#1D4ED8]" />
            <span>100% Client-Side Private Architecture</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-[#111827] tracking-tight">
            Privacy Policy
          </h1>
          <p className="text-xs sm:text-sm text-[#6B7280]">
            Effective Date: November 18, 2026 • Fully Compliant with GDPR, CCPA & Google AdSense
          </p>
        </div>

        {/* Core Guarantee Callout */}
        <div className="p-6 rounded-2xl bg-[#131816] border border-[#232D29] space-y-2.5">
          <div className="flex items-center gap-2 text-[#10B981]">
            <Cpu className="w-5 h-5 text-[#10B981]" />
            <span className="text-sm font-black uppercase tracking-wider">
              Hybrid Sovereign Privacy & Zero AI Training Guarantee
            </span>
          </div>
          <div className="text-xs sm:text-sm text-[#D1D5DB] leading-relaxed space-y-2">
            <p>
              At {APP_CONFIG.appName}, our foundational principle is strict data autonomy and zero retention:
            </p>
            <p>
              • <strong>10 Client-Side Tools:</strong> Merge, Split, Compress, Organize, Rotate, Sign, Watermark, Protect/Unlock, Scan to PDF, and JPG/PDF conversion execute 100% locally inside your web browser sandbox. Zero bytes leave your device.
            </p>
            <p>
              • <strong>3 Precision Tools:</strong> Word → PDF, PDF → Word, and the Direct PDF Text Editor connect over TLS/HTTPS to our dedicated conversion engine. Files exist only for the duration of the request, are deleted immediately afterwards, and any leftover temp directory is purged within 3 minutes. Files are never stored, logged, shared, or used for machine learning or AI training.
            </p>
            <p>
              • <strong>Automatic In-Browser Fallback:</strong> If the processing server is unreachable, times out, or encounters an error, the application automatically falls back to in-browser processing so your workflow continues uninterrupted and no files leave your device.
            </p>
          </div>
        </div>

        {/* 10-Section Legal Body */}
        <div className="space-y-7 text-xs sm:text-sm text-[#4B5563] leading-relaxed">
          
          {/* Section 1 */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <span className="text-[#1D4ED8] font-mono">1.</span> Purpose of this Privacy Policy
            </h2>
            <p>
              This Privacy Policy describes how {APP_CONFIG.appName} ("we", "us", or "our") manages user information when you access our website, utilities, and document processing applications. We are committed to transparency and providing users worldwide with complete autonomy over their personal data.
            </p>
          </section>

          {/* Section 2 */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <span className="text-[#1D4ED8] font-mono">2.</span> Data Controller
            </h2>
            <p>
              The data controller responsible for the operational website infrastructure is DOOM PDF Studio. Because our file-processing pipeline executes strictly on your local browser runtime, you remain the sole custodian and controller of all document contents, text, images, and signatures processed through the application.
            </p>
          </section>

          {/* Section 3 */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <span className="text-[#1D4ED8] font-mono">3.</span> Personal Data We Process & Zero AI Training Guarantee
            </h2>
            <p>
              We deliberately minimize data collection:
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-xs">
              <li>
                <strong>Document Content:</strong> Zero collection. Files you upload, merge, split, sign, scan, or convert are read into local browser RAM and immediately purged when you close the tab or reset the session.
              </li>
              <li>
                <strong>Zero AI Training:</strong> We explicitly warrant that no customer documents, text snippets, optical character recognition (OCR) output, or metadata are fed into foundation models or generative AI training pipelines.
              </li>
              <li>
                <strong>Device & Browser Metadata:</strong> Standard anonymous HTTP server logs (IP address, browser user-agent, referrers) collected strictly for security, rate-limiting, and network optimization.
              </li>
            </ul>
          </section>

          {/* Section 4 */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <span className="text-[#1D4ED8] font-mono">4.</span> Purposes & Legal Basis of Processing
            </h2>
            <p>
              We process minimal operational data under the following legal bases pursuant to Article 6 of the General Data Protection Regulation (GDPR):
            </p>
            <ul className="list-disc pl-5 space-y-1 text-xs">
              <li><strong>Legitimate Interests:</strong> To maintain site security, detect bot traffic, and optimize application performance across different browser engines.</li>
              <li><strong>User Consent:</strong> For the placement of non-essential advertising cookies where required by applicable local laws.</li>
            </ul>
          </section>

          {/* Section 5 */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <span className="text-[#1D4ED8] font-mono">5.</span> Third-Party Disclosure & Advertising Partners
            </h2>
            <p>
              To maintain {APP_CONFIG.appName} as a completely free service, we display advertising through Google AdSense and sanctioned advertising networks. These third-party vendors may use cookies, device identifiers, and web beacons to serve personalized or contextual advertisements based on your visits to this and other websites. You can customize your Google ad settings or opt out at <a href="https://adssettings.google.com" target="_blank" rel="noreferrer" className="text-[#1D4ED8] font-semibold underline">Google Ads Settings</a>.
            </p>
          </section>

          {/* Section 6 */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <span className="text-[#1D4ED8] font-mono">6.</span> Data Retention (Zero Server Retention)
            </h2>
            <p>
              Because files are not uploaded to our backend, retention is non-existent. When you download your generated file, revoke an object URL, or refresh the web page, the allocated memory buffer in your browser is permanently garbage-collected. We have zero ability to recover forgotten or deleted files.
            </p>
          </section>

          {/* Section 7 */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <span className="text-[#1D4ED8] font-mono">7.</span> Your Data Rights (GDPR & CCPA)
            </h2>
            <p>
              Under the General Data Protection Regulation (GDPR) and the California Consumer Privacy Act (CCPA), you retain rights including:
            </p>
            <ul className="list-disc pl-5 space-y-1 text-xs">
              <li>The right to know what personal data is collected and request its deletion.</li>
              <li>The right to opt out of the sale or sharing of personal data with third-party advertisers.</li>
              <li>The right to equal service and non-discrimination when exercising statutory privacy rights.</li>
            </ul>
          </section>

          {/* Section 8 */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <span className="text-[#1D4ED8] font-mono">8.</span> Protection of Minors
            </h2>
            <p>
              Our services are not directed at individuals under the age of 16. We do not knowingly collect personal information from children. If we discover that personal information has been inadvertently gathered, we will take immediate steps to delete it.
            </p>
          </section>

          {/* Section 9 */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <span className="text-[#1D4ED8] font-mono">9.</span> Data Protection Officer & Inquiries
            </h2>
            <p>
              If you have any questions or concerns regarding our privacy architecture, you may contact our designated privacy response team at: <span className="font-mono text-[#111827] font-semibold">{APP_CONFIG.links.contact}</span>.
            </p>
          </section>

          {/* Section 10 */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <span className="text-[#1D4ED8] font-mono">10.</span> Policy Modifications & Appendix References
            </h2>
            <p>
              We reserve the right to revise this Privacy Policy periodically to reflect technological or legal updates. Updates will be indicated by the Effective Date at the top of this document. Continued use of {APP_CONFIG.appName} signifies acceptance of the amended terms.
            </p>
          </section>

        </div>

      </div>
    </div>
  );
}

/**
 * Structured Terms & Conditions Page
 */
export function TermsOfService() {
  return (
    <div className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-12">
      <div className="p-8 sm:p-12 rounded-3xl bg-white border border-[#E6DFD3] space-y-8 text-left shadow-xs">
        
        {/* Header */}
        <div className="border-b border-[#E6DFD3] pb-6 space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#EFE6D5] text-[#1E3A8A] border border-[#E6DFD3]">
            <Scale className="w-4 h-4 text-[#1D4ED8]" />
            <span>Standard Service Agreement</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-[#111827] tracking-tight">
            Terms & Conditions
          </h1>
          <p className="text-xs sm:text-sm text-[#6B7280]">
            Effective Date: November 18, 2026 • Governing Law: Standard Digital Services Code
          </p>
        </div>

        {/* Structured Terms Content */}
        <div className="space-y-7 text-xs sm:text-sm text-[#4B5563] leading-relaxed">
          
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">1. Scope & Acceptance</h2>
            <p>
              These Terms & Conditions ("Terms") govern your access to and use of {APP_CONFIG.appName} and its client-side document processing suite. By accessing or using the website, you agree to be bound by these Terms and our Privacy Policy. If you do not agree, do not use the service.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">2. Limited Use License</h2>
            <p>
              We grant you a non-exclusive, revocable, non-transferable, limited license to use {APP_CONFIG.appName} for personal, educational, or internal commercial document management purposes, subject to these Terms.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">3. Acceptable Use Policy</h2>
            <p>
              You agree not to use the application to process documents that contain malicious software, illegal material, or content that infringes upon third-party copyrights or trademarks. You represent that you possess all necessary rights and authorizations to process any documents you upload.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">4. Prohibition of Reverse Engineering & AI Scraping</h2>
            <p>
              You shall not decompile, reverse engineer, disassemble, or attempt to extract source code from our client bundle, nor shall you scrape, harvest, or crawl the website using automated scripts, scrapers, or bot frameworks for AI training or replication purposes.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">5. User Accounts & Upcoming Pro Tier</h2>
            <p>
              The core utilities of {APP_CONFIG.appName} are currently available free of charge without registration. We reserve the right to introduce optional premium ("Pro") subscription tiers providing ad-free experiences and elevated file processing batch sizes.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">6. Content Ownership & Intellectual Property</h2>
            <p>
              You retain 100% intellectual property ownership of all files, text, images, and signatures processed with {APP_CONFIG.appName}. We claim no ownership, copyright, or moral rights over your user content. All website trademarks, visual brand assets, and application software remain our exclusive property.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">7. Liability Disclaimers & Limitation of Liability</h2>
            <p>
              The service is provided on an "AS IS" and "AS AVAILABLE" basis without warranties of any kind. To the maximum extent permitted by law, {APP_CONFIG.appName} and its operators disclaim all liability for any direct, indirect, incidental, or consequential damages resulting from data loss, corrupted documents, or software errors. Users are strongly advised to keep permanent backups of original files before conversion or compression.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">8. Service Modifications & Uptime</h2>
            <p>
              We reserve the right to modify, suspend, or discontinue any feature, tool, or utility without notice. We make no warranty that access to the website will be uninterrupted or error-free.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">9. Termination</h2>
            <p>
              We reserve the right to restrict or terminate access to any user who violates these Terms or engages in abusive, malicious, or illegal behavior.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">10. Right of Withdrawal & Refunds</h2>
            <p>
              Because current services are delivered free and instantaneously via client-side code execution, standard consumer statutory withdrawal rights are satisfied upon execution of each tool.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">11. Confidentiality</h2>
            <p>
              Because {APP_CONFIG.appName} does not transmit or receive your documents, we maintain absolute technical confidentiality by architecture.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">12. Governing Law & Dispute Resolution</h2>
            <p>
              These Terms shall be governed by and construed in accordance with generally accepted commercial digital services law. Any dispute arising under these Terms shall be resolved through good-faith negotiation before submitting to arbitration.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#111827]">13. Specific Service Terms (Web, Mobile, Sign, API, AI Tools)</h2>
            <ul className="list-disc pl-5 space-y-1.5 text-xs">
              <li><strong>Electronic Signatures:</strong> Signatures created via the signature pad are visual representations embedded into PDF pages. You are responsible for verifying whether electronic signatures meet legal enforceability standards in your specific jurisdiction.</li>
              <li><strong>Camera & Mobile Scanning:</strong> Document scanning uses your device's camera hardware through standard WebRTC APIs. Video streams are processed strictly in local RAM.</li>
              <li><strong>Word Conversions:</strong> Complex Microsoft Word layouts, equations, or proprietary macros may render with minor visual variances.</li>
            </ul>
          </section>

        </div>

      </div>
    </div>
  );
}

/**
 * About Page
 */
export function AboutPage() {
  return (
    <div className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-12">
      <div className="p-8 sm:p-12 rounded-3xl bg-white border border-[#E6DFD3] space-y-8 text-left shadow-xs">
        
        <div className="border-b border-[#E6DFD3] pb-6 space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#EFE6D5] text-[#1E3A8A] border border-[#E6DFD3]">
            <Globe className="w-4 h-4 text-[#1D4ED8]" />
            <span>Our Mission</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-[#111827] tracking-tight">
            About {APP_CONFIG.appName}
          </h1>
          <p className="text-xs sm:text-sm text-[#6B7280]">
            The private, Swiss-minimalist PDF studio running 100% in your browser.
          </p>
        </div>

        <div className="space-y-5 text-xs sm:text-sm text-[#4B5563] leading-relaxed">
          <p>
            {APP_CONFIG.appName} was built with a single premise: <strong>document processing should be private, instantaneous, and accessible without uploading sensitive files to cloud servers.</strong>
          </p>
          <p>
            Traditional PDF web utilities upload your confidential tax returns, contracts, and IDs to remote servers where they may sit indefinitely or be scraped. {APP_CONFIG.appName} reimagines document tools by compiling high-performance WebAssembly engines and modern PDF manipulation libraries directly into your browser.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4">
            <div className="p-5 rounded-2xl bg-[#F7F3EB] border border-[#E6DFD3] space-y-2">
              <span className="font-bold text-[#111827] block">Zero Server Uploads</span>
              <p className="text-xs text-[#6B7280]">All computations execute strictly in your local device RAM.</p>
            </div>
            <div className="p-5 rounded-2xl bg-[#F7F3EB] border border-[#E6DFD3] space-y-2">
              <span className="font-bold text-[#111827] block">Zero AI Scraping</span>
              <p className="text-xs text-[#6B7280]">Your documents are never fed to foundation AI models or third parties.</p>
            </div>
            <div className="p-5 rounded-2xl bg-[#F7F3EB] border border-[#E6DFD3] space-y-2">
              <span className="font-bold text-[#111827] block">Instant Speed</span>
              <p className="text-xs text-[#6B7280]">No waiting on cloud queues or slow uploads. Pure local client processing.</p>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
