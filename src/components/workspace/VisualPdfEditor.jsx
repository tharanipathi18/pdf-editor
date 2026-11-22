import React, { useState, useEffect, useRef, useCallback } from 'react';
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
  Redo2
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { loadPdfDocument, renderPageToCanvas } from '../../engines/pdfjsSetup.js';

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

export default function VisualPdfEditor({ file, onSave, onCancel, isProcessing }) {
  const [pdfDoc, setPdfDoc] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoadingPage, setIsLoadingPage] = useState(true);

  // Document default typography detected from the page
  const [docDefaultFont, setDocDefaultFont] = useState('Helvetica');
  const [docDefaultSize, setDocDefaultSize] = useState(16);

  // Canvas and viewport refs
  const canvasRef = useRef(null);
  const canvasContainerRef = useRef(null);
  const [canvasDimensions, setCanvasDimensions] = useState({});

  // Overlay elements (both extracted existing PDF lines and newly added text/signatures/images)
  const [elements, setElements] = useState([]);
  const [selectedId, setSelectedId] = useState(null);

  // Active Tool: 'select' | 'add-text'
  const [activeTool, setActiveTool] = useState('select');

  // Zoom control (50% to 200%)
  const [zoom, setZoom] = useState(100);

  // Undo / Redo history state
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);

  // Track extracted page numbers to preserve multi-page edits across page switches
  const extractedPagesRef = useRef(new Set());

  // Push element snapshot to undo stack before modifications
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

    // If undone change belonged to a different page, auto-navigate to it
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

  // Global Keyboard shortcuts for Undo (Ctrl+Z) and Redo (Ctrl+Y / Ctrl+Shift+Z)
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

  // Dragging state
  const [dragItem, setDragItem] = useState(null);
  const dragOffsetRef = useRef({ x: 0, y: 0 });

  // Signature modal state
  const [isSigModalOpen, setIsSigModalOpen] = useState(false);
  const [sigMode, setSigMode] = useState('draw');
  const [typedSigName, setTypedSigName] = useState('John Doe');
  const sigCanvasRef = useRef(null);
  const [isSigDrawing, setIsSigDrawing] = useState(false);
  const [hasDrawnSig, setHasDrawnSig] = useState(false);

  // Hidden image input
  const imageInputRef = useRef(null);

  // 1. Load PDF document
  useEffect(() => {
    let isCancelled = false;

    file.arrayBuffer().then((buffer) => {
      if (isCancelled) return;
      extractedPagesRef.current.clear();
      setElements([]);
      setUndoStack([]);
      setRedoStack([]);

      loadPdfDocument(buffer).then((doc) => {
        if (!isCancelled) {
          setPdfDoc(doc);
          setTotalPages(doc.numPages);
          setIsLoadingPage(false);
        }
      }).catch((err) => {
        console.error('Failed to load PDF document for editing:', err);
        if (!isCancelled) setIsLoadingPage(false);
      });
    });

    return () => {
      isCancelled = true;
    };
  }, [file]);

  // 2. Render current page & extract existing text lines for click-to-edit
  useEffect(() => {
    if (!pdfDoc) return;
    let isCancelled = false;
    queueMicrotask(() => {
      if (!isCancelled) setIsLoadingPage(true);
    });

    const scale = 1.5;

    pdfDoc.getPage(currentPage).then(async (page) => {
      const viewport = page.getViewport({ scale });
      const renderedCanvas = await renderPageToCanvas(pdfDoc, currentPage, scale);
      if (isCancelled) return;

      const targetCanvas = canvasRef.current;
      if (targetCanvas) {
        targetCanvas.width = renderedCanvas.width;
        targetCanvas.height = renderedCanvas.height;
        const ctx = targetCanvas.getContext('2d');
        ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
        ctx.drawImage(renderedCanvas, 0, 0);

        setCanvasDimensions((prev) => ({
          ...prev,
          [currentPage]: {
            width: renderedCanvas.width,
            height: renderedCanvas.height,
          },
        }));

        // If this page's text lines have already been extracted, do not re-extract.
        // This guarantees all user edits, erased text, and custom annotations remain intact.
        if (extractedPagesRef.current.has(currentPage)) {
          setIsLoadingPage(false);
          return;
        }

        // Sample 8 perimeter points around the outer edge of the bounding box and use median RGB
        // for flawless background matching without hitting text ink.
        const samplePerimeterBgColor = (boxX, boxY, boxW, boxH) => {
          try {
            const pad = 3;
            const cw = renderedCanvas.width;
            const ch = renderedCanvas.height;

            const perimeterPoints = [
              [boxX - pad, boxY - pad], // Top-Left
              [boxX + boxW / 2, boxY - pad], // Top-Center
              [boxX + boxW + pad, boxY - pad], // Top-Right
              [boxX + boxW + pad, boxY + boxH / 2], // Right-Middle
              [boxX + boxW + pad, boxY + boxH + pad], // Bottom-Right
              [boxX + boxW / 2, boxY + boxH + pad], // Bottom-Center
              [boxX - pad, boxY + boxH + pad], // Bottom-Left
              [boxX - pad, boxY + boxH / 2], // Left-Middle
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

        // Extract text items from page
        const textContent = await page.getTextContent();
        const items = textContent.items || [];

        // Group text items within ±3pt into horizontal baseline lines
        const linesMap = [];
        const fontFrequency = {};
        const sizeFrequency = {};

        for (const item of items) {
          if (!('str' in item) || !item.str) continue;
          const str = item.str;
          if (!str.trim()) continue;

          const y = item.transform[5];
          let line = linesMap.find((l) => Math.abs(l.y - y) <= 3);
          if (!line) {
            line = { y, items: [] };
            linesMap.push(line);
          }
          line.items.push(item);
        }

        // Sort lines top-to-bottom
        linesMap.sort((a, b) => b.y - a.y);

        const extractedElements = [];

        linesMap.forEach((line, lineIdx) => {
          // Sort items left-to-right
          line.items.sort((a, b) => a.transform[4] - b.transform[4]);

          const firstItem = line.items[0];
          const lastItem = line.items[line.items.length - 1];
          const pdfX = firstItem.transform[4];
          const pdfY = line.y;
          const pdfWidth = (lastItem.transform[4] + (lastItem.width || 0)) - pdfX;

          // Compute angle if original item was rotated
          const itemAngle = Math.round((Math.atan2(firstItem.transform[1], firstItem.transform[0]) * 180) / Math.PI) || 0;

          // Compute visual font point size via Euclidean norm
          const maxFontPt = Math.max(
            ...line.items.map((it) => Math.hypot(it.transform[2], it.transform[3]) || 12)
          );
          const snappedPt = Math.max(8, Math.round(maxFontPt));

          // Font family lookup
          let fontObj = null;
          if (page.commonObjs && typeof page.commonObjs.has === 'function' && page.commonObjs.has(firstItem.fontName)) {
            fontObj = page.commonObjs.get(firstItem.fontName);
          } else if (page.objs && typeof page.objs.has === 'function' && page.objs.has(firstItem.fontName)) {
            fontObj = page.objs.get(firstItem.fontName);
          }
          const rawName = ((fontObj?.name || fontObj?.loadedName || firstItem.fontName || '') + '').toLowerCase();
          const mappedFont = mapFontFamily(rawName);

          const isBold = rawName.includes('bold') || rawName.includes('black') || rawName.includes('heavy') || rawName.includes('700');
          const isItalic = rawName.includes('italic') || rawName.includes('oblique');

          // Track frequencies for document typography defaults
          fontFrequency[mappedFont] = (fontFrequency[mappedFont] || 0) + 1;
          sizeFrequency[snappedPt] = (sizeFrequency[snappedPt] || 0) + 1;

          // Convert to viewport coordinates
          const [screenStartX, screenBaselineY] = viewport.convertToViewportPoint(pdfX, pdfY);
          const [screenEndX] = viewport.convertToViewportPoint(pdfX + pdfWidth, pdfY);

          const screenFontSize = Math.round(maxFontPt * scale);
          const screenX = screenStartX;
          const screenY = screenBaselineY - screenFontSize * 0.9;
          const elementWidth = Math.max(24, Math.abs(screenEndX - screenStartX));
          const elementHeight = Math.max(16, screenFontSize * 1.3);

          // Sample perimeter background color using 8 outer perimeter points
          const bgColor = samplePerimeterBgColor(screenStartX, screenY, elementWidth, elementHeight);

          // Merge line text with spaces where gaps exist
          let lineText = '';
          for (let i = 0; i < line.items.length; i++) {
            const it = line.items[i];
            if (i > 0) {
              const prev = line.items[i - 1];
              const prevEnd = prev.transform[4] + (prev.width || 0);
              if (it.transform[4] - prevEnd > 2.5 && !lineText.endsWith(' ') && !it.str.startsWith(' ')) {
                lineText += ' ';
              }
            }
            lineText += it.str;
          }

          extractedElements.push({
            id: `existing_${currentPage}_${lineIdx}`,
            type: 'existing-text',
            pageNumber: currentPage,
            originalText: lineText,
            text: lineText,
            isModified: false,
            screenX,
            screenY,
            elementWidth,
            elementHeight,
            pdfX,
            pdfY,
            pdfWidth,
            pdfHeight: maxFontPt,
            angle: itemAngle,
            fontSize: snappedPt,
            font: mappedFont,
            isBold,
            isItalic,
            color: '#111827',
            bgColor,
          });
        });

        // Record that this page's text elements have been extracted
        extractedPagesRef.current.add(currentPage);

        // Determine dominant typography
        let dominantFont = 'Helvetica';
        let maxFontCount = -1;
        for (const [f, count] of Object.entries(fontFrequency)) {
          if (count > maxFontCount) {
            maxFontCount = count;
            dominantFont = f;
          }
        }
        setDocDefaultFont(dominantFont);

        let dominantSize = 16;
        let maxSizeCount = -1;
        for (const [s, count] of Object.entries(sizeFrequency)) {
          if (count > maxSizeCount) {
            maxSizeCount = count;
            dominantSize = Number(s);
          }
        }
        setDocDefaultSize(dominantSize);

        // Append freshly extracted elements to state
        setElements((prev) => [...prev, ...extractedElements]);
      }
      setIsLoadingPage(false);
    }).catch((err) => {
      console.error(`Failed to render page ${currentPage}:`, err);
      if (!isCancelled) setIsLoadingPage(false);
    });

    return () => {
      isCancelled = true;
    };
  }, [pdfDoc, currentPage]);

  // Dragging logic for added text, images, and signatures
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
      window.addEventListener('touchmove', handlePointerMove);
      window.addEventListener('touchend', handlePointerUp);
    }

    return () => {
      window.removeEventListener('mousemove', handlePointerMove);
      window.removeEventListener('mouseup', handlePointerUp);
      window.removeEventListener('touchmove', handlePointerMove);
      window.removeEventListener('touchend', handlePointerUp);
    };
  }, [dragItem]);

  // Spawn new editable text box matching document's default font & size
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

  // Canvas Click: add text at clicked spot if in 'add-text' mode, else deselect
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

  // Add image element from file upload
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

  // Signature drawing handlers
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

  // Delete element or reset existing text
  const handleDeleteElement = (id) => {
    pushToUndo(elements);
    setElements((prev) =>
      prev.map((el) => {
        if (el.id === id) {
          if (el.type === 'existing-text') {
            // Mark existing text as erased with background patch
            return { ...el, text: '', isModified: true };
          }
          return null;
        }
        return el;
      }).filter(Boolean)
    );
    if (selectedId === id) setSelectedId(null);
  };

  // Update selected element
  const updateSelectedElement = (updates) => {
    if (!selectedId) return;
    pushToUndo(elements);
    setElements((prev) =>
      prev.map((el) => {
        if (el.id === selectedId) {
          const isTextChange = updates.text !== undefined && updates.text !== el.originalText;
          return {
            ...el,
            ...updates,
            isModified: el.type === 'existing-text' ? (el.isModified || isTextChange || Boolean(updates.font || updates.fontSize || updates.isBold || updates.isItalic || updates.color)) : true,
          };
        }
        return el;
      })
    );
  };

  const selectedElement = elements.find((el) => el.id === selectedId);
  const currentPageElements = elements.filter((el) => el.pageNumber === currentPage);

  const handleSaveDocument = () => {
    onSave({
      elements,
      canvasDimensionsByPage: canvasDimensions,
    });
  };

  const getFontCss = (fontValue) => {
    const f = FONT_FAMILIES.find((item) => item.value === fontValue);
    return f ? f.css : 'Helvetica, Arial, sans-serif';
  };

  return (
    <div className="w-full flex flex-col items-center space-y-5">

      {/* 1. Main Action Toolbar */}
      <div className="w-full max-w-5xl bg-[#131816] border border-[#232D29] rounded-2xl p-3 shadow-lg shadow-black/40 space-y-3">

        {/* Top Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">

          {/* Tool Buttons: Undo/Redo, Select, Add Text, Add Signature, Add Image */}
          <div className="flex items-center flex-wrap gap-2">
            {/* Undo / Redo */}
            <div className="flex items-center gap-1 border-r border-[#232D29] pr-2">
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                className="h-10 w-10 rounded-xl bg-[#0B0E0D] border border-[#232D29] hover:border-[#10B981] text-[#9CA3AF] hover:text-[#10B981] flex items-center justify-center disabled:opacity-25 disabled:pointer-events-none cursor-pointer transition-colors"
                title="Undo (Ctrl+Z)"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                className="h-10 w-10 rounded-xl bg-[#0B0E0D] border border-[#232D29] hover:border-[#10B981] text-[#9CA3AF] hover:text-[#10B981] flex items-center justify-center disabled:opacity-25 disabled:pointer-events-none cursor-pointer transition-colors"
                title="Redo (Ctrl+Y)"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setActiveTool('select')}
              className={`h-11 px-3.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${activeTool === 'select'
                ? 'bg-[#1C2421] text-[#10B981] border-[#10B981] ring-2 ring-[#10B981]/20 shadow-xs'
                : 'bg-[#0B0E0D] border-[#232D29] text-[#9CA3AF] hover:text-[#F9FAFB] hover:border-[#10B981]'
                }`}
            >
              <MousePointer className="w-4 h-4" />
              <span>Edit / Select</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTool(activeTool === 'add-text' ? 'select' : 'add-text');
              }}
              className={`h-11 px-4 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${activeTool === 'add-text'
                ? 'bg-[#10B981] text-[#050807] border-[#10B981] shadow-lg shadow-emerald-950/40'
                : 'bg-[#0B0E0D] border-[#232D29] text-[#D1D5DB] hover:border-[#10B981] hover:text-[#10B981]'
                }`}
            >
              <Type className="w-4 h-4" />
              <span>{activeTool === 'add-text' ? 'Click Canvas to Place' : 'Add Text'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsSigModalOpen(true)}
              className="h-11 px-4 rounded-xl bg-[#0B0E0D] border border-[#232D29] hover:border-[#10B981] hover:text-[#10B981] text-xs sm:text-sm font-bold text-[#D1D5DB] flex items-center gap-2 transition-colors cursor-pointer"
            >
              <PenTool className="w-4 h-4 text-[#10B981]" />
              <span>Add Signature</span>
            </button>

            <button
              type="button"
              onClick={() => imageInputRef.current && imageInputRef.current.click()}
              className="h-11 px-4 rounded-xl bg-[#0B0E0D] border border-[#232D29] hover:border-[#10B981] hover:text-[#10B981] text-xs sm:text-sm font-bold text-[#D1D5DB] flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ImageIcon className="w-4 h-4 text-[#10B981]" />
              <span>Add Image</span>
            </button>

            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleImageUpload}
              className="hidden"
            />
          </div>

          {/* Right Toolbar Items: Zoom Controls + Page Navigator + Save CTA */}
          <div className="flex items-center flex-wrap gap-2 sm:gap-3">
            {/* Zoom Controls (50% - 200%) */}
            <div className="flex items-center gap-1 text-xs font-bold text-[#D1D5DB] px-2 py-1.5 bg-[#0B0E0D] border border-[#232D29] rounded-xl">
              <button
                type="button"
                disabled={zoom <= 50}
                onClick={() => setZoom((z) => Math.max(50, z - 15))}
                className="p-1 rounded hover:bg-[#1C2421] text-[#9CA3AF] hover:text-[#10B981] disabled:opacity-30 cursor-pointer transition-colors"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(100)}
                className="font-mono text-[11px] px-1 hover:text-[#10B981] cursor-pointer"
                title="Click to reset zoom to 100%"
              >
                {zoom}%
              </button>
              <button
                type="button"
                disabled={zoom >= 200}
                onClick={() => setZoom((z) => Math.min(200, z + 15))}
                className="p-1 rounded hover:bg-[#1C2421] text-[#9CA3AF] hover:text-[#10B981] disabled:opacity-30 cursor-pointer transition-colors"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#D1D5DB] px-3 py-1.5 bg-[#0B0E0D] border border-[#232D29] rounded-xl">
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

            {onCancel && (
              <button
                type="button"
                disabled={isProcessing}
                onClick={onCancel}
                className="h-11 px-3.5 rounded-xl text-xs font-bold text-[#9CA3AF] hover:text-[#F9FAFB] hover:bg-[#1C2421] transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}

            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              type="button"
              disabled={isProcessing}
              onClick={handleSaveDocument}
              className="h-11 px-6 rounded-xl font-bold text-xs sm:text-sm bg-[#10B981] hover:bg-[#059669] text-[#050807] transition-all flex items-center gap-2 shadow-lg shadow-emerald-950/50 disabled:opacity-50 cursor-pointer"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#050807]" />
                  <span>Saving PDF...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Save & Download PDF</span>
                </>
              )}
            </motion.button>
          </div>
        </div>

        {/* 2. Live Text Formatting Controls Bar */}
        {selectedElement && (selectedElement.type === 'existing-text' || selectedElement.type === 'added-text') && (
          <div className="pt-3 border-t border-[#232D29] flex flex-wrap items-center gap-3 bg-[#0B0E0D] p-2.5 rounded-xl animate-in fade-in duration-150">
            <span className="text-xs font-bold text-[#F9FAFB] flex items-center gap-1.5 shrink-0">
              <Type className="w-3.5 h-3.5 text-[#10B981]" />
              {selectedElement.type === 'existing-text' ? 'Edit PDF Text:' : 'Text Formatting:'}
            </span>

            {/* Font Family Selector */}
            <select
              value={selectedElement.font || 'Helvetica'}
              onChange={(e) => updateSelectedElement({ font: e.target.value })}
              className="h-9 px-3 rounded-lg border border-[#232D29] text-xs bg-[#131816] text-[#F9FAFB] font-medium focus:outline-none focus:border-[#10B981] cursor-pointer"
            >
              {FONT_FAMILIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.name}
                </option>
              ))}
            </select>

            {/* Font Size Selector */}
            <select
              value={selectedElement.fontSize || 16}
              onChange={(e) => updateSelectedElement({ fontSize: Number(e.target.value) })}
              className="h-9 px-3 rounded-lg border border-[#232D29] text-xs bg-[#131816] text-[#F9FAFB] font-medium focus:outline-none focus:border-[#10B981] cursor-pointer"
            >
              {FONT_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}px
                </option>
              ))}
            </select>

            {/* Bold / Italic Toggles */}
            <div className="flex items-center gap-1 pl-2 border-l border-[#232D29]">
              <button
                type="button"
                onClick={() => updateSelectedElement({ isBold: !selectedElement.isBold })}
                className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${selectedElement.isBold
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
                className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${selectedElement.isItalic
                  ? 'bg-[#10B981] text-[#050807] border-[#10B981]'
                  : 'bg-[#131816] border-[#232D29] text-[#9CA3AF] hover:text-[#F9FAFB]'
                  }`}
                title="Italic"
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Font Color Swatches */}
            <div className="flex items-center gap-1.5 pl-2 border-l border-[#232D29]">
              {TEXT_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => updateSelectedElement({ color: c.value })}
                  className={`w-6 h-6 rounded-full border transition-transform cursor-pointer ${selectedElement.color === c.value ? 'scale-110 ring-2 ring-[#10B981]' : 'border-[#232D29]'
                    }`}
                  style={{ backgroundColor: c.value }}
                  title={c.name}
                />
              ))}

              {/* Custom Hex Color Picker */}
              <label
                className="relative flex items-center justify-center w-6 h-6 rounded-full border border-[#232D29] bg-[#131816] cursor-pointer overflow-hidden shadow-2xs hover:scale-105"
                title="Custom Color"
              >
                <input
                  type="color"
                  value={selectedElement.color || '#111827'}
                  onChange={(e) => updateSelectedElement({ color: e.target.value })}
                  className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                />
                <Pipette className="w-3.5 h-3.5 text-[#9CA3AF]" />
              </label>
            </div>

            {/* Delete / Clear button */}
            <button
              type="button"
              onClick={() => handleDeleteElement(selectedElement.id)}
              className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-red-400 hover:text-red-300 p-1.5 rounded-lg hover:bg-red-950/30 transition-colors cursor-pointer"
              title="Delete or erase text"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{selectedElement.type === 'existing-text' ? 'Erase Text' : 'Remove'}</span>
            </button>
          </div>
        )}
      </div>

      {/* 2. Interactive PDF Canvas Workspace */}
      <div className="w-full flex justify-center overflow-auto p-4 bg-[#0B0E0D] rounded-3xl border border-[#232D29] min-h-[500px]">
        <div
          ref={canvasContainerRef}
          onClick={handleCanvasClick}
          className={`relative bg-white shadow-2xl rounded-xl border border-[#232D29] overflow-hidden select-none origin-top transition-transform duration-100 ${activeTool === 'add-text' ? 'cursor-crosshair' : 'cursor-default'
            }`}
          style={{ width: 'fit-content', transform: `scale(${zoom / 100})` }}
        >
          {isLoadingPage && (
            <div className="absolute inset-0 bg-[#0B0E0D]/80 z-20 flex flex-col items-center justify-center text-xs text-[#9CA3AF] space-y-2">
              <Loader2 className="w-7 h-7 animate-spin text-[#10B981]" />
              <span className="font-semibold text-[#F9FAFB]">Rendering page and extracting text...</span>
            </div>
          )}

          {/* Rendered PDF Page Canvas */}
          <canvas
            ref={canvasRef}
            className="w-full block"
          />

          {/* Interactive Text & Elements Layer */}
          {currentPageElements.map((el) => {
            const isSelected = selectedId === el.id;

            // 1. Existing PDF Text Line: Click-to-Edit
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
                  className={`group transition-all ${isEditing
                    ? 'ring-2 ring-[#10B981] bg-white rounded-xs'
                    : hasBeenModified
                      ? 'rounded-xs shadow-2xs'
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
                    // Display preview over clean background patch covering original text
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

            // 2. Newly Added Text or Overlay Element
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
                className={`group flex items-center justify-center transition-shadow ${isSelected ? 'ring-2 ring-[#10B981] bg-emerald-500/10 rounded-xs' : 'hover:ring-1 hover:ring-emerald-400/50 rounded-xs'
                  }`}
              >
                {/* Delete handle */}
                {isSelected && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      handleDeleteElement(el.id);
                    }}
                    className="absolute -top-3 -right-3 w-6 h-6 rounded-full bg-[#10B981] text-[#050807] flex items-center justify-center shadow-md hover:bg-red-600 hover:text-white transition-colors z-50 cursor-pointer"
                    title="Remove item"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {/* Move handle */}
                {isSelected && (
                  <div className="absolute -top-3 -left-3 w-6 h-6 rounded-full bg-[#131816] border border-[#232D29] text-[#10B981] flex items-center justify-center shadow-xs">
                    <Move className="w-3 h-3" />
                  </div>
                )}

                {/* Render Content */}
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

      {/* 3. Signature Creation Modal */}
      <AnimatePresence>
        {isSigModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.2 }}
              className="w-full max-w-lg bg-[#131816] rounded-3xl border border-[#232D29] p-6 sm:p-8 shadow-2xl space-y-5"
            >
              <div className="flex items-center justify-between border-b border-[#232D29] pb-4">
                <h3 className="text-lg font-black text-[#F9FAFB]">Create Signature</h3>
                <button
                  type="button"
                  onClick={() => setIsSigModalOpen(false)}
                  className="p-1 rounded-lg text-[#9CA3AF] hover:text-[#F9FAFB] hover:bg-[#1C2421] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Mode Toggle */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-[#0B0E0D] rounded-xl border border-[#232D29]">
                <button
                  type="button"
                  onClick={() => setSigMode('draw')}
                  className={`py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer ${sigMode === 'draw' ? 'bg-[#10B981] text-[#050807] shadow-xs' : 'text-[#9CA3AF] hover:text-[#F9FAFB]'
                    }`}
                >
                  Draw Signature
                </button>
                <button
                  type="button"
                  onClick={() => setSigMode('type')}
                  className={`py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer ${sigMode === 'type' ? 'bg-[#10B981] text-[#050807] shadow-xs' : 'text-[#9CA3AF] hover:text-[#F9FAFB]'
                    }`}
                >
                  Type Signature
                </button>
              </div>

              {/* Drawing Area */}
              {sigMode === 'draw' ? (
                <div className="space-y-2">
                  <div className="relative border-2 border-dashed border-[#232D29] rounded-2xl bg-white h-44 overflow-hidden touch-none">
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
                      className="text-xs font-bold text-[#9CA3AF] hover:text-red-400 flex items-center gap-1 cursor-pointer"
                    >
                      <Eraser className="w-3.5 h-3.5" />
                      <span>Clear Pad</span>
                    </button>
                  </div>
                </div>
              ) : (
                /* Typing Area */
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

                  <div className="p-6 rounded-2xl bg-white border border-[#232D29] flex items-center justify-center min-h-[110px]">
                    <span className="font-serif italic text-3xl text-gray-900 tracking-wide font-normal">
                      {typedSigName || 'Signature Preview'}
                    </span>
                  </div>
                </div>
              )}

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#232D29]">
                <button
                  type="button"
                  onClick={() => setIsSigModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-[#9CA3AF] hover:bg-[#1C2421] hover:text-[#F9FAFB] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleInsertSignature}
                  className="px-5 py-2.5 rounded-xl font-bold text-xs bg-[#10B981] hover:bg-[#059669] text-[#050807] flex items-center gap-1.5 shadow-lg shadow-emerald-950/50 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Insert Signature</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
