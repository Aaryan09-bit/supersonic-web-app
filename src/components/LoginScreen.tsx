import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Users,
  BookOpen,
  GraduationCap,
  Lock,
  User as UserIcon,
  ArrowLeft,
  ArrowRight,
  Moon,
  Sun,
  CheckCircle2,
  AlertCircle,
  X,
} from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { useBranding } from '../context/BrandingContext';
import type { AuthUser, UserRole } from '../types';
import { BrandLogo } from './BrandLogo';
import { PasswordInput } from './PasswordInput';
import { UnsavedChangesModal } from './UnsavedChangesModal';

interface LoginScreenProps {
  initialPortal: UserRole;
  onPortalChange: (portal: UserRole) => void;
  onAuthenticated: (user: AuthUser, token: string) => void;
  sessionNotice?: string;
  onDismissSessionNotice?: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

const PORTAL_META: Record<
  UserRole,
  {
    label: string;
    title: string;
    subtitle: string;
    idLabel: string;
    idPlaceholder: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  student: {
    label: 'Student Portal',
    title: 'Student Examination Login',
    subtitle: 'Enter your Institute Student ID and password issued by Admin.',
    idLabel: 'Student ID or Username',
    idPlaceholder: 'e.g. SSC-2026-001',
    icon: BookOpen,
  },
  teacher: {
    label: 'Teacher Portal',
    title: 'Faculty & Mentor Login',
    subtitle: 'Access your assigned students, performance charts, and remarks.',
    idLabel: 'Teacher ID or Username',
    idPlaceholder: 'e.g. TCH-1001',
    icon: Users,
  },
  admin: {
    label: 'Admin Portal',
    title: 'Administrator Console',
    subtitle: 'Manage students, teachers, PDF question banks, exams, and analytics.',
    idLabel: 'Admin Username or Email',
    idPlaceholder: 'admin',
    icon: ShieldCheck,
  },
};

export function LoginScreen({
  initialPortal,
  onPortalChange,
  onAuthenticated,
  sessionNotice,
  onDismissSessionNotice,
  darkMode,
  onToggleDarkMode,
}: LoginScreenProps) {
  const { branding } = useBranding();
  const [portal, setPortal] = useState<UserRole>(initialPortal);
  const [identifier, setIdentifier] = useState(
    initialPortal === 'admin' ? 'admin' : ''
  );
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // First-run Admin Claim state
  const [adminStatusLoaded, setAdminStatusLoaded] = useState(false);
  const [adminClaimed, setAdminClaimed] = useState(true);
  const [claimDeveloperEmail, setClaimDeveloperEmail] = useState('');
  const [claimName, setClaimName] = useState('Institute Administrator');
  const [claimPassword, setClaimPassword] = useState('');
  const [claimConfirm, setClaimConfirm] = useState('');

  // Forgot password modal
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotId, setForgotId] = useState('');
  const [forgotNote, setForgotNote] = useState('');
  const [forgotMsg, setForgotMsg] = useState('');
  const [forgotErr, setForgotErr] = useState('');
  const [forgotDiscardOpen, setForgotDiscardOpen] = useState(false);

  const forgotDirty = Boolean(forgotId.trim() || forgotNote.trim());

  function requestCloseForgot() {
    if (forgotDirty) {
      setForgotDiscardOpen(true);
      return;
    }
    setForgotOpen(false);
  }

  function discardForgot() {
    setForgotDiscardOpen(false);
    setForgotId('');
    setForgotNote('');
    setForgotErr('');
    setForgotMsg('');
    setForgotOpen(false);
  }

  useEffect(() => {
    setPortal(initialPortal);
    setError('');
    setPassword('');
    setIdentifier(initialPortal === 'admin' ? 'admin' : '');
  }, [initialPortal]);

  useEffect(() => {
    apiRequest<{ claimed: boolean; envConfigured: boolean }>(
      '/api/auth/admin-status'
    )
      .then((res) => {
        setAdminClaimed(res.claimed);
        setAdminStatusLoaded(true);
      })
      .catch(() => {
        setAdminStatusLoaded(true);
      });
  }, []);

