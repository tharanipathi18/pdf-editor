import React from 'react';
import { Pencil } from 'lucide-react';
import { sanitizeFilenameStem } from '../../utils/formatters';

export default function EditableFileName({
  stem,
  extension = '.pdf',
  onChange,
  compact = false,
  className = '',
  inputWidthClass = '',
}) {
  const normalizedExt = extension && extension.startsWith('.') ? extension : `.${extension || 'pdf'}`;

  const handleInputChange = (e) => {
    const sanitized = sanitizeFilenameStem(e.target.value);
    if (onChange) {
      onChange(sanitized);
    }
  };

  return (
    <label
      onClick={(e) => e.stopPropagation()}
      className={`group flex items-center gap-2 min-w-0 rounded-[14px] border border-[var(--line)] bg-[var(--s2)] focus-within:border-[var(--acc)] transition-colors duration-150 cursor-text ${
        compact ? 'h-9 px-2.5' : 'px-3 py-2'
      } ${className}`}
      title="Click to rename output file"
    >
      <Pencil className="w-3.5 h-3.5 text-[var(--mu)] group-hover:text-[var(--acc)] group-focus-within:text-[var(--acc)] shrink-0 transition-colors duration-150" />
      <input
        type="text"
        value={stem}
        onChange={handleInputChange}
        onKeyDown={(e) => e.stopPropagation()}
        placeholder="document"
        aria-label="Output filename"
        spellCheck={false}
        className={`min-w-0 flex-1 bg-transparent text-xs font-mono font-semibold text-[var(--text-primary)] placeholder-[var(--text-secondary)] border-b border-dashed border-[var(--input-underline)] hover:border-[var(--accent-red)] focus:border-solid focus:border-[var(--accent-red)] outline-none py-0.5 transition-colors duration-150 ${
          inputWidthClass || (compact ? 'w-24 sm:w-36' : 'w-full')
        }`}
      />
      <span className="font-mono text-[11px] font-semibold text-[var(--acc)] bg-[var(--s)] px-1.5 py-0.5 rounded-[8px] border border-[var(--line)] shrink-0 select-none">
        {normalizedExt}
      </span>
    </label>
  );
}
