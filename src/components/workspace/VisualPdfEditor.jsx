import React, { useState, useEffect, useRef, useCallback, useImperativeHandle, forwardRef } from 'react';
import {
  Type,
  PenTool,
  Image as ImageIcon,
  ChevronLeft,
  ChevronRight,
  X,
  Download,
  Eraser,
  Check,
  Loader2,
  Trash2,
  Move,
  Pipette,
  Bold,
  Italic,
  MousePointer,
  ZoomIn,
  ZoomOut,
  Undo2,
  Redo2,
  AlertCircle,
  RotateCcw,
  Minus,
  Plus,
} from 'lucide-react';
import { getPdfLayoutOnServer } from '../../services/serverApi.js';
import { loadPdfDocument } from '../../engines/pdfjsSetup.js';
import { resolveOutputFilename, splitFilename } from '../../utils/formatters.js';
import EditableFileName from '../common/EditableFileName.jsx';
import AdSlot from '../AdSlot.jsx';

const BASE_PDF_SCALE = 1.35;

const FONT_FAMILIES = [
  { name: 'Sans', fullName: 'Helvetica (Sans)', value: 'sans', legacy: 'Helvetica', css: 'Helvetica, Arial, sans-serif' },
  { name: 'Serif', fullName: 'Times Roman (Serif)', value: 'serif', legacy: 'TimesRoman', css: '"Times New Roman", Times, serif' },
  { name: 'Mono', fullName: 'Courier (Mono)', value: 'mono', legacy: 'Courier', css: '"Courier New", Courier, monospace' },
];

const TEXT_COLORS = [
  { name: 'Black', value: '#111827' },
  { name: 'Emerald', value: '#10B981' },
  { name: 'Crimson Red', value: '#DC2626' },
  { name: 'Royal Blue', value: '#1D4ED8' },
  { name: 'Slate', value: '#4B5563' },
];

const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72];

function normalizeFontFamily(rawName) {
  const n = (rawName || '').toLowerCase();
  if (n.includes('times') || n.includes('serif') || n.includes('georgia') || n.includes('roman')) {
    return 'serif';
  }
  if (n.includes('courier') || n.includes('mono') || n.includes('consolas')) {
    return 'mono';
  }
  return 'sans';
}

function getLegacyFontName(family) {
  const found = FONT_FAMILIES.find((f) => f.value === family || f.legacy === family);
  return found ? found.legacy : 'Helvetica';
}

function getFontCss(family) {
  const found = FONT_FAMILIES.find((f) => f.value === family || f.legacy === family);
  return found ? found.css : 'Helvetica, Arial, sans-serif';
}

function getPointerClientPoint(e) {
  if (e?.touches && e.touches.length > 0) {
    return { clientX: e.touches[0].clientX, clientY: e.touches[0].clientY };
  }
  if (e?.changedTouches && e.changedTouches.length > 0) {
    return { clientX: e.changedTouches[0].clientX, clientY: e.changedTouches[0].clientY };
  }
  if (typeof e?.clientX === 'number' && typeof e?.clientY === 'number') {
    return { clientX: e.clientX, clientY: e.clientY };
  }
  return null;
}

