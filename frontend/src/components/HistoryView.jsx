import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Search,
  FileText,
  ChevronLeft,
  ChevronRight,
  Plus,
  ShieldCheck,
  Trash2,
  AlertTriangle,
  X,
  Calendar
} from 'lucide-react';
import { api, normalizeDocument } from '../api/client';

export default function HistoryView({
  setActiveTab,
  setSelectedDoc,
  showToast,
  globalSearchQuery = '',
  onRefreshWorkspace
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('All');
  const [selectedDate, setSelectedDate] = useState('');
  const [sortOrder, setSortOrder] = useState('uploaded_at_desc');
  const [currentPage, setCurrentPage] = useState(1);
  const dateInputRef = useRef(null);

  const [documents, setDocuments] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 5, totalPages: 1 });
  const [loading, setLoading] = useState(false);
  const [docPendingDelete, setDocPendingDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const activeQuery = (searchTerm || globalSearchQuery || '').trim();

  const fetchDocuments = useCallback(async () => {
    setLoading(true);
    try {
      let from = '';
      let to = '';
      if (dateFilter === 'custom' && selectedDate) {
        from = new Date(`${selectedDate}T00:00:00`).toISOString();
        to = new Date(`${selectedDate}T23:59:59.999`).toISOString();
      } else if (dateFilter === 'today') {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        from = new Date(`${yyyy}-${mm}-${dd}T00:00:00`).toISOString();
      } else if (dateFilter === 'last7') {
        const d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        from = d.toISOString();
      } else if (dateFilter === 'thisMonth') {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        from = new Date(`${yyyy}-${mm}-01T00:00:00`).toISOString();
      }

      const res = await api.documents.list({
        page: currentPage,
        limit: 5,
        search: activeQuery,
        status: statusFilter,
        from,
        to,
        sort: sortOrder
      });
      setDocuments((res.documents || []).map(normalizeDocument));
      if (res.pagination) setPagination(res.pagination);
    } catch (err) {
      showToast(err.message || 'Failed to load document history', 'error');
    } finally {
      setLoading(false);
    }
  }, [currentPage, activeQuery, statusFilter, dateFilter, selectedDate, sortOrder, showToast]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  const handleDeleteClick = (e, doc) => {
    e.stopPropagation();
    setDocPendingDelete(doc);
  };

  const handleConfirmDelete = async () => {
    if (!docPendingDelete || isDeleting) return;
    setIsDeleting(true);
    try {
      await api.documents.delete(docPendingDelete.id);
      showToast(`Deleted ${docPendingDelete.name}`, 'info');
      setDocPendingDelete(null);
      await fetchDocuments();
      if (onRefreshWorkspace) await onRefreshWorkspace();
    } catch (err) {
      showToast(err.message || 'Failed to delete document', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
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
      case 'JPG':
      case 'PNG':
        return <span className="font-semibold text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[11px] border border-amber-200/60">{type}</span>;
      default:
        return <span className="font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded text-[11px]">{type}</span>;
    }
  };

  const startIndex = (pagination.page - 1) * pagination.limit;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight">
            PRAMAAN Document History
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Search, filter, and inspect screened documents stored in the database.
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

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-6">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search documents..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all placeholder:text-slate-400"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer font-medium"
            >
              <option value="all">All Status</option>
              <option value="passed">Passed</option>
              <option value="review">Needs Review</option>
              <option value="processing">Processing</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
            </select>

            <select
              value={dateFilter}
              onChange={(e) => {
                const val = e.target.value;
                setDateFilter(val);
                if (val === 'custom') {
                  setTimeout(() => {
                    dateInputRef.current?.showPicker?.();
                    dateInputRef.current?.focus();
                  }, 0);
                } else {
                  setSelectedDate('');
                }
                setCurrentPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer font-medium"
            >
              <option value="All">All Dates</option>
              <option value="today">Today</option>
              <option value="last7">Last 7 Days</option>
              <option value="thisMonth">This Month</option>
              <option value="custom">Choose Date</option>
            </select>

            {dateFilter === 'custom' && (
              <div className="relative flex items-center">
                <Calendar className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-2.5" />
                <input
                  ref={dateInputRef}
                  type="date"
                  value={selectedDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedDate(val);
                    setCurrentPage(1);
                  }}
                  aria-label="Choose date from calendar"
                  title="Choose date from calendar"
                  className={`pl-8 ${selectedDate ? 'pr-7' : 'pr-2.5'} py-1.5 rounded-xl border text-xs bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer font-medium transition-colors ${
                    selectedDate
                      ? 'border-indigo-300 text-indigo-700 bg-indigo-50/40'
                      : 'border-slate-200 text-slate-600'
                  }`}
                />
                {selectedDate && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate('');
                      setDateFilter('All');
                      setCurrentPage(1);
                    }}
                    title="Clear chosen date"
                    aria-label="Clear chosen date"
                    className="absolute right-1.5 p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            <select
              value={sortOrder}
              onChange={(e) => {
                setSortOrder(e.target.value);
                setCurrentPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer font-medium"
            >
              <option value="uploaded_at_desc">Newest First</option>
              <option value="uploaded_at_asc">Oldest First</option>
              <option value="name_asc">Name (A-Z)</option>
              <option value="status_asc">Status</option>
            </select>
          </div>
        </div>

        {!loading && documents.length === 0 && !activeQuery && statusFilter === 'all' && dateFilter === 'All' ? (
          <div className="py-16 px-4 text-center max-w-md mx-auto">
            <div className="w-16 h-16 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-4 border border-indigo-100 shadow-xs">
              <ShieldCheck className="w-8 h-8 stroke-[1.8]" />
            </div>
            <h3 className="font-bold text-slate-900 text-base mb-1">
              No Document History Yet
            </h3>
            <p className="text-slate-500 text-xs leading-relaxed mb-5">
              Upload your first PDF or image document to run automated PRAMAAN verification.
            </p>
            <button
              onClick={() => setActiveTab('upload')}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-bold text-xs shadow-md shadow-indigo-500/25 transition-all"
            >
              Upload Your First Document
            </button>
          </div>
        ) : (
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
                  {loading ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                        Loading documents...
                      </td>
                    </tr>
                  ) : documents.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                        No documents found matching your filter criteria.
                      </td>
                    </tr>
                  ) : (
                    documents.map((doc) => (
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
                              <p className="text-[11px] text-slate-400">{doc.size} • {doc.docType}</p>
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
                          <div className="inline-flex items-center gap-2">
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
                            <button
                              onClick={(e) => handleDeleteClick(e, doc)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                              title="Delete document"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>
                Showing <strong className="text-slate-800">{pagination.total > 0 ? startIndex + 1 : 0}</strong> to{' '}
                <strong className="text-slate-800">
                  {Math.min(startIndex + pagination.limit, pagination.total)}
                </strong> of <strong className="text-slate-800">{pagination.total}</strong> entries
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                  disabled={currentPage === 1}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                {Array.from({ length: pagination.totalPages }).map((_, idx) => {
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
                  onClick={() => setCurrentPage((p) => Math.min(p + 1, pagination.totalPages))}
                  disabled={currentPage >= pagination.totalPages}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {docPendingDelete && (
        <div
          className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs"
          onClick={() => {
            if (!isDeleting) setDocPendingDelete(null);
          }}
        >
          <div
            className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl border border-slate-200 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 border border-rose-200/80 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">Confirm Delete</h3>
                  <p className="text-xs text-slate-500 mt-0.5">This action cannot be undone.</p>
                </div>
              </div>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDocPendingDelete(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                aria-label="Close delete confirmation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to permanently delete{' '}
              <strong className="text-slate-900 break-all">{docPendingDelete.name}</strong> and its screening results?
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDocPendingDelete(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-60"
              >
                {isDeleting ? 'Deleting...' : 'Delete Document'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
