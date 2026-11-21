import { PDFDocument } from 'pdf-lib';

/**
 * Merges multiple PDF files in the order provided.
 * @param {File[]} files 
 * @returns {Promise<{ blob: Blob, filename: string }>}
 */
export async function mergePdfFiles(files) {
  if (!files || files.length === 0) {
    throw new Error('Please select at least one PDF file to merge.');
  }

  const mergedPdf = await PDFDocument.create();

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    try {
      const arrayBuffer = await file.arrayBuffer();
      const donorPdf = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
      const pageIndices = donorPdf.getPageIndices();
      const copiedPages = await mergedPdf.copyPages(donorPdf, pageIndices);
      copiedPages.forEach((page) => mergedPdf.addPage(page));
    } catch (err) {
      console.error(`Error loading PDF "${file.name}":`, err);
      throw new Error(`Failed to read "${file.name}". The document may be password-protected or corrupted.`);
    }
  }

  const mergedBytes = await mergedPdf.save();
  const blob = new Blob([mergedBytes], { type: 'application/pdf' });
  const baseName = files[0].name.replace(/\.[^/.]+$/, '');
  const filename = `DOOM_PDF_${baseName}_merged.pdf`;

  return { blob, filename, pageCount: mergedPdf.getPageCount() };
}

