import React, { useState, useEffect, useCallback, useRef } from 'react';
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
  KeyRound,
  ArrowLeft,
  ExternalLink
} from 'lucide-react';
import { api, apiUrl } from '../api/client';

function getWebmailLink(emailAddress) {
  const domain = String(emailAddress || '').split('@')[1]?.toLowerCase() || '';
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    return { label: 'Open Gmail Inbox', href: 'https://mail.google.com/' };
  }
  if (['outlook.com', 'hotmail.com', 'live.com', 'msn.com'].includes(domain)) {
    return { label: 'Open Outlook Inbox', href: 'https://outlook.live.com/mail/' };
  }
  if (domain.includes('yahoo.')) {
    return { label: 'Open Yahoo Mail', href: 'https://mail.yahoo.com/' };
  }
  return { label: 'Open Email App', href: 'mailto:' };
}

export default function LoginView({
  onLogin,
  themeMode,
  setThemeMode,
  showToast
}) {
  const [selectedRole, setSelectedRole] = useState('user'); // 'user' | 'admin'
  const [isRegisterMode, setIsRegisterMode] = useState(false);
  const [registerStep, setRegisterStep] = useState('form'); // 'form' | 'otp'
  const [registerOtp, setRegisterOtp] = useState('');
  const [registerDeliveryInfo, setRegisterDeliveryInfo] = useState(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [oauthState, setOauthState] = useState({
    providers: { google: false, microsoft: false, github: false },
    googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID || null
  });
  const gisInitializedRef = useRef(false);

  const handleGoogleGisCredential = useCallback(
    async (response) => {
      if (!response?.credential) return;
      try {
        setIsSubmitting(true);
        const res = await api.auth.googleGisLogin(response.credential);
        onLogin(res.user, res.token);
      } catch (err) {
        if (showToast) showToast(err.message || 'Google sign-in failed', 'error');
      } finally {
        setIsSubmitting(false);
      }
    },
    [onLogin, showToast]
  );

  useEffect(() => {
    api.auth
      .oauthProviders()
      .then((res) => {
        if (res?.providers) {
          setOauthState({
            providers: res.providers,
            googleClientId: res.googleClientId || import.meta.env.VITE_GOOGLE_CLIENT_ID || null
          });
        }
      })
      .catch(() => {});
  }, []);

  // Load Google Identity Services client when a public Google Client ID is configured
  useEffect(() => {
    const clientId = oauthState.googleClientId;
    if (!clientId) return;

    const initGis = () => {
      if (gisInitializedRef.current || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: handleGoogleGisCredential,
        ux_mode: 'popup'
      });
      gisInitializedRef.current = true;
    };

    if (window.google?.accounts?.id) {
      initGis();
      return;
    }

    let script = document.querySelector('script[data-pramaan-gis="true"]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.pramaanGis = 'true';
      document.head.appendChild(script);
    }
    script.addEventListener('load', initGis);
    return () => script.removeEventListener('load', initGis);
  }, [oauthState.googleClientId, handleGoogleGisCredential]);

  const isDark = themeMode === 'dark';
  const isSlate = themeMode === 'slate';

  const handleRoleSwitch = (role) => {
    setSelectedRole(role);
    setIsRegisterMode(false);
    setRegisterStep('form');
    setRegisterOtp('');
    setRegisterDeliveryInfo(null);
    if (role === 'admin') {
      setEmail('officer.ankit@pramaan.gov.in');
      setPassword('');
    } else {
      setEmail('');
      setPassword('');
    }
  };

  const redirectToOAuth = (provider) => {
    setIsSubmitting(true);
    window.location.href = apiUrl(
      `/api/auth/oauth/${provider}?mode=redirect&origin=${encodeURIComponent(window.location.origin)}`
    );
  };

  const handleOAuthProviderClick = (provider) => {
    if (!oauthState.providers?.[provider]) {
      const envKeys = {
        google: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET',
        microsoft: 'MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET',
        github: 'GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET'
      };
      if (showToast) {
        showToast(`Configure ${envKeys[provider]} in backend/.env to enable ${provider} sign-in`, 'info');
      }
      return;
    }

    if (provider === 'google' && window.google?.accounts?.id && gisInitializedRef.current) {
      window.google.accounts.id.prompt((notification) => {
        if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
          redirectToOAuth('google');
        }
      });
      return;
    }

    redirectToOAuth(provider);
  };

  const handleDemoLogin = async () => {
    try {
      setIsSubmitting(true);
      const credentials =
        selectedRole === 'admin'
          ? { email: 'officer.ankit@pramaan.gov.in', password: 'Admin@123' }
          : { email: 'ankit.sharma@gmail.com', password: 'User@123' };

      const res = await api.auth.login(credentials);
      onLogin(res.user, res.token);
    } catch (err) {
      if (showToast) showToast(err.message || 'Demo login failed', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      setIsSubmitting(true);
      if (selectedRole === 'user' && isRegisterMode) {
        if (registerStep === 'form') {
          const res = await api.auth.sendVerification({
            email: email.trim(),
            purpose: 'register',
            provider: 'credentials'
          });
          setRegisterDeliveryInfo(res);
          setRegisterOtp('');
          setRegisterStep('otp');
          if (showToast) {
            showToast(
              res.delivery === 'smtp'
                ? `Verification code sent to ${res.email}`
                : 'Enter the 6-digit verification code to verify your email',
              'info'
            );
          }
          return;
        }

        const res = await api.auth.register({
          name: name.trim(),
          email: email.trim(),
          password,
          code: registerOtp.trim()
        });
        onLogin(res.user, res.token);
      } else {
        const res = await api.auth.login({
          email: email.trim(),
          password
        });
        if (selectedRole === 'admin' && res.user?.role === 'user') {
          throw new Error('This account does not have Administrative Officer privileges');
        }
        onLogin(res.user, res.token);
      }
    } catch (err) {
      if (showToast) showToast(err.message || 'Authentication failed', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeShutter = 'bg-[#0B1A3B] text-white shadow-md shadow-blue-950/25';
  const submitBtn = 'bg-[#0B1A3B] hover:bg-[#122754] text-white shadow-blue-950/20';

  const getRootBg = () => {
    if (isDark) return 'bg-[#070D1E] text-slate-100';
    if (isSlate) return 'bg-[#E2E8F0] text-slate-900';
    return 'bg-white text-slate-800';
  };

  const getCardStyles = () => {
    if (isDark) return 'bg-[#0D1733] border-[#1C2C55] shadow-2xl shadow-blue-950/60';
    if (isSlate) return 'bg-[#F1F5F9] border-slate-300 shadow-xl shadow-slate-300/40';
    return 'bg-white border-slate-200 shadow-xl shadow-slate-100';
  };

  const getShutterContainerBg = () => {
    if (isDark) return 'bg-[#060B18] border-[#18264A]';
    if (isSlate) return 'bg-slate-200 border-slate-300';
    return 'bg-slate-100 border-slate-200';
  };

  const getInactiveShutterText = () => {
    if (isDark) return 'text-slate-400 hover:text-white hover:bg-slate-800/50';
    if (isSlate) return 'text-slate-600 hover:text-slate-900 hover:bg-white/60';
    return 'text-slate-600 hover:text-slate-900 hover:bg-white/70';
  };

  const getOAuthButtonStyles = () => {
    if (isDark) return 'bg-[#0E1B3D] hover:bg-[#142552] border-[#1E2E5C] text-white';
    if (isSlate) return 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800';
    return 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700';
  };

  const getInputStyles = () => {
    if (isDark) return 'bg-[#060B18] border-[#1E2E5C] text-white placeholder:text-slate-500 focus:border-indigo-500';
    if (isSlate) return 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-indigo-500';
    return 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-indigo-500';
  };

  const getSettingsBtnStyles = () => {
    if (isDark) return 'bg-[#0E1B3D] border-[#1E2E5C] text-slate-300 hover:text-white hover:bg-[#162752]';
    if (isSlate) return 'bg-white border-slate-300 text-slate-700 hover:text-slate-900 hover:bg-slate-100';
    return 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600 hover:text-indigo-600';
  };

  const authProviders = [
    {
      id: 'google',
      label: 'Continue with Google',
      icon: (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
        </svg>
      )
    },
    {
      id: 'microsoft',
      label: 'Continue with Microsoft',
      icon: (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 23 23" aria-hidden="true">
          <path fill="#F35325" d="M1 1h10v10H1z" />
          <path fill="#81BC06" d="M12 1h10v10H12z" />
          <path fill="#05A6F0" d="M1 12h10v10H1z" />
          <path fill="#FFBA08" d="M12 12h10v10H12z" />
        </svg>
      )
    },
    {
      id: 'github',
      label: 'Continue with GitHub',
      icon: (
        <svg className="w-4 h-4 shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
        </svg>
      )
    }
  ];

  return (
    <div className={`min-h-screen flex flex-col justify-between p-4 sm:p-6 font-sans transition-colors duration-300 ${getRootBg()}`}>
      <header className="max-w-4xl w-full mx-auto pt-3 pb-2 flex items-center justify-between z-10">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-[#0F1E42] via-indigo-700 to-blue-600 flex items-center justify-center text-white shadow-md shadow-indigo-500/20">
            <ShieldCheck className="w-6 h-6 stroke-[2.2]" />
          </div>
          <span className={`font-extrabold text-2xl tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
            PRAMAAN
          </span>
        </div>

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

      <main className="w-full max-w-md mx-auto my-auto z-10 py-4">
        <div className={`rounded-3xl border transition-all duration-300 p-6 sm:p-8 ${getCardStyles()}`}>
          <div className="text-center mb-6">
            <h1 className={`text-2xl font-extrabold tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
              {isRegisterMode && selectedRole === 'user' ? 'Create PRAMAAN Account' : 'Sign In to PRAMAAN'}
            </h1>
            <p className={`text-xs mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Select access role below to begin document screening
            </p>
          </div>

          <div className={`p-1 rounded-2xl mb-6 border transition-colors ${getShutterContainerBg()}`}>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => handleRoleSwitch('user')}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center gap-2 ${
                  selectedRole === 'user' ? activeShutter : getInactiveShutterText()
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>User</span>
              </button>

              <button
                type="button"
                onClick={() => handleRoleSwitch('admin')}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center gap-2 ${
                  selectedRole === 'admin' ? activeShutter : getInactiveShutterText()
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Administrative Officer</span>
              </button>
            </div>
          </div>

          {selectedRole === 'user' ? (
            <div className="space-y-3.5">
              {!isRegisterMode && (
                <>
                  <div className="space-y-2.5">
                    {authProviders.map((provider) => (
                      <button
                        key={provider.id}
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => handleOAuthProviderClick(provider.id)}
                        className={`w-full py-2.5 px-4 rounded-xl border text-xs sm:text-[13px] font-semibold flex items-center justify-center gap-3 transition-all active:scale-[0.99] disabled:opacity-60 shadow-2xs ${getOAuthButtonStyles()}`}
                      >
                        {provider.icon}
                        <span>{provider.label}</span>
                      </button>
                    ))}
                  </div>

                  <div className="relative flex items-center justify-center py-2">
                    <div className={`border-t w-full ${isDark ? 'border-slate-800' : 'border-slate-200'}`} />
                    <span className={`px-3 text-[10px] uppercase font-semibold absolute ${
                      isDark ? 'bg-[#0D1733] text-slate-500' : isSlate ? 'bg-[#F1F5F9] text-slate-500' : 'bg-white text-slate-400'
                    }`}>
                      or with email
                    </span>
                  </div>
                </>
              )}

              <form onSubmit={handleSubmit} className="space-y-3">
                {(!isRegisterMode || registerStep === 'form') ? (
                  <>
                    {isRegisterMode && (
                      <div className="relative">
                        <User className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          placeholder="Full name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          required
                          className={`w-full rounded-xl pl-9 pr-4 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 border transition-all ${getInputStyles()}`}
                        />
                      </div>
                    )}

                    <div className="relative">
                      <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="email"
                        placeholder="Enter your email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                        className={`w-full rounded-xl pl-9 pr-4 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 border transition-all ${getInputStyles()}`}
                      />
                    </div>

                    <div className="relative">
                      <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        placeholder={isRegisterMode ? 'Password (min 6 chars)' : 'Enter password'}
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
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className={`p-3 rounded-xl border text-xs ${
                      isDark ? 'bg-slate-900/70 border-slate-800 text-slate-300' : 'bg-indigo-50/70 border-indigo-200 text-slate-700'
                    }`}>
                      <p className="font-semibold">
                        Verify ownership of <span className="text-indigo-600">{email}</span>
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {registerDeliveryInfo?.delivery === 'smtp'
                          ? 'We sent a 6-digit verification code to your email inbox (check on your phone or PC).'
                          : 'SMTP is not configured locally. Use this verification code:'}
                      </p>
                      {registerDeliveryInfo?.delivery === 'smtp' && (
                        <a
                          href={getWebmailLink(email).href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-600 hover:text-indigo-700"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>{getWebmailLink(email).label}</span>
                        </a>
                      )}
                      {registerDeliveryInfo?.devCode && (
                        <p className="mt-1.5 font-mono text-sm font-black tracking-widest text-indigo-700 bg-white px-2.5 py-1 rounded-lg border border-indigo-200 inline-block">
                          {registerDeliveryInfo.devCode}
                        </p>
                      )}
                    </div>

                    <div className="relative">
                      <KeyRound className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="Enter 6-digit verification code"
                        value={registerOtp}
                        onChange={(e) => setRegisterOtp(e.target.value.replace(/\D/g, ''))}
                        required
                        className={`w-full rounded-xl pl-9 pr-4 py-2.5 text-xs tracking-widest font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/20 border transition-all ${getInputStyles()}`}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => setRegisterStep('form')}
                      className="text-[11px] font-semibold text-slate-500 hover:text-slate-700 flex items-center gap-1"
                    >
                      <ArrowLeft className="w-3 h-3" />
                      <span>Change email</span>
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className={`w-full py-2.5 rounded-xl font-bold text-xs shadow-md flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-60 ${submitBtn}`}
                >
                  <span>
                    {isRegisterMode
                      ? registerStep === 'form'
                        ? 'Send Verification Code'
                        : 'Verify & Create Account'
                      : 'Sign In as User'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </form>

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsRegisterMode(!isRegisterMode);
                    setRegisterStep('form');
                    setRegisterOtp('');
                    setRegisterDeliveryInfo(null);
                  }}
                  className={`text-[11px] font-semibold ${isDark ? 'text-cyan-400' : 'text-indigo-600'}`}
                >
                  {isRegisterMode ? 'Already have an account? Sign In' : 'New user? Create an account'}
                </button>
              </div>
            </div>
          ) : (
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
                    placeholder="Enter officer password"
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
                disabled={isSubmitting}
                className={`w-full py-2.5 rounded-xl font-bold text-xs shadow-md flex items-center justify-center gap-2 transition-all active:scale-[0.99] mt-2 disabled:opacity-60 ${submitBtn}`}
              >
                <span>Access Officer Dashboard</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          <div className={`mt-5 pt-4 border-t text-center ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleDemoLogin}
              className={`text-[11px] font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-50 ${
                isDark ? 'text-cyan-400 hover:text-cyan-300' : 'text-indigo-600 hover:text-indigo-800'
              }`}
            >
              <span>{isSubmitting ? 'Signing in...' : 'Instant 1-Click Demo Login'}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </main>

      <footer className="text-center text-xs text-slate-400 py-3">
        PRAMAAN Document Screening & Verification System © 2026
      </footer>

      {/* Theme Settings Modal */}
      {showSettingsModal && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className={`rounded-3xl max-w-sm w-full p-6 shadow-2xl border animate-in fade-in zoom-in-95 ${
            isDark ? 'bg-[#0D1838] border-[#203368] text-white' : 'bg-white border-slate-200 text-slate-800'
          }`}>
            <div className={`flex items-center justify-between pb-3 border-b mb-4 ${
              isDark ? 'border-slate-800' : 'border-slate-100'
            }`}>
              <div className="flex items-center gap-2">
                <Palette className="w-4 h-4 text-indigo-600" />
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
            </div>

            <button
              onClick={() => setShowSettingsModal(false)}
              className={`mt-5 w-full py-2 rounded-xl font-bold text-xs shadow-md ${submitBtn}`}
            >
              Apply & Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
