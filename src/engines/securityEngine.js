import { PDFDocument } from '@cantoo/pdf-lib';

/**
 * Encrypts or unlocks a PDF file client-side using @cantoo/pdf-lib.
 * 
 * @param {File} file 
 * @param {{ password?: string, mode?: 'protect' | 'unlock' }} options 
 * @returns {Promise<{ blob: Blob, filename: string }>}
 */
export async function protectOrUnlockPdf(file, options = {}) {
  const arrayBuffer = await file.arrayBuffer();
  const baseName = file.name.replace(/\.[^/.]+$/, '');
  const mode = options.mode || 'protect';
  const password = options.password ? options.password.trim() : '';

  if (!password) {
    if (mode === 'protect') {
      throw new Error('Please enter a password to encrypt this PDF document.');
    } else {
      throw new Error('Please enter the current password to unlock this PDF document.');
    }
  }

  if (mode === 'protect') {
    try {
      const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
      await pdfDoc.encrypt({
        userPassword: password,
        ownerPassword: password,
        permissions: {
          printing: 'highResolution',
          modifying: false,
          copying: false,
          annotating: false,
          fillingForms: true,
          contentAccessibility: true,
        },
      });

      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      return { blob, filename: `DOOM_PDF_${baseName}_protected.pdf` };
    } catch (err) {
      console.error('Protect PDF error:', err);
      throw new Error(`Failed to encrypt "${file.name}". ${err.message || ''}`);
    }
  } else {
    // Unlock Mode
    try {
      const pdfDoc = await PDFDocument.load(arrayBuffer, { password });
      
      // Copy pages to a completely fresh PDFDocument to ensure no encryption metadata persists
      const cleanDoc = await PDFDocument.create();
      const pageIndices = pdfDoc.getPageIndices();
      const copiedPages = await cleanDoc.copyPages(pdfDoc, pageIndices);
      copiedPages.forEach((page) => cleanDoc.addPage(page));

      const cleanBytes = await cleanDoc.save();
      const blob = new Blob([cleanBytes], { type: 'application/pdf' });
      return { blob, filename: `DOOM_PDF_${baseName}_unlocked.pdf` };
    } catch (err) {
      console.error('Unlock PDF error:', err);
      if (err.name === 'EncryptedPDFError' || err.message?.toLowerCase().includes('password') || err.message?.toLowerCase().includes('encrypt')) {
        throw new Error('Incorrect password. Please verify the password and try again.');
      }
      throw new Error(`Failed to unlock "${file.name}". Please ensure the password is correct.`);
    }
  }
}

