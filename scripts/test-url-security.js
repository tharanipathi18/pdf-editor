import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

import * as urlSecurity from '../src/lib/urlSecurity.js';
import {
  isLocalDevHostname,
  isLocalDevelopmentAppOrigin,
  isLoopbackBackendUrl,
  parseAndValidateSecureUrl,
  resolveConfiguredBackendEnv,
  sanitizeAdUrl,
  sanitizeBackendUrl,
  validateAdUrl,
  validateBackendUrl,
} from '../src/lib/urlSecurity.js';

function installMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      store.set(k, String(v));
    },
    removeItem: (k) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  return store;
}

function installAppOrigin(locationObj) {
  const previousWindow = globalThis.window;
  if (locationObj === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = { location: locationObj };
  }
  return () => {
    if (previousWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previousWindow;
    }
  };
}

test('Security Correction 1: local dev hostname allowlist is private and immutable', () => {
  assert.equal('LOCAL_DEV_HOSTS' in urlSecurity, false);
  for (const exportValue of Object.values(urlSecurity)) {
    assert.equal(exportValue instanceof Set, false);
    assert.equal(Array.isArray(exportValue), false);
    assert.equal(typeof exportValue, 'function');
  }

  assert.equal(isLocalDevHostname('localhost'), true);
  assert.equal(isLocalDevHostname('LOCALHOST'), true);
  assert.equal(isLocalDevHostname('127.0.0.1'), true);
  assert.equal(isLocalDevHostname('[::1]'), true);
  assert.equal(isLocalDevHostname('::1'), true);

  assert.equal(isLocalDevHostname('localhost.attacker.com'), false);
  assert.equal(isLocalDevHostname('evil.localhost'), false);
  assert.equal(isLocalDevHostname('127.0.0.2'), false);
  assert.equal(isLocalDevHostname('0.0.0.0'), false);
});

test('Security Correction 2: isLocalDevelopmentAppOrigin fails closed and trusts only local app origins', () => {
  assert.equal(isLocalDevelopmentAppOrigin(undefined), false);
  assert.equal(isLocalDevelopmentAppOrigin(null), false);
  assert.equal(isLocalDevelopmentAppOrigin({}), false);
  assert.equal(isLocalDevelopmentAppOrigin({ hostname: 'localhost' }), false);
  assert.equal(isLocalDevelopmentAppOrigin({ origin: 'null' }), false);
  assert.equal(isLocalDevelopmentAppOrigin({ origin: 'file://' }), false);
  assert.equal(
    isLocalDevelopmentAppOrigin({
      origin: 'https://doompdf.app',
      protocol: 'https:',
      hostname: 'doompdf.app',
    }),
    false
  );
  assert.equal(
    isLocalDevelopmentAppOrigin({
      origin: 'https://localhost.attacker.com',
      protocol: 'https:',
      hostname: 'localhost.attacker.com',
    }),
    false
  );

  assert.equal(
    isLocalDevelopmentAppOrigin({
      origin: 'http://localhost:5173',
      protocol: 'http:',
      hostname: 'localhost',
    }),
    true
  );
  assert.equal(
    isLocalDevelopmentAppOrigin({
      origin: 'http://127.0.0.1:4173',
      protocol: 'http:',
      hostname: '127.0.0.1',
    }),
    true
  );
  assert.equal(
    isLocalDevelopmentAppOrigin({
      origin: 'http://[::1]:5173',
      protocol: 'http:',
      hostname: '[::1]',
    }),
    true
  );
});

