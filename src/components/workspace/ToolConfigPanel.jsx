import React, { useState, useEffect } from 'react';
import {
  RotateCw,
  Trash2,
  Loader2,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  FileText,
  FileImage,
  Check,
} from 'lucide-react';
import { getPdfThumbnails } from '../../engines';

const COMPRESS_LEVELS = [
  { id: 'low', label: 'Less', desc: 'High clarity with gentle size reduction' },
  { id: 'recommended', label: 'Recommended', desc: 'Balanced size & crisp vector text' },
  { id: 'extreme', label: 'Extreme', desc: 'Maximum compression via raster pass' },
];

export default function ToolConfigPanel({
  tool,
  files,
  configState,
  setConfigState,
  renderPart = 'options',
}) {
  const [showPassword, setShowPassword] = useState(false);
  const [thumbnails, setThumbnails] = useState([]);
  const [isLoadingThumbnails, setIsLoadingThumbnails] = useState(
    tool.id === 'organize-pdf' && files.length > 0
  );

  useEffect(() => {
    let isCancelled = false;
    if (tool.id === 'organize-pdf' && renderPart === 'organize-grid' && files.length > 0) {
      queueMicrotask(() => {
        if (!isCancelled) setIsLoadingThumbnails(true);
      });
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
        .catch(() => {
          if (!isCancelled) setIsLoadingThumbnails(false);
        });
    }
    return () => {
      isCancelled = true;
    };
  }, [tool.id, renderPart, files, setConfigState]);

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

  if (renderPart === 'organize-grid' && tool.id === 'organize-pdf') {
    if (isLoadingThumbnails) {
      return (
        <div className="py-16 flex flex-col items-center justify-center rounded-[18px] bg-[var(--s)] border border-[var(--line)] text-[var(--acc)] text-sm space-y-3">
          <Loader2 className="w-7 h-7 animate-spin" />
          <span className="font-semibold text-[var(--tx)]">Rendering page previews...</span>
        </div>
      );
    }

    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {(configState.pagesConfig || []).map((pageConfig, idx) => {
          const thumb = thumbnails[pageConfig.originalIndex];
          if (!thumb) return null;
          return (
            <div
              key={`${pageConfig.originalIndex}-${idx}`}
              className="min-w-0 relative rounded-[18px] border border-[var(--line)] bg-[var(--s)] p-3 flex flex-col justify-between gap-2.5"
            >
              <button
                type="button"
                onClick={() => deleteOrganizePage(idx)}
                aria-label={`Remove page ${pageConfig.originalIndex + 1}`}
                className="absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full bg-[var(--bg)]/90 border border-[var(--line)] text-[var(--mu)] hover:bg-[var(--acc)] hover:text-[var(--ink)] hover:border-[var(--acc)] flex items-center justify-center transition-colors duration-150 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              <div className="w-full aspect-[1/1.28] bg-[#FAF8F5] rounded-[12px] flex items-center justify-center overflow-hidden border border-[var(--line)]">
                <img
                  src={thumb.dataUrl}
                  alt={`Page ${pageConfig.originalIndex + 1}`}
                  className="max-h-full max-w-full object-contain transition-transform duration-150"
                  style={{ transform: `rotate(${pageConfig.rotation}deg)` }}
                />
              </div>

              <div className="flex items-center justify-between text-xs pt-0.5">
                <span className="font-mono font-semibold text-[var(--tx)]">
                  Page {pageConfig.originalIndex + 1}
                </span>
                <button
                  type="button"
                  onClick={() => rotateOrganizePage(idx)}
                  className="px-2 py-1 rounded-[10px] bg-[var(--s2)] border border-[var(--line)] hover:border-[var(--acc)] text-[var(--mu)] hover:text-[var(--tx)] inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors duration-150"
                  title="Rotate 90°"
                >
                  <RotateCw className="w-3 h-3" />
                  <span>{pageConfig.rotation}°</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  switch (tool.id) {
    case 'compress-pdf': {
      const selectedLevel = configState.level || 'recommended';
      return (
        <div className="space-y-2.5">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--mu)] block">
            Compression level
          </span>
          <div className="flex flex-col gap-2">
            {COMPRESS_LEVELS.map((tier) => {
              const active = selectedLevel === tier.id;
              return (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => setConfigState({ ...configState, level: tier.id })}
                  className={`w-full p-3.5 rounded-[14px] border text-left flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer ${
                    active
                      ? 'bg-[var(--s2)] border-[var(--acc)]'
                      : 'bg-[var(--bg-primary)] border-[var(--border-subtle)] hover:border-[var(--card-hover-border)]'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="text-sm font-semibold text-[var(--tx)] block">
                      {tier.label}
                    </span>
                    <span className="text-xs text-[var(--mu)] block mt-0.5">{tier.desc}</span>
                  </div>
                  <span
                    className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-[var(--acc)] border-[var(--acc)] text-[var(--ink)]'
                        : 'border-[var(--line)]'
                    }`}
                  >
                    {active && <Check className="w-3 h-3 stroke-[3]" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    case 'split-pdf': {
      const splitMode = configState.splitMode || 'range';
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[14px] bg-[var(--bg)] border border-[var(--line)]">
            <button
              type="button"
              onClick={() => setConfigState({ ...configState, splitMode: 'range' })}
              className={`py-2 px-2.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
                splitMode === 'range'
                  ? 'bg-[var(--s2)] text-[var(--tx)]'
                  : 'text-[var(--mu)] hover:text-[var(--tx)]'
              }`}
            >
              Page range
            </button>
            <button
              type="button"
              onClick={() => setConfigState({ ...configState, splitMode: 'all' })}
              className={`py-2 px-2.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
                splitMode === 'all'
                  ? 'bg-[var(--s2)] text-[var(--tx)]'
                  : 'text-[var(--mu)] hover:text-[var(--tx)]'
              }`}
            >
              Every page
            </button>
          </div>

          {splitMode === 'range' && (
            <div className="space-y-1.5">
              <label
                htmlFor="split-range-input"
                className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--mu)] block"
              >
                Page ranges
              </label>
              <input
                id="split-range-input"
                type="text"
                value={configState.range ?? '1-3'}
                onChange={(e) => setConfigState({ ...configState, range: e.target.value })}
                placeholder="e.g. 1-3, 5, 8-10"
                className="w-full h-11 px-3.5 rounded-[14px] border border-[var(--line)] bg-[var(--bg)] text-[var(--tx)] text-sm font-mono focus:outline-none focus:border-[var(--acc)]"
              />
              <p className="text-[11px] text-[var(--mu)]">
                Separate pages or ranges with commas.
              </p>
            </div>
          )}
        </div>
      );
    }

    case 'protect-pdf': {
      const mode = configState.mode || 'protect';
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[14px] bg-[var(--bg)] border border-[var(--line)]">
            <button
              type="button"
              onClick={() => setConfigState({ ...configState, mode: 'protect' })}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'protect'
                  ? 'bg-[var(--s2)] text-[var(--tx)]'
                  : 'text-[var(--mu)] hover:text-[var(--tx)]'
              }`}
            >
              <Lock className="w-3.5 h-3.5 text-[var(--acc)]" />
              <span>Protect</span>
            </button>
            <button
              type="button"
              onClick={() => setConfigState({ ...configState, mode: 'unlock' })}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'unlock'
                  ? 'bg-[var(--s2)] text-[var(--tx)]'
                  : 'text-[var(--mu)] hover:text-[var(--tx)]'
              }`}
            >
              <Unlock className="w-3.5 h-3.5 text-[var(--acc)]" />
              <span>Unlock</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="protect-password-input"
              className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--mu)] block"
            >
              {mode === 'protect' ? 'Document password' : 'Current password'}
            </label>
            <div className="relative">
              <input
                id="protect-password-input"
                type={showPassword ? 'text' : 'password'}
                value={configState.password || ''}
                onChange={(e) => setConfigState({ ...configState, password: e.target.value })}
                placeholder={mode === 'protect' ? 'Enter password to lock...' : 'Enter password to unlock...'}
                className="w-full h-11 pl-3.5 pr-10 rounded-[14px] border border-[var(--line)] bg-[var(--bg)] text-[var(--tx)] text-sm placeholder-[var(--mu)] focus:outline-none focus:border-[var(--acc)]"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--mu)] hover:text-[var(--tx)] p-1 cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      );
    }

    case 'watermark-pdf':
      return (
        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <label
              htmlFor="watermark-text-input"
              className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--mu)] block"
            >
              Watermark text
            </label>
            <input
              id="watermark-text-input"
              type="text"
              value={configState.watermarkText ?? 'CONFIDENTIAL'}
              onChange={(e) => setConfigState({ ...configState, watermarkText: e.target.value })}
              placeholder="e.g. CONFIDENTIAL"
              className="w-full h-11 px-3.5 rounded-[14px] border border-[var(--line)] bg-[var(--bg)] text-[var(--tx)] text-sm focus:outline-none focus:border-[var(--acc)]"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="font-mono text-[10px] uppercase tracking-wider text-[var(--mu)] block">
                Angle
              </label>
              <select
                value={configState.angle || 'diagonal'}
                onChange={(e) => setConfigState({ ...configState, angle: e.target.value })}
                className="w-full h-10 px-2.5 rounded-[14px] border border-[var(--line)] bg-[var(--bg)] text-xs text-[var(--tx)] focus:outline-none focus:border-[var(--acc)]"
              >
                <option value="diagonal">Diagonal</option>
                <option value="horizontal">Horizontal</option>
                <option value="vertical">Vertical</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-mono text-[10px] uppercase tracking-wider text-[var(--mu)] block">
                Page numbers
              </label>
              <select
                value={configState.pageNumbers || 'bottom-center'}
                onChange={(e) => setConfigState({ ...configState, pageNumbers: e.target.value })}
                className="w-full h-10 px-2.5 rounded-[14px] border border-[var(--line)] bg-[var(--bg)] text-xs text-[var(--tx)] focus:outline-none focus:border-[var(--acc)]"
              >
                <option value="bottom-center">Bottom center</option>
                <option value="bottom-right">Bottom right</option>
                <option value="none">None</option>
              </select>
            </div>
          </div>
        </div>
      );

    case 'pdf-to-word': {
      const mode = configState.mode || 'text';
      return (
        <div className="space-y-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--mu)] block">
            Conversion mode
          </span>
          <div className="flex flex-col gap-2">
            {[
              { id: 'text', label: 'Editable text & flow', Icon: FileText },
              { id: 'visual', label: 'Exact visual layout', Icon: FileImage },
            ].map((item) => {
              const active = mode === item.id;
              const ItemIcon = item.Icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setConfigState({ ...configState, mode: item.id })}
                  className={`w-full p-3 rounded-[14px] border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--s2)] border-[var(--acc)] text-[var(--tx)]'
                      : 'bg-[var(--bg)] border-[var(--line)] text-[var(--mu)] hover:text-[var(--tx)]'
                  }`}
                >
                  <ItemIcon className="w-4 h-4 text-[var(--acc)] shrink-0" />
                  <span className="text-xs font-semibold">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    default:
      return null;
  }
}
