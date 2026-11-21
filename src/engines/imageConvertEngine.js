import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { loadPdfDocument, renderPageToCanvas } from './pdfjsSetup.js';

/**
 * Converts an image file (PNG/JPG/WebP) to JPEG Uint8Array via an offscreen canvas.
 * @param {File} file 
 * @returns {Promise<{ bytes: Uint8Array, width: number, height: number, isPng: boolean }>}
 */
async function processImageFile(file) {
  const isPng = file.type === 'image/png' || file.name.toLowerCase().endsWith('.png');
  const isJpg = file.type === 'image/jpeg' || file.name.toLowerCase().endsWith('.jpg') || file.name.toLowerCase().endsWith('.jpeg');

  if (isPng || isJpg) {
    const rawBuffer = await file.arrayBuffer();
    // Get natural image dimensions using Image bitmap or HTMLImageElement
    const imgBitmap = await createImageBitmap(new Blob([rawBuffer]));
    return {
      bytes: new Uint8Array(rawBuffer),
      width: imgBitmap.width,
      height: imgBitmap.height,
      isPng,
    };
  }

  // Fallback for WebP or other browser-supported formats: render to canvas and export JPEG
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      canvas.toBlob(async (blob) => {
        if (!blob) return reject(new Error('Failed to convert image format'));
        const buffer = await blob.arrayBuffer();
        resolve({
          bytes: new Uint8Array(buffer),
          width: canvas.width,
          height: canvas.height,
          isPng: false,
        });
      }, 'image/jpeg', 0.95);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Failed to load image "${file.name}"`));
    };
    img.src = url;
  });
}

/**
 * Converts multiple image files (JPG, PNG, WebP) into a single PDF.
 * @param {File[]} files 
 * @param {{ orientation?: 'portrait' | 'landscape' | 'auto', margins?: 'none' | 'small' | 'large' }} options 
 * @returns {Promise<{ blob: Blob, filename: string }>}
 */
export async function jpgToPdf(files, options = {}) {
  if (!files || files.length === 0) {
    throw new Error('Please select at least one image file to convert.');
  }

  const pdfDoc = await PDFDocument.create();
  const marginSize = options.margins === 'large' ? 36 : options.margins === 'small' ? 18 : 0;

  for (const file of files) {
    const { bytes, width: imgWidth, height: imgHeight, isPng } = await processImageFile(file);
    const embeddedImg = isPng ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);

    // Page dimensions
    let pageWidth = imgWidth + marginSize * 2;
    let pageHeight = imgHeight + marginSize * 2;

    if (options.orientation === 'portrait' && pageWidth > pageHeight) {
      // Rotate orientation
      const temp = pageWidth;
      pageWidth = pageHeight;
      pageHeight = temp;
    } else if (options.orientation === 'landscape' && pageHeight > pageWidth) {
      const temp = pageWidth;
      pageWidth = pageHeight;
      pageHeight = temp;
    }

    const page = pdfDoc.addPage([pageWidth, pageHeight]);

    // Calculate fitted position
    const availableWidth = pageWidth - marginSize * 2;
    const availableHeight = pageHeight - marginSize * 2;
    const scale = Math.min(availableWidth / imgWidth, availableHeight / imgHeight);

    const drawWidth = imgWidth * scale;
    const drawHeight = imgHeight * scale;
    const x = marginSize + (availableWidth - drawWidth) / 2;
    const y = marginSize + (availableHeight - drawHeight) / 2;

    page.drawImage(embeddedImg, {
      x,
      y,
      width: drawWidth,
      height: drawHeight,
    });
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const baseName = files[0].name.replace(/\.[^/.]+$/, '');
  return { blob, filename: `DOOM_PDF_${baseName}_converted.pdf` };
}

/**
 * Converts all pages of a PDF document into high-resolution JPG images.
 * @param {File} file 
 * @param {{ scale?: number, quality?: number }} options 
 * @returns {Promise<{ blob: Blob, filename: string, isZip: boolean }>}
 */
export async function pdfToJpg(file, options = { scale: 1.5, quality: 0.92 }) {
  const arrayBuffer = await file.arrayBuffer();
  const pdfDoc = await loadPdfDocument(arrayBuffer);
  const totalPages = pdfDoc.numPages;
  const baseName = file.name.replace(/\.[^/.]+$/, '');

  if (totalPages === 1) {
    // Single page directly as a JPG
    const canvas = await renderPageToCanvas(pdfDoc, 1, options.scale || 1.5);
    const jpgBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', options.quality || 0.92));
    return { blob: jpgBlob, filename: `DOOM_PDF_${baseName}_page_1.jpg`, isZip: false };
  }

  // Multi-page bundled into a zip archive
  const zip = new JSZip();

  for (let i = 1; i <= totalPages; i++) {
    const canvas = await renderPageToCanvas(pdfDoc, i, options.scale || 1.5);
    const jpgBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', options.quality || 0.92));
    const jpgBuffer = await jpgBlob.arrayBuffer();
    zip.file(`${baseName}_page_${i}.jpg`, jpgBuffer);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  return { blob: zipBlob, filename: `DOOM_PDF_${baseName}_images.zip`, isZip: true };
}
