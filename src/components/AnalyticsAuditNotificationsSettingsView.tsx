import { useEffect, useState } from 'react';
import { Bell, Shield, KeyRound, CheckCircle2, Plus, Pencil, User, Sliders } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser } from '../types/app';

interface ToastFn {
  (type: 'success' | 'error' | 'info', title: string, message?: string): void;
}

export function AnalyticsView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [data, setData] = useState<{
    jobBreakdown: Array<{ job_title: string; job_code: string; candidate_count: number; interview_count: number; avg_weighted_score: number | null }>;
    questionBank: {
      moduleCoverage: Array<{ module: string; question_count: number; total_asks: number; critical_count: number }>;
      difficultyDistribution: Array<{ difficulty: string; count: number }>;
      questionPerformance: Array<{ id: string; question_code: string; title: string; module: string; difficulty: string; interview_frequency: number; avg_score_pct: number | null }>;
    };
  } | null>(null);

  useEffect(() => {
    apiFetch<NonNullable<typeof data>>('/api/v1/analytics/overview')
      .then((r) => setData(r.data))
      .catch((err) => toast('error', 'Analytics load failed', err.message));
  }, [user.organizationId]);

  if (!data) return <div className="h-64 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />;

  const maxMod = Math.max(1, ...data.questionBank.moduleCoverage.map((m) => m.question_count));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Hiring &amp; Question Bank Analytics</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Aggregated module coverage, job funnel metrics, and question calibration performance
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-bold">Module Question Coverage</h2>
          {data.questionBank.moduleCoverage.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">No questions indexed yet.</p>
          ) : (
            <div className="space-y-3">
              {data.questionBank.moduleCoverage.map((m) => (
                <div key={m.module} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">{m.module}</span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {m.question_count} questions · {m.total_asks} asks · {m.critical_count} critical
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div className="h-full bg-blue-700 dark:bg-blue-500 rounded-full" style={{ width: `${(m.question_count / maxMod) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-bold">Job-Wise Interview Funnel</h2>
          {data.jobBreakdown.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">No job profiles created yet.</p>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2">Job Profile</th>
                  <th className="py-2 text-right">Candidates</th>
                  <th className="py-2 text-right">Interviews</th>
                  <th className="py-2 text-right">Avg Weighted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.jobBreakdown.map((j) => (
                  <tr key={j.job_code}>
                    <td className="py-2.5 font-semibold">{j.job_title}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{j.candidate_count}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{j.interview_count}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{j.avg_weighted_score ? `${j.avg_weighted_score}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold">Question Calibration &amp; Usage Performance</h2>
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/40">
              <th className="py-2.5 px-6">Code</th>
              <th className="py-2.5 px-4">Title</th>
              <th className="py-2.5 px-4">Module</th>
              <th className="py-2.5 px-4 text-right">Frequency</th>
              <th className="py-2.5 px-6 text-right">Avg Score</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.questionBank.questionPerformance.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-500 dark:text-slate-400">
                  No question calibration metrics available yet.
                </td>
              </tr>
            ) : (
              data.questionBank.questionPerformance.map((q) => (
                <tr key={q.id}>
                  <td className="py-2.5 px-6 font-mono text-slate-500">{q.question_code}</td>
                  <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">{q.title}</td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{q.module} · {q.difficulty}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{q.interview_frequency}</td>
                  <td className="py-2.5 px-6 text-right font-mono font-bold tabular-nums">{q.avg_score_pct ? `${q.avg_score_pct}%` : '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function NotificationsView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [templates, setTemplates] = useState<Array<Record<string, unknown>>>([]);
  const [resendConfigured, setResendConfigured] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [tplForm, setTplForm] = useState({ eventType: 'CANDIDATE_INVITATION', subjectTemplate: '', bodyTemplate: '' });

  const canManageTemplates = user.isSuperAdmin || user.permissions.includes('org:write') || user.permissions.includes('notification:send');

  const load = () => {
    apiFetch<{ notifications: Array<Record<string, unknown>>; templates: Array<Record<string, unknown>>; resendConfigured: boolean }>('/api/v1/notifications')
      .then((r) => {
        setNotifications(r.data.notifications);
        setTemplates(r.data.templates);
        setResendConfigured(r.data.resendConfigured);
      })
      .catch((err) => toast('error', 'Failed to load notifications', err.message));
  };

  useEffect(() => {
    load();
  }, [user.organizationId]);

  async function markRead(id: string) {
    await apiFetch(`/api/v1/notifications/${id}/read`, { method: 'PATCH' });
    load();
  }

  function openNewTemplate() {
    setTplForm({
      eventType: 'CANDIDATE_INVITATION',
      subjectTemplate: 'Interview Scheduled: {{jobTitle}} at {{organizationName}}',
      bodyTemplate: 'Hello {{candidateName}}, your {{roundName}} interview is scheduled for {{scheduledTime}}.',
    });
    setShowTemplateModal(true);
  }

  function openEditTemplate(t: Record<string, unknown>) {
    setTplForm({
      eventType: String(t.event_type || 'CANDIDATE_INVITATION'),
      subjectTemplate: String(t.subject_template || ''),
      bodyTemplate: String(t.body_template || ''),
    });
    setShowTemplateModal(true);
  }

  async function handleSaveTemplate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/notifications/templates/${encodeURIComponent(tplForm.eventType)}`, {
        method: 'PUT',
        body: JSON.stringify({
          subjectTemplate: tplForm.subjectTemplate,
          bodyTemplate: tplForm.bodyTemplate,
        }),
      });
      toast('success', 'Email template saved', tplForm.eventType);
      setShowTemplateModal(false);
      load();
    } catch (err) {
      toast('error', 'Failed to save template', err instanceof Error ? err.message : undefined);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Notifications &amp; Delivery Logs</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Provider status: {resendConfigured ? 'Resend Live API Active' : 'Sandbox Preview Inbox (configure RESEND_API_KEY for live email)'}
          </p>
        </div>
        {canManageTemplates && (
          <button onClick={openNewTemplate} className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> Configure Template
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
        {notifications.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No notifications dispatched yet.
          </div>
        ) : (
          notifications.map((n) => (
            <div key={String(n.id)} className="p-4 flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs">
                  <Bell className="w-3.5 h-3.5 text-blue-600" />
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">{String(n.event_type)}</span>
                  <span className="text-slate-400">·</span>
                  <span className="font-mono text-slate-500">{String(n.recipient_email)}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{String(n.status)}</span>
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100">{String(n.subject)}</div>
                <p className="text-xs text-slate-600 dark:text-slate-300">{String(n.body_preview)}</p>
              </div>
              {!n.is_read && (
                <button onClick={() => markRead(String(n.id))} className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline shrink-0 cursor-pointer">
                  Mark Read
                </button>
              )}
            </div>
          ))
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
        <h2 className="text-sm font-bold">Organization Email Templates</h2>
        {templates.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">No custom organization email templates configured yet. Default transactional copy is active.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {templates.map((t) => (
              <div key={String(t.id)} className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="font-mono font-bold text-blue-700 dark:text-blue-400">{String(t.event_type)}</div>
                  {canManageTemplates && (
                    <button onClick={() => openEditTemplate(t)} className="text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                  )}
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">{String(t.subject_template)}</div>
                <div className="text-slate-500">{String(t.body_template)}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showTemplateModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveTemplate} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-lg space-y-4">
            <h3 className="text-lg font-bold">Save Email Notification Template</h3>
            <div>
              <label className="text-xs font-semibold text-slate-500">Event Type</label>
              <select value={tplForm.eventType} onChange={(e) => setTplForm({ ...tplForm, eventType: e.target.value })} className="mt-1 w-full px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                <option value="CANDIDATE_INVITATION">CANDIDATE_INVITATION</option>
                <option value="CANDIDATE_RESULT">CANDIDATE_RESULT</option>
                <option value="ACCOUNT_INVITATION">ACCOUNT_INVITATION</option>
                <option value="INTERVIEW_REMINDER">INTERVIEW_REMINDER</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-500">Subject Template</label>
              <input required value={tplForm.subjectTemplate} onChange={(e) => setTplForm({ ...tplForm, subjectTemplate: e.target.value })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-500">Body Template</label>
              <textarea required rows={4} value={tplForm.bodyTemplate} onChange={(e) => setTplForm({ ...tplForm, bodyTemplate: e.target.value })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowTemplateModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">Save Template</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export function AuditLogsView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [logs, setLogs] = useState<Array<Record<string, unknown>>>([]);
  const [actionFilter, setActionFilter] = useState('');

  const load = () => {
    const qs = new URLSearchParams();
    if (actionFilter) qs.set('action', actionFilter);
    apiFetch<{ logs: Array<Record<string, unknown>> }>(`/api/v1/audit?${qs.toString()}`)
      .then((r) => setLogs(r.data.logs))
      .catch((err) => toast('error', 'Audit load failed', err.message));
  };

  useEffect(() => {
    load();
  }, [user.organizationId]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Immutable Audit &amp; Compliance Logs</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Append-only activity records with correlation IDs and sensitive-field redaction
          </p>
        </div>
        <div className="flex gap-2">
          <input
            placeholder="Filter by action (e.g. decision)"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
          />
          <button onClick={load} className="px-4 py-2 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold rounded-lg cursor-pointer">
            Search
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-3 px-5">Timestamp</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Resource</th>
                <th className="py-3 px-5">Correlation ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">No audit records matching filter.</td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={String(l.id)}>
                    <td className="py-3 px-5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(String(l.created_at)).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-800 dark:text-slate-200">{String(l.actor_email || l.actor_id)}</td>
                    <td className="py-3 px-4 font-mono font-semibold text-blue-700 dark:text-blue-400">{String(l.action)}</td>
                    <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300">
                      {String(l.resource_type)} / {String(l.resource_id)}
                    </td>
                    <td className="py-3 px-5 font-mono text-slate-400">{String(l.correlation_id)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface GradeBand {
  grade: string;
  minPercentage: number;
  label: string;
}

export function SettingsView({ user, toast, onUserRefresh }: { user: AuthUser; toast: ToastFn; onUserRefresh: () => void }) {
  const [mfaSecret, setMfaSecret] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [profileForm, setProfileForm] = useState({
    fullName: user.fullName,
    title: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  });
  const [gradingScale, setGradingScale] = useState<GradeBand[]>([]);

  const canManageOrg = user.isSuperAdmin || user.permissions.includes('org:write');

  useEffect(() => {
    setProfileForm((prev) => ({ ...prev, fullName: user.fullName }));
    if (canManageOrg) {
      apiFetch<{ settings: { grading_scale_json?: string } | null }>('/api/v1/organizations')
        .then((r) => {
          if (r.data.settings?.grading_scale_json) {
            setGradingScale(JSON.parse(r.data.settings.grading_scale_json) as GradeBand[]);
          }
        })
        .catch(() => {});
    }
  }, [user.organizationId, user.fullName]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: profileForm.fullName,
          ...(profileForm.title ? { title: profileForm.title } : {}),
          timezone: profileForm.timezone,
        }),
      });
      toast('success', 'Profile updated');
      onUserRefresh();
    } catch (err) {
      toast('error', 'Failed to update profile', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleSaveGradingScale(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/organizations/settings/grading-scale', {
        method: 'PUT',
        body: JSON.stringify({ gradingScale }),
      });
      toast('success', 'Organization grading scale updated');
    } catch (err) {
      toast('error', 'Failed to save grading scale', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleEnrollMfa() {
    const res = await apiFetch<{ secret: string; otpauthUri: string }>('/api/v1/auth/mfa/enroll', { method: 'POST' });
    setMfaSecret(res.data);
  }

  async function handleVerifyMfa(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/auth/mfa/verify-enroll', { method: 'POST', body: JSON.stringify({ code: totpCode }) });
      toast('success', 'TOTP MFA Enabled');
      setMfaSecret(null);
      setTotpCode('');
      onUserRefresh();
    } catch (err) {
      toast('error', 'Invalid TOTP Code', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleDisableMfa() {
    await apiFetch('/api/v1/auth/mfa/disable', { method: 'POST' });
    toast('info', 'TOTP MFA Disabled');
    onUserRefresh();
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Security &amp; Workspace Settings</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Manage your profile, TOTP multi-factor authentication, and organization grading policy
        </p>
      </div>

      {/* User Profile Editor */}
      <form onSubmit={handleSaveProfile} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-3">
          <User className="w-5 h-5 text-blue-700 dark:text-blue-400" />
          <div>
            <h2 className="text-base font-bold">Account Profile</h2>
            <p className="text-xs text-slate-500">{user.email} · {user.roleCode.replace(/_/g, ' ')}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-xs font-semibold text-slate-500">Full Name</label>
            <input required minLength={2} value={profileForm.fullName} onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-500">Title</label>
            <input placeholder="Role title" value={profileForm.title} onChange={(e) => setProfileForm({ ...profileForm, title: e.target.value })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-500">Timezone</label>
            <input required value={profileForm.timezone} onChange={(e) => setProfileForm({ ...profileForm, timezone: e.target.value })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
          </div>
        </div>
        <div className="flex justify-end">
          <button type="submit" className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg cursor-pointer">
            Save Profile
          </button>
        </div>
      </form>

      {/* TOTP MFA */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <KeyRound className="w-5 h-5 text-blue-700 dark:text-blue-400" />
            <div>
              <h2 className="text-base font-bold">TOTP Authenticator MFA</h2>
              <p className="text-xs text-slate-500">Add an RFC 6238 6-digit authenticator verification step on top of email OTP</p>
            </div>
          </div>
          {user.mfaEnabled ? (
            <button onClick={handleDisableMfa} className="px-3.5 py-2 border border-red-300 text-red-700 dark:text-red-400 text-xs font-semibold rounded-lg cursor-pointer">
              Disable MFA
            </button>
          ) : (
            <button onClick={handleEnrollMfa} className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg cursor-pointer">
              Enable TOTP MFA
            </button>
          )}
        </div>

        {user.mfaEnabled && (
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-4 h-4" /> TOTP MFA is active on {user.email}
          </div>
        )}

        {mfaSecret && (
          <form onSubmit={handleVerifyMfa} className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div>Add this Base32 secret to Google Authenticator / 1Password:</div>
            <div className="font-mono font-bold text-sm select-all text-slate-900 dark:text-slate-100">{mfaSecret.secret}</div>
            <div className="font-mono text-slate-500 break-all">{mfaSecret.otpauthUri}</div>
            <div className="flex gap-2 pt-2">
              <input
                required
                maxLength={6}
                placeholder="Enter 6-digit code"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                className="px-3 py-2 font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
              />
              <button type="submit" className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg cursor-pointer">Verify &amp; Activate</button>
            </div>
          </form>
        )}
      </div>

      {/* Organization Grading Scale Editor */}
      {canManageOrg && gradingScale.length > 0 && (
        <form onSubmit={handleSaveGradingScale} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <Sliders className="w-5 h-5 text-blue-700 dark:text-blue-400" />
            <div>
              <h2 className="text-base font-bold">Organization Grading Scale</h2>
              <p className="text-xs text-slate-500">Customize letter grade percentage cutoffs for {user.organizationName}</p>
            </div>
          </div>
          <div className="space-y-2">
            {gradingScale.map((band, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs">
                <input
                  required
                  value={band.grade}
                  onChange={(e) => {
                    const next = [...gradingScale];
                    next[idx].grade = e.target.value;
                    setGradingScale(next);
                  }}
                  className="col-span-2 px-2.5 py-1.5 font-mono font-bold border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={band.minPercentage}
                  onChange={(e) => {
                    const next = [...gradingScale];
                    next[idx].minPercentage = Number(e.target.value);
                    setGradingScale(next);
                  }}
                  className="col-span-3 px-2.5 py-1.5 font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                />
                <input
                  required
                  value={band.label}
                  onChange={(e) => {
                    const next = [...gradingScale];
                    next[idx].label = e.target.value;
                    setGradingScale(next);
                  }}
                  className="col-span-7 px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                />
              </div>
            ))}
          </div>
          <div className="flex justify-end">
            <button type="submit" className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg cursor-pointer">
              Save Grading Scale
            </button>
          </div>
        </form>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Shield className="w-4 h-4 text-emerald-600" />
          <span>Compliance &amp; Recording Policy</span>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Interview recording is disabled by default across all organizations. Automated hiring evaluation uses deterministic Selection Criteria rules only—no opaque AI scoring or biometric evaluation is performed.
        </p>
      </div>
    </div>
  );
}
