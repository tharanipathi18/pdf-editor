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
import { validateBackendUrl } from '../lib/urlSecurity.js';

export const SERVER_WAKING_MESSAGE =
  'Conversion server is waking up (this can take ~30s). Please wait a moment and try again.';

const PDF_MIME_TYPE = 'application/pdf';
const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function getApiUrl() {
  return APP_CONFIG.apiUrl || '';
}

export function getApiUrlError() {
  return APP_CONFIG.apiUrlError || null;
}

function getApiKey() {
  try {
    const envObj = typeof import.meta !== 'undefined' ? import.meta.env : undefined;
    return String(envObj?.VITE_API_KEY || '').trim();
  } catch {
    return '';
  }
}

function buildAuthHeaders(extraHeaders = {}) {
  const apiKey = getApiKey();
  if (!apiKey) return { ...extraHeaders };
  return {
    ...extraHeaders,
    'X-API-Key': apiKey,
  };
}

function assertValidBackendUrl(apiUrl) {
  const candidate = String(apiUrl || '').trim();
  if (!candidate) {
    throw new Error(
      getApiUrlError() ||
        'Precision server URL is not configured or failed HTTPS security validation.'
    );
  }
  const check = validateBackendUrl(candidate, { context: 'backend URL' });
  if (!check.ok) {
    throw new Error(check.error);
  }
  return check.url;
}

const WAKE_STORAGE_KEY = 'doom_server_woken';
const WAKE_TIMEOUT_MS = 35000;
const WAKE_MAX_ATTEMPTS = 4;
const DEPLOY_RETRY_ATTEMPTS = 3;
const DEPLOY_RETRY_DELAY_MS = 3000;
const TRANSIENT_DEPLOY_STATUSES = new Set([404, 502, 503, 504]);
const RECONNECT_MESSAGE = 'Conversion server is waking up (this can take ~30s)...';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Silent, non-blocking wake-up ping on initial site visit.
 * Fires once per browser session (guarded via sessionStorage) with a 65s timeout
 * so cold Render instances can finish booting without disrupting the UI.
 */
