import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Download,
  PenLine,
  Plus,
} from 'lucide-react';
import ToolConfigPanel from './ToolConfigPanel';
import VisualPdfEditor from './VisualPdfEditor';
import ScanToPdfWorkspace from './ScanToPdfWorkspace';
import ProcessedDocumentPreview from './ProcessedDocumentPreview';
import FilePreviewCard from './FilePreviewCard';
import ToolIcon from '../common/ToolIcon';
import EditableFileName from '../common/EditableFileName';
import { executeToolEngine } from '../../engines';
import { wakePrecisionServer } from '../../services/serverApi';
import { formatBytes, resolveOutputFilename, splitFilename } from '../../utils/formatters';
import { APP_CONFIG } from '../../config/appConfig';

const VISUAL_STUDIO_TOOLS = ['edit-pdf', 'sign-pdf'];

function isPdfBlobOrName(blobOrFile, filename = '') {
  const lowerName = (filename || blobOrFile?.name || '').toLowerCase();
  const mime = (blobOrFile?.type || '').toLowerCase();
  return lowerName.endsWith('.pdf') || mime === 'application/pdf';
}

function toPdfFile(blobOrFile, suggestedName = 'document.pdf') {
  const rawName = suggestedName || blobOrFile?.name || 'document.pdf';
  const pdfName = rawName.toLowerCase().endsWith('.pdf')
    ? rawName
    : `${rawName.replace(/\.[^/.]+$/, '')}.pdf`;
  return new File([blobOrFile], pdfName, {
    type: 'application/pdf',
    lastModified: Date.now(),
  });
}

function getSelectButtonLabel(toolId) {
  if (toolId === 'word-to-pdf') return 'Select Word files';
  if (toolId === 'ppt-to-pdf') return 'Select PowerPoint files';
  if (toolId === 'jpg-to-pdf' || toolId === 'scan-pdf') return 'Select images';
  return 'Select PDF files';
}

function renderAccentedTitle(title) {
  const words = String(title || '').trim().split(/\s+/);
  if (words.length <= 1) {
    return <span className="text-[var(--acc)]">{title}</span>;
  }
  const lastWord = words.pop();
  return (
    <>
      {words.join(' ')}{' '}
      <span className="text-[var(--acc)]">{lastWord}</span>
    </>
  );
}

