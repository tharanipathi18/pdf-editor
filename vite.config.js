import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'

// Plugin to ensure pdf.worker.min.mjs is copied to public/
function copyPdfWorkerPlugin() {
  return {
    name: 'copy-pdf-worker',
    buildStart() {
      const rootDir = import.meta.dirname || process.cwd()
      const srcWorker = path.resolve(rootDir, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs')
      const destDir = path.resolve(rootDir, 'public')
      const destWorker = path.resolve(destDir, 'pdf.worker.min.mjs')
      if (fs.existsSync(srcWorker)) {
        if (!fs.existsSync(destDir)) {
          fs.mkdirSync(destDir, { recursive: true })
        }
        if (!fs.existsSync(destWorker)) {
          fs.copyFileSync(srcWorker, destWorker)
          console.log('[vite-plugin] Copied pdf.worker.min.mjs to public/')
        }
      }
    }
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    copyPdfWorkerPlugin(),
  ],
})
