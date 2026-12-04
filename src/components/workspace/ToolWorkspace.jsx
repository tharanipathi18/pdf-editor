import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowLeftRight,
  Download,
  Check,
  ArrowRight,
  Loader2,
  AlertCircle,
  Plus,
  UploadCloud,
  RotateCcw,
  PenTool,
  PenLine,
  Layers,
  X,
  ChevronLeft,
  ChevronRight,
  Type,
  Image as ImageIcon,
  MousePointer,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Upload,
  FileText
} from 'lucide-react';
import ToolConfigPanel from './ToolConfigPanel';
import VisualPdfEditor from './VisualPdfEditor';
import ScanToPdfWorkspace from './ScanToPdfWorkspace';
import ProcessedDocumentPreview from './ProcessedDocumentPreview';
import ToolIcon from '../common/ToolIcon';
import { TOOLS_REGISTRY } from '../../config/toolsRegistry';
import { executeToolEngine } from '../../engines';
import { formatBytes, resolveOutputFilename, splitFilename } from '../../utils/formatters';
import { APP_CONFIG } from '../../config/appConfig';
import EditableFileName from '../common/EditableFileName.jsx';

const VISUAL_STUDIO_TOOLS = ['edit-pdf', 'sign-pdf'];

function isPdfBlobOrName(blobOrFile, filename = '') {
  const lowerName = (filename || blobOrFile?.name || '').toLowerCase();
  const mime = (blobOrFile?.type || '').toLowerCase();
  return lowerName.endsWith('.pdf') || mime === 'application/pdf';
}

function toPdfFile(blobOrFile, suggestedName = 'document.pdf') {
  const rawName = suggestedName || blobOrFile?.name || 'document.pdf';
  const pdfName = rawName.toLowerCase().endsWith('.pdf') ? rawName : `${rawName.replace(/\.[^/.]+$/, '')}.pdf`;
  return new File([blobOrFile], pdfName, {
    type: 'application/pdf',
    lastModified: Date.now(),
  });
}

const WORKSPACE_TOOL_GROUPS = [
  {
    id: 'convert',
    label: 'PDF ↔ Word Convert',
    slugs: ['word-to-pdf', 'pdf-to-word', 'jpg-to-pdf', 'pdf-to-jpg', 'scan-pdf'],
  },
  {
    id: 'edit',
    label: 'Edit Text / Redact',
    slugs: ['edit-pdf', 'sign-pdf', 'watermark-pdf'],
  },
  {
    id: 'pages',
    label: 'Page Tools',
    slugs: ['merge-pdf', 'split-pdf', 'organize-pdf', 'compress-pdf', 'protect-pdf'],
  },
];

function BrandShieldMark() {
  return (
    <div className="w-8 h-8 rounded-lg bg-[#0B0E0D] border border-[#232D29] flex items-center justify-center shrink-0">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path
          d="M12 2.5L19.5 5.5V11.5C19.5 16.2 16.2 20.3 12 21.5C7.8 20.3 4.5 16.2 4.5 11.5V5.5L12 2.5Z"
          fill="#0B0E0D"
          stroke="#10B981"
          strokeWidth="1.4"
        />
        <path
          d="M8.5 7H12C14.3 7 16 8.7 16 11C16 13.3 14.3 15 12 15H8.5V7Z"
          stroke="#F9FAFB"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path
          d="M10.5 9.2H12C13 9.2 13.8 9.9 13.8 11C13.8 12.1 13 12.8 12 12.8H10.5V9.2Z"
          fill="#10B981"
        />
      </svg>
    </div>
  );
}

