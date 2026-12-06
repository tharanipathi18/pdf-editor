import { PDFDocument, StandardFonts, rgb, degrees } from '@cantoo/pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { applyPdfEditsOnServer } from '../services/serverApi.js';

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
 * Converts any dataUrl image (including WebP) into PNG bytes for pdf-lib embedPng().
 */
async function rasterizeDataUrlToPng(dataUrl) {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('Canvas conversion unavailable outside browser context.');
  }
  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, img.naturalWidth || img.width || 1);
      canvas.height = Math.max(1, img.naturalHeight || img.height || 1);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not initialize 2D canvas context.'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      canvas.toBlob(async (blob) => {
        if (!blob) {
          reject(new Error('Failed to rasterize image to PNG.'));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      }, 'image/png');
    };
    img.onerror = () => reject(new Error('Failed to decode embedded image data URL.'));
    img.src = dataUrl;
  });
}

/**
 * Maps a normalized top-down displayed point/box anchor [0..1] onto unrotated PDF
 * CropBox coordinates for all 4 standard PDF /Rotate angles (0, 90, 180, 270),
 * paired with matching pdf-lib content rotation = degrees(rotationAngle).
 */
function mapNormalizedPointToPdf(normX, normY, cropBox, rotationAngle) {
  const nx = Math.max(0, Math.min(1, normX));
  const ny = Math.max(0, Math.min(1, normY));
  const { x: cbX, y: cbY, width: cbW, height: cbH } = cropBox;

  switch (rotationAngle) {
    case 90:
      return {
        x: cbX + ny * cbW,
        y: cbY + nx * cbH,
      };
    case 180:
      return {
        x: cbX + (1 - nx) * cbW,
        y: cbY + ny * cbH,
      };
    case 270:
      return {
        x: cbX + (1 - ny) * cbW,
        y: cbY + (1 - nx) * cbH,
      };
    case 0:
    default:
      return {
        x: cbX + nx * cbW,
        y: cbY + (1 - ny) * cbH,
      };
  }
}

/**
 * Resolves normalized displayed box coordinates [0..1] for an element, preferring
 * resolution-independent PDF point coordinates (pdfX/pdfY/pdfWidth/pdfHeight) when present.
 */
