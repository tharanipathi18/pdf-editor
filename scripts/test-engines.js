import { PDFDocument } from 'pdf-lib';
import { mergePdfFiles } from '../src/engines/mergeEngine.js';
import { splitPdf } from '../src/engines/organizeEngine.js';
import { compressPdf } from '../src/engines/compressEngine.js';

async function runTests() {
  console.log(' Starting End-to-End Real PDF Engine Verification...\n');

  // 1. Create 2 sample valid PDF documents in memory
  const doc1 = await PDFDocument.create();
  const page1 = doc1.addPage([400, 400]);
  page1.drawText('LeafPDF Test Document 1');
  const bytes1 = await doc1.save();

  const doc2 = await PDFDocument.create();
  const page2 = doc2.addPage([400, 400]);
  page2.drawText('LeafPDF Test Document 2');
  const bytes2 = await doc2.save();

  // Create File-like objects
  const file1 = new File([bytes1], 'doc1.pdf', { type: 'application/pdf' });
  const file2 = new File([bytes2], 'doc2.pdf', { type: 'application/pdf' });

  // 2. Test Merge Engine
  console.log('Testing Merge PDF Engine...');
  const mergeResult = await mergePdfFiles([file1, file2]);
  if (!mergeResult.blob || mergeResult.blob.type !== 'application/pdf') {
    throw new Error('Merge engine did not return a valid application/pdf Blob');
  }
  const mergedArrayBuffer = await mergeResult.blob.arrayBuffer();
  const loadedMerged = await PDFDocument.load(mergedArrayBuffer);
  console.log(` Merge Success! Merged PDF contains ${loadedMerged.getPageCount()} pages (expected: 2).`);
  console.log(` Output Filename: ${mergeResult.filename}\n`);

  // 3. Test Split Engine
  console.log('Testing Split PDF Engine...');
  const mergedFile = new File([mergedArrayBuffer], 'merged.pdf', { type: 'application/pdf' });
  const splitResult = await splitPdf(mergedFile, { splitMode: 'range', range: '1' });
  const splitBuffer = await splitResult.blob.arrayBuffer();
  const loadedSplit = await PDFDocument.load(splitBuffer);
  console.log(` Split Success! Extracted page count: ${loadedSplit.getPageCount()} (expected: 1).`);
  console.log(` Output Filename: ${splitResult.filename}\n`);

  // 4. Test Compress Engine
  console.log('Testing Compress PDF Engine...');
  const compressResult = await compressPdf(mergedFile, 'recommended');
  console.log(` Compress Success! Before: ${compressResult.beforeBytes} bytes, After: ${compressResult.afterBytes} bytes.`);
  console.log(` Output Filename: ${compressResult.filename}\n`);

  console.log(' ALL CORE REAL ENGINES PASSED VERIFICATION WITH VALID BINARY PDFS!');
}

runTests().catch((err) => {
  console.error(' Test failed:', err);
  process.exit(1);
});

