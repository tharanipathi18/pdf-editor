import React, { useState, useEffect, useRef } from 'react';
import { 
  MoveUp, 
  MoveDown, 
  Trash2, 
  RotateCw, 
  Eraser, 
  PenTool, 
  Check, 
  Loader2,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  FileText,
  FileImage
} from 'lucide-react';
import { motion } from 'motion/react';
import { formatBytes } from '../../utils/formatters';
import { getPdfThumbnails } from '../../engines';

export default function ToolConfigPanel({ tool, files, onFilesChange, configState, setConfigState }) {
  // Signature Canvas state
  const sigCanvasRef = useRef(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Organize PDF page thumbnails state
  const [thumbnails, setThumbnails] = useState([]);
  const [isLoadingThumbnails, setIsLoadingThumbnails] = useState(
    tool.id === 'organize-pdf' && files.length > 0
  );

  // Load real thumbnails if organize-pdf
  useEffect(() => {
    let isCancelled = false;
    if (tool.id === 'organize-pdf' && files.length > 0) {
      getPdfThumbnails(files[0])
        .then((thumbs) => {
          if (!isCancelled) {
            setThumbnails(thumbs);
            setConfigState((prev) => ({
              ...prev,
              pagesConfig: thumbs.map((_, idx) => ({ originalIndex: idx, rotation: 0 })),
            }));
            setIsLoadingThumbnails(false);
          }
        })
        .catch((err) => {
          console.error('Error rendering thumbnails:', err);
          if (!isCancelled) setIsLoadingThumbnails(false);
        });
    }
    return () => {
      isCancelled = true;
    };
  }, [tool.id, files, setConfigState]);

  // Signature canvas handlers
  const startDrawing = (e) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
    const y = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;
    ctx.beginPath();
    ctx.moveTo(x, y);
    setIsDrawing(true);
  };

  const draw = (e) => {
    if (!isDrawing) return;
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX || (e.touches && e.touches[0].clientX)) - rect.left;
    const y = (e.clientY || (e.touches && e.touches[0].clientY)) - rect.top;
    ctx.lineTo(x, y);
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    setHasSignature(true);
  };

  const stopDrawing = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    const canvas = sigCanvasRef.current;
    if (canvas) {
      const dataUrl = canvas.toDataURL('image/png');
      setConfigState((prev) => ({ ...prev, signatureDataUrl: dataUrl }));
    }
  };

  const clearSignature = () => {
    const canvas = sigCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setHasSignature(false);
      setConfigState((prev) => ({ ...prev, signatureDataUrl: null }));
    }
  };

  // Reorder files for Merge PDF
  const moveFile = (index, direction) => {
    const newFiles = [...files];
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= newFiles.length) return;
    const temp = newFiles[index];
    newFiles[index] = newFiles[targetIdx];
    newFiles[targetIdx] = temp;
    onFilesChange(newFiles);
  };

  const removeFile = (index) => {
    onFilesChange(files.filter((_, i) => i !== index));
  };

  // Organize actions
  const rotateOrganizePage = (index) => {
    const current = configState.pagesConfig || [];
    const updated = [...current];
    if (updated[index]) {
      updated[index] = {
        ...updated[index],
        rotation: (updated[index].rotation + 90) % 360,
      };
      setConfigState((prev) => ({ ...prev, pagesConfig: updated }));
    }
  };

  const deleteOrganizePage = (index) => {
    const current = configState.pagesConfig || [];
    const updated = current.filter((_, i) => i !== index);
    setConfigState((prev) => ({ ...prev, pagesConfig: updated }));
  };

  switch (tool.id) {
    case 'merge-pdf':
      return (
        <div className="space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#E6DFD3]">
            <span className="text-sm font-bold uppercase tracking-wider text-[#111827]">
              Arrange Order ({files.length} Files)
            </span>
            <span className="text-xs text-[#6B7280]">
              Files will merge top to bottom
            </span>
          </div>

          <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
            {files.map((file, idx) => (
              <div
                key={`${file.name}-${idx}`}
                className="flex items-center justify-between p-4 rounded-xl border border-[#E6DFD3] bg-white hover:border-[#1D4ED8] transition-colors shadow-2xs"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-[#EFE6D5] text-[#1E3A8A] flex items-center justify-center font-mono text-xs font-black shrink-0">
                    {idx + 1}
                  </span>
                  <div className="truncate">
                    <p className="text-sm font-bold text-[#111827] truncate">{file.name}</p>
                    <p className="text-xs text-[#6B7280]">{formatBytes(file.size)}</p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveFile(idx, -1)}
                    className="p-2 rounded-lg text-gray-400 hover:text-[#1D4ED8] hover:bg-[#F7F3EB] disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
                    title="Move up"
                  >
                    <MoveUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === files.length - 1}
                    onClick={() => moveFile(idx, 1)}
                    className="p-2 rounded-lg text-gray-400 hover:text-[#1D4ED8] hover:bg-[#F7F3EB] disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
                    title="Move down"
                  >
                    <MoveDown className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeFile(idx)}
                    className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 ml-1 cursor-pointer"
                    title="Remove"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      );

    case 'organize-pdf':
      return (
        <div className="space-y-6">
          <div className="flex items-center justify-between pb-3 border-b border-[#E6DFD3]">
            <div>
              <span className="text-base font-bold text-[#111827] block">
                Organize Pages ({thumbnails.length} Total)
              </span>
              <p className="text-xs text-[#4B5563]">Rotate individual sheets or delete pages before saving.</p>
            </div>
          </div>

          {isLoadingThumbnails ? (
            <div className="py-16 flex flex-col items-center justify-center text-[#1D4ED8] text-sm space-y-3">
              <Loader2 className="w-7 h-7 animate-spin" />
              <span className="font-semibold text-[#111827]">Rendering PDF page thumbnails...</span>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-6 max-h-[560px] overflow-y-auto p-1">
              {(configState.pagesConfig || []).map((pageConfig, idx) => {
                const thumb = thumbnails[pageConfig.originalIndex];
                if (!thumb) return null;
                return (
                  <motion.div
                    key={idx}
                    whileHover={{ y: -3 }}
                    className="min-w-[170px] relative rounded-2xl border border-[#E6DFD3] bg-white p-3.5 flex flex-col items-center text-center space-y-3 shadow-2xs hover:border-[#1D4ED8] transition-all"
                  >
                    <div className="relative w-full aspect-[1/1.4] bg-[#F7F3EB] rounded-xl flex items-center justify-center overflow-hidden border border-[#E6DFD3]">
                      <img
                        src={thumb.dataUrl}
                        alt={`Page ${pageConfig.originalIndex + 1}`}
                        className="max-h-full max-w-full object-contain transition-transform"
                        style={{ transform: `rotate(${pageConfig.rotation}deg)` }}
                      />
                    </div>

                    <div className="flex items-center justify-between w-full text-xs text-gray-700 px-1 pt-1 border-t border-[#E6DFD3]">
                      <span className="font-mono font-bold text-[#1E3A8A]">Page {pageConfig.originalIndex + 1}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => rotateOrganizePage(idx)}
                          className="p-1.5 rounded-lg hover:bg-[#F7F3EB] text-gray-600 hover:text-[#1D4ED8] transition-colors cursor-pointer"
                          title="Rotate 90° Clockwise"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteOrganizePage(idx)}
                          className="p-1.5 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-600 transition-colors cursor-pointer"
                          title="Delete Page"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>
      );

    case 'split-pdf':
      return (
        <div className="space-y-6">
          <div className="pb-3 border-b border-[#E6DFD3]">
            <span className="text-base font-bold text-[#111827] block">
              Split Mode & Extraction Rules
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => setConfigState({ ...configState, splitMode: 'range' })}
              className={`p-5 rounded-2xl border text-left transition-all cursor-pointer ${
                (configState.splitMode || 'range') === 'range'
                  ? 'border-[#1D4ED8] bg-[#EFE6D5]/40 shadow-sm ring-2 ring-[#1D4ED8]'
                  : 'border-[#E6DFD3] bg-white text-[#4B5563] hover:border-[#1D4ED8]'
              }`}
            >
              <span className="font-black text-sm text-[#111827] block mb-1">Custom Page Range</span>
              <span className="text-xs text-[#4B5563]">Extract specified pages (e.g. 1-3, 5)</span>
            </button>

            <button
              type="button"
              onClick={() => setConfigState({ ...configState, splitMode: 'all' })}
              className={`p-5 rounded-2xl border text-left transition-all cursor-pointer ${
                configState.splitMode === 'all'
                  ? 'border-[#1D4ED8] bg-[#EFE6D5]/40 shadow-sm ring-2 ring-[#1D4ED8]'
                  : 'border-[#E6DFD3] bg-white text-[#4B5563] hover:border-[#1D4ED8]'
              }`}
            >
              <span className="font-black text-sm text-[#111827] block mb-1">Extract Every Page</span>
              <span className="text-xs text-[#4B5563]">Split into individual pages bundled as ZIP</span>
            </button>
          </div>

          {(configState.splitMode || 'range') === 'range' && (
            <div className="space-y-2 pt-2">
              <label className="text-xs sm:text-sm font-bold text-[#111827]">
                Page Range Expression:
              </label>
              <input
                type="text"
                value={configState.range || '1-3'}
                onChange={(e) => setConfigState({ ...configState, range: e.target.value })}
                placeholder="e.g. 1-3, 5"
                className="w-full h-12 px-4 rounded-xl border border-[#E6DFD3] bg-white text-sm font-mono focus:outline-none focus:border-[#1D4ED8]"
              />
              <p className="text-xs text-[#6B7280]">Separate ranges with commas (e.g., 1-2, 4-6, 9).</p>
            </div>
          )}
        </div>
      );

    case 'compress-pdf':
      return (
        <div className="space-y-6">
          <div className="pb-3 border-b border-[#E6DFD3]">
            <span className="text-base font-bold text-[#111827] block">
              Compression Tier
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              { id: 'recommended', label: 'Recommended', desc: 'Balanced compression (~60% smaller) with preserved vector text' },
              { id: 'extreme', label: 'Extreme', desc: 'Maximum compression via raster canvas downsampling' },
              { id: 'low', label: 'Low', desc: 'Mild compression (~30% smaller) for ultra-sharp print quality' },
            ].map((tier) => (
              <div
                key={tier.id}
                onClick={() => setConfigState({ ...configState, level: tier.id })}
                className={`cursor-pointer p-5 rounded-2xl border text-left transition-all ${
                  (configState.level || 'recommended') === tier.id
                    ? 'border-[#1D4ED8] bg-[#EFE6D5]/40 shadow-sm ring-2 ring-[#1D4ED8]'
                    : 'border-[#E6DFD3] bg-white hover:border-[#1D4ED8]'
                }`}
              >
                <span className="text-sm font-bold text-[#111827] block mb-1.5">{tier.label}</span>
                <p className="text-xs text-[#4B5563] leading-relaxed">{tier.desc}</p>
              </div>
            ))}
          </div>
        </div>
      );

    case 'sign-pdf':
      return (
        <div className="space-y-6">
          <div className="flex items-center justify-between pb-3 border-b border-[#E6DFD3]">
            <span className="text-base font-bold text-[#111827] flex items-center gap-2">
              <PenTool className="w-5 h-5 text-[#1D4ED8]" />
              <span>Signature Pad</span>
            </span>
            {hasSignature && (
              <button
                type="button"
                onClick={clearSignature}
                className="flex items-center gap-1 text-xs text-[#6B7280] hover:text-[#1D4ED8] font-semibold cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>

          <div className="border border-[#E6DFD3] rounded-2xl bg-white overflow-hidden flex flex-col items-center shadow-xs">
            <canvas
              ref={sigCanvasRef}
              width={600}
              height={160}
              onMouseDown={startDrawing}
              onMouseMove={draw}
              onMouseUp={stopDrawing}
              onMouseLeave={stopDrawing}
              onTouchStart={startDrawing}
              onTouchMove={draw}
              onTouchEnd={stopDrawing}
              className="w-full h-44 cursor-crosshair touch-none"
            />
            <div className="w-full py-2.5 px-4 bg-[#F7F3EB] border-t border-[#E6DFD3] flex items-center justify-between text-xs text-[#6B7280] font-mono">
              <span>Sign above using mouse or touch</span>
              {hasSignature && (
                <span className="text-[#1D4ED8] flex items-center gap-1 font-semibold">
                  <Check className="w-4 h-4" /> Signature captured
                </span>
              )}
            </div>
          </div>
        </div>
      );

    case 'watermark-pdf':
      return (
        <div className="space-y-6">
          <div className="pb-3 border-b border-[#E6DFD3]">
            <span className="text-base font-bold text-[#111827] block">
              Watermark & Page Numbers Settings
            </span>
          </div>

          <div className="space-y-4">
            <div>
              <label className="text-xs sm:text-sm font-bold text-[#111827] block mb-1.5">
                Watermark Text Stamp:
              </label>
              <input
                type="text"
                value={configState.watermarkText || 'CONFIDENTIAL'}
                onChange={(e) => setConfigState({ ...configState, watermarkText: e.target.value })}
                placeholder="e.g. CONFIDENTIAL, DRAFT, APPROVED"
                className="w-full h-12 px-4 rounded-xl border border-[#E6DFD3] bg-white text-sm focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs sm:text-sm font-bold text-[#111827] block mb-1.5">Angle:</label>
                <select
                  value={configState.angle || 'diagonal'}
                  onChange={(e) => setConfigState({ ...configState, angle: e.target.value })}
                  className="w-full h-12 px-3 rounded-xl border border-[#E6DFD3] text-sm bg-white focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="diagonal">Diagonal (45°)</option>
                  <option value="horizontal">Horizontal (0°)</option>
                  <option value="vertical">Vertical (90°)</option>
                </select>
              </div>

              <div>
                <label className="text-xs sm:text-sm font-bold text-[#111827] block mb-1.5">Page Numbers:</label>
                <select
                  value={configState.pageNumbers || 'bottom-center'}
                  onChange={(e) => setConfigState({ ...configState, pageNumbers: e.target.value })}
                  className="w-full h-12 px-3 rounded-xl border border-[#E6DFD3] text-sm bg-white focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="bottom-center">Bottom Center (Page 1 of N)</option>
                  <option value="bottom-right">Bottom Right (Page 1 of N)</option>
                  <option value="none">No Page Numbers</option>
                </select>
              </div>
            </div>
          </div>
        </div>
      );

    case 'jpg-to-pdf':
      return (
        <div className="space-y-6">
          <div className="pb-3 border-b border-[#E6DFD3]">
            <span className="text-base font-bold text-[#111827] block">
              Layout Options ({files.length} Images)
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs sm:text-sm font-bold text-[#111827] block mb-1.5">Orientation:</label>
              <select
                value={configState.orientation || 'portrait'}
                onChange={(e) => setConfigState({ ...configState, orientation: e.target.value })}
                className="w-full h-12 px-3 rounded-xl border border-[#E6DFD3] text-sm bg-white focus:outline-none focus:border-[#1D4ED8]"
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
                <option value="auto">Auto (Match ratio)</option>
              </select>
            </div>

            <div>
              <label className="text-xs sm:text-sm font-bold text-[#111827] block mb-1.5">Margins:</label>
              <select
                value={configState.margins || 'small'}
                onChange={(e) => setConfigState({ ...configState, margins: e.target.value })}
                className="w-full h-12 px-3 rounded-xl border border-[#E6DFD3] text-sm bg-white focus:outline-none focus:border-[#1D4ED8]"
              >
                <option value="none">No Margins (Fit Page)</option>
                <option value="small">Small Margins</option>
                <option value="large">Large Margins</option>
              </select>
            </div>
          </div>
        </div>
      );

    case 'pdf-to-word': {
      const mode = configState.mode || 'text';
      return (
        <div className="space-y-6">
          <div className="pb-3 border-b border-[#E6DFD3]">
            <span className="text-base font-bold text-[#111827] block">
              Conversion Mode
            </span>
            <span className="text-xs text-[#6B7280] block mt-0.5">
              Choose how your PDF content is translated into Microsoft Word.
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setConfigState({ ...configState, mode: 'text' })}
              className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                mode === 'text'
                  ? 'bg-white border-[#1D4ED8] ring-2 ring-[#1D4ED8]/20 shadow-xs'
                  : 'bg-[#F7F3EB] border-[#E6DFD3] hover:border-[#1D4ED8]'
              }`}
            >
              <div className="flex items-center gap-2 mb-2">
                <FileText className="w-5 h-5 text-[#1D4ED8]" />
                <span className="font-bold text-sm text-[#111827]">Editable Text & Layout</span>
              </div>
              <p className="text-xs text-[#4B5563] leading-relaxed">
                Reconstructs structured headings, paragraphs, and OCR text into editable Word text. Best for contracts, reports, and essays.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setConfigState({ ...configState, mode: 'visual' })}
              className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                mode === 'visual'
                  ? 'bg-white border-[#1D4ED8] ring-2 ring-[#1D4ED8]/20 shadow-xs'
                  : 'bg-[#F7F3EB] border-[#E6DFD3] hover:border-[#1D4ED8]'
              }`}
            >
              <div className="flex items-center gap-2 mb-2">
                <FileImage className="w-5 h-5 text-[#1D4ED8]" />
                <span className="font-bold text-sm text-[#111827]">Exact Visual Layout</span>
              </div>
              <p className="text-xs text-[#4B5563] leading-relaxed">
                Embeds high-resolution rendered page images into Word pages. Complex tables, diagrams, and certificates look 100% identical.
              </p>
            </button>
          </div>
        </div>
      );
    }

    case 'protect-pdf': {
      const mode = configState.mode || 'protect';
      return (
        <div className="space-y-6">
          <div className="pb-3 border-b border-[#E6DFD3]">
            <span className="text-base font-bold text-[#111827] block">
              Security & Access Control
            </span>
            <span className="text-xs text-[#6B7280] block mt-0.5">
              Choose whether to protect this document with a new password or unlock a secured PDF.
            </span>
          </div>

          {/* Mode Toggle Buttons */}
          <div className="grid grid-cols-2 gap-3 p-1 bg-[#F7F3EB] rounded-xl border border-[#E6DFD3]">
            <button
              type="button"
              onClick={() => setConfigState({ ...configState, mode: 'protect' })}
              className={`flex items-center justify-center gap-2 py-3 px-3 rounded-lg font-bold text-xs sm:text-sm transition-all cursor-pointer ${
                mode === 'protect'
                  ? 'bg-white text-[#1D4ED8] shadow-sm border border-[#E6DFD3]'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <Lock className="w-4 h-4 shrink-0" />
              <span>Protect (Add Password)</span>
            </button>
            <button
              type="button"
              onClick={() => setConfigState({ ...configState, mode: 'unlock' })}
              className={`flex items-center justify-center gap-2 py-3 px-3 rounded-lg font-bold text-xs sm:text-sm transition-all cursor-pointer ${
                mode === 'unlock'
                  ? 'bg-white text-[#1D4ED8] shadow-sm border border-[#E6DFD3]'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <Unlock className="w-4 h-4 shrink-0" />
              <span>Unlock (Remove Password)</span>
            </button>
          </div>

          {/* Password Input Area */}
          <div className="space-y-3">
            <div>
              <label className="text-xs sm:text-sm font-bold text-[#111827] block mb-1.5">
                {mode === 'protect' ? 'Set New Document Password:' : 'Current Document Password:'}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={configState.password || ''}
                  onChange={(e) => setConfigState({ ...configState, password: e.target.value })}
                  placeholder={mode === 'protect' ? 'Create a strong password...' : 'Enter existing password to decrypt...'}
                  className="w-full h-12 pl-4 pr-11 rounded-xl border border-[#E6DFD3] text-sm bg-white text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#1D4ED8]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] p-1 cursor-pointer"
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Mode-specific guidance */}
            <div className="p-3.5 rounded-xl bg-white border border-[#E6DFD3] text-xs text-[#4B5563] space-y-1">
              {mode === 'protect' ? (
                <>
                  <p className="font-semibold text-[#111827]">
                    🔒 Standard AES PDF Encryption
                  </p>
                  <p>
                    Encrypts document contents and restricts copying and editing. Anyone opening the file in Chrome, Edge, or Adobe Acrobat must enter this password.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold text-[#111827]">
                    🔓 Remove PDF Password & Encryption
                  </p>
                  <p>
                    Decrypts the PDF using the current password and exports a clean, permanently unlocked document for unrestricted viewing and printing.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      );
    }

    default:
      return (
        <div className="p-5 rounded-2xl bg-white border border-[#E6DFD3] space-y-2 text-xs sm:text-sm">
          <div className="flex items-center justify-between">
            <span className="font-bold text-[#111827]">Input Document:</span>
            <span className="text-[#6B7280] font-mono truncate max-w-[240px]">{files[0]?.name}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="font-bold text-[#111827]">Processing Mode:</span>
            <span className="text-[#1D4ED8] font-semibold">100% Client-Side Engine</span>
          </div>
        </div>
      );
  }
}
