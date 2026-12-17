import React, { useState, useRef, useEffect } from 'react';
import {
  UploadCloud,
  FileText,
  CheckCircle,
  X,
  ArrowRight,
  Image as ImageIcon,
  RefreshCw,
  Tag,
  Loader2,
  ShieldCheck,
  AlertTriangle,
  Camera
} from 'lucide-react';
import { api, normalizeDocument } from '../api/client';
import { DOCUMENT_TYPE_GROUPS } from '../data/documentTypes';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT_RE = /\.(pdf|jpe?g|png)$/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|heic|heif|bmp|gif)$/i;
const MAX_CAMERA_EDGE = 2200;

function isValidUploadFile(file) {
  if (!file) return 'No file selected';
  if (!ALLOWED_EXT_RE.test(file.name || '')) {
    return `"${file.name}" is not supported. Please choose a PDF, JPG, or PNG file.`;
  }
  if (file.size > MAX_FILE_BYTES) {
    return `"${file.name}" exceeds the 10MB file size limit.`;
  }
  return null;
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Unable to decode image'));
    };
    img.src = url;
  });
}

async function normalizeMobilePhotoIfNeeded(file) {
  if (!file) return file;
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  if (isPdf) return file;

  const isImage = Boolean(file.type?.startsWith('image/')) || IMAGE_EXT_RE.test(file.name || '');
  if (!isImage) return file;

  const hasAllowedExt = ALLOWED_EXT_RE.test(file.name || '');
  if (hasAllowedExt && file.size <= MAX_FILE_BYTES) {
    return file;
  }

  let bitmap = null;
  let imgEl = null;
  try {
    let width = 0;
    let height = 0;
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
    } else {
      imgEl = await loadImageElement(file);
      width = imgEl.naturalWidth || imgEl.width;
      height = imgEl.naturalHeight || imgEl.height;
    }

    if (!width || !height) return file;

    const scale = Math.min(1, MAX_CAMERA_EDGE / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(bitmap || imgEl, 0, 0, targetW, targetH);

    let blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.9));
    if (blob && blob.size > 8.5 * 1024 * 1024) {
      blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.78));
    }
    if (!blob) return file;

    const baseName = (file.name || `camera_${Date.now()}`).replace(/\.[^.]+$/, '') || `camera_${Date.now()}`;
    return new File([blob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: file.lastModified || Date.now()
    });
  } catch {
    return file;
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function UploadView({
  setActiveTab,
  showToast,
  uploadedFiles,
  setUploadedFiles,
  setDocumentBeingScreened,
  onUploadComplete
}) {
  const [docTypeHint, setDocTypeHint] = useState('');
  const [frontFile, setFrontFile] = useState(null);
  const [backFile, setBackFile] = useState(null);
  const [frontPreviewUrl, setFrontPreviewUrl] = useState(null);
  const [backPreviewUrl, setBackPreviewUrl] = useState(null);
  const [frontDrag, setFrontDrag] = useState(false);
  const [backDrag, setBackDrag] = useState(false);

  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const frontInputRef = useRef(null);
  const frontCameraRef = useRef(null);
  const backInputRef = useRef(null);
  const backCameraRef = useRef(null);
  const batchInputRef = useRef(null);

  useEffect(() => {
    if (!frontFile || !frontFile.type?.startsWith('image/')) {
      setFrontPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(frontFile);
    setFrontPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [frontFile]);

  useEffect(() => {
    if (!backFile || !backFile.type?.startsWith('image/')) {
      setBackPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(backFile);
    setBackPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [backFile]);

  // Poll OCR processing and classification status for session items still processing
  const hasProcessingItem = uploadedFiles.some((f) => f.rawStatus === 'processing' || f.rawStatus === 'pending');
  useEffect(() => {
    if (!hasProcessingItem) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      const pending = uploadedFiles.filter((f) => f.rawStatus === 'processing' || f.rawStatus === 'pending');
      for (const item of pending) {
        try {
          const res = await api.screening.getByDocumentId(item.id);
          if (!cancelled && res?.document) {
            const norm = normalizeDocument(res.document);
            setUploadedFiles((prev) => prev.map((p) => (p.id === norm.id ? norm : p)));
            if (norm.rawStatus !== 'processing' && norm.rawStatus !== 'pending' && onUploadComplete) {
              onUploadComplete();
            }
          }
        } catch {
          // ignore transient poll error
        }
      }
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasProcessingItem, uploadedFiles, setUploadedFiles, onUploadComplete]);

  const assignSideFile = async (side, fileList) => {
    const arr = Array.from(fileList || []);
    if (arr.length === 0) return;

    // If user drops 2 files onto Front side together, auto-assign Front + Back
    if (side === 'front' && arr.length >= 2) {
      const f1 = await normalizeMobilePhotoIfNeeded(arr[0]);
      const f2 = await normalizeMobilePhotoIfNeeded(arr[1]);
      const err1 = isValidUploadFile(f1);
      const err2 = isValidUploadFile(f2);
      if (err1) return showToast(err1, 'error');
      if (err2) return showToast(err2, 'error');
      setFrontFile(f1);
      setBackFile(f2);
      showToast('Assigned Front and Back sides from your 2 selected files.', 'info');
      return;
    }

    const file = await normalizeMobilePhotoIfNeeded(arr[0]);
    const err = isValidUploadFile(file);
    if (err) {
      showToast(err, 'error');
      return;
    }
    if (side === 'front') setFrontFile(file);
    else setBackFile(file);
  };

  const handleSubmitTwoSided = async () => {
    if (!frontFile && !backFile) {
      showToast('Please select at least a Front or Back document file', 'warning');
      return;
    }
    setIsUploading(true);
    setUploadProgress(5);
    try {
      const res = await api.documents.uploadTwoSided({
        frontFile,
        backFile,
        docTypeHint,
        onProgress: (pct) => setUploadProgress(pct)
      });
      setUploadProgress(100);
      const created = (res.documents || []).map(normalizeDocument);
      setUploadedFiles((prev) => [...created, ...prev]);
      setFrontFile(null);
      setBackFile(null);
      showToast(
        frontFile && backFile
          ? 'Front & Back uploaded together. Running unified OCR & classification.'
          : 'Document uploaded. Running OCR & classification.',
        'success'
      );
      if (onUploadComplete) await onUploadComplete();
    } catch (err) {
      showToast(err.message || 'Upload failed', 'error');
    } finally {
      setIsUploading(false);
      setTimeout(() => setUploadProgress(0), 600);
    }
  };

  const handleBatchFiles = async (e) => {
    const rawFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (!rawFiles.length) return;
    const files = await Promise.all(rawFiles.map((f) => normalizeMobilePhotoIfNeeded(f)));
    for (const f of files) {
      const err = isValidUploadFile(f);
      if (err) return showToast(err, 'error');
    }
    setIsUploading(true);
    setUploadProgress(20);
    try {
      const res = await api.documents.uploadFiles(files, '', { docTypeHint });
      setUploadProgress(100);
      const created = (res.documents || []).map(normalizeDocument);
      setUploadedFiles((prev) => [...created, ...prev]);
      showToast(`Uploaded ${created.length} separate document(s). Screening started.`, 'success');
      if (onUploadComplete) await onUploadComplete();
    } catch (err) {
      showToast(err.message || 'Batch upload failed', 'error');
    } finally {
      setIsUploading(false);
      setTimeout(() => setUploadProgress(0), 600);
    }
  };

  const removeFile = async (id) => {
    try {
      await api.documents.delete(id);
      setUploadedFiles((prev) => prev.filter((f) => f.id !== id));
      if (onUploadComplete) await onUploadComplete();
      showToast('Document deleted', 'info');
    } catch (err) {
      showToast(err.message || 'Failed to delete document', 'error');
    }
  };

  const handleStartScreening = () => {
    if (uploadedFiles.length === 0) {
      showToast('Please upload at least one document to screen', 'warning');
      return;
    }
    const docToScreen = uploadedFiles[0];
    setDocumentBeingScreened({
      documentId: docToScreen.id,
      name: docToScreen.name,
      type: docToScreen.type,
      size: docToScreen.size
    });
    setActiveTab('progress');
  };

  const renderSideSlot = ({
    side,
    title,
    subtitle,
    file,
    previewUrl,
    inputRef,
    cameraRef,
    isDrag,
    setDrag,
    onClear
  }) => (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        assignSideFile(side, e.dataTransfer.files);
      }}
      className={`rounded-2xl border-2 border-dashed p-5 transition-all flex flex-col justify-between min-h-[250px] ${
        isDrag
          ? 'border-indigo-600 bg-indigo-50/40 scale-[1.01]'
          : file
          ? 'border-indigo-300 bg-indigo-50/15'
          : 'border-slate-200 bg-white hover:border-indigo-400 hover:bg-slate-50/40'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        multiple={side === 'front'}
        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
        onChange={(e) => {
          assignSideFile(side, e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          assignSideFile(side, e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />

      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="font-bold text-slate-900 text-sm">{title}</h3>
          <p className="text-[11px] text-slate-500">{subtitle}</p>
        </div>
        {file && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              className="px-2 py-1 rounded-lg border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-indigo-700 text-[11px] font-semibold inline-flex items-center gap-1"
              title="Retake with Camera"
            >
              <Camera className="w-3 h-3" />
              <span className="hidden sm:inline">Camera</span>
            </button>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Replace</span>
            </button>
            <button
              type="button"
              onClick={onClear}
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
              title="Remove file"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {file ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2.5 bg-white rounded-xl border border-slate-200/80 p-3">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={`${title} preview`}
              className="max-h-36 w-auto max-w-full rounded-lg object-contain border border-slate-100"
            />
          ) : (
            <div className="w-14 h-14 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-100">
              <FileText className="w-7 h-7" />
            </div>
          )}
          <div className="text-center max-w-full">
            <p className="text-xs font-semibold text-slate-800 truncate max-w-[240px]" title={file.name}>
              {file.name}
            </p>
            <span className="text-[11px] text-slate-400">{formatSize(file.size)}</span>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center text-center py-5 gap-3">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex flex-col items-center justify-center cursor-pointer group"
          >
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 mb-2.5 group-hover:scale-105 transition-transform">
              {side === 'front' ? <UploadCloud className="w-6 h-6" /> : <ImageIcon className="w-6 h-6" />}
            </div>
            <span className="text-xs font-bold text-slate-800">
              Choose or drop {side === 'front' ? 'Front image / PDF' : 'Back image (optional)'}
            </span>
            <span className="text-[11px] text-slate-400 mt-0.5">
              JPG, PNG, or PDF · Max 10MB
            </span>
          </button>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Take Photo</span>
            </button>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Browse Files</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
          PRAMAAN Document Ingestion
        </h1>
        <p className="text-slate-500 text-sm mt-1">
          Upload front (and optional back) photos for unified OCR extraction, document classification, and compliance validation.
        </p>
      </div>

      {/* Document Type Hint + Front & Back Upload Card */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
              <Tag className="w-4 h-4" />
            </div>
            <div>
              <label htmlFor="doc-type-hint" className="block text-xs font-bold text-slate-800">
                Document Type (Optional Hint)
              </label>
              <p className="text-[11px] text-slate-500">
                Leave on Auto-detect unless you want to guide classification.
              </p>
            </div>
          </div>

          <select
            id="doc-type-hint"
            value={docTypeHint}
            onChange={(e) => setDocTypeHint(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-medium sm:w-72"
          >
            <option value="">Auto-detect (Recommended)</option>
            {DOCUMENT_TYPE_GROUPS.map((grp) => (
              <optgroup key={grp.group} label={grp.group}>
                {grp.options.map((opt) => (
                  <option key={`${grp.group}-${opt.value}`} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {renderSideSlot({
            side: 'front',
            title: '1. Front Side',
            subtitle: 'Primary side (or single-sided document / PDF)',
            file: frontFile,
            previewUrl: frontPreviewUrl,
            inputRef: frontInputRef,
            cameraRef: frontCameraRef,
            isDrag: frontDrag,
            setDrag: setFrontDrag,
            onClear: () => setFrontFile(null)
          })}

          {renderSideSlot({
            side: 'back',
            title: '2. Back Side (Optional)',
            subtitle: 'For 2-sided IDs like Aadhaar, Voter ID, Driving Licence, RC',
            file: backFile,
            previewUrl: backPreviewUrl,
            inputRef: backInputRef,
            cameraRef: backCameraRef,
            isDrag: backDrag,
            setDrag: setBackDrag,
            onClear: () => setBackFile(null)
          })}
        </div>

        {isUploading && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-indigo-700">
              <span>Uploading document to PRAMAAN...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-600 to-blue-600 transition-all duration-200"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2">
            <input
              ref={batchInputRef}
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={handleBatchFiles}
              className="hidden"
            />
            <button
              type="button"
              disabled={isUploading}
              onClick={() => batchInputRef.current?.click()}
              className="text-xs font-semibold text-slate-500 hover:text-indigo-600 underline underline-offset-2 disabled:opacity-50"
            >
              Or upload multiple separate documents at once
            </button>
          </div>

          <button
            type="button"
            disabled={isUploading || (!frontFile && !backFile)}
            onClick={handleSubmitTwoSided}
            className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-semibold text-xs shadow-md shadow-indigo-500/25 disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-all"
          >
            {isUploading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Uploading ({uploadProgress}%)...</span>
              </>
            ) : (
              <>
                <span>
                  {frontFile && backFile ? 'Upload Both Sides & Start Screening' : 'Upload & Start Screening'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Uploaded Files List with Live OCR & Classification Status */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6">
        <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
          <h2 className="font-bold text-sm text-slate-900 flex items-center gap-2">
            <span>Uploaded Documents</span>
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-600 border border-indigo-200/60">
              {uploadedFiles.length}
            </span>
          </h2>

          {uploadedFiles.length > 0 && (
            <button
              onClick={() => setUploadedFiles([])}
              className="text-xs text-slate-400 hover:text-slate-600 transition-colors"
            >
              Clear list
            </button>
          )}
        </div>

        {uploadedFiles.length === 0 ? (
          <div className="py-8 text-center text-slate-400 text-xs">
            No documents uploaded in this session yet. Select Front (and optional Back) above to start.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {uploadedFiles.map((file) => {
              const isProcessing = file.rawStatus === 'processing' || file.rawStatus === 'pending';
              const clsStatus = file.classificationStatus;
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
                        {file.size} • {file.hasBackSide ? '2 Sides (Front + Back)' : file.type}
                        {!isProcessing ? ` • ${file.detectedDocType}` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    {isProcessing ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/60">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        OCR Processing...
                      </span>
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/60">
                          <CheckCircle className="w-3 h-3" />
                          OCR {file.extractionConfidence ?? '--'}%
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                            clsStatus === 'UNKNOWN DOCUMENT' || clsStatus === 'MANUAL REVIEW REQUIRED'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                          }`}
                        >
                          {clsStatus === 'UNKNOWN DOCUMENT' || clsStatus === 'MANUAL REVIEW REQUIRED' ? (
                            <AlertTriangle className="w-3 h-3" />
                          ) : (
                            <ShieldCheck className="w-3 h-3" />
                          )}
                          {clsStatus || 'IDENTIFIED'}: {file.detectedDocType}
                        </span>
                      </>
                    )}

                    <button
                      onClick={() => removeFile(file.id)}
                      className="text-slate-400 hover:text-rose-500 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
                      title="Delete document"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end">
          <button
            type="button"
            onClick={handleStartScreening}
            disabled={uploadedFiles.length === 0}
            className={`px-6 py-3 rounded-xl font-semibold text-xs flex items-center gap-2 transition-all shadow-md ${
              uploadedFiles.length > 0
                ? 'bg-gradient-to-r from-indigo-600 via-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white shadow-indigo-500/25 hover:shadow-indigo-500/35 active:scale-[0.99]'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
            }`}
          >
            <span>View Live Screening Progress</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
