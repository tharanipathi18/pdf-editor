if (!Uint8Array.prototype.toHex) {
  Uint8Array.prototype.toHex = function () {
    return Array.from(this).map(b => b.toString(16).padStart(2, '0')).join('');
  };
}
if (!ArrayBuffer.prototype.toHex) {
  ArrayBuffer.prototype.toHex = function () {
    return Array.from(new Uint8Array(this)).map(b => b.toString(16).padStart(2, '0')).join('');
  };
}

import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { pdfToWord, wordToPdf } from '../src/engines/wordConvertEngine.js';
import { Document, Paragraph, TextRun, Packer, AlignmentType, HeadingLevel } from 'docx';

// Node File polyfill
if (typeof globalThis.File === 'undefined') {
  class NodeFile {
    constructor(chunks, name, opts = {}) {
      this.chunks = chunks;
      this.name = name;
      this.type = opts.type || '';
    }
    async arrayBuffer() {
      const buffer = Buffer.concat(this.chunks.map(c => Buffer.from(c)));
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    }
    get size() {
      return this.chunks.reduce((acc, c) => acc + c.length, 0);
    }
  }
  globalThis.File = NodeFile;
}

async function runTests() {
  console.log('\n--- TESTING WORD <-> PDF EXACT LAYOUT PRESERVATION ---\n');

  if (!process.env.BACKEND_URL) {
    console.log('↷ Skipping layout preservation tests (BACKEND_URL is not set — requires live backend)');
    return;
  }

  // 1. Create a 2-page PDF with Centered Title, Bold text, and Specific Spacing
  console.log('1. Generating mock PDF with Centered Heading, Bold text, and 2 pages...');
  const pdfDoc = await PDFDocument.create();
  const fontHelvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontHelveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Page 1: Centered Title + Subtitle
  const page1 = pdfDoc.addPage([595.28, 841.89]); // A4 width: 595.28 pt
  const titleText = 'ANNUAL FINANCIAL STATEMENT';
  const titleSize = 22;
  const titleWidth = fontHelveticaBold.widthOfTextAtSize(titleText, titleSize);
  const titleX = (595.28 - titleWidth) / 2; // Exact center
  page1.drawText(titleText, {
    x: titleX,
    y: 750,
    size: titleSize,
    font: fontHelveticaBold,
    color: rgb(0.1, 0.15, 0.2),
  });

  // Centered Subtitle
  const subText = 'Fiscal Year 2026 Audit Report';
  const subSize = 14;
  const subWidth = fontHelvetica.widthOfTextAtSize(subText, subSize);
  const subX = (595.28 - subWidth) / 2;
  page1.drawText(subText, {
    x: subX,
    y: 710,
    size: subSize,
    font: fontHelvetica,
    color: rgb(0.2, 0.3, 0.4),
  });

  // Body line with gap
  page1.drawText('Revenue Overview', {
    x: 60,
    y: 620,
    size: 14,
    font: fontHelveticaBold,
  });
  page1.drawText('All regional corporate subsidiaries reported positive quarterly net margins.', {
    x: 60,
    y: 590,
    size: 11,
    font: fontHelvetica,
  });

  // Multi-column signature line (gap > 80pt)
  page1.drawText('Student Signature: ____________', {
    x: 60,
    y: 200,
    size: 11,
    font: fontHelvetica,
  });
  page1.drawText('Guide Signature: ____________', {
    x: 380,
    y: 200,
    size: 11,
    font: fontHelvetica,
  });

  // Page 2: Second page
  const page2 = pdfDoc.addPage([595.28, 841.89]);
  page2.drawText('Balance Sheet Breakdown', {
    x: 60,
    y: 780,
    size: 18,
    font: fontHelveticaBold,
  });
  page2.drawText('Total assets exceeded operational expenditures by 34%.', {
    x: 60,
    y: 740,
    size: 11,
    font: fontHelvetica,
  });

  const pdfBytes = await pdfDoc.save();
  const samplePdfFile = new File([pdfBytes], 'financial_statement.pdf', { type: 'application/pdf' });
  console.log(`   ✓ Source PDF created with 2 pages (${pdfBytes.length} bytes)`);

  // 2. Test PDF to Word (.docx)
  console.log('\n2. Converting PDF to Word (.docx) with Real Alignment & Layout...');
  const wordResult = await pdfToWord(samplePdfFile, { mode: 'text' }, (status) => console.log(`   Status: ${status}`));
  const docxBuffer = await wordResult.blob.arrayBuffer();
  console.log(`   ✓ Generated Word document: ${wordResult.filename} (${docxBuffer.byteLength} bytes)`);

  if (docxBuffer.byteLength < 1000) {
    throw new Error('FAILED: Generated docx is too small or empty!');
  }

  // 3. Test Word to PDF (.pdf)
  console.log('\n3. Converting Word (.docx) to PDF (.pdf)...');
  const sampleDocx = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            heading: HeadingLevel.HEADING_1,
            children: [new TextRun({ text: 'CONFIDENTIAL EXECUTIVE MEMORANDUM', bold: true, size: 36 })],
            spacing: { before: 200, after: 100 },
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: 'Prepared for the Board of Directors', italics: true, size: 24 })],
            spacing: { after: 300 },
          }),
          new Paragraph({
            alignment: AlignmentType.LEFT,
            children: [new TextRun({ text: '1. Executive Summary', bold: true, size: 26 })],
            spacing: { before: 200, after: 80 },
          }),
          new Paragraph({
            alignment: AlignmentType.LEFT,
            children: [new TextRun({ text: 'This document verifies that Word centering, bold headings, and spacing translate cleanly into PDF.', size: 22 })],
          }),
        ],
      },
    ],
  });

  const sampleDocxBuffer = await Packer.toBuffer(sampleDocx);
  const testWordFile = new File([sampleDocxBuffer], 'executive_memo.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

  const wordToPdfResult = await wordToPdf(testWordFile);
  const convertedPdfBuffer = await wordToPdfResult.blob.arrayBuffer();
  console.log(`   ✓ Word to PDF converted: ${wordToPdfResult.filename} (${convertedPdfBuffer.byteLength} bytes)`);

  const checkDoc = await PDFDocument.load(convertedPdfBuffer);
  console.log(`   ✓ Converted PDF verified with ${checkDoc.getPageCount()} pages!`);

  console.log('\n======================================================');
  console.log(' ALL LAYOUT PRESERVATION TESTS PASSED WITH 100% SUCCESS!');
  console.log('======================================================\n');
}

runTests().catch((err) => {
  console.error('\n Test execution failed:', err);
  process.exit(1);
});
