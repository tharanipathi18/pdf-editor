/**
 * Shared URL Security & HTTPS Enforcement Helpers
 * ================================================
 * Enforces HTTPS for all remote backend and advertisement URLs while
 * restricting cleartext HTTP strictly to recognized local development hosts.
 */

const SCHEME_PREFIX_RE = /^([a-z][a-z0-9+.-]*):/i;
const STRICT_AUTHORITY_START_RE = /^https?:\/\/([^/?#]+)/i;
const WHITESPACE_RE = /\s/;
const DOTTED_QUAD_RE = /^\d+\.\d+\.\d+\.\d+$/;
const SINGLE_NUMERIC_HOST_RE = /^(?:\d+|0x[0-9a-f]+)$/i;

function hasForbiddenChar(str, disallowWhitespace) {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 31 || code === 127 || (disallowWhitespace && WHITESPACE_RE.test(str[i]))) {
      return true;
    }
  }
  return false;
}

/**
 * Normalize hostname for comparison (strip IPv6 brackets and lowercase).
 * @param {string} rawHostname
 * @returns {string}
 */
export function normalizeHostname(rawHostname) {
  const cleaned = String(rawHostname || '').trim().toLowerCase();
  if (cleaned.startsWith('[') && cleaned.endsWith(']')) {
    return cleaned.slice(1, -1);
  }
  return cleaned;
}

/**
 * Return true strictly for recognized local development hosts (`localhost`, `127.0.0.1`, `::1`).
 * Never treats `localhost.attacker.com`, `127.0.0.2`, `0.0.0.0`, or numeric aliases as local.
 * @param {string} rawHostname
 * @returns {boolean}
 */
export function isLocalDevHostname(rawHostname) {
  const host = normalizeHostname(rawHostname);
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/**
 * Determine whether the application itself is running on a recognized local development origin.
 * Fails closed whenever the origin cannot be determined or is not a local development host.
 * Never trusts target URLs to decide whether local development is permitted.
 *
 * @param {{ origin?: string, protocol?: string, hostname?: string } | Location | null | undefined} [locationOverride]
 * @returns {boolean}
 */
export function isLocalDevelopmentAppOrigin(locationOverride = undefined) {
  const loc =
    locationOverride !== undefined
      ? locationOverride
      : typeof window !== 'undefined'
        ? window.location
        : undefined;

  if (!loc || typeof loc !== 'object') {
    return false;
  }

  const rawOrigin = typeof loc.origin === 'string' ? loc.origin.trim() : '';
  const rawProtocol = typeof loc.protocol === 'string' ? loc.protocol.trim().toLowerCase() : '';
  const rawHostname = typeof loc.hostname === 'string' ? loc.hostname.trim().toLowerCase() : '';

  if (rawOrigin) {
    if (rawOrigin === 'null') {
      return false;
    }
    try {
      const parsedOrigin = new URL(rawOrigin);
      if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
        return false;
      }
      if (parsedOrigin.username || parsedOrigin.password) {
        return false;
      }
      if (rawProtocol && rawProtocol !== parsedOrigin.protocol) {
        return false;
      }
      if (rawHostname && normalizeHostname(rawHostname) !== normalizeHostname(parsedOrigin.hostname)) {
        return false;
      }
      return isLocalDevHostname(parsedOrigin.hostname);
    } catch {
      return false;
    }
  }

  if (!rawHostname || (rawProtocol !== 'http:' && rawProtocol !== 'https:')) {
    return false;
  }

  return isLocalDevHostname(rawHostname);
}

function isValidPortStr(portStr) {
  if (!/^[1-9]\d{0,4}$/.test(portStr)) return false;
  const portNum = Number(portStr);
  return portNum >= 1 && portNum <= 65535;
}

function extractRawAuthorityHost(authority) {
  if (!authority) {
    return { ok: false, rawHost: '', error: 'URL host is missing.' };
  }
  if (authority.includes('@')) {
    return { ok: false, rawHost: '', error: 'URLs with embedded credentials are not allowed.' };
  }

  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    if (closeIdx === -1) {
      return { ok: false, rawHost: '', error: 'Malformed IPv6 host in URL.' };
    }
    const rawHost = authority.slice(0, closeIdx + 1);
    const remainder = authority.slice(closeIdx + 1);
    if (remainder && (!remainder.startsWith(':') || !isValidPortStr(remainder.slice(1)))) {
      return { ok: false, rawHost: '', error: 'Malformed port in IPv6 URL.' };
    }
    return { ok: true, rawHost, error: null };
  }

  const colonCount = (authority.match(/:/g) || []).length;
  if (colonCount > 1) {
    return { ok: false, rawHost: '', error: 'Malformed host or port in URL.' };
  }

  if (colonCount === 1) {
    const [hostPart, portPart] = authority.split(':');
    if (!hostPart || !isValidPortStr(portPart)) {
      return { ok: false, rawHost: '', error: 'Malformed host or port in URL.' };
    }
    return { ok: true, rawHost: hostPart, error: null };
  }

  return { ok: true, rawHost: authority, error: null };
}

