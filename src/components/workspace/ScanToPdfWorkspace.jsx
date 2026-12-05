import React, { useState, useRef, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
import {
  Camera,
  Upload,
  RotateCw,
  Trash2,
  ArrowLeft,
  ArrowRight,
  Sliders,
  VideoOff,
  RefreshCw,
  FileText,
  Loader2,
  AlertCircle
} from 'lucide-react';
import { applyDocumentScanFilter, createPdfFromScannedPages } from '../../engines/scanEngine';

const ScanToPdfWorkspace = forwardRef(function ScanToPdfWorkspace({ _tool, onComplete, initialFiles = [] }, ref) {
  // Captured pages: array of { id, originalDataUrl, dataUrl, filter: 'none' | 'scan' | 'contrast', rotation: 0 }
  const [pages, setPages] = useState([]);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraFacing, setCameraFacing] = useState('environment'); // 'environment' (back) or 'user' (front)
  const [cameraError, setCameraError] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeFilterAll, setActiveFilterAll] = useState('none');

  const videoRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const fileInputRef = useRef(null);

  // Load image files from device
  const handleFiles = useCallback((fileList) => {
    const filesArray = Array.from(fileList);
    const imageFiles = filesArray.filter((f) => f.type.startsWith('image/'));

    imageFiles.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const originalDataUrl = e.target.result;
        setPages((prev) => [
          ...prev,
          {
            id: `page-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
            originalDataUrl,
            dataUrl: originalDataUrl,
            filter: 'none',
            rotation: 0,
          },
        ]);
      };
      reader.readAsDataURL(file);
    });
  }, []);

  // If initial files were dropped or passed
  useEffect(() => {
    if (initialFiles && initialFiles.length > 0) {
      handleFiles(initialFiles);
    }
  }, [initialFiles, handleFiles]);

  // Clean up media stream on unmount or when camera turns off
  const stopCamera = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  // Start Camera with specified facing mode
  const startCamera = async (facing = cameraFacing) => {
    setCameraError(null);
    stopCamera();

    try {
      const constraints = {
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      mediaStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }
      setIsCameraActive(true);
    } catch (err) {
      console.error('Camera access error:', err);
      let message = 'Unable to access your camera. Please check permissions or upload photos instead.';
      if (err.name === 'NotAllowedError') {
        message = 'Camera permission was denied. Please grant browser camera access to scan documents directly.';
      } else if (err.name === 'NotFoundError') {
        message = 'No camera found on this device. You can snap or upload images using the file picker.';
      }
      setCameraError(message);
      setIsCameraActive(false);
    }
  };

  // Toggle Camera Front / Back
  const toggleCameraFacing = () => {
    const nextFacing = cameraFacing === 'environment' ? 'user' : 'environment';
    setCameraFacing(nextFacing);
    startCamera(nextFacing);
  };

  // Capture current video frame into a page item
  const captureFrame = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const originalDataUrl = canvas.toDataURL('image/jpeg', 0.95);
    const newPage = {
      id: `page-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      originalDataUrl,
      dataUrl: originalDataUrl,
      filter: 'none',
      rotation: 0,
    };

    setPages((prev) => [...prev, newPage]);
  };

  // Rotate a page by 90 degrees
  const rotatePage = (pageId) => {
    setPages((prev) =>
      prev.map((p) => {
        if (p.id !== pageId) return p;
        const newRotation = (p.rotation + 90) % 360;

        // Apply rotation to canvas
        const img = new Image();
        img.src = p.dataUrl;
        const canvas = document.createElement('canvas');
        if (newRotation === 90 || newRotation === 270) {
          canvas.width = img.naturalHeight || img.height || 800;
          canvas.height = img.naturalWidth || img.width || 600;
        } else {
          canvas.width = img.naturalWidth || img.width || 800;
          canvas.height = img.naturalHeight || img.height || 600;
        }
        const ctx = canvas.getContext('2d');
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((newRotation * Math.PI) / 180);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

        return {
          ...p,
          rotation: newRotation,
          dataUrl: canvas.toDataURL('image/jpeg', 0.92),
        };
      })
    );
  };

  // Apply Document Filter to a single page
  const applyFilterToPage = (pageId, filterMode) => {
    setPages((prev) =>
      prev.map((p) => {
        if (p.id !== pageId) return p;
        const img = new Image();
        img.src = p.originalDataUrl;
        const filteredDataUrl = applyDocumentScanFilter(img, filterMode);
        return {
          ...p,
          filter: filterMode,
          dataUrl: filteredDataUrl,
        };
      })
    );
  };

  // Apply Document Filter to ALL pages at once
  const applyFilterToAllPages = (filterMode) => {
    setActiveFilterAll(filterMode);
    setPages((prev) =>
      prev.map((p) => {
        const img = new Image();
        img.src = p.originalDataUrl;
        const filteredDataUrl = applyDocumentScanFilter(img, filterMode);
        return {
          ...p,
          filter: filterMode,
          dataUrl: filteredDataUrl,
        };
      })
    );
  };

  // Move page position
  const movePage = (index, direction) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= pages.length) return;
    setPages((prev) => {
      const next = [...prev];
      const temp = next[index];
      next[index] = next[targetIndex];
      next[targetIndex] = temp;
      return next;
    });
  };

  // Delete page
  const deletePage = (pageId) => {
    setPages((prev) => prev.filter((p) => p.id !== pageId));
  };

  // Compile and Save PDF
  const handleSaveScannedPdf = useCallback(async () => {
    if (pages.length === 0) return;
    setIsProcessing(true);
    try {
      stopCamera();
      const result = await createPdfFromScannedPages(pages, 'DOOM_PDF_scanned.pdf');
      onComplete(result);
    } catch (err) {
      console.error('Error creating scanned PDF:', err);
      alert('Error generating PDF: ' + err.message);
    } finally {
      setIsProcessing(false);
    }
  }, [pages, onComplete]);

  useImperativeHandle(ref, () => ({
    save: handleSaveScannedPdf,
    pageCount: pages.length,
    openUpload: () => fileInputRef.current && fileInputRef.current.click(),
  }), [handleSaveScannedPdf, pages.length]);

  return (
    <div className="w-full max-w-5xl mx-auto space-y-5">
      {cameraError && (
        <div className="p-4 rounded-[18px] bg-[var(--s)] border border-[var(--acc)]/50 text-[var(--tx)] flex items-start gap-3 text-xs sm:text-sm">
          <AlertCircle className="w-5 h-5 shrink-0 text-[var(--acc)] mt-0.5" />
          <div className="flex-1">
            <span className="font-semibold block">Camera Notice</span>
            <span className="text-[var(--mu)]">{cameraError}</span>
          </div>
        </div>
      )}

      {isCameraActive ? (
        <div className="bg-[var(--s)] rounded-[18px] overflow-hidden border border-[var(--line)] relative">
          <div className="relative aspect-video max-h-[500px] w-full bg-black flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-contain"
            />
            <div className="absolute inset-6 sm:inset-12 border-2 border-dashed border-white/40 rounded-[14px] pointer-events-none flex items-center justify-center">
              <span className="text-white/80 text-xs font-medium tracking-wide bg-black/75 px-3 py-1 rounded-[99px]">
                Align document within guide
              </span>
            </div>
          </div>

          <div className="p-4 bg-[var(--s)] border-t border-[var(--line)] flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={stopCamera}
              className="min-h-[44px] inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--mu)] hover:text-[var(--tx)] px-3.5 py-2 rounded-[14px] bg-[var(--s2)] border border-[var(--line)] transition-colors duration-150 cursor-pointer"
            >
              <VideoOff className="w-4 h-4" />
              <span>Close</span>
            </button>

            <button
              type="button"
              onClick={captureFrame}
              className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 sm:px-8 rounded-[99px] bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] font-display font-bold text-sm cursor-pointer active:scale-[0.97]"
            >
              <Camera className="w-5 h-5" />
              <span>Capture Page</span>
            </button>

            <button
              type="button"
              onClick={toggleCameraFacing}
              className="min-h-[44px] inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--mu)] hover:text-[var(--tx)] px-3.5 py-2 rounded-[14px] bg-[var(--s2)] border border-[var(--line)] transition-colors duration-150 cursor-pointer"
              title="Switch front/back camera"
            >
              <RefreshCw className="w-4 h-4" />
              <span className="hidden sm:inline">Flip</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => startCamera()}
            className="p-6 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--card-hover-border)] flex flex-col items-center justify-center text-center gap-3 transition-colors duration-150 cursor-pointer group"
          >
            <div className="w-12 h-12 rounded-[14px] bg-[var(--s2)] text-[var(--acc)] flex items-center justify-center group-hover:bg-[var(--acc)] group-hover:text-[var(--ink)] transition-colors duration-150">
              <Camera className="w-6 h-6" strokeWidth={1.75} />
            </div>
            <div>
              <span className="font-display text-sm font-bold text-[var(--tx)] block">
                Open Camera / Webcam
              </span>
              <span className="text-xs text-[var(--mu)] block mt-1">
                Capture document pages using your camera
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current && fileInputRef.current.click()}
            className="p-6 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--card-hover-border)] flex flex-col items-center justify-center text-center gap-3 transition-colors duration-150 cursor-pointer group"
          >
            <div className="w-12 h-12 rounded-[14px] bg-[var(--s2)] text-[var(--acc)] flex items-center justify-center group-hover:bg-[var(--acc)] group-hover:text-[var(--ink)] transition-colors duration-150">
              <Upload className="w-6 h-6" strokeWidth={1.75} />
            </div>
            <div>
              <span className="font-display text-sm font-bold text-[var(--tx)] block">
                Select Photos
              </span>
              <span className="text-xs text-[var(--mu)] block mt-1">
                Add images from device storage
              </span>
            </div>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      )}

      {pages.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 rounded-[18px] bg-[var(--s)] border border-[var(--line)] gap-3">
            <span className="font-display text-sm font-bold text-[var(--tx)]">
              Captured Pages ({pages.length})
            </span>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono text-[var(--mu)] flex items-center gap-1">
                <Sliders className="w-3.5 h-3.5 text-[var(--acc)]" />
                Filter:
              </span>
              {[
                { id: 'none', label: 'Color' },
                { id: 'scan', label: 'B&W Scan' },
                { id: 'contrast', label: 'Contrast' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => applyFilterToAllPages(f.id)}
                  className={`px-3 py-1 rounded-[99px] text-xs font-semibold cursor-pointer transition-colors ${
                    activeFilterAll === f.id
                      ? 'bg-[var(--text-primary)] text-[var(--bg-primary)]'
                      : 'bg-[var(--s2)] text-[var(--mu)] border border-[var(--line)] hover:text-[var(--tx)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
            {pages.map((pageItem, index) => (
              <div
                key={pageItem.id}
                className="rounded-[18px] bg-[var(--s)] border border-[var(--line)] overflow-hidden flex flex-col"
              >
                <div className="px-3 py-2 bg-[var(--s2)] border-b border-[var(--line)] flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-[var(--tx)]">Page {index + 1}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => movePage(index, -1)}
                      className="p-1 text-[var(--mu)] hover:text-[var(--tx)] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={index === pages.length - 1}
                      onClick={() => movePage(index, 1)}
                      className="p-1 text-[var(--mu)] hover:text-[var(--tx)] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => rotatePage(pageItem.id)}
                      className="p-1 text-[var(--mu)] hover:text-[var(--acc)] cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePage(pageItem.id)}
                      className="p-1 text-[var(--mu)] hover:text-[var(--acc)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="aspect-[3/4] p-2 bg-[var(--bg)] flex items-center justify-center overflow-hidden">
                  <img
                    src={pageItem.dataUrl}
                    alt={`Scanned page ${index + 1}`}
                    className="max-h-full max-w-full object-contain rounded bg-white"
                  />
                </div>

                <div className="p-2 border-t border-[var(--line)] bg-[var(--s)] flex items-center justify-between gap-1 text-[11px]">
                  {['none', 'scan', 'contrast'].map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => applyFilterToPage(pageItem.id, mode)}
                      className={`px-2 py-0.5 rounded-[99px] cursor-pointer ${
                        pageItem.filter === mode
                          ? 'bg-[var(--acc)] text-[var(--ink)] font-bold'
                          : 'text-[var(--mu)] hover:text-[var(--tx)]'
                      }`}
                    >
                      {mode === 'none' ? 'Orig' : mode === 'scan' ? 'Scan' : 'Boost'}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-[18px] bg-[var(--s)] border border-[var(--line)]">
            <div className="flex items-center gap-2 text-xs text-[var(--mu)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--acc)] motion-safe:animate-pulse" />
              <span>Processed on your device</span>
            </div>
            <button
              type="button"
              disabled={isProcessing}
              onClick={handleSaveScannedPdf}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-[14px] bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] font-display font-bold text-sm cursor-pointer disabled:opacity-50"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Generating PDF...</span>
                </>
              ) : (
                <>
                  <FileText className="w-4 h-4" />
                  <span>Save Scanned PDF ({pages.length})</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

export default ScanToPdfWorkspace;
