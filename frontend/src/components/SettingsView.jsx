import React, { useState, useEffect } from 'react';
import {
  Key,
  Shield,
  ChevronRight,
  X,
  Palette,
  Sun,
  Moon,
  Monitor,
  History,
  Database,
  Plus,
  Trash2
} from 'lucide-react';
import { api } from '../api/client';

export default function SettingsView({
  showToast,
  themeMode,
  setThemeMode,
  currentUser,
  setCurrentUser,
  auditLogs = []
}) {
  const prefs = currentUser?.notificationPrefs || {};

  const [name, setName] = useState(currentUser?.name || '');
  const [email, setEmail] = useState(currentUser?.email || '');
  const [isEditingProfile, setIsEditingProfile] = useState(false);

  const [twoFactor, setTwoFactor] = useState(prefs.twoFactor ?? true);
  const [emailNotifs, setEmailNotifs] = useState(prefs.emailNotifs ?? true);
  const [screeningAlerts, setScreeningAlerts] = useState(prefs.screeningAlerts ?? true);
  const [reportReady, setReportReady] = useState(prefs.reportReady ?? false);
  const [retentionDays, setRetentionDays] = useState(prefs.retentionDays || '30');
  const [dataEncryption, setDataEncryption] = useState(prefs.dataEncryption ?? true);
  const [accessLogs, setAccessLogs] = useState(prefs.accessLogs ?? true);
  const [allowAnalytics, setAllowAnalytics] = useState(prefs.allowAnalytics ?? true);

  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Admin-only Mock Database Management State
  const isAdmin = currentUser?.role === 'admin';
  const [mockRecords, setMockRecords] = useState([]);
  const [mockLoading, setMockLoading] = useState(false);
  const [newMock, setNewMock] = useState({
    documentCategory: 'Identity',
    documentType: 'PAN Card',
    documentNumber: '',
    holderName: '',
    dateOfBirth: '',
    issueDate: '',
    memberGroup: 'Team Member'
  });

  const loadMockRecords = async () => {
    if (!isAdmin) return;
    setMockLoading(true);
    try {
      const res = await api.mockRecords.list();
      setMockRecords(res?.records || []);
    } catch {
      // ignore silently if role changes
    } finally {
      setMockLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      loadMockRecords();
    }
  }, [isAdmin]);

  const handleAddMockRecord = async (e) => {
    e.preventDefault();
    try {
      await api.mockRecords.create(newMock);
      showToast('Mock team record saved securely (hash stored, masked display).', 'success');
      setNewMock((prev) => ({ ...prev, documentNumber: '', holderName: '', dateOfBirth: '', issueDate: '' }));
      await loadMockRecords();
    } catch (err) {
      showToast(err.message || 'Failed to add mock record', 'error');
    }
  };

  const handleDeleteMockRecord = async (id) => {
    try {
      await api.mockRecords.delete(id);
      showToast('Mock record removed.', 'info');
      await loadMockRecords();
    } catch (err) {
      showToast(err.message || 'Failed to delete mock record', 'error');
    }
  };

  const isDark = themeMode === 'dark';

  useEffect(() => {
    if (currentUser) {
      setName(currentUser.name);
      setEmail(currentUser.email);
      const p = currentUser.notificationPrefs || {};
      if (p.twoFactor !== undefined) setTwoFactor(p.twoFactor);
      if (p.emailNotifs !== undefined) setEmailNotifs(p.emailNotifs);
      if (p.screeningAlerts !== undefined) setScreeningAlerts(p.screeningAlerts);
      if (p.reportReady !== undefined) setReportReady(p.reportReady);
      if (p.retentionDays !== undefined) setRetentionDays(p.retentionDays);
      if (p.dataEncryption !== undefined) setDataEncryption(p.dataEncryption);
      if (p.accessLogs !== undefined) setAccessLogs(p.accessLogs);
      if (p.allowAnalytics !== undefined) setAllowAnalytics(p.allowAnalytics);
    }
  }, [currentUser]);

  const persistPref = async (patch, setter, nextValue, toastMsg) => {
    setter(nextValue);
    try {
      const res = await api.users.updateMe({ notificationPrefs: patch });
      if (res?.user && setCurrentUser) setCurrentUser(res.user);
      if (toastMsg) showToast(toastMsg, 'info');
    } catch (err) {
      showToast(err.message || 'Failed to save preference', 'error');
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    try {
      const res = await api.users.updateMe({ name, email });
      if (res?.user && setCurrentUser) setCurrentUser(res.user);
      setIsEditingProfile(false);
      showToast('Profile updated successfully!', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to update profile', 'error');
    }
  };

  const handlePasswordChange = async () => {
    try {
      await api.users.updateMe({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setShowPasswordModal(false);
      showToast('Password updated successfully!', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to update password', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl lg:text-3xl font-extrabold tracking-tight">
          Settings & Preferences
        </h1>
        <p className={`text-sm mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          Manage your profile, notifications, theme, and review account audit logs.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 space-y-6">
          {/* Profile Information */}
          <div className={`rounded-2xl border shadow-xs p-6 ${
            isDark ? 'bg-[#111A2E] border-slate-800' : 'bg-white border-slate-200/80'
          }`}>
            <h3 className={`font-bold text-sm mb-4 pb-2 border-b ${
              isDark ? 'text-white border-slate-800' : 'text-slate-900 border-slate-100'
            }`}>
              Profile Information
            </h3>

            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-extrabold flex items-center justify-center text-xl shadow-md shadow-blue-500/20">
                  {currentUser?.avatar || 'U'}
                </div>
                <div>
                  <h4 className={`font-bold text-sm ${isDark ? 'text-white' : 'text-slate-900'}`}>{name}</h4>
                  <p className="text-xs text-slate-400">{email}</p>
                  <span className="inline-block mt-1 px-2 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-700 rounded-md border border-indigo-200/60">
                    {currentUser?.roleName || 'User'}
                  </span>
                </div>
              </div>

              <button
                onClick={() => setIsEditingProfile(true)}
                className={`px-3.5 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                  isDark
                    ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
                    : 'border-slate-200 hover:border-indigo-500 text-slate-700 hover:text-indigo-600 hover:bg-indigo-50/50'
                }`}
              >
                Edit Profile
              </button>
            </div>
          </div>

          {/* Account Settings */}
          <div className={`rounded-2xl border shadow-xs p-6 ${
            isDark ? 'bg-[#111A2E] border-slate-800' : 'bg-white border-slate-200/80'
          }`}>
            <h3 className={`font-bold text-sm mb-4 pb-2 border-b ${
              isDark ? 'text-white border-slate-800' : 'text-slate-900 border-slate-100'
            }`}>
              Account Settings
            </h3>

            <div className="space-y-4">
              <button
                onClick={() => setShowPasswordModal(true)}
                className={`w-full flex items-center justify-between py-2 text-xs transition-colors group ${
                  isDark ? 'text-slate-200 hover:text-indigo-400' : 'text-slate-700 hover:text-indigo-600'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                    isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-500'
                  }`}>
                    <Key className="w-4 h-4" />
                  </div>
                  <span className="font-semibold">Change Password</span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 group-hover:translate-x-1 transition-transform" />
              </button>

              <div className={`flex items-center justify-between py-2 border-t ${
                isDark ? 'border-slate-800' : 'border-slate-100'
              }`}>
                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                    isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-500'
                  }`}>
                    <Shield className="w-4 h-4" />
                  </div>
                  <div>
                    <p className={`font-semibold text-xs ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Two-Factor Authentication</p>
                    <p className="text-[11px] text-slate-400">Add an extra layer of security</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    persistPref({ twoFactor: !twoFactor }, setTwoFactor, !twoFactor, `2FA ${!twoFactor ? 'enabled' : 'disabled'}`)
                  }
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${
                    twoFactor ? 'bg-indigo-600' : 'bg-slate-400'
                  }`}
                >
                  <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${twoFactor ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>
            </div>
          </div>

          {/* Notifications */}
          <div className={`rounded-2xl border shadow-xs p-6 ${
            isDark ? 'bg-[#111A2E] border-slate-800' : 'bg-white border-slate-200/80'
          }`}>
            <h3 className={`font-bold text-sm mb-4 pb-2 border-b ${
              isDark ? 'text-white border-slate-800' : 'text-slate-900 border-slate-100'
            }`}>
              Notifications
            </h3>

            <div className="space-y-4">
              <div className="flex items-center justify-between py-1 text-xs">
                <div>
                  <p className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Email Notifications</p>
                  <p className="text-[11px] text-slate-400">Receive summary reports via email</p>
                </div>
                <button
                  type="button"
                  onClick={() => persistPref({ emailNotifs: !emailNotifs }, setEmailNotifs, !emailNotifs)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${emailNotifs ? 'bg-indigo-600' : 'bg-slate-400'}`}
                >
                  <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${emailNotifs ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>

              <div className={`flex items-center justify-between py-1 border-t text-xs ${isDark ? 'border-slate-800' : 'border-slate-50'}`}>
                <div>
                  <p className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Screening Alerts</p>
                  <p className="text-[11px] text-slate-400">Get notified when a document flags issues</p>
                </div>
                <button
                  type="button"
                  onClick={() => persistPref({ screeningAlerts: !screeningAlerts }, setScreeningAlerts, !screeningAlerts)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${screeningAlerts ? 'bg-indigo-600' : 'bg-slate-400'}`}
                >
                  <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${screeningAlerts ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>

              <div className={`flex items-center justify-between py-1 border-t text-xs ${isDark ? 'border-slate-800' : 'border-slate-50'}`}>
                <div>
                  <p className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Report Ready</p>
                  <p className="text-[11px] text-slate-400">Notify when batch exports are generated</p>
                </div>
                <button
                  type="button"
                  onClick={() => persistPref({ reportReady: !reportReady }, setReportReady, !reportReady)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${reportReady ? 'bg-indigo-600' : 'bg-slate-400'}`}
                >
                  <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${reportReady ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 space-y-6">
          {/* Theme */}
          <div className={`rounded-2xl border shadow-xs p-6 ${
            isDark ? 'bg-[#111A2E] border-slate-800' : 'bg-white border-slate-200/80'
          }`}>
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
              <h3 className={`font-bold text-sm flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                <Palette className="w-4 h-4 text-indigo-500" />
                <span>Appearance & Theme</span>
              </h3>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setThemeMode('light');
                  showToast('Switched to Light theme', 'info');
                }}
                className={`p-3 rounded-xl border text-xs font-bold flex flex-col items-center gap-2 transition-all ${
                  themeMode === 'light'
                    ? 'border-indigo-600 bg-indigo-50/70 text-indigo-700 shadow-sm ring-1 ring-indigo-500'
                    : isDark
                    ? 'border-slate-800 bg-slate-900/60 text-slate-300'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                <Sun className="w-4 h-4" />
                <span>Light Mode</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setThemeMode('dark');
                  showToast('Switched to Dark theme', 'info');
                }}
                className={`p-3 rounded-xl border text-xs font-bold flex flex-col items-center gap-2 transition-all ${
                  themeMode === 'dark'
                    ? 'border-indigo-500 bg-indigo-950/80 text-white shadow-sm ring-1 ring-indigo-400'
                    : isDark
                    ? 'border-slate-800 bg-slate-900/60 text-slate-300'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                <Moon className="w-4 h-4" />
                <span>Dark Mode</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setThemeMode('slate');
                  showToast('Switched to Slate theme', 'info');
                }}
                className={`p-3 rounded-xl border text-xs font-bold flex flex-col items-center gap-2 transition-all ${
                  themeMode === 'slate'
                    ? 'border-indigo-600 bg-slate-200/80 text-slate-900 shadow-sm ring-1 ring-indigo-500'
                    : isDark
                    ? 'border-slate-800 bg-slate-900/60 text-slate-300'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                <Monitor className="w-4 h-4" />
                <span>Slate Muted</span>
              </button>
            </div>
          </div>

          {/* Document Retention */}
          <div className={`rounded-2xl border shadow-xs p-6 ${
            isDark ? 'bg-[#111A2E] border-slate-800' : 'bg-white border-slate-200/80'
          }`}>
            <h3 className={`font-bold text-sm mb-3 pb-2 border-b ${
              isDark ? 'text-white border-slate-800' : 'text-slate-900 border-slate-100'
            }`}>
              Document Retention
            </h3>

            <div className="space-y-3">
              <label className={`text-xs font-semibold block ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                Keep documents for:
              </label>

              <select
                value={retentionDays}
                onChange={(e) =>
                  persistPref({ retentionDays: e.target.value }, setRetentionDays, e.target.value, `Retention set to ${e.target.value} days`)
                }
                className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none font-medium cursor-pointer ${
                  isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'
                }`}
              >
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="60">60 days</option>
                <option value="90">90 days</option>
                <option value="365">1 year (365 days)</option>
                <option value="forever">Indefinite (Never delete)</option>
              </select>
            </div>
          </div>

          {/* Privacy & Security */}
          <div className={`rounded-2xl border shadow-xs p-6 ${
            isDark ? 'bg-[#111A2E] border-slate-800' : 'bg-white border-slate-200/80'
          }`}>
            <h3 className={`font-bold text-sm mb-4 pb-2 border-b ${
              isDark ? 'text-white border-slate-800' : 'text-slate-900 border-slate-100'
            }`}>
              Privacy & Security
            </h3>

            <div className="space-y-4">
              <div className="flex items-center justify-between py-1 text-xs">
                <div>
                  <p className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Data Encryption</p>
                  <p className="text-[11px] text-slate-400">AES-256 encryption at rest and in transit</p>
                </div>
                <button
                  type="button"
                  onClick={() => persistPref({ dataEncryption: !dataEncryption }, setDataEncryption, !dataEncryption)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${dataEncryption ? 'bg-indigo-600' : 'bg-slate-400'}`}
                >
                  <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${dataEncryption ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>

              <div className={`flex items-center justify-between py-1 border-t text-xs ${isDark ? 'border-slate-800' : 'border-slate-50'}`}>
                <div>
                  <p className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Access Logs</p>
                  <p className="text-[11px] text-slate-400">Record all audit and document access actions</p>
                </div>
                <button
                  type="button"
                  onClick={() => persistPref({ accessLogs: !accessLogs }, setAccessLogs, !accessLogs)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${accessLogs ? 'bg-indigo-600' : 'bg-slate-400'}`}
                >
                  <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${accessLogs ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>

              <div className={`flex items-center justify-between py-1 border-t text-xs ${isDark ? 'border-slate-800' : 'border-slate-50'}`}>
                <div>
                  <p className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Allow Analytics</p>
                  <p className="text-[11px] text-slate-400">Anonymized performance telemetry</p>
                </div>
                <button
                  type="button"
                  onClick={() => persistPref({ allowAnalytics: !allowAnalytics }, setAllowAnalytics, !allowAnalytics)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${allowAnalytics ? 'bg-indigo-600' : 'bg-slate-400'}`}
                >
                  <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${allowAnalytics ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>
            </div>
          </div>

          {/* Audit Logs Feed */}
          <div className={`rounded-2xl border shadow-xs p-6 ${
            isDark ? 'bg-[#111A2E] border-slate-800' : 'bg-white border-slate-200/80'
          }`}>
            <h3 className={`font-bold text-sm mb-3 pb-2 border-b flex items-center gap-2 ${
              isDark ? 'text-white border-slate-800' : 'text-slate-900 border-slate-100'
            }`}>
              <History className="w-4 h-4 text-indigo-500" />
              <span>Recent Audit Logs ({auditLogs.length})</span>
            </h3>

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100/20 text-xs">
              {auditLogs.length === 0 ? (
                <p className="text-slate-400 py-4 text-center">No audit events recorded yet.</p>
              ) : (
                auditLogs.slice(0, 10).map((log) => (
                  <div key={log.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold truncate">
                        <span className="text-indigo-500">{log.action}</span> • {log.actorName}
                      </p>
                      <p className="text-[10px] text-slate-400 truncate">
                        {log.targetType} {log.metadata?.originalName ? `— ${log.metadata.originalName}` : ''}
                      </p>
                    </div>
                    <span className="text-[10px] text-slate-400 shrink-0">
                      {new Date(log.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Admin-Only Mock Database Records Manager */}
      {isAdmin && (
        <div className={`rounded-2xl border shadow-xs p-6 space-y-4 ${
          isDark ? 'bg-[#111A2E] border-slate-800' : 'bg-white border-slate-200/80'
        }`}>
          <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 border-b ${
            isDark ? 'border-slate-800' : 'border-slate-100'
          }`}>
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-500" />
              <h3 className={`font-bold text-sm ${isDark ? 'text-white' : 'text-slate-900'}`}>
                Internal Mock Team Database Records (Admin Only)
              </h3>
            </div>
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
              MOCK_TEAM_DB · {mockRecords.length} record(s)
            </span>
          </div>

          <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            Add fictional team member records here for Check Two (Mock Database Matching). Document numbers are SHA-256 hashed for comparison and displayed masked only.
          </p>

          <form onSubmit={handleAddMockRecord} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
            <select
              value={newMock.documentCategory}
              onChange={(e) => setNewMock((p) => ({ ...p, documentCategory: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-slate-200 text-slate-800 bg-white"
            >
              <option value="Identity">Identity</option>
              <option value="Educational">Educational</option>
              <option value="Financial">Financial</option>
              <option value="Business">Business</option>
              <option value="Legal">Legal</option>
              <option value="Government Certificate">Gov Certificate</option>
              <option value="Transport">Transport</option>
            </select>
            <input
              type="text"
              placeholder="Document Type (e.g. PAN Card)"
              value={newMock.documentType}
              onChange={(e) => setNewMock((p) => ({ ...p, documentType: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-slate-200 text-slate-800 bg-white"
              required
            />
            <input
              type="text"
              placeholder="Document Number"
              value={newMock.documentNumber}
              onChange={(e) => setNewMock((p) => ({ ...p, documentNumber: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-slate-200 text-slate-800 bg-white"
              required
            />
            <input
              type="text"
              placeholder="Holder Full Name"
              value={newMock.holderName}
              onChange={(e) => setNewMock((p) => ({ ...p, holderName: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-slate-200 text-slate-800 bg-white"
              required
            />
            <input
              type="text"
              placeholder="DOB (DD/MM/YYYY)"
              value={newMock.dateOfBirth}
              onChange={(e) => setNewMock((p) => ({ ...p, dateOfBirth: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-slate-200 text-slate-800 bg-white"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Mock Record</span>
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-slate-200/80">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 text-slate-500 text-[11px] border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3 font-semibold">Category / Type</th>
                  <th className="py-2 px-3 font-semibold">Holder Name</th>
                  <th className="py-2 px-3 font-semibold">Masked Doc No</th>
                  <th className="py-2 px-3 font-semibold">DOB</th>
                  <th className="py-2 px-3 font-semibold">Group</th>
                  <th className="py-2 px-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white text-slate-800">
                {mockLoading ? (
                  <tr>
                    <td colSpan={6} className="py-4 text-center text-slate-400">Loading mock records...</td>
                  </tr>
                ) : mockRecords.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 text-center text-slate-400">No mock team records added yet.</td>
                  </tr>
                ) : (
                  mockRecords.map((rec) => (
                    <tr key={rec.id}>
                      <td className="py-2 px-3 font-medium">
                        {rec.documentType} <span className="text-[10px] text-slate-400">({rec.documentCategory})</span>
                      </td>
                      <td className="py-2 px-3">{rec.holderName}</td>
                      <td className="py-2 px-3 font-mono text-[11px]">{rec.documentNumberMasked}</td>
                      <td className="py-2 px-3">{rec.dateOfBirth || '—'}</td>
                      <td className="py-2 px-3">{rec.memberGroup}</td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteMockRecord(rec.id)}
                          className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                          title="Delete Mock Record"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Profile Modal */}
      {isEditingProfile && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-900 text-base">Edit Profile Information</h3>
              <button
                onClick={() => setIsEditingProfile(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Full Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  required
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Email Address</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  required
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsEditingProfile(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-xs"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Change Password Modal */}
      {showPasswordModal && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-900 text-base">Change Password</h3>
              <button
                onClick={() => setShowPasswordModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Current Password</label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">New Password</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  onClick={() => setShowPasswordModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold"
                >
                  Cancel
                </button>
                <button
                  onClick={handlePasswordChange}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-xs"
                >
                  Update Password
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
