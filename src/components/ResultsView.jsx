import React, { useState } from 'react';
import {
  Download,
  ArrowLeft,
  ZoomIn,
  ZoomOut,
  RotateCw,
  FileText,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  Check,
  Copy,
  ExternalLink,
  Sparkles,
  RefreshCw,
  ChevronRight,
  ShieldCheck,
  Eye
} from 'lucide-react';

export default function ResultsView({
  selectedDoc,
  setActiveTab,
  showToast,
  onUpdateDocStatus
}) {
  const [viewMode, setViewMode] = useState('preview');
  const [zoomLevel, setZoomLevel] = useState(100);
  const [copied, setCopied] = useState(false);

  const doc = selectedDoc || {
    id: 'sample-prm-1',
    name: 'Resume_JohnDoe.pdf',
    type: 'PDF',
    size: '2.4 MB',
    status: 'Needs Review',
    confidenceScore: 84,
    extractedInfo: {
      name: 'John Doe',
      email: 'john.doe@example.com',
      phone: '+91 98765 43210',
      education: 'B.Tech - Computer Science',
      experience: '2 years',
      skills: ['React.js', 'Node.js', 'Python', 'TailwindCSS'],
      currentRole: 'Software Engineer',
      institution: 'National Institute of Technology'
    },
    checklist: [
      { id: 'c1', label: 'Required Fields', value: 'Complete', status: 'success' },
      { id: 'c2', label: 'Document Readability', value: 'Good', status: 'success' },
      { id: 'c3', label: 'Missing Information', value: '1 Field', status: 'warning' },
      { id: 'c4', label: 'Inconsistencies', value: '2 potential issues', status: 'danger' },
      { id: 'c5', label: 'Final Status', value: 'Needs Review', status: 'danger' }
    ],
    detectedIssues: [
      'Missing permanent address line in document header.',
      'Experience dates do not match with the mentioned duration.'
    ]
  };

  const handleCopyText = () => {
    const jsonStr = JSON.stringify(doc.extractedInfo, null, 2);
    navigator.clipboard?.writeText(jsonStr);
    setCopied(true);
    showToast('Extracted OCR data copied to clipboard', 'success');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadReport = () => {
    showToast(`Downloading PRAMAAN Verification Report for ${doc.name}...`, 'success');
  };

  const handleApprove = () => {
    if (onUpdateDocStatus) {
      onUpdateDocStatus(doc.id, 'Passed');
    }
    showToast(`Document "${doc.name}" Approved and recorded in Reports under Passed!`, 'success');
  };

  const handleReject = () => {
    if (onUpdateDocStatus) {
      onUpdateDocStatus(doc.id, 'Rejected');
    }
    showToast(`Document "${doc.name}" Rejected and recorded in Reports under Rejected!`, 'error');
  };

  const getChecklistBadge = (status, value) => {
    switch (status) {
      case 'success':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/60">
            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
            {value}
          </span>
        );
      case 'warning':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200/60">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
            {value}
          </span>
        );
      case 'danger':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200/60">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
            {value}
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700">
            {value}
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Bar: Title & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            Screening Results & AI Insights
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Automated verification results for: <strong className="text-indigo-600">{doc.name}</strong>
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleDownloadReport}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-semibold text-xs shadow-md shadow-indigo-500/20 flex items-center gap-2 transition-all"
          >
            <Download className="w-4 h-4" />
            <span>Download Report</span>
          </button>

          <button
            onClick={() => setActiveTab('reports')}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/80 font-semibold text-xs flex items-center gap-1.5 transition-all shadow-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-slate-500" />
            <span>Back to Reports</span>
          </button>
        </div>
      </div>

      {/* Main Grid: Split Preview & Analysis */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Document Preview Pane */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-col overflow-hidden">
          {/* Document Preview Toolbar */}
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

          {/* Document Content Box */}
          <div className="p-6 bg-[#f1f5f9] min-h-[500px] flex items-center justify-center overflow-auto">
            {viewMode === 'preview' ? (
              <div
                style={{ transform: `scale(${zoomLevel / 100})`, transformOrigin: 'top center' }}
                className="transition-transform duration-200 w-full max-w-md bg-white rounded-lg shadow-lg border border-slate-200/90 p-8 text-slate-800 text-xs font-sans leading-relaxed space-y-4"
              >
                <div className="border-b border-slate-200 pb-4 text-center">
                  <div className="inline-block px-2 py-0.5 rounded bg-indigo-50 text-indigo-600 font-bold text-[9px] mb-1">
                    PRAMAAN VERIFIED DOCUMENT
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                    {doc.extractedInfo?.name || 'John Doe'}
                  </h2>
                  <p className="text-xs font-semibold text-indigo-600 mt-0.5">
                    {doc.extractedInfo?.currentRole || 'Software Engineer'}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {doc.extractedInfo?.email} • {doc.extractedInfo?.phone}
                  </p>
                </div>

                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1 border-b border-slate-100 pb-0.5">
                    Education
                  </h4>
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="font-semibold text-slate-800 text-xs">
                        {doc.extractedInfo?.education || 'B.Tech - Computer Science'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {doc.extractedInfo?.institution || 'National Institute of Technology'}
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-400 font-mono">2020 - 2024</span>
                  </div>
                </div>

                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1 border-b border-slate-100 pb-0.5">
                    Experience ({doc.extractedInfo?.experience || '2 years'})
                  </h4>
                  <div>
                    <div className="flex justify-between items-start">
                      <p className="font-semibold text-slate-800 text-xs">
                        Associate Full-Stack Developer
                      </p>
                      <span className="text-[11px] text-slate-400 font-mono">Jan 2024 - Present</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 leading-normal">
                      Developed high-performance web applications using React, Tailwind, and Node.js. Integrated AI validation pipelines for automated document verification.
                    </p>
                  </div>
                </div>

                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1 border-b border-slate-100 pb-0.5">
                    Technical Skills
                  </h4>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {(doc.extractedInfo?.skills || ['React', 'Node.js', 'Python']).map((s) => (
                      <span
                        key={s}
                        className="px-2 py-0.5 bg-slate-100 text-slate-700 text-[10px] rounded font-medium"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="w-full max-w-lg bg-slate-900 rounded-xl p-5 text-emerald-400 font-mono text-xs leading-relaxed shadow-lg overflow-x-auto relative">
                <button
                  onClick={handleCopyText}
                  className="absolute top-3 right-3 px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[10px] flex items-center gap-1 border border-slate-700"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? 'Copied' : 'Copy JSON'}</span>
                </button>
                <pre>{JSON.stringify(doc.extractedInfo, null, 2)}</pre>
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

        {/* Right Column: AI Analysis, Checklist, Detected Issues */}
        <div className="lg:col-span-6 space-y-5">
          {/* Alert Status Banner */}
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
                <h3 className="font-bold text-sm text-slate-900">
                  {doc.status}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  {doc.status === 'Passed'
                    ? 'All verification rules satisfied. Document approved by PRAMAAN AI.'
                    : doc.status === 'Rejected'
                    ? 'Document failed compliance checks and has been rejected.'
                    : 'Some issues were found in the document. Please review the details below.'}
                </p>
              </div>
            </div>

            <div className="flex flex-col items-center shrink-0 bg-white/80 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-slate-200 shadow-xs">
              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                AI Confidence
              </span>
              <span className="text-base font-extrabold text-slate-900">
                {doc.confidenceScore || 84}%
              </span>
            </div>
          </div>

          {/* Extracted Information Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
            <h3 className="font-bold text-sm text-slate-900 mb-3 pb-2 border-b border-slate-100">
              Extracted Information
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium">Name</span>
                <span className="font-semibold text-slate-800">{doc.extractedInfo?.name || 'N/A'}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium">Email</span>
                <span className="font-semibold text-slate-800">{doc.extractedInfo?.email || 'N/A'}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium">Phone</span>
                <span className="font-semibold text-slate-800">{doc.extractedInfo?.phone || 'N/A'}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-50">
                <span className="text-slate-400 font-medium">Education</span>
                <span className="font-semibold text-slate-800">{doc.extractedInfo?.education || 'N/A'}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-50 sm:col-span-2">
                <span className="text-slate-400 font-medium">Experience</span>
                <span className="font-semibold text-slate-800">{doc.extractedInfo?.experience || 'N/A'}</span>
              </div>
            </div>
          </div>

          {/* Screening Checklist Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
            <h3 className="font-bold text-sm text-slate-900 mb-3 pb-2 border-b border-slate-100">
              Screening Checklist
            </h3>
            <div className="space-y-2.5">
              {(doc.checklist || []).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between text-xs py-1 border-b border-slate-50 last:border-none"
                >
                  <span className="text-slate-600 font-medium">{item.label}</span>
                  {getChecklistBadge(item.status, item.value)}
                </div>
              ))}
            </div>
          </div>

          {/* Detected Issues Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
            <h3 className="font-bold text-sm text-slate-900 mb-3 pb-2 border-b border-slate-100 flex items-center justify-between">
              <span>Detected Issues</span>
              <span className="text-[11px] font-semibold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
                {(doc.detectedIssues || []).length} warnings
              </span>
            </h3>
            <div className="space-y-2 text-xs">
              {(doc.detectedIssues || []).length === 0 ? (
                <div className="text-emerald-600 font-medium flex items-center gap-2 py-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>No discrepancies or forgery detected in this document.</span>
                </div>
              ) : (
                (doc.detectedIssues || []).map((issue, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-xl bg-amber-50/60 border border-amber-200/60 text-amber-900 flex items-start gap-2.5"
                  >
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{issue}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Review Decision Buttons */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                onClick={handleApprove}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-sm flex items-center gap-1.5 transition-all"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Mark as Passed</span>
              </button>

              <button
                onClick={handleReject}
                className="px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-xs transition-all flex items-center gap-1.5"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Mark as Rejected</span>
              </button>
            </div>

            <button
              onClick={() => {
                showToast('Initiating re-screening...', 'info');
                setActiveTab('progress');
              }}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Re-screen with AI</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