export async function wakePrecisionServer() {
  try {
    const rawUrl = getApiUrl();
    if (!rawUrl) return;
    const check = validateBackendUrl(rawUrl, { context: 'backend URL' });
    if (!check.ok) return;
    const apiUrl = check.url;

    // Intentional sessionStorage use: tracks whether this tab already sent the one-time
    // non-blocking /health wake-up ping so we don't spam Render on every navigation.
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
export async function pingHealth(apiUrl, timeoutMs = WAKE_TIMEOUT_MS) {
  const check = validateBackendUrl(apiUrl, { context: 'backend URL' });
  if (!check.ok) return false;
  const safeUrl = check.url;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${safeUrl}/health`, {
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
 * Ensures the precision server is awake (polling with retries if sleeping or rolling on Render).
 */
export async function ensureServerAwake(apiUrl, onProgress, maxAttempts = WAKE_MAX_ATTEMPTS) {
  const safeUrl = assertValidBackendUrl(apiUrl);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (onProgress && attempt > 1) {
      onProgress(`Waking precision server (${attempt}/${maxAttempts})...`);
    }
    const isAwake = await pingHealth(safeUrl, WAKE_TIMEOUT_MS);
    if (isAwake) return true;

    if (attempt < maxAttempts) {
      if (onProgress) {
        onProgress(
          `${RECONNECT_MESSAGE} (attempt ${attempt}/${maxAttempts})`
        );
      }
      // Wait 3 seconds before next retry to give cold or rolling containers time to boot
      await delay(DEPLOY_RETRY_DELAY_MS);
    }
  }

  throw new Error(SERVER_WAKING_MESSAGE);
}

/**
 * Shared fetch helper that retries transient deploy/rollout errors
 * (HTTP 404, 502, 503, 504 or network failures) up to 3 attempts with 3s backoff.
 */
async function fetchWithDeployRetry(url, options = {}, onProgress, timeoutMs = 120000) {
  for (let attempt = 1; attempt <= DEPLOY_RETRY_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (TRANSIENT_DEPLOY_STATUSES.has(res.status)) {
        if (attempt < DEPLOY_RETRY_ATTEMPTS) {
          if (onProgress) {
            onProgress(RECONNECT_MESSAGE);
          }
          await delay(DEPLOY_RETRY_DELAY_MS);
          continue;
        }
        throw new Error(SERVER_WAKING_MESSAGE);
      }

      return res;
    } catch (err) {
      clearTimeout(timer);

      if (err?.name === 'AbortError') {
        throw new Error(SERVER_WAKING_MESSAGE);
      }

      if (err?.message === SERVER_WAKING_MESSAGE) {
        throw err;
      }

      if (attempt < DEPLOY_RETRY_ATTEMPTS) {
        if (onProgress) {
          onProgress(RECONNECT_MESSAGE);
        }
        await delay(DEPLOY_RETRY_DELAY_MS);
        continue;
      }

      throw new Error(SERVER_WAKING_MESSAGE);
    }
  }

  throw new Error(SERVER_WAKING_MESSAGE);
}

/**
 * Executes a direct API request to the precision backend with deploy retry, timeout, and error handling.
 */
export async function callPrecisionServer(endpoint, formData, onProgress, timeoutMs = 120000) {
  const apiUrl = assertValidBackendUrl(getApiUrl());
  await ensureServerAwake(apiUrl, onProgress);

  if (onProgress) {
    onProgress('Processing on DOOM Precision Engine...');
  }

  const res = await fetchWithDeployRetry(
    `${apiUrl}${endpoint}`,
    {
      method: 'POST',
      headers: buildAuthHeaders(),
      body: formData,
    },
    onProgress,
    timeoutMs
  );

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
 * Validate non-empty binary download response and guarantee expected document MIME type.
 */
async function ensureTypedDocumentBlob(rawBlob, expectedMimeType, fallbackErrorMessage) {
  if (!rawBlob || rawBlob.size === 0) {
    throw new Error(fallbackErrorMessage || 'Precision server returned an empty document.');
  }

  const rawType = String(rawBlob.type || '').toLowerCase();
  if (rawType.includes('application/json') || rawType.includes('text/html') || rawType.includes('text/plain')) {
    let detail = fallbackErrorMessage || 'Precision server returned an error instead of a document.';
    try {
      const text = await rawBlob.text();
      const parsed = JSON.parse(text);
      if (parsed?.detail || parsed?.error) {
        detail = parsed.detail || parsed.error;
      }
    } catch {
      // Keep fallback message when response body is non-JSON text/HTML
    }
    throw new Error(detail);
  }

  if (expectedMimeType && rawType !== expectedMimeType.toLowerCase()) {
    return new Blob([rawBlob], { type: expectedMimeType });
  }

  return rawBlob;
}

/**
 * Polls GET /api/jobs/{job_id} and downloads the completed conversion artifact.
 */
async function pollAndDownloadJob(jobId, defaultFilename, onProgress, options = {}) {
  const apiUrl = assertValidBackendUrl(getApiUrl());
  const deadline = Date.now() + JOB_MAX_WAIT_MS;
  let consecutiveNetworkErrors = 0;
  let jobMeta = {
    ocrPages: [],
    imageOnlyPages: [],
    fontSubstitutions: {},
    failedPages: [],
  };

  while (Date.now() < deadline) {
    if (onProgress) {
      onProgress('Converting document...');
    }

    let jobStatus = null;
    try {
      const pollRes = await fetchWithTimeout(`${apiUrl}/api/jobs/${encodeURIComponent(jobId)}`, {
        method: 'GET',
      }, 15000);

      if (TRANSIENT_DEPLOY_STATUSES.has(pollRes.status)) {
        consecutiveNetworkErrors += 1;
        if (onProgress) {
          onProgress(RECONNECT_MESSAGE);
        }
        if (consecutiveNetworkErrors >= DEPLOY_RETRY_ATTEMPTS) {
          throw new Error(SERVER_WAKING_MESSAGE);
        }
        await delay(DEPLOY_RETRY_DELAY_MS);
        continue;
      }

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
      const isTransientErr =
        err?.name === 'AbortError' ||
        /failed to fetch|network/i.test(err?.message || '') ||
        err?.message === SERVER_WAKING_MESSAGE;
      if (!isTransientErr) {
        throw err;
      }
      if (err?.message === SERVER_WAKING_MESSAGE) {
        throw err;
      }
      consecutiveNetworkErrors += 1;
      if (onProgress) {
        onProgress(RECONNECT_MESSAGE);
      }
      if (consecutiveNetworkErrors >= DEPLOY_RETRY_ATTEMPTS) {
        throw new Error(SERVER_WAKING_MESSAGE);
      }
      await delay(DEPLOY_RETRY_DELAY_MS);
      continue;
    }

    if (jobStatus?.status === 'done') {
      jobMeta = {
        ocrPages: Array.isArray(jobStatus.ocr_pages) ? jobStatus.ocr_pages : [],
        imageOnlyPages: Array.isArray(jobStatus.image_only_pages) ? jobStatus.image_only_pages : [],
        fontSubstitutions:
          jobStatus.font_substitutions && typeof jobStatus.font_substitutions === 'object'
            ? jobStatus.font_substitutions
            : {},
        failedPages: Array.isArray(jobStatus.failed_pages) ? jobStatus.failed_pages : [],
      };
      break;
    }
    if (jobStatus?.status === 'error') {
      throw new Error(jobStatus.error || 'Document conversion failed on the precision server.');
    }

    await delay(JOB_POLL_INTERVAL_MS);
  }

  if (Date.now() >= deadline) {
    throw new Error(SERVER_WAKING_MESSAGE);
  }

  if (onProgress) {
    onProgress('Downloading converted document...');
  }

  const downloadRes = await fetchWithDeployRetry(
    `${apiUrl}/api/jobs/${encodeURIComponent(jobId)}/download`,
    { method: 'GET' },
    onProgress,
    120000
  );

  if (!downloadRes.ok) {
    const detail = await readErrorDetail(
      downloadRes,
      `Failed to download converted document (HTTP ${downloadRes.status}).`
    );
    throw new Error(detail);
  }

  const rawBlob = await downloadRes.blob();
  const blob = await ensureTypedDocumentBlob(
    rawBlob,
    options?.expectedMimeType,
    'Converted document download returned invalid or empty data.'
  );
  const filename = extractFilename(downloadRes, defaultFilename);
  return {
    blob,
    filename,
    serverPowered: true,
    ocrPages: jobMeta.ocrPages,
    imageOnlyPages: jobMeta.imageOnlyPages,
    fontSubstitutions: jobMeta.fontSubstitutions,
    failedPages: jobMeta.failedPages,
  };
}

/**
 * Enqueues an async Word/PDF conversion job, polls GET /api/jobs/{job_id}
 * every 2500ms, and downloads the converted file once status === "done".
 */
async function runAsyncConversionJob(endpoint, file, defaultFilename, onProgress, options = {}) {
  const formData = new FormData();
  formData.append('file', file);
  if (options?.mode) {
    formData.append('mode', options.mode);
  }

  const enqueueRes = await callPrecisionServer(endpoint, formData, onProgress, 120000);
  const enqueueData = await enqueueRes.json();
  const jobId = enqueueData?.job_id;
  if (!jobId) {
    throw new Error('Precision server did not return a conversion job ID.');
  }

  return await pollAndDownloadJob(jobId, defaultFilename, onProgress, options);
}

/**
 * POST /api/word-to-pdf (async job + polling)
 */
export async function convertWordToPdf(file, onProgress) {
  const defaultName = `DOOM_PDF_${String(file?.name || 'document').replace(/\.[^/.]+$/, '')}.pdf`;
  return await runAsyncConversionJob('/api/word-to-pdf', file, defaultName, onProgress, {
    expectedMimeType: PDF_MIME_TYPE,
  });
}

/**
 * POST /api/ppt-to-pdf (returns PDF FileResponse directly, or polls if 202 async job)
 */
export async function convertPptToPdf(file, onProgress) {
  const defaultName = `DOOM_PDF_${String(file?.name || 'presentation').replace(/\.[^/.]+$/, '')}.pdf`;
  const formData = new FormData();
  formData.append('file', file);

  const res = await callPrecisionServer('/api/ppt-to-pdf', formData, onProgress, 180000);
  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  if (res.status === 202 || contentType.includes('application/json')) {
    const enqueueData = await res.json();
    const jobId = enqueueData?.job_id;
    if (!jobId) {
      throw new Error(enqueueData?.detail || 'Precision server did not return a conversion job ID.');
    }
    return await pollAndDownloadJob(jobId, defaultName, onProgress, {
      expectedMimeType: PDF_MIME_TYPE,
    });
  }

  const rawBlob = await res.blob();
  const blob = await ensureTypedDocumentBlob(
    rawBlob,
    PDF_MIME_TYPE,
    'Converted PowerPoint PDF returned invalid or empty data.'
  );
  const filename = extractFilename(res, defaultName);
  return { blob, filename, serverPowered: true };
}

/**
 * POST /api/pdf-to-word (async job + polling)
 */
export async function convertPdfToWord(file, optionsOrProgress = {}, maybeOnProgress) {
  let options = optionsOrProgress;
  let onProgress = maybeOnProgress;
  if (typeof optionsOrProgress === 'function') {
    onProgress = optionsOrProgress;
    options = {};
  }
  const mode = options?.mode === 'visual' ? 'visual' : 'text';
  const defaultName = `DOOM_PDF_${String(file?.name || 'document').replace(/\.[^/.]+$/, '')}.docx`;
  return await runAsyncConversionJob('/api/pdf-to-word', file, defaultName, onProgress, {
    mode,
    expectedMimeType: DOCX_MIME_TYPE,
  });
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
 * POST /api/pdf-edit
 * Accepts original PDF file + edits JSON array
 */
export async function applyPdfEditsOnServer(file, editsList, onProgress) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('edits', JSON.stringify(editsList));

  const res = await callPrecisionServer('/api/pdf-edit', formData, onProgress, 60000);
  const rawBlob = await res.blob();
  const blob = await ensureTypedDocumentBlob(
    rawBlob,
    PDF_MIME_TYPE,
    'Edited PDF download returned invalid or empty data.'
  );
  const filename = extractFilename(
    res,
    `DOOM_PDF_${String(file?.name || 'document').replace(/\.[^/.]+$/, '')}_edited.pdf`
  );
  return { blob, filename, serverPowered: true };
}