export default function ToolWorkspace({ tool, activePdfFile = null, onActivePdfChange = null }) {
  const navigate = useNavigate();
  const location = useLocation();
  const shouldAutoOpenTransferred = Boolean(
    tool.id === 'edit-pdf' && location.state?.autoOpenEditor && activePdfFile
  );

  // Stage machine: 'upload' | 'editor' | 'configure' | 'download'
  const [stage, setStage] = useState(() => (shouldAutoOpenTransferred ? 'editor' : 'upload'));
  const [files, setFiles] = useState(() => (shouldAutoOpenTransferred ? [activePdfFile] : []));
  const [customFileStem, setCustomFileStem] = useState(() =>
    shouldAutoOpenTransferred ? splitFilename(activePdfFile?.name, '.pdf').stem : ''
  );
  const [outputExt, setOutputExt] = useState('.pdf');
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressPercent, setProgressPercent] = useState(0);
  const [processingStatus, setProcessingStatus] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [configState, setConfigState] = useState({});
  const [downloadInfo, setDownloadInfo] = useState(null);
  const [downloadUrl, setDownloadUrl] = useState(null);
  const [isWindowDragging, setIsWindowDragging] = useState(false);
  const [isDropZoneHover, setIsDropZoneHover] = useState(false);
  const [isScanCameraOpen, setIsScanCameraOpen] = useState(false);

  const downloadUrlRef = useRef(null);
  const fileInputRef = useRef(null);
  const dragCounterRef = useRef(0);
  const editorRef = useRef(null);
  const previewRef = useRef(null);
  const scanRef = useRef(null);

  useEffect(() => {
    if (tool.serverPowered) {
      wakePrecisionServer();
    }
  }, [tool.serverPowered]);

  useEffect(() => {
    if (shouldAutoOpenTransferred) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [shouldAutoOpenTransferred, location.pathname, navigate]);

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

  // Smooth simulated progress bar ramp while client/server engines run
  useEffect(() => {
    if (!isProcessing) return undefined;
    const timer = setInterval(() => {
      setProgressPercent((prev) => {
        if (prev >= 92) return prev;
        const step = prev < 45 ? 9 : prev < 75 ? 4 : 1.5;
        return Math.min(92, prev + step);
      });
    }, 220);
    return () => clearInterval(timer);
  }, [isProcessing]);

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
      if (pattern.endsWith('/*')) {
        const prefix = pattern.slice(0, -1);
        return fileType.startsWith(prefix);
      }
      return fileType.includes(pattern) || fileType === pattern;
    });

    if (!isValid) {
      return `"${file.name}" is not a supported file type.`;
    }
    return null;
  };

  const handleFilesChange = (incomingList) => {
    setErrorMsg(null);
    const newFiles = Array.from(incomingList || []);
    if (!newFiles.length) return;

    for (const f of newFiles) {
      const err = validateIncomingFile(f);
      if (err) {
        setErrorMsg(err);
        return;
      }
    }

    const finalFileList = tool.multipleFiles ? [...files, ...newFiles] : [newFiles[0]];
    setFiles(finalFileList);
    setIsScanCameraOpen(false);

    if (finalFileList.length === 1 && finalFileList[0]?.name) {
      setCustomFileStem(splitFilename(finalFileList[0].name, '.pdf').stem);
    } else if (finalFileList.length > 1) {
      setCustomFileStem(splitFilename(finalFileList[0]?.name || 'merged.pdf', '.pdf').stem);
    }

    if (onActivePdfChange && finalFileList[0] && isPdfBlobOrName(finalFileList[0], finalFileList[0].name)) {
      onActivePdfChange(finalFileList[0]);
    }

    if (finalFileList.length > 0) {
      if (VISUAL_STUDIO_TOOLS.includes(tool.id)) {
        setStage('editor');
      } else {
        setStage('configure');
      }
    }
  };

  const handleRemoveFile = (indexToRemove) => {
    const next = files.filter((_, idx) => idx !== indexToRemove);
    setFiles(next);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (next.length === 0) {
      setStage('upload');
      setCustomFileStem('');
    }
  };

  const handleMoveFile = (index, direction) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= files.length) return;
    const next = [...files];
    const tmp = next[index];
    next[index] = next[targetIdx];
    next[targetIdx] = tmp;
    setFiles(next);
  };

  const handleFilesChangeRef = useRef(handleFilesChange);
  useEffect(() => {
    handleFilesChangeRef.current = handleFilesChange;
  });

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
      setIsDropZoneHover(false);
      dragCounterRef.current = 0;
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleFilesChangeRef.current?.(Array.from(e.dataTransfer.files));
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

  const handleStartProcess = async (extraConfig = {}) => {
    if (!files.length) return;
    setIsProcessing(true);
    setProgressPercent(12);
    setErrorMsg(null);
    setProcessingStatus(null);

    const mergedConfig = { ...configState, ...extraConfig };

    try {
      const result = await executeToolEngine(tool.id, files, mergedConfig, (status) => {
        setProcessingStatus(status);
      });

      setProgressPercent(100);

      if (downloadUrl) {
        URL.revokeObjectURL(downloadUrl);
      }

      const url = URL.createObjectURL(result.blob);
      const resolvedExt = result.isZip ? '.zip' : splitFilename(result.filename, '.pdf').ext;
      const initialStem = extraConfig?.outputFilename
        ? splitFilename(extraConfig.outputFilename, resolvedExt).stem
        : (files.length === 1 && files[0]?.name
            ? splitFilename(files[0].name, resolvedExt).stem
            : splitFilename(result.filename, resolvedExt).stem);
      const initialFullName = resolveOutputFilename(initialStem, resolvedExt);

      const outputPdfFile = !result.isZip && isPdfBlobOrName(result.blob, initialFullName)
        ? toPdfFile(result.blob, initialFullName)
        : null;
      if (outputPdfFile && onActivePdfChange) {
        onActivePdfChange(outputPdfFile);
      }

      setCustomFileStem(initialStem);
      setOutputExt(resolvedExt);
      setDownloadUrl(url);
      setDownloadInfo({
        filename: initialFullName,
        size: result.blob.size,
        stats: result.stats || null,
        isZip: result.isZip || false,
        blob: result.blob,
        pdfFile: outputPdfFile,
        ocrPages: result.ocrPages || [],
        imageOnlyPages: result.imageOnlyPages || [],
        fontSubstitutions: result.fontSubstitutions || {},
        failedPages: result.failedPages || [],
      });

      setStage('download');
    } catch (err) {
      console.error(`Error processing tool ${tool.id}:`, err);
      setErrorMsg(err.message || 'An unexpected error occurred while processing the document.');
    } finally {
      setIsProcessing(false);
      setProcessingStatus(null);
      setProgressPercent(0);
    }
  };

  const handleScanComplete = useCallback(
    (result) => {
      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
      }
      const url = URL.createObjectURL(result.blob);
      const resolvedExt = splitFilename(result.filename, '.pdf').ext;
      const initialStem = splitFilename(result.filename, resolvedExt).stem;
      const initialFullName = resolveOutputFilename(initialStem, resolvedExt);

      const outputPdfFile = isPdfBlobOrName(result.blob, initialFullName)
        ? toPdfFile(result.blob, initialFullName)
        : null;
      if (outputPdfFile && onActivePdfChange) {
        onActivePdfChange(outputPdfFile);
      }
      setCustomFileStem(initialStem);
      setOutputExt(resolvedExt);
      setDownloadUrl(url);
      setDownloadInfo({
        filename: initialFullName,
        size: result.blob.size,
        stats: null,
        isZip: false,
        blob: result.blob,
        pdfFile: outputPdfFile,
      });
      setIsScanCameraOpen(false);
      setStage('download');
    },
    [onActivePdfChange]
  );

  const handleVisualEditorSave = useCallback(
    async ({ elements, canvasDimensionsByPage, outputFilename }) => {
      await handleStartProcess({
        elements,
        canvasDimensionsByPage,
        outputFilename,
      });
    },
    [files, configState, downloadUrl] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const resolvedDownloadFilename = downloadInfo
    ? resolveOutputFilename(customFileStem, outputExt)
    : '';

  const isPdfOutput = Boolean(
    stage === 'download' &&
      downloadInfo &&
      !downloadInfo.isZip &&
      isPdfBlobOrName(downloadInfo.blob, resolvedDownloadFilename || downloadInfo.filename)
  );

  const handleEditOutputPdf = useCallback(() => {
    if (!downloadInfo?.blob) return;
    const targetName = resolvedDownloadFilename || downloadInfo.filename;
    const targetFile = toPdfFile(downloadInfo.blob, targetName);
    if (onActivePdfChange) {
      onActivePdfChange(targetFile);
    }
    setCustomFileStem(splitFilename(targetName, '.pdf').stem);
    if (tool.id === 'edit-pdf') {
      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
      }
      setDownloadUrl(null);
      setDownloadInfo(null);
      setFiles([targetFile]);
      setStage('editor');
      return;
    }
    navigate('/edit-pdf', { state: { autoOpenEditor: true } });
  }, [downloadInfo, resolvedDownloadFilename, onActivePdfChange, tool.id, navigate]);

  const handleReset = () => {
    if (downloadUrl) {
      URL.revokeObjectURL(downloadUrl);
      setDownloadUrl(null);
    }
    setDownloadInfo(null);
    setFiles([]);
    setCustomFileStem('');
    setOutputExt('.pdf');
    setIsScanCameraOpen(false);
    if (onActivePdfChange) {
      onActivePdfChange(null);
    }
    setStage('upload');
    setIsProcessing(false);
    setProgressPercent(0);
    setProcessingStatus(null);
    setErrorMsg(null);
    setConfigState({});
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const triggerUpload = () => {
    fileInputRef.current?.click();
  };

  const fileCountLabel = `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
  const isBoxHighlighted = isWindowDragging || isDropZoneHover;

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-14 space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        multiple={Boolean(tool.multipleFiles)}
        accept={tool.acceptedTypes.join(',')}
        onChange={(e) => handleFilesChange(e.target.files)}
        className="hidden"
      />

      {/* Breadcrumb + Title Header */}
      <header className="space-y-2">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--mu)] flex items-center gap-2">
          <Link to="/" className="hover:text-[var(--tx)] transition-colors duration-150">
            Home
          </Link>
          <span>/</span>
          <Link to="/all-tools" className="hover:text-[var(--tx)] transition-colors duration-150">
            {tool.category}
          </Link>
        </div>

        <h1 className="font-display font-extrabold text-3xl sm:text-4xl uppercase tracking-tight text-[var(--tx)]">
          {renderAccentedTitle(tool.title)}
        </h1>

        <p className="text-sm text-[var(--mu)] max-w-2xl">
          {tool.description}
        </p>
      </header>

      {/* Error Alert Banner */}
      {errorMsg && (
        <div
          role="alert"
          className="p-4 rounded-[14px] bg-[var(--s)] border border-[var(--acc)] text-xs sm:text-sm text-[var(--tx)] flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 text-[var(--acc)] shrink-0" />
            <span className="break-words">{errorMsg}</span>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            {tool.serverPowered && files.length > 0 && stage !== 'editor' && (
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => handleStartProcess()}
                className="px-3.5 py-1.5 rounded-[10px] bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] text-xs font-semibold transition-colors duration-150 disabled:opacity-50 cursor-pointer"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-xs font-semibold text-[var(--acc)] hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* SCAN CAMERA MODE */}
      {tool.id === 'scan-pdf' && isScanCameraOpen && stage !== 'download' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setIsScanCameraOpen(false)}
              className="text-xs font-semibold text-[var(--mu)] hover:text-[var(--tx)] cursor-pointer"
            >
              ← Back to upload box
            </button>
          </div>
          <ScanToPdfWorkspace
            ref={scanRef}
            tool={tool}
            onComplete={handleScanComplete}
            initialFiles={files}
          />
        </div>
      )}

      {/* EMPTY STATE DROP BOX */}
      {stage === 'upload' && !isScanCameraOpen && (
        <div className="space-y-4">
          <div
            onDragEnter={() => setIsDropZoneHover(true)}
            onDragLeave={() => setIsDropZoneHover(false)}
            onClick={triggerUpload}
            className={`rounded-[22px] border-[1.5px] border-dashed px-6 py-14 sm:py-20 flex flex-col items-center justify-center text-center transition-colors duration-150 cursor-pointer ${
              isBoxHighlighted
                ? 'border-[var(--acc)] bg-[var(--s2)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--card-hover-border)]'
            }`}
          >
            <div className="w-16 h-16 rounded-[18px] bg-[var(--s2)] border border-[var(--line)] text-[var(--acc)] flex items-center justify-center mb-6">
              <ToolIcon name={tool.icon} className="w-7 h-7" strokeWidth={1.75} />
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                triggerUpload();
              }}
              className="px-7 py-[18px] rounded-[14px] bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] font-display font-bold text-sm sm:text-base transition-all duration-150 active:scale-[0.97] cursor-pointer"
            >
              {getSelectButtonLabel(tool.id)}
            </button>

            <p className="text-xs text-[var(--mu)] mt-3.5">
              {isBoxHighlighted ? 'Drop files to open' : 'or drop files here'}
            </p>

            {tool.id === 'scan-pdf' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsScanCameraOpen(true);
                }}
                className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 rounded-[99px] bg-[var(--s2)] border border-[var(--line)] hover:border-[var(--acc)] text-xs font-semibold text-[var(--tx)] cursor-pointer transition-colors duration-150"
              >
                <Camera className="w-3.5 h-3.5 text-[var(--acc)]" />
                <span>Use camera</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* EDIT / SIGN WORKSPACE STAGE */}
      {stage === 'editor' && files.length > 0 && (
        <div className="w-full space-y-4">
          {isProcessing && (
            <div className="w-full max-w-5xl mx-auto p-5 rounded-[18px] bg-[var(--s)] border border-[var(--line)] space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--tx)]">
                  {processingStatus || 'Generating PDF...'}
                </span>
                <span className="font-mono font-bold text-[var(--acc)]">
                  {Math.round(progressPercent)}%
                </span>
              </div>
              <div className="h-2 w-full rounded-[99px] bg-[var(--s2)] overflow-hidden">
                <div
                  style={{ transform: `scaleX(${progressPercent / 100})` }}
                  className="h-full w-full origin-left bg-[var(--acc)] transition-transform duration-200"
                />
              </div>
            </div>
          )}

          <VisualPdfEditor
            ref={editorRef}
            file={files[0]}
            toolId={tool.id}
            onSave={handleVisualEditorSave}
            onCancel={handleReset}
            isProcessing={isProcessing}
            hideActionButtons={false}
            outputFileStem={customFileStem}
            onOutputFileStemChange={setCustomFileStem}
          />
        </div>
      )}

      {/* TWO-COLUMN WORKSPACE: WITH FILES OR DOWNLOAD READY */}
      {(stage === 'configure' || stage === 'download') && (
        <div className="flex flex-col min-[960px]:flex-row items-start gap-6">
          {/* Left Column: File Cards Grid or Live Multi-Page Output Preview */}
          <div className="flex-1 min-w-0 w-full">
            {stage === 'download' && downloadInfo && downloadUrl ? (
              <ProcessedDocumentPreview
                ref={previewRef}
                blob={downloadInfo.blob}
                filename={resolvedDownloadFilename}
                downloadUrl={downloadUrl}
                isZip={downloadInfo.isZip}
                password={configState?.password || null}
                onEditPdf={isPdfOutput ? handleEditOutputPdf : null}
                onBackToEdit={() => {
                  if (VISUAL_STUDIO_TOOLS.includes(tool.id)) {
                    setStage('editor');
                  } else {
                    setStage('configure');
                  }
                }}
              />
            ) : tool.id === 'organize-pdf' ? (
              <ToolConfigPanel
                tool={tool}
                files={files}
                configState={configState}
                setConfigState={setConfigState}
                renderPart="organize-grid"
              />
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {files.map((file, idx) => (
                  <FilePreviewCard
                    key={`${file.name}-${file.size}-${idx}`}
                    file={file}
                    index={idx}
                    total={files.length}
                    showReorder={tool.id === 'merge-pdf'}
                    onMove={handleMoveFile}
                    onRemove={handleRemoveFile}
                  />
                ))}

                {tool.multipleFiles && (
                  <button
                    type="button"
                    onClick={triggerUpload}
                    className="min-h-[210px] rounded-[18px] border-[1.5px] border-dashed border-[var(--line)] hover:border-[var(--acc)] bg-[var(--s)] flex flex-col items-center justify-center gap-2 text-center p-4 cursor-pointer transition-colors duration-150 group"
                  >
                    <span className="w-10 h-10 rounded-[12px] bg-[var(--s2)] text-[var(--acc)] group-hover:bg-[var(--acc)] group-hover:text-[var(--ink)] flex items-center justify-center transition-colors duration-150">
                      <Plus className="w-5 h-5" />
                    </span>
                    <span className="text-xs font-semibold text-[var(--tx)]">Add more</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Right Column: 340px Sticky Options / Progress / Success Panel */}
          <aside className="w-full min-[960px]:w-[340px] shrink-0 min-[960px]:sticky min-[960px]:top-24 rounded-[18px] bg-[var(--s)] border border-[var(--line)] p-5 space-y-5">
            {isProcessing ? (
              <div className="py-6 space-y-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--tx)]">
                    {processingStatus || 'Processing document...'}
                  </span>
                  <span className="font-mono font-bold text-[var(--acc)]">
                    {Math.round(progressPercent)}%
                  </span>
                </div>

                <div className="h-2 w-full rounded-[99px] bg-[var(--s2)] overflow-hidden">
                  <div
                    style={{ transform: `scaleX(${progressPercent / 100})` }}
                    className="h-full w-full origin-left bg-[var(--acc)] transition-transform duration-200"
                  />
                </div>

                <div className="flex items-center gap-2 text-[11px] text-[var(--mu)] pt-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--acc)] motion-safe:animate-pulse" />
                  <span>
                    {tool.serverPowered
                      ? 'Processed on DOOM Precision Engine'
                      : 'Processed on your device'}
                  </span>
                </div>
              </div>
            ) : stage === 'download' && downloadInfo && downloadUrl ? (
              <div className="space-y-5">
                <div className="flex flex-col items-center text-center space-y-2 pt-1">
                  <div className="w-12 h-12 rounded-full bg-[var(--acc)] text-[var(--ink)] flex items-center justify-center">
                    <CheckCircle2 className="w-6 h-6 stroke-[2.25]" />
                  </div>
                  <h2 className="font-display font-bold text-lg text-[var(--tx)]">
                    Your file is ready
                  </h2>
                  {downloadInfo.stats && (
                    <div className="inline-flex flex-wrap items-center justify-center gap-1.5 px-2.5 py-1 rounded-[99px] bg-[var(--s2)] border border-[var(--line)] font-mono text-[11px] text-[var(--mu)]">
                      <span>{formatBytes(downloadInfo.stats.beforeBytes)}</span>
                      <span>→</span>
                      <span className="text-[var(--tx)] font-semibold">
                        {formatBytes(downloadInfo.stats.afterBytes)}
                      </span>
                      {downloadInfo.stats.savingsPercent > 0 && (
                        <span className="text-[var(--acc)] font-bold">
                          -{downloadInfo.stats.savingsPercent}%
                        </span>
                      )}
                    </div>
                  )}
                  {tool.id === 'pdf-to-word' && (() => {
                    const ocrPages = downloadInfo.ocrPages || [];
                    const imgOnlyPages = downloadInfo.imageOnlyPages || [];
                    const fontSubEntries = Object.entries(downloadInfo.fontSubstitutions || {});
                    const failedPages = downloadInfo.failedPages || [];
                    if (!ocrPages.length && !imgOnlyPages.length && !fontSubEntries.length && !failedPages.length) {
                      return null;
                    }
                    const previewSubs = fontSubEntries
                      .slice(0, 3)
                      .map(([orig, mapped]) => `${orig} → ${mapped}`)
                      .join(', ');
                    return (
                      <div
                        role="status"
                        className="w-full p-3 rounded-[12px] bg-[var(--s2)] border border-[var(--line)] text-[11px] text-[var(--tx)] leading-relaxed text-left space-y-1"
                      >
                        {ocrPages.length > 0 && (
                          <p>
                            OCR was applied to scanned page(s): {ocrPages.join(', ')}. Please review extracted text for accuracy.
                          </p>
                        )}
                        {ocrPages.length === 0 && imgOnlyPages.length > 0 && (
                          <p>
                            Image-only page(s) detected ({imgOnlyPages.join(', ')}) with no text layer. Text inside those images could not be edited.
                          </p>
                        )}
                        {fontSubEntries.length > 0 && (
                          <p>
                            Substituted {fontSubEntries.length} font(s) for Word compatibility: {previewSubs}
                            {fontSubEntries.length > 3 ? ` (+${fontSubEntries.length - 3} more)` : ''}.
                          </p>
                        )}
                        {failedPages.length > 0 && (
                          <p>
                            Partial result: placeholder inserted for page(s) {failedPages.join(', ')}.
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[var(--mu)]">
                    <span>Output file</span>
                    <span>{formatBytes(downloadInfo.size)}</span>
                  </div>
                  <EditableFileName
                    stem={customFileStem}
                    extension={outputExt}
                    onChange={setCustomFileStem}
                  />
                </div>

                <div className="space-y-2.5">
                  <a
                    href={downloadUrl}
                    download={resolvedDownloadFilename}
                    className="w-full min-h-[48px] px-5 py-3 rounded-[14px] bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-all duration-150 active:scale-[0.97]"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      Download {downloadInfo.isZip ? 'ZIP' : tool.id === 'pdf-to-word' ? 'Word' : 'PDF'}
                    </span>
                  </a>

                  {isPdfOutput && (
                    <button
                      type="button"
                      onClick={handleEditOutputPdf}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-[14px] bg-[var(--s2)] border border-[var(--line)] hover:border-[var(--acc)] text-[var(--tx)] font-semibold text-xs inline-flex items-center justify-center gap-2 transition-colors duration-150 cursor-pointer"
                    >
                      <PenLine className="w-3.5 h-3.5 text-[var(--acc)]" />
                      <span>Edit PDF</span>
                    </button>
                  )}

                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={handleReset}
                      className="text-xs font-medium text-[var(--mu)] hover:text-[var(--tx)] underline underline-offset-4 cursor-pointer"
                    >
                      Start over
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
                  <h2 className="font-display font-bold text-base text-[var(--tx)]">Options</h2>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="text-xs font-medium text-[var(--mu)] hover:text-[var(--acc)] cursor-pointer"
                  >
                    Clear
                  </button>
                </div>

                <ToolConfigPanel
                  tool={tool}
                  files={files}
                  configState={configState}
                  setConfigState={setConfigState}
                  renderPart="options"
                />

                <div className="space-y-3 pt-1">
                  <button
                    type="button"
                    disabled={isProcessing || (tool.id === 'protect-pdf' && !configState.password)}
                    onClick={() => handleStartProcess()}
                    className="w-full min-h-[48px] px-5 py-3.5 rounded-[14px] bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] font-display font-bold text-sm transition-all duration-150 active:scale-[0.97] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                  >
                    {tool.title} ({fileCountLabel})
                  </button>

                  <div className="flex items-center justify-center gap-2 text-[11px] text-[var(--mu)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--acc)] motion-safe:animate-pulse shrink-0" />
                    <span>
                      {tool.serverPowered
                        ? 'Processed on DOOM Precision Engine'
                        : 'Processed on your device'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
