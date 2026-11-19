import React from 'react';
import {
  LayoutDashboard,
  UploadCloud,
  FileCheck2,
  History,
  BarChart3,
  Settings,
  Sparkles,
  ShieldCheck,
  ChevronRight,
  LogOut,
  X,
  User,
  Shield
} from 'lucide-react';

export default function Sidebar({
  activeTab,
  setActiveTab,
  isMobileOpen,
  setIsMobileOpen,
  onOpenTips,
  currentUser,
  onLogout
}) {
  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'upload', label: 'Upload Documents', icon: UploadCloud },
    { id: 'results', label: 'Screening Results', icon: FileCheck2 },
    { id: 'history', label: 'Document History', icon: History },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const isOfficer = currentUser?.role === 'admin';

  return (
    <>
      {/* Mobile backdrop */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 bg-slate-900/60 z-40 lg:hidden backdrop-blur-sm transition-opacity"
          onClick={() => setIsMobileOpen(false)}
        />
      )}

      {/* Sidebar container */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-50 w-64 bg-[#091124] text-slate-300 flex flex-col justify-between transition-transform duration-300 ease-in-out border-r border-[#15213f] lg:translate-x-0 ${
          isMobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Top: Logo & Nav items */}
        <div className="flex flex-col flex-1 px-4 py-5 overflow-y-auto">
          {/* Logo Brand: PRAMAAN */}
          <div className="flex items-center justify-between mb-6 px-2">
            <div
              className="flex items-center gap-3 cursor-pointer group"
              onClick={() => {
                setActiveTab('dashboard');
                setIsMobileOpen(false);
              }}
            >
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-blue-400 flex items-center justify-center shadow-lg shadow-indigo-500/25 group-hover:scale-105 transition-transform">
                <ShieldCheck className="w-6 h-6 text-white stroke-[2.2]" />
              </div>
              <div className="flex flex-col">
                <span className="font-black text-lg text-white tracking-wider">
                  PRAMAAN
                </span>
                <span className="text-[9.5px] text-slate-400 font-medium tracking-wide uppercase">
                  Document Screening
                </span>
              </div>
            </div>

            {/* Mobile close button */}
            <button
              onClick={() => setIsMobileOpen(false)}
              className="lg:hidden p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Active User Portal Indicator */}
          <div className="mb-5 px-3 py-2.5 rounded-xl bg-[#121c35] border border-[#1e2f5b]/80 flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0 ${
                isOfficer ? 'bg-indigo-600' : 'bg-blue-600'
              }`}>
                {isOfficer ? <Shield className="w-3.5 h-3.5" /> : <User className="w-3.5 h-3.5" />}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate">
                  {currentUser?.name || 'Ankit'}
                </p>
                <p className="text-[10px] text-indigo-300 font-medium truncate">
                  {currentUser?.roleName || 'Administrative Officer'}
                </p>
              </div>
            </div>

            <button
              onClick={onLogout}
              title="Sign Out / Switch Role"
              className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg hover:bg-slate-800/80 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Nav Items List */}
          <nav className="space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setActiveTab(item.id);
                    setIsMobileOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl font-medium text-sm transition-all duration-150 text-left group relative ${
                    isActive
                      ? 'bg-[#3b82f6] text-white shadow-md shadow-blue-600/30 font-semibold'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-[#131e38]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 transition-transform group-hover:scale-110 ${
                      isActive ? 'text-white' : 'text-slate-400 group-hover:text-indigo-400'
                    }`}
                  />
                  <span className="flex-1">{item.label}</span>
                  {isActive && (
                    <div className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Banner Card */}
        <div className="p-4 border-t border-[#15213f]/60">
          <div
            onClick={onOpenTips}
            className="p-4 rounded-2xl bg-gradient-to-br from-[#121f3f] to-[#0f172a] border border-[#1e2f5b] relative overflow-hidden cursor-pointer hover:border-indigo-500/50 transition-all group shadow-inner"
          >
            {/* Ambient background glow */}
            <div className="absolute -top-6 -right-6 w-24 h-24 bg-indigo-500/15 rounded-full blur-xl group-hover:bg-indigo-500/25 transition-all" />

            <div className="relative z-10 flex items-start justify-between">
              <div>
                <p className="text-xs font-bold text-white tracking-wide">
                  Smarter Screening
                </p>
                <p className="text-xs font-semibold text-slate-300">
                  Safer Decisions
                </p>
                <p className="text-[11px] font-medium text-indigo-400 mt-0.5 flex items-center gap-1">
                  with PRAMAAN <Sparkles className="w-3 h-3 text-indigo-300 animate-spin" style={{ animationDuration: '6s' }} />
                </p>
              </div>

              <div className="w-9 h-9 rounded-xl bg-indigo-600/30 border border-indigo-400/30 flex items-center justify-center text-indigo-300 group-hover:bg-indigo-600 group-hover:text-white transition-all shadow-md">
                <Sparkles className="w-4 h-4" />
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400 group-hover:text-indigo-300 pt-2 border-t border-white/5">
              <span>System Verification Guide</span>
              <ChevronRight className="w-3.5 h-3.5 transform group-hover:translate-x-1 transition-transform" />
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