  function switchPortal(next: UserRole) {
    setPortal(next);
    onPortalChange(next);
    setError('');
    setPassword('');
    setIdentifier(next === 'admin' ? 'admin' : '');
  }

  async function handleStandardLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    onDismissSessionNotice?.();
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: { portal, identifier, password },
        }
      );
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err: any) {
      setError(err?.message || 'Sign in failed. Check your credentials.');
    } finally {
      setLoading(false);
    }
  }

  async function handleAdminClaim(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!claimDeveloperEmail.trim() || !claimDeveloperEmail.includes('@')) {
      setError('Please enter the authorized developer email address.');
      return;
    }
    if (claimPassword.length < 8) {
      setError('Administrator password must be at least 8 characters.');
      return;
    }
    if (claimPassword !== claimConfirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>(
        '/api/auth/admin-claim',
        {
          method: 'POST',
          body: {
            developerEmail: claimDeveloperEmail.trim(),
            fullName: claimName,
            password: claimPassword,
          },
        }
      );
      setAdminClaimed(true);
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err: any) {
      setError(err?.message || 'Could not configure admin password.');
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotSubmit(e: React.FormEvent) {
    e.preventDefault();
    setForgotErr('');
    setForgotMsg('');
    try {
      const res = await apiRequest<{ message: string }>(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          body: {
            usernameOrCode: forgotId,
            role: portal,
            note: forgotNote,
          },
        }
      );
      setForgotMsg(res.message);
      setForgotId('');
      setForgotNote('');
    } catch (err: any) {
      setForgotErr(err?.message || 'Could not submit reset request.');
    }
  }

  const meta = PORTAL_META[portal];
  const showAdminClaimForm = portal === 'admin' && adminStatusLoaded && !adminClaimed;

  return (
    <div className="min-h-screen bg-[var(--app-login-bg)] dark:bg-slate-950 flex flex-col">
      {/* Clean 3-Zone Top Bar */}
      <header className="bg-[var(--app-header-bg)] dark:bg-slate-900 border-b border-[var(--app-header-border)] dark:border-slate-800 text-[var(--app-header-text)] dark:text-slate-100 px-6 lg:px-10 min-h-[64px] py-2 flex items-center justify-between gap-6">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0 min-w-0">
          <BrandLogo variant="login" />
          <span className="font-display font-extrabold text-sm sm:text-base tracking-tight text-[var(--app-header-text)] dark:text-white truncate max-w-[210px] sm:max-w-none">
            {branding.application.appName}
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[var(--app-header-muted)] dark:text-slate-300">
          <button
            type="button"
            onClick={() => switchPortal('student')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              portal === 'student'
                ? 'text-[var(--app-primary-text)] font-semibold'
                : 'hover:text-[var(--app-header-text)] dark:hover:text-white'
            }`}
          >
            Student Portal
          </button>
          <button
            type="button"
            onClick={() => switchPortal('teacher')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              portal === 'teacher'
                ? 'text-[var(--app-primary-text)] font-semibold'
                : 'hover:text-[var(--app-header-text)] dark:hover:text-white'
            }`}
          >
            Teacher Portal
          </button>
          <button
            type="button"
            onClick={() => switchPortal('admin')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              portal === 'admin'
                ? 'text-[var(--app-primary-text)] font-semibold'
                : 'hover:text-[var(--app-header-text)] dark:hover:text-white'
            }`}
          >
            Admin Portal
          </button>
        </nav>

        <button
          type="button"
          onClick={onToggleDarkMode}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="p-2 rounded-lg border border-[var(--app-border)] dark:border-slate-700 text-[var(--app-header-text)] dark:text-slate-200 hover:bg-black/5 dark:hover:bg-slate-800 transition-colors shrink-0"
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </header>

      {/* Main Two-Column Auth Workspace */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Institutional Visual Panel */}
          <section className="lg:col-span-6 relative rounded-2xl overflow-hidden border border-[#DCE8F8] dark:border-slate-800 bg-[#172B4D] min-h-[280px] lg:min-h-[540px] flex flex-col justify-end">
            <img
              src="/src/assets/images/institute_computer_lab_1795353963522.jpg"
              alt={`${branding.application.instituteName} computer training laboratory`}
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0D1B33]/95 via-[#172B4D]/65 to-[#172B4D]/20" />
            <div className="relative z-10 p-6 sm:p-8 text-white space-y-4">
              {branding.application.tagline && (
                <div className="text-xs font-semibold tracking-wide text-[#90CAF9]">
                  {branding.application.tagline}
                </div>
              )}
              <h1 className="text-2xl sm:text-3xl font-extrabold leading-tight">
                {branding.application.loginPageTitle || branding.application.appName}
              </h1>
              <p className="text-sm text-slate-200 leading-relaxed max-w-md">
                Conduct timed MCQ assessments, extract structured question banks directly from PDF papers, and track individual student progress across every subject.
              </p>
              <div className="pt-2 grid grid-cols-3 gap-4 border-t border-white/15 text-xs">
                <div>
                  <div className="font-mono-tabular text-base font-bold text-white">3 Portals</div>
                  <div className="text-slate-300">Role-Isolated</div>
                </div>
                <div>
                  <div className="font-mono-tabular text-base font-bold text-white">PDF OCR</div>
                  <div className="text-slate-300">Question Banks</div>
                </div>
                <div>
                  <div className="font-mono-tabular text-base font-bold text-white">Auto-Save</div>
                  <div className="text-slate-300">Live Grading</div>
                </div>
              </div>
            </div>
          </section>

          {/* Right Portal Login Card */}
          <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-2xl p-6 sm:p-8 flex flex-col justify-between">
            <div>
              {/* Segmented Portal Selector */}
              <div
                role="tablist"
                aria-label="Select login portal"
                className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F3F8FF] dark:bg-slate-800 mb-6"
              >
                {(['student', 'teacher', 'admin'] as UserRole[]).map((roleKey) => {
                  const Icon = PORTAL_META[roleKey].icon;
                  const active = portal === roleKey;
                  return (
                    <button
                      key={roleKey}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => switchPortal(roleKey)}
                      className={`flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-lg text-xs sm:text-sm font-semibold transition-all whitespace-nowrap ${
                        active
                          ? 'bg-white dark:bg-slate-900 text-[#2196F3] dark:text-[#64B5F6] shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-[#172B4D] dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{roleKey.charAt(0).toUpperCase() + roleKey.slice(1)}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mb-6">
                <h2 className="text-xl font-bold text-[#172B4D] dark:text-white">
                  {showAdminClaimForm ? 'Initial Administrator Setup' : meta.title}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  {showAdminClaimForm
                    ? 'Set your secure Administrator password to claim and lock this institute console.'
                    : meta.subtitle}
                </p>
              </div>

              {sessionNotice && (
                <div
                  role="alert"
                  className="mb-5 p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-medium text-amber-800 dark:text-amber-200 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <span>{sessionNotice}</span>
                  </div>
                  {onDismissSessionNotice && (
                    <button
                      type="button"
                      onClick={onDismissSessionNotice}
                      aria-label="Dismiss session notice"
                      className="p-0.5 rounded text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {showAdminClaimForm ? (
                <form onSubmit={handleAdminClaim} className="space-y-4">
                  <div>
                    <label
                      htmlFor="claim-developer-email"
                      className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200 mb-1.5"
                    >
                      Developer Email Verification
                    </label>
                    <input
                      id="claim-developer-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={claimDeveloperEmail}
                      onChange={(e) => setClaimDeveloperEmail(e.target.value)}
                      placeholder="Enter authorized developer email"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="claim-name"
                      className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200 mb-1.5"
                    >
                      Administrator Name
                    </label>
                    <input
                      id="claim-name"
                      type="text"
                      required
                      value={claimName}
                      onChange={(e) => setClaimName(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="claim-password"
                      className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200 mb-1.5"
                    >
                      Create Admin Password (min 8 characters)
                    </label>
                    <PasswordInput
                      id="claim-password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={claimPassword}
                      onChange={(e) => setClaimPassword(e.target.value)}
                      placeholder="Choose a strong password"
                      resetKey={portal}
                      toggleLabelContext="admin password"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="claim-confirm"
                      className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200 mb-1.5"
                    >
                      Confirm Admin Password
                    </label>
                    <PasswordInput
                      id="claim-confirm"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={claimConfirm}
                      onChange={(e) => setClaimConfirm(e.target.value)}
                      placeholder="Re-enter password"
                      resetKey={portal}
                      toggleLabelContext="confirm admin password"
                    />
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-medium text-red-700 dark:text-red-300"
                    >
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg transition-colors"
                  >
                    {loading ? 'Setting up Admin...' : 'Claim Admin Account & Enter'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <form onSubmit={handleStandardLogin} className="space-y-4">
                  <div>
                    <label
                      htmlFor="login-identifier"
                      className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200 mb-1.5"
                    >
                      {meta.idLabel}
                    </label>
                    <div className="relative">
                      <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-identifier"
                        type="text"
                        required
                        autoComplete="username"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder={meta.idPlaceholder}
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200"
                      >
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setForgotOpen(true);
                          setForgotErr('');
                          setForgotMsg('');
                        }}
                        className="text-xs font-medium text-[#2196F3] hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <PasswordInput
                      id="login-password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      leftIcon={<Lock className="w-4 h-4" />}
                      resetKey={portal}
                      toggleLabelContext={`${portal} password`}
                    />
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-medium text-red-700 dark:text-red-300"
                    >
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg transition-colors"
                  >
                    {loading ? 'Signing in...' : `Sign In to ${meta.label}`}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>

            <div className="mt-6 pt-4 border-t border-[#E6F0FC] dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-1">
              {portal === 'student' && (
                <p>
                  Student self-registration is disabled. Contact the institute office to obtain your unique Student ID and password.
                </p>
              )}
              {portal === 'teacher' && (
                <p>
                  Faculty credentials are provisioned by the Administrator. Teachers only access students explicitly assigned to them.
                </p>
              )}
              {portal === 'admin' && (
                <p>
                  Protected institute portal with server-enforced role access control and encrypted password storage.
                </p>
              )}
            </div>
          </section>
        </div>
      </main>

      {branding.application.footerText && (
        <footer className="px-6 py-4 border-t border-[var(--app-border)] dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 text-center">
          {branding.application.footerText}
        </footer>
      )}

      {/* Forgot Password Modal */}
      {forgotOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="forgot-pw-title"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseForgot}
                  aria-label="Go back to login"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {meta.label} → Reset Password
                  </div>
                  <h3
                    id="forgot-pw-title"
                    className="text-base font-bold text-[#172B4D] dark:text-white truncate"
                  >
                    Request Password Reset
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={requestCloseForgot}
                aria-label="Close password reset dialog"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Submit your ID or username below. The Super Sonic Computers Education Administrator will verify your identity and issue a new password.
            </p>

            <form onSubmit={handleForgotSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200 mb-1">
                  Your ID or Username
                </label>
                <input
                  type="text"
                  required
                  value={forgotId}
                  onChange={(e) => setForgotId(e.target.value)}
                  placeholder="e.g. SSC-2026-001 or TCH-1001"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200 mb-1">
                  Contact Note (Optional)
                </label>
                <input
                  type="text"
                  value={forgotNote}
                  onChange={(e) => setForgotNote(e.target.value)}
                  placeholder="Registered phone or batch timing"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                />
              </div>

              {forgotErr && (
                <p className="text-xs text-red-600 dark:text-red-400">{forgotErr}</p>
              )}
              {forgotMsg && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{forgotMsg}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={requestCloseForgot}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Close
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
                >
                  Send Request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <UnsavedChangesModal
        open={forgotDiscardOpen}
        onStay={() => setForgotDiscardOpen(false)}
        onDiscard={discardForgot}
        message="You have entered password reset details that have not been submitted. Discard and return to login?"
      />
    </div>
  );
}
