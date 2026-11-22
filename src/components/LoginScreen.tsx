import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Users,
  BookOpen,
  GraduationCap,
  Lock,
  User as UserIcon,
  ArrowRight,
  Moon,
  Sun,
  CheckCircle2,
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { apiRequest, setAuthToken } from '../lib/api';
import type { AuthUser, UserRole } from '../types';

interface LoginScreenProps {
  initialPortal: UserRole;
  onPortalChange: (portal: UserRole) => void;
  onAuthenticated: (user: AuthUser, token: string) => void;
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
  darkMode,
  onToggleDarkMode,
}: LoginScreenProps) {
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
  const [claimName, setClaimName] = useState('Institute Administrator');
  const [claimPassword, setClaimPassword] = useState('');
  const [claimConfirm, setClaimConfirm] = useState('');

  // Forgot password modal
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotId, setForgotId] = useState('');
  const [forgotNote, setForgotNote] = useState('');
  const [forgotMsg, setForgotMsg] = useState('');
  const [forgotErr, setForgotErr] = useState('');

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
          body: { fullName: claimName, password: claimPassword },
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

  async function handleGoogleAdminSignIn() {
    setError('');
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const idToken = await cred.user.getIdToken();
      const res = await apiRequest<{ token: string; user: AuthUser }>(
        '/api/auth/google-admin',
        {
          method: 'POST',
          body: { idToken },
        }
      );
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err: any) {
      setError(err?.message || 'Google Admin Sign-In could not be completed.');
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
    <div className="min-h-screen bg-[#F3F8FF] dark:bg-slate-950 flex flex-col">
      {/* Clean 3-Zone Top Bar */}
      <header className="bg-white dark:bg-slate-900 border-b border-[#DCE8F8] dark:border-slate-800 px-6 lg:px-10 h-16 flex items-center justify-between gap-6">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
          <div className="w-9 h-9 rounded-lg bg-[#2196F3] text-white flex items-center justify-center">
            <GraduationCap className="w-5 h-5" />
          </div>
          <span className="font-display font-extrabold text-sm sm:text-base tracking-tight text-[#172B4D] dark:text-white">
            SUPER SONIC COMPUTERS EDUCATION
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
          <button
            type="button"
            onClick={() => switchPortal('student')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              portal === 'student'
                ? 'text-[#2196F3] font-semibold'
                : 'hover:text-[#172B4D] dark:hover:text-white'
            }`}
          >
            Student Portal
          </button>
          <button
            type="button"
            onClick={() => switchPortal('teacher')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              portal === 'teacher'
                ? 'text-[#2196F3] font-semibold'
                : 'hover:text-[#172B4D] dark:hover:text-white'
            }`}
          >
            Teacher Portal
          </button>
          <button
            type="button"
            onClick={() => switchPortal('admin')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              portal === 'admin'
                ? 'text-[#2196F3] font-semibold'
                : 'hover:text-[#172B4D] dark:hover:text-white'
            }`}
          >
            Admin Portal
          </button>
        </nav>

        <button
          type="button"
          onClick={onToggleDarkMode}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="p-2 rounded-lg border border-[#DCE8F8] dark:border-slate-700 text-[#172B4D] dark:text-slate-200 hover:bg-[#F3F8FF] dark:hover:bg-slate-800 transition-colors shrink-0"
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
              alt="Super Sonic Computers Education computer training laboratory"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0D1B33]/95 via-[#172B4D]/65 to-[#172B4D]/20" />
            <div className="relative z-10 p-6 sm:p-8 text-white space-y-4">
              <div className="text-xs font-semibold tracking-wide text-[#90CAF9]">
                ONLINE EXAMINATION & STUDENT PERFORMANCE PLATFORM
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold leading-tight">
                SUPER SONIC COMPUTERS EDUCATION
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

              {showAdminClaimForm ? (
                <form onSubmit={handleAdminClaim} className="space-y-4">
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
                    <input
                      id="claim-password"
                      type="password"
                      required
                      minLength={8}
                      value={claimPassword}
                      onChange={(e) => setClaimPassword(e.target.value)}
                      placeholder="Choose a strong password"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="claim-confirm"
                      className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200 mb-1.5"
                    >
                      Confirm Admin Password
                    </label>
                    <input
                      id="claim-confirm"
                      type="password"
                      required
                      minLength={8}
                      value={claimConfirm}
                      onChange={(e) => setClaimConfirm(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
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

                  <div className="relative py-2">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-[#E6F0FC] dark:border-slate-800" />
                    </div>
                    <div className="relative flex justify-center text-xs">
                      <span className="bg-white dark:bg-slate-900 px-2 text-slate-400">
                        or continue with Institute Google Account
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleGoogleAdminSignIn}
                    className="w-full py-2.5 px-4 text-sm font-semibold text-[#172B4D] dark:text-slate-100 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] dark:hover:bg-slate-700 border border-[#CBDDF5] dark:border-slate-700 rounded-lg transition-colors"
                  >
                    Sign in with Google (Admin)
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
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-password"
                        type="password"
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
                      />
                    </div>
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

                  {portal === 'admin' && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleGoogleAdminSignIn}
                      className="w-full py-2.5 px-4 text-sm font-semibold text-[#172B4D] dark:text-slate-100 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] dark:hover:bg-slate-700 border border-[#CBDDF5] dark:border-slate-700 rounded-lg transition-colors"
                    >
                      Sign in with Google (Admin)
                    </button>
                  )}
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

      {/* Forgot Password Modal */}
      {forgotOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="forgot-pw-title"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <h3
              id="forgot-pw-title"
              className="text-lg font-bold text-[#172B4D] dark:text-white"
            >
              Request Password Reset
            </h3>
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
                  onClick={() => setForgotOpen(false)}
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
    </div>
  );
}
