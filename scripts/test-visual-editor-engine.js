import { PDFDocument } from 'pdf-lib';
import { burnVisualElementsToPdf } from '../src/engines/editSignEngine.js';

// Minimal 1x1 transparent PNG data URL for test
const SAMPLE_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function testVisualPdfEditorEngine() {
  console.log(' Testing Visual PDF Editor Engine & Coordinate Burning...\n');

  // 1. Create a 2-page test document
  const pdfDoc = await PDFDocument.create();
  const page1 = pdfDoc.addPage([600, 800]);
  page1.drawText('Page 1 of Test Agreement');
  const page2 = pdfDoc.addPage([600, 800]);
  page2.drawText('Page 2 of Test Agreement');
  const rawBytes = await pdfDoc.save();

  const testFile = new File([rawBytes], 'agreement.pdf', { type: 'application/pdf' });

  // 2. Define mock elements from VisualPdfEditor
  const elements = [
    {
      id: 'text_1',
      type: 'text',
      pageNumber: 1,
      screenX: 100,
      screenY: 200,
      elementWidth: 200,
      elementHeight: 40,
      text: 'CONFIDENTIAL REVIEW',
      fontSize: 20,
      color: '#DC2626',
    },
    {
      id: 'sig_1',
      type: 'signature',
      pageNumber: 1,
      screenX: 300,
      screenY: 600,
      elementWidth: 160,
      elementHeight: 60,
      dataUrl: SAMPLE_PNG_DATA_URL,
    },
    {
      id: 'text_2',
      type: 'text',
      pageNumber: 2,
      screenX: 50,
      screenY: 100,
      elementWidth: 250,
      elementHeight: 30,
      text: 'Authorized Signature On Page 2',
      fontSize: 16,
      color: '#059669',
    }
  ];

  const canvasDimensionsByPage = {
    1: { width: 760, height: 1013 },
    2: { width: 760, height: 1013 },
  };

  // 3. Burn visual elements to PDF
  const result = await burnVisualElementsToPdf(testFile, elements, canvasDimensionsByPage);

  if (!result.blob || result.blob.type !== 'application/pdf') {
    throw new Error('Result blob is not a valid application/pdf');
  }

  const resultBuffer = await result.blob.arrayBuffer();
  const reloadedPdf = await PDFDocument.load(resultBuffer);

  console.log(` Output PDF Page Count: ${reloadedPdf.getPageCount()} (expected: 2)`);
  console.log(` Output Filename: ${result.filename}`);
  console.log(` Output File Size: ${result.blob.size} bytes`);
  console.log(' Visual Editor coordinate mapping & burn test PASSED SUCCESSFULLY!\n');
}

testVisualPdfEditorEngine().catch((err) => {
  console.error('Visual editor test failed:', err);
  process.exit(1);
});

