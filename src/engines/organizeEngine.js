import { PDFDocument, degrees } from 'pdf-lib';
import JSZip from 'jszip';
import { loadPdfDocument, renderPageToCanvas } from './pdfjsSetup.js';

/**
 * Parses page range string like "1-3, 5, 8-10" into 0-indexed page numbers.
 * @param {string} rangeStr 
 * @param {number} totalPages 
 * @returns {number[]} array of 0-indexed page numbers
 */
export function parsePageRange(rangeStr, totalPages) {
  if (!rangeStr || !rangeStr.trim()) {
    return Array.from({ length: totalPages }, (_, i) => i);
  }

  const pages = new Set();
  const parts = rangeStr.split(',').map((p) => p.trim()).filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-').map((s) => parseInt(s.trim(), 10));
      const start = Math.max(1, isNaN(startStr) ? 1 : startStr);
      const end = Math.min(totalPages, isNaN(endStr) ? totalPages : endStr);
      for (let p = start; p <= end; p++) {
        pages.add(p - 1);
      }
    } else {
      const p = parseInt(part, 10);
      if (!isNaN(p) && p >= 1 && p <= totalPages) {
        pages.add(p - 1);
      }
    }
  }

  const result = Array.from(pages).sort((a, b) => a - b);
  return result.length > 0 ? result : Array.from({ length: totalPages }, (_, i) => i);
}

/**
 * Loads a PDF and renders preview thumbnail data URLs for every page.
 * @param {File} file 
 * @returns {Promise<Array<{ pageNumber: number, dataUrl: string, width: number, height: number, rotation: number }>>}
 */
export async function getPdfThumbnails(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdfDoc = await loadPdfDocument(arrayBuffer);
  const numPages = pdfDoc.numPages;
  const thumbnails = [];

  for (let i = 1; i <= numPages; i++) {
    const canvas = await renderPageToCanvas(pdfDoc, i, 0.4);
    thumbnails.push({
      pageNumber: i,
      dataUrl: canvas.toDataURL('image/jpeg', 0.8),
      width: canvas.width,
      height: canvas.height,
      rotation: 0,
    });
  }

  return thumbnails;
}

/**
 * Re-organizes a PDF by applying page deletions, re-ordering, and rotations.
 * @param {File} file 
 * @param {Array<{ originalIndex: number, rotation: number }>} pagesConfig 
 * @returns {Promise<{ blob: Blob, filename: string }>}
 */
export async function organizePdf(file, pagesConfig) {
  const arrayBuffer = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const newPdf = await PDFDocument.create();

  for (const config of pagesConfig) {
    const [copiedPage] = await newPdf.copyPages(sourcePdf, [config.originalIndex]);
    if (config.rotation) {
      const currentRotation = copiedPage.getRotation().angle || 0;
      copiedPage.setRotation(degrees((currentRotation + config.rotation) % 360));
    }
    newPdf.addPage(copiedPage);
  }

  const pdfBytes = await newPdf.save();
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const baseName = file.name.replace(/\.[^/.]+$/, '');
  return { blob, filename: `DOOM_PDF_${baseName}_organized.pdf` };
}

/**
 * Splits a PDF by page ranges or into individual pages.
 * @param {File} file 
 * @param {{ splitMode: 'range' | 'all', range?: string }} options 
 * @returns {Promise<{ blob: Blob, filename: string, isZip: boolean }>}
 */
export async function splitPdf(file, options = { splitMode: 'range', range: '1-3' }) {
  const arrayBuffer = await file.arrayBuffer();
  const sourcePdf = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const totalPages = sourcePdf.getPageCount();
  const baseName = file.name.replace(/\.[^/.]+$/, '');

  if (options.splitMode === 'all' && totalPages > 1) {
    // Extract every page into a zip archive
    const zip = new JSZip();

    for (let i = 0; i < totalPages; i++) {
      const singlePdf = await PDFDocument.create();
      const [copiedPage] = await singlePdf.copyPages(sourcePdf, [i]);
      singlePdf.addPage(copiedPage);
      const pageBytes = await singlePdf.save();
      zip.file(`${baseName}_page_${i + 1}.pdf`, pageBytes);
    }

    const zipBlob = await zip.generateAsync({ type: 'blob' });
    return { blob: zipBlob, filename: `DOOM_PDF_${baseName}_split_pages.zip`, isZip: true };
  } else {
    // Extract specific range or single page
    const pageIndices = parsePageRange(options.range || '1', totalPages);
    const newPdf = await PDFDocument.create();
    const copiedPages = await newPdf.copyPages(sourcePdf, pageIndices);
    copiedPages.forEach((page) => newPdf.addPage(page));

    const pdfBytes = await newPdf.save();
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    return { blob, filename: `DOOM_PDF_${baseName}_split.pdf`, isZip: false };
  }
}
