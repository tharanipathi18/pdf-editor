/**
 * DOOM PDF — Production Server API Client
 * ========================================
 * Wraps pre-flight health probe (/health) and precision conversions (/api/*).
 * Falls back to browser engine automatically on timeout, network error, or 5xx.
 * Surfacing 4xx errors directly to the user without falling back.
 */

import { APP_CONFIG } from '../config/appConfig.js';

/** Tools that support high-fidelity server execution */
export const SERVER_TOOLS = ['pdf-to-word', 'word-to-pdf', 'edit-pdf'];

/**
 * Pre-flight health probe: 3-second timeout.
 * Returns true if server is online, false otherwise.
 */
export async function pingHealth(apiUrl, timeoutMs = 3000) {
  if (!apiUrl) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${apiUrl.replace(/\/$/, '')}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data && (data.status === 'ok' || data.status === 'healthy');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Upload payload with AbortController timeout (default 50 seconds).
 */
export async function uploadToServer(apiUrl, endpoint, formData, timeoutMs = 50000) {
  const url = `${apiUrl.replace(/\/$/, '')}${endpoint}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes server-powered tool with automatic, seamless fallback to browser engine.
 *
 * Rules:
 *   1. Check /health (3s timeout). If offline -> browser fallback + onFallback('server-unavailable').
 *   2. Upload to server (50s timeout) showing "Processing on secure server...".
 *   3. If 4xx -> throw user error with server detail (no fallback, bad input).
 *   4. If network error, timeout, or 5xx -> browser fallback + onFallback('upload-failed').
 *   5. On success -> return { blob, filename, serverPowered: true }.
 *
 * @param {string|null} apiUrl
 * @param {string} endpoint
 * @param {FormData} formData
 * @param {() => Promise<{ blob: Blob, filename: string }>} browserFallback
 * @param {(reason: 'server-unavailable' | 'upload-failed') => void} [onFallback]
 * @returns {Promise<{ blob: Blob, filename: string, serverPowered?: boolean }>}
 */
export async function withServerFallback(apiUrl, endpoint, formData, browserFallback, onFallback) {
  if (!apiUrl) {
    const result = await browserFallback();
    return { ...result, serverPowered: false };
  }

  // 1. Health check (3s timeout)
  const isHealthy = await pingHealth(apiUrl, 3000);
  if (!isHealthy) {
    if (onFallback) onFallback('server-unavailable');
    const result = await browserFallback();
    return { ...result, serverPowered: false };
  }

  // 2. Upload with 50s timeout
  let res;
  try {
    res = await uploadToServer(apiUrl, endpoint, formData, 50000);
  } catch {
    // Network failure, timeout expired, or connection reset
    if (onFallback) onFallback('upload-failed');
    const result = await browserFallback();
    return { ...result, serverPowered: false };
  }

  // 3. 4xx error: bad request, password-protected PDF, file too large, etc.
  if (res.status >= 400 && res.status < 500) {
    let detailMessage = `Request rejected with status ${res.status}`;
    try {
      const errJson = await res.json();
      detailMessage = errJson.detail || detailMessage;
    } catch {
      // not JSON
    }
    throw new Error(detailMessage);
  }

  // 4. 5xx error: internal server error -> fall back to browser
  if (!res.ok) {
    if (onFallback) onFallback('upload-failed');
    const result = await browserFallback();
    return { ...result, serverPowered: false };
  }

  // 5. Successful conversion / processing
  const blob = await res.blob();
  let filename = 'DOOM_PDF_converted';
  const disposition = res.headers.get('content-disposition');
  if (disposition) {
    const match = disposition.match(/filename="?([^";\n]+)"?/i);
    if (match && match[1]) {
      filename = match[1];
    }
  }

  return { blob, filename, serverPowered: true };
}

export function getApiUrl() {
  return APP_CONFIG?.apiUrl || APP_CONFIG?.conversionApiUrl || null;
}
