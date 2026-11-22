import { PDFDocument, StandardFonts, rgb, degrees } from '@cantoo/pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { APP_CONFIG } from '../config/appConfig.js';
import { withServerFallback } from '../services/serverApi.js';

// Cached Unicode fallback font buffer
let cachedUnicodeFontBytes = null;
async function getUnicodeFontBytes() {
  if (cachedUnicodeFontBytes) return cachedUnicodeFontBytes;
  try {
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      const res = await fetch('/fonts/UnicodeFont.ttf');
      if (res.ok) {
        const ab = await res.arrayBuffer();
        cachedUnicodeFontBytes = new Uint8Array(ab);
        return cachedUnicodeFontBytes;
      }
    }
  } catch (err) {
    console.warn('Could not load /fonts/UnicodeFont.ttf via fetch:', err);
  }
  return null;
}

/**
 * Maps screen coordinates (screenX, screenY) from the canvas to the exact PDF page coordinates (pdfX, pdfY),
 * cleanly handling CropBox offsets and rotation angles (0, 90, 180, 270).
 */
function mapScreenToPdfPoint(screenX, screenY, canvasWidth, canvasHeight, cropBox, rotationAngle) {
  const normX = Math.max(0, Math.min(1, screenX / (canvasWidth || 1)));
  const normY = Math.max(0, Math.min(1, screenY / (canvasHeight || 1)));
  const { x: cbX, y: cbY, width: cbW, height: cbH } = cropBox;

  switch (rotationAngle) {
    case 90:
      return {
        x: cbX + normY * cbW,
        y: cbY + normX * cbH,
      };
    case 180:
      return {
        x: cbX + (1 - normX) * cbW,
        y: cbY + normY * cbH,
      };
    case 270:
      return {
        x: cbX + (1 - normY) * cbW,
        y: cbY + (1 - normX) * cbH,
      };
    case 0:
    default:
      return {
        x: cbX + normX * cbW,
        y: cbY + (1 - normY) * cbH,
      };
  }
}

/**
 * Safely draws text on a PDF page, falling back to an embedded Unicode font
 * if the standard WinAnsi font cannot encode special symbols, currency signs (like ₹), or accents.
 */
function drawTextSafely(targetPage, text, options, chosenFont, fallbackFont) {
  if (!text) return;
  try {
    targetPage.drawText(text, {
      ...options,
      font: chosenFont,
    });
  } catch {
    if (fallbackFont) {
      try {
        targetPage.drawText(text, {
          ...options,
          font: fallbackFont,
        });
        return;
      } catch (fbErr) {
        console.warn('Unicode fallback font error:', fbErr);
      }
    }
    // Last-resort fallback: replace non-printable characters with safe space to avoid crashing
    const sanitized = text.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');
    targetPage.drawText(sanitized, {
      ...options,
      font: chosenFont,
    });
  }
}

/**
 * Parses hex color string like '#EF4444' or '#111827' into pdf-lib rgb(r, g, b)
 */
function parseColorToRgb(colorHex) {
  if (!colorHex || typeof colorHex !== 'string') {
    return rgb(0.07, 0.09, 0.15); // Default dark ink #111827
  }
  let hex = colorHex.replace('#', '').trim();
  if (hex.length === 3) {
    hex = hex.split('').map((c) => c + c).join('');
  }
  if (hex.length === 6) {
    const r = parseInt(hex.substring(0, 2), 16) / 255;
    const g = parseInt(hex.substring(2, 4), 16) / 255;
    const b = parseInt(hex.substring(4, 6), 16) / 255;
    if (!isNaN(r) && !isNaN(g) && !isNaN(b)) {
      return rgb(r, g, b);
    }
  }
  return rgb(0.07, 0.09, 0.15);
}

