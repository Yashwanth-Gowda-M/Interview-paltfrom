import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Building2,
  Users,
  UserCheck,
  Briefcase,
  Database,
  Layers,
  CalendarClock,
  FileText,
  Video,
  ClipboardCheck,
  SlidersHorizontal,
  Award,
  Gavel,
  FileBarChart,
  BarChart3,
  Bell,
  ShieldAlert,
  Settings,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  Search,
} from 'lucide-react';
import { apiFetch, setInMemoryToken } from './lib/api';
import type { AuthUser, NavSectionId, ToastItem } from './types/app';
import { LoginView } from './components/LoginView';
import { DashboardView } from './components/DashboardView';
import { JobsView, OrganizationsView, UsersRolesView } from './components/OrganizationsUsersJobsView';
import { CandidatesView } from './components/CandidatesView';
import { QuestionBankView } from './components/QuestionBankView';
import { InterviewsView, SelectionCriteriaView } from './components/InterviewsAndCriteriaView';
import { ScorecardsAndDecisionsView } from './components/AssessmentsScorecardsDecisionsView';
import { LiveInterviewRoom } from './components/LiveInterviewRoom';
import {
  AnalyticsView,
  AuditLogsView,
  NotificationsView,
  SettingsView,
} from './components/AnalyticsAuditNotificationsSettingsView';

