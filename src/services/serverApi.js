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

const JOB_POLL_INTERVAL_MS = 2500;
const JOB_MAX_WAIT_MS = 360000;

/**
 * Fetch helper with per-request AbortController timeout.
 */
async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Extract detail message from an error JSON response when available.
 */
async function readErrorDetail(res, fallback) {
  try {
    const errJson = await res.json();
    return errJson.detail || errJson.error || fallback;
  } catch {
    return fallback;
  }
}

/**
 * Enqueues an async Word/PDF conversion job, polls GET /api/jobs/{job_id}
 * every 2500ms, and downloads the converted file once status === "done".
 */
async function runAsyncConversionJob(endpoint, file, defaultFilename, onProgress) {
  const formData = new FormData();
  formData.append('file', file);

  const enqueueRes = await callPrecisionServer(endpoint, formData, onProgress, 120000);
  const enqueueData = await enqueueRes.json();
  const jobId = enqueueData?.job_id;
  if (!jobId) {
    throw new Error('Precision server did not return a conversion job ID.');
  }

  const apiUrl = getApiUrl();
  const deadline = Date.now() + JOB_MAX_WAIT_MS;
  let consecutiveNetworkErrors = 0;

  while (Date.now() < deadline) {
    if (onProgress) {
      onProgress('Converting document...');
    }

    let jobStatus = null;
    try {
      const pollRes = await fetchWithTimeout(`${apiUrl}/api/jobs/${encodeURIComponent(jobId)}`, {
        method: 'GET',
      }, 15000);
      consecutiveNetworkErrors = 0;

      if (!pollRes.ok) {
        const detail = await readErrorDetail(
          pollRes,
          `Failed to check conversion status (HTTP ${pollRes.status}).`
        );
        throw new Error(detail);
      }
      jobStatus = await pollRes.json();
    } catch (err) {
      // Fail immediately on explicit HTTP/application errors; tolerate brief network blips
      if (err.name !== 'AbortError' && !/failed to fetch|network/i.test(err.message || '')) {
        throw err;
      }
      consecutiveNetworkErrors += 1;
      if (consecutiveNetworkErrors >= 3) {
        throw new Error(`Lost connection while polling conversion status: ${err.message || 'Network error'}`);
      }
    }

    if (jobStatus?.status === 'done') {
      break;
    }
    if (jobStatus?.status === 'error') {
      throw new Error(jobStatus.error || 'Document conversion failed on the precision server.');
    }

    await new Promise((resolve) => setTimeout(resolve, JOB_POLL_INTERVAL_MS));
  }

  if (Date.now() >= deadline) {
    throw new Error('Document conversion timed out while waiting for the precision server.');
  }

  if (onProgress) {
    onProgress('Downloading converted document...');
  }

  let downloadRes;
  try {
    downloadRes = await fetchWithTimeout(
      `${apiUrl}/api/jobs/${encodeURIComponent(jobId)}/download`,
      { method: 'GET' },
      120000
    );
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Timed out while downloading converted document.');
    }
    throw new Error(`Network failure while downloading converted document: ${err.message || 'Connection failed'}`);
  }

  if (!downloadRes.ok) {
    const detail = await readErrorDetail(
      downloadRes,
      `Failed to download converted document (HTTP ${downloadRes.status}).`
    );
    throw new Error(detail);
  }

  const blob = await downloadRes.blob();
  const filename = extractFilename(downloadRes, defaultFilename);
  return { blob, filename, serverPowered: true };
}

/**
 * POST /api/word-to-pdf (async job + polling)
 */
export async function convertWordToPdf(file, onProgress) {
  const defaultName = `DOOM_PDF_${file.name.replace(/\.[^/.]+$/, '')}.pdf`;
  return await runAsyncConversionJob('/api/word-to-pdf', file, defaultName, onProgress);
}

/**
 * POST /api/pdf-to-word (async job + polling)
 */
export async function convertPdfToWord(file, onProgress) {
  const defaultName = `DOOM_PDF_${file.name.replace(/\.[^/.]+$/, '')}.docx`;
  return await runAsyncConversionJob('/api/pdf-to-word', file, defaultName, onProgress);
}

/**
 * POST /api/pdf-layout
 * Extracts paragraph blocks for a single 1-indexed page_num.
 * Returns { page, page_num, total_pages, width, height, blocks }
 */
export async function getPdfLayoutOnServer(file, pageNum = 1, onProgress) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('page_num', String(pageNum));

  const res = await callPrecisionServer('/api/pdf-layout', formData, onProgress, 45000);
  return await res.json();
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
 * POST /api/pdf-edit
 * Accepts original PDF file + edits JSON array
 */
export async function applyPdfEditsOnServer(file, editsList, onProgress) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('edits', JSON.stringify(editsList));

  const res = await callPrecisionServer('/api/pdf-edit', formData, onProgress, 60000);
  const blob = await res.blob();
  const filename = extractFilename(res, `DOOM_PDF_${file.name.replace(/\.[^/.]+$/, '')}_edited.pdf`);
  return { blob, filename, serverPowered: true };
}
