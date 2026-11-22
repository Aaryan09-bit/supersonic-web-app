import React, { useState } from 'react';
import {
  LayoutDashboard,
  GraduationCap,
  Users,
  FileUp,
  ClipboardList,
  BarChart3,
  Settings,
} from 'lucide-react';
import type { AuthUser } from '../../types';
import { PortalShell, type NavItem } from '../PortalShell';
import { AdminDashboardTab } from './AdminDashboardTab';
import { AdminStudentsTab } from './AdminStudentsTab';
import { AdminTeachersTab } from './AdminTeachersTab';
import { AdminQuestionBankTab } from './AdminQuestionBankTab';
import { AdminExamsTab } from './AdminExamsTab';
import { AdminResultsTab } from './AdminResultsTab';
import { AdminSettingsTab } from './AdminSettingsTab';

const ADMIN_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'students', label: 'Students', icon: GraduationCap },
  { id: 'teachers', label: 'Teachers', icon: Users },
  { id: 'questions', label: 'PDF Question Bank', icon: FileUp },
  { id: 'exams', label: 'Examinations', icon: ClipboardList },
  { id: 'results', label: 'Performance Reports', icon: BarChart3 },
  { id: 'settings', label: 'Logs & Settings', icon: Settings },
];

interface AdminPortalProps {
  user: AuthUser;
  onLogout: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export function AdminPortal({
  user,
  onLogout,
  darkMode,
  onToggleDarkMode,
}: AdminPortalProps) {
  const [activeTab, setActiveTab] = useState('dashboard');

  return (
    <PortalShell
      user={user}
      portalLabel="Admin Portal"
      navItems={ADMIN_NAV}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={onLogout}
      darkMode={darkMode}
      onToggleDarkMode={onToggleDarkMode}
    >
      {activeTab === 'dashboard' && <AdminDashboardTab onNavigate={setActiveTab} />}
      {activeTab === 'students' && <AdminStudentsTab />}
      {activeTab === 'teachers' && <AdminTeachersTab />}
      {activeTab === 'questions' && <AdminQuestionBankTab />}
      {activeTab === 'exams' && <AdminExamsTab />}
      {activeTab === 'results' && <AdminResultsTab />}
      {activeTab === 'settings' && <AdminSettingsTab />}
    </PortalShell>
  );
}
