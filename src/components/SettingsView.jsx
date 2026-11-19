import React, { useState } from 'react';
import {
  User,
  Key,
  Shield,
  Bell,
  Trash2,
  Lock,
  FileCheck,
  ChevronRight,
  Sliders,
  Check,
  Edit2,
  Save,
  X,
  Palette,
  Sun,
  Moon,
  Monitor
} from 'lucide-react';

export default function SettingsView({
  showToast,
  themeMode,
  setThemeMode,
  accentColor,
  setAccentColor,
  currentUser
}) {
  // Profile state
  const [name, setName] = useState(currentUser?.name || 'Ankit Patel');
  const [email, setEmail] = useState(currentUser?.email || 'ankit.patel@example.com');
  const [isEditingProfile, setIsEditingProfile] = useState(false);

  // Security & notification toggles
  const [twoFactor, setTwoFactor] = useState(true);
  const [emailNotifs, setEmailNotifs] = useState(true);
  const [screeningAlerts, setScreeningAlerts] = useState(true);
  const [reportReady, setReportReady] = useState(false);

  // Privacy & security toggles
  const [retentionDays, setRetentionDays] = useState('30');
  const [dataEncryption, setDataEncryption] = useState(true);
  const [accessLogs, setAccessLogs] = useState(true);
  const [allowAnalytics, setAllowAnalytics] = useState(true);

  // Modals
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);

  const isDark = themeMode === 'dark';

  const handleSaveProfile = (e) => {
    e.preventDefault();
    setIsEditingProfile(false);
    showToast('Profile updated successfully!', 'success');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl lg:text-3xl font-extrabold tracking-tight">
          Settings & Preferences
        </h1>
        <p className={`text-sm mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          Manage your account, preferences, screening rules, and personalized theme.
        </p>
      </div>

      {/* 2-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Profile, Account & Notifications */}
        <div className="lg:col-span-6 space-y-6">
          {/* Profile Information Card */}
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
                  {currentUser?.avatar || 'A'}
                </div>
                <div>
                  <h4 className={`font-bold text-sm ${isDark ? 'text-white' : 'text-slate-900'}`}>{name}</h4>
                  <p className="text-xs text-slate-400">{email}</p>
                  <span className="inline-block mt-1 px-2 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-700 rounded-md border border-indigo-200/60">
                    {currentUser?.roleName || 'Administrative Officer'}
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

          {/* Account Settings Card */}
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
                  onClick={() => {
                    setTwoFactor(!twoFactor);
                    showToast(`2FA ${!twoFactor ? 'enabled' : 'disabled'}`, 'info');
                  }}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${
                    twoFactor ? 'bg-indigo-600' : 'bg-slate-400'
                  }`}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                      twoFactor ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>

          {/* Notifications Card */}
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
                  onClick={() => setEmailNotifs(!emailNotifs)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${
                    emailNotifs ? 'bg-indigo-600' : 'bg-slate-400'
                  }`}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                      emailNotifs ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className={`flex items-center justify-between py-1 border-t text-xs ${
                isDark ? 'border-slate-800' : 'border-slate-50'
              }`}>
                <div>
                  <p className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Screening Alerts</p>
                  <p className="text-[11px] text-slate-400">Get notified when a document flags issues</p>
                </div>
                <button
                  type="button"
                  onClick={() => setScreeningAlerts(!screeningAlerts)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${
                    screeningAlerts ? 'bg-indigo-600' : 'bg-slate-400'
                  }`}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                      screeningAlerts ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className={`flex items-center justify-between py-1 border-t text-xs ${
                isDark ? 'border-slate-800' : 'border-slate-50'
              }`}>
                <div>
                  <p className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Report Ready</p>
                  <p className="text-[11px] text-slate-400">Notify when batch exports are generated</p>
                </div>
                <button
                  type="button"
                  onClick={() => setReportReady(!reportReady)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${
                    reportReady ? 'bg-indigo-600' : 'bg-slate-400'
                  }`}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                      reportReady ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Theme Customization (NEW!), Retention, Privacy & Screening Criteria */}
        <div className="lg:col-span-6 space-y-6">
          {/* THEME & APPEARANCE CUSTOMIZATION CARD */}
          <div className={`rounded-2xl border shadow-xs p-6 ${
            isDark ? 'bg-[#111A2E] border-slate-800' : 'bg-white border-slate-200/80'
          }`}>
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
              <h3 className={`font-bold text-sm flex items-center gap-2 ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}>
                <Palette className="w-4 h-4 text-indigo-500" />
                <span>Appearance & Theme Customization</span>
              </h3>
              <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                User Preference
              </span>
            </div>

            {/* Theme Mode Selector: Light vs Dark vs Slate */}
            <div className="space-y-4">
              <div>
                <label className={`text-xs font-semibold block mb-2 ${
                  isDark ? 'text-slate-200' : 'text-slate-700'
                }`}>
                  Display Mode
                </label>
                <div className="grid grid-cols-3 gap-2.5">
                  {/* Light Mode */}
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
                        ? 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <Sun className="w-4 h-4" />
                    <span>Light Mode</span>
                  </button>

                  {/* Dark Mode */}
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
                        ? 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <Moon className="w-4 h-4" />
                    <span>Dark Mode</span>
                  </button>

                  {/* Slate Mode */}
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
                        ? 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <Monitor className="w-4 h-4" />
                    <span>Slate Muted</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Document Retention Card */}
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
                onChange={(e) => {
                  setRetentionDays(e.target.value);
                  showToast(`Retention set to ${e.target.value} days`, 'info');
                }}
                className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none font-medium cursor-pointer ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-white'
                    : 'bg-white border-slate-200 text-slate-800'
                }`}
              >
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="60">60 days</option>
                <option value="90">90 days</option>
                <option value="365">1 year (365 days)</option>
                <option value="forever">Indefinite (Never delete)</option>
              </select>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Documents will be permanently deleted after the retention period in compliance with data privacy policies.
              </p>
            </div>
          </div>

          {/* Privacy & Security Card */}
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
                  onClick={() => setDataEncryption(!dataEncryption)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${
                    dataEncryption ? 'bg-indigo-600' : 'bg-slate-400'
                  }`}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                      dataEncryption ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className={`flex items-center justify-between py-1 border-t text-xs ${
                isDark ? 'border-slate-800' : 'border-slate-50'
              }`}>
                <div>
                  <p className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Access Logs</p>
                  <p className="text-[11px] text-slate-400">Record all audit and document access actions</p>
                </div>
                <button
                  type="button"
                  onClick={() => setAccessLogs(!accessLogs)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${
                    accessLogs ? 'bg-indigo-600' : 'bg-slate-400'
                  }`}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                      accessLogs ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className={`flex items-center justify-between py-1 border-t text-xs ${
                isDark ? 'border-slate-800' : 'border-slate-50'
              }`}>
                <div>
                  <p className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Allow Analytics</p>
                  <p className="text-[11px] text-slate-400">Anonymized performance telemetry</p>
                </div>
                <button
                  type="button"
                  onClick={() => setAllowAnalytics(!allowAnalytics)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 ${
                    allowAnalytics ? 'bg-indigo-600' : 'bg-slate-400'
                  }`}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                      allowAnalytics ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>

          {/* Screening Criteria Card */}
          <div className={`rounded-2xl border shadow-xs p-6 ${
            isDark ? 'bg-[#111A2E] border-slate-800' : 'bg-white border-slate-200/80'
          }`}>
            <h3 className={`font-bold text-sm mb-2 pb-2 border-b ${
              isDark ? 'text-white border-slate-800' : 'text-slate-900 border-slate-100'
            }`}>
              Screening Criteria
            </h3>

            <p className="text-xs text-slate-400 mb-4 leading-relaxed">
              Manage screening roles and requirements such as minimum experience threshold, mandatory fields, signature validation, and OCR confidence bounds.
            </p>

            <button
              onClick={() => setShowRulesModal(true)}
              className={`px-4 py-2 rounded-xl border text-xs font-semibold transition-all flex items-center gap-2 ${
                isDark
                  ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
                  : 'border-slate-200 hover:border-indigo-500 text-slate-700 hover:text-indigo-600 hover:bg-indigo-50/50'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Manage Rules</span>
            </button>
          </div>
        </div>
      </div>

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
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">New Password</label>
                <input
                  type="password"
                  placeholder="••••••••"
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
                  onClick={() => {
                    setShowPasswordModal(false);
                    showToast('Password changed successfully!', 'success');
                  }}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-xs"
                >
                  Update Password
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Screening Rules Modal */}
      {showRulesModal && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-900 text-base">Screening Rules & Criteria</h3>
              <button
                onClick={() => setShowRulesModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs max-h-96 overflow-y-auto pr-1">
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-800">Mandatory Contact Information</p>
                  <p className="text-[11px] text-slate-400">Flag documents without email and phone number</p>
                </div>
                <input type="checkbox" defaultChecked className="w-4 h-4 accent-indigo-600 rounded" />
              </div>

              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-800">Date Consistency Check</p>
                  <p className="text-[11px] text-slate-400">Compare employment duration with mentioned start/end years</p>
                </div>
                <input type="checkbox" defaultChecked className="w-4 h-4 accent-indigo-600 rounded" />
              </div>

              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-800">OCR Confidence Threshold</p>
                  <p className="text-[11px] text-slate-400">Flag as Needs Review if OCR confidence &lt; 75%</p>
                </div>
                <input type="checkbox" defaultChecked className="w-4 h-4 accent-indigo-600 rounded" />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-4 border-t border-slate-100 mt-4">
              <button
                onClick={() => setShowRulesModal(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold text-xs"
              >
                Close
              </button>
              <button
                onClick={() => {
                  setShowRulesModal(false);
                  showToast('Screening rules saved!', 'success');
                }}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs shadow-xs"
              >
                Save Rules
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
