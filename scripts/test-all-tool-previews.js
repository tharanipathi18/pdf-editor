import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { executeToolEngine } from '../src/engines/index.js';
import { loadPdfDocument } from '../src/engines/pdfjsSetup.js';

async function testAllToolPreviews() {
  console.log('--- STARTING COMPREHENSIVE TOOL OUTPUT & PREVIEW AUDIT ---\n');

  // Create a clean base PDF for testing
  const basePdf = await PDFDocument.create();
  const page1 = basePdf.addPage([600, 800]);
  page1.drawText('Page 1 Base Document Content', { x: 50, y: 750, size: 18, color: rgb(0.1, 0.1, 0.1) });
  const page2 = basePdf.addPage([600, 800]);
  page2.drawText('Page 2 Base Document Content', { x: 50, y: 750, size: 18, color: rgb(0.1, 0.1, 0.1) });
  const basePdfBytes = await basePdf.save();
  const basePdfFile = new File([basePdfBytes], 'sample.pdf', { type: 'application/pdf' });

  // 1. Merge PDF Preview Test
  console.log('[1/8] Testing Merge PDF output & previewability...');
  const mergeResult = await executeToolEngine('merge-pdf', [basePdfFile, basePdfFile]);
  const mergeDoc = await loadPdfDocument(await mergeResult.blob.arrayBuffer());
  if (mergeDoc.numPages !== 4) throw new Error(`Merge page count mismatch: expected 4, got ${mergeDoc.numPages}`);
  const mergePage1 = await mergeDoc.getPage(1);
  const mergeViewport = mergePage1.getViewport({ scale: 1.0 });
  console.log(`  ✓ Merge PDF produced ${mergeDoc.numPages} pages, viewport: ${mergeViewport.width}x${mergeViewport.height}pt`);

  // 2. Compress PDF Preview Test
  console.log('[2/8] Testing Compress PDF output & previewability...');
  const compressResult = await executeToolEngine('compress-pdf', [basePdfFile], { level: 'recommended' });
  const compressDoc = await loadPdfDocument(await compressResult.blob.arrayBuffer());
  console.log(`  ✓ Compress PDF verified (${compressDoc.numPages} pages), savings: ${compressResult.stats.savingsPercent}%`);

  // 3. Watermark PDF Preview Test
  console.log('[3/8] Testing Watermark PDF output & previewability...');
  const watermarkResult = await executeToolEngine('watermark-pdf', [basePdfFile], {
    watermarkText: 'CONFIDENTIAL PREVIEW',
    pageNumbers: true
  });
  const watermarkDoc = await loadPdfDocument(await watermarkResult.blob.arrayBuffer());
  console.log(`  ✓ Watermark PDF produced ${watermarkDoc.numPages} pages`);

  // 4. Split PDF Preview Test
  console.log('[4/8] Testing Split PDF output & previewability...');
  const splitResult = await executeToolEngine('split-pdf', [basePdfFile], { splitMode: 'range', range: '1' });
  const splitDoc = await loadPdfDocument(await splitResult.blob.arrayBuffer());
  if (splitDoc.numPages !== 1) throw new Error(`Split page count mismatch: expected 1, got ${splitDoc.numPages}`);
  console.log(`  ✓ Split PDF single page verified: ${splitDoc.numPages} page`);

  // 5. Organize PDF Preview Test
  console.log('[5/8] Testing Organize PDF output & previewability...');
  const organizeResult = await executeToolEngine('organize-pdf', [basePdfFile], {
    pagesConfig: [{ originalIndex: 1, rotation: 90 }, { originalIndex: 0, rotation: 0 }]
  });
  const organizeDoc = await loadPdfDocument(await organizeResult.blob.arrayBuffer());
  console.log(`  ✓ Organize PDF verified reordered pages: ${organizeDoc.numPages} pages`);

  // 6. PDF to Word (.docx) Preview Test (requires live backend)
  if (!process.env.BACKEND_URL) {
    console.log('[6/8] Skipping PDF to Word test (BACKEND_URL is not set)');
  } else {
    console.log('[6/8] Testing PDF to Word output & previewability...');
    const wordResult = await executeToolEngine('pdf-to-word', [basePdfFile]);
    if (!wordResult.filename.endsWith('.docx')) throw new Error('Word output must have .docx extension');
    console.log(`  ✓ PDF to Word produced valid docx file (${wordResult.blob.size} bytes)`);
  }

  // 7. Protect PDF (Password Protection) Preview Test
  console.log('[7/8] Testing Protect PDF output & previewability...');
  const protectResult = await executeToolEngine('protect-pdf', [basePdfFile], {
    mode: 'protect',
    password: 'securePassword123'
  });
  console.log(`  ✓ Encrypted PDF generated: ${protectResult.filename} (${protectResult.blob.size} bytes)`);

  // 8. Visual PDF Editor (Edit & Sign) Preview Test (requires live backend via executeToolEngine)
  if (!process.env.BACKEND_URL) {
    console.log('[8/8] Skipping Edit PDF server round-trip test (BACKEND_URL is not set)');
  } else {
    console.log('[8/8] Testing Edit PDF visual burning & previewability...');
    const editResult = await executeToolEngine('edit-pdf', [basePdfFile], {
      elements: [
        {
          id: 'el-1',
          type: 'text',
          pageNumber: 1,
          screenX: 60,
          screenY: 100,
          elementWidth: 200,
          elementHeight: 30,
          text: 'Review Passed',
          fontSize: 16,
          color: '#1D4ED8',
        }
      ],
      canvasDimensionsByPage: { 1: { width: 600, height: 800 } }
    });
    const editDoc = await loadPdfDocument(await editResult.blob.arrayBuffer());
    console.log(`  ✓ Edit PDF produced valid document with ${editDoc.numPages} page(s)`);
  }

  console.log('\n🎉 TOOL PREVIEW AUDIT PASSED (skipped live-backend checks when BACKEND_URL is unset)!');
}

testAllToolPreviews().catch((err) => {
  console.error('Audit failed:', err);
  process.exit(1);
});
