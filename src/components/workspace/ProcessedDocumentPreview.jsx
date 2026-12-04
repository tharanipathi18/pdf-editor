import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  forwardRef,
  useImperativeHandle,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  Eye,
  FileText,
  Lock,
  AlertCircle,
  ExternalLink,
  CheckCircle2,
  PenLine,
  Download,
} from 'lucide-react';
import JSZip from 'jszip';
import { pdfjsLib } from '../../engines/pdfjsSetup';
import { formatBytes } from '../../utils/formatters';

function LazyPdfPage({
  pdfDoc,
  pageNumber,
  zoomScale,
  defaultSize,
  scrollRootRef,
  registerPageRef,
  onVisibleRatioChange,
}) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const renderTaskRef = useRef(null);

  const [baseSize, setBaseSize] = useState(null);
  const [isNearViewport, setIsNearViewport] = useState(pageNumber <= 2);

  const effectiveBase = baseSize || defaultSize;
  const cssWidth = Math.max(1, Math.floor(effectiveBase.width * zoomScale));
  const cssHeight = Math.max(1, Math.floor(effectiveBase.height * zoomScale));

  const setRefs = useCallback(
    (node) => {
      containerRef.current = node;
      registerPageRef(pageNumber, node);
    },
    [pageNumber, registerPageRef]
  );

  // Measure true aspect ratio for this individual page (handles mixed portrait/landscape PDFs)
  useEffect(() => {
    if (!pdfDoc) return undefined;
    let isCancelled = false;
    pdfDoc
      .getPage(pageNumber)
      .then((page) => {
        if (isCancelled) return;
        const vp = page.getViewport({ scale: 1 });
        setBaseSize({ width: vp.width, height: vp.height });
      })
      .catch(() => {
        // Ignore transient cleanup race on unmount
      });
    return () => {
      isCancelled = true;
    };
  }, [pdfDoc, pageNumber]);

  // Pre-render pages near the viewport and free off-screen canvas buffers on huge PDFs
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return undefined;

    const preloadObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setIsNearViewport(entry.isIntersecting);
      },
      {
        root: scrollRootRef.current || null,
        rootMargin: '420px 0px',
        threshold: 0,
      }
    );

    const visibilityObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        onVisibleRatioChange(pageNumber, entry.isIntersecting ? entry.intersectionRatio : 0);
      },
      {
        root: scrollRootRef.current || null,
        threshold: [0, 0.15, 0.35, 0.6, 0.85, 1],
      }
    );

    preloadObserver.observe(node);
    visibilityObserver.observe(node);

    return () => {
      preloadObserver.disconnect();
      visibilityObserver.disconnect();
      onVisibleRatioChange(pageNumber, 0);
    };
  }, [pageNumber, scrollRootRef, onVisibleRatioChange]);

  // Render high-DPI PDF.js bitmap only while near viewport; release GPU backing when off-screen
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!pdfDoc || !canvas) return undefined;

    if (!isNearViewport) {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
      canvas.width = 0;
      canvas.height = 0;
      return undefined;
    }

    let isCancelled = false;

    const renderPage = async () => {
      try {
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {
            // ignore
          }
          renderTaskRef.current = null;
        }

        const page = await pdfDoc.getPage(pageNumber);
        if (isCancelled) return;

        const viewport = page.getViewport({ scale: zoomScale });
        const outputScale = Math.min(Math.max(window.devicePixelRatio || 1, 2), 3);
        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
        const task = page.render({
          canvasContext: ctx,
          viewport,
          transform,
        });
        renderTaskRef.current = task;
        await task.promise;
        renderTaskRef.current = null;
      } catch (err) {
        if (!isCancelled && err?.name !== 'RenderingCancelledException') {
          console.error(`Error rendering preview page ${pageNumber}:`, err);
        }
      }
    };

    renderPage();

    return () => {
      isCancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc, pageNumber, zoomScale, isNearViewport]);

  return (
    <div
      ref={setRefs}
      style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
      className="relative shrink-0 bg-white rounded-lg shadow-sm border border-stone-300 overflow-hidden"
    >
      <canvas ref={canvasRef} className="block" />
      <span className="pointer-events-none absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono text-white">
        {pageNumber}
      </span>
    </div>
  );
}

