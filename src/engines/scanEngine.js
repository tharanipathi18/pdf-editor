import { PDFDocument } from '@cantoo/pdf-lib';

/**
 * Applies document filters (Crisp B&W scan, auto-contrast, or original) to an image element or canvas.
 * @param {HTMLImageElement | HTMLCanvasElement} sourceImage 
 * @param {'none' | 'scan' | 'contrast'} mode 
 * @returns {string} base64 data URL
 */
export function applyDocumentScanFilter(sourceImage, mode = 'scan') {
  const canvas = document.createElement('canvas');
  const width = sourceImage.naturalWidth || sourceImage.videoWidth || sourceImage.width;
  const height = sourceImage.naturalHeight || sourceImage.videoHeight || sourceImage.height;
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  ctx.drawImage(sourceImage, 0, 0, width, height);

  if (mode === 'none') {
    return canvas.toDataURL('image/jpeg', 0.92);
  }

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  if (mode === 'scan') {
    // Crisp B&W Document Scan: Grayscale + high-contrast adaptive thresholding for clear paper look
    for (let i = 0; i < data.length; i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      let val;
      if (gray > 165) {
        val = 255; // Crisp white paper background
      } else if (gray < 95) {
        val = 15;  // Deep black text
      } else {
        val = ((gray - 95) / (165 - 95)) * 255;
      }
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
    }
  } else if (mode === 'contrast') {
    // Color auto-contrast
    const factor = 1.35;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = Math.min(255, Math.max(0, ((data[i] / 255 - 0.5) * factor + 0.5) * 255));
      data[i + 1] = Math.min(255, Math.max(0, ((data[i + 1] / 255 - 0.5) * factor + 0.5) * 255));
      data[i + 2] = Math.min(255, Math.max(0, ((data[i + 2] / 255 - 0.5) * factor + 0.5) * 255));
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.92);
}

/**
 * Compiles an array of page objects with dataUrl into a multi-page A4 PDF document.
 * 
 * @param {Array<{ dataUrl: string, rotation?: number }>} pages 
 * @param {string} [filename] 
 * @returns {Promise<{ blob: Blob, filename: string }>}
 */
export async function createPdfFromScannedPages(pages, filename = 'scanned_document.pdf') {
  if (!pages || pages.length === 0) {
    throw new Error('Please capture or upload at least one page before saving as PDF.');
  }

  const pdfDoc = await PDFDocument.create();
  // Standard A4 dimensions in points (72 points/inch)
  const A4_WIDTH = 595.28;
  const A4_HEIGHT = 841.89;

  for (const pageItem of pages) {
    const dataUrl = pageItem.dataUrl;
    const base64Data = dataUrl.split(',')[1];
    const imageBytes = Uint8Array.from(atob(base64Data), (c) => c.charCodeAt(0));

    let pdfImage;
    if (dataUrl.startsWith('data:image/png')) {
      pdfImage = await pdfDoc.embedPng(imageBytes);
    } else {
      pdfImage = await pdfDoc.embedJpg(imageBytes);
    }

    const { width: imgWidth, height: imgHeight } = pdfImage;
    const page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);

    const margin = 24;
    const maxWidth = A4_WIDTH - margin * 2;
    const maxHeight = A4_HEIGHT - margin * 2;

    const scale = Math.min(maxWidth / imgWidth, maxHeight / imgHeight);
    const scaledWidth = imgWidth * scale;
    const scaledHeight = imgHeight * scale;

    const x = (A4_WIDTH - scaledWidth) / 2;
    const y = (A4_HEIGHT - scaledHeight) / 2;

    page.drawImage(pdfImage, {
      x,
      y,
      width: scaledWidth,
      height: scaledHeight,
    });
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  return { blob, filename };
}

