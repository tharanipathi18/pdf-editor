import React, { useEffect, useState } from 'react';
import { FileText, ArrowLeft, ArrowRight, X } from 'lucide-react';
import { formatBytes } from '../../utils/formatters';
import { loadPdfDocument, renderPageToCanvas } from '../../engines/pdfjsSetup';

export default function FilePreviewCard({
  file,
  index,
  total,
  showReorder = false,
  onMove,
  onRemove,
}) {
  const [previewUrl, setPreviewUrl] = useState(null);
  const [pageCount, setPageCount] = useState(null);

  const lowerName = (file?.name || '').toLowerCase();
  const isPdf = lowerName.endsWith('.pdf') || file?.type === 'application/pdf';
  const isImage =
    file?.type?.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(lowerName);

  useEffect(() => {
    let isCancelled = false;
    let objectUrl = null;
    let pdfDoc = null;

    if (isImage) {
      objectUrl = URL.createObjectURL(file);
      queueMicrotask(() => {
        if (!isCancelled) setPreviewUrl(objectUrl);
      });
    } else if (isPdf) {
      file
        .arrayBuffer()
        .then((buf) => loadPdfDocument(buf))
        .then(async (doc) => {
          pdfDoc = doc;
          if (isCancelled) return;
          setPageCount(doc.numPages);
          const canvas = await renderPageToCanvas(doc, 1, 0.4);
          if (!isCancelled) {
            setPreviewUrl(canvas.toDataURL('image/jpeg', 0.8));
          }
          canvas.width = 0;
          canvas.height = 0;
        })
        .catch(() => {
          // Leave clean fallback icon preview when encrypted or unparseable
        });
    }

    return () => {
      isCancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (pdfDoc) {
        try {
          pdfDoc.destroy?.();
        } catch {
          // ignore
        }
      }
    };
  }, [file, isImage, isPdf]);

  return (
    <div className="group relative rounded-[18px] bg-[var(--s)] border border-[var(--line)] p-3 flex flex-col justify-between gap-3">
      <button
        type="button"
        onClick={() => onRemove(index)}
        aria-label={`Remove ${file.name}`}
        className="absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full bg-[var(--bg)]/90 border border-[var(--line)] text-[var(--mu)] hover:bg-[var(--acc)] hover:text-[var(--ink)] hover:border-[var(--acc)] flex items-center justify-center transition-colors duration-150 cursor-pointer"
      >
        <X className="w-3.5 h-3.5" strokeWidth={2} />
      </button>

      {showReorder && (
        <span className="absolute top-2.5 left-2.5 z-10 px-2 py-0.5 rounded-[99px] bg-[var(--bg)]/90 border border-[var(--line)] font-mono text-[10px] font-semibold text-[var(--acc)]">
          #{index + 1}
        </span>
      )}

      <div className="w-full aspect-[1/1.28] rounded-[12px] bg-[var(--s2)] border border-[var(--line)] overflow-hidden flex items-center justify-center">
        {previewUrl ? (
          <img
            src={previewUrl}
            alt={file.name}
            className="w-full h-full object-contain bg-[#FAF8F5]"
          />
        ) : (
          <div className="flex flex-col items-center gap-2 text-[var(--mu)] px-2 text-center">
            <FileText className="w-8 h-8 text-[var(--acc)]" strokeWidth={1.5} />
            <span className="font-mono text-[10px] uppercase tracking-wider">
              {lowerName.endsWith('.docx') || lowerName.endsWith('.doc')
                ? 'WORD'
                : lowerName.endsWith('.pptx') || lowerName.endsWith('.ppt')
                  ? 'PPT'
                  : 'PDF'}
            </span>
          </div>
        )}
      </div>

      <div className="min-w-0 space-y-1">
        <p className="text-xs font-semibold text-[var(--tx)] truncate" title={file.name}>
          {file.name}
        </p>
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] text-[var(--mu)]">
            {formatBytes(file.size)}
            {pageCount ? ` • ${pageCount}p` : ''}
          </span>

          {showReorder && total > 1 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={index === 0}
                onClick={() => onMove(index, -1)}
                aria-label="Move earlier"
                className="w-6 h-6 rounded-[8px] bg-[var(--s2)] text-[var(--mu)] hover:text-[var(--tx)] disabled:opacity-25 flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={index === total - 1}
                onClick={() => onMove(index, 1)}
                aria-label="Move later"
                className="w-6 h-6 rounded-[8px] bg-[var(--s2)] text-[var(--mu)] hover:text-[var(--tx)] disabled:opacity-25 flex items-center justify-center cursor-pointer"
              >
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
