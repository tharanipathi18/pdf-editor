import React, { useState, useRef } from 'react';
import { UploadCloud, File, X, AlertCircle, Plus, Check } from 'lucide-react';
import { motion } from 'motion/react';
import { APP_CONFIG } from '../config/appConfig';
import { formatBytes } from '../utils/formatters';

export default function DropZone({
  acceptedTypes = [".pdf"],
  multiple = false,
  files = [],
  onFilesChange
}) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const fileInputRef = useRef(null);

  const acceptedExts = acceptedTypes.map((t) => t.toLowerCase());

  const validateFile = (file) => {
    const maxSizeBytes = APP_CONFIG.maxFileSizeMB * 1024 * 1024;
    if (file.size > maxSizeBytes) {
      return `"${file.name}" exceeds the ${APP_CONFIG.maxFileSizeMB} MB size limit.`;
    }

    const fileName = file.name.toLowerCase();
    const fileType = file.type.toLowerCase();
    
    const isValid = acceptedExts.some((pattern) => {
      if (pattern.startsWith('.')) {
        return fileName.endsWith(pattern);
      }
      return fileType.includes(pattern) || fileType === pattern;
    });

    if (!isValid) {
      return `"${file.name}" is not a supported file format (${acceptedTypes.join(', ')}).`;
    }

    return null;
  };

  const handleFiles = (incomingFileList) => {
    setErrorMsg(null);
    const newFiles = Array.from(incomingFileList);
    if (!newFiles.length) return;

    const validated = [];
    for (const f of newFiles) {
      const err = validateFile(f);
      if (err) {
        setErrorMsg(err);
        return;
      }
      validated.push(f);
    }

    if (multiple) {
      const merged = [...files, ...validated];
      onFilesChange(merged);
    } else {
      onFilesChange([validated[0]]);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    if (e.dataTransfer && e.dataTransfer.files) {
      handleFiles(e.dataTransfer.files);
    }
  };

  const removeFile = (index) => {
    const updated = files.filter((_, idx) => idx !== index);
    onFilesChange(updated);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const clearAllFiles = () => {
    onFilesChange([]);
    setErrorMsg(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const openFileDialog = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const acceptAttribute = acceptedTypes.join(',');

  return (
    <div className="w-full space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        multiple={multiple}
        accept={acceptAttribute}
        onChange={(e) => handleFiles(e.target.files)}
        className="hidden"
      />

      {/* Main Swiss Minimalist Drag & Drop Surface with comfortable Medium Proportions */}
      <div
        onDragOver={handleDragOver}
        onDragEnter={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={openFileDialog}
        className={`relative cursor-pointer rounded-2xl border-2 border-dashed bg-white min-h-[300px] p-8 sm:p-12 flex flex-col items-center justify-center text-center transition-all duration-150 select-none shadow-xs ${
          isDragOver
            ? 'border-black bg-gray-50/80 scale-[1.005]'
            : 'border-gray-300 hover:border-black'
        }`}
      >
        <div className="flex flex-col items-center justify-center space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-gray-50 border border-gray-200 flex items-center justify-center text-gray-800 shadow-xs">
            <UploadCloud className="w-8 h-8 text-black" />
          </div>

          <div className="space-y-1.5">
            <h3 className="text-lg sm:text-xl font-extrabold text-[#0A0A0A] tracking-tight">
              Select or drop {multiple ? 'PDF files' : 'a PDF file'}
            </h3>
            <p className="text-xs sm:text-sm text-gray-500">
              Supports {acceptedTypes.join(', ')} • Up to {APP_CONFIG.maxFileSizeMB} MB per file
            </p>
          </div>

          {/* Primary Solid Black CTA Button with Medium Proportions (h-12 px-7 text-base) */}
          <motion.button
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.98 }}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openFileDialog();
            }}
            className="inline-flex items-center gap-2.5 h-12 px-7 rounded-xl font-bold text-sm sm:text-base bg-[#0A0A0A] text-white hover:bg-[#BDEB7F] hover:text-[#0A0A0A] transition-all shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Select {multiple ? 'Files' : 'File'}</span>
          </motion.button>
        </div>
      </div>

      {/* Error alert */}
      {errorMsg && (
        <div className="flex items-center justify-between p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
          <button
            onClick={() => setErrorMsg(null)}
            className="p-1 hover:text-red-900 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Selected file list */}
      {files.length > 0 && (
        <div className="p-5 rounded-xl bg-white border border-gray-200 space-y-3 shadow-xs">
          <div className="flex items-center justify-between text-xs sm:text-sm pb-2.5 border-b border-gray-100">
            <span className="font-semibold text-gray-900 flex items-center gap-2">
              <Check className="w-4 h-4 text-[#10B981]" />
              {files.length} {files.length === 1 ? 'file ready' : 'files ready'}
            </span>
            <div className="flex items-center gap-3">
              {multiple && (
                <button
                  type="button"
                  onClick={openFileDialog}
                  className="flex items-center gap-1 font-semibold text-black hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add files
                </button>
              )}
              <button
                type="button"
                onClick={clearAllFiles}
                className="text-gray-400 hover:text-red-600 transition-colors"
              >
                Clear all
              </button>
            </div>
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {files.map((file, idx) => (
              <div
                key={`${file.name}-${idx}`}
                className="flex items-center justify-between p-3 rounded-lg border border-gray-100 bg-gray-50/70 text-xs sm:text-sm text-gray-800"
              >
                <div className="flex items-center gap-3 min-w-0 pr-2">
                  <div className="w-8 h-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center shrink-0">
                    <File className="w-4 h-4 text-gray-700" />
                  </div>
                  <div className="truncate">
                    <p className="font-semibold text-gray-900 truncate">{file.name}</p>
                    <p className="text-[11px] text-gray-400">{formatBytes(file.size)}</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeFile(idx);
                  }}
                  className="p-1.5 rounded-md text-gray-400 hover:text-red-600 hover:bg-gray-100 transition-colors"
                  title="Remove file"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