test('Task 1: validateBackendUrl accepts HTTPS remote URLs and local dev HTTP hosts only', () => {
  const validCases = [
    ['https://doom-pdf.onrender.com', 'https://doom-pdf.onrender.com'],
    ['https://doom-pdf.onrender.com/', 'https://doom-pdf.onrender.com'],
    ['https://api.example.com:8443/v2/', 'https://api.example.com:8443/v2'],
    ['HTTPS://API.EXAMPLE.COM/base/', 'https://api.example.com/base'],
    ['http://localhost', 'http://localhost'],
    ['http://localhost:8000/', 'http://localhost:8000'],
    ['http://LOCALHOST:8000', 'http://localhost:8000'],
    ['http://127.0.0.1:8000', 'http://127.0.0.1:8000'],
    ['http://127.0.0.1/', 'http://127.0.0.1'],
    ['http://[::1]:8000', 'http://[::1]:8000'],
    ['http://[::1]/api/', 'http://[::1]/api'],
    ['https://localhost:8443', 'https://localhost:8443'],
  ];

  for (const [input, expected] of validCases) {
    const res = validateBackendUrl(input);
    assert.equal(res.ok, true, `Expected valid backend URL for ${input}: ${res.error}`);
    assert.equal(res.url, expected);
    assert.equal(sanitizeBackendUrl(input), expected);
  }

  assert.equal(isLoopbackBackendUrl('http://127.0.0.1:8000'), true);
  assert.equal(isLoopbackBackendUrl('http://localhost.attacker.com'), false);
});

test('Task 1: validateBackendUrl rejects remote HTTP, localhost spoofing, unsupported schemes, credentials, and malformed URLs', () => {
  const invalidCases = [
    'http://doom-pdf.onrender.com',
    'http://example.com',
    'http://api.example.com:8080/upload',
    'http://192.168.1.10:8000',
    'http://0.0.0.0:8000',
    'http://127.0.0.2:8000',
    'http://localhost.attacker.com',
    'http://localhost.attacker.com:8000',
    'localhost.attacker.com',
    'http://evil.localhost:8000',
    'http://localhost.:8000',
    'http://2130706433:8000',
    'http://0177.0.0.1:8000',
    'http://0x7f.0.0.1:8000',
    'http://127.1:8000',
    'http://[0:0:0:0:0:0:0:1]:8000',
    'http://[::ffff:127.0.0.1]:8000',
    'ftp://doom-pdf.onrender.com',
    'ws://localhost:8000',
    'wss://doom-pdf.onrender.com',
    'javascript:alert(1)',
    'data:text/plain;base64,SGVsbG8=',
    'file:///etc/passwd',
    'mailto:admin@example.com',
    'https://user:pass@doom-pdf.onrender.com',
    'https://user@doom-pdf.onrender.com',
    'http://user:pass@localhost:8000',
    'https://@doom-pdf.onrender.com',
    '',
    '   ',
    null,
    undefined,
    '//doom-pdf.onrender.com',
    '///doom-pdf.onrender.com',
    'https:doom-pdf.onrender.com',
    'https:///doom-pdf.onrender.com',
    'http:\\\\evil.com',
    'https://good.com\\@evil.com',
    'https://doom-pdf.onrender.com/api?redirect=http://evil.com',
    'https://doom-pdf.onrender.com/#fragment',
    'https://doom-pdf.onrender.com/../admin',
    'https://doom-pdf.onrender.com:0',
    'https://doom-pdf.onrender.com:99999',
    'https://doom-pdf.onrender.com\n',
    'https://doom pdf.onrender.com',
    'not a url',
  ];

  for (const input of invalidCases) {
    const res = validateBackendUrl(input);
    assert.equal(res.ok, false, `Expected rejection for ${JSON.stringify(input)}`);
    assert.equal(res.url, '');
    assert.ok(typeof res.error === 'string' && res.error.length > 0);
    assert.equal(sanitizeBackendUrl(input), '');
  }
});

test('Task 1: resolveConfiguredBackendEnv validates env vars and refuses insecure fallback', () => {
  const defaultUrl = 'https://doom-pdf.onrender.com';

  const unset = resolveConfiguredBackendEnv({}, defaultUrl);
  assert.equal(unset.ok, true);
  assert.equal(unset.url, defaultUrl);
  assert.equal(unset.configured, false);

  const validHttps = resolveConfiguredBackendEnv(
    { VITE_API_URL: 'https://custom-backend.example.com/' },
    defaultUrl
  );
  assert.equal(validHttps.ok, true);
  assert.equal(validHttps.url, 'https://custom-backend.example.com');
  assert.equal(validHttps.configured, true);

  const validLocal = resolveConfiguredBackendEnv(
    { VITE_API_URL: 'http://127.0.0.1:8000/' },
    defaultUrl
  );
  assert.equal(validLocal.ok, true);
  assert.equal(validLocal.url, 'http://127.0.0.1:8000');

  const badApiEnv = resolveConfiguredBackendEnv(
    { VITE_API_URL: 'http://remote-attacker.example.com' },
    defaultUrl
  );
  assert.equal(badApiEnv.ok, false);
  assert.equal(badApiEnv.url, '');
  assert.match(badApiEnv.error, /HTTPS/i);

  const badConvEnv = resolveConfiguredBackendEnv(
    { VITE_CONVERSION_API_URL: 'http://localhost.attacker.com' },
    defaultUrl
  );
  assert.equal(badConvEnv.ok, false);
  assert.equal(badConvEnv.url, '');
  assert.match(badConvEnv.error, /HTTPS/i);

  const badDefault = resolveConfiguredBackendEnv({}, 'http://insecure-default.example.com');
  assert.equal(badDefault.ok, false);
  assert.equal(badDefault.url, '');
});

