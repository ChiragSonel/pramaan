import React, { useState, useEffect, useCallback } from 'react';
import LoginView from './components/LoginView';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import DashboardView from './components/DashboardView';
import UploadView from './components/UploadView';
import ScreeningProgressView from './components/ScreeningProgressView';
import ResultsView from './components/ResultsView';
import HistoryView from './components/HistoryView';
import ReportsView from './components/ReportsView';
import SettingsView from './components/SettingsView';
import Toast from './components/Toast';
import { api, getAuthToken, setAuthToken, normalizeDocument } from './api/client';

export default function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(Boolean(getAuthToken()));

  const [activeTab, setActiveTab] = useState('dashboard');
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [toast, setToast] = useState(null);

  // User Theme Customization state
  const [themeMode, setThemeMode] = useState('light');
  const [accentColor, setAccentColor] = useState('indigo');

  // Backend-backed state
  const [dashboardStats, setDashboardStats] = useState(null);
  const [dashboardActivity, setDashboardActivity] = useState([]);
  const [recentDocuments, setRecentDocuments] = useState([]);
  const [scannedDocuments, setScannedDocuments] = useState([]);
  const [reportsData, setReportsData] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);

  // Active document
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [documentBeingScreened, setDocumentBeingScreened] = useState(null);

  // Upload queue (session selected/uploaded files awaiting or starting screening)
  const [uploadedFiles, setUploadedFiles] = useState([]);

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 3200);
  }, []);

  const refreshWorkspaceData = useCallback(async () => {
    try {
      const [statsRes, activityRes, recentRes, docsRes, reportsRes, notifRes, userRes, auditRes] =
        await Promise.all([
          api.dashboard.getStats(),
          api.dashboard.getActivity(),
          api.dashboard.getRecent(),
          api.documents.list({ page: 1, limit: 50 }),
          api.reports.getSummary(),
          api.notifications.list(),
          api.users.getMe(),
          api.auditLogs.list({ page: 1, limit: 25 })
        ]);

      setDashboardStats(statsRes || null);
      setDashboardActivity(activityRes?.activity || []);
      setRecentDocuments((recentRes?.documents || []).map(normalizeDocument));
      setScannedDocuments((docsRes?.documents || []).map(normalizeDocument));
      setReportsData(
        reportsRes
          ? {
              summary: reportsRes.summary,
              documents: (reportsRes.documents || []).map(normalizeDocument)
            }
          : null
      );
      setNotifications(notifRes?.notifications || []);
      setAuditLogs(auditRes?.logs || []);

      if (userRes?.user) {
        setThemeMode(userRes.user.themeMode || 'light');
      }
    } catch (err) {
      if (err.status === 401) {
        setAuthToken(null);
        setCurrentUser(null);
      }
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthError = params.get('oauth_error');
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const isOAuthReturn = hashParams.get('oauth') === '1';

    if (oauthError) {
      showToast(oauthError, 'error');
      window.history.replaceState({}, '', window.location.pathname);
    } else if (isOAuthReturn) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    const token = getAuthToken();
    if (!token && !isOAuthReturn) {
      setAuthChecking(false);
      return;
    }
    setAuthChecking(true);
    api.auth
      .me()
      .then((res) => {
        if (res?.user) {
          if (res.token) setAuthToken(res.token);
          setCurrentUser(res.user);
          setThemeMode(res.user.themeMode || 'light');
        } else {
          setAuthToken(null);
        }
      })
      .catch(() => {
        setAuthToken(null);
      })
      .finally(() => setAuthChecking(false));
  }, [showToast]);

  const currentUserId = currentUser?.id;
  useEffect(() => {
    if (currentUserId) {
      refreshWorkspaceData();
    }
  }, [currentUserId, refreshWorkspaceData]);

  const handleLogin = (user, token) => {
    if (token) setAuthToken(token);
    setCurrentUser(user);
    if (user?.themeMode) setThemeMode(user.themeMode);
    showToast(`Welcome to PRAMAAN, ${user.name} (${user.roleName})`, 'success');
  };

  const handleLogout = async () => {
    try {
      await api.auth.logout();
    } catch {
      // ignore if already expired
    }
    setAuthToken(null);
    setCurrentUser(null);
    setDashboardStats(null);
    setDashboardActivity([]);
    setRecentDocuments([]);
    setScannedDocuments([]);
    setUploadedFiles([]);
    setReportsData(null);
    setNotifications([]);
    setAuditLogs([]);
    setSelectedDoc(null);
    setActiveTab('dashboard');
    showToast('Signed out of PRAMAAN', 'info');
  };

  const handleThemeModeChange = async (mode) => {
    setThemeMode(mode);
    if (currentUser) {
      try {
        const res = await api.users.updateMe({ themeMode: mode });
        if (res?.user) setCurrentUser(res.user);
      } catch {
        // non-blocking
      }
    }
  };

  const handleScreeningComplete = async (rawDoc) => {
    const normalized = rawDoc?.rawStatus ? rawDoc : normalizeDocument(rawDoc);
    setSelectedDoc(normalized);
    await refreshWorkspaceData();
  };

  const handleReviewDecision = async (docId, decision, comment = '') => {
    try {
      const res = await api.documents.review(docId, decision, comment);
      const updated = normalizeDocument(res?.document);
      if (updated) {
        setSelectedDoc(updated);
      }
      await refreshWorkspaceData();
      showToast(
        `Document "${updated?.name || ''}" marked as ${decision === 'passed' ? 'Passed' : 'Rejected'}.`,
        decision === 'passed' ? 'success' : 'error'
      );
    } catch (err) {
      showToast(err.message || 'Failed to record review decision', 'error');
    }
  };

  if (authChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-slate-600 text-sm font-semibold">
        Connecting to PRAMAAN backend...
      </div>
    );
  }

  if (!currentUser) {
    return (
      <>
        <LoginView
          onLogin={handleLogin}
          themeMode={themeMode}
          setThemeMode={handleThemeModeChange}
          accentColor={accentColor}
          setAccentColor={setAccentColor}
          showToast={showToast}
        />
        <Toast toast={toast} onClose={() => setToast(null)} />
      </>
    );
  }

  const getThemeBgClass = () => {
    switch (themeMode) {
      case 'dark':
        return 'bg-[#080E21] text-slate-100';
      case 'slate':
        return 'bg-[#E2E8F0] text-slate-900';
      default:
        return 'bg-[#F8FAFC] text-slate-800';
    }
  };

  const renderActiveView = () => {
    switch (activeTab) {
      case 'dashboard':
        return (
          <DashboardView
            setActiveTab={setActiveTab}
            setSelectedDoc={setSelectedDoc}
            currentUser={currentUser}
            dashboardStats={dashboardStats}
            dashboardActivity={dashboardActivity}
            recentDocuments={recentDocuments}
          />
        );
      case 'upload':
        return (
          <UploadView
            setActiveTab={setActiveTab}
            showToast={showToast}
            uploadedFiles={uploadedFiles}
            setUploadedFiles={setUploadedFiles}
            setDocumentBeingScreened={setDocumentBeingScreened}
            onUploadComplete={refreshWorkspaceData}
          />
        );
      case 'progress':
        return (
          <ScreeningProgressView
            setActiveTab={setActiveTab}
            showToast={showToast}
            documentBeingScreened={documentBeingScreened}
            onScreeningComplete={handleScreeningComplete}
          />
        );
      case 'results':
        return (
          <ResultsView
            selectedDoc={selectedDoc}
            recentDocuments={recentDocuments}
            currentUser={currentUser}
            setActiveTab={setActiveTab}
            setDocumentBeingScreened={setDocumentBeingScreened}
            showToast={showToast}
            onReviewDecision={handleReviewDecision}
          />
        );
      case 'history':
        return (
          <HistoryView
            setActiveTab={setActiveTab}
            setSelectedDoc={setSelectedDoc}
            showToast={showToast}
            globalSearchQuery={searchQuery}
            onRefreshWorkspace={refreshWorkspaceData}
          />
        );
      case 'reports':
        return (
          <ReportsView
            showToast={showToast}
            reportsData={reportsData}
            setActiveTab={setActiveTab}
            setSelectedDoc={setSelectedDoc}
          />
        );
      case 'settings':
        return (
          <SettingsView
            showToast={showToast}
            themeMode={themeMode}
            setThemeMode={handleThemeModeChange}
            currentUser={currentUser}
            setCurrentUser={setCurrentUser}
            auditLogs={auditLogs}
            onRefreshAuditLogs={refreshWorkspaceData}
          />
        );
      default:
        return (
          <DashboardView
            setActiveTab={setActiveTab}
            setSelectedDoc={setSelectedDoc}
            currentUser={currentUser}
            dashboardStats={dashboardStats}
            dashboardActivity={dashboardActivity}
            recentDocuments={recentDocuments}
          />
        );
    }
  };

  return (
    <div className={`min-h-screen flex transition-colors duration-300 ${getThemeBgClass()}`}>
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
        currentUser={currentUser}
        onLogout={handleLogout}
      />

      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        <Header
          setIsMobileOpen={setIsMobileOpen}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          setSelectedDoc={setSelectedDoc}
          currentUser={currentUser}
          onLogout={handleLogout}
          notifications={notifications}
          onRefreshNotifications={refreshWorkspaceData}
          themeMode={themeMode}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto animate-in fade-in duration-200">
          {renderActiveView()}
        </main>
      </div>

      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
