import React, { useState } from 'react';
import {
  ShieldCheck,
  User,
  Shield,
  Lock,
  Mail,
  ArrowRight,
  Eye,
  EyeOff,
  Settings,
  X,
  Palette,
  Sun,
  Moon,
  Monitor,
  Check
} from 'lucide-react';

export default function LoginView({
  onLogin,
  themeMode,
  setThemeMode,
  accentColor,
  setAccentColor,
  showToast
}) {
  const [selectedRole, setSelectedRole] = useState('user'); // 'user' | 'admin'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('••••••••');
  const [showPassword, setShowPassword] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  const isDark = themeMode === 'dark';
  const isSlate = themeMode === 'slate';

  const handleRoleSwitch = (role) => {
    setSelectedRole(role);
    if (role === 'admin') {
      setEmail('officer.ankit@pramaan.gov.in');
    } else {
      setEmail('');
    }
  };

  const handleSocialLogin = (provider) => {
    onLogin({
      role: 'user',
      roleName: 'User',
      name: 'Ankit Sharma',
      email: provider === 'google' ? 'ankit.user@gmail.com' : 'ankit.user@outlook.com',
      avatar: 'U',
      provider: provider
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (selectedRole === 'admin') {
      onLogin({
        role: 'admin',
        roleName: 'Administrative Officer',
        name: 'Ankit Patel',
        email: email || 'officer.ankit@pramaan.gov.in',
        avatar: 'A'
      });
    } else {
      onLogin({
        role: 'user',
        roleName: 'User',
        name: email ? email.split('@')[0] : 'Ankit Sharma',
        email: email || 'user@example.com',
        avatar: 'U'
      });
    }
  };

  const accentColors = [
    { id: 'indigo', name: 'Dark Indigo', bg: 'bg-[#0B1A3B]', btnBg: 'bg-[#0B1A3B] hover:bg-[#142650]' },
    { id: 'blue', name: 'Blue', bg: 'bg-blue-600', btnBg: 'bg-blue-600 hover:bg-blue-700' },
    { id: 'emerald', name: 'Emerald', bg: 'bg-emerald-600', btnBg: 'bg-emerald-600 hover:bg-emerald-700' },
    { id: 'purple', name: 'Purple', bg: 'bg-purple-600', btnBg: 'bg-purple-600 hover:bg-purple-700' },
    { id: 'rose', name: 'Rose', bg: 'bg-rose-600', btnBg: 'bg-rose-600 hover:bg-rose-700' }
  ];

  // Dynamic theme accent styling helper
  const getAccentStyles = () => {
    switch (accentColor) {
      case 'blue':
        return {
          activeShutter: 'bg-blue-600 text-white shadow-md shadow-blue-500/25',
          submitBtn: 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-600/20',
          badge: isDark ? 'bg-blue-500/20 text-blue-300 border-blue-500/30' : 'bg-blue-50 text-blue-700 border-blue-200',
          iconColor: 'text-blue-500'
        };
      case 'emerald':
        return {
          activeShutter: 'bg-emerald-600 text-white shadow-md shadow-emerald-500/25',
          submitBtn: 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/20',
          badge: isDark ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-200',
          iconColor: 'text-emerald-500'
        };
      case 'purple':
        return {
          activeShutter: 'bg-purple-600 text-white shadow-md shadow-purple-500/25',
          submitBtn: 'bg-purple-600 hover:bg-purple-700 text-white shadow-purple-600/20',
          badge: isDark ? 'bg-purple-500/20 text-purple-300 border-purple-500/30' : 'bg-purple-50 text-purple-700 border-purple-200',
          iconColor: 'text-purple-500'
        };
      case 'rose':
        return {
          activeShutter: 'bg-rose-600 text-white shadow-md shadow-rose-500/25',
          submitBtn: 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-600/20',
          badge: isDark ? 'bg-rose-500/20 text-rose-300 border-rose-500/30' : 'bg-rose-50 text-rose-700 border-rose-200',
          iconColor: 'text-rose-500'
        };
      default: // indigo / default dark blue
        return {
          activeShutter: 'bg-[#0B1A3B] text-white shadow-md shadow-blue-950/25',
          submitBtn: 'bg-[#0B1A3B] hover:bg-[#122754] text-white shadow-blue-950/20',
          badge: isDark ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' : 'bg-indigo-50 text-indigo-700 border-indigo-200',
          iconColor: 'text-indigo-600'
        };
    }
  };

  const currentAccent = getAccentStyles();

  // Root background
  const getRootBg = () => {
    if (isDark) return 'bg-[#070D1E] text-slate-100';
    if (isSlate) return 'bg-[#E2E8F0] text-slate-900';
    return 'bg-white text-slate-800';
  };

  // Card background & borders
  const getCardStyles = () => {
    if (isDark) return 'bg-[#0D1733] border-[#1C2C55] shadow-2xl shadow-blue-950/60';
    if (isSlate) return 'bg-[#F1F5F9] border-slate-300 shadow-xl shadow-slate-300/40';
    return 'bg-white border-slate-200 shadow-xl shadow-slate-100';
  };

  // Shutter container background
  const getShutterContainerBg = () => {
    if (isDark) return 'bg-[#060B18] border-[#18264A]';
    if (isSlate) return 'bg-slate-200 border-slate-300';
    return 'bg-slate-100 border-slate-200';
  };

  // Inactive tab text
  const getInactiveShutterText = () => {
    if (isDark) return 'text-slate-400 hover:text-white hover:bg-slate-800/50';
    if (isSlate) return 'text-slate-600 hover:text-slate-900 hover:bg-white/60';
    return 'text-slate-600 hover:text-slate-900 hover:bg-white/70';
  };

  // Social buttons styling
  const getSocialBtnStyles = () => {
    if (isDark) return 'bg-[#0E1B3D] hover:bg-[#142552] border-[#1E2E5C] text-white';
    if (isSlate) return 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800';
    return 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700';
  };

  // Form input styling
  const getInputStyles = () => {
    if (isDark) return 'bg-[#060B18] border-[#1E2E5C] text-white placeholder:text-slate-500 focus:border-indigo-500';
    if (isSlate) return 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-indigo-500';
    return 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-indigo-500';
  };

  // Top bar settings button
  const getSettingsBtnStyles = () => {
    if (isDark) return 'bg-[#0E1B3D] border-[#1E2E5C] text-slate-300 hover:text-white hover:bg-[#162752]';
    if (isSlate) return 'bg-white border-slate-300 text-slate-700 hover:text-slate-900 hover:bg-slate-100';
    return 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600 hover:text-indigo-600';
  };

  return (
    <div className={`min-h-screen flex flex-col justify-between p-4 sm:p-6 font-sans transition-colors duration-300 ${getRootBg()}`}>
      {/* Top Bar with Brand & Top Right Settings (ONLY AND ONLY ICON) */}
      <header className="max-w-4xl w-full mx-auto pt-3 pb-2 flex items-center justify-between z-10">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-[#0F1E42] via-indigo-700 to-blue-600 flex items-center justify-center text-white shadow-md shadow-indigo-500/20">
            <ShieldCheck className="w-6 h-6 stroke-[2.2]" />
          </div>
          <span className={`font-extrabold text-2xl tracking-tight ${
            isDark ? 'text-white' : 'text-slate-900'
          }`}>
            PRAMAAN
          </span>
        </div>

        {/* Top Right ONLY AND ONLY ICON for Settings */}
        <button
          type="button"
          onClick={() => setShowSettingsModal(true)}
          className={`p-2.5 rounded-xl border transition-all shadow-xs ${getSettingsBtnStyles()}`}
          title="Theme & Settings"
          aria-label="Theme & Settings"
        >
          <Settings className="w-5 h-5" />
        </button>
      </header>

      {/* Main Login Card - Adapts dynamically to Theme Mode & Accent */}
      <main className="w-full max-w-md mx-auto my-auto z-10 py-4">
        <div className={`rounded-3xl border transition-all duration-300 p-7 sm:p-8 ${getCardStyles()}`}>
          {/* Header Title */}
          <div className="text-center mb-6">
            <h1 className={`text-2xl font-extrabold tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
              Sign In to PRAMAAN
            </h1>
            <p className={`text-xs mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Select access role below to begin document screening
            </p>
          </div>

          {/* DYNAMIC ROLE SHUTTER TOGGLE */}
          <div className={`p-1 rounded-2xl mb-6 border transition-colors ${getShutterContainerBg()}`}>
            <div className="grid grid-cols-2 gap-1">
              {/* User Shutter Tab */}
              <button
                type="button"
                onClick={() => handleRoleSwitch('user')}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center gap-2 ${
                  selectedRole === 'user'
                    ? currentAccent.activeShutter
                    : getInactiveShutterText()
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>User</span>
              </button>

              {/* Administrative Officer Shutter Tab */}
              <button
                type="button"
                onClick={() => handleRoleSwitch('admin')}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center gap-2 ${
                  selectedRole === 'admin'
                    ? currentAccent.activeShutter
                    : getInactiveShutterText()
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Administrative Officer</span>
              </button>
            </div>
          </div>

          {/* Role Dependent Content */}
          {selectedRole === 'user' ? (
            /* USER LOGIN: Social Logins (Gmail, Microsoft, GitHub) + simple email */
            <div className="space-y-3.5">
              {/* Google / Gmail button */}
              <button
                type="button"
                onClick={() => handleSocialLogin('google')}
                className={`w-full py-2.5 px-4 rounded-xl border text-xs font-bold flex items-center justify-center gap-3 transition-all shadow-2xs group ${getSocialBtnStyles()}`}
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>Continue with Gmail / Google</span>
              </button>

              {/* Microsoft button */}
              <button
                type="button"
                onClick={() => handleSocialLogin('microsoft')}
                className={`w-full py-2.5 px-4 rounded-xl border text-xs font-bold flex items-center justify-center gap-3 transition-all shadow-2xs ${getSocialBtnStyles()}`}
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 23 23">
                  <path fill="#f35325" d="M1 1h10v10H1z" />
                  <path fill="#81bc06" d="M12 1h10v10H12z" />
                  <path fill="#05a6f0" d="M1 12h10v10H1z" />
                  <path fill="#ffba08" d="M12 12h10v10H12z" />
                </svg>
                <span>Continue with Microsoft</span>
              </button>

              {/* GitHub button */}
              <button
                type="button"
                onClick={() => handleSocialLogin('github')}
                className={`w-full py-2.5 px-4 rounded-xl border text-xs font-bold flex items-center justify-center gap-3 transition-all shadow-2xs ${getSocialBtnStyles()}`}
              >
                <svg className="w-4 h-4 shrink-0" fill="currentColor" viewBox="0 0 24 24">
                  <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                </svg>
                <span>Continue with GitHub</span>
              </button>

              <div className="relative flex items-center justify-center py-2">
                <div className={`border-t w-full ${isDark ? 'border-slate-800' : 'border-slate-200'}`} />
                <span className={`px-3 text-[10px] uppercase font-semibold absolute ${
                  isDark ? 'bg-[#0D1733] text-slate-500' : isSlate ? 'bg-[#F1F5F9] text-slate-500' : 'bg-white text-slate-400'
                }`}>
                  or with email
                </span>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3">
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    placeholder="Enter your email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={`w-full rounded-xl pl-9 pr-4 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 border transition-all ${getInputStyles()}`}
                  />
                </div>

                <button
                  type="submit"
                  className={`w-full py-2.5 rounded-xl font-bold text-xs shadow-md flex items-center justify-center gap-2 transition-all active:scale-[0.99] ${currentAccent.submitBtn}`}
                >
                  <span>Sign In as User</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          ) : (
            /* ADMINISTRATIVE OFFICER LOGIN: Official Credentials */
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label className={`block font-semibold text-xs mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  Officer Official Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    placeholder="officer.ankit@pramaan.gov.in"
                    className={`w-full rounded-xl pl-9 pr-4 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 border transition-all ${getInputStyles()}`}
                  />
                </div>
              </div>

              <div>
                <label className={`block font-semibold text-xs mb-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  Access Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className={`w-full rounded-xl pl-9 pr-9 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 border transition-all ${getInputStyles()}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-300"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className={`w-full py-2.5 rounded-xl font-bold text-xs shadow-md flex items-center justify-center gap-2 transition-all active:scale-[0.99] mt-2 ${currentAccent.submitBtn}`}
              >
                <span>Access Officer Dashboard</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          {/* Quick 1-click test button */}
          <div className={`mt-5 pt-4 border-t text-center ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
            <button
              type="button"
              onClick={() => {
                if (selectedRole === 'admin') {
                  onLogin({
                    role: 'admin',
                    roleName: 'Administrative Officer',
                    name: 'Ankit Patel',
                    email: 'officer.ankit@pramaan.gov.in',
                    avatar: 'A'
                  });
                } else {
                  handleSocialLogin('google');
                }
              }}
              className={`text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                isDark ? 'text-cyan-400 hover:text-cyan-300' : 'text-indigo-600 hover:text-indigo-800'
              }`}
            >
              <span>Instant 1-Click Demo Login</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="text-center text-xs text-slate-400 py-3">
        PRAMAAN AI Document Screening & Verification System © 2026
      </footer>

      {/* Quick Settings Modal (Opened from Top Right Settings Icon) */}
      {showSettingsModal && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className={`rounded-3xl max-w-sm w-full p-6 shadow-2xl border animate-in fade-in zoom-in-95 ${
            isDark ? 'bg-[#0D1838] border-[#203368] text-white' : 'bg-white border-slate-200 text-slate-800'
          }`}>
            <div className={`flex items-center justify-between pb-3 border-b mb-4 ${
              isDark ? 'border-slate-800' : 'border-slate-100'
            }`}>
              <div className="flex items-center gap-2">
                <Palette className={`w-4 h-4 ${currentAccent.iconColor}`} />
                <h3 className="font-bold text-sm">Theme & Appearance</h3>
              </div>
              <button
                onClick={() => setShowSettingsModal(false)}
                className={`p-1 rounded-lg ${isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className={`font-semibold block mb-2 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  Display Theme
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    onClick={() => {
                      if (setThemeMode) setThemeMode('light');
                      if (showToast) showToast('Switched to Light Mode', 'info');
                    }}
                    className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 font-bold transition-all ${
                      themeMode === 'light'
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                        : isDark
                        ? 'border-slate-800 bg-slate-900/50 text-slate-400'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <Sun className="w-4 h-4" />
                    <span>Light</span>
                  </button>

                  <button
                    onClick={() => {
                      if (setThemeMode) setThemeMode('dark');
                      if (showToast) showToast('Switched to Dark Mode', 'info');
                    }}
                    className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 font-bold transition-all ${
                      themeMode === 'dark'
                        ? 'border-indigo-500 bg-indigo-950/70 text-indigo-300'
                        : isDark
                        ? 'border-slate-800 bg-slate-900/50 text-slate-400'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <Moon className="w-4 h-4" />
                    <span>Dark</span>
                  </button>

                  <button
                    onClick={() => {
                      if (setThemeMode) setThemeMode('slate');
                      if (showToast) showToast('Switched to Slate Mode', 'info');
                    }}
                    className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 font-bold transition-all ${
                      themeMode === 'slate'
                        ? 'border-slate-600 bg-slate-200 text-slate-900'
                        : isDark
                        ? 'border-slate-800 bg-slate-900/50 text-slate-400'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <Monitor className="w-4 h-4" />
                    <span>Slate</span>
                  </button>
                </div>
              </div>

              <div>
                <label className={`font-semibold block mb-2 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  Primary Accent Color
                </label>
                <div className="flex items-center gap-2">
                  {accentColors.map((color) => {
                    const isSelected = accentColor === color.id;
                    return (
                      <button
                        key={color.id}
                        type="button"
                        onClick={() => {
                          if (setAccentColor) setAccentColor(color.id);
                          if (showToast) showToast(`Accent color set to ${color.name}`, 'info');
                        }}
                        className={`w-7 h-7 rounded-full ${color.bg} flex items-center justify-center text-white transition-transform ${
                          isSelected ? 'ring-2 ring-indigo-500 scale-110 shadow-sm' : 'opacity-70 hover:opacity-100'
                        }`}
                        title={color.name}
                      >
                        {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <button
              onClick={() => setShowSettingsModal(false)}
              className={`mt-5 w-full py-2 rounded-xl font-bold text-xs shadow-md ${currentAccent.submitBtn}`}
            >
              Apply & Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