export default function ToolWorkspace({ tool, activePdfFile = null, onActivePdfChange = null }) {
  const navigate = useNavigate();
  const location = useLocation();
  const shouldAutoOpenTransferred = Boolean(
    tool.id === 'edit-pdf' && location.state?.autoOpenEditor && activePdfFile
  );

  // Stage state machine: 'upload' | 'editor' | 'configure' | 'download'
  const [stage, setStage] = useState(() => (shouldAutoOpenTransferred ? 'editor' : 'upload'));
  const [files, setFiles] = useState(() => (shouldAutoOpenTransferred ? [activePdfFile] : []));
  const [customFileStem, setCustomFileStem] = useState(() =>
    shouldAutoOpenTransferred ? splitFilename(activePdfFile?.name, '.pdf').stem : ''
  );
  const [outputExt, setOutputExt] = useState('.pdf');
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStatus, setProcessingStatus] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [configState, setConfigState] = useState({});
  const [downloadInfo, setDownloadInfo] = useState(null);
  const [downloadUrl, setDownloadUrl] = useState(null);
  const [isWindowDragging, setIsWindowDragging] = useState(false);

  useEffect(() => {
    if (shouldAutoOpenTransferred) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [shouldAutoOpenTransferred, location.pathname, navigate]);

  // Synced document state from VisualPdfEditor or ProcessedDocumentPreview
  const [editorState, setEditorState] = useState({
    currentPage: 1,
    totalPages: 1,
    zoom: 100,
    activeTool: 'select',
    canUndo: false,
    canRedo: false,
    selectedElement: null,
  });
  const [previewState, setPreviewState] = useState({
    currentPage: 1,
    totalPages: 1,
    zoom: 100,
    fileType: 'pdf',
  });

  // Mobile bottom sheet tab: null | 'convert' | 'edit' | 'pages' | 'export'
  const [mobileSheetTab, setMobileSheetTab] = useState(null);

  // Desktop quick convert dropdown
  const [isConvertOpen, setIsConvertOpen] = useState(false);
  const convertDropdownRef = useRef(null);

  const downloadUrlRef = useRef(null);
  const fileInputRef = useRef(null);
  const dragCounterRef = useRef(0);
  const editorRef = useRef(null);
  const previewRef = useRef(null);
  const scanRef = useRef(null);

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

  useEffect(() => {
    function handleOutside(e) {
      if (convertDropdownRef.current && !convertDropdownRef.current.contains(e.target)) {
        setIsConvertOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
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

    const finalFileList = tool.multipleFiles ? [...files, ...newFiles] : [newFiles[0]];
    setFiles(finalFileList);
    if (finalFileList.length === 1 && finalFileList[0]?.name) {
      setCustomFileStem(splitFilename(finalFileList[0].name, '.pdf').stem);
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
      });

      setStage('download');
      setMobileSheetTab(null);
    } catch (err) {
      console.error(`Error processing tool ${tool.id}:`, err);
      setErrorMsg(err.message || 'An unexpected error occurred while processing the document.');
    } finally {
      setIsProcessing(false);
      setProcessingStatus(null);
    }
  };

  const handleScanComplete = useCallback((result) => {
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
    setStage('download');
    setMobileSheetTab(null);
  }, [onActivePdfChange]);

  const handleVisualEditorSave = useCallback(async ({ elements, canvasDimensionsByPage, outputFilename }) => {
    await handleStartProcess({
      elements,
      canvasDimensionsByPage,
      outputFilename,
    });
  }, [files, configState, downloadUrl]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (onActivePdfChange) {
      onActivePdfChange(null);
    }
    setStage('upload');
    setIsProcessing(false);
    setProcessingStatus(null);
    setErrorMsg(null);
    setConfigState({});
    setMobileSheetTab(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const triggerUpload = () => {
    if (tool.id === 'scan-pdf' && stage !== 'download') {
      scanRef.current?.openUpload();
    } else {
      fileInputRef.current?.click();
    }
  };

  const handlePrimaryExport = () => {
    if (stage === 'editor') {
      editorRef.current?.save();
    } else if (stage === 'configure') {
      handleStartProcess();
    } else if (tool.id === 'scan-pdf' && stage !== 'download') {
      if (scanRef.current?.pageCount > 0) {
        scanRef.current.save();
      } else {
        scanRef.current?.openUpload();
      }
    } else if (stage === 'upload') {
      triggerUpload();
    }
  };

  const getCtaLabel = () => {
    if (tool.id === 'jpg-to-pdf') return 'Select Images';
    if (tool.id === 'word-to-pdf') return 'Select Word File';
    return tool.multipleFiles ? 'Select PDF Files' : 'Select PDF File';
  };

  const activeDocLabel = (() => {
    if (stage === 'download' && resolvedDownloadFilename) return resolvedDownloadFilename;
    if (files.length === 1) return files[0].name;
    if (files.length > 1) return `${files.length} files loaded`;
    return tool.title;
  })();

  const activePageInfo = (() => {
    if (stage === 'editor') return { current: editorState.currentPage, total: editorState.totalPages };
    if (stage === 'download' && previewState.fileType === 'pdf') {
      return { current: previewState.currentPage, total: previewState.totalPages };
    }
    return null;
  })();

  const handleToolSwitch = (slug) => {
    setMobileSheetTab(null);
    setIsConvertOpen(false);
    navigate(`/${slug}`);
  };

  const getPrimaryActionLabel = () => {
    if (isProcessing) return 'Exporting...';
    if (stage === 'download') return 'Download';
    if (stage === 'editor') return tool.id === 'edit-pdf' ? 'Apply & Download' : 'Export PDF';
    if (stage === 'configure') return tool.id === 'pdf-to-word' ? 'Convert' : 'Export';
    if (tool.id === 'scan-pdf') return 'Export PDF';
    return 'Upload';
  };

  const toggleSheetTab = (tab) => {
    setMobileSheetTab((prev) => (prev === tab ? null : tab));
  };

  const convertGroup = WORKSPACE_TOOL_GROUPS[0];
  const editGroup = WORKSPACE_TOOL_GROUPS[1];
  const pagesGroup = WORKSPACE_TOOL_GROUPS[2];

  const renderGroupTools = (group, onSelect) => {
    return group.slugs
      .map((slug) => TOOLS_REGISTRY.find((t) => t.slug === slug))
      .filter(Boolean)
      .map((item) => {
        const active = item.slug === tool.slug;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.slug)}
            className={`w-full min-h-[42px] px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2.5 text-left transition-colors duration-150 cursor-pointer ${
              active
                ? 'bg-[#1C2421] text-[#10B981] border border-[#2E3B36]'
                : 'text-[#D1D5DB] hover:bg-[#1C2421] hover:text-[#F9FAFB] border border-transparent'
            }`}
          >
            <ToolIcon name={item.icon} className={`w-4 h-4 shrink-0 ${active ? 'text-[#10B981]' : 'text-[#9CA3AF]'}`} />
            <span className="truncate">{item.title}</span>
          </button>
        );
      });
  };

  const renderWorkspaceStage = () => (
    <>
      {errorMsg && (
        <div className="mb-4 max-w-4xl mx-auto w-full p-3.5 rounded-xl bg-red-950/40 border border-red-800 text-red-200 text-xs sm:text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span className="break-words">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="min-h-[36px] px-2 text-xs font-bold underline hover:text-red-100 shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* SCAN TO PDF */}
      {tool.id === 'scan-pdf' && stage !== 'download' && (
        <div className="w-full max-w-5xl mx-auto">
          <ScanToPdfWorkspace
            ref={scanRef}
            tool={tool}
            onComplete={handleScanComplete}
            initialFiles={files}
          />
        </div>
      )}

      {/* UPLOAD STAGE */}
      {tool.id !== 'scan-pdf' && stage === 'upload' && (
        <div className="flex-1 flex flex-col items-center justify-center min-h-[58vh] md:min-h-[68vh] text-center px-3 sm:px-6 max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-xl bg-[#10B981]/15 border border-[#10B981]/30 text-[#10B981] flex items-center justify-center mb-4">
            <ToolIcon name={tool.icon} className="w-6 h-6" />
          </div>

          <h1 className="text-2xl sm:text-4xl md:text-5xl font-brand font-black text-[#F9FAFB] tracking-wider leading-tight">
            {tool.title}
          </h1>

          <p className="text-sm sm:text-base text-[#9CA3AF] mt-2.5 mb-7 max-w-lg leading-relaxed">
            {tool.description}
          </p>

          <button
            type="button"
            onClick={triggerUpload}
            className="ui-interactive min-h-[52px] bg-[#10B981] hover:bg-[#059669] text-[#050807] text-sm sm:text-base font-brand font-black tracking-wider px-8 sm:px-10 py-3.5 rounded-xl flex items-center gap-2.5 cursor-pointer select-none"
          >
            <Plus className="w-5 h-5 stroke-[2.75]" />
            <span>{getCtaLabel()}</span>
          </button>

          <p className="text-xs text-[#9CA3AF] mt-3.5 font-medium hidden sm:block">
            or drop files anywhere on this workspace
          </p>

          <div className="mt-6 inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-semibold bg-[#131816] text-[#34D399] border border-[#232D29]">
            <span>{tool.serverPowered ? 'Zero-Retention Precision Engine • Auto-Purged' : '100% Client-Side • Files stay on device'}</span>
          </div>
        </div>
      )}

      {/* VISUAL PDF EDITOR STAGE */}
      {stage === 'editor' && files.length > 0 && (
        <div className="w-full max-w-5xl mx-auto">
          <VisualPdfEditor
            ref={editorRef}
            file={files[0]}
            toolId={tool.id}
            onSave={handleVisualEditorSave}
            onCancel={handleReset}
            isProcessing={isProcessing}
            hideActionButtons
            onStateChange={setEditorState}
            outputFileStem={customFileStem}
            onOutputFileStemChange={setCustomFileStem}
          />
        </div>
      )}

      {/* CONFIGURE STAGE */}
      {stage === 'configure' && (
        <div className="w-full max-w-4xl mx-auto space-y-5">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleReset}
              className="min-h-[40px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[#9CA3AF] hover:text-[#10B981] transition-colors duration-150 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Change files</span>
            </button>

            {tool.multipleFiles && (
              <button
                type="button"
                onClick={triggerUpload}
                className="ui-interactive min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#1C2421] border border-[#232D29] text-[#10B981] hover:border-[#10B981] transition-colors duration-150 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add files</span>
              </button>
            )}
          </div>

          <div className="p-4 sm:p-8 rounded-2xl bg-[#131816] border border-[#232D29] space-y-6">
            <ToolConfigPanel
              tool={tool}
              files={files}
              onFilesChange={setFiles}
              configState={configState}
              setConfigState={setConfigState}
            />

            <div className="pt-5 border-t border-[#232D29] flex flex-col sm:flex-row items-center justify-between gap-3">
              <span className="text-xs text-[#9CA3AF]">
                {files.length} {files.length === 1 ? 'file' : 'files'} ready
              </span>

              <button
                type="button"
                disabled={isProcessing || files.length === 0}
                onClick={() => handleStartProcess()}
                className="ui-interactive w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-2 px-8 rounded-xl font-brand font-black text-xs sm:text-sm tracking-wider bg-[#10B981] hover:bg-[#059669] text-[#050807] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{processingStatus || 'Processing...'}</span>
                  </>
                ) : (
                  <>
                    <span>
                      {tool.id === 'protect-pdf'
                        ? (configState.mode === 'unlock' ? 'Unlock PDF' : 'Protect PDF')
                        : (tool.actionLabel || `Process ${tool.title}`)}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DOWNLOAD STAGE */}
      {stage === 'download' && downloadInfo && downloadUrl && (
        <div className="w-full max-w-6xl mx-auto space-y-5">
          <div className="flex items-center justify-between gap-3">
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
              className="min-h-[40px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[#9CA3AF] hover:text-[#10B981] transition-colors duration-150 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to {VISUAL_STUDIO_TOOLS.includes(tool.id) ? 'Editor' : 'Options'}</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              className="min-h-[40px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[#9CA3AF] hover:text-[#10B981] transition-colors duration-150 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>New file</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8 space-y-3 min-w-0">
              <ProcessedDocumentPreview
                ref={previewRef}
                blob={downloadInfo.blob}
                filename={resolvedDownloadFilename}
                downloadUrl={downloadUrl}
                isZip={downloadInfo.isZip}
                password={configState?.password || null}
                onPageStateChange={setPreviewState}
                onEditPdf={isPdfOutput ? handleEditOutputPdf : null}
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

            <div className="lg:col-span-4 space-y-4">
              <div className="p-5 sm:p-6 rounded-2xl bg-[#131816] border border-[#232D29] text-center space-y-5">
                <div className="w-12 h-12 rounded-full bg-[#10B981] text-[#050807] flex items-center justify-center mx-auto">
                  <Check className="w-6 h-6 stroke-[3]" />
                </div>

                <div className="space-y-1">
                  <h2 className="text-lg sm:text-xl font-brand font-black text-[#F9FAFB] tracking-wider">
                    EXPORT READY
                  </h2>
                  <p className="text-xs text-[#9CA3AF]">
                    {tool.serverPowered ? 'Verified & purged from temporary storage.' : 'Processed locally in your browser.'}
                  </p>
                </div>

                {downloadInfo.stats && (
                  <div className="inline-flex flex-wrap items-center justify-center gap-2 px-3 py-2 rounded-xl bg-[#1C2421] border border-[#232D29] text-xs text-[#D1D5DB]">
                    <span>Before: <strong>{formatBytes(downloadInfo.stats.beforeBytes)}</strong></span>
                    <span>→</span>
                    <span>After: <strong>{formatBytes(downloadInfo.stats.afterBytes)}</strong></span>
                    {downloadInfo.stats.savingsPercent > 0 && (
                      <span className="font-bold text-[#050807] bg-[#10B981] px-2 py-0.5 rounded-full text-[11px]">
                        -{downloadInfo.stats.savingsPercent}%
                      </span>
                    )}
                  </div>
                )}

                <div className="space-y-1.5 text-left">
                  <div className="flex items-center justify-between text-[11px] font-mono text-[#9CA3AF] px-0.5">
                    <span>Output filename</span>
                    <span>{formatBytes(downloadInfo.size)}</span>
                  </div>
                  <EditableFileName
                    stem={customFileStem}
                    extension={outputExt}
                    onChange={setCustomFileStem}
                  />
                </div>

                <div className="space-y-2.5">
                  <div className={isPdfOutput ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5' : ''}>
                    <a
                      href={downloadUrl}
                      download={resolvedDownloadFilename}
                      className="ui-interactive w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 rounded-xl font-brand font-black text-xs sm:text-sm tracking-wider bg-[#10B981] hover:bg-[#059669] text-[#050807] transition-colors duration-150 cursor-pointer"
                    >
                      <Download className="w-4 h-4 stroke-[2.5]" />
                      <span>Download {downloadInfo.isZip ? 'ZIP' : (tool.id === 'pdf-to-word' ? 'Word (.docx)' : 'PDF')}</span>
                    </a>

                    {isPdfOutput && (
                      <button
                        type="button"
                        onClick={handleEditOutputPdf}
                        className="ui-interactive w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 rounded-xl font-brand font-black text-xs sm:text-sm tracking-wider bg-[#1C2421] hover:bg-[#232D29] text-[#10B981] border border-[#10B981]/60 transition-colors duration-150 cursor-pointer"
                      >
                        <PenLine className="w-4 h-4" />
                        <span>Edit PDF</span>
                      </button>
                    )}
                  </div>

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
                    className="w-full min-h-[42px] py-2 px-4 rounded-xl text-xs font-bold text-[#10B981] bg-[#1C2421] border border-[#232D29] hover:border-[#10B981] transition-colors duration-150 cursor-pointer"
                  >
                    Adjust & Re-export
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );

  return (
    <div className="flex-1 w-full bg-[#0B0E0D] flex flex-col min-h-screen overflow-x-hidden">
      <input
        ref={fileInputRef}
        type="file"
        multiple={tool.multipleFiles}
        accept={tool.acceptedTypes.join(',')}
        onChange={(e) => handleFilesChange(e.target.files)}
        className="hidden"
      />

      {/* Full-Window Drag-and-Drop Overlay */}
      {isWindowDragging && (
        <div className="fixed inset-0 z-50 bg-[#0B0E0D]/90 border-4 border-dashed border-[#10B981] flex flex-col items-center justify-center pointer-events-none p-6 text-center">
          <div className="w-16 h-16 rounded-2xl bg-[#10B981] text-[#050807] flex items-center justify-center mb-3">
            <UploadCloud className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black text-[#10B981]">Drop files to load</h2>
          <p className="text-sm text-[#D1D5DB] mt-1">Open directly in {tool.title}</p>
        </div>
      )}

      {/* ==================== DESKTOP WORKSPACE TOP BAR (md+) ==================== */}
      <header className="hidden md:flex sticky top-0 z-40 h-16 px-5 border-b border-[#232D29] bg-[#131816] items-center justify-between gap-4 shrink-0">
        {/* Left: Brand Mark + Active Tool */}
        <div className="flex items-center gap-3 min-w-0">
          <Link to="/" className="flex items-center gap-2.5 group shrink-0">
            <BrandShieldMark />
            <span className="nav-brand-title text-base tracking-wider">
              DOOM <span className="text-[#10B981]">PDF</span>
            </span>
          </Link>
          <span className="text-[#2E3B36]">/</span>
          <span className="text-xs font-bold text-[#D1D5DB] bg-[#1C2421] border border-[#232D29] px-2.5 py-1 rounded-lg truncate">
            {tool.title}
          </span>
        </div>

        {/* Center: Active Document Name & Page Indicator */}
        <div className="flex items-center gap-2.5 min-w-0 max-w-md">
          <FileText className="w-4 h-4 text-[#10B981] shrink-0" />
          <span className="text-xs font-medium text-[#F9FAFB] truncate" title={activeDocLabel}>
            {activeDocLabel}
          </span>
          {activePageInfo && activePageInfo.total > 0 && (
            <span className="text-[11px] font-mono font-bold text-[#34D399] bg-[#1C2421] border border-[#232D29] px-2 py-0.5 rounded-md shrink-0">
              Page {activePageInfo.current} / {activePageInfo.total}
            </span>
          )}
        </div>

        {/* Right: Upload, Convert, Export/Download */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={triggerUpload}
            className="h-9 px-3 rounded-lg bg-[#0B0E0D] border border-[#232D29] hover:border-[#10B981] text-xs font-bold text-[#D1D5DB] hover:text-[#10B981] inline-flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload</span>
          </button>

          <div className="relative" ref={convertDropdownRef}>
            <button
              type="button"
              onClick={() => setIsConvertOpen((v) => !v)}
              className="h-9 px-3 rounded-lg bg-[#0B0E0D] border border-[#232D29] hover:border-[#10B981] text-xs font-bold text-[#D1D5DB] hover:text-[#10B981] inline-flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#10B981]" />
              <span>Convert</span>
            </button>

            {isConvertOpen && (
              <div className="absolute right-0 mt-2 w-56 bg-[#131816] border border-[#232D29] rounded-xl shadow-lg p-1.5 z-50 space-y-0.5">
                {renderGroupTools(convertGroup, handleToolSwitch)}
              </div>
            )}
          </div>

          {stage === 'download' && downloadUrl && downloadInfo ? (
            <div className="flex items-center gap-2">
              {isPdfOutput && (
                <button
                  type="button"
                  onClick={handleEditOutputPdf}
                  className="ui-interactive h-9 px-3.5 rounded-lg bg-[#1C2421] hover:bg-[#232D29] border border-[#10B981]/60 text-[#10B981] text-xs font-bold inline-flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
                >
                  <PenLine className="w-3.5 h-3.5" />
                  <span>Edit PDF</span>
                </button>
              )}
              <a
                href={downloadUrl}
                download={resolvedDownloadFilename}
                className="ui-interactive h-9 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#050807] text-xs font-black inline-flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </a>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {stage === 'editor' && (
                <EditableFileName
                  stem={customFileStem}
                  extension=".pdf"
                  onChange={setCustomFileStem}
                  compact
                  inputWidthClass="w-28 lg:w-40"
                />
              )}
              <button
                type="button"
                disabled={isProcessing}
                onClick={handlePrimaryExport}
                className="ui-interactive h-9 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#050807] text-xs font-black inline-flex items-center gap-1.5 transition-colors duration-150 disabled:opacity-50 cursor-pointer"
              >
                {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                <span>{getPrimaryActionLabel()}</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* ==================== DESKTOP WORKSPACE BODY (md+) ==================== */}
      <div className="hidden md:flex flex-1 min-h-0 flex-col lg:flex-row">
        {/* Tablet Top Tool Strip (md only) */}
        <div className="lg:hidden border-b border-[#232D29] bg-[#131816] px-4 py-2 flex items-center gap-2 overflow-x-auto">
          {TOOLS_REGISTRY.map((item) => {
            const active = item.slug === tool.slug;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleToolSwitch(item.slug)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors duration-150 ${
                  active
                    ? 'bg-[#10B981] text-[#050807] font-bold'
                    : 'bg-[#0B0E0D] text-[#9CA3AF] border border-[#232D29] hover:text-[#F9FAFB]'
                }`}
              >
                <ToolIcon name={item.icon} className="w-3.5 h-3.5" />
                <span>{item.title}</span>
              </button>
            );
          })}
        </div>

        {/* Desktop Left Tool Rail (lg+) */}
        <aside className="hidden lg:flex w-60 xl:w-64 shrink-0 border-r border-[#232D29] bg-[#131816] flex-col justify-between p-3.5 overflow-y-auto">
          <div className="space-y-5">
            {WORKSPACE_TOOL_GROUPS.map((group) => (
              <div key={group.id} className="space-y-1.5">
                <div className="px-2.5 text-[10px] font-mono font-bold uppercase tracking-wider text-[#9CA3AF]">
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {renderGroupTools(group, handleToolSwitch)}
                </div>
              </div>
            ))}
          </div>

          <div className="pt-4 mt-4 border-t border-[#232D29] px-2 text-[11px] text-[#6B7280] flex items-center justify-between">
            <span>DOOM PDF</span>
            <Link to="/" className="text-[#10B981] font-semibold hover:underline">
              All Tools
            </Link>
          </div>
        </aside>

        {/* Center Canvas Viewport with Generous Breathing Room */}
        <main className="flex-1 min-w-0 overflow-y-auto bg-[#0B0E0D] p-6 lg:p-10 flex flex-col">
          {renderWorkspaceStage()}
        </main>
      </div>

      {/* ==================== DEDICATED MOBILE VIEW (< 768px) ==================== */}
      <div className="flex flex-col md:hidden min-h-screen bg-[#0B0E0D]">
        {/* Compact Mobile Header (52px height) */}
        <header className="sticky top-0 z-40 h-[52px] px-3 border-b border-[#232D29] bg-[#131816] flex items-center justify-between gap-2 shrink-0">
          <Link to="/" className="flex items-center gap-2 min-h-[44px] pr-2 min-w-0">
            <BrandShieldMark />
            <div className="flex flex-col leading-none min-w-0">
              <span className="nav-brand-title text-sm tracking-wider">
                DOOM <span className="text-[#10B981]">PDF</span>
              </span>
              <span className="text-[10px] text-[#9CA3AF] truncate">{tool.title}</span>
            </div>
          </Link>

          {stage === 'download' && downloadUrl && downloadInfo ? (
            <div className="flex items-center gap-1.5 shrink-0">
              {isPdfOutput && (
                <button
                  type="button"
                  onClick={handleEditOutputPdf}
                  className="ui-interactive min-h-[40px] px-3 rounded-lg bg-[#1C2421] border border-[#10B981]/60 text-[#10B981] text-xs font-bold inline-flex items-center gap-1"
                >
                  <PenLine className="w-3.5 h-3.5" />
                  <span>Edit PDF</span>
                </button>
              )}
              <a
                href={downloadUrl}
                download={resolvedDownloadFilename}
                className="ui-interactive min-h-[40px] px-3.5 rounded-lg bg-[#10B981] text-[#050807] text-xs font-black inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </a>
            </div>
          ) : (
            <button
              type="button"
              disabled={isProcessing}
              onClick={handlePrimaryExport}
              className="ui-interactive min-h-[40px] px-3.5 rounded-lg bg-[#10B981] text-[#050807] text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0 cursor-pointer"
            >
              {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>{getPrimaryActionLabel()}</span>
            </button>
          )}
        </header>

        {/* Full-Width Distraction-Free Canvas Area */}
        <main className="flex-1 w-full min-w-0 px-3 pt-3 pb-[calc(88px+env(safe-area-inset-bottom))] overflow-x-hidden flex flex-col">
          {renderWorkspaceStage()}
        </main>

        {/* Floating Mobile Page Switcher Pill (Page X / Y) */}
        {activePageInfo && activePageInfo.total > 0 && (
          <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(68px+env(safe-area-inset-bottom))] z-30 flex items-center gap-1 bg-[#131816] border border-[#2E3B36] rounded-full px-1.5 py-1 shadow-md">
            <button
              type="button"
              disabled={activePageInfo.current <= 1}
              onClick={() => (stage === 'editor' ? editorRef.current?.prevPage() : previewRef.current?.prevPage())}
              className="min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center text-[#D1D5DB] disabled:opacity-30"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-mono font-bold text-[#F9FAFB] whitespace-nowrap">
              Page {activePageInfo.current} / {activePageInfo.total}
            </span>
            <button
              type="button"
              disabled={activePageInfo.current >= activePageInfo.total}
              onClick={() => (stage === 'editor' ? editorRef.current?.nextPage() : previewRef.current?.nextPage())}
              className="min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center text-[#D1D5DB] disabled:opacity-30"
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Mobile Bottom Sheet Backdrop & Drawer (only when tapped) */}
        {mobileSheetTab && (
          <>
            <div
              onClick={() => setMobileSheetTab(null)}
              className="fixed inset-0 z-40 bg-black/55"
            />
            <div className="fixed inset-x-0 bottom-[calc(58px+env(safe-area-inset-bottom))] z-50 bg-[#131816] border-t border-[#2E3B36] rounded-t-2xl max-h-[54vh] overflow-y-auto p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-[#232D29] pb-2.5">
                <span className="text-xs font-brand font-bold uppercase tracking-wider text-[#10B981]">
                  {mobileSheetTab === 'convert' && 'Convert Tools'}
                  {mobileSheetTab === 'edit' && (stage === 'editor' ? 'Editor Controls' : 'Edit & Redact Tools')}
                  {mobileSheetTab === 'pages' && 'Page Tools & View'}
                  {mobileSheetTab === 'export' && 'Export & File Actions'}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileSheetTab(null)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F9FAFB]"
                  aria-label="Close sheet"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {mobileSheetTab === 'convert' && (
                <div className="space-y-1.5">
                  {renderGroupTools(convertGroup, handleToolSwitch)}
                </div>
              )}

              {mobileSheetTab === 'edit' && (
                <div className="space-y-4">
                  {stage === 'editor' && (
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => { editorRef.current?.setActiveTool('select'); setMobileSheetTab(null); }}
                        className={`min-h-[44px] px-2 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1 ${
                          editorState.activeTool === 'select' ? 'bg-[#1C2421] border-[#10B981] text-[#10B981]' : 'bg-[#0B0E0D] border-[#232D29] text-[#D1D5DB]'
                        }`}
                      >
                        <MousePointer className="w-4 h-4" />
                        <span>Select</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => { editorRef.current?.setActiveTool('add-text'); setMobileSheetTab(null); }}
                        className={`min-h-[44px] px-2 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1 ${
                          editorState.activeTool === 'add-text' ? 'bg-[#10B981] border-[#10B981] text-[#050807]' : 'bg-[#0B0E0D] border-[#232D29] text-[#D1D5DB]'
                        }`}
                      >
                        <Type className="w-4 h-4" />
                        <span>Add Text</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => { setMobileSheetTab(null); editorRef.current?.openSignatureModal(); }}
                        className="min-h-[44px] px-2 rounded-xl border border-[#232D29] bg-[#0B0E0D] text-[#D1D5DB] text-xs font-bold flex flex-col items-center justify-center gap-1"
                      >
                        <PenTool className="w-4 h-4 text-[#10B981]" />
                        <span>Sign</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => { setMobileSheetTab(null); editorRef.current?.triggerImageUpload(); }}
                        className="min-h-[44px] px-2 rounded-xl border border-[#232D29] bg-[#0B0E0D] text-[#D1D5DB] text-xs font-bold flex flex-col items-center justify-center gap-1"
                      >
                        <ImageIcon className="w-4 h-4 text-[#10B981]" />
                        <span>Image</span>
                      </button>
                      <button
                        type="button"
                        disabled={!editorState.canUndo}
                        onClick={() => editorRef.current?.undo()}
                        className="min-h-[44px] px-2 rounded-xl border border-[#232D29] bg-[#0B0E0D] text-[#D1D5DB] disabled:opacity-30 text-xs font-bold flex flex-col items-center justify-center gap-1"
                      >
                        <Undo2 className="w-4 h-4" />
                        <span>Undo</span>
                      </button>
                      <button
                        type="button"
                        disabled={!editorState.canRedo}
                        onClick={() => editorRef.current?.redo()}
                        className="min-h-[44px] px-2 rounded-xl border border-[#232D29] bg-[#0B0E0D] text-[#D1D5DB] disabled:opacity-30 text-xs font-bold flex flex-col items-center justify-center gap-1"
                      >
                        <Redo2 className="w-4 h-4" />
                        <span>Redo</span>
                      </button>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {renderGroupTools(editGroup, handleToolSwitch)}
                  </div>
                </div>
              )}

              {mobileSheetTab === 'pages' && (
                <div className="space-y-4">
                  {(stage === 'editor' || (stage === 'download' && previewState.fileType === 'pdf')) && (
                    <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#0B0E0D] border border-[#232D29]">
                      <span className="text-xs font-bold text-[#D1D5DB]">Zoom</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => (stage === 'editor' ? editorRef.current?.zoomOut() : previewRef.current?.zoomOut())}
                          className="min-h-[40px] min-w-[40px] rounded-lg bg-[#1C2421] border border-[#232D29] flex items-center justify-center text-[#F9FAFB]"
                          aria-label="Zoom out"
                        >
                          <ZoomOut className="w-4 h-4" />
                        </button>
                        <span className="text-xs font-mono font-bold text-[#10B981] w-12 text-center">
                          {stage === 'editor' ? editorState.zoom : previewState.zoom}%
                        </span>
                        <button
                          type="button"
                          onClick={() => (stage === 'editor' ? editorRef.current?.zoomIn() : previewRef.current?.zoomIn())}
                          className="min-h-[40px] min-w-[40px] rounded-lg bg-[#1C2421] border border-[#232D29] flex items-center justify-center text-[#F9FAFB]"
                          aria-label="Zoom in"
                        >
                          <ZoomIn className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {renderGroupTools(pagesGroup, handleToolSwitch)}
                  </div>
                </div>
              )}

              {mobileSheetTab === 'export' && (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-[#0B0E0D] border border-[#232D29] flex items-center justify-between text-xs">
                    <span className="text-[#9CA3AF]">Active File</span>
                    <span className="font-mono font-semibold text-[#F9FAFB] truncate max-w-[200px]">{activeDocLabel}</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => { setMobileSheetTab(null); triggerUpload(); }}
                      className="min-h-[44px] px-3 rounded-xl bg-[#1C2421] border border-[#232D29] text-xs font-bold text-[#F9FAFB] flex items-center justify-center gap-1.5"
                    >
                      <Upload className="w-4 h-4 text-[#10B981]" />
                      <span>Upload New</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="min-h-[44px] px-3 rounded-xl bg-[#1C2421] border border-[#232D29] text-xs font-bold text-[#9CA3AF] flex items-center justify-center gap-1.5"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Reset</span>
                    </button>
                  </div>

                  {(stage === 'editor' || (stage === 'download' && downloadInfo)) && (
                    <EditableFileName
                      stem={customFileStem}
                      extension={stage === 'download' ? outputExt : '.pdf'}
                      onChange={setCustomFileStem}
                    />
                  )}

                  {stage === 'download' && downloadUrl && downloadInfo ? (
                    <a
                      href={downloadUrl}
                      download={resolvedDownloadFilename}
                      className="ui-interactive w-full min-h-[48px] rounded-xl bg-[#10B981] text-[#050807] text-sm font-black flex items-center justify-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      <span className="truncate">Download {resolvedDownloadFilename}</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={handlePrimaryExport}
                      className="ui-interactive w-full min-h-[48px] rounded-xl bg-[#10B981] text-[#050807] text-sm font-black flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                      <span>{getPrimaryActionLabel()}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* Fixed Bottom Navigation Dock (44px+ touch targets, safe-area aware) */}
        <nav className="fixed bottom-0 inset-x-0 z-50 bg-[#131816] border-t border-[#232D29] px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] grid grid-cols-4 gap-1">
          <button
            type="button"
            onClick={() => toggleSheetTab('convert')}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors duration-150 ${
              mobileSheetTab === 'convert' ? 'bg-[#1C2421] text-[#10B981]' : 'text-[#9CA3AF]'
            }`}
          >
            <ArrowLeftRight className="w-5 h-5" />
            <span>Convert</span>
          </button>

          <button
            type="button"
            onClick={() => toggleSheetTab('edit')}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors duration-150 ${
              mobileSheetTab === 'edit' ? 'bg-[#1C2421] text-[#10B981]' : 'text-[#9CA3AF]'
            }`}
          >
            <PenTool className="w-5 h-5" />
            <span>Edit</span>
          </button>

          <button
            type="button"
            onClick={() => toggleSheetTab('pages')}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors duration-150 ${
              mobileSheetTab === 'pages' ? 'bg-[#1C2421] text-[#10B981]' : 'text-[#9CA3AF]'
            }`}
          >
            <Layers className="w-5 h-5" />
            <span>Pages</span>
          </button>

          <button
            type="button"
            onClick={() => toggleSheetTab('export')}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors duration-150 ${
              mobileSheetTab === 'export' ? 'bg-[#1C2421] text-[#10B981]' : 'text-[#9CA3AF]'
            }`}
          >
            <Download className="w-5 h-5" />
            <span>Export</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
