import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { 
  ArrowLeft, 
  Download, 
  Check, 
  ArrowRight, 
  FileCheck, 
  Loader2, 
  AlertCircle,
  Plus,
  UploadCloud,
  RotateCcw
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import AdBanner from '../AdBanner';
import ToolConfigPanel from './ToolConfigPanel';
import VisualPdfEditor from './VisualPdfEditor';
import ScanToPdfWorkspace from './ScanToPdfWorkspace';
import ProcessedDocumentPreview from './ProcessedDocumentPreview';
import ToolIcon from '../common/ToolIcon';
import { TOOLS_REGISTRY } from '../../config/toolsRegistry';
import { executeToolEngine } from '../../engines';
import { formatBytes } from '../../utils/formatters';
import { APP_CONFIG } from '../../config/appConfig';

const VISUAL_STUDIO_TOOLS = ['edit-pdf', 'sign-pdf'];

export default function ToolWorkspace({ tool }) {
  // Stage state machine: 'upload' | 'editor' | 'configure' | 'download'
  const [stage, setStage] = useState('upload');
  const [files, setFiles] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStatus, setProcessingStatus] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [configState, setConfigState] = useState({});
  const [downloadInfo, setDownloadInfo] = useState(null);
  const [downloadUrl, setDownloadUrl] = useState(null);
  const [isWindowDragging, setIsWindowDragging] = useState(false);
  
  const downloadUrlRef = useRef(null);
  const fileInputRef = useRef(null);
  const dragCounterRef = useRef(0);

  // Revoke object URL on unmount or when new URL created
  useEffect(() => {
    downloadUrlRef.current = downloadUrl;
  }, [downloadUrl]);

  useEffect(() => {
    return () => {
      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
      }
    };
  }, []);

  const validateIncomingFile = (file) => {
    const maxSizeBytes = APP_CONFIG.maxFileSizeMB * 1024 * 1024;
    if (file.size > maxSizeBytes) {
      return `"${file.name}" exceeds the ${APP_CONFIG.maxFileSizeMB} MB limit.`;
    }
    const acceptedExts = (tool.acceptedTypes || ['.pdf']).map((t) => t.toLowerCase());
    const fileName = file.name.toLowerCase();
    const fileType = file.type.toLowerCase();
    
    const isValid = acceptedExts.some((pattern) => {
      if (pattern.startsWith('.')) return fileName.endsWith(pattern);
      return fileType.includes(pattern) || fileType === pattern;
    });

    if (!isValid) {
      return `"${file.name}" is not a supported file type.`;
    }
    return null;
  };

  // When files are selected
  const handleFilesChange = (incomingList) => {
    setErrorMsg(null);
    const newFiles = Array.from(incomingList);
    if (!newFiles.length) return;

    for (const f of newFiles) {
      const err = validateIncomingFile(f);
      if (err) {
        setErrorMsg(err);
        return;
      }
    }

    let finalFileList;
    if (tool.multipleFiles) {
      finalFileList = [...files, ...newFiles];
    } else {
      finalFileList = [newFiles[0]];
    }

    setFiles(finalFileList);

    if (finalFileList.length > 0) {
      if (VISUAL_STUDIO_TOOLS.includes(tool.id)) {
        setStage('editor');
      } else {
        setStage('configure');
      }
    }
  };

  const handleFilesChangeRef = useRef(handleFilesChange);
  useEffect(() => {
    handleFilesChangeRef.current = handleFilesChange;
  });

  // Full-window drag-and-drop listener
  useEffect(() => {
    const handleDragEnter = (e) => {
      e.preventDefault();
      dragCounterRef.current += 1;
      if (e.dataTransfer && e.dataTransfer.types && e.dataTransfer.types.includes('Files')) {
        setIsWindowDragging(true);
      }
    };

    const handleDragLeave = (e) => {
      e.preventDefault();
      dragCounterRef.current -= 1;
      if (dragCounterRef.current <= 0) {
        setIsWindowDragging(false);
        dragCounterRef.current = 0;
      }
    };

    const handleDragOver = (e) => {
      e.preventDefault();
    };

    const handleDrop = (e) => {
      e.preventDefault();
      setIsWindowDragging(false);
      dragCounterRef.current = 0;
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        if (handleFilesChangeRef.current) {
          handleFilesChangeRef.current(Array.from(e.dataTransfer.files));
        }
      }
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('drop', handleDrop);

    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('drop', handleDrop);
    };
  }, []);

  // Real engine execution from Configure stage
  const handleStartProcess = async (extraConfig = {}) => {
    if (!files.length) return;
    setIsProcessing(true);
    setErrorMsg(null);
    setProcessingStatus(null);

    const mergedConfig = { ...configState, ...extraConfig };

    try {
      const result = await executeToolEngine(tool.id, files, mergedConfig, (status) => {
        setProcessingStatus(status);
      });
      
      if (downloadUrl) {
        URL.revokeObjectURL(downloadUrl);
      }

      const url = URL.createObjectURL(result.blob);
      setDownloadUrl(url);
      setDownloadInfo({
        filename: result.filename,
        size: result.blob.size,
        stats: result.stats || null,
        isZip: result.isZip || false,
        blob: result.blob,
      });

      setStage('download');
    } catch (err) {
      console.error(`Error processing tool ${tool.id}:`, err);
      setErrorMsg(err.message || 'An unexpected error occurred while processing the document.');
    } finally {
      setIsProcessing(false);
      setProcessingStatus(null);
    }
  };

  // Completion from ScanToPdfWorkspace
  const handleScanComplete = (result) => {
    if (downloadUrl) {
      URL.revokeObjectURL(downloadUrl);
    }
    const url = URL.createObjectURL(result.blob);
    setDownloadUrl(url);
    setDownloadInfo({
      filename: result.filename,
      size: result.blob.size,
      stats: null,
      isZip: false,
      blob: result.blob,
    });
    setStage('download');
  };

  // Real engine execution from Visual Editor stage (Save & Download PDF)
  const handleVisualEditorSave = async ({ elements, canvasDimensionsByPage }) => {
    await handleStartProcess({
      elements,
      canvasDimensionsByPage,
    });
  };

  // Reset to initial stage
  const handleReset = () => {
    if (downloadUrl) {
      URL.revokeObjectURL(downloadUrl);
      setDownloadUrl(null);
    }
    setDownloadInfo(null);
    setFiles([]);
    setStage('upload');
    setIsProcessing(false);
    setProcessingStatus(null);
    setErrorMsg(null);
    setConfigState({});
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // CTA button label
  const getCtaLabel = () => {
    if (tool.id === 'jpg-to-pdf') return 'Select Image files';
    if (tool.id === 'word-to-pdf') return 'Select Word files';
    return tool.multipleFiles ? 'Select PDF files' : 'Select PDF file';
  };

  return (
    <div className="flex-1 w-full bg-[#F7F3EB] relative">
      
      {/* Hidden native file input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple={tool.multipleFiles}
        accept={tool.acceptedTypes.join(',')}
        onChange={(e) => handleFilesChange(e.target.files)}
        className="hidden"
      />

      {/* Full-Window Drag-and-Drop Translucent Royal Blue Overlay */}
      <AnimatePresence>
        {isWindowDragging && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-[#1D4ED8]/10 backdrop-blur-xs border-4 border-dashed border-[#1D4ED8] flex flex-col items-center justify-center pointer-events-none p-6 text-center"
          >
            <div className="w-20 h-20 rounded-3xl bg-[#1D4ED8] text-white flex items-center justify-center shadow-2xl mb-4 animate-bounce">
              <UploadCloud className="w-10 h-10" />
            </div>
            <h2 className="text-3xl font-black text-[#1D4ED8]">
              Drop your files here
            </h2>
            <p className="text-base text-[#1E3A8A] font-medium mt-1">
              Release to upload to {tool.title}
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main 3-Column Desktop Layout */}
      <div className="max-w-[1440px] mx-auto px-4 min-h-[calc(100vh-4rem)] flex flex-col justify-between">
        
        {/* Error notification banner */}
        {errorMsg && (
          <div className="my-4 max-w-3xl mx-auto w-full p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm flex items-center justify-between shadow-xs">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button
              onClick={() => setErrorMsg(null)}
              className="text-xs font-bold underline hover:text-red-950"
            >
              Dismiss
            </button>
          </div>
        )}

        <AnimatePresence mode="wait">
          
          {/* ================= STAGE 1A: SCAN TO PDF STUDIO ================= */}
          {tool.id === 'scan-pdf' && stage !== 'download' && (
            <motion.div
              key="stage-scan"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.22 }}
              className="flex-1 w-full max-w-5xl mx-auto py-8"
            >
              <ScanToPdfWorkspace
                tool={tool}
                onComplete={handleScanComplete}
                initialFiles={files}
              />
            </motion.div>
          )}

          {/* ================= STAGE 1B: UPLOAD (Single-Focus iLovePDF Layout) ================= */}
          {tool.id !== 'scan-pdf' && stage === 'upload' && (
            <motion.div
              key="stage-upload"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.22 }}
              className="flex-1 flex items-center justify-between w-full py-8 gap-6"
            >
              {/* Left Side Rail AdBanner */}
              <div className="hidden xl:flex w-[160px] shrink-0 pt-6">
                <AdBanner format="160x600" slotId="left-rail" />
              </div>

              {/* Center Focal Hero Workspace */}
              <div className="flex-1 flex flex-col items-center justify-center min-h-[65vh] text-center px-4 max-w-3xl mx-auto">
                
                {/* Clean Centered H1 */}
                <h1 className="text-4xl sm:text-5xl md:text-6xl font-black text-[#111827] tracking-tight leading-tight">
                  {tool.title}
                </h1>

                {/* Clean 1-Line Subtitle */}
                <p className="text-base sm:text-lg text-[#4B5563] mt-3 mb-10 max-w-xl font-normal leading-relaxed">
                  {tool.description}
                </p>

                {/* Large, High-Impact Royal Blue CTA Button */}
                <motion.button
                  whileHover={{ scale: 1.03, y: -2 }}
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  onClick={() => fileInputRef.current && fileInputRef.current.click()}
                  className="bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xl sm:text-2xl font-bold px-12 sm:px-14 py-5 sm:py-6 rounded-2xl shadow-xl shadow-blue-900/15 transition-all flex items-center gap-3 cursor-pointer select-none"
                >
                  <Plus className="w-7 h-7 stroke-[2.5]" />
                  <span>{getCtaLabel()}</span>
                </motion.button>

                {/* Subtle Drag Hint */}
                <p className="text-sm text-[#6B7280] mt-4 font-medium">
                  or drop files anywhere on this page
                </p>

                {/* Privacy Assurance Pill */}
                <div className="mt-8 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[#EFE6D5] text-[#1E3A8A] border border-[#E6DFD3]">
                  <span>100% Client-Side • Files never leave your browser</span>
                </div>

              </div>

              {/* Right Side Rail AdBanner */}
              <div className="hidden xl:flex w-[160px] shrink-0 pt-6">
                <AdBanner format="160x600" slotId="right-rail" />
              </div>
            </motion.div>
          )}

          {/* ================= STAGE 2A: VISUAL PDF STUDIO (Edit & Sign) ================= */}
          {stage === 'editor' && files.length > 0 && (
            <motion.div
              key="stage-editor"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.22 }}
              className="flex-1 w-full max-w-5xl mx-auto py-8"
            >
              <VisualPdfEditor
                file={files[0]}
                onSave={handleVisualEditorSave}
                onCancel={handleReset}
                isProcessing={isProcessing}
              />
            </motion.div>
          )}

          {/* ================= STAGE 2B: CONFIGURE (Merge, Compress, Split, Convert, etc.) ================= */}
          {stage === 'configure' && (
            <motion.div
              key="stage-configure"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.22 }}
              className="flex-1 w-full max-w-5xl mx-auto py-8 space-y-6"
            >
              {/* Top Header Row with Back and Add More */}
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[#4B5563] hover:text-[#1D4ED8] transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Choose different files</span>
                </button>

                {tool.multipleFiles && (
                  <motion.button
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.98 }}
                    type="button"
                    onClick={() => fileInputRef.current && fileInputRef.current.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-white border border-[#E6DFD3] text-[#1D4ED8] hover:bg-[#EFE6D5] transition-colors shadow-2xs"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add more files</span>
                  </motion.button>
                )}
              </div>

              {/* Main Configuration Card in Warm Surface */}
              <div className="p-6 sm:p-10 rounded-2xl bg-white border border-[#E6DFD3] space-y-8 shadow-xs">
                
                <ToolConfigPanel
                  tool={tool}
                  files={files}
                  onFilesChange={setFiles}
                  configState={configState}
                  setConfigState={setConfigState}
                />

                {/* Bottom Process Action Row with prominent Royal Blue Button */}
                <div className="pt-6 border-t border-[#E6DFD3] flex flex-col sm:flex-row items-center justify-between gap-4">
                  <span className="text-xs text-[#6B7280]">
                    {files.length} {files.length === 1 ? 'file' : 'files'} selected for processing
                  </span>

                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    type="button"
                    disabled={isProcessing || files.length === 0}
                    onClick={() => handleStartProcess()}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 h-14 px-10 rounded-xl font-bold text-base sm:text-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white transition-all shadow-lg shadow-blue-900/15 disabled:opacity-50 cursor-pointer"
                  >
                    {isProcessing ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>{processingStatus || 'Processing locally...'}</span>
                      </>
                    ) : (
                      <>
                        <span>
                          {tool.id === 'protect-pdf'
                            ? (configState.mode === 'unlock' ? 'Unlock PDF' : 'Protect PDF')
                            : (tool.actionLabel || `Process ${tool.title}`)}
                        </span>
                        <ArrowRight className="w-5 h-5" />
                      </>
                    )}
                  </motion.button>
                </div>

              </div>
            </motion.div>
          )}

          {/* ================= STAGE 3: DOWNLOAD WITH REAL DOCUMENT PREVIEW ================= */}
          {stage === 'download' && downloadInfo && downloadUrl && (
            <motion.div
              key="stage-download"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.22 }}
              className="flex-1 w-full max-w-7xl mx-auto py-8 space-y-6"
            >
              {/* Top Navigation Row: Back / Re-adjust */}
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    if (VISUAL_STUDIO_TOOLS.includes(tool.id)) {
                      setStage('editor');
                    } else if (tool.id === 'scan-pdf') {
                      setStage('upload');
                    } else {
                      setStage('configure');
                    }
                  }}
                  className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-[#4B5563] hover:text-[#1D4ED8] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to {VISUAL_STUDIO_TOOLS.includes(tool.id) ? 'Editor' : 'Configuration'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[#4B5563] hover:text-[#1D4ED8] transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Start over with new files</span>
                </button>
              </div>

              {/* 2-Column Responsive Layout: Left Preview, Right Download & Actions */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                
                {/* Column 1: Live Interactive Document Preview */}
                <div className="lg:col-span-7 xl:col-span-8 space-y-4">
                  <div className="flex items-center justify-between px-1">
                    <div>
                      <h3 className="text-base sm:text-lg font-bold text-[#111827]">
                        Document Verification
                      </h3>
                      <p className="text-xs text-[#6B7280]">
                        Review the output below before downloading to make sure everything looks right.
                      </p>
                    </div>
                  </div>

                  <ProcessedDocumentPreview
                    blob={downloadInfo.blob}
                    filename={downloadInfo.filename}
                    downloadUrl={downloadUrl}
                    isZip={downloadInfo.isZip}
                    password={configState?.password || null}
                    onBackToEdit={() => {
                      if (VISUAL_STUDIO_TOOLS.includes(tool.id)) {
                        setStage('editor');
                      } else if (tool.id === 'scan-pdf') {
                        setStage('upload');
                      } else {
                        setStage('configure');
                      }
                    }}
                  />
                </div>

                {/* Column 2: Download Card & Next Actions */}
                <div className="lg:col-span-5 xl:col-span-4 space-y-6">
                  <div className="p-6 sm:p-8 rounded-3xl bg-white border border-[#E6DFD3] text-center space-y-6 shadow-sm">
                    {/* Check Badge in Royal Blue */}
                    <div className="w-14 h-14 rounded-full bg-[#1D4ED8] text-white flex items-center justify-center mx-auto shadow-md">
                      <Check className="w-7 h-7 stroke-[2.5]" />
                    </div>

                    <div className="space-y-1">
                      <h2 className="text-2xl sm:text-3xl font-black text-[#111827] tracking-tight">
                        {tool.title} Ready!
                      </h2>
                      <p className="text-xs text-[#4B5563]">
                        Processed 100% locally in your browser.
                      </p>
                    </div>

                    {/* Compression Statistics */}
                    {downloadInfo.stats && (
                      <div className="inline-flex items-center gap-3 px-4 py-2 rounded-xl bg-[#EFE6D5] border border-[#E6DFD3] text-xs text-[#1E3A8A]">
                        <span>Before: <strong>{formatBytes(downloadInfo.stats.beforeBytes)}</strong></span>
                        <span>→</span>
                        <span>After: <strong>{formatBytes(downloadInfo.stats.afterBytes)}</strong></span>
                        {downloadInfo.stats.savingsPercent > 0 && (
                          <span className="font-bold text-white bg-[#1D4ED8] px-2 py-0.5 rounded-full text-[11px]">
                            -{downloadInfo.stats.savingsPercent}%
                          </span>
                        )}
                      </div>
                    )}

                    {/* File Info Box */}
                    <div className="p-3.5 rounded-xl border border-[#E6DFD3] bg-[#F7F3EB] flex items-center justify-between text-xs sm:text-sm text-[#111827] text-left">
                      <div className="flex items-center gap-2.5 min-w-0 pr-2">
                        <FileCheck className="w-5 h-5 text-[#1D4ED8] shrink-0" />
                        <span className="font-mono font-semibold truncate">{downloadInfo.filename}</span>
                      </div>
                      <span className="text-xs text-[#6B7280] shrink-0">{formatBytes(downloadInfo.size)}</span>
                    </div>

                    {/* Big Royal Blue Download Button */}
                    <div className="space-y-3 pt-1">
                      <motion.a
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        href={downloadUrl}
                        download={downloadInfo.filename}
                        className="w-full inline-flex items-center justify-center gap-2.5 h-14 px-8 rounded-xl font-bold text-base sm:text-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white shadow-xl shadow-blue-900/15 transition-all cursor-pointer"
                      >
                        <Download className="w-5 h-5" />
                        <span>Download {downloadInfo.isZip ? 'ZIP Archive' : (tool.id === 'pdf-to-word' ? 'Word Document' : 'PDF Document')}</span>
                      </motion.a>

                      <button
                        type="button"
                        onClick={() => {
                          if (VISUAL_STUDIO_TOOLS.includes(tool.id)) {
                            setStage('editor');
                          } else if (tool.id === 'scan-pdf') {
                            setStage('upload');
                          } else {
                            setStage('configure');
                          }
                        }}
                        className="w-full py-2.5 px-4 rounded-xl text-xs font-bold text-[#1D4ED8] bg-blue-50/70 hover:bg-blue-100/70 transition-colors cursor-pointer"
                      >
                        Adjust settings & re-process
                      </button>
                    </div>

                    {/* AdBanner */}
                    <div className="pt-4 border-t border-[#E6DFD3]">
                      <AdBanner format="300x250" slotId={`${tool.id}-download-ad`} />
                    </div>

                    {/* Quick Switcher */}
                    <div className="pt-4 border-t border-[#E6DFD3] text-left">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-[#6B7280] font-bold block mb-2.5">
                        Continue with another tool:
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        {TOOLS_REGISTRY.filter((t) => t.id !== tool.id).slice(0, 4).map((otherTool) => (
                          <Link
                            key={otherTool.id}
                            to={`/${otherTool.slug}`}
                            className="p-2.5 rounded-xl border border-[#E6DFD3] bg-white hover:border-[#1D4ED8] text-xs text-[#111827] flex items-center gap-2 transition-colors group"
                          >
                            <ToolIcon name={otherTool.icon} className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                            <span className="truncate font-semibold group-hover:text-[#1D4ED8]">{otherTool.title}</span>
                          </Link>
                        ))}
                      </div>
                    </div>

                  </div>
                </div>

              </div>
            </motion.div>
          )}

        </AnimatePresence>

      </div>
    </div>
  );
}
