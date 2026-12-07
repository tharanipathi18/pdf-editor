import { mergePdfFiles } from './mergeEngine.js';
import { splitPdf, organizePdf, getPdfThumbnails } from './organizeEngine.js';
import { compressPdf } from './compressEngine.js';
import { signPdf, watermarkPdf, editPdf, burnVisualElementsToPdf, applyPdfEdits } from './editSignEngine.js';
import { jpgToPdf, pdfToJpg } from './imageConvertEngine.js';
import { pdfToWord, wordToPdf, pptToPdf } from './wordConvertEngine.js';
import { protectOrUnlockPdf } from './securityEngine.js';
import { createPdfFromScannedPages, applyDocumentScanFilter } from './scanEngine.js';

export { getPdfThumbnails, burnVisualElementsToPdf, protectOrUnlockPdf, createPdfFromScannedPages, applyDocumentScanFilter };

/**
 * Universal dispatcher that executes the corresponding client-side engine for any tool.
 * @param {string} toolId 
 * @param {File[]} files 
 * @param {any} configState 
 * @param {(status: string) => void} [onProgress]
 * @returns {Promise<{ blob: Blob, filename: string, isZip?: boolean, stats?: any }>}
 */
export async function executeToolEngine(toolId, files, configState = {}, onProgress) {
  // scan-pdf can either receive files or pre-captured pages from ScanToPdfWorkspace
  if (toolId === 'scan-pdf') {
    if (configState.pages && configState.pages.length > 0) {
      return await createPdfFromScannedPages(configState.pages, configState.filename || 'DOOM_PDF_scanned.pdf');
    }
  }

  if (!files || files.length === 0) {
    throw new Error('Please select at least one document to proceed.');
  }

  switch (toolId) {
    case 'merge-pdf':
      return await mergePdfFiles(files);

    case 'split-pdf':
      return await splitPdf(files[0], {
        splitMode: configState.splitMode || 'range',
        range: configState.range || '1-3',
      });

    case 'organize-pdf':
      return await organizePdf(files[0], configState.pagesConfig || []);

    case 'compress-pdf': {
      const result = await compressPdf(files[0], configState.level || 'recommended');
      return {
        ...result,
        stats: {
          beforeBytes: result.beforeBytes,
          afterBytes: result.afterBytes,
          savingsPercent: result.savingsPercent,
        },
      };
    }

    case 'sign-pdf':
      // 100% Client-Side Digital Signature
      if (configState.elements && configState.elements.length > 0) {
        return await burnVisualElementsToPdf(
          files[0],
          configState.elements,
          configState.canvasDimensionsByPage || {}
        );
      }
      if (configState.signatureDataUrl) {
        return await signPdf(files[0], configState.signatureDataUrl, configState.placement || {});
      }
      return await editPdf(files[0], configState.annotations || [
        { text: configState.customText || 'Approved via DOOM PDF' }
      ]);

    case 'edit-pdf':
      // Direct PDF Text Editor runs EXCLUSIVELY on backend /api/apply-pdf-edits
      return await applyPdfEdits(
        files[0],
        configState.elements || [],
        configState.canvasDimensionsByPage || {},
        onProgress
      );

    case 'watermark-pdf':
      return await watermarkPdf(files[0], {
        watermarkText: configState.watermarkText,
        angle: configState.angle,
        pageNumbers: configState.pageNumbers,
      });

    case 'jpg-to-pdf':
      return await jpgToPdf(files, {
        orientation: configState.orientation,
        margins: configState.margins,
      });

    case 'pdf-to-jpg':
      return await pdfToJpg(files[0], {
        scale: 1.5,
        quality: 0.92,
      });

    case 'pdf-to-word':
      return await pdfToWord(files[0], { mode: configState.mode || 'text' }, onProgress);

    case 'word-to-pdf':
      return await wordToPdf(files[0], onProgress);

    case 'ppt-to-pdf':
      return await pptToPdf(files[0], onProgress);

    case 'protect-pdf':
      return await protectOrUnlockPdf(files[0], {
        password: configState.password,
        mode: configState.mode || 'protect',
      });

    case 'scan-pdf':
      if (configState.pages && configState.pages.length > 0) {
        return await createPdfFromScannedPages(configState.pages, configState.filename || 'DOOM_PDF_scanned.pdf');
      }
      // If image files were uploaded directly
      return await jpgToPdf(files, {
        orientation: 'portrait',
        margins: 'small',
      });

    default:
      throw new Error(`Engine for tool "${toolId}" is not recognized.`);
  }
}
