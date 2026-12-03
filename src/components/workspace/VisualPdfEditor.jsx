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
  AlertCircle
} from 'lucide-react';
import { inspectPdfOnServer } from '../../services/serverApi.js';

const FONT_FAMILIES = [
  { name: 'Helvetica (Sans)', value: 'Helvetica', css: 'Helvetica, Arial, sans-serif' },
  { name: 'Times Roman (Serif)', value: 'TimesRoman', css: '"Times New Roman", Times, serif' },
  { name: 'Courier (Mono)', value: 'Courier', css: '"Courier New", Courier, monospace' },
];

const TEXT_COLORS = [
  { name: 'Black', value: '#111827' },
  { name: 'Emerald', value: '#10B981' },
  { name: 'Crimson Red', value: '#DC2626' },
  { name: 'Royal Blue', value: '#1D4ED8' },
  { name: 'Slate', value: '#4B5563' },
];

const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72];

function mapFontFamily(rawName) {
  const n = (rawName || '').toLowerCase();
  if (n.includes('times') || n.includes('serif') || n.includes('georgia') || n.includes('roman')) {
    return 'TimesRoman';
  }
  if (n.includes('courier') || n.includes('mono') || n.includes('consolas')) {
    return 'Courier';
  }
  return 'Helvetica';
}

