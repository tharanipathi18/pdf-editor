// Ensure toHex polyfill exists for environments without native Uint8Array.prototype.toHex
if (typeof Uint8Array !== 'undefined' && !Uint8Array.prototype.toHex) {
  Uint8Array.prototype.toHex = function () {
    return Array.from(this).map((b) => b.toString(16).padStart(2, '0')).join('');
  };
}
if (typeof ArrayBuffer !== 'undefined' && !ArrayBuffer.prototype.toHex) {
  ArrayBuffer.prototype.toHex = function () {
    return Array.from(new Uint8Array(this)).map((b) => b.toString(16).padStart(2, '0')).join('');
  };
}

import * as pdfjsLib from 'pdfjs-dist';

// Point to the local worker in public/
if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
}

/**
 * Loads a PDF document from an ArrayBuffer
 * @param {ArrayBuffer} arrayBuffer 
 */
export async function loadPdfDocument(arrayBuffer) {
  // Make a defensive copy of the buffer so PDF.js doesn't detach caller buffers
  const copyBuffer = arrayBuffer.slice(0);
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(copyBuffer),
    cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/',
    cMapPacked: true,
  });
  return await loadingTask.promise;
}

/**
 * Renders a specific page of a PDF document to an HTML5 canvas
 * @param {any} pdfDocument 
 * @param {number} pageNumber (1-indexed)
 * @param {number} scale 
 */
export async function renderPageToCanvas(pdfDocument, pageNumber, scale = 1.0) {
  const page = await pdfDocument.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  canvas.width = viewport.width;
  canvas.height = viewport.height;

  const renderContext = {
    canvasContext: context,
    viewport: viewport,
  };

  await page.render(renderContext).promise;
  return canvas;
}

export { pdfjsLib };

