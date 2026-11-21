import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  ChevronLeft, 
  ChevronRight, 
  ZoomIn, 
  ZoomOut, 
  Maximize2, 
  Minimize2, 
  Eye, 
  FileText, 
  Layers, 
  Lock, 
  AlertCircle,
  ExternalLink,
  CheckCircle2
} from 'lucide-react';
import JSZip from 'jszip';
import { renderPageToCanvas, pdfjsLib } from '../../engines/pdfjsSetup';
import { formatBytes } from '../../utils/formatters';

export default function ProcessedDocumentPreview({ 
  blob, 
  filename = 'document', 
  downloadUrl, 
  isZip = false,
  password = null,
  onBackToEdit = null
}) {
  // Derive file type directly during render without effect cascading
  const lowerName = (filename || '').toLowerCase();
  const mime = (blob?.type || '').toLowerCase();
  const fileType = (() => {
    if (isZip || lowerName.endsWith('.zip') || mime.includes('zip')) return 'zip';
    if (lowerName.endsWith('.docx') || mime.includes('wordprocessingml') || mime.includes('officedocument')) return 'docx';
    if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg') || lowerName.endsWith('.png') || mime.startsWith('image/')) return 'image';
    return 'pdf';
  })();

  const [numPages, setNumPages] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoomScale, setZoomScale] = useState(1.1);
  const [isLoading, setIsLoading] = useState(true);
  const [renderError, setRenderError] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [thumbnails, setThumbnails] = useState([]);
  const [pdfDocInstance, setPdfDocInstance] = useState(null);

  // For ZIP archives (e.g., pdf-to-jpg images or split PDFs)
  const [zipFiles, setZipFiles] = useState([]);
  const [activeZipFileIndex, setActiveZipFileIndex] = useState(0);

  // For password-protected PDFs
  const [isEncrypted, setIsEncrypted] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState(password || '');
  const [unlockError, setUnlockError] = useState(null);

  const canvasRef = useRef(null);
  const docxContainerRef = useRef(null);
  const previewScrollContainerRef = useRef(null);

  // Load and initialize PDF preview
  const loadPdf = useCallback(async (buffer, pwd = null) => {
    setIsLoading(true);
    setRenderError(null);
    setUnlockError(null);
    try {
      const copy = buffer.slice(0);
      const loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(copy),
        password: pwd || password || undefined,
        cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/',
        cMapPacked: true,
      });

      const doc = await loadingTask.promise;
      setPdfDocInstance(doc);
      setNumPages(doc.numPages);
      setCurrentPage(1);
      setIsEncrypted(false);

      // Generate quick thumbnails for navigation
      const thumbList = [];
      const thumbMax = Math.min(doc.numPages, 12);
      for (let i = 1; i <= thumbMax; i++) {
        try {
          const tCanvas = await renderPageToCanvas(doc, i, 0.25);
          thumbList.push({
            pageNumber: i,
            dataUrl: tCanvas.toDataURL('image/jpeg', 0.75),
          });
        } catch {
          // ignore thumbnail render failure
        }
      }
      setThumbnails(thumbList);
    } catch (err) {
      if (err.name === 'PasswordException' || (err.message && err.message.toLowerCase().includes('password'))) {
        setIsEncrypted(true);
        if (pwd) {
          setUnlockError('Incorrect password. Please enter the password used to protect this file.');
        }
      } else {
        console.error('Failed to parse PDF preview:', err);
        setRenderError('Unable to render PDF preview directly. You can inspect it by opening in a new tab.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [password]);

  // Initial PDF Load
  useEffect(() => {
    if (fileType !== 'pdf' || !blob) return;
    let isCancelled = false;
    queueMicrotask(() => {
      if (!isCancelled) setIsLoading(true);
    });

    blob.arrayBuffer().then((buf) => {
      if (!isCancelled) {
        loadPdf(buf);
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [fileType, blob, loadPdf]);

  // Render current PDF page to canvas when doc, page, or zoom changes
  useEffect(() => {
    if (fileType !== 'pdf' || !pdfDocInstance || isEncrypted) return;
    let isCancelled = false;

    const renderPage = async () => {
      try {
        const page = await pdfDocInstance.getPage(currentPage);
        if (isCancelled) return;
        const viewport = page.getViewport({ scale: zoomScale });
        const canvas = canvasRef.current;
        if (!canvas) return;

        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvasContext: ctx,
          viewport,
        }).promise;
      } catch (err) {
        if (!isCancelled) {
          console.error('Error rendering page preview:', err);
        }
      }
    };

    renderPage();

    return () => {
      isCancelled = true;
    };
  }, [fileType, pdfDocInstance, currentPage, zoomScale, isEncrypted]);

  // Word (.docx) Rendering via docx-preview
  useEffect(() => {
    if (fileType !== 'docx' || !blob) return;
    let isCancelled = false;
    queueMicrotask(() => {
      if (!isCancelled) {
        setIsLoading(true);
        setRenderError(null);
      }
    });

    const renderWord = async () => {
      try {
        const arrayBuffer = await blob.arrayBuffer();
        if (isCancelled) return;
        const { renderAsync } = await import('docx-preview');
        const container = docxContainerRef.current;
        if (!container || isCancelled) return;

        container.innerHTML = '';
        await renderAsync(arrayBuffer, container, null, {
          className: 'docx-preview-doc',
          inWrapper: false,
          ignoreWidth: false,
          ignoreHeight: false,
          breakPages: true,
        });
      } catch (err) {
        if (!isCancelled) {
          console.error('Failed to preview Word document:', err);
          setRenderError('Could not preview Word document layout. Your file is ready for download.');
        }
      } finally {
        if (!isCancelled) setIsLoading(false);
      }
    };

    renderWord();

    return () => {
      isCancelled = true;
    };
  }, [fileType, blob]);

  // ZIP Archive Processing
  useEffect(() => {
    if (fileType !== 'zip' || !blob) return;
    let isCancelled = false;
    queueMicrotask(() => {
      if (!isCancelled) {
        setIsLoading(true);
        setRenderError(null);
      }
    });

    const unpackZip = async () => {
      try {
        const arrayBuffer = await blob.arrayBuffer();
        const zip = await JSZip.loadAsync(arrayBuffer);
        const filesFound = [];

        for (const [relativePath, zipEntry] of Object.entries(zip.files)) {
          if (zipEntry.dir) continue;
          const lower = relativePath.toLowerCase();
          const entryBuffer = await zipEntry.async('arraybuffer');
          
          if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png')) {
            const imgBlob = new Blob([entryBuffer], { type: 'image/jpeg' });
            filesFound.push({
              name: relativePath,
              type: 'image',
              url: URL.createObjectURL(imgBlob),
              size: entryBuffer.byteLength,
            });
          } else if (lower.endsWith('.pdf')) {
            const pdfBlobItem = new Blob([entryBuffer], { type: 'application/pdf' });
            filesFound.push({
              name: relativePath,
              type: 'pdf',
              url: URL.createObjectURL(pdfBlobItem),
              buffer: entryBuffer,
              size: entryBuffer.byteLength,
            });
          } else {
            filesFound.push({
              name: relativePath,
              type: 'other',
              size: entryBuffer.byteLength,
            });
          }
        }

        if (!isCancelled) {
          setZipFiles(filesFound);
          setActiveZipFileIndex(0);
          setIsLoading(false);

          // If first item is a PDF, load it
          if (filesFound.length > 0 && filesFound[0].type === 'pdf') {
            loadPdf(filesFound[0].buffer);
          }
        }
      } catch (err) {
        if (!isCancelled) {
          console.error('Failed to unpack ZIP for preview:', err);
          setRenderError('Could not inspect archive contents.');
          setIsLoading(false);
        }
      }
    };

    unpackZip();

    return () => {
      isCancelled = true;
    };
  }, [fileType, blob, loadPdf]);

  // Switch active item in a ZIP file
  const handleSelectZipFile = (index) => {
    setActiveZipFileIndex(index);
    const item = zipFiles[index];
    if (item && item.type === 'pdf' && item.buffer) {
      loadPdf(item.buffer);
    }
  };

  const handleUnlockPdf = (e) => {
    e.preventDefault();
    if (!unlockPassword.trim() || !blob) return;
    blob.arrayBuffer().then((buf) => {
      loadPdf(buf, unlockPassword);
    });
  };

  const handleZoom = (delta) => {
    setZoomScale((prev) => Math.min(2.5, Math.max(0.6, parseFloat((prev + delta).toFixed(2)))));
  };

  return (
    <div className={`w-full bg-[#131816] rounded-2xl border border-[#232D29] shadow-xl shadow-black/50 overflow-hidden flex flex-col transition-all ${
      isFullscreen ? 'fixed inset-0 z-50 rounded-none border-none p-4 bg-[#0B0E0D]/98 backdrop-blur-md' : 'relative'
    }`}>
      
      {/* ================= PREVIEW TOOLBAR ================= */}
      <div className="h-14 px-4 sm:px-6 border-b border-[#232D29] bg-[#131816] flex items-center justify-between gap-3 shrink-0">
        
        {/* Left: Status & File Info */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#1C2421] text-[#10B981] border border-[#232D29] text-xs font-bold shrink-0">
            <Eye className="w-3.5 h-3.5" />
            <span>Document Preview</span>
          </div>
          <span className="text-xs sm:text-sm font-semibold text-[#F9FAFB] truncate hidden sm:inline" title={filename}>
            {filename}
          </span>
        </div>

        {/* Center: PDF Page Controls */}
        {fileType === 'pdf' && !isEncrypted && numPages > 0 && (
          <div className="flex items-center gap-1.5 bg-[#0B0E0D] border border-[#232D29] rounded-xl px-2 py-1 shadow-2xs">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="p-1 rounded-lg text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421] disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
              title="Previous Page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-bold text-[#F9FAFB] px-1 select-none whitespace-nowrap">
              Page {currentPage} of {numPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= numPages}
              onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
              className="p-1 rounded-lg text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421] disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
              title="Next Page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Right: Zoom & Fullscreen Controls */}
        <div className="flex items-center gap-1.5">
          {fileType === 'pdf' && !isEncrypted && (
            <div className="hidden sm:flex items-center gap-1 bg-[#0B0E0D] border border-[#232D29] rounded-xl p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => handleZoom(-0.15)}
                disabled={zoomScale <= 0.6}
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421] disabled:opacity-30 transition-colors cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono font-bold text-[#D1D5DB] w-12 text-center select-none">
                {Math.round(zoomScale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => handleZoom(0.15)}
                disabled={zoomScale >= 2.4}
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421] disabled:opacity-30 transition-colors cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Fullscreen Toggle */}
          <button
            type="button"
            onClick={() => setIsFullscreen(!isFullscreen)}
            className="p-2 rounded-xl text-[#9CA3AF] hover:text-[#10B981] bg-[#0B0E0D] border border-[#232D29] hover:bg-[#1C2421] transition-colors shadow-2xs cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen' : 'Expand Fullscreen Preview'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>

      </div>

      {/* ================= PREVIEW CANVAS & DISPLAY AREA ================= */}
      <div 
        ref={previewScrollContainerRef}
        className="flex-1 min-h-[420px] max-h-[640px] overflow-auto bg-[#0B0E0D] p-4 sm:p-8 flex items-center justify-center relative select-none"
      >
        
        {/* Loading Spinner */}
        {isLoading && (
          <div className="absolute inset-0 bg-[#0B0E0D]/80 backdrop-blur-xs flex flex-col items-center justify-center gap-3 z-20">
            <div className="w-8 h-8 rounded-full border-3 border-[#10B981] border-t-transparent animate-spin" />
            <p className="text-xs font-bold text-[#10B981]">Rendering document preview...</p>
          </div>
        )}

        {/* Password Protection Screen */}
        {isEncrypted && (
          <div className="max-w-md w-full bg-[#131816] p-6 sm:p-8 rounded-2xl border border-[#232D29] shadow-xl text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[#1C2421] border border-[#232D29] text-[#10B981] flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-[#F9FAFB]">Password Protected Document</h3>
              <p className="text-xs text-[#9CA3AF] mt-1">
                This document is encrypted. Enter the password to preview its contents and verify security.
              </p>
            </div>

            <form onSubmit={handleUnlockPdf} className="space-y-3">
              <input
                type="password"
                placeholder="Enter password..."
                value={unlockPassword}
                onChange={(e) => setUnlockPassword(e.target.value)}
                className="w-full px-4 py-2.5 text-sm rounded-xl border border-[#232D29] bg-[#0B0E0D] text-[#F9FAFB] focus:border-[#10B981] focus:ring-2 focus:ring-[#10B981]/20 outline-none"
              />
              {unlockError && (
                <p className="text-xs text-red-400 font-semibold">{unlockError}</p>
              )}
              <button
                type="submit"
                className="w-full py-2.5 px-4 rounded-xl bg-[#10B981] hover:bg-[#059669] text-[#050807] text-xs font-black transition-all shadow-md cursor-pointer"
              >
                Unlock & Inspect Preview
              </button>
            </form>
          </div>
        )}

        {/* Rendering Error Fallback */}
        {renderError && !isEncrypted && (
          <div className="max-w-md p-6 rounded-2xl bg-[#131816] border border-[#232D29] text-center space-y-3 shadow-xs">
            <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
            <h4 className="text-sm font-bold text-[#F9FAFB]">Preview Unavailable in Browser</h4>
            <p className="text-xs text-[#9CA3AF]">{renderError}</p>
            {downloadUrl && (
              <a
                href={downloadUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#10B981] hover:underline"
              >
                <span>Open in new tab</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        )}

        {/* PDF Page Canvas (PURE WHITE PAPER) */}
        {fileType === 'pdf' && !isEncrypted && !renderError && (
          <div className="relative inline-block transition-transform duration-150">
            <canvas 
              ref={canvasRef} 
              className="bg-white rounded-lg shadow-2xl shadow-black/80 border border-stone-300 max-w-full h-auto block mx-auto"
            />
          </div>
        )}

        {/* Word Document (.docx) Preview (PURE WHITE PAPER CONTAINER) */}
        {fileType === 'docx' && !renderError && (
          <div 
            ref={docxContainerRef}
            className="w-full max-w-[794px] bg-white p-8 sm:p-12 rounded-xl border border-stone-300 shadow-2xl text-[#111827] text-left overflow-x-auto min-h-[500px]"
          />
        )}

        {/* Single Image Preview */}
        {fileType === 'image' && downloadUrl && (
          <div className="max-w-full max-h-full flex items-center justify-center">
            <img
              src={downloadUrl}
              alt={filename}
              className="max-h-[560px] max-w-full rounded-xl shadow-2xl border border-[#232D29] object-contain bg-white"
            />
          </div>
        )}

        {/* ZIP Archive Content Viewer */}
        {fileType === 'zip' && zipFiles.length > 0 && (
          <div className="w-full max-w-3xl space-y-4">
            {/* Active File Preview */}
            <div className="bg-[#131816] p-4 rounded-xl border border-[#232D29] shadow-md flex items-center justify-center min-h-[300px]">
              {zipFiles[activeZipFileIndex]?.type === 'image' ? (
                <img
                  src={zipFiles[activeZipFileIndex].url}
                  alt={zipFiles[activeZipFileIndex].name}
                  className="max-h-[460px] max-w-full object-contain rounded-lg border border-stone-300 bg-white"
                />
              ) : zipFiles[activeZipFileIndex]?.type === 'pdf' ? (
                <canvas 
                  ref={canvasRef} 
                  className="bg-white rounded-lg shadow-md border border-stone-300 max-w-full h-auto block mx-auto"
                />
              ) : (
                <div className="text-center p-8 space-y-2">
                  <FileText className="w-12 h-12 text-[#10B981] mx-auto" />
                  <p className="text-sm font-bold text-[#F9FAFB]">{zipFiles[activeZipFileIndex]?.name}</p>
                  <p className="text-xs text-[#9CA3AF]">{formatBytes(zipFiles[activeZipFileIndex]?.size || 0)}</p>
                </div>
              )}
            </div>

            {/* ZIP File Selector Tabs / Thumbnails */}
            <div className="bg-[#131816] p-3 rounded-xl border border-[#232D29] space-y-2">
              <span className="text-[11px] font-mono font-bold text-[#9CA3AF] uppercase tracking-wider block">
                Archive Contents ({zipFiles.length} files):
              </span>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {zipFiles.map((item, idx) => (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => handleSelectZipFile(idx)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all flex items-center gap-1.5 cursor-pointer shrink-0 ${
                      activeZipFileIndex === idx
                        ? 'bg-[#10B981] text-[#050807] font-bold shadow-xs'
                        : 'bg-[#1C2421] text-[#D1D5DB] hover:bg-[#232D29]'
                    }`}
                  >
                    <span>{item.name}</span>
                    <span className="text-[10px] opacity-75">({formatBytes(item.size)})</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

      </div>

      {/* ================= BOTTOM THUMBNAILS STRIP (For Multi-Page PDFs) ================= */}
      {fileType === 'pdf' && !isEncrypted && thumbnails.length > 1 && (
        <div className="p-3 bg-[#131816] border-t border-[#232D29] flex items-center gap-3 overflow-x-auto shrink-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#9CA3AF] shrink-0 pl-1">
            <Layers className="w-3.5 h-3.5 text-[#10B981]" />
            <span>Pages:</span>
          </div>
          <div className="flex gap-2 min-w-0">
            {thumbnails.map((t) => (
              <button
                key={t.pageNumber}
                type="button"
                onClick={() => setCurrentPage(t.pageNumber)}
                className={`relative rounded-md overflow-hidden border-2 transition-all shrink-0 cursor-pointer ${
                  currentPage === t.pageNumber
                    ? 'border-[#10B981] ring-2 ring-[#10B981]/40 scale-105'
                    : 'border-[#232D29] hover:border-[#10B981]/60 opacity-60 hover:opacity-100'
                }`}
              >
                <img
                  src={t.dataUrl}
                  alt={`Page ${t.pageNumber}`}
                  className="w-10 h-14 object-cover bg-white"
                />
                <span className="absolute bottom-0 inset-x-0 bg-black/80 text-white text-[9px] font-mono text-center leading-tight py-0.5">
                  {t.pageNumber}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ================= QUALITY & VERIFICATION BAR ================= */}
      <div className="px-4 py-2.5 bg-[#131816] border-t border-[#232D29] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 text-emerald-400 font-semibold">
          <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
          <span>Output verified • Ready for instant download</span>
        </div>
        {onBackToEdit && (
          <button
            type="button"
            onClick={onBackToEdit}
            className="text-xs font-bold text-[#10B981] hover:underline cursor-pointer"
          >
            Notice something wrong? Re-adjust in Editor
          </button>
        )}
      </div>

    </div>
  );
}