const VisualPdfEditor = forwardRef(function VisualPdfEditor(
  { file, onSave, onCancel, isProcessing, hideActionButtons = false, onStateChange },
  ref
) {
  const [serverPages, setServerPages] = useState([]);
  const [serverError, setServerError] = useState(null);
  const [statusMessage, setStatusMessage] = useState('Connecting to precision backend...');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoadingPage, setIsLoadingPage] = useState(true);

  const docDefaultFont = 'Helvetica';
  const docDefaultSize = 16;

  const canvasRef = useRef(null);
  const canvasContainerRef = useRef(null);
  const [canvasDimensions, setCanvasDimensions] = useState({});

  const [elements, setElements] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [activeTool, setActiveTool] = useState('select');
  const [zoom, setZoom] = useState(100);

  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const extractedPagesRef = useRef(new Set());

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

    const changed = previous.find((pEl) => {
      const curr = elements.find((e) => e.id === pEl.id);
      return !curr || curr.text !== pEl.text || curr.isModified !== pEl.isModified;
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

    const changed = next.find((nEl) => {
      const curr = elements.find((e) => e.id === nEl.id);
      return !curr || curr.text !== nEl.text || curr.isModified !== nEl.isModified;
    });
    if (changed && changed.pageNumber && changed.pageNumber !== currentPage) {
      setCurrentPage(changed.pageNumber);
    }
  }, [redoStack, elements, currentPage]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea') return;

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        handleUndo();
      } else if (
        ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'z' || e.key === 'Z'))
      ) {
        e.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  const [dragItem, setDragItem] = useState(null);
  const dragOffsetRef = useRef({ x: 0, y: 0 });

  const [isSigModalOpen, setIsSigModalOpen] = useState(false);
  const [sigMode, setSigMode] = useState('draw');
  const [typedSigName, setTypedSigName] = useState('John Doe');
  const sigCanvasRef = useRef(null);
  const [isSigDrawing, setIsSigDrawing] = useState(false);
  const [hasDrawnSig, setHasDrawnSig] = useState(false);

  const imageInputRef = useRef(null);

  const loadDocumentFromServer = useCallback(async () => {
    setIsLoadingPage(true);
    setServerError(null);
    extractedPagesRef.current.clear();
    setElements([]);
    setUndoStack([]);
    setRedoStack([]);

    try {
      const pages = await inspectPdfOnServer(file, (msg) => setStatusMessage(msg));
      if (!pages || pages.length === 0) {
        throw new Error('Inspection generated zero pages from this document.');
      }
      setServerPages(pages);
      setTotalPages(pages.length);
      setCurrentPage(1);
      setIsLoadingPage(false);
    } catch (err) {
      console.error('Failed to inspect PDF on precision server:', err);
      setServerError(err.message || 'Precision server is unreachable.');
      setIsLoadingPage(false);
    }
  }, [file]);

  useEffect(() => {
    let isCancelled = false;
    queueMicrotask(() => {
      if (!isCancelled) {
        loadDocumentFromServer();
      }
    });
    return () => {
      isCancelled = true;
    };
  }, [loadDocumentFromServer]);

  useEffect(() => {
    if (!serverPages || serverPages.length === 0) return;
    const pageData = serverPages[currentPage - 1];
    if (!pageData) return;

    let isCancelled = false;
    queueMicrotask(() => {
      if (!isCancelled) setIsLoadingPage(true);
    });

    const img = new Image();
    img.onload = () => {
      if (isCancelled) return;
      const targetCanvas = canvasRef.current;
      if (targetCanvas) {
        targetCanvas.width = img.naturalWidth || Math.round(pageData.width * 2);
        targetCanvas.height = img.naturalHeight || Math.round(pageData.height * 2);
        const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
        ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
        ctx.drawImage(img, 0, 0);

        setCanvasDimensions((prev) => ({
          ...prev,
          [currentPage]: {
            width: targetCanvas.width,
            height: targetCanvas.height,
          },
        }));

        if (extractedPagesRef.current.has(currentPage)) {
          setIsLoadingPage(false);
          return;
        }

        const samplePerimeterBgColor = (boxX, boxY, boxW, boxH) => {
          try {
            const pad = 3;
            const cw = targetCanvas.width;
            const ch = targetCanvas.height;

            const perimeterPoints = [
              [boxX - pad, boxY - pad],
              [boxX + boxW / 2, boxY - pad],
              [boxX + boxW + pad, boxY - pad],
              [boxX + boxW + pad, boxY + boxH / 2],
              [boxX + boxW + pad, boxY + boxH + pad],
              [boxX + boxW / 2, boxY + boxH + pad],
              [boxX - pad, boxY + boxH + pad],
              [boxX - pad, boxY + boxH / 2],
            ];

            const rVals = [];
            const gVals = [];
            const bVals = [];

            for (const [pxRaw, pyRaw] of perimeterPoints) {
              const px = Math.min(cw - 1, Math.max(0, Math.floor(pxRaw)));
              const py = Math.min(ch - 1, Math.max(0, Math.floor(pyRaw)));
              const pixel = ctx.getImageData(px, py, 1, 1).data;
              if (pixel[3] > 20) {
                rVals.push(pixel[0]);
                gVals.push(pixel[1]);
                bVals.push(pixel[2]);
              }
            }

            if (rVals.length === 0) return '#ffffff';

            const median = (arr) => {
              const sorted = [...arr].sort((a, b) => a - b);
              const mid = Math.floor(sorted.length / 2);
              return sorted.length % 2 !== 0 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
            };

            const medR = median(rVals);
            const medG = median(gVals);
            const medB = median(bVals);

            return `#${((1 << 24) + (medR << 16) + (medG << 8) + medB).toString(16).slice(1)}`;
          } catch {
            return '#ffffff';
          }
        };

        const scale = targetCanvas.width / (pageData.width || 1);

        const extractedElements = (pageData.spans || []).map((span) => {
          const [x0, y0, x1, y1] = span.bbox;
          const screenX = x0 * scale;
          const screenY = y0 * scale;
          const elementWidth = Math.max(16, (x1 - x0) * scale);
          const elementHeight = Math.max(14, (y1 - y0) * scale);
          const bgColor = samplePerimeterBgColor(screenX, screenY, elementWidth, elementHeight);

          return {
            id: `server_${currentPage}_${span.id}`,
            type: 'existing-text',
            pageNumber: currentPage,
            originalText: span.text,
            text: span.text,
            isModified: false,
            screenX,
            screenY,
            elementWidth,
            elementHeight,
            pdfX: x0,
            pdfY: y0,
            pdfWidth: x1 - x0,
            pdfHeight: y1 - y0,
            orig_bbox: span.bbox,
            fontSize: span.size ? Math.round(span.size * scale) : 16,
            font: mapFontFamily(span.font),
            isBold: Boolean(span.flags & 2 || span.flags & 16),
            isItalic: Boolean(span.flags & 1),
            color: span.color || '#111827',
            bgColor,
          };
        });

        extractedPagesRef.current.add(currentPage);
        setElements((prev) => [...prev, ...extractedElements]);
        setIsLoadingPage(false);
      }
    };
    img.onerror = () => {
      if (!isCancelled) setIsLoadingPage(false);
    };
    img.src = pageData.preview;

    return () => {
      isCancelled = true;
      img.onload = null;
      img.onerror = null;
    };
  }, [currentPage, serverPages]);

  const handlePointerDown = (e, item) => {
    e.stopPropagation();
    setSelectedId(item.id);
    setDragItem(item);

    const clientX = e.clientX || (e.touches && e.touches[0].clientX);
    const clientY = e.clientY || (e.touches && e.touches[0].clientY);

    dragOffsetRef.current = {
      x: clientX - item.screenX,
      y: clientY - item.screenY,
    };
  };

  useEffect(() => {
    const handlePointerMove = (e) => {
      if (!dragItem || !canvasContainerRef.current) return;
      const clientX = e.clientX || (e.touches && e.touches[0].clientX);
      const clientY = e.clientY || (e.touches && e.touches[0].clientY);

      const containerRect = canvasContainerRef.current.getBoundingClientRect();
      const newX = Math.max(0, Math.min(containerRect.width - dragItem.elementWidth, clientX - dragOffsetRef.current.x));
      const newY = Math.max(0, Math.min(containerRect.height - dragItem.elementHeight, clientY - dragOffsetRef.current.y));

      setElements((prev) =>
        prev.map((el) => (el.id === dragItem.id ? { ...el, screenX: newX, screenY: newY } : el))
      );
    };

    const handlePointerUp = () => {
      setDragItem(null);
    };

    if (dragItem) {
      window.addEventListener('mousemove', handlePointerMove);
      window.addEventListener('mouseup', handlePointerUp);
      window.addEventListener('touchmove', handlePointerMove, { passive: true });
      window.addEventListener('touchend', handlePointerUp);
    }

    return () => {
      window.removeEventListener('mousemove', handlePointerMove);
      window.removeEventListener('mouseup', handlePointerUp);
      window.removeEventListener('touchmove', handlePointerMove);
      window.removeEventListener('touchend', handlePointerUp);
    };
  }, [dragItem]);

  const handleAddTextAtPosition = useCallback((screenX, screenY) => {
    pushToUndo(elements);
    const newElement = {
      id: `added_text_${Date.now()}`,
      type: 'added-text',
      pageNumber: currentPage,
      screenX: Math.max(10, screenX - 20),
      screenY: Math.max(10, screenY - 14),
      elementWidth: 220,
      elementHeight: Math.max(28, (docDefaultSize * 1.5) * 1.3),
      text: 'Type text here',
      font: docDefaultFont || 'Helvetica',
      fontSize: docDefaultSize || 16,
      isBold: false,
      isItalic: false,
      color: '#111827',
    };
    setElements((prev) => [...prev, newElement]);
    setSelectedId(newElement.id);
    setActiveTool('select');
  }, [currentPage, docDefaultFont, docDefaultSize, elements, pushToUndo]);

  const handleCanvasClick = (e) => {
    if (!canvasContainerRef.current) return;
    const rect = canvasContainerRef.current.getBoundingClientRect();
    const scaleX = canvasContainerRef.current.offsetWidth / (rect.width || 1);
    const scaleY = canvasContainerRef.current.offsetHeight / (rect.height || 1);
    const clickX = (e.clientX - rect.left) * scaleX;
    const clickY = (e.clientY - rect.top) * scaleY;

    if (activeTool === 'add-text') {
      handleAddTextAtPosition(clickX, clickY);
    } else {
      setSelectedId(null);
    }
  };

  const handleImageUpload = (e) => {
    const imgFile = e.target.files && e.target.files[0];
    if (!imgFile) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target.result;
      const newElement = {
        id: `img_${Date.now()}`,
        type: 'image',
        pageNumber: currentPage,
        screenX: 100,
        screenY: 120,
        elementWidth: 160,
        elementHeight: 110,
        dataUrl,
      };
      setElements((prev) => [...prev, newElement]);
      setSelectedId(newElement.id);
    };
    reader.readAsDataURL(imgFile);
    e.target.value = '';
  };

  const startSigDrawing = (e) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
    const y = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;
    ctx.beginPath();
    ctx.moveTo(x, y);
    setIsSigDrawing(true);
  };

  const drawSig = (e) => {
    if (!isSigDrawing) return;
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
    const y = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;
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
      const newElement = {
        id: `sig_${Date.now()}`,
        type: 'signature',
        pageNumber: currentPage,
        screenX: 120,
        screenY: 150,
        elementWidth: 180,
        elementHeight: 70,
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

  const updateSelectedElement = useCallback((updates) => {
    if (!selectedId) return;
    pushToUndo(elements);
    setElements((prev) =>
      prev.map((el) => {
        if (el.id === selectedId) {
          const isTextChange = updates.text !== undefined && updates.text !== el.originalText;
          return {
            ...el,
            ...updates,
            isModified: el.type === 'existing-text'
              ? (el.isModified || isTextChange || Boolean(updates.font || updates.fontSize || updates.isBold || updates.isItalic || updates.color))
              : true,
          };
        }
        return el;
      })
    );
  }, [selectedId, elements, pushToUndo]);

  const selectedElement = elements.find((el) => el.id === selectedId) || null;
  const currentPageElements = elements.filter((el) => el.pageNumber === currentPage);

  const handleSaveDocument = useCallback(() => {
    onSave({
      elements,
      canvasDimensionsByPage: canvasDimensions,
    });
  }, [onSave, elements, canvasDimensions]);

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

  const getFontCss = (fontValue) => {
    const f = FONT_FAMILIES.find((item) => item.value === fontValue);
    return f ? f.css : 'Helvetica, Arial, sans-serif';
  };

  return (
    <div className="w-full flex flex-col items-center space-y-4">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleImageUpload}
        className="hidden"
      />

      {/* Desktop Action & Formatting Toolbar (hidden on mobile; mobile uses dedicated bottom sheet) */}
      <div className="hidden md:block w-full max-w-5xl bg-[#131816] border border-[#232D29] rounded-xl p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center flex-wrap gap-2">
            <div className="flex items-center gap-1 border-r border-[#232D29] pr-2">
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                className="h-9 w-9 rounded-lg bg-[#0B0E0D] border border-[#232D29] hover:border-[#10B981] text-[#9CA3AF] hover:text-[#10B981] flex items-center justify-center disabled:opacity-25 disabled:pointer-events-none cursor-pointer transition-colors duration-150"
                title="Undo (Ctrl+Z)"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                className="h-9 w-9 rounded-lg bg-[#0B0E0D] border border-[#232D29] hover:border-[#10B981] text-[#9CA3AF] hover:text-[#10B981] flex items-center justify-center disabled:opacity-25 disabled:pointer-events-none cursor-pointer transition-colors duration-150"
                title="Redo (Ctrl+Y)"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setActiveTool('select')}
              className={`h-9 px-3 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-colors duration-150 cursor-pointer ${
                activeTool === 'select'
                  ? 'bg-[#1C2421] text-[#10B981] border-[#10B981]'
                  : 'bg-[#0B0E0D] border-[#232D29] text-[#9CA3AF] hover:text-[#F9FAFB] hover:border-[#10B981]'
              }`}
            >
              <MousePointer className="w-3.5 h-3.5" />
              <span>Edit / Select</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTool(activeTool === 'add-text' ? 'select' : 'add-text')}
              className={`h-9 px-3 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-colors duration-150 cursor-pointer ${
                activeTool === 'add-text'
                  ? 'bg-[#10B981] text-[#050807] border-[#10B981]'
                  : 'bg-[#0B0E0D] border-[#232D29] text-[#D1D5DB] hover:border-[#10B981] hover:text-[#10B981]'
              }`}
            >
              <Type className="w-3.5 h-3.5" />
              <span>{activeTool === 'add-text' ? 'Click Canvas' : 'Add Text'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsSigModalOpen(true)}
              className="h-9 px-3 rounded-lg bg-[#0B0E0D] border border-[#232D29] hover:border-[#10B981] hover:text-[#10B981] text-xs font-bold text-[#D1D5DB] flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
            >
              <PenTool className="w-3.5 h-3.5 text-[#10B981]" />
              <span>Signature</span>
            </button>

            <button
              type="button"
              onClick={() => imageInputRef.current && imageInputRef.current.click()}
              className="h-9 px-3 rounded-lg bg-[#0B0E0D] border border-[#232D29] hover:border-[#10B981] hover:text-[#10B981] text-xs font-bold text-[#D1D5DB] flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5 text-[#10B981]" />
              <span>Image</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 text-xs font-bold text-[#D1D5DB] px-2 py-1 bg-[#0B0E0D] border border-[#232D29] rounded-lg">
              <button
                type="button"
                disabled={zoom <= 50}
                onClick={() => setZoom((z) => Math.max(50, z - 15))}
                className="p-1 rounded hover:bg-[#1C2421] text-[#9CA3AF] hover:text-[#10B981] disabled:opacity-30 cursor-pointer transition-colors duration-150"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(100)}
                className="font-mono text-[11px] px-1 hover:text-[#10B981] cursor-pointer"
                title="Reset zoom to 100%"
              >
                {zoom}%
              </button>
              <button
                type="button"
                disabled={zoom >= 200}
                onClick={() => setZoom((z) => Math.min(200, z + 15))}
                className="p-1 rounded hover:bg-[#1C2421] text-[#9CA3AF] hover:text-[#10B981] disabled:opacity-30 cursor-pointer transition-colors duration-150"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#D1D5DB] px-2.5 py-1 bg-[#0B0E0D] border border-[#232D29] rounded-lg">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="p-1 rounded hover:bg-[#1C2421] text-[#9CA3AF] hover:text-[#F9FAFB] disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                  title="Previous page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-mono">
                  {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="p-1 rounded hover:bg-[#1C2421] text-[#9CA3AF] hover:text-[#F9FAFB] disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                  title="Next page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {!hideActionButtons && onCancel && (
              <button
                type="button"
                disabled={isProcessing}
                onClick={onCancel}
                className="h-9 px-3 rounded-lg text-xs font-bold text-[#9CA3AF] hover:text-[#F9FAFB] hover:bg-[#1C2421] transition-colors duration-150 cursor-pointer"
              >
                Cancel
              </button>
            )}

            {!hideActionButtons && (
              <button
                type="button"
                disabled={isProcessing}
                onClick={handleSaveDocument}
                className="ui-interactive h-9 px-4 rounded-lg font-bold text-xs bg-[#10B981] hover:bg-[#059669] text-[#050807] flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    <span>Save PDF</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Live Text Formatting Bar */}
        {selectedElement && (selectedElement.type === 'existing-text' || selectedElement.type === 'added-text') && (
          <div className="pt-2.5 border-t border-[#232D29] flex flex-wrap items-center gap-2.5 bg-[#0B0E0D] p-2.5 rounded-lg">
            <span className="text-xs font-bold text-[#F9FAFB] flex items-center gap-1.5 shrink-0">
              <Type className="w-3.5 h-3.5 text-[#10B981]" />
              {selectedElement.type === 'existing-text' ? 'Edit Text:' : 'Format:'}
            </span>

            <select
              value={selectedElement.font || 'Helvetica'}
              onChange={(e) => updateSelectedElement({ font: e.target.value })}
              className="h-8 px-2.5 rounded-lg border border-[#232D29] text-xs bg-[#131816] text-[#F9FAFB] font-medium focus:outline-none focus:border-[#10B981] cursor-pointer"
            >
              {FONT_FAMILIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.name}
                </option>
              ))}
            </select>

            <select
              value={selectedElement.fontSize || 16}
              onChange={(e) => updateSelectedElement({ fontSize: Number(e.target.value) })}
              className="h-8 px-2.5 rounded-lg border border-[#232D29] text-xs bg-[#131816] text-[#F9FAFB] font-medium focus:outline-none focus:border-[#10B981] cursor-pointer"
            >
              {FONT_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}px
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 pl-2 border-l border-[#232D29]">
              <button
                type="button"
                onClick={() => updateSelectedElement({ isBold: !selectedElement.isBold })}
                className={`p-1.5 rounded-lg border transition-colors duration-150 cursor-pointer ${
                  selectedElement.isBold
                    ? 'bg-[#10B981] text-[#050807] border-[#10B981]'
                    : 'bg-[#131816] border-[#232D29] text-[#9CA3AF] hover:text-[#F9FAFB]'
                }`}
                title="Bold"
              >
                <Bold className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => updateSelectedElement({ isItalic: !selectedElement.isItalic })}
                className={`p-1.5 rounded-lg border transition-colors duration-150 cursor-pointer ${
                  selectedElement.isItalic
                    ? 'bg-[#10B981] text-[#050807] border-[#10B981]'
                    : 'bg-[#131816] border-[#232D29] text-[#9CA3AF] hover:text-[#F9FAFB]'
                }`}
                title="Italic"
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 pl-2 border-l border-[#232D29]">
              {TEXT_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => updateSelectedElement({ color: c.value })}
                  className={`w-5 h-5 rounded-full border transition-transform duration-150 cursor-pointer ${
                    selectedElement.color === c.value ? 'scale-110 ring-2 ring-[#10B981]' : 'border-[#232D29]'
                  }`}
                  style={{ backgroundColor: c.value }}
                  title={c.name}
                />
              ))}

              <label
                className="relative flex items-center justify-center w-5 h-5 rounded-full border border-[#232D29] bg-[#131816] cursor-pointer overflow-hidden"
                title="Custom Color"
              >
                <input
                  type="color"
                  value={selectedElement.color || '#111827'}
                  onChange={(e) => updateSelectedElement({ color: e.target.value })}
                  className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                />
                <Pipette className="w-3 h-3 text-[#9CA3AF]" />
              </label>
            </div>

            <button
              type="button"
              onClick={() => handleDeleteElement(selectedElement.id)}
              className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-red-400 hover:text-red-300 px-2 py-1 rounded-lg hover:bg-red-950/30 transition-colors duration-150 cursor-pointer"
              title="Delete or erase text"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{selectedElement.type === 'existing-text' ? 'Erase' : 'Remove'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Mobile Tap-to-Edit Inline Formatting Pill (only when a text span is selected on mobile) */}
      {selectedElement && (selectedElement.type === 'existing-text' || selectedElement.type === 'added-text') && (
        <div className="md:hidden w-full bg-[#131816] border border-[#232D29] rounded-xl p-2 flex items-center justify-between gap-2 overflow-x-auto">
          <div className="flex items-center gap-1.5 shrink-0">
            <select
              value={selectedElement.fontSize || 16}
              onChange={(e) => updateSelectedElement({ fontSize: Number(e.target.value) })}
              className="min-h-[38px] px-2 rounded-lg border border-[#232D29] text-xs bg-[#0B0E0D] text-[#F9FAFB]"
            >
              {FONT_SIZES.map((size) => (
                <option key={size} value={size}>{size}px</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => updateSelectedElement({ isBold: !selectedElement.isBold })}
              className={`min-h-[38px] min-w-[38px] rounded-lg border flex items-center justify-center ${
                selectedElement.isBold ? 'bg-[#10B981] text-[#050807] border-[#10B981]' : 'bg-[#0B0E0D] border-[#232D29] text-[#9CA3AF]'
              }`}
              aria-label="Bold"
            >
              <Bold className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => updateSelectedElement({ isItalic: !selectedElement.isItalic })}
              className={`min-h-[38px] min-w-[38px] rounded-lg border flex items-center justify-center ${
                selectedElement.isItalic ? 'bg-[#10B981] text-[#050807] border-[#10B981]' : 'bg-[#0B0E0D] border-[#232D29] text-[#9CA3AF]'
              }`}
              aria-label="Italic"
            >
              <Italic className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => handleDeleteElement(selectedElement.id)}
            className="min-h-[38px] px-2.5 rounded-lg bg-red-950/40 text-red-300 text-xs font-bold flex items-center gap-1 shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{selectedElement.type === 'existing-text' ? 'Erase' : 'Delete'}</span>
          </button>
        </div>
      )}

      {/* Interactive PDF Canvas Workspace */}
      <div className="w-full flex justify-center overflow-auto touch-pan-x touch-pan-y overscroll-contain p-2 sm:p-5 bg-[#0B0E0D] rounded-2xl border border-[#232D29] min-h-[420px] sm:min-h-[540px]">
        <div
          ref={canvasContainerRef}
          onClick={handleCanvasClick}
          className={`relative bg-white shadow-sm rounded-lg border border-[#232D29] overflow-hidden select-none origin-top ${
            activeTool === 'add-text' ? 'cursor-crosshair' : 'cursor-default'
          }`}
          style={{ width: 'fit-content', transform: `scale(${zoom / 100})` }}
        >
          {serverError && (
            <div className="absolute inset-0 bg-[#0B0E0D]/95 z-30 flex flex-col items-center justify-center p-6 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center justify-center text-red-400">
                <AlertCircle className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-[#F9FAFB]">Precision Server Offline</h3>
              <p className="text-xs text-[#9CA3AF] max-w-md">{serverError}</p>
              <button
                type="button"
                onClick={loadDocumentFromServer}
                className="min-h-[44px] mt-2 px-5 py-2.5 rounded-xl bg-[#10B981] hover:bg-[#059669] text-[#050807] font-bold text-xs transition-colors duration-150 cursor-pointer"
              >
                Retry Connection
              </button>
            </div>
          )}

          {isLoadingPage && !serverError && (
            <div className="absolute inset-0 bg-[#0B0E0D]/85 z-20 flex flex-col items-center justify-center text-xs text-[#9CA3AF] space-y-2">
              <Loader2 className="w-7 h-7 animate-spin text-[#10B981]" />
              <span className="font-semibold text-[#F9FAFB] px-4 text-center">{statusMessage || 'Loading document...'}</span>
            </div>
          )}

          <canvas ref={canvasRef} className="w-full block max-w-full h-auto" />

          {currentPageElements.map((el) => {
            const isSelected = selectedId === el.id;

            if (el.type === 'existing-text') {
              const isEditing = isSelected;
              const hasBeenModified = el.isModified;

              return (
                <div
                  key={el.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(el.id);
                  }}
                  style={{
                    position: 'absolute',
                    left: `${el.screenX}px`,
                    top: `${el.screenY}px`,
                    width: `${el.elementWidth}px`,
                    height: `${el.elementHeight}px`,
                    zIndex: isEditing ? 35 : (hasBeenModified ? 25 : 15),
                  }}
                  className={`group ${
                    isEditing
                      ? 'ring-2 ring-[#10B981] bg-white rounded-xs'
                      : hasBeenModified
                        ? 'rounded-xs'
                        : 'hover:outline hover:outline-1 hover:outline-[#10B981] cursor-text rounded-xs'
                  }`}
                >
                  {isEditing ? (
                    <input
                      type="text"
                      autoFocus
                      value={el.text}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateSelectedElement({ text: e.target.value })}
                      style={{
                        backgroundColor: el.bgColor || '#ffffff',
                        color: el.color || '#111827',
                        fontFamily: getFontCss(el.font),
                        fontSize: `${Math.round((el.fontSize || 12) * 1.5)}px`,
                        fontWeight: el.isBold ? 'bold' : 'normal',
                        fontStyle: el.isItalic ? 'italic' : 'normal',
                      }}
                      className="w-full h-full border-none outline-none px-1 font-medium cursor-text"
                    />
                  ) : hasBeenModified ? (
                    <div
                      style={{
                        backgroundColor: el.bgColor || '#ffffff',
                        color: el.color || '#111827',
                        fontFamily: getFontCss(el.font),
                        fontSize: `${Math.round((el.fontSize || 12) * 1.5)}px`,
                        fontWeight: el.isBold ? 'bold' : 'normal',
                        fontStyle: el.isItalic ? 'italic' : 'normal',
                      }}
                      className="w-full h-full flex items-center px-1 font-medium truncate cursor-text"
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
                  left: `${el.screenX}px`,
                  top: `${el.screenY}px`,
                  width: `${el.elementWidth}px`,
                  height: `${el.elementHeight}px`,
                  cursor: 'move',
                  zIndex: isSelected ? 40 : 20,
                }}
                className={`group flex items-center justify-center ${
                  isSelected ? 'ring-2 ring-[#10B981] bg-emerald-500/10 rounded-xs' : 'hover:ring-1 hover:ring-emerald-400/50 rounded-xs'
                }`}
              >
                {isSelected && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      handleDeleteElement(el.id);
                    }}
                    className="absolute -top-3 -right-3 w-7 h-7 rounded-full bg-[#10B981] text-[#050807] flex items-center justify-center hover:bg-red-600 hover:text-white transition-colors duration-150 z-50 cursor-pointer"
                    title="Remove item"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {isSelected && (
                  <div className="absolute -top-3 -left-3 w-6 h-6 rounded-full bg-[#131816] border border-[#232D29] text-[#10B981] flex items-center justify-center">
                    <Move className="w-3 h-3" />
                  </div>
                )}

                {el.type === 'added-text' && (
                  <input
                    type="text"
                    value={el.text}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateSelectedElement({ text: e.target.value })}
                    style={{
                      fontFamily: getFontCss(el.font),
                      fontSize: `${Math.round((el.fontSize || 16) * 1.5)}px`,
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

      {/* Signature Creation Modal */}
      {isSigModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#131816] rounded-2xl border border-[#232D29] p-5 sm:p-7 space-y-5">
            <div className="flex items-center justify-between border-b border-[#232D29] pb-3.5">
              <h3 className="text-base sm:text-lg font-black text-[#F9FAFB]">Create Signature</h3>
              <button
                type="button"
                onClick={() => setIsSigModalOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F9FAFB] hover:bg-[#1C2421] cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 bg-[#0B0E0D] rounded-xl border border-[#232D29]">
              <button
                type="button"
                onClick={() => setSigMode('draw')}
                className={`min-h-[44px] py-2 text-xs font-bold rounded-lg transition-colors duration-150 cursor-pointer ${
                  sigMode === 'draw' ? 'bg-[#10B981] text-[#050807]' : 'text-[#9CA3AF] hover:text-[#F9FAFB]'
                }`}
              >
                Draw Signature
              </button>
              <button
                type="button"
                onClick={() => setSigMode('type')}
                className={`min-h-[44px] py-2 text-xs font-bold rounded-lg transition-colors duration-150 cursor-pointer ${
                  sigMode === 'type' ? 'bg-[#10B981] text-[#050807]' : 'text-[#9CA3AF] hover:text-[#F9FAFB]'
                }`}
              >
                Type Signature
              </button>
            </div>

            {sigMode === 'draw' ? (
              <div className="space-y-2">
                <div className="relative border-2 border-dashed border-[#232D29] rounded-xl bg-white h-44 overflow-hidden touch-none">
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
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none text-xs text-gray-400">
                      Sign here using mouse, stylus or touch
                    </div>
                  )}
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={clearSigCanvas}
                    className="min-h-[40px] px-2 text-xs font-bold text-[#9CA3AF] hover:text-red-400 flex items-center gap-1 cursor-pointer"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>Clear Pad</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-[#D1D5DB] block mb-1">Your Full Name:</label>
                  <input
                    type="text"
                    value={typedSigName}
                    onChange={(e) => setTypedSigName(e.target.value)}
                    placeholder="e.g. Jane Doe"
                    className="w-full h-11 px-3 rounded-xl border border-[#232D29] text-sm bg-[#0B0E0D] text-[#F9FAFB] focus:outline-none focus:border-[#10B981]"
                  />
                </div>

                <div className="p-6 rounded-xl bg-white border border-[#232D29] flex items-center justify-center min-h-[110px]">
                  <span className="font-serif italic text-3xl text-gray-900 tracking-wide font-normal">
                    {typedSigName || 'Signature Preview'}
                  </span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#232D29]">
              <button
                type="button"
                onClick={() => setIsSigModalOpen(false)}
                className="min-h-[44px] px-4 py-2.5 rounded-xl text-xs font-bold text-[#9CA3AF] hover:bg-[#1C2421] hover:text-[#F9FAFB] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleInsertSignature}
                className="ui-interactive min-h-[44px] px-5 py-2.5 rounded-xl font-bold text-xs bg-[#10B981] hover:bg-[#059669] text-[#050807] flex items-center gap-1.5 cursor-pointer"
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
