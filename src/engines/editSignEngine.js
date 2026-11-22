import { PDFDocument, StandardFonts, rgb, degrees } from '@cantoo/pdf-lib';
import fontkit from '@pdf-lib/fontkit';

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
 * @param {Array<{ id: string, type: 'existing-text' | 'added-text' | 'text' | 'signature' | 'image', pageNumber: number, screenX: number, screenY: number, elementWidth: number, elementHeight: number, text?: string, fontSize?: number, font?: string, isBold?: boolean, isItalic?: boolean, isModified?: boolean, color?: string, bgColor?: string, pdfX?: number, pdfY?: number, pdfWidth?: number, pdfHeight?: number, dataUrl?: string }>} elements 
 * @param {Record<number, { width: number, height: number }>} canvasDimensionsByPage 
 * @returns {Promise<{ blob: Blob, filename: string }>}
 */
export async function burnVisualElementsToPdf(file, elements, canvasDimensionsByPage) {
  const arrayBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  pdfDoc.registerFontkit(fontkit);
  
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
    const pdfPageWidth = page.getWidth();
    const pdfPageHeight = page.getHeight();

    const canvasDim = canvasDimensionsByPage[el.pageNumber] || {
      width: pdfPageWidth,
      height: pdfPageHeight,
    };

    const canvasWidth = canvasDim.width || pdfPageWidth;
    const canvasHeight = canvasDim.height || pdfPageHeight;

    // 1. Click-to-Edit: Modified existing PDF text line
    if (el.type === 'existing-text') {
      if (!el.isModified) continue; // Unmodified existing text remains as original vector PDF text

      const origPdfX = el.pdfX !== undefined ? el.pdfX : (el.screenX / canvasWidth) * pdfPageWidth;
      const origPdfY = el.pdfY !== undefined ? el.pdfY : ((canvasHeight - el.screenY - el.elementHeight) / canvasHeight) * pdfPageHeight;
      const origPdfW = el.pdfWidth !== undefined ? el.pdfWidth : (el.elementWidth / canvasWidth) * pdfPageWidth;
      const origPdfH = el.pdfHeight !== undefined ? el.pdfHeight : (el.elementHeight / canvasHeight) * pdfPageHeight;

      // Draw background-matched patch over original text coordinates
      const bgRgb = parseColorToRgb(el.bgColor || '#ffffff');
      page.drawRectangle({
        x: origPdfX - 2,
        y: origPdfY - 3,
        width: Math.max(origPdfW + 6, 20),
        height: Math.max(origPdfH * 1.35, 14),
        color: bgRgb,
      });

      // Redraw modified text in exact font, size, and color
      if (el.text && el.text.trim()) {
        const chosenFont = getFont(el.font, el.isBold, el.isItalic);
        const textColor = parseColorToRgb(el.color);
        const fontSize = el.fontSize || 12;

        page.drawText(el.text, {
          x: origPdfX,
          y: origPdfY,
          size: fontSize,
          font: chosenFont,
          color: textColor,
        });
      }
      continue;
    }

    // 2. Newly added text element
    if (el.type === 'added-text' || el.type === 'text') {
      const pdfX = (el.screenX / canvasWidth) * pdfPageWidth;
      const fontScale = pdfPageWidth / canvasWidth;
      const pdfFontSize = Math.max(8, (el.fontSize || 16) * fontScale);
      const pdfY = ((canvasHeight - el.screenY - (el.elementHeight || 30)) / canvasHeight) * pdfPageHeight + (pdfFontSize * 0.2);

      if (el.text && el.text.trim()) {
        const chosenFont = getFont(el.font, el.isBold, el.isItalic);
        const textColor = parseColorToRgb(el.color);

        page.drawText(el.text, {
          x: pdfX,
          y: pdfY,
          size: pdfFontSize,
          font: chosenFont,
          color: textColor,
        });
      }
      continue;
    }

    // 3. Signature or Image element
    if (el.type === 'signature' || el.type === 'image') {
      if (el.dataUrl) {
        const pdfX = (el.screenX / canvasWidth) * pdfPageWidth;
        const pdfW = (el.elementWidth / canvasWidth) * pdfPageWidth;
        const pdfH = (el.elementHeight / canvasHeight) * pdfPageHeight;
        const pdfY = ((canvasHeight - el.screenY - el.elementHeight) / canvasHeight) * pdfPageHeight;

        try {
          let embeddedImage;
          if (el.dataUrl.includes('image/png') || el.dataUrl.includes('image/webp')) {
            embeddedImage = await pdfDoc.embedPng(el.dataUrl);
          } else {
            embeddedImage = await pdfDoc.embedJpg(el.dataUrl);
          }

          page.drawImage(embeddedImage, {
            x: pdfX,
            y: pdfY,
            width: pdfW,
            height: pdfH,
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
