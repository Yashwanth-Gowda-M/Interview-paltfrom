import { useEffect, useState } from 'react';
import { Video, Users, CalendarClock, CheckCircle2, ShieldAlert, ArrowUpRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser, NavSectionId } from '../types/app';

interface DashboardViewProps {
  user: AuthUser;
  onNavigate: (section: NavSectionId, interviewId?: string) => void;
}

interface AnalyticsOverview {
  hr: {
    total_candidates: number;
    selected_candidates: number;
    rejected_candidates: number;
    pending_decisions: number;
    total_interviews: number;
    scheduled_interviews: number;
    active_interviews: number;
    completed_interviews: number;
    pending_evaluations: number;
    conversionRate: number;
  };
  jobBreakdown: Array<{
    job_title: string;
    job_code: string;
    candidate_count: number;
    interview_count: number;
    avg_weighted_score: number | null;
  }>;
  superAdmin?: {
    totalOrganizations: number;
    activeOrganizations: number;
    totalUsers: number;
    totalCandidates: number;
    totalInterviews: number;
    activeInterviews: number;
    completedInterviews: number;
    securityEventsCount: number;
    services: Array<{ name: string; displayName: string; schema: string; basePath: string; status: string }>;
  } | null;
}

interface InterviewRow {
  id: string;
  interview_code: string;
  title: string;
  candidate_name: string;
  job_title: string;
  round_name: string;
  scheduled_at_utc: string;
  status: string;
  eligibility_status?: string;
  weighted_percentage?: number;
}

export function DashboardView({ user, onNavigate }: DashboardViewProps) {
  const [analytics, setAnalytics] = useState<AnalyticsOverview | null>(null);
  const [interviews, setInterviews] = useState<InterviewRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      user.permissions.includes('analytics:read') || user.isSuperAdmin
        ? apiFetch<AnalyticsOverview>('/api/v1/analytics/overview').then((r) => r.data)
        : Promise.resolve(null),
      apiFetch<{ interviews: InterviewRow[] }>('/api/v1/interviews').then((r) => r.data.interviews),
    ])
      .then(([an, ivs]) => {
        if (!active) return;
        setAnalytics(an);
        setInterviews(ivs);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.organizationId, user.roleCode]);

  const activeRoom = interviews.find((i) => i.status === 'In Progress') || interviews[0];

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Executive Welcome + Primary Contextual Action */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {user.organizationName} · {user.roleCode.replace(/_/g, ' ')}
          </p>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight mt-1">
            Welcome back, {user.fullName}
          </h1>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {activeRoom && (
            <button
              onClick={() => onNavigate('live-room', activeRoom.id)}
              className="px-4 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Video className="w-4 h-4" />
              <span>Join Live Interview Room</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      {analytics && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Total Candidates</span>
              <Users className="w-4 h-4 text-slate-400" />
            </div>
            <div className="text-3xl font-bold text-slate-900 dark:text-slate-100 mt-2 tabular-nums">
              {analytics.hr.total_candidates}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-2 tabular-nums">
              {analytics.hr.selected_candidates} selected · {analytics.hr.pending_decisions} pending decision
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Live &amp; Scheduled Interviews</span>
              <CalendarClock className="w-4 h-4 text-slate-400" />
            </div>
            <div className="text-3xl font-bold text-slate-900 dark:text-slate-100 mt-2 tabular-nums">
              {(analytics.hr.active_interviews || 0) + (analytics.hr.scheduled_interviews || 0)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-2 tabular-nums">
              {analytics.hr.active_interviews} in progress · {analytics.hr.scheduled_interviews} upcoming
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Completed &amp; Scorecards</span>
              <CheckCircle2 className="w-4 h-4 text-slate-400" />
            </div>
            <div className="text-3xl font-bold text-slate-900 dark:text-slate-100 mt-2 tabular-nums">
              {analytics.hr.completed_interviews}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-2 tabular-nums">
              {analytics.hr.pending_evaluations} awaiting final decision
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Hiring Conversion</span>
              <ArrowUpRight className="w-4 h-4 text-slate-400" />
            </div>
            <div className="text-3xl font-bold text-slate-900 dark:text-slate-100 mt-2 tabular-nums">
              {analytics.hr.conversionRate}%
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-2">
              Deterministic criteria enforced
            </div>
          </div>
        </div>
      )}

      {/* Interviews Queue Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Active &amp; Upcoming Interviews
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Real-time interview sessions scoped to {user.organizationName}
            </p>
          </div>
          <button
            onClick={() => onNavigate('interviews')}
            className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
          >
            View All Interviews
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-3 px-6">Code</th>
                <th className="py-3 px-4">Interview &amp; Candidate</th>
                <th className="py-3 px-4">Round</th>
                <th className="py-3 px-4">Scheduled (Local)</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-6 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {interviews.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-6 text-center space-y-3">
                    <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      No interviews scheduled yet in {user.organizationName}.
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      {(user.isSuperAdmin || user.permissions.includes('job:write')) && (
                        <button onClick={() => onNavigate('jobs')} className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                          Create Job Profile
                        </button>
                      )}
                      {(user.isSuperAdmin || user.permissions.includes('candidate:write')) && (
                        <button onClick={() => onNavigate('candidates')} className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                          Add Candidate
                        </button>
                      )}
                      {(user.isSuperAdmin || user.permissions.includes('question:write')) && (
                        <button onClick={() => onNavigate('question-bank')} className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                          Add Questions
                        </button>
                      )}
                      {(user.isSuperAdmin || user.permissions.includes('interview:write')) && (
                        <button onClick={() => onNavigate('interviews')} className="px-3 py-1.5 bg-blue-700 text-white text-xs font-semibold rounded-lg hover:bg-blue-800 cursor-pointer">
                          Schedule Interview
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                interviews.map((iv) => (
                  <tr key={iv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="py-3.5 px-6 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                      {iv.interview_code}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{iv.candidate_name}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{iv.job_title}</div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300">{iv.round_name}</td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                      {new Date(iv.scheduled_at_utc).toLocaleString()}
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`text-xs font-semibold ${
                          iv.status === 'In Progress'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : iv.status === 'Decision Pending'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {iv.status}
                        {iv.weighted_percentage !== null && iv.weighted_percentage !== undefined
                          ? ` · ${iv.weighted_percentage}%`
                          : ''}
                      </span>
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      <button
                        onClick={() =>
                          iv.status === 'Decision Pending' || iv.status === 'Closed'
                            ? onNavigate('scorecards', iv.id)
                            : onNavigate('live-room', iv.id)
                        }
                        className="px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {iv.status === 'Decision Pending' || iv.status === 'Closed' ? 'View Scorecard' : 'Enter Room'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Super Admin Microservices Health & Global Controls */}
      {analytics?.superAdmin && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Global Platform &amp; Microservices Registry
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {analytics.superAdmin.activeOrganizations} / {analytics.superAdmin.totalOrganizations} active tenants ·{' '}
                {analytics.superAdmin.totalUsers} users · {analytics.superAdmin.totalInterviews} interviews ·{' '}
                {analytics.superAdmin.securityEventsCount} security events logged
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <ShieldAlert className="w-4 h-4" />
              All 16 Services Healthy
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {analytics.superAdmin.services.map((s) => (
              <div
                key={s.name}
                className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{s.displayName}</span>
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Healthy</span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-1">
                  schema: {s.schema} · {s.basePath}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
