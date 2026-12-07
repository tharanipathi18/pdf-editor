/**
 * DOOM PDF — Word ↔ PDF Document Conversion Engine
 * =================================================
 * Runs exclusively on the dedicated Python/LibreOffice microservice:
 *   - Word -> PDF: Native LibreOffice Headless with font metrics matching MS Word 1:1.
 *   - PDF -> Word: pdf2docx layout, table, margin, and typography reconstruction.
 *
 * No client-side fallback: high-precision vector and formatting fidelity guaranteed.
 */

import { convertWordToPdf, convertPdfToWord, convertPptToPdf } from '../services/serverApi.js';

/**
 * Convert PDF to editable Word document (.docx) via dedicated backend engine.
 * @param {File} file
 * @param {object} [options]
 * @param {(status: string) => void} [onProgress]
 * @returns {Promise<{ blob: Blob, filename: string, serverPowered: boolean }>}
 */
export async function pdfToWord(file, options = {}, onProgress) {
  let opts = options;
  let progressCb = onProgress;
  if (typeof options === 'function') {
    progressCb = options;
    opts = {};
  }
  return await convertPdfToWord(file, { mode: opts?.mode || 'text' }, progressCb);
}

/**
 * Convert Word (.docx / .doc) to vector PDF via dedicated LibreOffice headless engine.
 * @param {File} file
 * @param {(status: string) => void} [onProgress]
 * @returns {Promise<{ blob: Blob, filename: string, serverPowered: boolean }>}
 */
export async function wordToPdf(file, onProgress) {
  return await convertWordToPdf(file, onProgress);
}

/**
 * Convert PowerPoint (.ppt / .pptx) to vector PDF via dedicated LibreOffice Impress engine.
 * @param {File} file
 * @param {(status: string) => void} [onProgress]
 * @returns {Promise<{ blob: Blob, filename: string, serverPowered: boolean }>}
 */
export async function pptToPdf(file, onProgress) {
  return await convertPptToPdf(file, onProgress);
}

export { convertWordToPdf, convertPdfToWord, convertPptToPdf };
