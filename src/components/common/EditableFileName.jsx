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
      className={`group flex items-center gap-1.5 min-w-0 rounded-lg border border-[#232D29] bg-[#0B0E0D] hover:border-[#2E3B36] focus-within:border-[#10B981] transition-colors duration-150 cursor-text ${
        compact ? 'h-9 px-2.5' : 'px-3 py-2'
      } ${className}`}
      title="Click to rename output file"
    >
      <Pencil className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-[#10B981] group-focus-within:text-[#10B981] shrink-0 transition-colors duration-150" />
      <input
        type="text"
        value={stem}
        onChange={handleInputChange}
        onKeyDown={(e) => e.stopPropagation()}
        placeholder="document"
        aria-label="Output filename"
        spellCheck={false}
        className={`min-w-0 flex-1 bg-transparent text-xs font-mono font-semibold text-[#F9FAFB] placeholder-[#6B7280] border-b border-dashed border-[#4B5563] hover:border-[#10B981] focus:border-solid focus:border-[#10B981] outline-none py-0.5 transition-colors duration-150 ${
          inputWidthClass || (compact ? 'w-28 sm:w-40' : 'w-full')
        }`}
      />
      <span className="font-mono text-[11px] font-bold text-[#10B981] bg-[#1C2421] px-1.5 py-0.5 rounded border border-[#232D29] shrink-0 select-none">
        {normalizedExt}
      </span>
    </label>
  );
}
