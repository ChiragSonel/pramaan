import React, { useState, useEffect, useRef } from 'react';
import {
  Download,
  ArrowLeft,
  ZoomIn,
  ZoomOut,
  RotateCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Check,
  RefreshCw,
  FileText,
  ChevronLeft,
  ChevronRight,
  Loader2,
  ShieldCheck,
  Database,
  QrCode,
  Info,
  Eye,
  Sliders,
  Sparkles,
  Cpu,
  ShieldAlert,
  Table2,
  Layers
} from 'lucide-react';
import { api, normalizeDocument } from '../api/client';
import { DOCUMENT_TYPE_GROUPS } from '../data/documentTypes';

function formatFieldConfidence(conf) {
  if (conf === null || conf === undefined || Number.isNaN(Number(conf))) return null;
  const num = Number(conf);
  return num <= 1 ? Math.round(num * 100) : Math.round(num);
}

function getFormatBadgeClass(status) {
  switch (status) {
    case 'FORMAT CONSISTENT':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'FORMAT MISMATCH':
    case 'SUSPICIOUS':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'INCOMPLETE':
    case 'MANUAL REVIEW REQUIRED':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'UNKNOWN DOCUMENT':
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function getMockBadgeClass(status) {
  switch (status) {
    case 'RECORD FOUND':
    case 'DETAILS MATCH':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'DETAILS MISMATCH':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'RECORD NOT FOUND':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'INSUFFICIENT DATA':
    case 'DATABASE CHECK UNAVAILABLE':
    default:
      return 'bg-amber-50 text-amber-800 border-amber-200';
  }
}

export default function ResultsView({
  selectedDoc,
  recentDocuments = [],
  currentUser,
  setActiveTab,
  setDocumentBeingScreened,
  showToast,
  onReviewDecision
}) {
  const [zoomLevel, setZoomLevel] = useState(100);
  const [reviewComment, setReviewComment] = useState('');
  const [fallbackDocType, setFallbackDocType] = useState('');
  const [liveDoc, setLiveDoc] = useState(selectedDoc || recentDocuments[0] || null);

  // Preview mode: 'original' | 'enhanced' | 'compare'
  const [previewMode, setPreviewMode] = useState('original');
  const [showTamperOverlay, setShowTamperOverlay] = useState(true);
  const [selectedRegionId, setSelectedRegionId] = useState(null);
  const [inspectorTab, setInspectorTab] = useState('text'); // 'text' | 'layout'
  const [showOriginalOcrDiff, setShowOriginalOcrDiff] = useState(false);
  const [downloadingReport, setDownloadingReport] = useState(false);

  // Original + Enhanced preview state
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [enhancedPreviewUrl, setEnhancedPreviewUrl] = useState(null);
  const [enhancedAvailable, setEnhancedAvailable] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const activeUrlRef = useRef(null);
  const activeEnhancedUrlRef = useRef(null);

  useEffect(() => {
    const target = selectedDoc || recentDocuments[0] || null;
    setLiveDoc(target);
    setCurrentPage(1);
    setZoomLevel(100);
    setSelectedRegionId(null);
    if (target?.id) {
      api.documents
        .getById(target.id)
        .then((res) => {
          if (res?.document) {
            const norm = normalizeDocument(res.document);
            setLiveDoc(norm);
            if (norm.pageCount) setTotalPages(norm.pageCount);
          }
        })
        .catch(() => {});
    }
  }, [selectedDoc, recentDocuments]);

  const doc = liveDoc;
  const docId = doc?.id;
  const isReviewer = currentUser?.role === 'admin' || currentUser?.role === 'reviewer';

  useEffect(() => {
    if (!docId) {
      setPreviewUrl(null);
      setEnhancedPreviewUrl(null);
      setEnhancedAvailable(false);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError('');

    Promise.all([
      api.documents.fetchPreviewPage(docId, currentPage),
      api.documents.fetchEnhancedPreviewPage(docId, currentPage).catch(() => null)
    ])
      .then(([origRes, enhRes]) => {
        if (cancelled) {
          if (origRes?.url) URL.revokeObjectURL(origRes.url);
          if (enhRes?.url) URL.revokeObjectURL(enhRes.url);
          return;
        }
        if (activeUrlRef.current) URL.revokeObjectURL(activeUrlRef.current);
        if (activeEnhancedUrlRef.current) URL.revokeObjectURL(activeEnhancedUrlRef.current);

        activeUrlRef.current = origRes.url;
        setPreviewUrl(origRes.url);
        setTotalPages(Math.max(1, origRes.totalPages || 1));

        if (enhRes?.url) {
          activeEnhancedUrlRef.current = enhRes.url;
          setEnhancedPreviewUrl(enhRes.url);
          setEnhancedAvailable(Boolean(enhRes.isEnhanced));
        } else {
          activeEnhancedUrlRef.current = null;
          setEnhancedPreviewUrl(null);
          setEnhancedAvailable(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPreviewError(err.message || 'Unable to load uploaded document');
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [docId, currentPage]);

  useEffect(() => {
    return () => {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
      if (activeEnhancedUrlRef.current) {
        URL.revokeObjectURL(activeEnhancedUrlRef.current);
        activeEnhancedUrlRef.current = null;
      }
    };
  }, []);

  if (!doc) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-12 text-center space-y-3">
        <FileText className="w-10 h-10 text-slate-300 mx-auto" />
        <h2 className="font-bold text-slate-800 text-base">No Document Selected</h2>
        <p className="text-xs text-slate-500">
          Upload a document or select one from History or Reports to inspect screening results.
        </p>
        <button
          onClick={() => setActiveTab('upload')}
          className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
        >
          Go to Upload Documents
        </button>
      </div>
    );
  }

  const handleDownloadReport = async () => {
    if (downloadingReport) return;
    setDownloadingReport(true);
    try {
      await api.documents.downloadReport(doc.id, doc.name);
      showToast(`Downloading screening report for ${doc.name}...`, 'success');
    } catch (err) {
      showToast(err.message || 'Failed to download screening report', 'error');
    } finally {
      setDownloadingReport(false);
    }
  };

  const handleRescreen = async (hintOverride = '') => {
    try {
      await api.screening.rescreen(doc.id, { documentTypeHint: hintOverride });
      if (setDocumentBeingScreened) {
        setDocumentBeingScreened({
          documentId: doc.id,
          name: doc.name,
          type: doc.type,
          size: doc.size
        });
      }
      showToast(
        hintOverride ? `Re-screening with "${hintOverride}" hint...` : 'Re-screening initiated...',
        'info'
      );
      setActiveTab('progress');
    } catch (err) {
      showToast(err.message || 'Failed to start re-screening', 'error');
    }
  };

  const findings = doc.findings || [];
  const formatVal = doc.formatValidation || null;
  const mockMatch = doc.mockDatabaseMatch || null;
  const quality = doc.qualityMetrics || null;
  const activeQuality =
    doc.hasBackSide && currentPage === 2
      ? quality?.back || quality
      : quality?.front || quality;
  const layout = doc.layout || null;
  const tampering = doc.forensics?.tampering || formatVal?.tamperingIndicators || null;
  const allRegions = Array.isArray(tampering?.suspiciousRegions) ? tampering.suspiciousRegions : [];
  const currentPageRegions = allRegions.filter(
    (r) => !r.page || Number(r.page) === Number(currentPage) || (doc.hasBackSide && ((currentPage === 1 && r.side !== 'back') || (currentPage === 2 && r.side === 'back')))
  );
  const fieldValidations = doc.fieldValidations || formatVal?.fieldValidations || {};

  const getSeverityBadge = (severity) => {
    const s = String(severity || 'medium').toLowerCase();
    if (s === 'critical' || s === 'high') {
      return 'bg-rose-100 text-rose-700 border-rose-200';
    }
    if (s === 'medium') {
      return 'bg-amber-100 text-amber-700 border-amber-200';
    }
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  const renderImageWithOverlays = (src, alt, allowOverlays = false) => (
    <div className="relative inline-block">
      <img
        src={src}
        alt={alt}
        style={zoomLevel === 100 ? undefined : { width: `${zoomLevel}%`, maxWidth: 'none' }}
        className={`rounded-lg shadow-md border border-slate-200/90 bg-white object-contain transition-all duration-150 ${
          zoomLevel === 100 ? 'max-h-[540px] w-auto max-w-full' : 'h-auto'
        }`}
      />
      {allowOverlays &&
        showTamperOverlay &&
        currentPageRegions.map((reg) => {
          const nb = reg.normBox;
          if (!Array.isArray(nb) || nb.length !== 4) return null;
          const isSelected = selectedRegionId === reg.id;
          return (
            <button
              key={reg.id}
              type="button"
              onClick={() => setSelectedRegionId(isSelected ? null : reg.id)}
              title={reg.reason}
              style={{
                left: `${nb[0] * 100}%`,
                top: `${nb[1] * 100}%`,
                width: `${Math.max(0.02, nb[2] - nb[0]) * 100}%`,
                height: `${Math.max(0.02, nb[3] - nb[1]) * 100}%`
              }}
              className={`absolute border-2 rounded transition-all cursor-pointer ${
                isSelected
                  ? 'border-rose-600 bg-rose-500/25 ring-2 ring-rose-400'
                  : reg.severity === 'high'
                  ? 'border-rose-500 bg-rose-500/15 hover:bg-rose-500/25'
                  : 'border-amber-500 bg-amber-400/15 hover:bg-amber-400/25'
              }`}
            >
              <span className="sr-only">{reg.reason}</span>
            </button>
          );
        })}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            Screening Results
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Multi-stage OCR, layout intelligence &amp; integrity verification for:{' '}
            <strong className="text-indigo-600">{doc.name}</strong>
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleDownloadReport}
            disabled={downloadingReport}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 disabled:opacity-60 text-white font-semibold text-xs shadow-md shadow-indigo-500/20 flex items-center gap-2 transition-all"
          >
            {downloadingReport ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>{downloadingReport ? 'Generating Report...' : 'Download Report'}</span>
          </button>

          <button
            onClick={() => setActiveTab('history')}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/80 font-semibold text-xs flex items-center gap-1.5 transition-all shadow-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-slate-500" />
            <span>Back</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Original vs Enhanced Viewer, Quality/Engine Telemetry, Tamper Integrity, Extracted Text & Tables */}
        <div className="lg:col-span-6 space-y-5">
          {/* Document Viewer Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-bold text-slate-900">Document Viewer</span>
                <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
                  {doc.type}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.max(z - 25, 50))}
                  className="p-1.5 text-slate-500 hover:text-slate-800 rounded hover:bg-white transition-colors"
                  title="Zoom Out"
                  aria-label="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-[11px] font-mono text-slate-600 w-11 text-center">
                  {zoomLevel}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.min(z + 25, 250))}
                  className="p-1.5 text-slate-500 hover:text-slate-800 rounded hover:bg-white transition-colors"
                  title="Zoom In"
                  aria-label="Zoom In"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoomLevel(100)}
                  className="p-1.5 text-slate-500 hover:text-slate-800 rounded hover:bg-white transition-colors"
                  title="Reset Zoom"
                  aria-label="Reset Zoom"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Preview Mode Switcher + Suspicious Region Overlay Toggle */}
            <div className="px-4 py-2 border-b border-slate-100 bg-white flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setPreviewMode('original')}
                  className={`px-2.5 py-1 rounded-md transition-colors ${
                    previewMode === 'original'
                      ? 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Original
                </button>
                <button
                  type="button"
                  disabled={!enhancedAvailable}
                  onClick={() => setPreviewMode('enhanced')}
                  className={`px-2.5 py-1 rounded-md transition-colors inline-flex items-center gap-1 disabled:opacity-45 ${
                    previewMode === 'enhanced'
                      ? 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title={enhancedAvailable ? 'View OpenCV preprocessed image' : 'Enhanced preview unavailable'}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Enhanced</span>
                </button>
                <button
                  type="button"
                  disabled={!enhancedAvailable}
                  onClick={() => setPreviewMode('compare')}
                  className={`px-2.5 py-1 rounded-md transition-colors inline-flex items-center gap-1 disabled:opacity-45 ${
                    previewMode === 'compare'
                      ? 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Sliders className="w-3 h-3" />
                  <span>Compare</span>
                </button>
              </div>

              {currentPageRegions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowTamperOverlay((v) => !v)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                    showTamperOverlay
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>
                    {showTamperOverlay ? 'Hide' : 'Show'} Flagged Regions ({currentPageRegions.length})
                  </span>
                </button>
              )}
            </div>

            <div className="p-4 sm:p-5 bg-[#f1f5f9] min-h-[420px] max-h-[640px] overflow-auto flex flex-col items-center justify-center gap-3">
              {previewLoading ? (
                <div className="flex flex-col items-center gap-2 text-slate-500 text-xs py-16">
                  <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
                  <span>Loading uploaded document...</span>
                </div>
              ) : previewError ? (
                <div className="text-center space-y-3 p-6 bg-white rounded-xl border border-slate-200 max-w-sm">
                  <FileText className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-xs text-slate-600">{previewError}</p>
                  <button
                    type="button"
                    onClick={handleDownloadReport}
                    disabled={downloadingReport}
                    className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Report</span>
                  </button>
                </div>
              ) : previewMode === 'compare' && previewUrl && enhancedPreviewUrl ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full items-start">
                  <div className="flex flex-col items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-white px-2 py-0.5 rounded border border-slate-200">
                      Original Upload
                    </span>
                    {renderImageWithOverlays(previewUrl, `${doc.name} original`, true)}
                  </div>
                  <div className="flex flex-col items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                      Enhanced ({doc.variantUsed || 'auto'})
                    </span>
                    {renderImageWithOverlays(enhancedPreviewUrl, `${doc.name} enhanced`, false)}
                  </div>
                </div>
              ) : previewMode === 'enhanced' && enhancedPreviewUrl ? (
                <div className="flex flex-col items-center gap-1.5 w-full">
                  {renderImageWithOverlays(enhancedPreviewUrl, `${doc.name} enhanced`, false)}
                </div>
              ) : previewUrl ? (
                <div className="flex flex-col items-center gap-1.5 w-full">
                  {renderImageWithOverlays(previewUrl, doc.name, true)}
                </div>
              ) : null}

              {selectedRegionId && (
                <div className="w-full p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-900">
                  <strong>Flagged Region:</strong>{' '}
                  {currentPageRegions.find((r) => r.id === selectedRegionId)?.reason}
                </div>
              )}
            </div>

            <div className="px-4 py-3 border-t border-slate-100 bg-white flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 truncate max-w-[220px]" title={doc.name}>
                {doc.name}
              </span>

              <div className="flex items-center gap-2">
                {totalPages > 1 && (
                  <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
                    <button
                      type="button"
                      disabled={currentPage <= 1 || previewLoading}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="p-0.5 text-slate-600 hover:text-indigo-600 disabled:opacity-40"
                      title="Previous Page"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-[11px] font-semibold text-slate-700 px-1">
                      {doc.hasBackSide
                        ? currentPage === 1
                          ? 'Front Side (1/2)'
                          : 'Back Side (2/2)'
                        : `Page ${currentPage} of ${totalPages}`}
                    </span>
                    <button
                      type="button"
                      disabled={currentPage >= totalPages || previewLoading}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="p-0.5 text-slate-600 hover:text-indigo-600 disabled:opacity-40"
                      title="Next Page"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleDownloadReport}
                  disabled={downloadingReport}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 font-semibold text-[11px] inline-flex items-center gap-1.5 transition-colors"
                >
                  {downloadingReport ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{downloadingReport ? 'Generating...' : 'Download Report'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Image Quality & OCR Engine Telemetry Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-indigo-600" />
                <h3 className="font-bold text-sm text-slate-900">
                  Image Quality &amp; OCR Engine Telemetry
                </h3>
              </div>
              {activeQuality?.qualityScore !== undefined && (
                <span
                  className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                    activeQuality.qualityScore >= 80
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : activeQuality.qualityScore >= 60
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}
                >
                  Quality: {activeQuality.qualityScore}/100 ({activeQuality.qualityGrade || 'Scored'})
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="p-2 rounded-xl bg-slate-50 border border-slate-200/70">
                <span className="text-slate-400 block">OCR Engine</span>
                <span className="font-bold text-slate-800 break-all">
                  {doc.engineUsed || 'paddleocr_rapidocr'}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-slate-50 border border-slate-200/70">
                <span className="text-slate-400 block">OCR Clarity</span>
                <span className="font-bold text-slate-800">
                  {doc.extractionConfidence !== null && doc.extractionConfidence !== undefined
                    ? `${doc.extractionConfidence}%`
                    : 'Pending'}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-slate-50 border border-slate-200/70">
                <span className="text-slate-400 block">Calibrated Score</span>
                <span className="font-bold text-indigo-700">
                  {doc.calibratedConfidence !== null && doc.calibratedConfidence !== undefined
                    ? `${doc.calibratedConfidence}%`
                    : `${doc.confidenceScore ?? '--'}%`}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-slate-50 border border-slate-200/70">
                <span className="text-slate-400 block">Processing Time</span>
                <span className="font-bold text-slate-800">
                  {doc.processingMs ? `${(doc.processingMs / 1000).toFixed(2)}s` : 'N/A'}
                </span>
              </div>
            </div>

            {Array.isArray(activeQuality?.qualityIssues) && activeQuality.qualityIssues.length > 0 && (
              <div className="space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Detected Quality Issues
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {activeQuality.qualityIssues.map((qi, idx) => (
                    <span
                      key={idx}
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                        qi.severity === 'high'
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {qi.label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {Array.isArray(doc.appliedTechniques) && doc.appliedTechniques.length > 0 && (
              <div className="space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Applied OpenCV Enhancements
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {doc.appliedTechniques.map((tech, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-medium"
                    >
                      {tech.replace(/_/g, ' ')}
                    </span>
                  ))}
                  {doc.recoveredTokensCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
                      +{doc.recoveredTokensCount} region(s) recovered
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Document Integrity & Tamper Detection Card */}
          {tampering && (
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <ShieldAlert
                    className={`w-4 h-4 ${
                      tampering.riskLevel === 'high'
                        ? 'text-rose-600'
                        : tampering.riskLevel === 'medium'
                        ? 'text-amber-600'
                        : 'text-emerald-600'
                    }`}
                  />
                  <h3 className="font-bold text-sm text-slate-900">
                    Document Integrity &amp; Tamper Forensics
                  </h3>
                </div>
                <span
                  className={`uppercase px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                    tampering.riskLevel === 'high'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : tampering.riskLevel === 'medium'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}
                >
                  {tampering.riskLevel} risk · Score {tampering.score ?? '--'}/100
                </span>
              </div>

              <p className="text-[11px] text-slate-600 leading-relaxed">
                {tampering.authenticityNote ||
                  'No visual manipulation indicators detected. Note: absence of detected tamper signals does not guarantee document authenticity.'}
              </p>

              {allRegions.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Suspicious Regions ({allRegions.length}) — Click to Highlight
                  </span>
                  {allRegions.map((reg) => (
                    <button
                      key={reg.id}
                      type="button"
                      onClick={() => {
                        setPreviewMode('original');
                        setShowTamperOverlay(true);
                        if (reg.page) setCurrentPage(Number(reg.page));
                        setSelectedRegionId(reg.id);
                      }}
                      className={`w-full text-left p-2.5 rounded-xl border text-[11px] transition-colors ${
                        selectedRegionId === reg.id
                          ? 'bg-rose-50 border-rose-300 text-rose-950'
                          : 'bg-slate-50 border-slate-200/80 text-slate-700 hover:bg-rose-50/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold">
                        <span className="capitalize">{String(reg.type || 'anomaly').replace(/_/g, ' ')}</span>
                        <span className={`uppercase text-[9px] px-1.5 py-0.5 rounded border ${getSeverityBadge(reg.severity)}`}>
                          {reg.severity} · {Math.round((reg.confidence || 0.7) * 100)}%
                        </span>
                      </div>
                      <p className="text-slate-600 mt-0.5">{reg.reason}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Extracted Text, Tables & Layout Inspector */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-600" />
                <h3 className="font-bold text-sm text-slate-900">
                  Extracted Text &amp; Layout Structure
                </h3>
              </div>
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setInspectorTab('text')}
                  className={`px-2.5 py-1 rounded-md ${
                    inspectorTab === 'text' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  OCR Text
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab('layout')}
                  className={`px-2.5 py-1 rounded-md inline-flex items-center gap-1 ${
                    inspectorTab === 'layout' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  <Table2 className="w-3 h-3" />
                  <span>Layout &amp; Tables</span>
                </button>
              </div>
            </div>

            {inspectorTab === 'text' ? (
              <div className="space-y-2">
                {doc.originalOcrText && doc.originalOcrText !== doc.rawText && (
                  <div className="flex items-center justify-between text-[11px] bg-indigo-50/70 border border-indigo-200/70 rounded-lg px-2.5 py-1.5">
                    <span className="text-indigo-900 font-medium">
                      Intelligent data recovery improved text from baseline OCR pass.
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowOriginalOcrDiff((v) => !v)}
                      className="text-indigo-700 font-bold underline ml-2 shrink-0"
                    >
                      {showOriginalOcrDiff ? 'Show Recovered' : 'Show Original OCR'}
                    </button>
                  </div>
                )}
                <pre className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-[11px] font-mono text-slate-700 whitespace-pre-wrap max-h-60 overflow-auto leading-relaxed select-text">
                  {(showOriginalOcrDiff ? doc.originalOcrText : doc.rawText) || 'No OCR text extracted.'}
                </pre>
                {Array.isArray(doc.uncertainTokens) && doc.uncertainTokens.length > 0 && (
                  <div className="p-2 rounded-xl bg-amber-50/70 border border-amber-200/80 text-[11px] text-amber-900">
                    <strong>Uncertain OCR Tokens ({doc.uncertainTokens.length}):</strong>{' '}
                    {doc.uncertainTokens
                      .slice(0, 8)
                      .map((t) => `"${t.text}" (${Math.round((t.confidence || 0) * 100)}%)`)
                      .join(', ')}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                {layout ? (
                  <>
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                        Columns: {layout.columnCount || 1}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                        Style: {layout.textStyle === 'handwritten_suspected' ? 'Handwritten Hints' : 'Printed'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                        Tables: {layout.tables?.length || 0}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                        Key-Value Pairs: {layout.keyValuePairs?.length || 0}
                      </span>
                      {Array.isArray(layout.checkboxes) && layout.checkboxes.length > 0 && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                          Checkboxes: {layout.checkboxes.length}
                        </span>
                      )}
                    </div>

                    {Array.isArray(layout.tables) && layout.tables.length > 0 && (
                      <div className="space-y-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Detected Tables
                        </span>
                        {layout.tables.slice(0, 2).map((tbl, tIdx) => (
                          <div key={tIdx} className="overflow-x-auto rounded-xl border border-slate-200">
                            <table className="w-full text-left border-collapse text-[11px]">
                              <thead className="bg-slate-50 border-b border-slate-200">
                                <tr>
                                  {(tbl.headers || []).map((h, hi) => (
                                    <th key={hi} className="py-1.5 px-2.5 font-semibold text-slate-700">
                                      {h}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {(tbl.rows || []).slice(0, 8).map((row, ri) => (
                                  <tr key={ri}>
                                    {row.map((cell, ci) => (
                                      <td key={ci} className="py-1.5 px-2.5 text-slate-600">
                                        {cell}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))}
                      </div>
                    )}

                    {Array.isArray(layout.checkboxes) && layout.checkboxes.length > 0 && (
                      <div className="space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Detected Checkboxes
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {layout.checkboxes.map((cb, idx) => (
                            <span
                              key={idx}
                              className={`px-2 py-0.5 rounded border text-[11px] ${
                                cb.checked
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                  : 'bg-slate-50 border-slate-200 text-slate-600'
                              }`}
                            >
                              {cb.checked ? '☑' : '☐'} {cb.label || `Box #${idx + 1}`}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Layout metadata will appear after screening completes.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Dual Verification (Section A: Official Format Validation, Section B: Mock DB Matching), Findings, Reviews */}
        <div className="lg:col-span-6 space-y-5">
          {/* Overall Status Summary Banner */}
          <div className={`p-4 rounded-2xl border space-y-3 ${
            doc.status === 'Passed'
              ? 'bg-emerald-50/70 border-emerald-200/80'
              : doc.status === 'Rejected'
              ? 'bg-rose-50/70 border-rose-200/80'
              : 'bg-amber-50/70 border-amber-200/80'
          }`}>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  doc.status === 'Passed'
                    ? 'bg-emerald-100 text-emerald-600'
                    : doc.status === 'Rejected'
                    ? 'bg-rose-100 text-rose-600'
                    : 'bg-amber-100 text-amber-600'
                }`}>
                  {doc.status === 'Passed' ? (
                    <CheckCircle2 className="w-5 h-5 stroke-[2.2]" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 stroke-[2.2]" />
                  )}
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    Screening Status: {doc.status}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    {doc.summary || 'Awaiting dual verification completion.'}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <div className="bg-white/90 rounded-xl border border-slate-200/80 px-3 py-2 flex flex-col gap-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Check 1: Format Validation
                </span>
                <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md border w-fit ${getFormatBadgeClass(formatVal?.status)}`}>
                  {formatVal?.status || (doc.rawStatus === 'processing' ? 'PROCESSING' : 'UNAVAILABLE')}
                </span>
              </div>

              <div className="bg-white/90 rounded-xl border border-slate-200/80 px-3 py-2 flex flex-col gap-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Check 2: Mock DB Matching
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md border w-fit ${getMockBadgeClass(mockMatch?.existenceStatus)}`}>
                    {mockMatch?.existenceStatus || (doc.rawStatus === 'processing' ? 'PROCESSING' : 'UNAVAILABLE')}
                  </span>
                  {mockMatch?.existenceStatus === 'RECORD FOUND' && mockMatch?.detailStatus && (
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${getMockBadgeClass(mockMatch.detailStatus)}`}>
                      {mockMatch.detailStatus}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* SECTION A: Official Format Validation */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-indigo-600" />
                <h3 className="font-bold text-sm text-slate-900">
                  Section A: Official Format Validation &amp; Extracted Fields
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${getFormatBadgeClass(formatVal?.status)}`}>
                  {formatVal?.status || 'PENDING'}
                </span>
                {formatVal?.confidenceScore !== undefined && formatVal?.confidenceScore !== null && (
                  <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full border border-indigo-200">
                    Format Consistency: {formatVal.confidenceScore}%
                  </span>
                )}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 text-[11px] text-slate-600 flex items-start gap-2">
              <Info className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
              <span>
                {formatVal?.disclaimer ||
                  'Official format validation checks structure, field placement, and formatting. Format consistency does NOT prove government authenticity.'}
              </span>
            </div>

            {/* Technical & Classification Metadata */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs">
              <div className="flex justify-between gap-2 py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium shrink-0">Document Category</span>
                <span className="font-semibold text-slate-800 text-right">
                  {doc.detectedCategory || 'General'}
                </span>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium shrink-0">Document Type</span>
                <span className="font-semibold text-slate-800 text-right">
                  {doc.detectedDocType || doc.docType}
                </span>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium shrink-0">Classification Status</span>
                <span
                  className={`font-bold text-right ${
                    doc.classificationStatus === 'UNKNOWN DOCUMENT' || doc.classificationStatus === 'MANUAL REVIEW REQUIRED'
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {doc.classificationStatus || 'IDENTIFIED'}
                </span>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium shrink-0">File Format / Size</span>
                <span className="font-semibold text-slate-800 text-right">
                  {doc.fileKind || doc.mimeType} · {doc.size}
                </span>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium shrink-0">Upload Date / OCR</span>
                <span className="font-semibold text-slate-800 text-right">
                  {doc.uploadDate}
                  {doc.extractionConfidence !== null && doc.extractionConfidence !== undefined
                    ? ` · OCR ${doc.extractionConfidence}%`
                    : ''}
                </span>
              </div>
            </div>

            {/* Read-Only Extracted Fields with Validation & Low-Confidence Highlighting */}
            <div className="pt-1">
              <div className="flex items-center justify-between mb-2.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Detected Document Fields (Read-Only)
                </h4>
                {Array.isArray(doc.extractedMetadata?.fields) && doc.extractedMetadata.fields.length > 0 && (
                  <span className="text-[11px] text-slate-500 font-medium">
                    {doc.extractedMetadata.fields.filter((f) => f.value).length} of {doc.extractedMetadata.fields.length} detected
                  </span>
                )}
              </div>

              {doc.rawStatus === 'processing' ? (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-xs text-slate-500">
                  Running OpenCV preprocessing, multi-engine OCR recognition, and format validation...
                </div>
              ) : Array.isArray(doc.extractedMetadata?.fields) && doc.extractedMetadata.fields.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {doc.extractedMetadata.fields.map((field) => {
                    const fVal = fieldValidations[field.key] || null;
                    const confPct = formatFieldConfidence(fVal?.calibratedConfidence ?? field.confidence);
                    const isInvalid = fVal?.status === 'invalid_format' || fVal?.status === 'cross_check_mismatch';
                    const isLowConf =
                      Boolean(field.value) &&
                      (field.uncertain || field.status === 'low_confidence' || fVal?.status === 'uncertain' || (confPct !== null && confPct < 75));
                    const isWide =
                      ['address', 'registeredAddress', 'partiesInvolved', 'subjects', 'documentTitle', 'skills', 'qualifications', 'organizationNames'].includes(field.key) ||
                      (field.value && String(field.value).length > 36);

                    return (
                      <div
                        key={field.key || field.label}
                        className={`p-2.5 rounded-xl border flex flex-col gap-1 ${
                          isWide ? 'sm:col-span-2' : ''
                        } ${
                          isInvalid
                            ? 'bg-rose-50/70 border-rose-300'
                            : isLowConf
                            ? 'bg-amber-50/80 border-amber-300'
                            : 'bg-slate-50/80 border-slate-200/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-500 font-medium">
                            {field.label}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {field.value && (field.page || field.sourceSide) && (
                              <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                                {field.sourceSide === 'both' ? 'Front & Back' : field.sourceSide || 'front'}
                                {field.page ? ` · P${field.page}` : ''}
                              </span>
                            )}
                            {isInvalid ? (
                              <span className="text-[10px] font-bold text-rose-800 bg-rose-100 px-1.5 py-0.5 rounded border border-rose-200 inline-flex items-center gap-1">
                                <XCircle className="w-2.5 h-2.5" />
                                Invalid{confPct !== null ? ` (${confPct}%)` : ''}
                              </span>
                            ) : isLowConf ? (
                              <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-200 inline-flex items-center gap-1">
                                <AlertTriangle className="w-2.5 h-2.5" />
                                Verify{confPct !== null ? ` (${confPct}%)` : ''}
                              </span>
                            ) : confPct !== null && field.value ? (
                              <span className="text-[10px] font-semibold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-100">
                                {confPct}%
                              </span>
                            ) : (
                              <span className="text-[10px] font-medium text-slate-400">
                                Missing
                              </span>
                            )}
                          </div>
                        </div>
                        <span
                          className={`font-semibold break-words select-text ${
                            field.value ? 'text-slate-800' : 'text-slate-400 italic font-normal'
                          }`}
                        >
                          {field.value || 'Not Detected'}
                        </span>
                        {isInvalid && fVal?.reason && (
                          <span className="text-[10px] text-rose-700">{fVal.reason}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-xs text-slate-500">
                  {doc.detectedCategory === 'Unknown'
                    ? 'Document content was unreadable or minimal — no reliable fields detected.'
                    : 'No structured metadata fields detected yet. Use Re-screen below to refresh validation.'}
                </div>
              )}

              {(doc.classificationStatus === 'UNKNOWN DOCUMENT' ||
                doc.classificationStatus === 'MANUAL REVIEW REQUIRED' ||
                doc.detectedCategory === 'Unknown') && (
                <div className="mt-3 p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-2">
                  <p className="text-[11px] font-bold text-amber-900">
                    Automatic classification was uncertain. Select a Document Type hint to guide re-screening (extracted OCR remains read-only):
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={fallbackDocType}
                      onChange={(e) => setFallbackDocType(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs text-slate-800 font-medium"
                    >
                      <option value="">Select fallback document type...</option>
                      {DOCUMENT_TYPE_GROUPS.map((grp) => (
                        <optgroup key={grp.group} label={grp.group}>
                          {grp.options.map((opt) => (
                            <option key={`fb-${grp.group}-${opt.value}`} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!fallbackDocType}
                      onClick={() => handleRescreen(fallbackDocType)}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Classification</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Format Checks: Missing / Invalid Fields, Layout, QR/MRZ & Tampering */}
            {formatVal && (
              <div className="space-y-3 pt-2 border-t border-slate-100 text-xs">
                {formatVal.specificationReference && (
                  <div className="text-[11px] text-slate-500">
                    Reference Spec: <span className="font-semibold text-slate-700">{formatVal.specificationReference}</span>
                  </div>
                )}

                {Array.isArray(formatVal.missingFields) && formatVal.missingFields.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-1">
                    <span className="text-[11px] font-bold text-amber-900 block">Missing Required Fields</span>
                    <div className="flex flex-wrap gap-1.5">
                      {formatVal.missingFields.map((mf) => (
                        <span key={mf.key} className="px-2 py-0.5 rounded bg-white border border-amber-200 text-amber-800 text-[11px] font-medium">
                          {mf.label}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {Array.isArray(formatVal.invalidFormatFields) && formatVal.invalidFormatFields.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-200/80 space-y-1">
                    <span className="text-[11px] font-bold text-rose-900 block">Incorrectly Formatted Fields</span>
                    {formatVal.invalidFormatFields.map((inv, idx) => (
                      <div key={idx} className="text-[11px] text-rose-800">
                        <strong>{inv.field}:</strong> {inv.reason}
                      </div>
                    ))}
                  </div>
                )}

                {Array.isArray(formatVal.layoutIssues) && formatVal.layoutIssues.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-1">
                    <span className="text-[11px] font-bold text-amber-900 block">Layout & Positioning Checks</span>
                    {formatVal.layoutIssues.map((li, idx) => (
                      <div key={idx} className="text-[11px] text-amber-900">• {li}</div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-700 text-[11px]">
                      <QrCode className="w-3.5 h-3.5 text-indigo-600" />
                      <span>QR / MRZ Inspection</span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-snug">
                      {formatVal.qrMrzValidation?.mrz?.present
                        ? formatVal.qrMrzValidation.mrz.summary
                        : formatVal.qrMrzValidation?.qr?.decoded
                        ? `QR decoded (${formatVal.qrMrzValidation.qr.format})`
                        : formatVal.qrMrzValidation?.qr?.detected
                        ? 'QR pattern detected (compressed/unreadable payload)'
                        : 'No embedded QR/MRZ code decoded'}
                    </p>
                  </div>

                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 space-y-1">
                    {(() => {
                      const forensicsScore = formatVal.tamperingIndicators?.score ?? 95;
                      const derivedScoreRisk = (s) => (s < 60 ? 'high' : s < 80 ? 'medium' : 'low');
                      const forensicsRisk =
                        formatVal.tamperingIndicators?.riskLevel || derivedScoreRisk(forensicsScore);
                      const overallRisk =
                        formatVal.formatRiskLevel ||
                        (typeof formatVal.confidenceScore === 'number'
                          ? derivedScoreRisk(formatVal.confidenceScore)
                          : formatVal.status === 'INCOMPLETE' && (formatVal.missingFields?.length || 0) >= 2
                          ? 'high'
                          : forensicsRisk);
                      const badgeCls =
                        overallRisk === 'high'
                          ? 'bg-rose-100 text-rose-700'
                          : overallRisk === 'medium'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-700';
                      return (
                        <>
                          <div className="flex items-center justify-between font-semibold text-slate-700 text-[11px]">
                            <span>Format &amp; Forensics Risk</span>
                            <span className={`uppercase px-1.5 py-0.5 rounded text-[10px] font-bold ${badgeCls}`}>
                              {overallRisk} risk
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 leading-snug">
                            {formatVal.tamperingIndicators?.signals?.length > 0
                              ? formatVal.tamperingIndicators.signals[0]
                              : overallRisk === 'high'
                              ? `High risk (format score ${formatVal.confidenceScore ?? forensicsScore}/100) due to ${formatVal.missingFields?.length || 0} missing required field(s) or validation errors.`
                              : `Visual forensics: ${forensicsRisk} risk (score ${forensicsScore}/100).`}
                          </p>
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* SECTION B: Mock Database Matching */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-blue-600" />
                <h3 className="font-bold text-sm text-slate-900">
                  Section B: Mock Database Matching
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${getMockBadgeClass(mockMatch?.existenceStatus)}`}>
                  {mockMatch?.existenceStatus || 'PENDING'}
                </span>
                {mockMatch?.existenceStatus === 'RECORD FOUND' && mockMatch?.detailStatus && (
                  <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${getMockBadgeClass(mockMatch.detailStatus)}`}>
                    {mockMatch.dataValidAndMatched ? 'DATA VALID & MATCHED' : mockMatch.detailStatus}
                  </span>
                )}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-blue-50/60 border border-blue-200/70 text-[11px] text-blue-900 flex items-start gap-2">
              <Info className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
              <span>
                {mockMatch?.disclaimer ||
                  'This check compares extracted fields strictly against PRAMAAN internal mock/test records — NOT a government database. RECORD NOT FOUND does not imply a document is fake.'}
              </span>
            </div>

            {doc.rawStatus === 'processing' ? (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-xs text-slate-500">
                Querying internal mock reference records...
              </div>
            ) : mockMatch ? (
              <div className="space-y-3">
                {mockMatch.existenceStatus === 'RECORD FOUND' && mockMatch.dataValidAndMatched && (
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      Data Valid &amp; Matched — Primary identity fields (Document Number, Name, Date of Birth) and available Issue/Expiry dates match the mock database record.
                    </span>
                  </div>
                )}

                <p className="text-xs text-slate-700 leading-relaxed">
                  {mockMatch.explanation}
                </p>

                {Array.isArray(mockMatch.matchedFields) && mockMatch.matchedFields.length > 0 && (
                  <div className="overflow-hidden rounded-xl border border-slate-200/80">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 text-slate-500 text-[11px] border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3 font-semibold">Field</th>
                          <th className="py-2 px-3 font-semibold">Extracted (OCR)</th>
                          <th className="py-2 px-3 font-semibold">Mock Record</th>
                          <th className="py-2 px-3 font-semibold text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {mockMatch.matchedFields.map((mf, i) => (
                          <tr key={mf.field || i} className="bg-white">
                            <td className="py-2 px-3 font-medium text-slate-700">{mf.label}</td>
                            <td className="py-2 px-3 text-slate-800 font-mono text-[11px]">{mf.extractedMasked}</td>
                            <td className="py-2 px-3 text-slate-600 font-mono text-[11px]">{mf.recordMasked}</td>
                            <td className="py-2 px-3 text-right">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                                  mf.matchStatus === 'MATCH'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : mf.matchStatus === 'MISMATCH'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : mf.matchStatus === 'NOT_FOUND'
                                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {mf.matchStatus.replace(/_/g, ' ')}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-xs text-slate-500">
                Mock database comparison has not been executed for this document yet. Click Re-screen below to run Dual Verification.
              </div>
            )}
          </div>

          {/* Findings Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
            <h3 className="font-bold text-sm text-slate-900 mb-3 pb-2 border-b border-slate-100 flex items-center justify-between">
              <span>Screening Findings</span>
              <span className="text-[11px] font-semibold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
                {findings.length} issue(s)
              </span>
            </h3>
            <div className="space-y-2 text-xs">
              {findings.length === 0 ? (
                <div className="text-emerald-600 font-medium flex items-center gap-2 py-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>No discrepancies or tampering indicators detected.</span>
                </div>
              ) : (
                findings.map((finding, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-xl bg-amber-50/60 border border-amber-200/60 text-amber-950 flex items-start justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span className="leading-relaxed">{finding.issue}</span>
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border shrink-0 ${getSeverityBadge(finding.severity)}`}>
                      {finding.severity || 'medium'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Officer Review History */}
          {doc.reviews && doc.reviews.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
              <h3 className="font-bold text-sm text-slate-900 mb-3 pb-2 border-b border-slate-100">
                Officer Review Log
              </h3>
              <div className="space-y-2 text-xs">
                {doc.reviews.map((r) => (
                  <div key={r.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70">
                    <div className="flex items-center justify-between font-semibold text-slate-800">
                      <span>{r.reviewerName} → {r.decision.toUpperCase()}</span>
                      <span className="text-[10px] text-slate-400">
                        {new Date(r.reviewedAt).toLocaleString()}
                      </span>
                    </div>
                    {r.comment && <p className="text-slate-600 mt-1">{r.comment}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Review Decision Controls (Admin / Reviewer) & Re-screen */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 space-y-3">
            {isReviewer && (
              <>
                <input
                  type="text"
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="Optional officer review comment..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-indigo-500"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        onReviewDecision(doc.id, 'passed', reviewComment);
                        setReviewComment('');
                      }}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-sm flex items-center gap-1.5 transition-all"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve (Passed)</span>
                    </button>

                    <button
                      onClick={() => {
                        onReviewDecision(doc.id, 'rejected', reviewComment);
                        setReviewComment('');
                      }}
                      className="px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-xs transition-all flex items-center gap-1.5"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>

                  <button
                    onClick={() => handleRescreen('')}
                    className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Re-screen</span>
                  </button>
                </div>
              </>
            )}

            {!isReviewer && (
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-400">
                  Officer approval actions are restricted to Administrative Officers.
                </span>
                <button
                  onClick={() => handleRescreen('')}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Re-screen</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