/**
 * Accurately burns visual editor elements (both modified existing PDF text lines,
 * newly added text boxes, signatures, and images) onto their respective PDF pages.
 * 
 * @param {File} file 
 * @param {Array<{ id: string, type: 'existing-text' | 'added-text' | 'text' | 'signature' | 'image', pageNumber: number, screenX: number, screenY: number, elementWidth: number, elementHeight: number, text?: string, fontSize?: number, font?: string, isBold?: boolean, isItalic?: boolean, isModified?: boolean, color?: string, bgColor?: string, pdfX?: number, pdfY?: number, pdfWidth?: number, pdfHeight?: number, angle?: number, dataUrl?: string }>} elements 
 * @param {Record<number, { width: number, height: number }>} canvasDimensionsByPage 
 * @returns {Promise<{ blob: Blob, filename: string }>}
 */
export async function burnVisualElementsToPdf(file, elements, canvasDimensionsByPage) {
  const arrayBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  pdfDoc.registerFontkit(fontkit);

  // Pre-load Unicode fallback font if available
  let unicodeFont = null;
  const unicodeFontBytes = await getUnicodeFontBytes();
  if (unicodeFontBytes) {
    try {
      unicodeFont = await pdfDoc.embedFont(unicodeFontBytes, { subset: false });
    } catch (uErr) {
      console.warn('Failed to embed /fonts/UnicodeFont.ttf:', uErr);
    }
  }
  
  // Pre-embed standard fonts and their bold/italic variants
  const fonts = {
    Helvetica: await pdfDoc.embedFont(StandardFonts.Helvetica),
    HelveticaBold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    HelveticaOblique: await pdfDoc.embedFont(StandardFonts.HelveticaOblique),
    HelveticaBoldOblique: await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique),
    TimesRoman: await pdfDoc.embedFont(StandardFonts.TimesRoman),
    TimesRomanBold: await pdfDoc.embedFont(StandardFonts.TimesRomanBold),
    TimesRomanItalic: await pdfDoc.embedFont(StandardFonts.TimesRomanItalic),
    TimesRomanBoldItalic: await pdfDoc.embedFont(StandardFonts.TimesRomanBoldItalic),
    Courier: await pdfDoc.embedFont(StandardFonts.Courier),
    CourierBold: await pdfDoc.embedFont(StandardFonts.CourierBold),
    CourierOblique: await pdfDoc.embedFont(StandardFonts.CourierOblique),
    CourierBoldOblique: await pdfDoc.embedFont(StandardFonts.CourierBoldOblique),
  };

  const getFont = (family, isBold, isItalic) => {
    const f = (family || 'Helvetica').toLowerCase();
    if (f.includes('times') || f.includes('serif') || f.includes('roman')) {
      if (isBold && isItalic) return fonts.TimesRomanBoldItalic;
      if (isBold) return fonts.TimesRomanBold;
      if (isItalic) return fonts.TimesRomanItalic;
      return fonts.TimesRoman;
    }
    if (f.includes('courier') || f.includes('mono')) {
      if (isBold && isItalic) return fonts.CourierBoldOblique;
      if (isBold) return fonts.CourierBold;
      if (isItalic) return fonts.CourierOblique;
      return fonts.Courier;
    }
    if (isBold && isItalic) return fonts.HelveticaBoldOblique;
    if (isBold) return fonts.HelveticaBold;
    if (isItalic) return fonts.HelveticaOblique;
    return fonts.Helvetica;
  };

  const totalPages = pdfDoc.getPageCount();

  for (const el of elements) {
    const pageIndex = (el.pageNumber || 1) - 1;
    if (pageIndex < 0 || pageIndex >= totalPages) continue;

    const page = pdfDoc.getPage(pageIndex);
    const cropBox = page.getCropBox() || {
      x: 0,
      y: 0,
      width: page.getWidth(),
      height: page.getHeight(),
    };
    const rotationAngle = (page.getRotation().angle % 360 + 360) % 360;

    const canvasDim = canvasDimensionsByPage[el.pageNumber] || {
      width: rotationAngle % 180 === 0 ? cropBox.width : cropBox.height,
      height: rotationAngle % 180 === 0 ? cropBox.height : cropBox.width,
    };

    const canvasWidth = canvasDim.width || (rotationAngle % 180 === 0 ? cropBox.width : cropBox.height);
    const canvasHeight = canvasDim.height || (rotationAngle % 180 === 0 ? cropBox.height : cropBox.width);

    // 1. Click-to-Edit: Modified existing PDF text line
    if (el.type === 'existing-text') {
      if (!el.isModified) continue; // Unmodified existing text remains as original vector PDF text

      // If exact PDF coordinates were extracted, use them; otherwise map screen coordinates cleanly
      let origPdfX = el.pdfX;
      let origPdfY = el.pdfY;
      if (origPdfX === undefined || origPdfY === undefined) {
        const mapped = mapScreenToPdfPoint(el.screenX, el.screenY + el.elementHeight, canvasWidth, canvasHeight, cropBox, rotationAngle);
        origPdfX = mapped.x;
        origPdfY = mapped.y;
      }

      const fontSize = el.fontSize || 12;
      const chosenFont = getFont(el.font, el.isBold, el.isItalic);

      // Measure new text width to dynamically widen the redaction box if new text is longer
      let newTextWidth = 0;
      try {
        newTextWidth = chosenFont.widthOfTextAtSize(el.text || '', fontSize);
      } catch {
        newTextWidth = (el.text || '').length * (fontSize * 0.55);
      }

      const origPdfW = el.pdfWidth !== undefined ? el.pdfWidth : (el.elementWidth / canvasWidth) * cropBox.width;
      const redactionWidth = Math.max(origPdfW, newTextWidth) + 8;
      // Extend the redaction rectangle below the baseline by fontSize * 0.25 (total height = fontSize * 1.25)
      // to completely cover lowercase descenders (g, j, p, q, y)
      const redactionHeight = Math.max(fontSize * 1.25, el.pdfHeight ? el.pdfHeight * 1.25 : 14);
      const redactionX = origPdfX - 2;
      const redactionY = origPdfY - (fontSize * 0.25);

      // Draw background-matched patch over original text coordinates
      const bgRgb = parseColorToRgb(el.bgColor || '#ffffff');
      page.drawRectangle({
        x: redactionX,
        y: redactionY,
        width: redactionWidth,
        height: redactionHeight,
        color: bgRgb,
        rotate: degrees(el.angle || 0),
      });

      // Redraw modified text with safe Unicode fallback
      if (el.text && el.text.trim()) {
        const textColor = parseColorToRgb(el.color);
        drawTextSafely(
          page,
          el.text,
          {
            x: origPdfX,
            y: origPdfY,
            size: fontSize,
            color: textColor,
            rotate: degrees(el.angle || 0),
          },
          chosenFont,
          unicodeFont
        );
      }
      continue;
    }

    // 2. Newly added text element
    if (el.type === 'added-text' || el.type === 'text') {
      const pt = mapScreenToPdfPoint(
        el.screenX,
        el.screenY + (el.elementHeight || 24),
        canvasWidth,
        canvasHeight,
        cropBox,
        rotationAngle
      );
      const fontScale = (rotationAngle % 180 === 0 ? cropBox.width : cropBox.height) / canvasWidth;
      const pdfFontSize = Math.max(8, (el.fontSize || 16) * fontScale);
      const chosenFont = getFont(el.font, el.isBold, el.isItalic);
      const textColor = parseColorToRgb(el.color);
      const textRotate = degrees((360 - rotationAngle) % 360);

      if (el.text && el.text.trim()) {
        drawTextSafely(
          page,
          el.text,
          {
            x: pt.x,
            y: pt.y,
            size: pdfFontSize,
            color: textColor,
            rotate: textRotate,
          },
          chosenFont,
          unicodeFont
        );
      }
      continue;
    }

    // 3. Signature or Image element
    if (el.type === 'signature' || el.type === 'image') {
      if (el.dataUrl) {
        const pt = mapScreenToPdfPoint(
          el.screenX,
          el.screenY + el.elementHeight,
          canvasWidth,
          canvasHeight,
          cropBox,
          rotationAngle
        );
        const pdfW = (el.elementWidth / canvasWidth) * (rotationAngle % 180 === 0 ? cropBox.width : cropBox.height);
        const pdfH = (el.elementHeight / canvasHeight) * (rotationAngle % 180 === 0 ? cropBox.height : cropBox.width);

        try {
          let embeddedImage;
          if (el.dataUrl.includes('image/png') || el.dataUrl.includes('image/webp')) {
            embeddedImage = await pdfDoc.embedPng(el.dataUrl);
          } else {
            embeddedImage = await pdfDoc.embedJpg(el.dataUrl);
          }

          page.drawImage(embeddedImage, {
            x: pt.x,
            y: pt.y,
            width: pdfW,
            height: pdfH,
            rotate: degrees((360 - rotationAngle) % 360),
          });
        } catch (imgErr) {
          console.warn('Could not embed image/signature overlay:', imgErr);
        }
      }
    }
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const baseName = file.name.replace(/\.[^/.]+$/, '');
  return { blob, filename: `DOOM_PDF_${baseName}_edited.pdf` };
}

