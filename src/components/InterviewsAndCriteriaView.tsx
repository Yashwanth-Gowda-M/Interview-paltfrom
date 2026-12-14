import { useEffect, useState } from 'react';
import { CalendarPlus, Video, Download, SlidersHorizontal, Plus, Trash2 } from 'lucide-react';
import { apiFetch, downloadAuthorizedFile } from '../lib/api';
import type { AuthUser, NavSectionId } from '../types/app';

interface ToastFn {
  (type: 'success' | 'error' | 'info', title: string, message?: string): void;
}

export function InterviewsView({
  user,
  toast,
  onEnterRoom,
  onNavigate,
  mode = 'interviews',
}: {
  user: AuthUser;
  toast: ToastFn;
  onEnterRoom: (interviewId: string) => void;
  onNavigate: (section: NavSectionId, interviewId?: string) => void;
  mode?: 'interviews' | 'templates';
}) {
  const [interviews, setInterviews] = useState<Array<Record<string, unknown>>>([]);
  const [templates, setTemplates] = useState<Array<Record<string, unknown>>>([]);
  const [candidates, setCandidates] = useState<Array<{ id: string; full_name: string }>>([]);
  const [jobs, setJobs] = useState<Array<{ id: string; title: string; selection_criteria_id: string | null }>>([]);
  const [interviewers, setInterviewers] = useState<Array<{ id: string; full_name: string; role_code: string }>>([]);
  const [collections, setCollections] = useState<Array<{ id: string; name: string }>>([]);
  const [criteria, setCriteria] = useState<Array<{ id: string; name: string }>>([]);
  const [showSchedule, setShowSchedule] = useState(false);

  const defaultTime = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16);
  const [form, setForm] = useState({
    title: '',
    candidateId: '',
    jobId: '',
    roundName: 'Technical Round 1',
    roundOrder: 1,
    scheduledLocal: defaultTime,
    durationMinutes: 60,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    interviewerIds: [] as string[],
    questionCollectionId: '',
    selectionCriteriaId: '',
    aggregationMode: 'average',
    blindEvaluation: false,
  });

  const load = () => {
    apiFetch<{ interviews: Array<Record<string, unknown>>; templates: Array<Record<string, unknown>> }>('/api/v1/interviews')
      .then((r) => {
        setInterviews(r.data.interviews);
        setTemplates(r.data.templates);
      })
      .catch((err) => toast('error', 'Failed to load interviews', err.message));
  };

  useEffect(() => {
    load();
    if (user.permissions.includes('interview:write')) {
      Promise.all([
        apiFetch<{ candidates: Array<{ id: string; full_name: string }> }>('/api/v1/candidates'),
        apiFetch<{ jobs: Array<{ id: string; title: string; selection_criteria_id: string | null }> }>('/api/v1/jobs'),
        apiFetch<{ users: Array<{ id: string; full_name: string; role_code: string }> }>('/api/v1/users'),
        apiFetch<{ collections: Array<{ id: string; name: string }> }>('/api/v1/question-collections'),
        apiFetch<{ criteria: Array<{ id: string; name: string }> }>('/api/v1/evaluations/criteria'),
      ])
        .then(([c, j, u, col, cr]) => {
          setCandidates(c.data.candidates);
          setJobs(j.data.jobs);
          setInterviewers(u.data.users.filter((x) => ['INTERVIEWER', 'HIRING_MANAGER', 'ORG_ADMIN'].includes(x.role_code)));
          setCollections(col.data.collections);
          setCriteria(cr.data.criteria);
          setForm((prev) => ({
            ...prev,
            candidateId: c.data.candidates[0]?.id || '',
            jobId: j.data.jobs[0]?.id || '',
            selectionCriteriaId: j.data.jobs[0]?.selection_criteria_id || cr.data.criteria[0]?.id || '',
            interviewerIds: u.data.users.find((x) => x.role_code === 'INTERVIEWER')
              ? [u.data.users.find((x) => x.role_code === 'INTERVIEWER')!.id]
              : [],
          }));
        })
        .catch(() => {});
    }
  }, [user.organizationId]);

  async function handleSchedule(e: React.FormEvent) {
    e.preventDefault();
    try {
      const isoUtc = new Date(form.scheduledLocal).toISOString();
      await apiFetch('/api/v1/interviews', {
        method: 'POST',
        body: JSON.stringify({
          title: form.title || `${form.roundName} Interview`,
          candidateId: form.candidateId,
          jobId: form.jobId,
          roundName: form.roundName,
          roundOrder: Number(form.roundOrder),
          scheduledAtUtc: isoUtc,
          durationMinutes: Number(form.durationMinutes),
          timezone: form.timezone,
          interviewerIds: form.interviewerIds,
          questionCollectionId: form.questionCollectionId || undefined,
          selectionCriteriaId: form.selectionCriteriaId || undefined,
          aggregationMode: form.aggregationMode,
          blindEvaluation: form.blindEvaluation,
          sendInvitation: true,
        }),
      });
      toast('success', 'Interview scheduled', 'Calendar invite & email notification dispatched');
      setShowSchedule(false);
      load();
    } catch (err) {
      toast('error', 'Scheduling error', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleStatusChange(id: string, status: string) {
    try {
      await apiFetch(`/api/v1/interviews/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      toast('success', `Interview marked ${status}`);
      load();
    } catch (err) {
      toast('error', 'Status update failed', err instanceof Error ? err.message : undefined);
    }
  }

  if (mode === 'templates') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Interview Templates</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Standardized multi-round interview pipelines and duration defaults
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {templates.map((t) => {
            const rounds = JSON.parse(String(t.rounds_json || '[]')) as Array<{ name: string; durationMinutes: number; passingScore: number }>;
            return (
              <div key={String(t.id)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
                <div className="text-xs font-mono text-slate-500">{String(t.job_role)} · Default {String(t.default_duration_minutes)} min</div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">{String(t.name)}</h3>
                <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                  {rounds.map((r, i) => (
                    <div key={i} className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>{i + 1}. {r.name}</span>
                      <span className="font-mono tabular-nums">{r.durationMinutes}m · {r.passingScore}% pass</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Interview Schedule &amp; Lifecycle</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Conflict-checked panel scheduling, UTC storage with local timezone display, and live rooms
          </p>
        </div>
        {user.permissions.includes('interview:write') && (
          <button
            onClick={() => setShowSchedule(true)}
            className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <CalendarPlus className="w-3.5 h-3.5" /> Schedule Interview
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-3 px-5">Code</th>
                <th className="py-3 px-4">Interview &amp; Candidate</th>
                <th className="py-3 px-4">Panel</th>
                <th className="py-3 px-4">Time ({Intl.DateTimeFormat().resolvedOptions().timeZone})</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {interviews.map((iv) => {
                const panel = (iv.panel as Array<{ full_name: string }>) || [];
                return (
                  <tr key={String(iv.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-5 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">{String(iv.interview_code)}</td>
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{String(iv.title)}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {String(iv.candidate_name)} · {String(iv.job_title)} · {String(iv.round_name)}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {panel.map((p) => p.full_name).join(', ') || 'Unassigned'}
                    </td>
                    <td className="py-3.5 px-4 text-xs tabular-nums text-slate-600 dark:text-slate-300">
                      <div>{new Date(String(iv.scheduled_at_utc)).toLocaleString()}</div>
                      <div className="text-slate-400">{String(iv.duration_minutes)} min</div>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-semibold">
                      <span className={iv.status === 'In Progress' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-300'}>
                        {String(iv.status)}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap space-x-2">
                      <button
                        onClick={() => downloadAuthorizedFile(`/api/v1/interviews/${iv.id}/calendar.ics`, `${iv.interview_code}.ics`).catch(() => {})}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-md inline-flex items-center gap-1 cursor-pointer"
                        title="Download Calendar Invite"
                      >
                        <Download className="w-3 h-3" /> .ics
                      </button>
                      {['Scheduled', 'Waiting', 'In Progress', 'Paused'].includes(String(iv.status)) ? (
                        <button
                          onClick={() => onEnterRoom(String(iv.id))}
                          className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Video className="w-3 h-3" /> Join Room
                        </button>
                      ) : (
                        <button
                          onClick={() => onNavigate('scorecards', String(iv.id))}
                          className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-md cursor-pointer"
                        >
                          Scorecard
                        </button>
                      )}
                      {user.permissions.includes('interview:write') && iv.status === 'Scheduled' && (
                        <button onClick={() => handleStatusChange(String(iv.id), 'Cancelled')} className="text-xs text-red-600 hover:underline cursor-pointer">
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showSchedule && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSchedule} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-xl max-h-[90vh] overflow-y-auto space-y-3.5">
            <h3 className="text-lg font-bold">Schedule Multi-Round Interview</h3>
            <input placeholder="Interview Title (optional)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-500">Candidate</label>
                <select required value={form.candidateId} onChange={(e) => setForm({ ...form, candidateId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                  {candidates.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500">Job Profile</label>
                <select required value={form.jobId} onChange={(e) => setForm({ ...form, jobId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                  {jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <select value={form.roundName} onChange={(e) => setForm({ ...form, roundName: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                <option>Screening</option>
                <option>Technical Round 1</option>
                <option>Technical Round 2</option>
                <option>Practical Assessment</option>
                <option>System Design</option>
                <option>Managerial Round</option>
                <option>HR Round</option>
              </select>
              <input type="datetime-local" required value={form.scheduledLocal} onChange={(e) => setForm({ ...form, scheduledLocal: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input type="number" min={15} max={240} value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-500">Assign Interview Panel</label>
              <div className="mt-1 grid grid-cols-2 gap-2 p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg max-h-28 overflow-y-auto">
                {interviewers.map((u) => {
                  const checked = form.interviewerIds.includes(u.id);
                  return (
                    <label key={u.id} className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setForm({
                            ...form,
                            interviewerIds: checked ? form.interviewerIds.filter((x) => x !== u.id) : [...form.interviewerIds, u.id],
                          })
                        }
                      />
                      <span>{u.full_name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-500">Pre-Queue Question Collection</label>
                <select value={form.questionCollectionId} onChange={(e) => setForm({ ...form, questionCollectionId: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                  <option value="">None (Dynamic selection in room)</option>
                  {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500">Selection Criteria</label>
                <select value={form.selectionCriteriaId} onChange={(e) => setForm({ ...form, selectionCriteriaId: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                  {criteria.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            </div>
            <div className="flex items-center justify-between text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={form.blindEvaluation} onChange={(e) => setForm({ ...form, blindEvaluation: e.target.checked })} />
                <span>Blind Panel Evaluation (hide peer scores until submitted)</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowSchedule(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" disabled={form.interviewerIds.length === 0} className="px-4 py-2 text-xs font-semibold bg-blue-700 disabled:opacity-50 text-white rounded-lg cursor-pointer">Schedule &amp; Invite</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export function SelectionCriteriaView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [criteria, setCriteria] = useState<Array<Record<string, unknown>>>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    name: '',
    jobRole: 'DevOps Engineer',
    overallPassingScore: 75,
    minimumEvaluatedQuestions: 5,
    minimumAssessmentCoveragePct: 60,
    maxFailedCriticalQuestions: 0,
    moduleRules: [
      { moduleName: 'Kubernetes', weightage: 40, minimumScore: 70, mandatory: true },
      { moduleName: 'Linux', weightage: 30, minimumScore: 60, mandatory: false },
      { moduleName: 'Terraform', weightage: 30, minimumScore: 60, mandatory: false },
    ],
  });

  const load = () => {
    apiFetch<{ criteria: Array<Record<string, unknown>> }>('/api/v1/evaluations/criteria')
      .then((r) => setCriteria(r.data.criteria))
      .catch((err) => toast('error', 'Failed to load selection criteria', err.message));
  };

  useEffect(() => {
    load();
  }, [user.organizationId]);

  const totalWeight = form.moduleRules.reduce((s, m) => s + Number(m.weightage || 0), 0);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/evaluations/criteria', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          overallPassingScore: Number(form.overallPassingScore),
          minimumEvaluatedQuestions: Number(form.minimumEvaluatedQuestions),
          minimumAssessmentCoveragePct: Number(form.minimumAssessmentCoveragePct),
          maxFailedCriticalQuestions: Number(form.maxFailedCriticalQuestions),
          additionalRules: [
            {
              id: 'rule_overall',
              ruleType: 'MIN_OVERALL_SCORE',
              label: `Weighted Overall >= ${form.overallPassingScore}%`,
              operator: '>=',
              requiredValue: Number(form.overallPassingScore),
              logicalGroup: 'AND',
            },
            {
              id: 'rule_min_q',
              ruleType: 'MIN_EVALUATED_QUESTIONS',
              label: `Minimum Evaluated Questions >= ${form.minimumEvaluatedQuestions}`,
              operator: '>=',
              requiredValue: Number(form.minimumEvaluatedQuestions),
              logicalGroup: 'AND',
              isMandatoryCoverage: true,
            },
            {
              id: 'rule_crit',
              ruleType: 'MAX_FAILED_CRITICAL_QUESTIONS',
              label: `Max Failed Critical Questions <= ${form.maxFailedCriticalQuestions}`,
              operator: '<=',
              requiredValue: Number(form.maxFailedCriticalQuestions),
              logicalGroup: 'AND',
            },
          ],
        }),
      });
      toast('success', 'Selection criteria version saved', form.name);
      setShowCreate(false);
      load();
    } catch (err) {
      toast('error', 'Criteria validation failed', err instanceof Error ? err.message : undefined);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Selection Criteria Engine</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Deterministic, versioned eligibility rules with 100% module weightage validation and coverage enforcement
          </p>
        </div>
        {user.permissions.includes('criteria:write') && (
          <button
            onClick={() => setShowCreate(true)}
            className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" /> New Criteria Rule Set
          </button>
        )}
      </div>

      <div className="space-y-4">
        {criteria.map((c) => {
          const modules = JSON.parse(String(c.module_rules_json || '[]')) as Array<{
            moduleName: string;
            weightage: number;
            minimumScore: number;
            mandatory: boolean;
          }>;
          const addRules = JSON.parse(String(c.additional_rules_json || '[]')) as Array<{ label: string; logicalGroup: string }>;
          return (
            <div key={String(c.id)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <div className="text-xs font-mono text-slate-500">
                    {String(c.job_role)} · Version {String(c.current_version)} · Min Evaluated: {String(c.minimum_evaluated_questions)} · Coverage: {String(c.minimum_assessment_coverage_pct)}%
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">{String(c.name)}</h2>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-500">Overall Passing Bar</div>
                  <div className="text-xl font-bold text-blue-700 dark:text-blue-400 tabular-nums">{String(c.overall_passing_score)}%</div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 pr-4">Module</th>
                      <th className="py-2 px-4 text-right">Weightage</th>
                      <th className="py-2 px-4 text-right">Minimum Passing Score</th>
                      <th className="py-2 pl-4 text-right">Mandatory Gate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {modules.map((m) => (
                      <tr key={m.moduleName}>
                        <td className="py-2 pr-4 font-semibold text-slate-900 dark:text-slate-100">{m.moduleName}</td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums">{m.weightage}%</td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums">{m.minimumScore}%</td>
                        <td className="py-2 pl-4 text-right font-semibold">{m.mandatory ? 'Mandatory' : 'Standard'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="text-xs text-slate-500 dark:text-slate-400 pt-2">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Active Rules:</span>{' '}
                {addRules.map((r) => `[${r.logicalGroup}] ${r.label}`).join(' · ')}
              </div>
            </div>
          );
        })}
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleCreate} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <h3 className="text-lg font-bold">Configure Selection Criteria</h3>
            <div className="grid grid-cols-2 gap-3">
              <input required placeholder="Criteria Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input required placeholder="Job Role" value={form.jobRole} onChange={(e) => setForm({ ...form, jobRole: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-500">Overall Pass %</label>
                <input type="number" min={0} max={100} value={form.overallPassingScore} onChange={(e) => setForm({ ...form, overallPassingScore: Number(e.target.value) })} className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="font-semibold text-slate-500">Min Evaluated Questions</label>
                <input type="number" min={1} max={100} value={form.minimumEvaluatedQuestions} onChange={(e) => setForm({ ...form, minimumEvaluatedQuestions: Number(e.target.value) })} className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="font-semibold text-slate-500">Min Coverage %</label>
                <input type="number" min={0} max={100} value={form.minimumAssessmentCoveragePct} onChange={(e) => setForm({ ...form, minimumAssessmentCoveragePct: Number(e.target.value) })} className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold">Module Weightages &amp; Thresholds (Total must equal 100%)</span>
                <span className={`font-mono font-bold ${totalWeight === 100 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}`}>
                  Total: {totalWeight}%
                </span>
              </div>
              {form.moduleRules.map((mr, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    placeholder="Module"
                    value={mr.moduleName}
                    onChange={(e) => {
                      const next = [...form.moduleRules];
                      next[idx].moduleName = e.target.value;
                      setForm({ ...form, moduleRules: next });
                    }}
                    className="col-span-5 px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  />
                  <input
                    type="number"
                    placeholder="Weight %"
                    value={mr.weightage}
                    onChange={(e) => {
                      const next = [...form.moduleRules];
                      next[idx].weightage = Number(e.target.value);
                      setForm({ ...form, moduleRules: next });
                    }}
                    className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  />
                  <input
                    type="number"
                    placeholder="Min %"
                    value={mr.minimumScore}
                    onChange={(e) => {
                      const next = [...form.moduleRules];
                      next[idx].minimumScore = Number(e.target.value);
                      setForm({ ...form, moduleRules: next });
                    }}
                    className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  />
                  <label className="col-span-2 flex items-center gap-1 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mr.mandatory}
                      onChange={(e) => {
                        const next = [...form.moduleRules];
                        next[idx].mandatory = e.target.checked;
                        setForm({ ...form, moduleRules: next });
                      }}
                    />
                    <span>Req</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, moduleRules: form.moduleRules.filter((_, i) => i !== idx) })}
                    className="col-span-1 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setForm({ ...form, moduleRules: [...form.moduleRules, { moduleName: '', weightage: 0, minimumScore: 60, mandatory: false }] })}
                className="text-xs font-semibold text-blue-700 dark:text-blue-400 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Module Rule
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" disabled={totalWeight !== 100} className="px-4 py-2 text-xs font-semibold bg-blue-700 disabled:opacity-50 text-white rounded-lg cursor-pointer">Save Version</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