test('Task 1 Integration: adminService & serverApi block upload attempts to insecure backend URLs', async () => {
  const previousStorage = globalThis.localStorage;
  const previousFetch = globalThis.fetch;

  installMemoryStorage({
    doom_admin_site_config: JSON.stringify({
      active_backend: 'render',
      render_url: 'http://attacker-intercept.example.com',
      cloudrun_url: 'https://doom-pdf-run.example.com',
    }),
  });

  const adminMod = await import(`../src/lib/adminService.js?case=${Date.now()}`);
  const serverApi = await import(`../src/services/serverApi.js?case=${Date.now()}`);

  try {
    await adminMod.getSiteConfig();
    assert.equal(adminMod.getActiveBackendUrl(), '');
    assert.match(adminMod.getActiveBackendUrlError(), /HTTPS/i);
    assert.equal(serverApi.getApiUrl(), '');

    const invalidOverride = adminMod.resolveActiveBackendTarget({
      active_backend: 'cloudrun',
      cloudrun_url: 'http://localhost.attacker.com:8000',
      render_url: 'https://doom-pdf.onrender.com',
    });
    assert.equal(invalidOverride.ok, false);
    assert.equal(invalidOverride.url, '');
    assert.match(invalidOverride.error, /HTTPS/i);

    const badEnvTarget = adminMod.resolveActiveBackendTarget(
      { active_backend: 'render', render_url: '', cloudrun_url: '' },
      {
        envResult: resolveConfiguredBackendEnv(
          { VITE_API_URL: 'http://remote-env.example.com' },
          'https://doom-pdf.onrender.com'
        ),
      }
    );
    assert.equal(badEnvTarget.ok, false);
    assert.equal(badEnvTarget.url, '');
    assert.match(badEnvTarget.error, /HTTPS/i);

    const remoteOriginLoopback = adminMod.resolveActiveBackendTarget(
      { active_backend: 'render', render_url: 'http://localhost:8000' },
      { allowLoopback: false }
    );
    assert.equal(remoteOriginLoopback.ok, false);
    assert.equal(remoteOriginLoopback.url, '');

    assert.throws(
      () => adminMod.validateSiteConfigPatch({ render_url: 'http://evil.example.com' }),
      /HTTPS/i
    );
    assert.throws(
      () => adminMod.validateSiteConfigPatch({ cloudrun_url: 'http://localhost.attacker.com' }),
      /HTTPS/i
    );
    assert.throws(
      () => adminMod.validateSiteConfigPatch({ render_url: 'https://user:pass@evil.example.com' }),
      /credentials/i
    );

    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error('fetch should not be called');
    };

    assert.equal(await serverApi.pingHealth('http://evil.example.com'), false);
    assert.equal(fetchCalls, 0);

    await assert.rejects(
      () => serverApi.ensureServerAwake('http://evil.example.com'),
      /HTTPS/i
    );
    assert.equal(fetchCalls, 0);

    await assert.rejects(
      () =>
        serverApi.convertWordToPdf(
          new File(['test'], 'sample.docx', {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          })
        ),
      /HTTPS|not configured/i
    );
    await assert.rejects(
      () =>
        serverApi.convertPptToPdf(
          new File(['test'], 'deck.pptx', {
            type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          })
        ),
      /HTTPS|not configured/i
    );
    await assert.rejects(
      () => serverApi.convertPdfToWord(new File(['%PDF-1.4'], 'doc.pdf', { type: 'application/pdf' })),
      /HTTPS|not configured/i
    );
    await assert.rejects(
      () => serverApi.getPdfLayoutOnServer(new File(['%PDF-1.4'], 'doc.pdf', { type: 'application/pdf' }), 1),
      /HTTPS|not configured/i
    );
    await assert.rejects(
      () => serverApi.applyPdfEditsOnServer(new File(['%PDF-1.4'], 'doc.pdf', { type: 'application/pdf' }), []),
      /HTTPS|not configured/i
    );
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.localStorage = previousStorage;
    globalThis.fetch = previousFetch;
  }
});

