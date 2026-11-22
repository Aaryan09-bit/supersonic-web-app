import React, { useEffect, useState } from 'react';
import { signOut } from 'firebase/auth';
import { auth } from './lib/firebase';
import { setAuthToken } from './lib/api';
import type { AuthUser, UserRole } from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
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

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loginPortal, setLoginPortal] = useState<UserRole>(() =>
    resolvePortalFromPath(window.location.pathname)
  );
  const [darkMode, setDarkMode] = useState(false);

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
    setLoginPortal(nextPortal);
    window.history.replaceState(null, '', `/${nextPortal}/login`);
  }

  function handleAuthenticated(authedUser: AuthUser, token: string) {
    setAuthToken(token);
    setUser(authedUser);
    window.history.replaceState(null, '', `/${authedUser.role}`);
  }

  async function handleLogout() {
    const lastRole = user?.role || 'student';
    setAuthToken(null);
    setUser(null);
    setLoginPortal(lastRole);
    window.history.replaceState(null, '', `/${lastRole}/login`);
    try {
      if (auth.currentUser) await signOut(auth);
    } catch {
      // ignore firebase signout error
    }
  }

  return (
    <ErrorBoundary>
      {!user ? (
        <LoginScreen
          initialPortal={loginPortal}
          onPortalChange={handlePortalChange}
          onAuthenticated={handleAuthenticated}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
        />
      ) : user.role === 'admin' ? (
        <AdminPortal
          user={user}
          onLogout={handleLogout}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
        />
      ) : user.role === 'teacher' ? (
        <TeacherPortal
          user={user}
          onLogout={handleLogout}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
        />
      ) : (
        <StudentPortal
          user={user}
          onLogout={handleLogout}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
        />
      )}
    </ErrorBoundary>
  );
}
