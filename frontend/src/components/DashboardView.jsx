import React, { useState } from 'react';
import {
  FileText,
  CheckCircle2,
  Clock,
  AlertTriangle,
  UploadCloud,
  BarChart2,
  Calendar,
  ChevronRight,
  Plus
} from 'lucide-react';

export default function DashboardView({
  setActiveTab,
  setSelectedDoc,
  currentUser,
  dashboardStats,
  dashboardActivity = [],
  recentDocuments = []
}) {
  const [hoveredBar, setHoveredBar] = useState(null);

  const formatChange = (pct) => {
    if (pct === undefined || pct === null) return '0%';
    if (pct > 0) return `↑ ${pct}%`;
    if (pct < 0) return `↓ ${Math.abs(pct)}%`;
    return '0%';
  };

  const statsData = dashboardStats || {
    total: 0,
    screened: 0,
    pending: 0,
    flagged: 0,
    changes: { total: 0, screened: 0, pending: 0, flagged: 0 }
  };

  const stats = [
    {
      title: 'Total Documents',
      value: Number(statsData.total || 0).toLocaleString(),
      change: formatChange(statsData.changes?.total),
      changeType: (statsData.changes?.total || 0) >= 0 ? 'positive' : 'danger',
      icon: FileText,
      borderColor: 'border-blue-100',
      iconBg: 'bg-blue-100 text-blue-600'
    },
    {
      title: 'Screened Documents',
      value: Number(statsData.screened || 0).toLocaleString(),
      change: formatChange(statsData.changes?.screened),
      changeType: (statsData.changes?.screened || 0) >= 0 ? 'positive' : 'danger',
      icon: CheckCircle2,
      borderColor: 'border-emerald-100',
      iconBg: 'bg-emerald-100 text-emerald-600'
    },
    {
      title: 'Pending Documents',
      value: Number(statsData.pending || 0).toLocaleString(),
      change: formatChange(statsData.changes?.pending),
      changeType: 'neutral',
      icon: Clock,
      borderColor: 'border-amber-100',
      iconBg: 'bg-amber-100 text-amber-600'
    },
    {
      title: 'Flagged for Review',
      value: Number(statsData.flagged || 0).toLocaleString(),
      change: formatChange(statsData.changes?.flagged),
      changeType: (statsData.changes?.flagged || 0) > 0 ? 'danger' : 'positive',
      icon: AlertTriangle,
      borderColor: 'border-rose-100',
      iconBg: 'bg-rose-100 text-rose-600'
    }
  ];

  const maxDayTotal = Math.max(
    1,
    ...dashboardActivity.map((d) => (d.passed || 0) + (d.review || 0) + (d.pending || 0))
  );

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

  const todayFormatted = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric'
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            Welcome back, {currentUser?.name || 'User'}! <span className="inline-block animate-wave origin-bottom-right">👋</span>
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            PRAMAAN Document Screening & Verification Portal ({currentUser?.roleName || 'User'})
          </p>
        </div>
        <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white border border-slate-200/80 text-slate-600 text-xs font-medium shadow-xs self-start sm:self-auto">
          <Calendar className="w-3.5 h-3.5 text-slate-400" />
          <span>{todayFormatted}</span>
        </div>
      </div>

      {/* 4 Stat Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s, idx) => {
          const Icon = s.icon;
          return (
            <div
              key={idx}
              className={`p-5 rounded-2xl bg-white border ${s.borderColor} shadow-xs hover:shadow-md transition-all duration-200 flex flex-col justify-between group`}
            >
              <div className="flex items-center justify-between">
                <div className={`w-11 h-11 rounded-xl ${s.iconBg} flex items-center justify-center transition-transform group-hover:scale-110 shadow-xs`}>
                  <Icon className="w-5 h-5 stroke-[2.2]" />
                </div>
              </div>

              <div className="mt-4">
                <div className="text-2xl lg:text-3xl font-extrabold text-slate-900 tracking-tight">
                  {s.value}
                </div>
                <div className="flex items-center justify-between mt-1">
                  <span className="text-xs text-slate-500 font-medium">
                    {s.title}
                  </span>
                  <span className={`text-xs font-bold ${
                    s.changeType === 'positive'
                      ? 'text-emerald-600'
                      : s.changeType === 'danger'
                      ? 'text-rose-600'
                      : 'text-amber-600'
                  }`}>
                    {s.change}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h2 className="font-bold text-base text-slate-900">
                Recent Documents
              </h2>
              <button
                onClick={() => setActiveTab('history')}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition-colors flex items-center gap-1 group"
              >
                <span>View all audit logs</span>
                <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </button>
            </div>

            {recentDocuments.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-slate-400 text-xs mb-3">
                  No documents found. Upload a document to screen with PRAMAAN.
                </p>
                <button
                  onClick={() => setActiveTab('upload')}
                  className="px-4 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-600 font-bold text-xs border border-indigo-200 transition-colors inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Upload & Screen Document</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto mt-2">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="text-slate-400 text-xs font-semibold border-b border-slate-100">
                      <th className="py-3 px-3">Document Name</th>
                      <th className="py-3 px-3">Type</th>
                      <th className="py-3 px-3">Upload Date</th>
                      <th className="py-3 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recentDocuments.map((doc) => (
                      <tr
                        key={doc.id}
                        onClick={() => {
                          setSelectedDoc(doc);
                          setActiveTab('results');
                        }}
                        className="hover:bg-slate-50/80 transition-colors cursor-pointer group"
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
                          {doc.uploadDate}
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          {getStatusBadge(doc.status)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Screening Activity & Quick Actions */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-bold text-base text-slate-900">
                Screening Activity
              </h2>
            </div>

            <div className="flex items-center gap-3 text-[11px] text-slate-500 mb-4">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                <span>Passed</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                <span>Review</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-500" />
                <span>Pending</span>
              </div>
            </div>

            <div className="h-44 flex items-end justify-between gap-2 pt-2 px-1 border-b border-slate-100 pb-2 relative">
              {dashboardActivity.map((d, index) => {
                const passed = d.passed || 0;
                const review = d.review || 0;
                const pending = d.pending || 0;
                const total = passed + review + pending;
                const passedH = (passed / maxDayTotal) * 100;
                const reviewH = (review / maxDayTotal) * 100;
                const pendingH = (pending / maxDayTotal) * 100;

                const isHovered = hoveredBar === index;

                return (
                  <div
                    key={d.date}
                    className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group relative cursor-pointer"
                    onMouseEnter={() => setHoveredBar(index)}
                    onMouseLeave={() => setHoveredBar(null)}
                  >
                    {isHovered && (
                      <div className="absolute -top-12 z-20 bg-slate-900 text-white text-[10px] py-1 px-2 rounded shadow-lg whitespace-nowrap pointer-events-none">
                        <div><strong>{d.date}</strong>: {total} total</div>
                        <div className="text-emerald-300">✓ {passed} passed</div>
                      </div>
                    )}

                    <div className="w-full max-w-[20px] flex flex-col-reverse rounded-t-md overflow-hidden transition-all duration-300 group-hover:brightness-110 h-full justify-start">
                      {total === 0 ? (
                        <div className="h-1 bg-slate-100 rounded" />
                      ) : (
                        <>
                          <div style={{ height: `${passedH}%` }} className="bg-emerald-500 transition-all duration-500" />
                          <div style={{ height: `${reviewH}%` }} className="bg-amber-400 transition-all duration-500" />
                          <div style={{ height: `${pendingH}%` }} className="bg-blue-500 transition-all duration-500" />
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-between text-[10px] text-slate-400 font-medium pt-2 px-1">
              {dashboardActivity.map((d) => (
                <span key={d.date} className="flex-1 text-center truncate">
                  {d.date}
                </span>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5">
            <h2 className="font-bold text-base text-slate-900 mb-4">
              Quick Actions
            </h2>
            <div className="space-y-3">
              <button
                onClick={() => setActiveTab('upload')}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-semibold text-xs shadow-md shadow-indigo-500/20 flex items-center justify-center gap-2 transition-all hover:shadow-lg hover:shadow-indigo-500/30 active:scale-[0.99]"
              >
                <UploadCloud className="w-4 h-4" />
                <span>+ Upload Document</span>
              </button>

              <button
                onClick={() => setActiveTab('reports')}
                className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-semibold text-xs flex items-center justify-center gap-2 transition-all hover:border-slate-300 active:scale-[0.99]"
              >
                <BarChart2 className="w-4 h-4 text-slate-500" />
                <span>View Reports & Audit Log</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
