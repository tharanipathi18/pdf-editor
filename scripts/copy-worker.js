import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const projectRoot = path.resolve(__dirname, '..');
const srcWorker = path.join(projectRoot, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs');
const destDir = path.join(projectRoot, 'public');
const destWorker = path.join(destDir, 'pdf.worker.min.mjs');

try {
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  if (fs.existsSync(srcWorker)) {
    fs.copyFileSync(srcWorker, destWorker);
    console.log(' Successfully copied pdf.worker.min.mjs to public/');
  } else {
    console.warn(' Warning: pdf.worker.min.mjs not found in node_modules/pdfjs-dist/build');
  }
} catch (error) {
  console.error(' Error copying pdf worker:', error);
}

