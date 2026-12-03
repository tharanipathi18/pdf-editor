/**
 * DOOM PDF — Production Precision Server API Client
 * ==================================================
 * Direct client for the 3 precision tools:
 *   - Word -> PDF (LibreOffice Headless)
 *   - PDF -> Word (pdf2docx)
 *   - Direct PDF Text Editor (PyMuPDF inspect & apply-edits)
 *
 * Runs exclusively on the Python backend with zero browser fallback.
 * Includes sleeping server wake-up polling and robust error handling.
 */

import { APP_CONFIG } from '../config/appConfig.js';

export const SERVER_TOOLS = ['pdf-to-word', 'word-to-pdf', 'edit-pdf'];

export function getApiUrl() {
  const url = APP_CONFIG?.apiUrl || APP_CONFIG?.conversionApiUrl || '';
  return url ? url.replace(/\/$/, '') : '';
}

const WAKE_STORAGE_KEY = 'doom_server_woken';

/**
 * Silent, non-blocking wake-up ping on initial site visit.
 * Fires once per browser session (guarded via sessionStorage) with a 65s timeout
 * so cold Render instances can finish booting without disrupting the UI.
 */
export async function wakePrecisionServer() {
  try {
    const apiUrl = getApiUrl();
    if (!apiUrl) return;

    if (typeof sessionStorage !== 'undefined') {
      if (sessionStorage.getItem(WAKE_STORAGE_KEY)) return;
      sessionStorage.setItem(WAKE_STORAGE_KEY, '1');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 65000);
    try {
      await fetch(`${apiUrl}/health`, {
        method: 'GET',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Swallow errors silently so UI is never disrupted
  }
}

/**
 * Ping /health endpoint.
 * Returns true if server responds with status "ok" or "healthy".
 */
export async function pingHealth(apiUrl, timeoutMs = 4000) {
  if (!apiUrl) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${apiUrl}/health`, {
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
 * Ensures the precision server is awake (polling with retries if sleeping on Hugging Face / Render).
 */
export async function ensureServerAwake(apiUrl, onProgress, maxAttempts = 3) {
  if (!apiUrl) {
    throw new Error(
      'Precision server URL is not configured. Please set VITE_API_URL in your environment.'
    );
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const isAwake = await pingHealth(apiUrl, 4000);
    if (isAwake) return true;

    if (attempt < maxAttempts) {
      if (onProgress) {
        onProgress(
          `Waking up precision server (attempt ${attempt}/${maxAttempts})... This may take a few seconds.`
        );
      }
      // Wait 3 seconds before next retry to give cold containers time to boot
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  throw new Error(
    'Unable to connect to the DOOM PDF precision server. The server may be booting up or offline. Please check your connection and retry.'
  );
}

/**
 * Executes a direct API request to the precision backend with timeout and error handling.
 */
export async function callPrecisionServer(endpoint, formData, onProgress, timeoutMs = 120000) {
  const apiUrl = getApiUrl();
  await ensureServerAwake(apiUrl, onProgress);

  if (onProgress) {
    onProgress('Processing on DOOM Precision Engine...');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res;
  try {
    res = await fetch(`${apiUrl}${endpoint}`, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`Operation timed out on the precision conversion server (${Math.round(timeoutMs / 1000)}s limit).`);
    }
    throw new Error(`Network failure while contacting precision server: ${err.message || 'Connection failed'}`);
  } finally {
    clearTimeout(timer);
  }

  // Handle client/input errors (4xx)
  if (res.status >= 400 && res.status < 500) {
    let detailMessage = `Request rejected (HTTP ${res.status})`;
    try {
      const errJson = await res.json();
      detailMessage = errJson.detail || detailMessage;
    } catch {
      // not JSON
    }
    throw new Error(detailMessage);
  }

  // Handle server errors (5xx)
  if (!res.ok) {
    let detailMessage = `Precision server error (HTTP ${res.status})`;
    try {
      const errJson = await res.json();
      detailMessage = errJson.detail || detailMessage;
    } catch {
      // not JSON
    }
    throw new Error(detailMessage);
  }

  return res;
}

/**
 * Extract filename from Content-Disposition header.
 */
function extractFilename(res, defaultName) {
  const cd = res.headers.get('content-disposition');
  if (cd) {
    const match = cd.match(/filename="?([^";\n]+)"?/i);
    if (match && match[1]) return match[1];
  }
  return defaultName;
}

/**
 * POST /api/word-to-pdf
 */
export async function convertWordToPdf(file, onProgress) {
  const formData = new FormData();
  formData.append('file', file);

  const res = await callPrecisionServer('/api/word-to-pdf', formData, onProgress, 120000);
  const blob = await res.blob();
  const filename = extractFilename(res, `DOOM_PDF_${file.name.replace(/\.[^/.]+$/, '')}.pdf`);
  return { blob, filename, serverPowered: true };
}

/**
 * POST /api/pdf-to-word
 */
export async function convertPdfToWord(file, onProgress) {
  const formData = new FormData();
  formData.append('file', file);

  const res = await callPrecisionServer('/api/pdf-to-word', formData, onProgress, 120000);
  const blob = await res.blob();
  const filename = extractFilename(res, `DOOM_PDF_${file.name.replace(/\.[^/.]+$/, '')}.docx`);
  return { blob, filename, serverPowered: true };
}

/**
 * POST /api/inspect-pdf
 * Returns { pages: [{ page, width, height, preview, spans }] }
 */
export async function inspectPdfOnServer(file, onProgress) {
  const formData = new FormData();
  formData.append('file', file);

  const res = await callPrecisionServer('/api/inspect-pdf', formData, onProgress, 45000);
  const data = await res.json();
  return data.pages || [];
}

/**
 * POST /api/apply-pdf-edits
 * Accepts original PDF file + edits JSON array
 */
export async function applyPdfEditsOnServer(file, editsList, onProgress) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('edits', JSON.stringify(editsList));

  const res = await callPrecisionServer('/api/apply-pdf-edits', formData, onProgress, 60000);
  const blob = await res.blob();
  const filename = extractFilename(res, `DOOM_PDF_${file.name.replace(/\.[^/.]+$/, '')}_edited.pdf`);
  return { blob, filename, serverPowered: true };
}
