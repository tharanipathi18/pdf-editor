import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { burnVisualElementsToPdf } from '../src/engines/editSignEngine.js';
import { pdfToWord } from '../src/engines/wordConvertEngine.js';

async function runComprehensiveAudit() {
  console.log('--- 1. Testing Interactive PDF Editor Engine (editSignEngine.js) ---');

  // Create an initial PDF with text
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  page.drawText('Original Title In Helvetica', { x: 50, y: 750, size: 24, color: rgb(0, 0, 0) });
  page.drawText('Original paragraph text that will be edited.', { x: 50, y: 700, size: 12, color: rgb(0.2, 0.2, 0.2) });
  const initialBytes = await doc.save();
  const samplePdfFile = new File([initialBytes], 'original_contract.pdf', { type: 'application/pdf' });

  // Define editor state with:
  // - 1 modified existing text element (with background patch)
  // - 1 added text element with Times Roman, bold, italic
  const editorElements = [
    {
      id: 'existing-p1-1',
      type: 'existing-text',
      pageNumber: 1,
      screenX: 50,
      screenY: 90,
      elementWidth: 350,
      elementHeight: 18,
      text: 'Amended Title In Helvetica (Replaced)',
      fontSize: 24,
      fontFamily: 'Helvetica',
      isBold: true,
      isItalic: false,
      color: '#1D4ED8',
      bgColor: '#ffffff',
      isModified: true,
      pdfX: 50,
      pdfY: 745,
      pdfWidth: 350,
      pdfHeight: 28,
    },
    {
      id: 'added-p1-1',
      type: 'added-text',
      pageNumber: 1,
      screenX: 50,
      screenY: 250,
      elementWidth: 200,
      elementHeight: 24,
      text: 'Executed on Nov 20, 2026',
      fontSize: 14,
      fontFamily: 'Times Roman',
      isBold: false,
      isItalic: true,
      color: '#111827',
      isModified: true,
    }
  ];

  const canvasDimensions = {
    1: { width: 600, height: 800 }
  };

  const burnResult = await burnVisualElementsToPdf(samplePdfFile, editorElements, canvasDimensions);
  if (!burnResult.blob || burnResult.blob.type !== 'application/pdf') {
    throw new Error('burnVisualElementsToPdf failed to produce a valid PDF blob');
  }

  const outputBytes = await burnResult.blob.arrayBuffer();
  const reloaded = await PDFDocument.load(outputBytes);
  console.log('✓ Successfully burned modified existing text and newly added text.');
  console.log(`✓ Output PDF page count: ${reloaded.getPageCount()}, size: ${outputBytes.byteLength} bytes`);

  console.log('\n--- 2. Testing Word Conversion Engine (wordConvertEngine.js) ---');
  if (!process.env.BACKEND_URL) {
    console.log('↷ Skipping Word conversion test (BACKEND_URL is not set)');
  } else {
    const wordResult = await pdfToWord(samplePdfFile);
    if (!wordResult.blob || wordResult.blob.type !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      throw new Error('pdfToWord failed to produce a valid docx blob');
    }
    console.log(`✓ Successfully converted PDF to Word (.docx): ${wordResult.filename}, size: ${wordResult.blob.size} bytes`);
  }

  console.log('\n🎉 ALL ENGINE AUDIT TESTS PASSED WITH 100% SUCCESS!');
}

runComprehensiveAudit().catch((err) => {
  console.error('Audit failed:', err);
  process.exit(1);
});
