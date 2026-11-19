import React, { useState, useRef } from 'react';
import {
  UploadCloud,
  FileText,
  CheckCircle,
  X,
  ArrowRight,
  AlertCircle,
  FileType,
  Sparkles,
  ShieldCheck
} from 'lucide-react';

export default function UploadView({
  setActiveTab,
  showToast,
  uploadedFiles,
  setUploadedFiles,
  setDocumentBeingScreened,
  currentUser
}) {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef(null);

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files);
    processFiles(files);
  };

  const handleFileChange = (e) => {
    const files = Array.from(e.target.files || []);
    processFiles(files);
  };

  const processFiles = (files) => {
    if (!files.length) return;

    const newEntries = files.map((file, idx) => {
      const ext = file.name.split('.').pop().toUpperCase();
      const sizeMB = (file.size / (1024 * 1024)).toFixed(1) + ' MB';

      return {
        id: `prm-up-${Date.now()}-${idx}`,
        name: file.name,
        type: ['PDF', 'DOCX', 'JPG', 'PNG'].includes(ext) ? ext : 'PDF',
        size: sizeMB,
        status: 'Uploaded',
        progress: 100
      };
    });

    setUploadedFiles((prev) => [...prev, ...newEntries]);
    showToast(`Added ${files.length} document(s) to PRAMAAN queue`, 'success');
  };

  const removeFile = (id) => {
    setUploadedFiles((prev) => prev.filter((f) => f.id !== id));
    showToast('Document removed from queue', 'info');
  };

  const handleStartScreening = () => {
    if (uploadedFiles.length === 0) {
      showToast('Please upload at least one document to screen', 'warning');
      return;
    }
    const docToScreen = uploadedFiles[0];
    setDocumentBeingScreened(docToScreen);
    setActiveTab('progress');
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
          PRAMAAN Document Ingestion
        </h1>
        <p className="text-slate-500 text-sm mt-1">
          Upload documents for automated OCR text extraction, tamper detection, and compliance rule verification.
        </p>
      </div>

      {/* Drag & Drop Zone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`bg-white rounded-3xl border-2 border-dashed p-10 lg:p-14 text-center cursor-pointer transition-all duration-200 group relative ${
          isDragging
            ? 'border-indigo-600 bg-indigo-50/40 scale-[1.01]'
            : 'border-slate-200 hover:border-indigo-400 hover:bg-slate-50/40 shadow-xs'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.doc,.jpg,.jpeg,.png"
          onChange={handleFileChange}
          className="hidden"
        />

        <div className="max-w-md mx-auto flex flex-col items-center">
          <div className="w-16 h-16 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 mb-4 group-hover:scale-110 group-hover:bg-indigo-100 transition-all duration-200 shadow-xs">
            <UploadCloud className="w-8 h-8 stroke-[1.8]" />
          </div>

          <h3 className="font-bold text-slate-900 text-base lg:text-lg mb-1">
            Drag and drop your files here
          </h3>
          <p className="text-slate-400 text-xs font-medium mb-4">or</p>

          <button
            type="button"
            className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-semibold text-xs shadow-md shadow-indigo-500/25 transition-all group-hover:shadow-lg group-hover:shadow-indigo-500/35"
          >
            Browse Files
          </button>

          <p className="text-[11px] text-slate-400 mt-5 font-medium">
            Max file size: 10MB per file <span className="mx-1">|</span> Supported formats: PDF, DOCX, JPG, PNG
          </p>
        </div>
      </div>

      {/* Selected Files List */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6">
        <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
          <h2 className="font-bold text-sm text-slate-900 flex items-center gap-2">
            <span>Documents Queued for Verification</span>
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-600 border border-indigo-200/60">
              {uploadedFiles.length}
            </span>
          </h2>

          {uploadedFiles.length > 0 && (
            <button
              onClick={() => {
                setUploadedFiles([]);
                showToast('Cleared queue', 'info');
              }}
              className="text-xs text-slate-400 hover:text-rose-600 transition-colors"
            >
              Clear all
            </button>
          )}
        </div>

        {uploadedFiles.length === 0 ? (
          <div className="py-8 text-center text-slate-400 text-xs">
            No documents selected yet. Drag & drop files above or click browse to start.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {uploadedFiles.map((file) => {
              const isUploading = file.status === 'Uploading';
              return (
                <div
                  key={file.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 border border-indigo-100">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {file.name}
                      </p>
                      <span className="text-[11px] text-slate-400 font-medium">
                        {file.size}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 sm:justify-end">
                    {isUploading ? (
                      <div className="flex items-center gap-3 w-40">
                        <div className="flex-1 bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div
                            className="bg-indigo-600 h-full rounded-full transition-all duration-300"
                            style={{ width: `${file.progress || 65}%` }}
                          />
                        </div>
                        <span className="text-[11px] font-semibold text-indigo-600 whitespace-nowrap">
                          {file.progress || 65}%
                        </span>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/60">
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                        Ready to Screen
                      </span>
                    )}

                    <button
                      onClick={() => removeFile(file.id)}
                      className="text-slate-400 hover:text-rose-500 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
                      title="Remove file"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Start AI Screening Button */}
        <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end">
          <button
            onClick={handleStartScreening}
            disabled={uploadedFiles.length === 0}
            className={`px-6 py-3 rounded-xl font-semibold text-xs flex items-center gap-2 transition-all shadow-md ${
              uploadedFiles.length > 0
                ? 'bg-gradient-to-r from-indigo-600 via-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white shadow-indigo-500/25 hover:shadow-indigo-500/35 active:scale-[0.99]'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
            }`}
          >
            <span>Start PRAMAAN AI Screening</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