function hasAmbiguousHostForm(rawHost, parsedHostname) {
  const rawLower = String(rawHost || '').toLowerCase();
  const parsedLower = String(parsedHostname || '').toLowerCase();
  const rawUnbracketed = normalizeHostname(rawLower);
  const parsedUnbracketed = normalizeHostname(parsedLower);

  if (!parsedUnbracketed) return true;
  if (rawUnbracketed.startsWith('.') || rawUnbracketed.endsWith('.') || rawUnbracketed.includes('..')) {
    return true;
  }
  if (parsedUnbracketed.startsWith('.') || parsedUnbracketed.endsWith('.') || parsedUnbracketed.includes('..')) {
    return true;
  }

  // Reject decimal/octal/hex/short IP aliases (e.g. 2130706433, 0177.0.0.1, 127.1, 0x7f.0.0.1)
  if (SINGLE_NUMERIC_HOST_RE.test(rawUnbracketed)) {
    return true;
  }
  if (rawLower.startsWith('[') || DOTTED_QUAD_RE.test(parsedUnbracketed) || isLocalDevHostname(parsedUnbracketed)) {
    if (rawLower !== parsedLower) {
      return true;
    }
  }
  // Also reject non-canonical octal/hex multi-segment IPv4 notation like 0177.0.0.01
  if (/^(?:0x[0-9a-f]+|0\d+)(?:\.(?:0x[0-9a-f]+|0\d+|\d+)){1,3}$/i.test(rawUnbracketed)) {
    return true;
  }

  return false;
}

/**
 * Parse and validate an external/service URL with strict HTTPS and anti-ambiguity rules.
 *
 * @param {unknown} rawUrl
 * @param {object} [options]
 * @param {string} [options.context='URL']
 * @param {boolean} [options.allowQueryAndHash=false]
 * @param {boolean} [options.allowLocalHttp=true]
 * @returns {{ ok: boolean, empty: boolean, url: string, isLocalHost: boolean, hostname: string, protocol: string, error: string | null }}
 */