interface NavItem {
  id: NavSectionId;
  label: string;
  group: string;
  permission?: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', group: 'Workspace', icon: LayoutDashboard },
  { id: 'organizations', label: 'Organizations', group: 'Tenancy & Access', permission: 'org:read', icon: Building2 },
  { id: 'users', label: 'Users & Roles', group: 'Tenancy & Access', permission: 'user:read', icon: Users },
  { id: 'candidates', label: 'Candidates', group: 'Talent Pipeline', permission: 'candidate:read', icon: UserCheck },
  { id: 'jobs', label: 'Job Profiles', group: 'Talent Pipeline', permission: 'job:read', icon: Briefcase },
  { id: 'question-bank', label: 'Question Bank', group: 'Assessment Library', permission: 'question:read', icon: Database },
  { id: 'question-collections', label: 'Question Collections', group: 'Assessment Library', permission: 'question:read', icon: Layers },
  { id: 'interview-templates', label: 'Interview Templates', group: 'Interviews', permission: 'interview:read', icon: FileText },
  { id: 'interviews', label: 'Interviews', group: 'Interviews', permission: 'interview:read', icon: CalendarClock },
  { id: 'live-room', label: 'Live Interview Room', group: 'Interviews', permission: 'interview:read', icon: Video },
  { id: 'assessments', label: 'Assessments', group: 'Evaluation', permission: 'assessment:read', icon: ClipboardCheck },
  { id: 'selection-criteria', label: 'Selection Criteria', group: 'Evaluation', permission: 'criteria:read', icon: SlidersHorizontal },
  { id: 'scorecards', label: 'Scorecards', group: 'Evaluation', permission: 'scorecard:read', icon: Award },
  { id: 'hiring-decisions', label: 'Hiring Decisions', group: 'Evaluation', permission: 'decision:write', icon: Gavel },
  { id: 'reports', label: 'Reports & Exports', group: 'Insights', permission: 'report:read', icon: FileBarChart },
  { id: 'analytics', label: 'Analytics', group: 'Insights', permission: 'analytics:read', icon: BarChart3 },
  { id: 'notifications', label: 'Notifications', group: 'Governance', icon: Bell },
  { id: 'audit-logs', label: 'Audit Logs', group: 'Governance', permission: 'audit:read', icon: ShieldAlert },
  { id: 'settings', label: 'Settings', group: 'Governance', icon: Settings },
];

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [section, setSection] = useState<NavSectionId>('dashboard');
  const [selectedInterviewId, setSelectedInterviewId] = useState<string | undefined>(undefined);
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('tg_theme') === 'dark';
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [quickJump, setQuickJump] = useState('');
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('tg_theme', dark ? 'dark' : 'light');
  }, [dark]);

  const toast = (type: 'success' | 'error' | 'info', title: string, message?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, title, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  };

  const refreshMe = async () => {
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/v1/auth/me');
      setUser(res.data.user);
      const roomParam = new URLSearchParams(window.location.search).get('room');
      if (roomParam) {
        setSelectedInterviewId(roomParam);
        setSection('live-room');
      }
    } catch {
      setUser(null);
    } finally {
      setBootstrapping(false);
    }
  };

  useEffect(() => {
    refreshMe();
  }, []);

  useEffect(() => {
    if (!user) return;
    apiFetch<{ notifications: Array<{ status: string }> }>('/api/v1/notifications')
      .then((r) => setUnreadNotifications(r.data.notifications.length))
      .catch(() => {});
  }, [user?.organizationId, section]);

  const visibleNav = NAV_ITEMS.filter((item) => {
    if (!user) return false;
    if (!item.permission) return true;
    if (user.isSuperAdmin) return true;
    return user.permissions.includes(item.permission);
  }).filter((item) => !quickJump || item.label.toLowerCase().includes(quickJump.toLowerCase()));

  const navigate = (next: NavSectionId, interviewId?: string) => {
    if (interviewId) setSelectedInterviewId(interviewId);
    setSection(next);
    setSidebarOpen(false);
  };

  async function handleSwitchOrg(organizationId: string) {
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/v1/auth/switch-organization', {
        method: 'POST',
        body: JSON.stringify({ organizationId }),
      });
      setUser(res.data.user);
      setSection('dashboard');
      toast('success', 'Organization switched', res.data.user.organizationName);
    } catch (err) {
      toast('error', 'Failed to switch organization', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleLogout(allSessions = false) {
    try {
      await apiFetch('/api/v1/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ allSessions }),
      });
    } finally {
      setInMemoryToken(null);
      setUser(null);
      setSection('dashboard');
    }
  }

  if (bootstrapping) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="text-sm font-semibold text-slate-500">Loading TalentGrid Workspace...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        onAuthenticated={(u) => {
          setUser(u);
          const roomParam = new URLSearchParams(window.location.search).get('room');
          if (roomParam) {
            setSelectedInterviewId(roomParam);
            setSection('live-room');
          } else {
            setSection('dashboard');
          }
        }}
      />
    );
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === section);
  const groups = Array.from(new Set(visibleNav.map((n) => n.group)));

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div onClick={() => setSidebarOpen(false)} className="fixed inset-0 z-30 bg-black/40 lg:hidden print:hidden" />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform print:hidden ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-700 text-white font-bold text-sm flex items-center justify-center">TG</div>
            <div>
              <div className="text-sm font-bold leading-tight">TalentGrid</div>
              <div className="text-[11px] text-slate-500 truncate max-w-[140px]">{user.organizationName}</div>
            </div>
          </div>
          <button onClick={() => setSidebarOpen(false)} className="lg:hidden p-1 text-slate-500 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 border-b border-slate-200 dark:border-slate-800">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              placeholder="Jump to module..."
              value={quickJump}
              onChange={(e) => setQuickJump(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {groups.map((grp) => (
            <div key={grp} className="space-y-1">
              <div className="px-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">{grp}</div>
              {visibleNav
                .filter((i) => i.group === grp)
                .map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => navigate(item.id)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-400'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
          <div className="px-2">
            <div className="font-bold truncate">{user.fullName}</div>
            <div className="text-[11px] text-slate-500 font-mono truncate">{user.roleCode.replace(/_/g, ' ')}</div>
          </div>
          <div className="flex gap-1.5">
            <button
              onClick={() => handleLogout(false)}
              className="flex-1 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
            <button
              onClick={() => handleLogout(true)}
              title="Revoke all sessions across all devices"
              className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg text-[11px] font-semibold cursor-pointer"
            >
              All
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-20 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-1.5 border border-slate-200 dark:border-slate-800 rounded-lg cursor-pointer">
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-xs text-slate-500 truncate">
              <span>{currentNav?.group || 'Workspace'}</span>
              <span className="mx-2">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">{currentNav?.label || 'Dashboard'}</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {user.memberships.length > 1 && (
              <select
                aria-label="Switch Organization"
                value={user.organizationId}
                onChange={(e) => handleSwitchOrg(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
              >
                {user.memberships.map((m) => (
                  <option key={m.organizationId} value={m.organizationId}>
                    {m.organizationName} ({m.roleCode})
                  </option>
                ))}
              </select>
            )}

            <button
              onClick={() => navigate('notifications')}
              className="relative p-2 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifications > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-blue-700 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadNotifications > 9 ? '9+' : unreadNotifications}
                </span>
              )}
            </button>

            <button
              onClick={() => setDark(!dark)}
              className="p-2 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              title={dark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">
          {section === 'dashboard' && <DashboardView user={user} onNavigate={navigate} />}
          {section === 'organizations' && <OrganizationsView user={user} toast={toast} />}
          {section === 'users' && <UsersRolesView user={user} toast={toast} />}
          {section === 'candidates' && <CandidatesView user={user} toast={toast} />}
          {section === 'jobs' && <JobsView user={user} toast={toast} />}
          {section === 'question-bank' && <QuestionBankView user={user} toast={toast} mode="questions" />}
          {section === 'question-collections' && <QuestionBankView user={user} toast={toast} mode="collections" />}
          {section === 'interview-templates' && (
            <InterviewsView
              user={user}
              toast={toast}
              mode="templates"
              onEnterRoom={(id) => navigate('live-room', id)}
              onNavigate={navigate}
            />
          )}
          {section === 'interviews' && (
            <InterviewsView
              user={user}
              toast={toast}
              mode="interviews"
              onEnterRoom={(id) => navigate('live-room', id)}
              onNavigate={navigate}
            />
          )}
          {section === 'live-room' && (
            <LiveInterviewRoom user={user} toast={toast} initialInterviewId={selectedInterviewId} onNavigate={navigate} />
          )}
          {section === 'assessments' && (
            <ScorecardsAndDecisionsView user={user} toast={toast} initialInterviewId={selectedInterviewId} mode="assessments" />
          )}
          {section === 'selection-criteria' && <SelectionCriteriaView user={user} toast={toast} />}
          {section === 'scorecards' && (
            <ScorecardsAndDecisionsView user={user} toast={toast} initialInterviewId={selectedInterviewId} mode="scorecards" />
          )}
          {section === 'hiring-decisions' && (
            <ScorecardsAndDecisionsView user={user} toast={toast} initialInterviewId={selectedInterviewId} mode="decisions" />
          )}
          {section === 'reports' && (
            <ScorecardsAndDecisionsView user={user} toast={toast} initialInterviewId={selectedInterviewId} mode="reports" />
          )}
          {section === 'analytics' && <AnalyticsView user={user} toast={toast} />}
          {section === 'notifications' && <NotificationsView user={user} toast={toast} />}
          {section === 'audit-logs' && <AuditLogsView user={user} toast={toast} />}
          {section === 'settings' && <SettingsView user={user} toast={toast} onUserRefresh={refreshMe} />}
        </main>
      </div>

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-full pointer-events-none print:hidden">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto p-3.5 rounded-xl border shadow-lg text-xs ${
              t.type === 'error'
                ? 'bg-red-50 dark:bg-red-950 border-red-200 dark:border-red-800 text-red-900 dark:text-red-100'
                : t.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
            }`}
          >
            <div className="font-bold">{t.title}</div>
            {t.message && <div className="opacity-85 mt-0.5">{t.message}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
