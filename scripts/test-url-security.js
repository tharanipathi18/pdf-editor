import test from 'node:test';
import assert from 'node:assert/strict';

import * as urlSecurity from '../src/lib/urlSecurity.js';
import {
  isLocalDevHostname,
  isLocalDevelopmentAppOrigin,
  isLoopbackBackendUrl,
  parseAndValidateSecureUrl,
  resolveConfiguredBackendEnv,
  sanitizeBackendUrl,
  validateBackendUrl,
} from '../src/lib/urlSecurity.js';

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