export function parseAndValidateSecureUrl(rawUrl, options = {}) {
  const {
    context = 'URL',
    allowQueryAndHash = false,
    allowLocalHttp = true,
  } = options;

  const fail = (error, extra = {}) => ({
    ok: false,
    empty: false,
    url: '',
    isLocalHost: false,
    hostname: '',
    protocol: '',
    error,
    ...extra,
  });

  if (typeof rawUrl !== 'string') {
    if (rawUrl === null || rawUrl === undefined) {
      return fail(`${context} is missing.`, { empty: true });
    }
    return fail(`Invalid ${context} format.`);
  }

  if (hasForbiddenChar(rawUrl, false)) {
    return fail(`Invalid ${context}: URL must not contain control characters.`);
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return fail(`${context} is empty.`, { empty: true });
  }

  if (hasForbiddenChar(trimmed, true)) {
    return fail(`Invalid ${context}: URL must not contain whitespace or control characters.`);
  }

  if (trimmed.includes('\\')) {
    return fail(`Invalid ${context}: Backslashes are not allowed in URLs.`);
  }

  if (trimmed.startsWith('//')) {
    return fail(`Invalid ${context}: Protocol-relative URLs are not allowed. Specify https:// explicitly.`);
  }

  const schemeMatch = trimmed.match(SCHEME_PREFIX_RE);
  if (!schemeMatch) {
    return fail(`Invalid ${context}: Must start with https:// (or http:// for localhost).`);
  }

  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== 'https' && scheme !== 'http') {
    return fail(
      `Unsupported protocol "${scheme}:" for ${context}. Only HTTPS (or HTTP for local development) is allowed.`
    );
  }

  const authMatch = trimmed.match(STRICT_AUTHORITY_START_RE);
  if (!authMatch) {
    return fail(`Malformed ${context}: Missing host authority after protocol.`);
  }

  const rawAuthority = authMatch[1];
  const authCheck = extractRawAuthorityHost(rawAuthority);
  if (!authCheck.ok) {
    return fail(`Invalid ${context}: ${authCheck.error}`);
  }

  const rawAfterScheme = trimmed.slice(trimmed.indexOf('://') + 3);
  const rawPathAndRest = rawAfterScheme.slice(rawAuthority.length);
  const rawPathname = rawPathAndRest.split(/[?#]/)[0];
  if (rawPathname && rawPathname.split('/').some((seg) => seg === '.' || seg === '..')) {
    return fail(`Invalid ${context}: Dot path segments are not allowed.`);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return fail(`Malformed ${context}: Unable to parse URL.`);
  }

  if (parsed.username || parsed.password) {
    return fail(`Invalid ${context}: Embedded credentials are not allowed.`);
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return fail(`Unsupported protocol "${parsed.protocol}" for ${context}.`);
  }

  if (hasAmbiguousHostForm(authCheck.rawHost, parsed.hostname)) {
    return fail(`Malformed or ambiguous host in ${context}.`);
  }

  const isLocalHost = isLocalDevHostname(parsed.hostname);

  if (parsed.protocol === 'http:') {
    if (!isLocalHost) {
      return fail(
        `Insecure ${context}: Remote URLs must use HTTPS. HTTP is only allowed for localhost, 127.0.0.1, or ::1.`
      );
    }
    if (!allowLocalHttp) {
      return fail(
        `Insecure ${context}: HTTP URLs for local hosts require the application to run on a local development origin.`
      );
    }
  }

  const pathSegments = (parsed.pathname || '').split('/');
  if (pathSegments.some((seg) => seg === '.' || seg === '..')) {
    return fail(`Invalid ${context}: Dot path segments are not allowed.`);
  }

  if (!allowQueryAndHash && (parsed.search || parsed.hash)) {
    return fail(`Invalid ${context}: Query strings and hash fragments are not allowed.`);
  }

  if (allowQueryAndHash) {
    return {
      ok: true,
      empty: false,
      url: parsed.toString(),
      isLocalHost,
      hostname: parsed.hostname,
      protocol: parsed.protocol,
      error: null,
    };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const normalizedUrl = `${parsed.origin}${cleanPath === '/' ? '' : cleanPath}`;
  return {
    ok: true,
    empty: false,
    url: normalizedUrl,
    isLocalHost,
    hostname: parsed.hostname,
    protocol: parsed.protocol,
    error: null,
  };
}

/**
 * Validate a backend API base URL (HTTPS remote, HTTP strictly localhost/127.0.0.1/::1, no query/hash).
 */
export function validateBackendUrl(rawUrl, options = {}) {
  return parseAndValidateSecureUrl(rawUrl, {
    context: options.context || 'backend URL',
    allowQueryAndHash: false,
    allowLocalHttp: options.allowLocalHttp !== undefined ? options.allowLocalHttp : true,
  });
}

/**
 * Return validated backend URL or empty string if invalid/insecure.
 */
export function sanitizeBackendUrl(rawUrl, options = {}) {
  const res = validateBackendUrl(rawUrl, options);
  return res.ok ? res.url : '';
}

/**
 * Return true strictly when the URL is a valid local development loopback URL.
 */
export function isLoopbackBackendUrl(rawUrl) {
  const res = validateBackendUrl(rawUrl);
  return Boolean(res.ok && res.isLocalHost);
}

/**
 * Resolve backend URL configured via environment variables without ever falling back to
 * an insecure/invalid URL or silently ignoring an explicitly invalid configured value.
 *
 * @param {Record<string, unknown> | null | undefined} envObj
 * @param {string} defaultUrl
 * @returns {{ ok: boolean, url: string, error: string | null, configured: boolean }}
 */
export function resolveConfiguredBackendEnv(envObj, defaultUrl) {
  const rawApi = envObj?.VITE_API_URL;
  const rawConv = envObj?.VITE_CONVERSION_API_URL;

  const hasApi = typeof rawApi === 'string' && rawApi.trim().length > 0;
  const hasConv = typeof rawConv === 'string' && rawConv.trim().length > 0;

  if (hasApi || hasConv) {
    const sourceVar = hasApi ? 'VITE_API_URL' : 'VITE_CONVERSION_API_URL';
    const rawCandidate = hasApi ? rawApi : rawConv;
    const res = validateBackendUrl(rawCandidate, { context: sourceVar });
    if (!res.ok) {
      return {
        ok: false,
        url: '',
        error: res.error,
        configured: true,
      };
    }
    return {
      ok: true,
      url: res.url,
      error: null,
      configured: true,
    };
  }

  const defaultCheck = validateBackendUrl(defaultUrl, { context: 'default backend URL' });
  if (!defaultCheck.ok) {
    return {
      ok: false,
      url: '',
      error: defaultCheck.error,
      configured: false,
    };
  }
  return {
    ok: true,
    url: defaultCheck.url,
    error: null,
    configured: false,
  };
}

/**
 * Validate an advertisement image or destination URL.
 * Requires HTTPS in production and allows HTTP only when the application itself
 * is running on a recognized local development origin (failing closed otherwise).
 */
export function validateAdUrl(rawUrl, options = {}) {
  const isLocalOrigin = isLocalDevelopmentAppOrigin(options.appLocation);
  const allowLocalHttp =
    options.allowLocalHttp !== undefined
      ? Boolean(options.allowLocalHttp) && isLocalOrigin
      : isLocalOrigin;

  return parseAndValidateSecureUrl(rawUrl, {
    context: options.context || 'advertisement URL',
    allowQueryAndHash: true,
    allowLocalHttp,
  });
}

/**
 * Return validated advertisement URL or empty string when invalid/insecure.
 */
export function sanitizeAdUrl(rawUrl, options = {}) {
  const res = validateAdUrl(rawUrl, options);
  return res.ok ? res.url : '';
}
