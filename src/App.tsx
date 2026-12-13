import React, { useEffect, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import { auth } from './lib/firebase';
import {
  apiRequest,
  setAuthToken,
  setOnUnauthorizedHandler,
  setWorkspaceAdminId,
} from './lib/api';
import type { AuthUser, UserRole } from './types';
import { getDefaultAdminPreferences } from './utils/adminRbac';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrandingProvider, useBranding } from './context/BrandingContext';
import { LoginScreen } from './components/LoginScreen';
import { AdminPortal } from './components/admin/AdminPortal';
import { TeacherPortal } from './components/teacher/TeacherPortal';
import { StudentPortal } from './components/student/StudentPortal';

function resolvePortalFromPath(pathname: string): UserRole {
  const lower = pathname.toLowerCase();
  if (lower.startsWith('/admin')) return 'admin';
  if (lower.startsWith('/teacher')) return 'teacher';
  return 'student';
}

function AppContent() {
  const { refreshBranding } = useBranding();
  const [user, setUser] = useState<AuthUser | null>(null);
  const userRef = useRef<AuthUser | null>(null);
  const [loginPortal, setLoginPortal] = useState<UserRole>(() =>
    resolvePortalFromPath(window.location.pathname)
  );
  const [sessionNotice, setSessionNotice] = useState('');
  const [darkMode, setDarkMode] = useState(false);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    setOnUnauthorizedHandler((message) => {
      const lastRole =
        userRef.current?.role || resolvePortalFromPath(window.location.pathname);
      setWorkspaceAdminId(null);
      setUser(null);
      setDarkMode(false);
      setLoginPortal(lastRole);
      setSessionNotice(
        message || 'Session expired or invalid. Please sign in again.'
      );
      window.history.replaceState(null, '', `/${lastRole}/login`);
      void refreshBranding(true);
      if (auth.currentUser) {
        signOut(auth).catch(() => {
          // ignore firebase signout error
        });
      }
    });
    return () => {
      setOnUnauthorizedHandler(null);
    };
  }, [refreshBranding]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  // Enforce protected route URL alignment whenever auth state or popstate changes
  useEffect(() => {
    const handlePop = () => {
      if (!user) {
        setLoginPortal(resolvePortalFromPath(window.location.pathname));
      } else {
        const expectedPrefix = `/${user.role}`;
        if (!window.location.pathname.startsWith(expectedPrefix)) {
          window.history.replaceState(null, '', expectedPrefix);
        }
      }
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, [user]);

  function handlePortalChange(nextPortal: UserRole) {
    setSessionNotice('');
    setLoginPortal(nextPortal);
    window.history.replaceState(null, '', `/${nextPortal}/login`);
  }

  function handleAuthenticated(authedUser: AuthUser, token: string) {
    setSessionNotice('');
    setWorkspaceAdminId(null);
    setAuthToken(token);
    setUser(authedUser);
    if (authedUser.role === 'admin') {
      const preferredTheme = authedUser.adminPreferences?.themeMode || 'light';
      setDarkMode(preferredTheme === 'dark');
    } else {
      setDarkMode(false);
    }
    window.history.replaceState(null, '', `/${authedUser.role}`);
    void refreshBranding(true);
  }

  function handleToggleDarkMode() {
    const nextDark = !darkMode;
    setDarkMode(nextDark);
    if (user?.role === 'admin') {
      const nextTheme: 'light' | 'dark' = nextDark ? 'dark' : 'light';
      const nextPrefs = {
        ...getDefaultAdminPreferences(),
        ...(user.adminPreferences || {}),
        themeMode: nextTheme,
      };
      setUser((prev) =>
        prev ? { ...prev, adminPreferences: nextPrefs } : prev
      );
      apiRequest('/api/admin/me/preferences', {
        method: 'PUT',
        body: { themeMode: nextTheme },
      }).catch(() => {
        // non-blocking persistence sync
      });
    }
  }

  async function handleLogout() {
    const lastRole = user?.role || 'student';
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore if session already expired
    }
    setSessionNotice('');
    setWorkspaceAdminId(null);
    setAuthToken(null);
    setUser(null);
    setDarkMode(false);
    setLoginPortal(lastRole);
    window.history.replaceState(null, '', `/${lastRole}/login`);
    void refreshBranding(true);
    try {
      if (auth.currentUser) await signOut(auth);
    } catch {
      // ignore firebase signout error
    }
  }

  if (!user) {
    return (
      <LoginScreen
        initialPortal={loginPortal}
        onPortalChange={handlePortalChange}
        onAuthenticated={handleAuthenticated}
        sessionNotice={sessionNotice}
        onDismissSessionNotice={() => setSessionNotice('')}
        darkMode={darkMode}
        onToggleDarkMode={handleToggleDarkMode}
      />
    );
  }

  if (user.role === 'admin') {
    return (
      <AdminPortal
        key={user.id}
        user={user}
        onUserUpdated={setUser}
        onApplyThemeMode={(mode) => setDarkMode(mode === 'dark')}
        onLogout={handleLogout}
        darkMode={darkMode}
        onToggleDarkMode={handleToggleDarkMode}
      />
    );
  }

  if (user.role === 'teacher') {
    return (
      <TeacherPortal
        key={user.id}
        user={user}
        onLogout={handleLogout}
        darkMode={darkMode}
        onToggleDarkMode={handleToggleDarkMode}
      />
    );
  }

  return (
    <StudentPortal
      key={user.id}
      user={user}
      onLogout={handleLogout}
      darkMode={darkMode}
      onToggleDarkMode={handleToggleDarkMode}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrandingProvider>
        <AppContent />
      </BrandingProvider>
    </ErrorBoundary>
  );
}