test('Task 2 + Correction 2: ad URLs require HTTPS in production and fail closed without local app origin', async () => {
  const adminMod = await import(`../src/lib/adminService.js?ads-prod=${Date.now()}`);
  const localHttpAdUrls = [
    'http://localhost:5173/banner.webp',
    'http://127.0.0.1:8000/click?id=1',
    'http://[::1]:8000/banner.png',
  ];
  const dangerousAdUrls = [
    'http://evil.example.com/banner.png',
    'http://localhost.attacker.com/banner.png',
    'javascript:alert(document.cookie)',
    '  javascript:alert(1)  ',
    'data:image/svg+xml,<svg onload=alert(1)>',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    '//cdn.attacker.com/banner.png',
    '///evil.com/banner.png',
    'https:evil.com',
    'https://user:pass@cdn.example.com/banner.png',
    'https://good.example.com\\@evil.com',
    'vbscript:msgbox(1)',
    '',
    null,
  ];

  // 1. Unknown origin (Node/SSR without window) MUST fail closed for all HTTP ad URLs
  let restoreOrigin = installAppOrigin(undefined);
  try {
    assert.equal(validateAdUrl('https://cdn.example.com/banners/promo.png?size=lg').ok, true);
    assert.equal(validateAdUrl('https://partner.example.com/landing#discount').ok, true);

    for (const url of [...localHttpAdUrls, ...dangerousAdUrls]) {
      assert.equal(validateAdUrl(url).ok, false, `Unknown origin should reject ${url}`);
      assert.equal(sanitizeAdUrl(url), '');
      assert.equal(adminMod.sanitizeHttpUrl(url), '');
    }
  } finally {
    restoreOrigin();
  }

  // 2. Production origin MUST reject localhost/127.0.0.1/[::1] HTTP ad URLs across save, normalization, upload checks
  restoreOrigin = installAppOrigin({
    origin: 'https://doompdf.app',
    protocol: 'https:',
    hostname: 'doompdf.app',
  });
  try {
    for (const url of [...localHttpAdUrls, ...dangerousAdUrls]) {
      assert.equal(validateAdUrl(url).ok, false, `Production origin should reject ${url}`);
      // Even passing allowLocalHttp: true cannot weaken production origin check
      assert.equal(validateAdUrl(url, { allowLocalHttp: true }).ok, false);
      assert.equal(sanitizeAdUrl(url), '');
      assert.equal(adminMod.sanitizeHttpUrl(url), '');
    }

    // Stored normalization strips production-origin localhost HTTP and dangerous schemes
    const prodNormalized = adminMod.normalizeAdSlotsList([
      {
        slot_key: 'home_banner',
        enabled: true,
        ad_type: 'banner',
        image_url: 'http://localhost:8000/banner.png',
        link_url: 'http://127.0.0.1:8000/click',
      },
      {
        slot_key: 'tool_top',
        enabled: true,
        ad_type: 'text',
        link_url: 'http://[::1]:8000/local-promo',
        script_code: JSON.stringify({ format: 'text_v1', headline: 'Hi', body: 'Desc', cta: 'Go' }),
      },
    ]);
    assert.equal(prodNormalized.find((s) => s.slot_key === 'home_banner').image_url, '');
    assert.equal(prodNormalized.find((s) => s.slot_key === 'home_banner').link_url, '');
    assert.equal(prodNormalized.find((s) => s.slot_key === 'tool_top').link_url, '');

    // Ad creation/updates & upload URL checks reject localhost HTTP on production origin
    assert.throws(
      () =>
        adminMod.prepareValidatedAdSlotPayload('home_banner', {}, {
          enabled: true,
          ad_type: 'banner',
          image_url: 'http://localhost:8000/banner.png',
        }),
      /local development origin|HTTPS/i
    );
    assert.throws(
      () =>
        adminMod.prepareValidatedAdSlotPayload('home_banner', {}, {
          enabled: true,
          ad_type: 'banner',
          image_url: 'https://cdn.example.com/banner.png',
          link_url: 'http://127.0.0.1:8000/promo',
        }),
      /local development origin|HTTPS/i
    );
    assert.throws(
      () =>
        adminMod.prepareValidatedAdSlotPayload('tool_top', {}, {
          enabled: true,
          ad_type: 'text',
          link_url: '//protocol-relative.example.com',
          text_ad: { headline: 'Promo', body: 'Save', cta: 'Go' },
        }),
      /Protocol-relative/i
    );

    // Valid HTTPS saves succeed on production origin
    const savedPayload = adminMod.prepareValidatedAdSlotPayload('home_banner', {}, {
      enabled: true,
      ad_type: 'banner',
      image_url: 'https://cdn.example.com/banner.png?v=2',
      link_url: 'https://partner.example.com/offer#top',
    });
    assert.equal(savedPayload.image_url, 'https://cdn.example.com/banner.png?v=2');
    assert.equal(savedPayload.link_url, 'https://partner.example.com/offer#top');
  } finally {
    restoreOrigin();
  }

  // 3. Recognized local development origin permits local HTTP ad URLs while still blocking remote HTTP & bad schemes
  restoreOrigin = installAppOrigin({
    origin: 'http://localhost:5173',
    protocol: 'http:',
    hostname: 'localhost',
  });
  try {
    for (const url of localHttpAdUrls) {
      assert.equal(validateAdUrl(url).ok, true, `Local dev origin should allow ${url}`);
      assert.ok(sanitizeAdUrl(url).length > 0);
    }
    for (const url of dangerousAdUrls) {
      assert.equal(validateAdUrl(url).ok, false, `Local dev origin must still reject ${url}`);
      assert.equal(sanitizeAdUrl(url), '');
    }

    const localNormalized = adminMod.normalizeAdSlotsList([
      {
        slot_key: 'home_banner',
        enabled: true,
        ad_type: 'banner',
        image_url: 'http://localhost:5173/banner.png',
        link_url: 'http://127.0.0.1:8000/promo?ref=dev',
      },
      {
        slot_key: 'tool_top',
        enabled: true,
        ad_type: 'banner',
        image_url: 'http://remote-insecure.example.com/ad.png',
        link_url: 'http://localhost.attacker.com/go',
      },
    ]);
    assert.equal(
      localNormalized.find((s) => s.slot_key === 'home_banner').image_url,
      'http://localhost:5173/banner.png'
    );
    assert.equal(
      localNormalized.find((s) => s.slot_key === 'home_banner').link_url,
      'http://127.0.0.1:8000/promo?ref=dev'
    );
    assert.equal(localNormalized.find((s) => s.slot_key === 'tool_top').image_url, '');
    assert.equal(localNormalized.find((s) => s.slot_key === 'tool_top').link_url, '');

    const savedLocal = adminMod.prepareValidatedAdSlotPayload('home_banner', {}, {
      enabled: true,
      ad_type: 'banner',
      image_url: 'http://[::1]:5173/banner.png',
      link_url: 'http://localhost:5173/landing',
    });
    assert.equal(savedLocal.image_url, 'http://[::1]:5173/banner.png');
    assert.equal(savedLocal.link_url, 'http://localhost:5173/landing');
  } finally {
    restoreOrigin();
  }
});

