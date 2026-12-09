import React, { useState, useEffect } from 'react';
import {
  FileText,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Download,
  FileSpreadsheet,
  TrendingUp,
  ArrowRight,
  Check,
  Plus
} from 'lucide-react';
import { api, normalizeDocument } from '../api/client';

export default function ReportsView({
  showToast,
  reportsData,
  setActiveTab,
  setSelectedDoc
}) {
  const [selectedFilter, setSelectedFilter] = useState('All');
  const [hoveredTrendPoint, setHoveredTrendPoint] = useState(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [filteredReport, setFilteredReport] = useState(reportsData);

  useEffect(() => {
    setFilteredReport(reportsData);
  }, [reportsData]);

  useEffect(() => {
    if (!fromDate && !toDate) {
      setFilteredReport(reportsData);
      return;
    }
    api.reports
      .getSummary({ from: fromDate, to: toDate })
      .then((res) => {
        setFilteredReport({
          summary: res.summary,
          documents: (res.documents || []).map(normalizeDocument)
        });
      })
      .catch(() => {});
  }, [fromDate, toDate, reportsData]);

  const summary = filteredReport?.summary || {
    total: 0,
    passed: 0,
    review: 0,
    rejected: 0,
    pending: 0,
    donutBreakdown: { passed: 0, needsReview: 0, rejected: 0 },
    commonIssues: [],
    trend: []
  };
  const allDocs = filteredReport?.documents || [];

  const allPassed = allDocs.filter((d) => d.status === 'Passed');
  const allReview = allDocs.filter((d) => d.status === 'Needs Review');
  const allRejected = allDocs.filter((d) => d.status === 'Rejected');

  const handleExportCsv = async () => {
    try {
      showToast('Exporting CSV verification report...', 'info');
      await api.reports.exportReport('csv', fromDate, toDate);
    } catch (err) {
      showToast(err.message || 'CSV export failed', 'error');
    }
  };

  const handleExportPdf = async () => {
    try {
      showToast('Generating PDF Verification Report...', 'success');
      await api.reports.exportReport('pdf', fromDate, toDate);
    } catch (err) {
      showToast(err.message || 'PDF export failed', 'error');
    }
  };

  const getActiveDocuments = () => {
    switch (selectedFilter) {
      case 'Passed':
        return allPassed;
      case 'Needs Review':
        return allReview;
      case 'Rejected':
        return allRejected;
      default:
        return allDocs;
    }
  };

  const activeList = getActiveDocuments();

  const handleCardClick = (category) => {
    setSelectedFilter(category);
    showToast(`Filtering reports: Showing ${category} documents`, 'info');
    const tableEl = document.getElementById('scanned-registry-section');
    if (tableEl) {
      tableEl.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const C = 251.327;
  const passedPct = summary.donutBreakdown?.passed ?? 0;
  const reviewPct = summary.donutBreakdown?.needsReview ?? 0;
  const rejectedPct = summary.donutBreakdown?.rejected ?? 0;

  const passedLen = (passedPct / 100) * C;
  const reviewLen = (reviewPct / 100) * C;
  const rejectedLen = (rejectedPct / 100) * C;

  const passedOffset = 0;
  const reviewOffset = -passedLen;
  const rejectedOffset = -(passedLen + reviewLen);

  const trend = summary.trend && summary.trend.length > 0
    ? summary.trend
    : [
        { date: 'Day 1', count: 0 },
        { date: 'Day 2', count: 0 },
        { date: 'Day 3', count: 0 },
        { date: 'Day 4', count: 0 },
        { date: 'Day 5', count: 0 },
        { date: 'Day 6', count: 0 },
        { date: 'Day 7', count: 0 }
      ];

  const maxTrend = Math.max(1, ...trend.map((t) => t.count));
  const linePoints = trend.map((t, idx) => {
    const x = 30 + (idx * 325) / Math.max(1, trend.length - 1);
    const y = 130 - (t.count / maxTrend) * 105;
    return { x, y, val: t.count, date: t.date };
  });

  const svgPath = `M ${linePoints.map((p) => `${p.x},${p.y}`).join(' L ')}`;
  const areaPath = `${svgPath} L 355,140 L 30,140 Z`;

  const getStatusBadge = (status) => {
    switch (status) {
      case 'Passed':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            Passed
          </span>
        );
      case 'Needs Review':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            Needs Review
          </span>
        );
      case 'Rejected':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">
            <XCircle className="w-3.5 h-3.5 text-rose-600" />
            Rejected
          </span>
        );
      default:
        return (
          <span className="px-3 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-700">
            {status}
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            PRAMAAN Reports & Audit Log
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Click on any status below (Passed, Needs Review, Rejected) to view its scanned records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-700 bg-white"
            title="From date"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-700 bg-white"
            title="To date"
          />
          <button
            onClick={handleExportCsv}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200/80 font-semibold text-xs flex items-center gap-1.5 transition-all shadow-xs"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>Export CSV</span>
          </button>

          <button
            onClick={handleExportPdf}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-semibold text-xs shadow-md shadow-indigo-500/20 flex items-center gap-2 transition-all"
          >
            <Download className="w-4 h-4" />
            <span>Download PDF</span>
          </button>
        </div>
      </div>

      {/* 4 Interactive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          onClick={() => handleCardClick('All')}
          className={`p-5 rounded-2xl bg-white border cursor-pointer transition-all duration-200 flex flex-col justify-between group hover:shadow-lg ${
            selectedFilter === 'All'
              ? 'ring-2 ring-indigo-500 border-indigo-500 shadow-md'
              : 'border-slate-200/80 shadow-xs hover:border-indigo-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-500 font-bold uppercase tracking-wider">Total Scanned</span>
            <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <FileText className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl lg:text-3xl font-black text-slate-900 tracking-tight">
              {Number(summary.total || 0).toLocaleString()}
            </div>
            <div className="flex items-center justify-between mt-1 text-xs">
              <span className="text-indigo-600 font-bold">All records</span>
              <span className="text-[11px] text-slate-400 group-hover:text-indigo-600 transition-colors">Click to view all →</span>
            </div>
          </div>
        </div>

        <div
          onClick={() => handleCardClick('Passed')}
          className={`p-5 rounded-2xl bg-white border cursor-pointer transition-all duration-200 flex flex-col justify-between group hover:shadow-lg ${
            selectedFilter === 'Passed'
              ? 'ring-2 ring-emerald-500 border-emerald-500 bg-emerald-50/20 shadow-md'
              : 'border-slate-200/80 shadow-xs hover:border-emerald-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs text-emerald-700 font-bold uppercase tracking-wider flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              Passed
            </span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl lg:text-3xl font-black text-emerald-700 tracking-tight">
              {Number(summary.passed || 0).toLocaleString()}
            </div>
            <div className="flex items-center justify-between mt-1 text-xs">
              <span className="text-emerald-600 font-bold">{passedPct}% share</span>
              <span className="text-[11px] text-slate-400 group-hover:text-emerald-700 font-medium">Open Passed →</span>
            </div>
          </div>
        </div>

        <div
          onClick={() => handleCardClick('Needs Review')}
          className={`p-5 rounded-2xl bg-white border cursor-pointer transition-all duration-200 flex flex-col justify-between group hover:shadow-lg ${
            selectedFilter === 'Needs Review'
              ? 'ring-2 ring-amber-500 border-amber-500 bg-amber-50/20 shadow-md'
              : 'border-slate-200/80 shadow-xs hover:border-amber-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs text-amber-700 font-bold uppercase tracking-wider flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              Needs Review
            </span>
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl lg:text-3xl font-black text-amber-700 tracking-tight">
              {Number(summary.review || 0).toLocaleString()}
            </div>
            <div className="flex items-center justify-between mt-1 text-xs">
              <span className="text-amber-600 font-bold">{reviewPct}% flagged</span>
              <span className="text-[11px] text-slate-400 group-hover:text-amber-700 font-medium">Open Review →</span>
            </div>
          </div>
        </div>

        <div
          onClick={() => handleCardClick('Rejected')}
          className={`p-5 rounded-2xl bg-white border cursor-pointer transition-all duration-200 flex flex-col justify-between group hover:shadow-lg ${
            selectedFilter === 'Rejected'
              ? 'ring-2 ring-rose-500 border-rose-500 bg-rose-50/20 shadow-md'
              : 'border-slate-200/80 shadow-xs hover:border-rose-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs text-rose-700 font-bold uppercase tracking-wider flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-500" />
              Rejected
            </span>
            <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <XCircle className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl lg:text-3xl font-black text-rose-700 tracking-tight">
              {Number(summary.rejected || 0).toLocaleString()}
            </div>
            <div className="flex items-center justify-between mt-1 text-xs">
              <span className="text-rose-600 font-bold">{rejectedPct}% blocked</span>
              <span className="text-[11px] text-slate-400 group-hover:text-rose-700 font-medium">Open Rejected →</span>
            </div>
          </div>
        </div>
      </div>

      {/* Middle Visuals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
            <h3 className="font-bold text-sm text-slate-900">
              Screening Results Breakdown
            </h3>
            <span className="text-[11px] text-slate-400">Click slice to filter</span>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-around gap-6 my-2">
            <div className="relative w-40 h-40 flex items-center justify-center">
              <svg className="w-full h-full transform -rotate-90" viewBox="0 0 100 100">
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  fill="transparent"
                  stroke="#10b981"
                  strokeWidth="14"
                  strokeDasharray={`${passedLen} ${C}`}
                  strokeDashoffset={passedOffset}
                  className="transition-all hover:stroke-[17] cursor-pointer"
                  onClick={() => handleCardClick('Passed')}
                />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  fill="transparent"
                  stroke="#f59e0b"
                  strokeWidth="14"
                  strokeDasharray={`${reviewLen} ${C}`}
                  strokeDashoffset={reviewOffset}
                  className="transition-all hover:stroke-[17] cursor-pointer"
                  onClick={() => handleCardClick('Needs Review')}
                />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  fill="transparent"
                  stroke="#f43f5e"
                  strokeWidth="14"
                  strokeDasharray={`${rejectedLen} ${C}`}
                  strokeDashoffset={rejectedOffset}
                  className="transition-all hover:stroke-[17] cursor-pointer"
                  onClick={() => handleCardClick('Rejected')}
                />
              </svg>

              <div className="absolute text-center flex flex-col items-center pointer-events-none">
                <span className="text-xl font-black text-slate-900 tracking-tight">
                  {Number(summary.total || 0).toLocaleString()}
                </span>
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">
                  {selectedFilter}
                </span>
              </div>
            </div>

            <div className="space-y-2.5 w-full sm:w-auto">
              <button
                onClick={() => handleCardClick('Passed')}
                className={`w-full flex items-center justify-between gap-4 px-3 py-1.5 rounded-xl text-xs transition-all ${
                  selectedFilter === 'Passed' ? 'bg-emerald-50 font-bold border border-emerald-300' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  <span className="text-slate-700">Passed</span>
                </div>
                <span className="font-extrabold text-emerald-700">{passedPct}%</span>
              </button>

              <button
                onClick={() => handleCardClick('Needs Review')}
                className={`w-full flex items-center justify-between gap-4 px-3 py-1.5 rounded-xl text-xs transition-all ${
                  selectedFilter === 'Needs Review' ? 'bg-amber-50 font-bold border border-amber-300' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                  <span className="text-slate-700">Needs Review</span>
                </div>
                <span className="font-extrabold text-amber-700">{reviewPct}%</span>
              </button>

              <button
                onClick={() => handleCardClick('Rejected')}
                className={`w-full flex items-center justify-between gap-4 px-3 py-1.5 rounded-xl text-xs transition-all ${
                  selectedFilter === 'Rejected' ? 'bg-rose-50 font-bold border border-rose-300' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  <span className="text-slate-700">Rejected</span>
                </div>
                <span className="font-extrabold text-rose-700">{rejectedPct}%</span>
              </button>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2 pb-2 border-b border-slate-100">
            <h3 className="font-bold text-sm text-slate-900">
              Screening Activity Trend
            </h3>
            <span className="text-xs text-indigo-600 font-semibold flex items-center gap-1">
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Real-time verification volume</span>
            </span>
          </div>

          <div className="relative h-44 w-full pt-4">
            <svg className="w-full h-full overflow-visible" viewBox="0 0 380 150">
              <line x1="30" y1="20" x2="355" y2="20" stroke="#f1f5f9" strokeDasharray="4 4" />
              <line x1="30" y1="60" x2="355" y2="60" stroke="#f1f5f9" strokeDasharray="4 4" />
              <line x1="30" y1="100" x2="355" y2="100" stroke="#f1f5f9" strokeDasharray="4 4" />
              <line x1="30" y1="140" x2="355" y2="140" stroke="#e2e8f0" />

              <defs>
                <linearGradient id="prmGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6366f1" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="#6366f1" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <path d={areaPath} fill="url(#prmGradient)" />
              <path
                d={svgPath}
                fill="none"
                stroke="#6366f1"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {linePoints.map((p, idx) => (
                <g key={idx} className="cursor-pointer">
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={hoveredTrendPoint === idx ? 6 : 4}
                    fill="#ffffff"
                    stroke="#6366f1"
                    strokeWidth="2.5"
                    className="transition-all"
                    onMouseEnter={() => setHoveredTrendPoint(idx)}
                    onMouseLeave={() => setHoveredTrendPoint(null)}
                  />
                  {hoveredTrendPoint === idx && (
                    <text x={p.x} y={p.y - 10} textAnchor="middle" fill="#1e293b" fontSize="10" fontWeight="bold">
                      {p.val}
                    </text>
                  )}
                </g>
              ))}
            </svg>

            <div className="flex justify-between text-[10px] text-slate-400 font-medium px-4 mt-1">
              {linePoints.map((p) => (
                <span key={p.date}>{p.date}</span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Registry Table */}
      <div
        id="scanned-registry-section"
        className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-6 lg:p-7 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <FileText className="w-4 h-4" />
              </div>
              <h3 className="font-extrabold text-base text-slate-900 tracking-tight">
                Scanned Documents Registry
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Showing records filtered by: <strong className="text-indigo-600">{selectedFilter}</strong> ({activeList.length} records)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-2xl self-start sm:self-auto text-xs">
            <button
              onClick={() => setSelectedFilter('All')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all ${
                selectedFilter === 'All' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              All ({allDocs.length})
            </button>
            <button
              onClick={() => setSelectedFilter('Passed')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 ${
                selectedFilter === 'Passed' ? 'bg-emerald-600 text-white shadow-xs' : 'text-emerald-700 hover:text-emerald-800'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              <span>Passed ({allPassed.length})</span>
            </button>
            <button
              onClick={() => setSelectedFilter('Needs Review')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 ${
                selectedFilter === 'Needs Review' ? 'bg-amber-500 text-white shadow-xs' : 'text-amber-700 hover:text-amber-800'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Needs Review ({allReview.length})</span>
            </button>
            <button
              onClick={() => setSelectedFilter('Rejected')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 ${
                selectedFilter === 'Rejected' ? 'bg-rose-600 text-white shadow-xs' : 'text-rose-700 hover:text-rose-800'
              }`}
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>Rejected ({allRejected.length})</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-slate-400 font-semibold border-b border-slate-100 uppercase tracking-wider text-[10px]">
                <th className="py-3 px-3">Document Name</th>
                <th className="py-3 px-3">Owner</th>
                <th className="py-3 px-3">Scanned Timestamp</th>
                <th className="py-3 px-3 text-center">Confidence</th>
                <th className="py-3 px-3 text-center">Status</th>
                <th className="py-3 px-3 text-right">Audit Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activeList.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    No records in this category.
                  </td>
                </tr>
              ) : (
                activeList.map((doc) => (
                  <tr
                    key={doc.id}
                    className="hover:bg-slate-50/80 transition-colors group cursor-pointer"
                    onClick={() => {
                      setSelectedDoc(doc);
                      setActiveTab('results');
                    }}
                  >
                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 border border-indigo-100">
                          <FileText className="w-4 h-4" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-800 text-xs group-hover:text-indigo-600 transition-colors">
                            {doc.name}
                          </p>
                          <span className="text-[10px] text-slate-400">{doc.size} • {doc.type}</span>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-3 text-slate-700 font-semibold">
                      {doc.ownerName}
                    </td>

                    <td className="py-3.5 px-3 text-slate-500">
                      <div>{doc.uploadDate}</div>
                      <div className="text-[10px] text-slate-400">{doc.uploadTime}</div>
                    </td>

                    <td className="py-3.5 px-3 text-center">
                      <span className="font-black text-slate-800 bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                        {doc.confidenceScore !== null ? `${doc.confidenceScore}%` : '--'}
                      </span>
                    </td>

                    <td className="py-3.5 px-3 text-center">
                      {getStatusBadge(doc.status)}
                    </td>

                    <td className="py-3.5 px-3 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedDoc(doc);
                          setActiveTab('results');
                        }}
                        className="px-3.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-600 text-indigo-600 hover:text-white font-bold text-xs transition-all shadow-xs border border-indigo-200/60 flex items-center gap-1.5 ml-auto"
                      >
                        <span>View Details</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>
            Showing <strong className="text-slate-800">{activeList.length}</strong> verified entries in <strong className="text-indigo-600">{selectedFilter}</strong>
          </span>

          <button
            onClick={() => setActiveTab('upload')}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-bold text-xs shadow-md shadow-indigo-500/20 flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Screen Another Document</span>
          </button>
        </div>
      </div>
    </div>
  );
}
