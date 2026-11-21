import React, { useState, useRef, useEffect, useCallback } from 'react';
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
import { motion, AnimatePresence } from 'motion/react';
import { applyDocumentScanFilter, createPdfFromScannedPages } from '../../engines/scanEngine';

export default function ScanToPdfWorkspace({ _tool, onComplete, initialFiles = [] }) {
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
  const handleSaveScannedPdf = async () => {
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
  };

  return (
    <div className="w-full max-w-5xl mx-auto space-y-6">
      {/* Header Info */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-4 border-b border-[#232D29] gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-[#F9FAFB] tracking-tight flex items-center gap-2">
            <Camera className="w-6 h-6 text-[#10B981]" />
            <span>Scan to PDF Studio</span>
          </h2>
          <p className="text-xs sm:text-sm text-[#9CA3AF] mt-0.5">
            Capture pages using your webcam or phone camera, apply crisp document filters, and compile into a clean A4 PDF.
          </p>
        </div>

        {/* Global Action buttons */}
        <div className="flex items-center gap-2.5 w-full sm:w-auto">
          {pages.length > 0 && (
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              type="button"
              disabled={isProcessing}
              onClick={handleSaveScannedPdf}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 h-11 px-6 rounded-xl font-bold text-sm bg-[#10B981] hover:bg-[#059669] text-[#050807] shadow-lg shadow-emerald-950/50 cursor-pointer disabled:opacity-50"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#050807]" />
                  <span>Generating PDF...</span>
                </>
              ) : (
                <>
                  <FileText className="w-4 h-4" />
                  <span>Save Scanned PDF ({pages.length})</span>
                </>
              )}
            </motion.button>
          )}
        </div>
      </div>

      {/* Camera Alert / Error Banner */}
      {cameraError && (
        <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-900/50 text-amber-200 flex items-start gap-3 text-xs sm:text-sm">
          <AlertCircle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
          <div className="flex-1">
            <span className="font-bold block">Camera Notice</span>
            <span>{cameraError}</span>
          </div>
        </div>
      )}

      {/* ================= OPTION A: LIVE CAMERA FEED ================= */}
      {isCameraActive ? (
        <div className="bg-[#0B0E0D] rounded-2xl overflow-hidden shadow-2xl border border-[#232D29] relative">
          <div className="relative aspect-video max-h-[500px] w-full bg-black flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-contain"
            />

            {/* Document Guide Overlay */}
            <div className="absolute inset-8 sm:inset-12 border-2 border-dashed border-white/40 rounded-xl pointer-events-none flex items-center justify-center">
              <span className="text-white/70 text-xs font-medium tracking-wide bg-black/60 px-3 py-1 rounded-full backdrop-blur-xs">
                Align document within guide
              </span>
            </div>
          </div>

          {/* Camera Controls Bar */}
          <div className="p-4 bg-[#131816] border-t border-[#232D29] flex items-center justify-between">
            <button
              type="button"
              onClick={stopCamera}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9CA3AF] hover:text-[#F9FAFB] px-3 py-2 rounded-lg bg-[#1C2421] hover:bg-[#232D29] transition-colors cursor-pointer"
            >
              <VideoOff className="w-4 h-4" />
              <span>Close Camera</span>
            </button>

            {/* Large Shutter Button */}
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              type="button"
              onClick={captureFrame}
              className="inline-flex items-center justify-center gap-2.5 h-13 px-8 rounded-full bg-[#10B981] hover:bg-[#059669] text-[#050807] font-black text-sm sm:text-base shadow-xl shadow-emerald-950/50 cursor-pointer ring-4 ring-[#10B981]/20"
            >
              <Camera className="w-5 h-5 stroke-[2.5]" />
              <span>Capture Page</span>
            </motion.button>

            {/* Flip Camera Switch */}
            <button
              type="button"
              onClick={toggleCameraFacing}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9CA3AF] hover:text-[#F9FAFB] px-3 py-2 rounded-lg bg-[#1C2421] hover:bg-[#232D29] transition-colors cursor-pointer"
              title="Switch front/back camera"
            >
              <RefreshCw className="w-4 h-4" />
              <span className="hidden sm:inline">Flip Camera</span>
            </button>
          </div>
        </div>
      ) : (
        /* Top Action Choices when Camera is Inactive */
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Choice 1: Open Camera */}
          <motion.button
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.98 }}
            type="button"
            onClick={() => startCamera()}
            className="p-6 rounded-2xl bg-[#131816] border border-[#232D29] hover:border-[#10B981] flex flex-col items-center justify-center text-center gap-3 transition-all cursor-pointer group shadow-lg shadow-black/40"
          >
            <div className="w-14 h-14 rounded-2xl bg-[#1C2421] text-[#10B981] flex items-center justify-center group-hover:bg-[#10B981] group-hover:text-[#050807] transition-colors">
              <Camera className="w-7 h-7" />
            </div>
            <div>
              <span className="text-base font-extrabold text-[#F9FAFB] block group-hover:text-[#10B981]">
                Open Camera / Webcam
              </span>
              <span className="text-xs text-[#9CA3AF] block mt-1">
                Scan pages directly in real time using your device's camera
              </span>
            </div>
          </motion.button>

          {/* Choice 2: Upload / Snap from Phone */}
          <motion.button
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.98 }}
            type="button"
            onClick={() => fileInputRef.current && fileInputRef.current.click()}
            className="p-6 rounded-2xl bg-[#131816] border border-[#232D29] hover:border-[#10B981] flex flex-col items-center justify-center text-center gap-3 transition-all cursor-pointer group shadow-lg shadow-black/40"
          >
            <div className="w-14 h-14 rounded-2xl bg-[#1C2421] text-[#10B981] flex items-center justify-center group-hover:bg-[#10B981] group-hover:text-[#050807] transition-colors">
              <Upload className="w-7 h-7" />
            </div>
            <div>
              <span className="text-base font-extrabold text-[#F9FAFB] block group-hover:text-[#10B981]">
                Upload / Snap from Phone
              </span>
              <span className="text-xs text-[#9CA3AF] block mt-1">
                Pick photos or use mobile camera roll to add document pages
              </span>
            </div>
          </motion.button>

          {/* Hidden File Input with camera capture option */}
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

      {/* ================= CAPTURED PAGES SEQUENCE ================= */}
      {pages.length > 0 && (
        <div className="space-y-4 pt-2">
          {/* Sequence Header & Filter Toolbar */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 rounded-xl bg-[#131816] border border-[#232D29] gap-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-[#F9FAFB]">
                Captured Pages ({pages.length})
              </span>
              <span className="text-xs text-[#9CA3AF]">
                • Drag or use arrows to rearrange
              </span>
            </div>

            {/* Quick Filter-All Presets */}
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-[#9CA3AF] flex items-center gap-1">
                <Sliders className="w-3.5 h-3.5 text-[#10B981]" />
                Filter All:
              </span>
              <button
                type="button"
                onClick={() => applyFilterToAllPages('none')}
                className={`px-2.5 py-1 rounded-lg border font-medium cursor-pointer transition-colors ${
                  activeFilterAll === 'none'
                    ? 'bg-[#10B981] text-[#050807] border-[#10B981] font-bold'
                    : 'bg-[#1C2421] text-[#9CA3AF] border-[#232D29] hover:text-[#F9FAFB]'
                }`}
              >
                Color
              </button>
              <button
                type="button"
                onClick={() => applyFilterToAllPages('scan')}
                className={`px-2.5 py-1 rounded-lg border font-medium cursor-pointer transition-colors ${
                  activeFilterAll === 'scan'
                    ? 'bg-[#10B981] text-[#050807] border-[#10B981] font-bold'
                    : 'bg-[#1C2421] text-[#9CA3AF] border-[#232D29] hover:text-[#F9FAFB]'
                }`}
              >
                B&W Document Scan
              </button>
              <button
                type="button"
                onClick={() => applyFilterToAllPages('contrast')}
                className={`px-2.5 py-1 rounded-lg border font-medium cursor-pointer transition-colors ${
                  activeFilterAll === 'contrast'
                    ? 'bg-[#10B981] text-[#050807] border-[#10B981] font-bold'
                    : 'bg-[#1C2421] text-[#9CA3AF] border-[#232D29] hover:text-[#F9FAFB]'
                }`}
              >
                High Contrast
              </button>
            </div>
          </div>

          {/* Grid of Pages */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            <AnimatePresence>
              {pages.map((pageItem, index) => (
                <motion.div
                  key={pageItem.id}
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  className="rounded-xl bg-[#131816] border border-[#232D29] overflow-hidden flex flex-col shadow-md group"
                >
                  {/* Top Bar with Page Number & Actions */}
                  <div className="px-3 py-2 bg-[#0B0E0D] border-b border-[#232D29] flex items-center justify-between text-xs">
                    <span className="font-bold text-[#F9FAFB]">
                      Page {index + 1}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => movePage(index, -1)}
                        className="p-1 text-[#9CA3AF] hover:text-[#10B981] disabled:opacity-30 cursor-pointer"
                        title="Move Left"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={index === pages.length - 1}
                        onClick={() => movePage(index, 1)}
                        className="p-1 text-[#9CA3AF] hover:text-[#10B981] disabled:opacity-30 cursor-pointer"
                        title="Move Right"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => rotatePage(pageItem.id)}
                        className="p-1 text-[#9CA3AF] hover:text-[#10B981] cursor-pointer"
                        title="Rotate 90°"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deletePage(pageItem.id)}
                        className="p-1 text-red-400 hover:text-red-300 cursor-pointer"
                        title="Delete Page"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Thumbnail Preview */}
                  <div className="aspect-[3/4] p-2 bg-[#0B0E0D] flex items-center justify-center overflow-hidden">
                    <img
                      src={pageItem.dataUrl}
                      alt={`Scanned page ${index + 1}`}
                      className="max-h-full max-w-full object-contain shadow-xs border border-[#232D29] rounded bg-white"
                    />
                  </div>

                  {/* Bottom Per-Page Filter Switch */}
                  <div className="p-2 border-t border-[#232D29] bg-[#131816] flex items-center justify-between gap-1 text-[11px]">
                    <span className="text-[#9CA3AF] font-medium">Filter:</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => applyFilterToPage(pageItem.id, 'none')}
                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                          pageItem.filter === 'none' ? 'bg-[#10B981] text-[#050807] font-bold' : 'text-[#9CA3AF] hover:text-[#F9FAFB]'
                        }`}
                      >
                        Orig
                      </button>
                      <button
                        type="button"
                        onClick={() => applyFilterToPage(pageItem.id, 'scan')}
                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                          pageItem.filter === 'scan' ? 'bg-[#10B981] text-[#050807] font-bold' : 'text-[#9CA3AF] hover:text-[#F9FAFB]'
                        }`}
                      >
                        Scan
                      </button>
                      <button
                        type="button"
                        onClick={() => applyFilterToPage(pageItem.id, 'contrast')}
                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                          pageItem.filter === 'contrast' ? 'bg-[#10B981] text-[#050807] font-bold' : 'text-[#9CA3AF] hover:text-[#F9FAFB]'
                        }`}
                      >
                        Boost
                      </button>
                    </div>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>

            {/* "Add Another Page" Card */}
            <div className="rounded-xl border-2 border-dashed border-[#232D29] hover:border-[#10B981] bg-[#131816]/50 aspect-[3/4] flex flex-col items-center justify-center gap-2.5 p-4 text-center transition-colors">
              <span className="text-xs font-bold text-[#F9FAFB]">
                Add Next Page
              </span>
              <div className="flex flex-col gap-2 w-full">
                <button
                  type="button"
                  onClick={() => startCamera()}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#1C2421] text-[#10B981] hover:bg-[#10B981] hover:text-[#050807] text-xs font-bold transition-colors cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Snap Photo</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current && fileInputRef.current.click()}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#0B0E0D] border border-[#232D29] text-[#9CA3AF] hover:text-[#F9FAFB] hover:border-[#10B981] text-xs font-bold transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload File</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