const InlineParagraphTextarea = ({
  el,
  width,
  minHeight,
  scaledFontSize,
  onChangeText,
  onEscape,
}) => {
  const textareaRef = useRef(null);

  const syncHeight = useCallback(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.max(minHeight, node.scrollHeight)}px`;
  }, [minHeight]);

  useEffect(() => {
    syncHeight();
  }, [el.text, scaledFontSize, el.fontFamily, el.isBold, el.isItalic, width, syncHeight]);

  useEffect(() => {
    const node = textareaRef.current;
    if (node) {
      node.focus();
      const len = node.value.length;
      node.setSelectionRange(len, len);
    }
  }, [el.id]);

  return (
    <textarea
      ref={textareaRef}
      value={el.text}
      rows={1}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onChange={(e) => {
        onChangeText(e.target.value);
        syncHeight();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onEscape();
        }
      }}
      style={{
        width: `${width}px`,
        minHeight: `${minHeight}px`,
        backgroundColor: el.bgColor || '#ffffff',
        color: el.color || '#111827',
        fontFamily: getFontCss(el.fontFamily || el.font),
        fontSize: `${scaledFontSize}px`,
        lineHeight: el.lineHeight || 1.25,
        fontWeight: el.isBold ? 'bold' : 'normal',
        fontStyle: el.isItalic ? 'italic' : 'normal',
      }}
      className="block border-none outline-none p-0 m-0 resize-none overflow-hidden cursor-text select-text"
      spellCheck={false}
    />
  );
};

const VisualPdfEditor = forwardRef(function VisualPdfEditor(
  {
    file,
    toolId = 'edit-pdf',
    onSave,
    onCancel,
    isProcessing,
    hideActionButtons = false,
    onStateChange,
    outputFileStem,
    onOutputFileStemChange,
  },
  ref
) {
  const isEditTextTool = toolId === 'edit-pdf';
  const [serverError, setServerError] = useState(null);
  const [statusMessage, setStatusMessage] = useState('Loading PDF workspace...');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoadingPage, setIsLoadingPage] = useState(true);
  const [isLoadingLayout, setIsLoadingLayout] = useState(false);

  const canvasRef = useRef(null);
  const canvasContainerRef = useRef(null);
  const scrollWrapperRef = useRef(null);
  const pdfDocRef = useRef(null);
  const renderTaskRef = useRef(null);
  const layoutCacheRef = useRef(new Map());
  const inFlightLayoutPagesRef = useRef(new Set());
  const autoFittedViewportRef = useRef(false);
  const [canvasDimensions, setCanvasDimensions] = useState({});

  const [elements, setElements] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [activeTool, setActiveTool] = useState('select');
  const [zoom, setZoom] = useState(100);
  const [renderedZoom, setRenderedZoom] = useState(100);

  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const lastTypingUndoAtRef = useRef(0);
  const lastTypingTargetRef = useRef(null);

  const [localFileState, setLocalFileState] = useState(() => ({
    sourceName: file?.name,
    stem: splitFilename(file?.name, '.pdf').stem,
  }));

  const derivedLocalStem =
    localFileState.sourceName === file?.name
      ? localFileState.stem
      : splitFilename(file?.name, '.pdf').stem;

  const effectiveFileStem = outputFileStem !== undefined ? outputFileStem : derivedLocalStem;
  const handleFileStemChange = useCallback(
    (nextStem) => {
      setLocalFileState({ sourceName: file?.name, stem: nextStem });
      if (onOutputFileStemChange) {
        onOutputFileStemChange(nextStem);
      }
    },
    [file?.name, onOutputFileStemChange]
  );

  useEffect(() => {
    if (zoom === renderedZoom) return undefined;
    const timer = setTimeout(() => {
      setRenderedZoom(zoom);
    }, 120);
    return () => clearTimeout(timer);
  }, [zoom, renderedZoom]);

  const effectiveScale = BASE_PDF_SCALE * (renderedZoom / 100);

  const pushToUndo = useCallback((prevElements) => {
    setUndoStack((stack) => [...stack.slice(-25), prevElements]);
    setRedoStack([]);
  }, []);

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((stack) => stack.slice(0, -1));
    setRedoStack((stack) => [...stack, elements]);
    setElements(previous);
    lastTypingTargetRef.current = null;

    const changed = previous.find((pEl) => {
      const curr = elements.find((e) => e.id === pEl.id);
      return (
        !curr ||
        curr.text !== pEl.text ||
        curr.isModified !== pEl.isModified ||
        curr.pdfFontSize !== pEl.pdfFontSize ||
        curr.fontFamily !== pEl.fontFamily ||
        curr.isBold !== pEl.isBold ||
        curr.isItalic !== pEl.isItalic ||
        curr.color !== pEl.color
      );
    });
    if (changed && changed.pageNumber && changed.pageNumber !== currentPage) {
      setCurrentPage(changed.pageNumber);
    }
  }, [undoStack, elements, currentPage]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((stack) => stack.slice(0, -1));
    setUndoStack((stack) => [...stack, elements]);
    setElements(next);
    lastTypingTargetRef.current = null;

    const changed = next.find((nEl) => {
      const curr = elements.find((e) => e.id === nEl.id);
      return (
        !curr ||
        curr.text !== nEl.text ||
        curr.isModified !== nEl.isModified ||
        curr.pdfFontSize !== nEl.pdfFontSize ||
        curr.fontFamily !== nEl.fontFamily ||
        curr.isBold !== nEl.isBold ||
        curr.isItalic !== nEl.isItalic ||
        curr.color !== nEl.color
      );
    });
    if (changed && changed.pageNumber && changed.pageNumber !== currentPage) {
      setCurrentPage(changed.pageNumber);
    }
  }, [redoStack, elements, currentPage]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      const isUndoKey = (e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z');
      const isRedoKey =
        ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'z' || e.key === 'Z'));

      if (isUndoKey && undoStack.length > 0) {
        e.preventDefault();
        handleUndo();
      } else if (isRedoKey && redoStack.length > 0) {
        e.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo, undoStack.length, redoStack.length]);

  const [dragItem, setDragItem] = useState(null);
  const dragOffsetRef = useRef({ x: 0, y: 0 });

  const [isSigModalOpen, setIsSigModalOpen] = useState(false);
  const [sigMode, setSigMode] = useState('draw');
  const [typedSigName, setTypedSigName] = useState('John Doe');
  const sigCanvasRef = useRef(null);
  const [isSigDrawing, setIsSigDrawing] = useState(false);
  const [hasDrawnSig, setHasDrawnSig] = useState(false);

  const imageInputRef = useRef(null);

  const loadDocumentAndLayout = useCallback(async () => {
    setIsLoadingPage(true);
    setIsLoadingLayout(false);
    setServerError(null);
    setElements([]);
    setSelectedId(null);
    setActiveTool('select');
    setCanvasDimensions({});
    setUndoStack([]);
    setRedoStack([]);
    layoutCacheRef.current.clear();
    inFlightLayoutPagesRef.current.clear();
    autoFittedViewportRef.current = false;
    lastTypingTargetRef.current = null;

    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
      } catch {
        // ignore cleanup error
      }
      renderTaskRef.current = null;
    }

    if (pdfDocRef.current) {
      try {
        pdfDocRef.current.destroy?.();
      } catch {
        // ignore cleanup error
      }
      pdfDocRef.current = null;
    }

    try {
      setStatusMessage('Rendering PDF page...');
      const buffer = await file.arrayBuffer();
      const pdfDoc = await loadPdfDocument(buffer);

      pdfDocRef.current = pdfDoc;
      const pageCount = pdfDoc.numPages || 1;
      setTotalPages(pageCount);
      setCurrentPage(1);

      // Fit wide PDFs cleanly inside narrow mobile viewports on initial load
      if (!autoFittedViewportRef.current && scrollWrapperRef.current) {
        autoFittedViewportRef.current = true;
        try {
          const firstPage = await pdfDoc.getPage(1);
          const unscaledVp = firstPage.getViewport({ scale: 1 });
          const availW = Math.max(260, scrollWrapperRef.current.clientWidth - 40);
          const defaultRenderedW = unscaledVp.width * BASE_PDF_SCALE;
          if (availW > 0 && defaultRenderedW > availW) {
            const fitZoom = Math.max(50, Math.min(100, Math.floor((availW / defaultRenderedW) * 100)));
            setZoom(fitZoom);
            setRenderedZoom(fitZoom);
          }
        } catch {
          // Keep 100% zoom fallback
        }
      }

      setIsLoadingPage(false);
    } catch (err) {
      console.error('Failed to load PDF workspace:', err);
      setServerError(err.message || 'Failed to load PDF document.');
      setIsLoadingPage(false);
    }
  }, [file]);

  // Fetch and cache /api/pdf-layout per page only when Edit Text mode is active
  useEffect(() => {
    if (!isEditTextTool || activeTool !== 'select' || !pdfDocRef.current || serverError || isLoadingPage) {
      return;
    }
    if (layoutCacheRef.current.has(currentPage) || inFlightLayoutPagesRef.current.has(currentPage)) {
      return;
    }

    let isCancelled = false;
    const targetPage = currentPage;
    inFlightLayoutPagesRef.current.add(targetPage);
    queueMicrotask(() => {
      if (!isCancelled) setIsLoadingLayout(true);
    });

    getPdfLayoutOnServer(file, targetPage, (msg) => {
      if (!isCancelled) setStatusMessage(msg);
    })
      .then((pageData) => {
        if (isCancelled) return;
        const blocks = pageData?.blocks || [];
        layoutCacheRef.current.set(targetPage, blocks);

        const mappedElements = blocks.map((block) => {
          const [x0, y0, x1, y1] = block.bbox || [0, 0, 100, 20];
          const family = normalizeFontFamily(block.font_family);
          const ptSize = Number(block.font_size) || 11;
          const color = block.color || '#111827';
          const bold = Boolean(block.bold);
          const italic = Boolean(block.italic);

          return {
            id: `para_${targetPage}_${block.id}`,
            type: 'existing-text',
            pageNumber: targetPage,
            originalText: block.text,
            text: block.text,
            isModified: false,
            pdfX: x0,
            pdfY: y0,
            pdfWidth: Math.max(20, x1 - x0),
            pdfHeight: Math.max(14, y1 - y0),
            orig_bbox: block.bbox,
            pdfFontSize: ptSize,
            originalFontSize: ptSize,
            fontSize: ptSize,
            fontFamily: family,
            originalFontFamily: family,
            font: getLegacyFontName(family),
            isBold: bold,
            originalBold: bold,
            isItalic: italic,
            originalItalic: italic,
            color,
            originalColor: color,
            bgColor: block.bg_color || '#ffffff',
            lineHeight: block.line_height || 1.25,
            styleModified: false,
          };
        });

        setElements((prev) => {
          if (prev.some((el) => el.pageNumber === targetPage && el.type === 'existing-text')) {
            return prev;
          }
          return [...prev, ...mappedElements];
        });
      })
      .catch((err) => {
        if (!isCancelled) {
          console.error(`Failed to extract layout for page ${targetPage}:`, err);
          setServerError(err.message || 'Precision server is unreachable.');
        }
      })
      .finally(() => {
        inFlightLayoutPagesRef.current.delete(targetPage);
        if (!isCancelled) setIsLoadingLayout(false);
      });

    return () => {
      isCancelled = true;
    };
  }, [file, currentPage, activeTool, isEditTextTool, serverError, isLoadingPage]);

  useEffect(() => {
    let isCancelled = false;
    queueMicrotask(() => {
      if (!isCancelled) {
        loadDocumentAndLayout();
      }
    });
    return () => {
      isCancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
      if (pdfDocRef.current) {
        try {
          pdfDocRef.current.destroy?.();
        } catch {
          // ignore
        }
        pdfDocRef.current = null;
      }
    };
  }, [loadDocumentAndLayout]);

  useEffect(() => {
    const pdfDoc = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!pdfDoc || !canvas || serverError) return;

    let isCancelled = false;

    const renderCurrentPage = async () => {
      try {
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {
            // ignore cancellation
          }
          renderTaskRef.current = null;
        }

        const page = await pdfDoc.getPage(currentPage);
        if (isCancelled) return;

        const viewport = page.getViewport({ scale: effectiveScale });
        const outputScale = Math.min(Math.max(window.devicePixelRatio || 1, 2), 3);
        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
        const task = page.render({ canvasContext: ctx, viewport, transform });
        renderTaskRef.current = task;
        await task.promise;
        renderTaskRef.current = null;

        if (!isCancelled) {
          setCanvasDimensions((prev) => ({
            ...prev,
            [currentPage]: {
              width: Math.floor(viewport.width),
              height: Math.floor(viewport.height),
            },
          }));
          setIsLoadingPage(false);
        }
      } catch (err) {
        if (err?.name !== 'RenderingCancelledException' && !isCancelled) {
          console.error('PDF.js render failed:', err);
          setIsLoadingPage(false);
        }
      }
    };

    renderCurrentPage();

    return () => {
      isCancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [currentPage, effectiveScale, totalPages, serverError, isLoadingPage]);

  const handlePointerDown = (e, item, forceDrag = false) => {
    e.stopPropagation();
    const wasSelected = selectedId === item.id;
    setSelectedId(item.id);
    if (!forceDrag && wasSelected && item.type === 'added-text' && e.target?.tagName === 'INPUT') {
      return;
    }

    const pt = getPointerClientPoint(e);
    if (!pt || !canvasContainerRef.current) return;

    const containerRect = canvasContainerRef.current.getBoundingClientRect();
    setDragItem(item);
    dragOffsetRef.current = {
      x: (pt.clientX - containerRect.left) - item.pdfX * effectiveScale,
      y: (pt.clientY - containerRect.top) - item.pdfY * effectiveScale,
    };
  };

  useEffect(() => {
    const handlePointerMove = (e) => {
      if (!dragItem || !canvasContainerRef.current) return;
      if (e.cancelable) {
        e.preventDefault();
      }
      const pt = getPointerClientPoint(e);
      if (!pt) return;

      const containerRect = canvasContainerRef.current.getBoundingClientRect();
      const itemW = dragItem.pdfWidth * effectiveScale;
      const itemH = dragItem.pdfHeight * effectiveScale;
      const maxX = Math.max(0, containerRect.width - itemW);
      const maxY = Math.max(0, containerRect.height - itemH);
      const newScreenX = Math.max(0, Math.min(maxX, (pt.clientX - containerRect.left) - dragOffsetRef.current.x));
      const newScreenY = Math.max(0, Math.min(maxY, (pt.clientY - containerRect.top) - dragOffsetRef.current.y));

      const nextPdfX = newScreenX / effectiveScale;
      const nextPdfY = newScreenY / effectiveScale;

      setElements((prev) =>
        prev.map((el) => (el.id === dragItem.id ? { ...el, pdfX: nextPdfX, pdfY: nextPdfY } : el))
      );
    };

    const handlePointerUp = () => {
      setDragItem(null);
    };

    if (dragItem) {
      window.addEventListener('mousemove', handlePointerMove);
      window.addEventListener('mouseup', handlePointerUp);
      window.addEventListener('touchmove', handlePointerMove, { passive: false });
      window.addEventListener('touchend', handlePointerUp);
      window.addEventListener('touchcancel', handlePointerUp);
    }

    return () => {
      window.removeEventListener('mousemove', handlePointerMove);
      window.removeEventListener('mouseup', handlePointerUp);
      window.removeEventListener('touchmove', handlePointerMove);
      window.removeEventListener('touchend', handlePointerUp);
      window.removeEventListener('touchcancel', handlePointerUp);
    };
  }, [dragItem, effectiveScale]);

  const handleAddTextAtPosition = useCallback((screenX, screenY) => {
    pushToUndo(elements);
    const ptSize = 12;
    const newElement = {
      id: `added_text_${Date.now()}`,
      type: 'added-text',
      pageNumber: currentPage,
      pdfX: Math.max(6, (screenX - 16) / effectiveScale),
      pdfY: Math.max(6, (screenY - 12) / effectiveScale),
      pdfWidth: 165,
      pdfHeight: 24,
      text: 'Type text here',
      fontFamily: 'sans',
      font: 'Helvetica',
      pdfFontSize: ptSize,
      fontSize: ptSize,
      isBold: false,
      isItalic: false,
      color: '#111827',
    };
    setElements((prev) => [...prev, newElement]);
    setSelectedId(newElement.id);
    setActiveTool('select');
  }, [currentPage, effectiveScale, elements, pushToUndo]);

  const handleCanvasClick = (e) => {
    if (!canvasContainerRef.current) return;
    const rect = canvasContainerRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    if (activeTool === 'add-text') {
      handleAddTextAtPosition(clickX, clickY);
    } else {
      setSelectedId(null);
      lastTypingTargetRef.current = null;
    }
  };

  const handleImageUpload = (e) => {
    const imgFile = e.target.files && e.target.files[0];
    if (!imgFile) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target.result;
      const img = new Image();
      img.onload = () => {
        const natW = img.naturalWidth || 120;
        const natH = img.naturalHeight || 82;
        const maxDim = 140;
        const ratio = Math.min(maxDim / natW, maxDim / natH, 1);
        const pdfW = Math.max(36, Math.round(natW * ratio));
        const pdfH = Math.max(24, Math.round(natH * ratio));

        pushToUndo(elements);
        const newElement = {
          id: `img_${Date.now()}`,
          type: 'image',
          pageNumber: currentPage,
          pdfX: 70,
          pdfY: 90,
          pdfWidth: pdfW,
          pdfHeight: pdfH,
          dataUrl,
        };
        setElements((prev) => [...prev, newElement]);
        setSelectedId(newElement.id);
      };
      img.onerror = () => {
        pushToUndo(elements);
        const newElement = {
          id: `img_${Date.now()}`,
          type: 'image',
          pageNumber: currentPage,
          pdfX: 70,
          pdfY: 90,
          pdfWidth: 120,
          pdfHeight: 82,
          dataUrl,
        };
        setElements((prev) => [...prev, newElement]);
        setSelectedId(newElement.id);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(imgFile);
    e.target.value = '';
  };

  const startSigDrawing = (e) => {
    const canvas = sigCanvasRef.current;
    const pt = getPointerClientPoint(e);
    if (!canvas || !pt) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    const x = (pt.clientX - rect.left) * scaleX;
    const y = (pt.clientY - rect.top) * scaleY;
    ctx.beginPath();
    ctx.moveTo(x, y);
    setIsSigDrawing(true);
  };

  const drawSig = (e) => {
    if (!isSigDrawing) return;
    const canvas = sigCanvasRef.current;
    const pt = getPointerClientPoint(e);
    if (!canvas || !pt) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    const x = (pt.clientX - rect.left) * scaleX;
    const y = (pt.clientY - rect.top) * scaleY;
    ctx.lineTo(x, y);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    setHasDrawnSig(true);
  };

  const stopSigDrawing = () => {
    setIsSigDrawing(false);
  };

  const clearSigCanvas = () => {
    const canvas = sigCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setHasDrawnSig(false);
    }
  };

  const handleInsertSignature = () => {
    let sigDataUrl = null;

    if (sigMode === 'draw') {
      const canvas = sigCanvasRef.current;
      if (!canvas || !hasDrawnSig) return;
      sigDataUrl = canvas.toDataURL('image/png');
    } else {
      if (!typedSigName.trim()) return;
      const offscreen = document.createElement('canvas');
      offscreen.width = 500;
      offscreen.height = 160;
      const ctx = offscreen.getContext('2d');
      ctx.font = 'italic 52px "Brush Script MT", "Caveat", cursive, sans-serif';
      ctx.fillStyle = '#111827';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(typedSigName.trim(), 250, 80);
      sigDataUrl = offscreen.toDataURL('image/png');
    }

    if (sigDataUrl) {
      pushToUndo(elements);
      const newElement = {
        id: `sig_${Date.now()}`,
        type: 'signature',
        pageNumber: currentPage,
        pdfX: 90,
        pdfY: 110,
        pdfWidth: 135,
        pdfHeight: 52,
        dataUrl: sigDataUrl,
      };
      setElements((prev) => [...prev, newElement]);
      setSelectedId(newElement.id);
      setIsSigModalOpen(false);
      clearSigCanvas();
    }
  };

  const handleDeleteElement = useCallback((id) => {
    pushToUndo(elements);
    setElements((prev) =>
      prev.map((el) => {
        if (el.id === id) {
          if (el.type === 'existing-text') {
            return { ...el, text: '', isModified: true };
          }
          return null;
        }
        return el;
      }).filter(Boolean)
    );
    if (selectedId === id) setSelectedId(null);
  }, [elements, pushToUndo, selectedId]);

  const handleResetParagraph = useCallback((id) => {
    pushToUndo(elements);
    lastTypingTargetRef.current = null;
    setElements((prev) =>
      prev.map((el) => {
        if (el.id !== id) return el;
        if (el.type === 'existing-text') {
          return {
            ...el,
            text: el.originalText,
            fontFamily: el.originalFontFamily,
            font: getLegacyFontName(el.originalFontFamily),
            pdfFontSize: el.originalFontSize,
            fontSize: el.originalFontSize,
            isBold: el.originalBold,
            isItalic: el.originalItalic,
            color: el.originalColor,
            isModified: false,
            styleModified: false,
          };
        }
        return el;
      })
    );
    setSelectedId(null);
  }, [elements, pushToUndo]);

  const updateElementById = useCallback((id, updates, { coalesceTyping = false } = {}) => {
    const now = Date.now();
    const shouldPushUndo = !coalesceTyping ||
      lastTypingTargetRef.current !== id ||
      now - lastTypingUndoAtRef.current > 700;

    if (shouldPushUndo) {
      pushToUndo(elements);
      if (coalesceTyping) {
        lastTypingTargetRef.current = id;
        lastTypingUndoAtRef.current = now;
      } else {
        lastTypingTargetRef.current = null;
      }
    } else if (coalesceTyping) {
      lastTypingUndoAtRef.current = now;
    }

    setElements((prev) =>
      prev.map((el) => {
        if (el.id !== id) return el;
        const next = { ...el, ...updates };
        if (updates.fontFamily !== undefined) {
          next.font = getLegacyFontName(updates.fontFamily);
        } else if (updates.font !== undefined) {
          next.fontFamily = normalizeFontFamily(updates.font);
        }
        if (updates.pdfFontSize !== undefined) {
          next.fontSize = updates.pdfFontSize;
          if (el.type === 'added-text') {
            next.pdfHeight = Math.max(24, Math.ceil(Number(updates.pdfFontSize) * 1.45));
          }
        } else if (updates.fontSize !== undefined) {
          next.pdfFontSize = updates.fontSize;
          if (el.type === 'added-text') {
            next.pdfHeight = Math.max(24, Math.ceil(Number(updates.fontSize) * 1.45));
          }
        }

        if (el.type === 'existing-text') {
          next.styleModified =
            next.fontFamily !== el.originalFontFamily ||
            next.pdfFontSize !== el.originalFontSize ||
            next.isBold !== el.originalBold ||
            next.isItalic !== el.originalItalic ||
            next.color !== el.originalColor;
          next.isModified = next.text !== el.originalText || next.styleModified;
        } else {
          next.isModified = true;
        }
        return next;
      })
    );
  }, [elements, pushToUndo]);

  const updateSelectedElement = useCallback((updates, opts) => {
    if (!selectedId) return;
    updateElementById(selectedId, updates, opts);
  }, [selectedId, updateElementById]);

  const selectedElement = elements.find((el) => el.id === selectedId) || null;
  const currentPageElements = elements.filter((el) => el.pageNumber === currentPage);

  const handleSaveDocument = useCallback(() => {
    const scaledElements = elements.map((el) => ({
      ...el,
      screenX: el.pdfX * effectiveScale,
      screenY: el.pdfY * effectiveScale,
      elementWidth: el.pdfWidth * effectiveScale,
      elementHeight: el.pdfHeight * effectiveScale,
    }));
    onSave({
      elements: scaledElements,
      canvasDimensionsByPage: canvasDimensions,
      outputFilename: resolveOutputFilename(effectiveFileStem, '.pdf'),
    });
  }, [onSave, elements, canvasDimensions, effectiveScale, effectiveFileStem]);

  useImperativeHandle(ref, () => ({
    save: handleSaveDocument,
    undo: handleUndo,
    redo: handleRedo,
    setActiveTool,
    openSignatureModal: () => setIsSigModalOpen(true),
    triggerImageUpload: () => imageInputRef.current && imageInputRef.current.click(),
    zoomIn: () => setZoom((z) => Math.min(200, z + 15)),
    zoomOut: () => setZoom((z) => Math.max(50, z - 15)),
    resetZoom: () => setZoom(100),
    prevPage: () => setCurrentPage((p) => Math.max(1, p - 1)),
    nextPage: () => setCurrentPage((p) => Math.min(totalPages, p + 1)),
    setPage: (p) => setCurrentPage(Math.max(1, Math.min(totalPages, p))),
    updateSelectedElement,
    deleteSelectedElement: () => selectedId && handleDeleteElement(selectedId),
  }), [handleSaveDocument, handleUndo, handleRedo, totalPages, updateSelectedElement, handleDeleteElement, selectedId]);

  useEffect(() => {
    if (onStateChange) {
      onStateChange({
        currentPage,
        totalPages,
        zoom,
        activeTool,
        canUndo: undoStack.length > 0,
        canRedo: redoStack.length > 0,
        selectedElement,
      });
    }
  }, [onStateChange, currentPage, totalPages, zoom, activeTool, undoStack.length, redoStack.length, selectedElement]);

  return (
    <div className="w-full flex flex-col items-center space-y-4">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleImageUpload}
        className="hidden"
      />

      {/* Pill Tool Chips Toolbar (Desktop & Mobile) */}
      <div className="w-full max-w-5xl bg-[var(--s)] border border-[var(--line)] rounded-[18px] p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center flex-wrap gap-1.5">
            <div className="flex items-center gap-1 border-r border-[var(--line)] pr-2 mr-0.5">
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                className="h-9 w-9 rounded-[99px] bg-[var(--s2)] border border-[var(--line)] hover:border-[var(--acc)] text-[var(--mu)] hover:text-[var(--tx)] flex items-center justify-center disabled:opacity-25 disabled:pointer-events-none cursor-pointer transition-colors duration-150"
                title="Undo (Ctrl+Z)"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                className="h-9 w-9 rounded-[99px] bg-[var(--s2)] border border-[var(--line)] hover:border-[var(--acc)] text-[var(--mu)] hover:text-[var(--tx)] flex items-center justify-center disabled:opacity-25 disabled:pointer-events-none cursor-pointer transition-colors duration-150"
                title="Redo (Ctrl+Y)"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setActiveTool('select')}
              className={`h-9 px-3.5 rounded-[99px] border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors duration-150 cursor-pointer ${
                activeTool === 'select'
                  ? 'bg-[var(--text-primary)] text-[var(--bg-primary)] border-[var(--text-primary)]'
                  : 'bg-[var(--s2)] border-[var(--line)] text-[var(--mu)] hover:text-[var(--tx)]'
              }`}
            >
              <MousePointer className="w-3.5 h-3.5" />
              <span>Edit Text</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTool(activeTool === 'add-text' ? 'select' : 'add-text')}
              className={`h-9 px-3.5 rounded-[99px] border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors duration-150 cursor-pointer ${
                activeTool === 'add-text'
                  ? 'bg-[var(--acc)] text-[var(--ink)] border-[var(--acc)]'
                  : 'bg-[var(--s2)] border-[var(--line)] text-[var(--mu)] hover:text-[var(--tx)]'
              }`}
            >
              <Type className="w-3.5 h-3.5" />
              <span>{activeTool === 'add-text' ? 'Tap Canvas' : 'Add Text'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsSigModalOpen(true)}
              className="h-9 px-3.5 rounded-[99px] bg-[var(--s2)] border border-[var(--line)] hover:border-[var(--acc)] text-xs font-semibold text-[var(--mu)] hover:text-[var(--tx)] inline-flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
            >
              <PenTool className="w-3.5 h-3.5 text-[var(--acc)]" />
              <span>Signature</span>
            </button>

            <button
              type="button"
              onClick={() => imageInputRef.current && imageInputRef.current.click()}
              className="h-9 px-3.5 rounded-[99px] bg-[var(--s2)] border border-[var(--line)] hover:border-[var(--acc)] text-xs font-semibold text-[var(--mu)] hover:text-[var(--tx)] inline-flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5 text-[var(--acc)]" />
              <span>Image</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 text-xs font-mono font-semibold text-[var(--tx)] px-2 py-1 bg-[var(--bg)] border border-[var(--line)] rounded-[99px]">
              <button
                type="button"
                disabled={zoom <= 50}
                onClick={() => setZoom((z) => Math.max(50, z - 15))}
                className="p-1 rounded-full hover:bg-[var(--s2)] text-[var(--mu)] hover:text-[var(--tx)] disabled:opacity-30 cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(100)}
                className="text-[11px] px-1 hover:text-[var(--acc)] cursor-pointer"
                title="Reset zoom"
              >
                {zoom}%
              </button>
              <button
                type="button"
                disabled={zoom >= 200}
                onClick={() => setZoom((z) => Math.min(200, z + 15))}
                className="p-1 rounded-full hover:bg-[var(--s2)] text-[var(--mu)] hover:text-[var(--tx)] disabled:opacity-30 cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1 text-xs font-mono font-semibold text-[var(--tx)] px-2.5 py-1 bg-[var(--bg)] border border-[var(--line)] rounded-[99px]">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="p-0.5 rounded-full hover:bg-[var(--s2)] text-[var(--mu)] hover:text-[var(--tx)] disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                  title="Previous page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span>
                  {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="p-0.5 rounded-full hover:bg-[var(--s2)] text-[var(--mu)] hover:text-[var(--tx)] disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                  title="Next page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Desktop Formatting Bar for Added Text */}
        {selectedElement && selectedElement.type === 'added-text' && (
          <div className="pt-2.5 border-t border-[var(--line)] flex flex-wrap items-center gap-2.5 bg-[var(--bg)] p-2.5 rounded-[14px]">
            <span className="text-xs font-semibold text-[var(--tx)] flex items-center gap-1.5 shrink-0">
              <Type className="w-3.5 h-3.5 text-[var(--acc)]" />
              Format:
            </span>

            <select
              value={selectedElement.fontFamily || 'sans'}
              onChange={(e) => updateSelectedElement({ fontFamily: e.target.value })}
              className="h-8 px-2.5 rounded-[10px] border border-[var(--line)] text-xs bg-[var(--s)] text-[var(--tx)] font-medium focus:outline-none focus:border-[var(--acc)] cursor-pointer"
            >
              {FONT_FAMILIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.fullName}
                </option>
              ))}
            </select>

            <select
              value={Math.round(selectedElement.pdfFontSize || 12)}
              onChange={(e) => updateSelectedElement({ pdfFontSize: Number(e.target.value) })}
              className="h-8 px-2.5 rounded-[10px] border border-[var(--line)] text-xs bg-[var(--s)] text-[var(--tx)] font-medium focus:outline-none focus:border-[var(--acc)] cursor-pointer"
            >
              {FONT_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}pt
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 pl-2 border-l border-[var(--line)]">
              <button
                type="button"
                onClick={() => updateSelectedElement({ isBold: !selectedElement.isBold })}
                className={`p-1.5 rounded-[10px] border transition-colors duration-150 cursor-pointer ${
                  selectedElement.isBold
                    ? 'bg-[var(--acc)] text-[var(--ink)] border-[var(--acc)]'
                    : 'bg-[var(--s)] border-[var(--line)] text-[var(--mu)] hover:text-[var(--tx)]'
                }`}
                title="Bold"
              >
                <Bold className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => updateSelectedElement({ isItalic: !selectedElement.isItalic })}
                className={`p-1.5 rounded-[10px] border transition-colors duration-150 cursor-pointer ${
                  selectedElement.isItalic
                    ? 'bg-[var(--acc)] text-[var(--ink)] border-[var(--acc)]'
                    : 'bg-[var(--s)] border-[var(--line)] text-[var(--mu)] hover:text-[var(--tx)]'
                }`}
                title="Italic"
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 pl-2 border-l border-[var(--line)]">
              {TEXT_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => updateSelectedElement({ color: c.value })}
                  className={`w-5 h-5 rounded-full border transition-transform duration-150 cursor-pointer ${
                    selectedElement.color === c.value ? 'scale-110 ring-2 ring-[var(--acc)]' : 'border-[var(--line)]'
                  }`}
                  style={{ backgroundColor: c.value }}
                  title={c.name}
                />
              ))}

              <label
                className="relative flex items-center justify-center w-5 h-5 rounded-full border border-[var(--line)] bg-[var(--s)] cursor-pointer overflow-hidden"
                title="Custom Color"
              >
                <input
                  type="color"
                  value={selectedElement.color || '#111827'}
                  onChange={(e) => updateSelectedElement({ color: e.target.value })}
                  className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                />
                <Pipette className="w-3 h-3 text-[var(--mu)]" />
              </label>
            </div>

            <button
              type="button"
              onClick={() => handleDeleteElement(selectedElement.id)}
              className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-[var(--acc)] hover:text-[var(--acc2)] px-2 py-1 rounded-[10px] cursor-pointer"
              title="Remove added text"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove</span>
            </button>
          </div>
        )}
      </div>

      {/* Mobile Tap-to-Edit Inline Formatting Pill */}
      {selectedElement && (selectedElement.type === 'existing-text' || selectedElement.type === 'added-text') && (
        <div className="md:hidden w-full bg-[var(--s)] border border-[var(--line)] rounded-[14px] p-2 flex items-center justify-between gap-2 overflow-x-auto">
          <div className="flex items-center gap-1.5 shrink-0">
            <select
              value={selectedElement.fontFamily || 'sans'}
              onChange={(e) => updateSelectedElement({ fontFamily: e.target.value })}
              className="min-h-[38px] px-2 rounded-[10px] border border-[var(--line)] text-xs bg-[var(--bg)] text-[var(--tx)]"
            >
              {FONT_FAMILIES.map((f) => (
                <option key={f.value} value={f.value}>{f.name}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => updateSelectedElement({ pdfFontSize: Math.max(6, Math.round((selectedElement.pdfFontSize || 11) - 1)) })}
              className="min-h-[38px] min-w-[34px] rounded-[10px] border border-[var(--line)] bg-[var(--bg)] text-[var(--tx)] flex items-center justify-center"
              aria-label="Decrease font size"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="text-xs font-mono text-[var(--tx)] px-1">
              {Math.round(selectedElement.pdfFontSize || 11)}pt
            </span>
            <button
              type="button"
              onClick={() => updateSelectedElement({ pdfFontSize: Math.min(72, Math.round((selectedElement.pdfFontSize || 11) + 1)) })}
              className="min-h-[38px] min-w-[34px] rounded-[10px] border border-[var(--line)] bg-[var(--bg)] text-[var(--tx)] flex items-center justify-center"
              aria-label="Increase font size"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => updateSelectedElement({ isBold: !selectedElement.isBold })}
              className={`min-h-[38px] min-w-[38px] rounded-[10px] border flex items-center justify-center ${
                selectedElement.isBold ? 'bg-[var(--acc)] text-[var(--ink)] border-[var(--acc)]' : 'bg-[var(--bg)] border-[var(--line)] text-[var(--mu)]'
              }`}
              aria-label="Bold"
            >
              <Bold className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => updateSelectedElement({ isItalic: !selectedElement.isItalic })}
              className={`min-h-[38px] min-w-[38px] rounded-[10px] border flex items-center justify-center ${
                selectedElement.isItalic ? 'bg-[var(--acc)] text-[var(--ink)] border-[var(--acc)]' : 'bg-[var(--bg)] border-[var(--line)] text-[var(--mu)]'
              }`}
              aria-label="Italic"
            >
              <Italic className="w-4 h-4" />
            </button>
            <label
              className="relative min-h-[38px] min-w-[38px] rounded-[10px] border border-[var(--line)] bg-[var(--bg)] flex items-center justify-center cursor-pointer overflow-hidden"
              title="Text Color"
            >
              <span
                className="w-4 h-4 rounded-full border border-[var(--line)]"
                style={{ backgroundColor: selectedElement.color || '#111827' }}
              />
              <input
                type="color"
                value={selectedElement.color || '#111827'}
                onChange={(e) => updateSelectedElement({ color: e.target.value })}
                className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                aria-label="Text Color"
              />
            </label>
          </div>
          {selectedElement.type === 'existing-text' ? (
            <button
              type="button"
              onClick={() => handleResetParagraph(selectedElement.id)}
              className="min-h-[38px] px-2.5 rounded-[10px] bg-[var(--s2)] text-[var(--tx)] text-xs font-semibold flex items-center gap-1 shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleDeleteElement(selectedElement.id)}
              className="min-h-[38px] px-2.5 rounded-[10px] bg-[var(--s2)] text-[var(--acc)] text-xs font-semibold flex items-center gap-1 shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          )}
        </div>
      )}

      {/* Interactive PDF.js Canvas Workspace with neutral canvas backdrop */}
      <div
        ref={scrollWrapperRef}
        className="w-full max-w-5xl flex overflow-auto touch-pan-x touch-pan-y overscroll-contain p-5 sm:p-10 bg-[var(--canvas-backdrop)] rounded-[18px] border border-[var(--border-subtle)] min-h-[420px] sm:min-h-[540px]"
      >
        <div className="relative mx-auto my-auto" style={{ width: 'fit-content' }}>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[10px] bg-[#E8E2D6] -rotate-[1.1deg] border border-[#D4CEC2]"
          />
          <div
            ref={canvasContainerRef}
            onClick={handleCanvasClick}
            className={`relative bg-[#FAF8F5] shadow-md rounded-[8px] border border-[#D8D2C6] select-none ${
              activeTool === 'add-text' ? 'cursor-crosshair' : 'cursor-default'
            }`}
            style={{ width: 'fit-content' }}
          >
            {serverError && (
              <div className="absolute inset-0 bg-[var(--bg)]/95 z-30 flex flex-col items-center justify-center p-6 text-center space-y-3 rounded-[8px]">
                <div className="w-12 h-12 rounded-[14px] bg-[var(--s2)] border border-[var(--line)] flex items-center justify-center text-[var(--acc)]">
                  <AlertCircle className="w-6 h-6" />
                </div>
                <h3 className="font-display text-base font-bold text-[var(--tx)]">Server Reconnecting</h3>
                <p className="text-xs text-[var(--mu)] max-w-md">{serverError}</p>
                <button
                  type="button"
                  onClick={loadDocumentAndLayout}
                  className="min-h-[44px] mt-2 px-5 py-2.5 rounded-[14px] bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] font-bold text-xs transition-colors duration-150 cursor-pointer"
                >
                  Retry Connection
                </button>
              </div>
            )}

            {isLoadingPage && !serverError && (
              <div className="absolute inset-0 bg-[var(--bg)]/85 z-20 flex flex-col items-center justify-center text-xs text-[var(--mu)] space-y-2 rounded-[8px]">
                <Loader2 className="w-7 h-7 animate-spin text-[var(--acc)]" />
                <span className="font-semibold text-[var(--tx)] px-4 text-center">{statusMessage || 'Loading document...'}</span>
              </div>
            )}

            {isLoadingLayout && !isLoadingPage && !serverError && (
              <div className="absolute top-3 right-3 z-30 flex items-center gap-1.5 px-2.5 py-1 rounded-[99px] bg-[var(--s)] border border-[var(--line)] text-[11px] font-semibold text-[var(--acc)] pointer-events-none">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Detecting text...</span>
              </div>
            )}

            <canvas ref={canvasRef} className="block rounded-[8px]" />

          {currentPageElements.map((el) => {
            const isSelected = selectedId === el.id;
            const left = el.pdfX * effectiveScale;
            const top = el.pdfY * effectiveScale;
            const width = el.pdfWidth * effectiveScale;
            const minHeight = el.pdfHeight * effectiveScale;
            const scaledFontSize = (el.pdfFontSize || 11) * effectiveScale;

            if (el.type === 'existing-text') {
              const isEditMode = activeTool === 'select';
              const isEditing = isSelected && isEditMode;
              const hasBeenModified = el.isModified;
              const placeToolbarBelow = top < 54;
              const pageW = canvasDimensions[currentPage]?.width || 800;
              const alignToolbarRight = left > pageW * 0.48;

              return (
                <div
                  key={el.id}
                  onClick={(e) => {
                    if (!isEditMode) return;
                    e.stopPropagation();
                    setSelectedId(el.id);
                  }}
                  style={{
                    position: 'absolute',
                    left: `${left}px`,
                    top: `${top}px`,
                    width: `${width}px`,
                    minHeight: `${minHeight}px`,
                    zIndex: isEditing ? 45 : (hasBeenModified ? 25 : 15),
                    pointerEvents: isEditMode ? 'auto' : 'none',
                  }}
                  className={`group ${
                    isEditing
                      ? 'ring-2 ring-[var(--acc)] rounded-[2px]'
                      : hasBeenModified
                        ? 'hover:outline hover:outline-1 hover:outline-dashed hover:outline-[var(--acc)] cursor-text rounded-[2px]'
                        : isEditMode
                          ? 'hover:outline hover:outline-1 hover:outline-dashed hover:outline-[var(--acc)] cursor-text rounded-[2px]'
                          : ''
                  }`}
                >
                  {/* Floating Formatting Bar directly above active paragraph */}
                  {isEditing && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      style={{
                        position: 'absolute',
                        ...(alignToolbarRight ? { right: 0 } : { left: 0 }),
                        ...(placeToolbarBelow
                          ? { top: 'calc(100% + 8px)' }
                          : { bottom: 'calc(100% + 8px)' }),
                        maxWidth: 'calc(100vw - 32px)',
                        zIndex: 60,
                      }}
                      className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-[14px] bg-[var(--s)] border border-[var(--line)] shadow-xl text-[var(--tx)]"
                    >
                      <select
                        value={el.fontFamily || 'sans'}
                        onChange={(e) => updateElementById(el.id, { fontFamily: e.target.value })}
                        className="h-7 px-2 rounded-[8px] border border-[var(--line)] bg-[var(--bg)] text-[11px] font-semibold text-[var(--tx)] focus:outline-none focus:border-[var(--acc)] cursor-pointer"
                        title="Font family"
                      >
                        {FONT_FAMILIES.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.name}
                          </option>
                        ))}
                      </select>

                      <div className="flex items-center gap-0.5 border-l border-[var(--line)] pl-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateElementById(el.id, {
                              pdfFontSize: Math.max(6, Math.round(((el.pdfFontSize || 11) - 1) * 10) / 10),
                            })
                          }
                          className="h-7 w-6 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] hover:border-[var(--acc)] text-[var(--tx)] flex items-center justify-center cursor-pointer"
                          title="Decrease font size"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="font-mono text-[11px] font-bold px-1.5 text-[var(--tx)] min-w-[36px] text-center">
                          {Math.round(el.pdfFontSize || 11)}pt
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateElementById(el.id, {
                              pdfFontSize: Math.min(72, Math.round(((el.pdfFontSize || 11) + 1) * 10) / 10),
                            })
                          }
                          className="h-7 w-6 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] hover:border-[var(--acc)] text-[var(--tx)] flex items-center justify-center cursor-pointer"
                          title="Increase font size"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1 border-l border-[var(--line)] pl-1.5">
                        <button
                          type="button"
                          onClick={() => updateElementById(el.id, { isBold: !el.isBold })}
                          className={`h-7 w-7 rounded-[8px] border flex items-center justify-center cursor-pointer transition-colors ${
                            el.isBold
                              ? 'bg-[var(--acc)] text-[var(--ink)] border-[var(--acc)]'
                              : 'bg-[var(--bg)] border-[var(--line)] text-[var(--mu)] hover:text-[var(--tx)]'
                          }`}
                          title="Bold"
                        >
                          <Bold className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateElementById(el.id, { isItalic: !el.isItalic })}
                          className={`h-7 w-7 rounded-[8px] border flex items-center justify-center cursor-pointer transition-colors ${
                            el.isItalic
                              ? 'bg-[var(--acc)] text-[var(--ink)] border-[var(--acc)]'
                              : 'bg-[var(--bg)] border-[var(--line)] text-[var(--mu)] hover:text-[var(--tx)]'
                          }`}
                          title="Italic"
                        >
                          <Italic className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <label
                        className="relative h-7 w-7 rounded-[8px] border border-[var(--line)] bg-[var(--bg)] flex items-center justify-center cursor-pointer overflow-hidden ml-0.5"
                        title="Text Color"
                      >
                        <span
                          className="w-4 h-4 rounded-full border border-[var(--line)]"
                          style={{ backgroundColor: el.color || '#111827' }}
                        />
                        <input
                          type="color"
                          value={el.color || '#111827'}
                          onChange={(e) => updateElementById(el.id, { color: e.target.value })}
                          className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                        />
                      </label>

                      <div className="flex items-center gap-1 border-l border-[var(--line)] pl-1.5">
                        <button
                          type="button"
                          onClick={() => handleResetParagraph(el.id)}
                          className="h-7 px-2 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] hover:border-[var(--acc)] text-[var(--mu)] hover:text-[var(--tx)] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          title="Reset paragraph to original and cancel"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reset</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedId(null)}
                          className="h-7 w-7 rounded-[8px] bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] flex items-center justify-center cursor-pointer"
                          title="Finish editing paragraph"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {isEditing ? (
                    <InlineParagraphTextarea
                      el={el}
                      width={width}
                      minHeight={minHeight}
                      scaledFontSize={scaledFontSize}
                      onChangeText={(nextText) =>
                        updateElementById(el.id, { text: nextText }, { coalesceTyping: true })
                      }
                      onEscape={() => setSelectedId(null)}
                    />
                  ) : hasBeenModified ? (
                    <div
                      style={{
                        width: `${width}px`,
                        minHeight: `${minHeight}px`,
                        backgroundColor: el.bgColor || '#ffffff',
                        color: el.color || '#111827',
                        fontFamily: getFontCss(el.fontFamily || el.font),
                        fontSize: `${scaledFontSize}px`,
                        lineHeight: el.lineHeight || 1.25,
                        fontWeight: el.isBold ? 'bold' : 'normal',
                        fontStyle: el.isItalic ? 'italic' : 'normal',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                      }}
                      className="cursor-text"
                    >
                      {el.text}
                    </div>
                  ) : null}
                </div>
              );
            }

            return (
              <div
                key={el.id}
                onMouseDown={(e) => handlePointerDown(e, el)}
                onTouchStart={(e) => handlePointerDown(e, el)}
                style={{
                  position: 'absolute',
                  left: `${left}px`,
                  top: `${top}px`,
                  width: `${width}px`,
                  height: `${minHeight}px`,
                  cursor: 'move',
                  zIndex: isSelected ? 40 : 20,
                }}
                className={`group flex items-center justify-center touch-none ${
                  isSelected ? 'ring-2 ring-[var(--acc)] bg-[var(--acc)]/10 rounded-xs' : 'hover:ring-1 hover:ring-[var(--acc)]/50 rounded-xs'
                }`}
              >
                {isSelected && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteElement(el.id);
                    }}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                    }}
                    onTouchStart={(e) => {
                      e.stopPropagation();
                    }}
                    className="absolute -top-3 -right-3 w-7 h-7 rounded-full bg-[var(--acc)] text-[var(--ink)] flex items-center justify-center hover:bg-[var(--acc2)] transition-colors duration-150 z-50 cursor-pointer"
                    title="Remove item"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {isSelected && (
                  <div
                    onMouseDown={(e) => handlePointerDown(e, el, true)}
                    onTouchStart={(e) => handlePointerDown(e, el, true)}
                    className="absolute -top-3 -left-3 w-6 h-6 rounded-full bg-[var(--s)] border border-[var(--line)] text-[var(--acc)] flex items-center justify-center cursor-move"
                    title="Drag to move"
                  >
                    <Move className="w-3 h-3" />
                  </div>
                )}

                {el.type === 'added-text' && (
                  <input
                    type="text"
                    value={el.text}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateElementById(el.id, { text: e.target.value }, { coalesceTyping: true })}
                    style={{
                      fontFamily: getFontCss(el.fontFamily || el.font),
                      fontSize: `${scaledFontSize}px`,
                      fontWeight: el.isBold ? 'bold' : 'normal',
                      fontStyle: el.isItalic ? 'italic' : 'normal',
                      color: el.color || '#111827',
                    }}
                    className="w-full h-full bg-transparent border-none outline-none px-1.5 font-medium cursor-text"
                  />
                )}

                {el.type === 'signature' && (
                  <img
                    src={el.dataUrl}
                    alt="Signature"
                    className="w-full h-full object-contain pointer-events-none select-none"
                  />
                )}

                {el.type === 'image' && (
                  <img
                    src={el.dataUrl}
                    alt="Uploaded Stamp"
                    className="w-full h-full object-contain pointer-events-none select-none"
                  />
                )}
              </div>
            );
          })}
          </div>
        </div>
      </div>

      {/* Bottom Bar: Engine Note + Filename + Download Button */}
      <div className="w-full max-w-5xl rounded-[18px] bg-[var(--s)] border border-[var(--line)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-[var(--mu)]">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--acc)] motion-safe:animate-pulse shrink-0" />
          <span>
            {isEditTextTool
              ? 'Processed on DOOM Precision Engine'
              : 'Processed on your device'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 ml-auto max-w-full">
          <EditableFileName
            stem={effectiveFileStem}
            extension=".pdf"
            onChange={handleFileStemChange}
            compact
            inputWidthClass="w-28 sm:w-40"
          />

          {onCancel && (
            <button
              type="button"
              disabled={isProcessing}
              onClick={onCancel}
              className="h-9 px-3 rounded-[14px] text-xs font-semibold text-[var(--mu)] hover:text-[var(--tx)] bg-[var(--s2)] border border-[var(--line)] transition-colors duration-150 cursor-pointer"
            >
              Start over
            </button>
          )}

          {!hideActionButtons && (
            <button
              type="button"
              disabled={isProcessing}
              onClick={handleSaveDocument}
              className="h-10 px-5 rounded-[14px] font-display font-bold text-xs sm:text-sm bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer active:scale-[0.97]"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Download</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      <AdSlot slotKey="editor_bottom" className="max-w-5xl" />

      {/* Signature Creation Modal */}
      {isSigModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[var(--s)] rounded-[18px] border border-[var(--line)] p-5 sm:p-7 space-y-5">
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3.5">
              <h3 className="font-display text-base sm:text-lg font-bold text-[var(--tx)]">Create Signature</h3>
              <button
                type="button"
                onClick={() => setIsSigModalOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-[var(--mu)] hover:text-[var(--tx)] hover:bg-[var(--s2)] cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[var(--bg)] rounded-[14px] border border-[var(--line)]">
              <button
                type="button"
                onClick={() => setSigMode('draw')}
                className={`min-h-[40px] py-2 text-xs font-semibold rounded-[10px] transition-colors duration-150 cursor-pointer ${
                  sigMode === 'draw' ? 'bg-[var(--acc)] text-[var(--ink)]' : 'text-[var(--mu)] hover:text-[var(--tx)]'
                }`}
              >
                Draw Signature
              </button>
              <button
                type="button"
                onClick={() => setSigMode('type')}
                className={`min-h-[40px] py-2 text-xs font-semibold rounded-[10px] transition-colors duration-150 cursor-pointer ${
                  sigMode === 'type' ? 'bg-[var(--acc)] text-[var(--ink)]' : 'text-[var(--mu)] hover:text-[var(--tx)]'
                }`}
              >
                Type Signature
              </button>
            </div>

            {sigMode === 'draw' ? (
              <div className="space-y-2">
                <div className="relative border-[1.5px] border-dashed border-[var(--line)] rounded-[14px] bg-[#FAF8F5] h-44 overflow-hidden touch-none">
                  <canvas
                    ref={sigCanvasRef}
                    width={480}
                    height={176}
                    onMouseDown={startSigDrawing}
                    onMouseMove={drawSig}
                    onMouseUp={stopSigDrawing}
                    onMouseLeave={stopSigDrawing}
                    onTouchStart={startSigDrawing}
                    onTouchMove={drawSig}
                    onTouchEnd={stopSigDrawing}
                    className="w-full h-full block cursor-crosshair"
                  />
                  {!hasDrawnSig && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none text-xs text-gray-500">
                      Sign here using mouse, stylus, or touch
                    </div>
                  )}
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={clearSigCanvas}
                    className="min-h-[40px] px-2 text-xs font-semibold text-[var(--mu)] hover:text-[var(--acc)] flex items-center gap-1 cursor-pointer"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>Clear Pad</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--mu)] block mb-1.5">
                    Your Full Name
                  </label>
                  <input
                    type="text"
                    value={typedSigName}
                    onChange={(e) => setTypedSigName(e.target.value)}
                    placeholder="e.g. Jane Doe"
                    className="w-full h-11 px-3.5 rounded-[14px] border border-[var(--line)] text-sm bg-[var(--bg)] text-[var(--tx)] focus:outline-none focus:border-[var(--acc)]"
                  />
                </div>

                <div className="p-6 rounded-[14px] bg-[#FAF8F5] border border-[var(--line)] flex items-center justify-center min-h-[110px]">
                  <span className="font-serif italic text-3xl text-gray-900 tracking-wide font-normal">
                    {typedSigName || 'Signature Preview'}
                  </span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[var(--line)]">
              <button
                type="button"
                onClick={() => setIsSigModalOpen(false)}
                className="min-h-[44px] px-4 py-2.5 rounded-[14px] text-xs font-semibold text-[var(--mu)] hover:bg-[var(--s2)] hover:text-[var(--tx)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleInsertSignature}
                className="min-h-[44px] px-5 py-2.5 rounded-[14px] font-display font-bold text-xs bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Insert Signature</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export default VisualPdfEditor;