function resolveElementNormalizedRect(el, canvasWidth, canvasHeight, dispWidth, dispHeight, fallbackW = 120, fallbackH = 24) {
  const hasPdfRect = el.pdfX !== undefined && el.pdfY !== undefined;
  if (hasPdfRect) {
    const rawW = el.pdfWidth !== undefined ? el.pdfWidth : (el.elementWidth !== undefined ? (el.elementWidth / (canvasWidth || 1)) * dispWidth : fallbackW);
    const rawH = el.pdfHeight !== undefined ? el.pdfHeight : (el.elementHeight !== undefined ? (el.elementHeight / (canvasHeight || 1)) * dispHeight : fallbackH);
    return {
      normX: el.pdfX / (dispWidth || 1),
      normY: el.pdfY / (dispHeight || 1),
      normW: rawW / (dispWidth || 1),
      normH: rawH / (dispHeight || 1),
      pdfW: rawW,
      pdfH: rawH,
    };
  }

  const sW = el.elementWidth !== undefined ? el.elementWidth : fallbackW;
  const sH = el.elementHeight !== undefined ? el.elementHeight : fallbackH;
  const normW = sW / (canvasWidth || 1);
  const normH = sH / (canvasHeight || 1);
  return {
    normX: (el.screenX || 0) / (canvasWidth || 1),
    normY: (el.screenY || 0) / (canvasHeight || 1),
    normW,
    normH,
    pdfW: normW * dispWidth,
    pdfH: normH * dispHeight,
  };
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

    const dispWidth = rotationAngle % 180 === 0 ? cropBox.width : cropBox.height;
    const dispHeight = rotationAngle % 180 === 0 ? cropBox.height : cropBox.width;
    const canvasWidth = canvasDim.width || dispWidth;
    const canvasHeight = canvasDim.height || dispHeight;
    const contentRotate = degrees(rotationAngle);

    // 1. Click-to-Edit: Modified existing PDF text line
    if (el.type === 'existing-text') {
      if (!el.isModified) continue; // Unmodified existing text remains as original vector PDF text

      const rectInfo = resolveElementNormalizedRect(el, canvasWidth, canvasHeight, dispWidth, dispHeight, 100, 18);
      const fontSize = el.pdfFontSize || el.fontSize || 12;
      const chosenFont = getFont(el.fontFamily || el.font, el.isBold, el.isItalic);

      // Map bottom edge of box cleanly in PDF coordinates (handles CropBox & all rotations)
      const ptBL = mapNormalizedPointToPdf(
        rectInfo.normX,
        rectInfo.normY + rectInfo.normH,
        cropBox,
        rotationAngle
      );
      const textBaselinePt = mapNormalizedPointToPdf(
        rectInfo.normX,
        rectInfo.normY + (fontSize * 0.9) / (dispHeight || 1),
        cropBox,
        rotationAngle
      );

      // Measure new text width to dynamically widen the redaction box if new text is longer
      let newTextWidth = 0;
      try {
        newTextWidth = chosenFont.widthOfTextAtSize(el.text || '', fontSize);
      } catch {
        newTextWidth = (el.text || '').length * (fontSize * 0.55);
      }

      const redactionWidth = Math.max(rectInfo.pdfW, newTextWidth) + 8;
      const redactionHeight = Math.max(fontSize * 1.25, rectInfo.pdfH * 1.15, 14);

      // Draw background-matched patch over original text coordinates
      const bgRgb = parseColorToRgb(el.bgColor || '#ffffff');
      page.drawRectangle({
        x: ptBL.x,
        y: ptBL.y,
        width: redactionWidth,
        height: redactionHeight,
        color: bgRgb,
        rotate: contentRotate,
      });

      // Redraw modified text with safe Unicode fallback
      if (el.text && el.text.trim()) {
        const textColor = parseColorToRgb(el.color);
        drawTextSafely(
          page,
          el.text,
          {
            x: textBaselinePt.x,
            y: textBaselinePt.y,
            size: fontSize,
            color: textColor,
            rotate: contentRotate,
          },
          chosenFont,
          unicodeFont
        );
      }
      continue;
    }

    // 2. Newly added text element
    if (el.type === 'added-text' || el.type === 'text') {
      const rectInfo = resolveElementNormalizedRect(el, canvasWidth, canvasHeight, dispWidth, dispHeight, 165, 24);
      const fontScale = dispWidth / canvasWidth;
      const pdfFontSize = el.pdfFontSize !== undefined
        ? Math.max(6, Number(el.pdfFontSize))
        : Math.max(8, (el.fontSize || 14) * fontScale);

      // Align with the centered <input> inside the overlay box
      const baselineOffsetPt = (rectInfo.pdfH / 2) + (pdfFontSize * 0.35);
      const pt = mapNormalizedPointToPdf(
        rectInfo.normX + 4.5 / (dispWidth || 1),
        rectInfo.normY + baselineOffsetPt / (dispHeight || 1),
        cropBox,
        rotationAngle
      );
      const chosenFont = getFont(el.fontFamily || el.font, el.isBold, el.isItalic);
      const textColor = parseColorToRgb(el.color);

      if (el.text && el.text.trim()) {
        drawTextSafely(
          page,
          el.text,
          {
            x: pt.x,
            y: pt.y,
            size: pdfFontSize,
            color: textColor,
            rotate: contentRotate,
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
        const rectInfo = resolveElementNormalizedRect(el, canvasWidth, canvasHeight, dispWidth, dispHeight, 135, 52);
        const pt = mapNormalizedPointToPdf(
          rectInfo.normX,
          rectInfo.normY + rectInfo.normH,
          cropBox,
          rotationAngle
        );

        try {
          let embeddedImage;
          if (el.dataUrl.includes('image/png')) {
            embeddedImage = await pdfDoc.embedPng(el.dataUrl);
          } else if (el.dataUrl.includes('image/jpeg') || el.dataUrl.includes('image/jpg')) {
            embeddedImage = await pdfDoc.embedJpg(el.dataUrl);
          } else {
            const pngBytes = await rasterizeDataUrlToPng(el.dataUrl);
            embeddedImage = await pdfDoc.embedPng(pngBytes);
          }

          page.drawImage(embeddedImage, {
            x: pt.x,
            y: pt.y,
            width: rectInfo.pdfW,
            height: rectInfo.pdfH,
            rotate: contentRotate,
          });
        } catch (imgErr) {
          console.warn('Could not embed image/signature overlay:', imgErr);
        }
      }
    }
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const baseName = (file?.name || 'document').replace(/\.[^/.]+$/, '');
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
  const baseName = (file?.name || 'document').replace(/\.[^/.]+$/, '');
  return { blob, filename: `DOOM_PDF_${baseName}_edited.pdf` };
}

/**
 * Direct PDF Text Editor: executes inline text redaction & added text natively on the
 * Python/PyMuPDF backend (POST /api/pdf-edit), then cleanly composites any signatures
 * or image stamps via pdf-lib onto the resulting PDF bytes.
 */
export async function applyPdfEdits(file, elements, canvasDimensionsByPage, onProgress) {
  const editsList = [];
  const overlayElements = [];

  for (const el of (elements || [])) {
    if (el.type === 'existing-text' && (el.isModified || el.text !== el.originalText)) {
      const origBbox = el.orig_bbox || [
        el.pdfX !== undefined ? el.pdfX : el.screenX / 1.5,
        el.pdfY !== undefined ? el.pdfY : el.screenY / 1.5,
        (el.pdfX !== undefined ? el.pdfX : el.screenX / 1.5) + (el.pdfWidth !== undefined ? el.pdfWidth : el.elementWidth / 1.5),
        (el.pdfY !== undefined ? el.pdfY : el.screenY / 1.5) + (el.pdfHeight !== undefined ? el.pdfHeight : el.elementHeight / 1.5),
      ];
      editsList.push({
        op: 'replace_paragraph',
        page: Math.max(0, (el.pageNumber || 1) - 1),
        bbox: origBbox,
        orig_bbox: origBbox,
        new_text: el.text,
        font_family: el.fontFamily || el.font || 'sans',
        font_size: el.pdfFontSize || el.fontSize || 11,
        bold: Boolean(el.isBold),
        italic: Boolean(el.isItalic),
        color: el.color || '#111827',
        bg_color: el.bgColor || '#FFFFFF',
        style_modified: Boolean(el.styleModified),
        line_height: el.lineHeight || 1.25,
        is_new: false,
      });
    } else if (el.type === 'text' || el.type === 'added-text') {
      const fontSize = Number(el.pdfFontSize || el.fontSize || 12);
      const boxHeight = Number(el.pdfHeight || Math.max(24, fontSize * 1.45));
      const topX = el.pdfX !== undefined ? Number(el.pdfX) : ((Number(el.screenX) || 50) / 1.35);
      const topY = el.pdfY !== undefined ? Number(el.pdfY) : ((Number(el.screenY) || 100) / 1.35);
      // Match the vertically centered <input> inside the VisualPdfEditor box to PyMuPDF's baseline origin
      const baselineX = topX + 4.5;
      const baselineY = topY + (boxHeight / 2) + (fontSize * 0.35);

      editsList.push({
        page: Math.max(0, (el.pageNumber || 1) - 1),
        is_new: true,
        x: baselineX,
        y: baselineY,
        new_text: el.text,
        font_size: fontSize,
        font_family: el.fontFamily || el.font || 'sans',
        bold: Boolean(el.isBold),
        italic: Boolean(el.isItalic),
        color: el.color || '#111827',
      });
    } else if (el.type === 'signature' || el.type === 'image') {
      overlayElements.push(el);
    }
  }

  let serverResult = null;
  if (editsList.length > 0 || overlayElements.length === 0) {
    serverResult = await applyPdfEditsOnServer(file, editsList, onProgress);
  }

  if (overlayElements.length > 0) {
    if (onProgress) {
      onProgress('Compositing signatures & images...');
    }
    const basePdf = serverResult?.blob || file;
    const combinedResult = await burnVisualElementsToPdf(
      basePdf,
      overlayElements,
      canvasDimensionsByPage || {}
    );
    return {
      blob: combinedResult.blob,
      filename: serverResult?.filename || combinedResult.filename,
      serverPowered: Boolean(serverResult),
    };
  }

  return serverResult;
}
