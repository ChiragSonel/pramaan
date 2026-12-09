import React, { useState, useRef, useEffect } from 'react';
import {
  Search,
  Bell,
  AlertCircle,
  Menu,
  ChevronDown,
  User,
  Sliders,
  LogOut,
  Settings,
  FileText,
  CheckCheck
} from 'lucide-react';
import { api, normalizeDocument } from '../api/client';

export default function Header({
  setIsMobileOpen,
  searchQuery,
  setSearchQuery,
  activeTab,
  setActiveTab,
  setSelectedDoc,
  currentUser,
  onLogout,
  notifications = [],
  onRefreshNotifications,
  themeMode
}) {
  const [showNotifications, setShowNotifications] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);

  const notifRef = useRef(null);
  const userMenuRef = useRef(null);
  const searchRef = useRef(null);

  const isDark = themeMode === 'dark';

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setShowSearchDropdown(false);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const res = await api.search.query(trimmed);
        setSearchResults((res?.results || []).map(normalizeDocument));
        setShowSearchDropdown(true);
      } catch {
        setSearchResults([]);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handleToggleNotifications = async () => {
    setShowNotifications((prev) => !prev);
  };

  const handleMarkRead = async (id) => {
    try {
      await api.notifications.markRead(id);
      if (onRefreshNotifications) onRefreshNotifications();
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.notifications.markAllRead();
      if (onRefreshNotifications) onRefreshNotifications();
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    function handleClickOutside(e) {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setShowNotifications(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setShowUserMenu(false);
      }
      if (searchRef.current && !searchRef.current.contains(e.target)) {
        setShowSearchDropdown(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <header className={`sticky top-0 z-30 px-4 lg:px-8 py-3.5 flex items-center justify-between border-b transition-colors shadow-xs ${
      isDark
        ? 'bg-[#0B132B] border-slate-800 text-white'
        : 'bg-white border-slate-200/80 text-slate-800'
    }`}>
      {/* Left: Mobile hamburger & Global Search Bar */}
      <div className="flex items-center gap-3 flex-1 max-w-xl" ref={searchRef}>
        <button
          onClick={() => setIsMobileOpen(true)}
          className="lg:hidden p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
          aria-label="Open navigation"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="relative w-full max-w-md">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search documents in PRAMAAN..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onFocus={() => {
              if (searchQuery.trim() && searchResults.length > 0) setShowSearchDropdown(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchQuery.trim()) {
                setShowSearchDropdown(false);
                setActiveTab('history');
              }
            }}
            className={`w-full text-xs pl-9 pr-4 py-2 rounded-xl border focus:outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all ${
              isDark
                ? 'bg-[#070D1E] border-slate-800 text-white placeholder:text-slate-500 focus:border-indigo-500'
                : 'bg-[#f8fafc] border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-indigo-500'
            }`}
          />
          {searchQuery && (
            <button
              onClick={() => {
                setSearchQuery('');
                setShowSearchDropdown(false);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600 bg-slate-200 rounded-full w-4 h-4 flex items-center justify-center"
            >
              ×
            </button>
          )}

          {showSearchDropdown && (
            <div className={`absolute left-0 right-0 mt-2 rounded-2xl shadow-2xl border py-2 z-50 max-h-80 overflow-y-auto ${
              isDark ? 'bg-[#0D1838] border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-800'
            }`}>
              {searchResults.length === 0 ? (
                <div className="px-4 py-3 text-xs text-slate-400">
                  No documents match "{searchQuery}"
                </div>
              ) : (
                searchResults.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => {
                      if (setSelectedDoc) setSelectedDoc(doc);
                      setShowSearchDropdown(false);
                      setActiveTab('results');
                    }}
                    className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 text-xs transition-colors ${
                      isDark ? 'hover:bg-slate-800/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-indigo-500 shrink-0" />
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{doc.name}</p>
                        <p className="text-[10px] text-slate-400 truncate">
                          {doc.docType} • {doc.status}
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] font-semibold text-indigo-500 shrink-0">Open →</span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right controls: Notifications, User Profile & TOP RIGHT SETTINGS (ICON ONLY) */}
      <div className="flex items-center gap-2 sm:gap-3.5">
        {/* Notifications Dropdown */}
        <div className="relative" ref={notifRef}>
          <button
            onClick={handleToggleNotifications}
            className={`relative p-2 rounded-xl transition-colors ${
              isDark
                ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
            }`}
            aria-label="View notifications"
          >
            <Bell className="w-5 h-5" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 bg-rose-500 rounded-full ring-2 ring-white animate-pulse" />
            )}
          </button>

          {showNotifications && (
            <div className={`absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl shadow-2xl border py-2 z-50 overflow-hidden ${
              isDark ? 'bg-[#0D1838] border-slate-800 text-white' : 'bg-white border-slate-200/90 text-slate-900'
            }`}>
              <div className="px-4 py-2.5 border-b border-slate-100/10 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h4 className="font-semibold text-sm">PRAMAAN Notifications</h4>
                  {unreadCount > 0 && (
                    <span className="px-2 py-0.5 text-[10px] font-semibold bg-rose-500/20 text-rose-500 rounded-full border border-rose-500/30">
                      {unreadCount} unread
                    </span>
                  )}
                </div>
                {unreadCount > 0 && (
                  <button
                    onClick={handleMarkAllRead}
                    className="text-[11px] font-semibold text-indigo-500 hover:text-indigo-600 flex items-center gap-1"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Mark all read</span>
                  </button>
                )}
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100/10">
                {notifications.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">
                    No notifications yet.
                  </div>
                ) : (
                  notifications.map((item) => (
                    <div
                      key={item.id}
                      className={`p-3.5 hover:bg-slate-50/5 transition-colors cursor-pointer flex gap-3 ${
                        !item.isRead ? (isDark ? 'bg-indigo-950/30' : 'bg-indigo-50/40') : ''
                      }`}
                      onClick={async () => {
                        if (!item.isRead) await handleMarkRead(item.id);
                        setActiveTab('reports');
                        setShowNotifications(false);
                      }}
                    >
                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                        item.type === 'warning'
                          ? 'bg-amber-500/20 text-amber-500'
                          : item.type === 'error'
                          ? 'bg-rose-500/20 text-rose-500'
                          : 'bg-emerald-500/20 text-emerald-500'
                      }`}>
                        <AlertCircle className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-0.5 gap-2">
                          <p className="text-xs font-semibold truncate">{item.title}</p>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {item.createdAt ? new Date(item.createdAt).toLocaleDateString() : ''}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">{item.message}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* User Profile Area */}
        <div className="relative" ref={userMenuRef}>
          <button
            onClick={() => setShowUserMenu(!showUserMenu)}
            className={`flex items-center gap-2.5 p-1 pl-1.5 pr-2 rounded-full transition-colors group ${
              isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'
            }`}
          >
            <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-bold flex items-center justify-center text-xs shadow-md">
              {currentUser?.avatar || 'A'}
            </div>
            <div className="hidden sm:flex flex-col text-left">
              <span className={`text-xs font-bold transition-colors ${
                isDark ? 'text-white group-hover:text-cyan-400' : 'text-slate-800 group-hover:text-indigo-600'
              }`}>
                {currentUser?.name || 'User'}
              </span>
              <span className="text-[9.5px] text-slate-400 font-medium">
                {currentUser?.roleName || 'User'}
              </span>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
          </button>

          {showUserMenu && (
            <div className={`absolute right-0 mt-2 w-56 rounded-2xl shadow-2xl border py-1.5 z-50 overflow-hidden ${
              isDark ? 'bg-[#0D1838] border-slate-800 text-white' : 'bg-white border-slate-200/90 text-slate-800'
            }`}>
              <div className={`px-4 py-3 border-b ${isDark ? 'border-slate-800 bg-slate-900/50' : 'border-slate-100 bg-slate-50/50'}`}>
                <p className="text-xs font-bold">{currentUser?.name}</p>
                <p className="text-[11px] text-slate-400 truncate">{currentUser?.email}</p>
                <span className="inline-block mt-1 px-2 py-0.5 text-[9.5px] font-semibold bg-indigo-500/20 text-indigo-400 rounded-md">
                  {currentUser?.roleName}
                </span>
              </div>

              <div className="py-1">
                <button
                  onClick={() => {
                    setActiveTab('settings');
                    setShowUserMenu(false);
                  }}
                  className={`w-full px-4 py-2 text-xs flex items-center gap-2.5 ${
                    isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <User className="w-4 h-4 text-slate-400" />
                  Profile Details
                </button>
                <button
                  onClick={() => {
                    setActiveTab('settings');
                    setShowUserMenu(false);
                  }}
                  className={`w-full px-4 py-2 text-xs flex items-center gap-2.5 ${
                    isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <Sliders className="w-4 h-4 text-slate-400" />
                  Appearance & Audit Logs
                </button>
              </div>

              <div className={`border-t pt-1 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                <button
                  onClick={() => {
                    setShowUserMenu(false);
                    onLogout();
                  }}
                  className="w-full px-4 py-2 text-xs text-rose-500 hover:bg-rose-500/10 flex items-center gap-2.5"
                >
                  <LogOut className="w-4 h-4 text-rose-500" />
                  Sign Out
                </button>
              </div>
            </div>
          )}
        </div>

        {/* TOP RIGHT CORNER: SETTINGS WITH ONLY AN ICON */}
        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          className={`p-2 rounded-xl border transition-all ${
            activeTab === 'settings'
              ? 'bg-indigo-600 text-white border-indigo-600 shadow-md shadow-indigo-600/30'
              : isDark
              ? 'bg-[#0E1B3D] border-[#1E2E5C] text-slate-300 hover:text-white hover:bg-[#162752]'
              : 'bg-white border-slate-200 text-slate-600 hover:text-indigo-600 hover:bg-slate-50 hover:border-slate-300'
          }`}
          title="Settings"
          aria-label="Settings"
        >
          <Settings className="w-5 h-5" />
        </button>
      </div>
    </header>
  );
}
