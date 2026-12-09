import React, { useState, useEffect } from 'react';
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
  Copy,
  RefreshCw,
  FileText
} from 'lucide-react';
import { api, normalizeDocument } from '../api/client';

export default function ResultsView({
  selectedDoc,
  recentDocuments = [],
  currentUser,
  setActiveTab,
  setDocumentBeingScreened,
  showToast,
  onReviewDecision
}) {
  const [viewMode, setViewMode] = useState('preview');
  const [zoomLevel, setZoomLevel] = useState(100);
  const [copied, setCopied] = useState(false);
  const [reviewComment, setReviewComment] = useState('');
  const [liveDoc, setLiveDoc] = useState(selectedDoc || recentDocuments[0] || null);

  useEffect(() => {
    const target = selectedDoc || recentDocuments[0] || null;
    setLiveDoc(target);
    if (target?.id) {
      api.documents
        .getById(target.id)
        .then((res) => {
          if (res?.document) setLiveDoc(normalizeDocument(res.document));
        })
        .catch(() => {});
    }
  }, [selectedDoc, recentDocuments]);

  const doc = liveDoc;
  const isReviewer = currentUser?.role === 'admin' || currentUser?.role === 'reviewer';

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

  const handleCopyText = () => {
    const payload = doc.rawText || JSON.stringify(doc.extractedInfo, null, 2);
    navigator.clipboard?.writeText(payload);
    setCopied(true);
    showToast('Extracted text copied to clipboard', 'success');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadOriginal = async () => {
    try {
      await api.documents.download(doc.id, doc.name);
      showToast(`Downloading ${doc.name}...`, 'success');
    } catch (err) {
      showToast(err.message || 'Failed to download document', 'error');
    }
  };

  const handleRescreen = async () => {
    try {
      await api.screening.rescreen(doc.id);
      if (setDocumentBeingScreened) {
        setDocumentBeingScreened({
          documentId: doc.id,
          name: doc.name,
          type: doc.type,
          size: doc.size
        });
      }
      showToast('Re-screening initiated...', 'info');
      setActiveTab('progress');
    } catch (err) {
      showToast(err.message || 'Failed to start re-screening', 'error');
    }
  };

  const findings = doc.findings || [];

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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            Screening Results
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Verification details for: <strong className="text-indigo-600">{doc.name}</strong>
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleDownloadOriginal}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-semibold text-xs shadow-md shadow-indigo-500/20 flex items-center gap-2 transition-all"
          >
            <Download className="w-4 h-4" />
            <span>Download File</span>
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
        {/* Left Column: Document Preview / Extracted Text */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-col overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between text-xs text-slate-600">
            <span className="font-semibold text-slate-800 truncate max-w-[200px]">
              {doc.name}
            </span>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setZoomLevel((z) => Math.max(z - 15, 60))}
                className="p-1 text-slate-500 hover:text-slate-800 rounded hover:bg-white transition-colors"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono text-slate-500 w-10 text-center">
                {zoomLevel}%
              </span>
              <button
                onClick={() => setZoomLevel((z) => Math.min(z + 15, 140))}
                className="p-1 text-slate-500 hover:text-slate-800 rounded hover:bg-white transition-colors"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setZoomLevel(100)}
                className="p-1 text-slate-500 hover:text-slate-800 rounded hover:bg-white transition-colors ml-1"
                title="Reset Zoom"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="p-6 bg-[#f1f5f9] min-h-[460px] flex items-center justify-center overflow-auto">
            {viewMode === 'preview' ? (
              <div
                style={{ transform: `scale(${zoomLevel / 100})`, transformOrigin: 'top center' }}
                className="transition-transform duration-200 w-full max-w-md bg-white rounded-lg shadow-lg border border-slate-200/90 p-7 text-slate-800 text-xs font-sans leading-relaxed space-y-4"
              >
                <div className="border-b border-slate-200 pb-3 text-center">
                  <div className="inline-block px-2 py-0.5 rounded bg-indigo-50 text-indigo-600 font-bold text-[9px] mb-1">
                    PRAMAAN DOCUMENT RECORD
                  </div>
                  <h2 className="text-base font-bold text-slate-900 tracking-tight break-all">
                    {doc.name}
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {doc.docType} • {doc.size} • Uploaded {doc.uploadDate}
                  </p>
                </div>

                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Summary
                  </h4>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    {doc.summary || 'Screening in progress or awaiting analysis.'}
                  </p>
                </div>

                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Extracted Content Preview
                  </h4>
                  <pre className="whitespace-pre-wrap font-sans text-[11px] text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-200 max-h-56 overflow-y-auto">
                    {doc.rawText || 'No text extracted yet.'}
                  </pre>
                </div>
              </div>
            ) : (
              <div className="w-full max-w-lg bg-slate-900 rounded-xl p-5 text-emerald-400 font-mono text-xs leading-relaxed shadow-lg overflow-x-auto relative space-y-4">
                <button
                  onClick={handleCopyText}
                  className="absolute top-3 right-3 px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[10px] flex items-center gap-1 border border-slate-700"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? 'Copied' : 'Copy Text'}</span>
                </button>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  Raw Extracted Document Text
                </div>
                <pre className="whitespace-pre-wrap text-slate-200 text-[11px] max-h-80 overflow-y-auto">
                  {doc.rawText || 'No extracted text available.'}
                </pre>
              </div>
            )}
          </div>

          <div className="p-4 border-t border-slate-100 flex items-center justify-center gap-3 bg-white">
            <button
              onClick={() => setViewMode('preview')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                viewMode === 'preview'
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/20'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Document Preview
            </button>

            <button
              onClick={() => setViewMode('extracted')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                viewMode === 'extracted'
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/20'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Extracted Text
            </button>
          </div>
        </div>

        {/* Right Column: Screening Details, Findings, Reviews */}
        <div className="lg:col-span-6 space-y-5">
          <div className={`p-4 rounded-2xl border flex items-start justify-between gap-4 ${
            doc.status === 'Passed'
              ? 'bg-emerald-50/70 border-emerald-200/80'
              : doc.status === 'Rejected'
              ? 'bg-rose-50/70 border-rose-200/80'
              : 'bg-amber-50/70 border-amber-200/80'
          }`}>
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
                <h3 className="font-bold text-sm text-slate-900">{doc.status}</h3>
                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  {doc.summary || 'Awaiting screening completion.'}
                </p>
              </div>
            </div>

            <div className="flex flex-col items-center shrink-0 bg-white/80 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-slate-200 shadow-xs">
              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                Confidence
              </span>
              <span className="text-base font-extrabold text-slate-900">
                {doc.confidenceScore !== null ? `${doc.confidenceScore}%` : '--'}
              </span>
            </div>
          </div>

          {/* Document Metadata */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
            <h3 className="font-bold text-sm text-slate-900 mb-3 pb-2 border-b border-slate-100">
              Document Metadata
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium">Owner</span>
                <span className="font-semibold text-slate-800">{doc.ownerName}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium">Document Type</span>
                <span className="font-semibold text-slate-800">{doc.docType}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium">Format</span>
                <span className="font-semibold text-slate-800">{doc.mimeType}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium">Size</span>
                <span className="font-semibold text-slate-800">{doc.size}</span>
              </div>
            </div>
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
                  <span>No discrepancies or tampering issues detected.</span>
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
                    onClick={handleRescreen}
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
                  onClick={handleRescreen}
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
