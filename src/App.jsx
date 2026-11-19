import React, { useState } from 'react';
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
import TipsModal from './components/TipsModal';

export default function App() {
  const [currentUser, setCurrentUser] = useState(null);

  const [activeTab, setActiveTab] = useState('dashboard');
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [toast, setToast] = useState(null);
  const [isTipsOpen, setIsTipsOpen] = useState(false);

  // User Theme Customization state
  const [themeMode, setThemeMode] = useState('light'); // 'light' | 'dark' | 'slate'
  const [accentColor, setAccentColor] = useState('indigo'); // 'indigo' | 'blue' | 'emerald' | 'purple' | 'rose'

  // History clean state
  const [scannedDocuments, setScannedDocuments] = useState([]);

  // Active document
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [documentBeingScreened, setDocumentBeingScreened] = useState(null);

  // Upload queue
  const [uploadedFiles, setUploadedFiles] = useState([
    {
      id: 'f1',
      name: 'Resume_Candidate.pdf',
      type: 'PDF',
      size: '2.4 MB',
      status: 'Uploaded',
      progress: 100
    }
  ]);

  const showToast = (message, type = 'info') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 3200);
  };

  const handleLogin = (user) => {
    setCurrentUser(user);
    showToast(`Welcome to PRAMAAN, ${user.name} (${user.roleName})`, 'success');
  };

  const handleLogout = () => {
    setCurrentUser(null);
    setActiveTab('dashboard');
    showToast('Signed out of PRAMAAN', 'info');
  };

  const handleScreeningComplete = (newDoc) => {
    setScannedDocuments((prev) => [newDoc, ...prev]);
    setSelectedDoc(newDoc);
  };

  const handleUpdateDocStatus = (docId, newStatus) => {
    setScannedDocuments((prev) =>
      prev.map((d) => (d.id === docId ? { ...d, status: newStatus } : d))
    );
    if (selectedDoc && selectedDoc.id === docId) {
      setSelectedDoc((prev) => ({ ...prev, status: newStatus }));
    }
  };

  // If not logged in, render the clean white login portal with dark blue shutter tab
  if (!currentUser) {
    return (
      <>
        <LoginView
          onLogin={handleLogin}
          themeMode={themeMode}
          setThemeMode={setThemeMode}
          accentColor={accentColor}
          setAccentColor={setAccentColor}
          showToast={showToast}
        />
        <Toast toast={toast} onClose={() => setToast(null)} />
      </>
    );
  }

  // Determine root background based on user selected theme (default is clean white)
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
            showToast={showToast}
            currentUser={currentUser}
            scannedDocuments={scannedDocuments}
            themeMode={themeMode}
            accentColor={accentColor}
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
            currentUser={currentUser}
            themeMode={themeMode}
            accentColor={accentColor}
          />
        );
      case 'progress':
        return (
          <ScreeningProgressView
            setActiveTab={setActiveTab}
            showToast={showToast}
            documentBeingScreened={documentBeingScreened}
            onScreeningComplete={handleScreeningComplete}
            currentUser={currentUser}
            themeMode={themeMode}
            accentColor={accentColor}
          />
        );
      case 'results':
        return (
          <ResultsView
            selectedDoc={selectedDoc}
            setActiveTab={setActiveTab}
            showToast={showToast}
            onUpdateDocStatus={handleUpdateDocStatus}
            themeMode={themeMode}
            accentColor={accentColor}
          />
        );
      case 'history':
        return (
          <HistoryView
            setActiveTab={setActiveTab}
            setSelectedDoc={setSelectedDoc}
            showToast={showToast}
            scannedDocuments={scannedDocuments}
            themeMode={themeMode}
            accentColor={accentColor}
          />
        );
      case 'reports':
        return (
          <ReportsView
            showToast={showToast}
            scannedDocuments={scannedDocuments}
            setActiveTab={setActiveTab}
            setSelectedDoc={setSelectedDoc}
            themeMode={themeMode}
            accentColor={accentColor}
          />
        );
      case 'settings':
        return (
          <SettingsView
            showToast={showToast}
            themeMode={themeMode}
            setThemeMode={setThemeMode}
            accentColor={accentColor}
            setAccentColor={setAccentColor}
            currentUser={currentUser}
          />
        );
      default:
        return (
          <DashboardView
            setActiveTab={setActiveTab}
            setSelectedDoc={setSelectedDoc}
            showToast={showToast}
            currentUser={currentUser}
            scannedDocuments={scannedDocuments}
            themeMode={themeMode}
            accentColor={accentColor}
          />
        );
    }
  };

  return (
    <div className={`min-h-screen flex transition-colors duration-300 ${getThemeBgClass()}`}>
      {/* Sidebar */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
        onOpenTips={() => setIsTipsOpen(true)}
        currentUser={currentUser}
        onLogout={handleLogout}
        themeMode={themeMode}
        accentColor={accentColor}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        {/* Top Header with TOP RIGHT SETTINGS ICON ONLY */}
        <Header
          setIsMobileOpen={setIsMobileOpen}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          showToast={showToast}
          currentUser={currentUser}
          onLogout={handleLogout}
          themeMode={themeMode}
          accentColor={accentColor}
        />

        {/* View Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto animate-in fade-in duration-200">
          {renderActiveView()}
        </main>
      </div>

      {/* Toast Notification Container */}
      <Toast toast={toast} onClose={() => setToast(null)} />

      {/* AI Tips Modal */}
      <TipsModal
        isOpen={isTipsOpen}
        onClose={() => setIsTipsOpen(false)}
        setActiveTab={setActiveTab}
      />
    </div>
  );
}
