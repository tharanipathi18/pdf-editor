/**
 * Format bytes to human readable string (KB, MB)
 */
export function formatBytes(bytes, decimals = 1) {
  if (!+bytes) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

const INVALID_FILENAME_CHARS_RE = /[\\/:*?"<>|]/g;

/**
 * Strip OS-invalid filename characters while preserving spaces, dots, dashes, and underscores.
 */
export function sanitizeFilenameStem(raw) {
  return String(raw ?? '').replace(INVALID_FILENAME_CHARS_RE, '');
}

/**
 * Split a filename into sanitized stem and lowercase extension.
 */
export function splitFilename(filename, fallbackExt = '.pdf') {
  const safeName = String(filename || '').trim();
  if (!safeName) {
    return { stem: 'document', ext: fallbackExt };
  }
  const lastDot = safeName.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === safeName.length - 1) {
    return { stem: sanitizeFilenameStem(safeName) || 'document', ext: fallbackExt };
  }
  return {
    stem: sanitizeFilenameStem(safeName.slice(0, lastDot)) || 'document',
    ext: safeName.slice(lastDot).toLowerCase(),
  };
}

/**
 * Resolve final sanitized download filename, falling back to "document" if stem is empty.
 */
export function resolveOutputFilename(stem, ext = '.pdf') {
  const cleaned = sanitizeFilenameStem(stem).trim();
  const normalizedExt = ext && ext.startsWith('.') ? ext : `.${ext || 'pdf'}`;
  return `${cleaned || 'document'}${normalizedExt}`;
}