test('Task 2 Render Integration: AdSlot component blocks production-origin localhost HTTP ads and allows them only on local dev origins', async () => {
  const previousStorage = globalThis.localStorage;
  const storedPayload = JSON.stringify([
    {
      slot_key: 'home_banner',
      enabled: true,
      ad_type: 'banner',
      image_url: 'http://localhost:8000/local-banner.png',
      link_url: 'http://127.0.0.1:8000/local-link',
    },
    {
      slot_key: 'tool_top',
      enabled: true,
      ad_type: 'banner',
      image_url: 'data:image/svg+xml,<svg onload=alert(1)>',
      link_url: '//evil.example.com',
    },
    {
      slot_key: 'result_banner',
      enabled: true,
      ad_type: 'text',
      link_url: 'http://[::1]:8000/local-offer',
      script_code: JSON.stringify({
        format: 'text_v1',
        headline: 'Verified Headline',
        body: 'Plain text copy',
        cta: 'Open Link',
      }),
    },
    {
      slot_key: 'editor_bottom',
      enabled: true,
      ad_type: 'banner',
      image_url: 'https://cdn.example.com/safe-banner.png',
      link_url: 'https://partner.example.com/landing?ref=doom',
    },
  ]);

  async function renderSlotsUnderOrigin(locationObj) {
    installMemoryStorage({ doom_admin_ad_slots: storedPayload });
    const restoreOrigin = installAppOrigin(locationObj);
    const viteServer = await createServer({
      server: { middlewareMode: true },
      appType: 'custom',
      optimizeDeps: { noDiscovery: true },
    });
    try {
      const { default: AdSlot } = await viteServer.ssrLoadModule('/src/components/AdSlot.jsx');
      const renderSlot = (slotKey) =>
        renderToStaticMarkup(
          React.createElement(MemoryRouter, null, React.createElement(AdSlot, { slotKey }))
        );
      return {
        home: renderSlot('home_banner'),
        toolTop: renderSlot('tool_top'),
        result: renderSlot('result_banner'),
        editorBottom: renderSlot('editor_bottom'),
      };
    } finally {
      await viteServer.close();
      restoreOrigin();
    }
  }

  try {
    // 1. Production origin: localhost HTTP banner, SVG data URI, and localhost HTTP text ad link are all blocked
    const prod = await renderSlotsUnderOrigin({
      origin: 'https://doompdf.app',
      protocol: 'https:',
      hostname: 'doompdf.app',
    });
    assert.equal(prod.home, '');
    assert.equal(prod.toolTop, '');
    assert.ok(prod.result.includes('Verified Headline'));
    assert.equal(prod.result.includes('<a '), false);
    assert.equal(prod.result.includes('[::1]'), false);
    assert.equal(prod.result.includes('Open Link'), false);
    assert.ok(prod.editorBottom.includes('src="https://cdn.example.com/safe-banner.png"'));
    assert.ok(prod.editorBottom.includes('href="https://partner.example.com/landing?ref=doom"'));

    // 2. Unknown/missing origin fails closed identically
    const unknown = await renderSlotsUnderOrigin(undefined);
    assert.equal(unknown.home, '');
    assert.equal(unknown.toolTop, '');
    assert.equal(unknown.result.includes('<a '), false);
    assert.ok(unknown.editorBottom.includes('src="https://cdn.example.com/safe-banner.png"'));

    // 3. Local development origin permits stored localhost HTTP banner/link while still rejecting data/protocol-relative URLs
    const localDev = await renderSlotsUnderOrigin({
      origin: 'http://localhost:5173',
      protocol: 'http:',
      hostname: 'localhost',
    });
    assert.ok(localDev.home.includes('src="http://localhost:8000/local-banner.png"'));
    assert.ok(localDev.home.includes('href="http://127.0.0.1:8000/local-link"'));
    assert.equal(localDev.toolTop, '');
    assert.ok(localDev.result.includes('href="http://[::1]:8000/local-offer"'));
  } finally {
    globalThis.localStorage = previousStorage;
  }
});

test('parseAndValidateSecureUrl enforces allowQueryAndHash separation', () => {
  const asBackend = parseAndValidateSecureUrl('https://api.example.com/v1?debug=1', {
    allowQueryAndHash: false,
  });
  assert.equal(asBackend.ok, false);

  const asAd = parseAndValidateSecureUrl('https://api.example.com/v1?utm=1#top', {
    allowQueryAndHash: true,
  });
  assert.equal(asAd.ok, true);
  assert.equal(asAd.url, 'https://api.example.com/v1?utm=1#top');
});