/**
 * Legacy signature embedder
 */
export async function signPdf(file, signatureDataUrl, placement = {}) {
  const arrayBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  pdfDoc.registerFontkit(fontkit);
  const pages = pdfDoc.getPages();
  const targetPageIndex = Math.min((placement.pageNumber || 1) - 1, pages.length - 1);
  const targetPage = pages[Math.max(0, targetPageIndex)];

  const pngImage = await pdfDoc.embedPng(signatureDataUrl);
  const pngDims = pngImage.scale(placement.scale || 0.4);

  const { width } = targetPage.getSize();
  const x = placement.x !== undefined ? placement.x : width - pngDims.width - 50;
  const y = placement.y !== undefined ? placement.y : 50;

  targetPage.drawImage(pngImage, {
    x,
    y,
    width: pngDims.width,
    height: pngDims.height,
  });

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const baseName = file.name.replace(/\.[^/.]+$/, '');
  return { blob, filename: `DOOM_PDF_${baseName}_signed.pdf` };
}

/**
 * Watermarks a PDF document with custom text and/or page numbers.
 */
export async function watermarkPdf(file, options = {}) {
  const arrayBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  pdfDoc.registerFontkit(fontkit);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const totalPages = pdfDoc.getPageCount();

  const watermarkText = options.watermarkText || '';
  const pageNumbers = options.pageNumbers || 'bottom-center';
  const angleMode = options.angle || 'diagonal';

  const rotationAngle = angleMode === 'diagonal' ? 45 : angleMode === 'vertical' ? 90 : 0;

  for (let i = 0; i < totalPages; i++) {
    const page = pdfDoc.getPage(i);
    const { width, height } = page.getSize();

    if (watermarkText) {
      const fontSize = Math.min(width, height) * 0.12;
      const textWidth = fontBold.widthOfTextAtSize(watermarkText, fontSize);
      const textHeight = fontBold.heightAtSize(fontSize);

      page.drawText(watermarkText, {
        x: (width - textWidth) / 2,
        y: (height - textHeight) / 2,
        size: fontSize,
        font: fontBold,
        color: rgb(0.6, 0.6, 0.6),
        opacity: 0.25,
        rotate: degrees(rotationAngle),
      });
    }

    if (pageNumbers !== 'none') {
      const pageStr = `Page ${i + 1} of ${totalPages}`;
      const numSize = 10;
      const numWidth = fontRegular.widthOfTextAtSize(pageStr, numSize);
      
      let x = (width - numWidth) / 2;
      if (pageNumbers === 'bottom-right') {
        x = width - numWidth - 30;
      }
      const y = 24;

      page.drawText(pageStr, {
        x,
        y,
        size: numSize,
        font: fontRegular,
        color: rgb(0.2, 0.2, 0.2),
        opacity: 0.8,
      });
    }
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const baseName = file.name.replace(/\.[^/.]+$/, '');
  return { blob, filename: `DOOM_PDF_${baseName}_watermarked.pdf` };
}

/**
 * Applies custom text annotations or edits to a PDF.
 */
export async function editPdf(file, annotations = []) {
  const arrayBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  pdfDoc.registerFontkit(fontkit);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  for (const item of annotations) {
    const pageIndex = Math.max(0, (item.pageNumber || 1) - 1);
    if (pageIndex < pdfDoc.getPageCount()) {
      const page = pdfDoc.getPage(pageIndex);
      page.drawText(item.text || '', {
        x: item.x || 50,
        y: item.y || (page.getHeight() - 100),
        size: item.size || 14,
        font,
        color: parseColorToRgb(item.color || '#111827'),
      });
    }
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const baseName = file.name.replace(/\.[^/.]+$/, '');
  return { blob, filename: `DOOM_PDF_${baseName}_edited.pdf` };
}

/**
 * Hybrid PDF Text Editor: uses the server API (/api/apply-pdf-edits) for precision vector
 * redaction and reinsertion, with seamless fallback to client-side burnVisualElementsToPdf.
 */
export async function applyPdfEditsHybrid(file, elements, canvasDimensionsByPage, onProgress) {
  const apiUrl = APP_CONFIG?.apiUrl || APP_CONFIG?.conversionApiUrl || null;

  async function browserFallback() {
    return burnVisualElementsToPdf(file, elements, canvasDimensionsByPage);
  }

  if (!apiUrl) {
    return browserFallback();
  }

  // Format edits for server API
  const editsList = [];
  for (const el of elements) {
    if (el.type === 'existing-text' && (el.isModified || el.text !== el.originalText)) {
      const origBbox = [
        el.pdfX || el.screenX,
        el.pdfY || el.screenY,
        (el.pdfX || el.screenX) + (el.pdfWidth || el.elementWidth),
        (el.pdfY || el.screenY) + (el.pdfHeight || el.elementHeight),
      ];
      editsList.push({
        page: Math.max(0, (el.pageNumber || 1) - 1),
        orig_bbox: origBbox,
        new_text: el.text,
        fontsize: el.fontSize || 11,
        color: el.color || '#111827',
        bg_color: el.bgColor || '#FFFFFF',
        font: el.font || 'Helvetica',
        is_bold: Boolean(el.isBold),
        is_italic: Boolean(el.isItalic),
        is_new: false,
      });
    } else if (el.type === 'text') {
      editsList.push({
        page: Math.max(0, (el.pageNumber || 1) - 1),
        is_new: true,
        x: el.pdfX || el.screenX || 50,
        y: el.pdfY || el.screenY || 100,
        new_text: el.text,
        fontsize: el.fontSize || 12,
        color: el.color || '#111827',
        font: el.font || 'Helvetica',
      });
    }
  }

  // If no modified elements exist, fallback to browser
  if (editsList.length === 0) {
    return browserFallback();
  }

  if (onProgress) onProgress('Connecting to DOOM PDF Precision Editing Engine...');
  const formData = new FormData();
  formData.append('file', file);
  formData.append('edits', JSON.stringify(editsList));

  return await withServerFallback(
    apiUrl,
    '/api/apply-pdf-edits',
    formData,
    browserFallback,
    (reason) => {
      if (onProgress) onProgress(
        reason === 'server-unavailable'
          ? 'Server unavailable — using in-browser mode (lower fidelity)...'
          : 'Server error — using in-browser mode (lower fidelity)...'
      );
    }
  );
}
