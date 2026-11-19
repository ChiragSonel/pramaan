import React, { useState } from 'react';
import {
  Search,
  Filter,
  Eye,
  FileText,
  ChevronLeft,
  ChevronRight,
  Download,
  CheckCircle2,
  AlertTriangle,
  Clock,
  XCircle,
  Plus,
  ShieldCheck
} from 'lucide-react';

export default function HistoryView({
  setActiveTab,
  setSelectedDoc,
  showToast,
  scannedDocuments
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [dateFilter, setDateFilter] = useState('All');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 5;

  const filteredDocs = scannedDocuments.filter((doc) => {
    const matchesSearch =
      doc.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (doc.extractedInfo?.name && doc.extractedInfo.name.toLowerCase().includes(searchTerm.toLowerCase()));
    const matchesStatus = statusFilter === 'All' || doc.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const totalPages = Math.ceil(filteredDocs.length / itemsPerPage) || 1;
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginatedDocs = filteredDocs.slice(startIndex, startIndex + itemsPerPage);

  const getStatusBadge = (status) => {
    switch (status) {
      case 'Completed':
      case 'Passed':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/60">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            Passed
          </span>
        );
      case 'Needs Review':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200/60">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
            Needs Review
          </span>
        );
      case 'Processing':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/60">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
            Processing
          </span>
        );
      case 'Rejected':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200/60">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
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

  const getFileBadge = (type) => {
    switch (type) {
      case 'PDF':
        return <span className="font-semibold text-rose-600 bg-rose-50 px-2 py-0.5 rounded text-[11px] border border-rose-200/60">PDF</span>;
      case 'DOCX':
        return <span className="font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded text-[11px] border border-blue-200/60">DOCX</span>;
      case 'JPG':
      case 'PNG':
        return <span className="font-semibold text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[11px] border border-amber-200/60">{type}</span>;
      default:
        return <span className="font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded text-[11px]">{type}</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Title & Subtitle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight">
            PRAMAAN Document History
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Real-time audit history of documents scanned and screened in this session.
          </p>
        </div>

        <button
          onClick={() => setActiveTab('upload')}
          className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-bold text-xs shadow-md shadow-indigo-500/20 flex items-center gap-2 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>+ Upload & Screen New Document</span>
        </button>
      </div>

      {/* Main Table Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
        {/* Filter Bar */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-6">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search documents..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all placeholder:text-slate-400"
            />
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            {/* Status Dropdown */}
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer font-medium"
            >
              <option value="All">All Status</option>
              <option value="Passed">Passed</option>
              <option value="Needs Review">Needs Review</option>
              <option value="Processing">Processing</option>
              <option value="Rejected">Rejected</option>
            </select>

            {/* Date Range Dropdown */}
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer font-medium"
            >
              <option value="All">Select Date Range</option>
              <option value="today">Today</option>
              <option value="last7">Last 7 Days</option>
              <option value="thisMonth">This Month</option>
            </select>
          </div>
        </div>

        {/* Empty History State */}
        {scannedDocuments.length === 0 ? (
          <div className="py-16 px-4 text-center max-w-md mx-auto">
            <div className="w-16 h-16 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-4 border border-indigo-100 shadow-xs">
              <ShieldCheck className="w-8 h-8 stroke-[1.8]" />
            </div>
            <h3 className="font-bold text-slate-900 text-base mb-1">
              No Document History Yet
            </h3>
            <p className="text-slate-500 text-xs leading-relaxed mb-5">
              All previous history has been cleared as requested. Any document you upload and screen in PRAMAAN will be automatically logged here and in Reports.
            </p>
            <button
              onClick={() => setActiveTab('upload')}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-bold text-xs shadow-md shadow-indigo-500/25 transition-all"
            >
              Upload Your First Document
            </button>
          </div>
        ) : (
          /* Documents Table */
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-slate-400 text-xs font-semibold border-b border-slate-100">
                    <th className="py-3 px-3">Document Name</th>
                    <th className="py-3 px-3">Type</th>
                    <th className="py-3 px-3">Upload Date</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedDocs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                        No documents found matching "{searchTerm}".
                      </td>
                    </tr>
                  ) : (
                    paginatedDocs.map((doc) => (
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
                            <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 group-hover:bg-indigo-50 group-hover:text-indigo-600 transition-colors">
                              <FileText className="w-4 h-4" />
                            </div>
                            <div>
                              <p className="font-semibold text-slate-800 text-xs group-hover:text-indigo-600 transition-colors">
                                {doc.name}
                              </p>
                              <p className="text-[11px] text-slate-400">{doc.size}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          {getFileBadge(doc.type)}
                        </td>
                        <td className="py-3.5 px-3 text-slate-500 text-xs">
                          {doc.uploadDate} <span className="text-[11px] text-slate-400">{doc.uploadTime}</span>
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
                            className="px-3.5 py-1.5 rounded-xl border border-slate-200 hover:border-indigo-500 text-slate-700 hover:text-indigo-600 text-xs font-semibold hover:bg-indigo-50/50 transition-all shadow-2xs"
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>
                Showing <strong className="text-slate-800">{filteredDocs.length > 0 ? startIndex + 1 : 0}</strong> to{' '}
                <strong className="text-slate-800">
                  {Math.min(startIndex + itemsPerPage, filteredDocs.length)}
                </strong> of <strong className="text-slate-800">{filteredDocs.length}</strong> entries
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                  disabled={currentPage === 1}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                {Array.from({ length: totalPages }).map((_, idx) => {
                  const page = idx + 1;
                  return (
                    <button
                      key={page}
                      onClick={() => setCurrentPage(page)}
                      className={`w-7 h-7 rounded-lg text-xs font-semibold transition-all ${
                        currentPage === page
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {page}
                    </button>
                  );
                })}

                <button
                  onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