const ProcessedDocumentPreview = forwardRef(function ProcessedDocumentPreview({
  blob,
  filename = 'document',
  downloadUrl,
  isZip = false,
  password = null,
  onBackToEdit = null,
  onEditPdf = null,
  onPageStateChange = null,
}, ref) {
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
  const [pageJumpInput, setPageJumpInput] = useState('1');
  const [zoomScale, setZoomScale] = useState(1.0);
  const [renderedZoomScale, setRenderedZoomScale] = useState(1.0);
  const [isLoading, setIsLoading] = useState(true);
  const [renderError, setRenderError] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pdfDocInstance, setPdfDocInstance] = useState(null);
  const [defaultPageSize, setDefaultPageSize] = useState({ width: 595, height: 842 });

  const [zipFiles, setZipFiles] = useState([]);
  const [activeZipFileIndex, setActiveZipFileIndex] = useState(0);

  const [isEncrypted, setIsEncrypted] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState(password || '');
  const [unlockError, setUnlockError] = useState(null);

  const docxContainerRef = useRef(null);
  const previewScrollContainerRef = useRef(null);
  const pageRefsMap = useRef(new Map());
  const visibleRatiosRef = useRef(new Map());
  const zipUrlsRef = useRef([]);

  const registerPageRef = useCallback((pageNum, node) => {
    if (node) {
      pageRefsMap.current.set(pageNum, node);
    } else {
      pageRefsMap.current.delete(pageNum);
    }
  }, []);

  const handleVisibleRatioChange = useCallback((pageNum, ratio) => {
    if (ratio > 0) {
      visibleRatiosRef.current.set(pageNum, ratio);
    } else {
      visibleRatiosRef.current.delete(pageNum);
    }

    let bestPage = null;
    let bestRatio = -1;
    visibleRatiosRef.current.forEach((r, p) => {
      if (r > bestRatio || (r === bestRatio && p < (bestPage ?? Infinity))) {
        bestRatio = r;
        bestPage = p;
      }
    });

    if (bestPage !== null) {
      setCurrentPage(bestPage);
      setPageJumpInput(String(bestPage));
    }
  }, []);

  const scrollToPage = useCallback(
    (targetPage) => {
      const clamped = Math.max(1, Math.min(numPages, Math.round(targetPage || 1)));
      setCurrentPage(clamped);
      setPageJumpInput(String(clamped));
      const targetNode = pageRefsMap.current.get(clamped);
      if (targetNode) {
        targetNode.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [numPages]
  );

  useImperativeHandle(
    ref,
    () => ({
      prevPage: () => scrollToPage(currentPage - 1),
      nextPage: () => scrollToPage(currentPage + 1),
      jumpToPage: (p) => scrollToPage(p),
      zoomIn: () => setZoomScale((prev) => Math.min(2.4, parseFloat((prev + 0.15).toFixed(2)))),
      zoomOut: () => setZoomScale((prev) => Math.max(0.6, parseFloat((prev - 0.15).toFixed(2)))),
    }),
    [currentPage, scrollToPage]
  );

  useEffect(() => {
    if (zoomScale === renderedZoomScale) return undefined;
    const timer = setTimeout(() => {
      setRenderedZoomScale(zoomScale);
    }, 120);
    return () => clearTimeout(timer);
  }, [zoomScale, renderedZoomScale]);

  useEffect(() => {
    if (onPageStateChange) {
      onPageStateChange({
        currentPage,
        totalPages: numPages,
        zoom: Math.round(zoomScale * 100),
        fileType,
      });
    }
  }, [onPageStateChange, currentPage, numPages, zoomScale, fileType]);

  const loadPdf = useCallback(
    async (buffer, pwd = null) => {
      setIsLoading(true);
      setRenderError(null);
      setUnlockError(null);
      visibleRatiosRef.current.clear();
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
        setPageJumpInput('1');
        setIsEncrypted(false);

        try {
          const firstPage = await doc.getPage(1);
          const vp1 = firstPage.getViewport({ scale: 1 });
          setDefaultPageSize({ width: vp1.width, height: vp1.height });
        } catch {
          // Keep default A4 aspect ratio fallback
        }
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
    },
    [password]
  );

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

  useEffect(() => {
    if (fileType !== 'image') return;
    queueMicrotask(() => setIsLoading(false));
  }, [fileType]);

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
            const url = URL.createObjectURL(imgBlob);
            zipUrlsRef.current.push(url);
            filesFound.push({
              name: relativePath,
              type: 'image',
              url,
              size: entryBuffer.byteLength,
            });
          } else if (lower.endsWith('.pdf')) {
            const pdfBlobItem = new Blob([entryBuffer], { type: 'application/pdf' });
            const url = URL.createObjectURL(pdfBlobItem);
            zipUrlsRef.current.push(url);
            filesFound.push({
              name: relativePath,
              type: 'pdf',
              url,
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
      zipUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      zipUrlsRef.current = [];
    };
  }, [fileType, blob, loadPdf]);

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
    setZoomScale((prev) => Math.min(2.4, Math.max(0.6, parseFloat((prev + delta).toFixed(2)))));
  };

  const handlePageJumpSubmit = (e) => {
    e.preventDefault();
    const parsed = parseInt(pageJumpInput, 10);
    if (!Number.isNaN(parsed)) {
      scrollToPage(parsed);
    } else {
      setPageJumpInput(String(currentPage));
    }
  };

  const pageNumbers = useMemo(
    () => Array.from({ length: Math.max(1, numPages) }, (_, idx) => idx + 1),
    [numPages]
  );

  const isActivePdfView =
    (fileType === 'pdf' || (fileType === 'zip' && zipFiles[activeZipFileIndex]?.type === 'pdf')) &&
    !isEncrypted &&
    !renderError;

  return (
    <div
      className={`w-full bg-[#131816] rounded-2xl border border-[#232D29] overflow-hidden flex flex-col ${
        isFullscreen ? 'fixed inset-0 z-50 rounded-none border-none p-3 sm:p-4 bg-[#0B0E0D]' : 'relative'
      }`}
    >
      {/* Preview Toolbar */}
      <div className="min-h-12 sm:min-h-14 px-3 sm:px-5 py-1.5 border-b border-[#232D29] bg-[#131816] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#1C2421] text-[#10B981] border border-[#232D29] text-xs font-bold shrink-0">
            <Eye className="w-3.5 h-3.5" />
            <span>Preview</span>
          </div>
          <span className="text-xs sm:text-sm font-semibold text-[#F9FAFB] truncate hidden sm:inline max-w-[180px]" title={filename}>
            {filename}
          </span>
        </div>

        {/* Page X / Total + Quick Page Jump Input */}
        {isActivePdfView && numPages > 0 && (
          <div className="flex items-center gap-1.5 bg-[#0B0E0D] border border-[#232D29] rounded-lg px-2 py-1">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => scrollToPage(currentPage - 1)}
              className="p-1 rounded text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421] disabled:opacity-30 disabled:pointer-events-none transition-colors duration-150 cursor-pointer"
              title="Previous Page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <form onSubmit={handlePageJumpSubmit} className="flex items-center gap-1 text-xs font-mono">
              <span className="text-[#9CA3AF] hidden sm:inline">Page</span>
              <input
                type="number"
                min={1}
                max={numPages}
                value={pageJumpInput}
                onChange={(e) => setPageJumpInput(e.target.value)}
                onBlur={handlePageJumpSubmit}
                aria-label="Jump to page number"
                className="w-11 px-1 py-0.5 text-center font-bold text-[#F9FAFB] bg-[#131816] border border-[#232D29] rounded focus:border-[#10B981] outline-none"
              />
              <span className="text-[#9CA3AF] font-bold whitespace-nowrap">/ {numPages}</span>
            </form>

            <button
              type="button"
              disabled={currentPage >= numPages}
              onClick={() => scrollToPage(currentPage + 1)}
              className="p-1 rounded text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421] disabled:opacity-30 disabled:pointer-events-none transition-colors duration-150 cursor-pointer"
              title="Next Page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          {isActivePdfView && (
            <div className="hidden sm:flex items-center gap-1 bg-[#0B0E0D] border border-[#232D29] rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => handleZoom(-0.15)}
                disabled={zoomScale <= 0.6}
                className="p-1.5 rounded text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421] disabled:opacity-30 transition-colors duration-150 cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono font-bold text-[#D1D5DB] w-11 text-center select-none">
                {Math.round(zoomScale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => handleZoom(0.15)}
                disabled={zoomScale >= 2.4}
                className="p-1.5 rounded text-[#9CA3AF] hover:text-[#10B981] hover:bg-[#1C2421] disabled:opacity-30 transition-colors duration-150 cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {fileType === 'pdf' && !isEncrypted && onEditPdf && (
            <button
              type="button"
              onClick={onEditPdf}
              className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#1C2421] hover:bg-[#232D29] border border-[#10B981]/50 text-[#10B981] text-xs font-bold inline-flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
              title="Edit this PDF in Visual Editor"
            >
              <PenLine className="w-3.5 h-3.5" />
              <span>Edit PDF</span>
            </button>
          )}

          {downloadUrl && (
            <a
              href={downloadUrl}
              download={filename}
              className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#050807] text-xs font-black inline-flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
              title="Download document"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Download</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => setIsFullscreen(!isFullscreen)}
            className="min-h-[36px] min-w-[36px] p-2 rounded-lg text-[#9CA3AF] hover:text-[#10B981] bg-[#0B0E0D] border border-[#232D29] hover:bg-[#1C2421] transition-colors duration-150 cursor-pointer flex items-center justify-center"
            title={isFullscreen ? 'Exit Fullscreen' : 'Expand Fullscreen Preview'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Preview Canvas */}
      <div
        ref={previewScrollContainerRef}
        className={`flex-1 min-h-[380px] sm:min-h-[440px] ${
          isFullscreen ? 'max-h-full' : 'max-h-[680px]'
        } overflow-auto touch-pan-x touch-pan-y overscroll-contain bg-[#0B0E0D] p-3 sm:p-6 flex relative select-none`}
      >
        {isLoading && (
          <div className="absolute inset-0 bg-[#0B0E0D]/90 flex flex-col items-center justify-center gap-3 z-20">
            <div className="w-8 h-8 rounded-full border-3 border-[#10B981] border-t-transparent animate-spin" />
            <p className="text-xs font-bold text-[#10B981]">Rendering document preview...</p>
          </div>
        )}

        {isEncrypted && (
          <div className="max-w-md w-full bg-[#131816] p-6 rounded-2xl border border-[#232D29] text-center space-y-4 m-auto">
            <div className="w-12 h-12 rounded-xl bg-[#1C2421] border border-[#232D29] text-[#10B981] flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-[#F9FAFB]">Password Protected Document</h3>
              <p className="text-xs text-[#9CA3AF] mt-1">
                Enter the password to preview its contents and verify security.
              </p>
            </div>

            <form onSubmit={handleUnlockPdf} className="space-y-3">
              <input
                type="password"
                placeholder="Enter password..."
                value={unlockPassword}
                onChange={(e) => setUnlockPassword(e.target.value)}
                className="w-full h-11 px-4 text-sm rounded-xl border border-[#232D29] bg-[#0B0E0D] text-[#F9FAFB] focus:border-[#10B981] outline-none"
              />
              {unlockError && (
                <p className="text-xs text-red-400 font-semibold">{unlockError}</p>
              )}
              <button
                type="submit"
                className="ui-interactive w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#10B981] hover:bg-[#059669] text-[#050807] text-xs font-black cursor-pointer"
              >
                Unlock & Inspect Preview
              </button>
            </form>
          </div>
        )}

        {renderError && !isEncrypted && (
          <div className="max-w-md p-6 rounded-2xl bg-[#131816] border border-[#232D29] text-center space-y-3 m-auto">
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

        {fileType === 'pdf' && !isEncrypted && !renderError && pdfDocInstance && (
          <div className="flex flex-col items-center gap-4 m-auto shrink-0">
            {pageNumbers.map((pageNumber) => (
              <LazyPdfPage
                key={pageNumber}
                pdfDoc={pdfDocInstance}
                pageNumber={pageNumber}
                zoomScale={renderedZoomScale}
                defaultSize={defaultPageSize}
                scrollRootRef={previewScrollContainerRef}
                registerPageRef={registerPageRef}
                onVisibleRatioChange={handleVisibleRatioChange}
              />
            ))}
          </div>
        )}

        {fileType === 'docx' && !renderError && (
          <div
            ref={docxContainerRef}
            className="w-full max-w-[794px] bg-white p-5 sm:p-10 rounded-xl border border-stone-300 shadow-sm text-[#111827] text-left overflow-x-auto min-h-[420px] mx-auto"
          />
        )}

        {fileType === 'image' && downloadUrl && (
          <div className="max-w-full max-h-full flex items-center justify-center m-auto">
            <img
              src={downloadUrl}
              alt={filename}
              className="max-h-[540px] max-w-full rounded-xl border border-[#232D29] object-contain bg-white"
            />
          </div>
        )}

        {fileType === 'zip' && zipFiles.length > 0 && (
          <div className="w-full max-w-3xl space-y-4 mx-auto">
            <div className="bg-[#131816] p-4 rounded-xl border border-[#232D29] flex items-center justify-center min-h-[280px]">
              {zipFiles[activeZipFileIndex]?.type === 'image' ? (
                <img
                  src={zipFiles[activeZipFileIndex].url}
                  alt={zipFiles[activeZipFileIndex].name}
                  className="max-h-[440px] max-w-full object-contain rounded-lg border border-stone-300 bg-white"
                />
              ) : zipFiles[activeZipFileIndex]?.type === 'pdf' && pdfDocInstance ? (
                <div className="flex flex-col items-center gap-4">
                  {pageNumbers.map((pageNumber) => (
                    <LazyPdfPage
                      key={pageNumber}
                      pdfDoc={pdfDocInstance}
                      pageNumber={pageNumber}
                      zoomScale={renderedZoomScale}
                      defaultSize={defaultPageSize}
                      scrollRootRef={previewScrollContainerRef}
                      registerPageRef={registerPageRef}
                      onVisibleRatioChange={handleVisibleRatioChange}
                    />
                  ))}
                </div>
              ) : (
                <div className="text-center p-8 space-y-2">
                  <FileText className="w-12 h-12 text-[#10B981] mx-auto" />
                  <p className="text-sm font-bold text-[#F9FAFB]">{zipFiles[activeZipFileIndex]?.name}</p>
                  <p className="text-xs text-[#9CA3AF]">{formatBytes(zipFiles[activeZipFileIndex]?.size || 0)}</p>
                </div>
              )}
            </div>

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
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors duration-150 flex items-center gap-1.5 cursor-pointer shrink-0 ${
                      activeZipFileIndex === idx
                        ? 'bg-[#10B981] text-[#050807] font-bold'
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

      {/* Quality & Verification Bar */}
      <div className="px-4 py-2.5 bg-[#131816] border-t border-[#232D29] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 text-emerald-400 font-semibold">
          <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
          <span>
            Output verified{isActivePdfView ? ` • ${numPages} page${numPages === 1 ? '' : 's'}` : ''} • Ready for download
          </span>
        </div>
        <div className="flex items-center gap-3">
          {fileType === 'pdf' && !isEncrypted && onEditPdf && (
            <button
              type="button"
              onClick={onEditPdf}
              className="text-xs font-bold text-[#10B981] hover:underline cursor-pointer"
            >
              Edit in PDF Editor
            </button>
          )}
          {onBackToEdit && (
            <button
              type="button"
              onClick={onBackToEdit}
              className="text-xs font-bold text-[#9CA3AF] hover:text-[#10B981] hover:underline cursor-pointer"
            >
              Re-adjust in Editor
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

export default ProcessedDocumentPreview;
