import { useEffect, useState } from 'react';
import { CalendarPlus, Video, Download, SlidersHorizontal, Plus, Trash2, Pencil, FileText } from 'lucide-react';
import { apiFetch, downloadAuthorizedFile } from '../lib/api';
import type { AuthUser, NavSectionId } from '../types/app';

interface ToastFn {
  (type: 'success' | 'error' | 'info', title: string, message?: string): void;
}

interface TemplateRound {
  name: string;
  durationMinutes: number;
  passingScore: number;
  weightage: number;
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
  const [editingInterviewId, setEditingInterviewId] = useState<string | null>(null);
  const [confirmDeleteInterviewId, setConfirmDeleteInterviewId] = useState<string | null>(null);

  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<string | null>(null);
  const [tplForm, setTplForm] = useState<{ name: string; jobRole: string; defaultDurationMinutes: number; rounds: TemplateRound[] }>({
    name: '',
    jobRole: '',
    defaultDurationMinutes: 60,
    rounds: [
      { name: 'Screening', durationMinutes: 30, passingScore: 65, weightage: 25 },
      { name: 'Technical Round 1', durationMinutes: 60, passingScore: 75, weightage: 75 },
    ],
  });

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

  const canWrite = user.isSuperAdmin || user.permissions.includes('interview:write');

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
    if (canWrite) {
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
          setInterviewers(u.data.users.filter((x) => ['SUPER_ADMIN', 'INTERVIEWER', 'HIRING_MANAGER', 'ORG_ADMIN'].includes(x.role_code)));
          setCollections(col.data.collections);
          setCriteria(cr.data.criteria);
          setForm((prev) => ({
            ...prev,
            candidateId: prev.candidateId || c.data.candidates[0]?.id || '',
            jobId: prev.jobId || j.data.jobs[0]?.id || '',
            selectionCriteriaId: prev.selectionCriteriaId || j.data.jobs[0]?.selection_criteria_id || cr.data.criteria[0]?.id || '',
            interviewerIds:
              prev.interviewerIds.length > 0
                ? prev.interviewerIds
                : u.data.users[0]
                  ? [u.data.users[0].id]
                  : [],
          }));
        })
        .catch(() => {});
    }
  }, [user.organizationId]);

  function openCreateSchedule() {
    setEditingInterviewId(null);
    setForm({
      title: '',
      candidateId: candidates[0]?.id || '',
      jobId: jobs[0]?.id || '',
      roundName: 'Technical Round 1',
      roundOrder: 1,
      scheduledLocal: new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16),
      durationMinutes: 60,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      interviewerIds: interviewers[0] ? [interviewers[0].id] : [],
      questionCollectionId: '',
      selectionCriteriaId: jobs[0]?.selection_criteria_id || criteria[0]?.id || '',
      aggregationMode: 'average',
      blindEvaluation: false,
    });
    setShowSchedule(true);
  }

  function openEditInterview(iv: Record<string, unknown>) {
    const panel = (iv.panel as Array<{ user_id: string }>) || [];
    const dt = new Date(String(iv.scheduled_at_utc));
    const localInput = Number.isNaN(dt.getTime())
      ? defaultTime
      : new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    setEditingInterviewId(String(iv.id));
    setForm({
      title: String(iv.title || ''),
      candidateId: String(iv.candidate_id || ''),
      jobId: String(iv.job_id || ''),
      roundName: String(iv.round_name || 'Technical Round 1'),
      roundOrder: Number(iv.round_order || 1),
      scheduledLocal: localInput,
      durationMinutes: Number(iv.duration_minutes || 60),
      timezone: String(iv.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
      interviewerIds: panel.map((p) => p.user_id),
      questionCollectionId: String(iv.question_collection_id || ''),
      selectionCriteriaId: String(iv.selection_criteria_id || ''),
      aggregationMode: String(iv.aggregation_mode || 'average'),
      blindEvaluation: Boolean(iv.blind_evaluation),
    });
    setShowSchedule(true);
  }

  async function handleSaveInterview(e: React.FormEvent) {
    e.preventDefault();
    try {
      const isoUtc = new Date(form.scheduledLocal).toISOString();
      const payload = {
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
      };
      if (editingInterviewId) {
        await apiFetch(`/api/v1/interviews/${editingInterviewId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast('success', 'Interview updated');
      } else {
        await apiFetch('/api/v1/interviews', {
          method: 'POST',
          body: JSON.stringify({ ...payload, sendInvitation: true }),
        });
        toast('success', 'Interview scheduled', 'Calendar invite & email notification dispatched');
      }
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

  async function handleDeleteInterview(id: string) {
    try {
      await apiFetch(`/api/v1/interviews/${id}`, { method: 'DELETE' });
      toast('success', 'Interview deleted');
      setConfirmDeleteInterviewId(null);
      load();
    } catch (err) {
      toast('error', 'Delete failed', err instanceof Error ? err.message : undefined);
    }
  }

  function openCreateTemplate() {
    setEditingTemplateId(null);
    setTplForm({
      name: '',
      jobRole: '',
      defaultDurationMinutes: 60,
      rounds: [
        { name: 'Screening', durationMinutes: 30, passingScore: 65, weightage: 25 },
        { name: 'Technical Round 1', durationMinutes: 60, passingScore: 75, weightage: 75 },
      ],
    });
    setShowTemplateModal(true);
  }

  function openEditTemplate(t: Record<string, unknown>) {
    setEditingTemplateId(String(t.id));
    const rounds = JSON.parse(String(t.rounds_json || '[]')) as TemplateRound[];
    setTplForm({
      name: String(t.name || ''),
      jobRole: String(t.job_role || ''),
      defaultDurationMinutes: Number(t.default_duration_minutes || 60),
      rounds: rounds.length > 0 ? rounds : [{ name: 'Technical Round 1', durationMinutes: 60, passingScore: 70, weightage: 100 }],
    });
    setShowTemplateModal(true);
  }

  async function handleSaveTemplate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        ...tplForm,
        defaultDurationMinutes: Number(tplForm.defaultDurationMinutes),
      };
      if (editingTemplateId) {
        await apiFetch(`/api/v1/interviews/templates/${editingTemplateId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast('success', 'Interview template updated', tplForm.name);
      } else {
        await apiFetch('/api/v1/interviews/templates', { method: 'POST', body: JSON.stringify(payload) });
        toast('success', 'Interview template created', tplForm.name);
      }
      setShowTemplateModal(false);
      load();
    } catch (err) {
      toast('error', 'Failed to save template', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleDeleteTemplate(id: string) {
    try {
      await apiFetch(`/api/v1/interviews/templates/${id}`, { method: 'DELETE' });
      toast('success', 'Interview template deleted');
      setConfirmDeleteTemplateId(null);
      load();
    } catch (err) {
      toast('error', 'Delete failed', err instanceof Error ? err.message : undefined);
    }
  }

  if (mode === 'templates') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Interview Templates</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Standardized multi-round interview pipelines and duration defaults
            </p>
          </div>
          {canWrite && (
            <button onClick={openCreateTemplate} className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer">
              <FileText className="w-3.5 h-3.5" /> New Template
            </button>
          )}
        </div>

        {templates.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">No interview templates created yet.</p>
            {canWrite && (
              <button onClick={openCreateTemplate} className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg cursor-pointer">
                Create First Template
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {templates.map((t) => {
              const tid = String(t.id);
              const rounds = JSON.parse(String(t.rounds_json || '[]')) as Array<{ name: string; durationMinutes: number; passingScore: number }>;
              const confirming = confirmDeleteTemplateId === tid;
              return (
                <div key={tid} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono text-slate-500">{String(t.job_role)} · Default {String(t.default_duration_minutes)} min</div>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">{String(t.name)}</h3>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-2.5 text-xs">
                        <button onClick={() => openEditTemplate(t)} className="font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                        {confirming ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button onClick={() => handleDeleteTemplate(tid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer">Confirm</button>
                            <button onClick={() => setConfirmDeleteTemplateId(null)} className="text-slate-500 hover:underline cursor-pointer">Cancel</button>
                          </span>
                        ) : (
                          <button onClick={() => setConfirmDeleteTemplateId(tid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        )}
                      </div>
                    )}
                  </div>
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
        )}

        {showTemplateModal && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <form onSubmit={handleSaveTemplate} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto space-y-4">
              <h3 className="text-lg font-bold">{editingTemplateId ? 'Edit Interview Template' : 'Create Interview Template'}</h3>
              <input required placeholder="Template Name" value={tplForm.name} onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <div className="grid grid-cols-2 gap-3">
                <input required placeholder="Target Job Role" value={tplForm.jobRole} onChange={(e) => setTplForm({ ...tplForm, jobRole: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
                <input type="number" min={15} max={240} placeholder="Default Duration (min)" value={tplForm.defaultDurationMinutes} onChange={(e) => setTplForm({ ...tplForm, defaultDurationMinutes: Number(e.target.value) })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span>Pipeline Rounds</span>
                  <button
                    type="button"
                    onClick={() => setTplForm({ ...tplForm, rounds: [...tplForm.rounds, { name: 'Technical Round', durationMinutes: 60, passingScore: 70, weightage: 50 }] })}
                    className="text-blue-700 dark:text-blue-400 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Round
                  </button>
                </div>
                {tplForm.rounds.map((r, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input value={r.name} placeholder="Round Name" onChange={(e) => { const next = [...tplForm.rounds]; next[idx].name = e.target.value; setTplForm({ ...tplForm, rounds: next }); }} className="col-span-5 px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                    <input type="number" min={15} max={240} value={r.durationMinutes} onChange={(e) => { const next = [...tplForm.rounds]; next[idx].durationMinutes = Number(e.target.value); setTplForm({ ...tplForm, rounds: next }); }} className="col-span-2 px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                    <input type="number" min={0} max={100} value={r.passingScore} onChange={(e) => { const next = [...tplForm.rounds]; next[idx].passingScore = Number(e.target.value); setTplForm({ ...tplForm, rounds: next }); }} className="col-span-2 px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                    <input type="number" min={0} max={100} value={r.weightage} onChange={(e) => { const next = [...tplForm.rounds]; next[idx].weightage = Number(e.target.value); setTplForm({ ...tplForm, rounds: next }); }} className="col-span-2 px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                    <button type="button" onClick={() => setTplForm({ ...tplForm, rounds: tplForm.rounds.filter((_, i) => i !== idx) })} className="col-span-1 text-slate-400 hover:text-red-600 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowTemplateModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
                <button type="submit" disabled={tplForm.rounds.length === 0} className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">Save Template</button>
              </div>
            </form>
          </div>
        )}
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
        {canWrite && (
          <button
            onClick={openCreateSchedule}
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
              {interviews.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    No interviews scheduled yet. Add a Job Profile, Candidate, and Interviewer to schedule your first session.
                  </td>
                </tr>
              ) : (
                interviews.map((iv) => {
                  const id = String(iv.id);
                  const panel = (iv.panel as Array<{ full_name: string }>) || [];
                  const confirming = confirmDeleteInterviewId === id;
                  return (
                    <tr key={id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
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
                          onClick={() => downloadAuthorizedFile(`/api/v1/interviews/${id}/calendar.ics`, `${iv.interview_code}.ics`).catch(() => {})}
                          className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-md inline-flex items-center gap-1 cursor-pointer"
                          title="Download Calendar Invite"
                        >
                          <Download className="w-3 h-3" /> .ics
                        </button>
                        {['Scheduled', 'Waiting', 'In Progress', 'Paused', 'Rescheduled'].includes(String(iv.status)) ? (
                          <button
                            onClick={() => onEnterRoom(id)}
                            className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Video className="w-3 h-3" /> Join Room
                          </button>
                        ) : (
                          <button
                            onClick={() => onNavigate('scorecards', id)}
                            className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-md cursor-pointer"
                          >
                            Scorecard
                          </button>
                        )}
                        {canWrite && (
                          <>
                            <button onClick={() => openEditInterview(iv)} className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            {iv.status === 'Scheduled' && (
                              <button onClick={() => handleStatusChange(id, 'Cancelled')} className="text-xs text-amber-700 dark:text-amber-400 hover:underline cursor-pointer">
                                Cancel
                              </button>
                            )}
                            {confirming ? (
                              <span className="inline-flex items-center gap-1.5 text-xs">
                                <button onClick={() => handleDeleteInterview(id)} className="font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer">Confirm</button>
                                <button onClick={() => setConfirmDeleteInterviewId(null)} className="text-slate-500 hover:underline cursor-pointer">No</button>
                              </span>
                            ) : (
                              <button onClick={() => setConfirmDeleteInterviewId(id)} className="text-xs font-semibold text-red-700 dark:text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                                <Trash2 className="w-3 h-3" /> Delete
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showSchedule && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveInterview} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-xl max-h-[90vh] overflow-y-auto space-y-3.5">
            <h3 className="text-lg font-bold">{editingInterviewId ? 'Edit / Reschedule Interview' : 'Schedule Multi-Round Interview'}</h3>
            <input placeholder="Interview Title (optional)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-500">Candidate</label>
                <select required value={form.candidateId} onChange={(e) => setForm({ ...form, candidateId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                  <option value="">Select Candidate</option>
                  {candidates.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500">Job Profile</label>
                <select required value={form.jobId} onChange={(e) => setForm({ ...form, jobId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                  <option value="">Select Job</option>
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
                  <option value="">None</option>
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
              <button type="submit" disabled={form.interviewerIds.length === 0 || !form.candidateId || !form.jobId} className="px-4 py-2 text-xs font-semibold bg-blue-700 disabled:opacity-50 text-white rounded-lg cursor-pointer">
                {editingInterviewId ? 'Save Changes' : 'Schedule & Invite'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

interface ModuleRuleForm {
  moduleName: string;
  weightage: number;
  minimumScore: number;
  mandatory: boolean;
}

export function SelectionCriteriaView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [criteria, setCriteria] = useState<Array<Record<string, unknown>>>([]);
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: '',
    jobRole: '',
    overallPassingScore: 75,
    minimumEvaluatedQuestions: 3,
    minimumAssessmentCoveragePct: 60,
    maxFailedCriticalQuestions: 0,
    moduleRules: [
      { moduleName: 'Core Technical', weightage: 60, minimumScore: 70, mandatory: true },
      { moduleName: 'Problem Solving', weightage: 40, minimumScore: 60, mandatory: false },
    ] as ModuleRuleForm[],
  });

  const canWrite = user.isSuperAdmin || user.permissions.includes('criteria:write');

  const load = () => {
    apiFetch<{ criteria: Array<Record<string, unknown>> }>('/api/v1/evaluations/criteria')
      .then((r) => setCriteria(r.data.criteria))
      .catch((err) => toast('error', 'Failed to load selection criteria', err.message));
  };

  useEffect(() => {
    load();
  }, [user.organizationId]);

  const totalWeight = form.moduleRules.reduce((s, m) => s + Number(m.weightage || 0), 0);

  function openCreate() {
    setEditingId(null);
    setForm({
      name: '',
      jobRole: '',
      overallPassingScore: 75,
      minimumEvaluatedQuestions: 3,
      minimumAssessmentCoveragePct: 60,
      maxFailedCriticalQuestions: 0,
      moduleRules: [
        { moduleName: 'Core Technical', weightage: 60, minimumScore: 70, mandatory: true },
        { moduleName: 'Problem Solving', weightage: 40, minimumScore: 60, mandatory: false },
      ],
    });
    setShowModal(true);
  }

  function openEdit(c: Record<string, unknown>) {
    setEditingId(String(c.id));
    const modules = JSON.parse(String(c.module_rules_json || '[]')) as ModuleRuleForm[];
    setForm({
      name: String(c.name || ''),
      jobRole: String(c.job_role || ''),
      overallPassingScore: Number(c.overall_passing_score || 75),
      minimumEvaluatedQuestions: Number(c.minimum_evaluated_questions || 3),
      minimumAssessmentCoveragePct: Number(c.minimum_assessment_coverage_pct || 60),
      maxFailedCriticalQuestions: Number(c.max_failed_critical_questions || 0),
      moduleRules: modules.length > 0 ? modules : [{ moduleName: 'Core', weightage: 100, minimumScore: 70, mandatory: true }],
    });
    setShowModal(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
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
    };
    try {
      if (editingId) {
        await apiFetch(`/api/v1/evaluations/criteria/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast('success', 'Selection criteria updated (new version saved)', form.name);
      } else {
        await apiFetch('/api/v1/evaluations/criteria', { method: 'POST', body: JSON.stringify(payload) });
        toast('success', 'Selection criteria version saved', form.name);
      }
      setShowModal(false);
      load();
    } catch (err) {
      toast('error', 'Criteria validation failed', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleDelete(id: string) {
    try {
      await apiFetch(`/api/v1/evaluations/criteria/${id}`, { method: 'DELETE' });
      toast('success', 'Selection criteria deleted');
      setConfirmDeleteId(null);
      load();
    } catch (err) {
      toast('error', 'Delete failed', err instanceof Error ? err.message : undefined);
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
        {canWrite && (
          <button
            onClick={openCreate}
            className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" /> New Criteria Rule Set
          </button>
        )}
      </div>

      {criteria.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">No selection criteria rule sets defined yet.</p>
          {canWrite && (
            <button onClick={openCreate} className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg cursor-pointer">
              Create First Criteria Rule Set
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {criteria.map((c) => {
            const cid = String(c.id);
            const modules = JSON.parse(String(c.module_rules_json || '[]')) as ModuleRuleForm[];
            const addRules = JSON.parse(String(c.additional_rules_json || '[]')) as Array<{ label: string; logicalGroup: string }>;
            const confirming = confirmDeleteId === cid;
            return (
              <div key={cid} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div>
                    <div className="text-xs font-mono text-slate-500">
                      {String(c.job_role)} · Version {String(c.current_version)} · Min Evaluated: {String(c.minimum_evaluated_questions)} · Coverage: {String(c.minimum_assessment_coverage_pct)}%
                    </div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">{String(c.name)}</h2>
                  </div>
                  <div className="flex items-center gap-5">
                    <div className="text-right">
                      <div className="text-xs text-slate-500">Overall Passing Bar</div>
                      <div className="text-xl font-bold text-blue-700 dark:text-blue-400 tabular-nums">{String(c.overall_passing_score)}%</div>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-2.5 text-xs">
                        <button onClick={() => openEdit(c)} className="font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                        {confirming ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button onClick={() => handleDelete(cid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer">Confirm</button>
                            <button onClick={() => setConfirmDeleteId(null)} className="text-slate-500 hover:underline cursor-pointer">Cancel</button>
                          </span>
                        ) : (
                          <button onClick={() => setConfirmDeleteId(cid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        )}
                      </div>
                    )}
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
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <h3 className="text-lg font-bold">{editingId ? 'Edit Selection Criteria (Creates New Version)' : 'Configure Selection Criteria'}</h3>
            <div className="grid grid-cols-2 gap-3">
              <input required placeholder="Criteria Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input required placeholder="Job Role" value={form.jobRole} onChange={(e) => setForm({ ...form, jobRole: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-500">Overall Pass %</label>
                <input type="number" min={0} max={100} value={form.overallPassingScore} onChange={(e) => setForm({ ...form, overallPassingScore: Number(e.target.value) })} className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="font-semibold text-slate-500">Min Evaluated Qs</label>
                <input type="number" min={1} max={100} value={form.minimumEvaluatedQuestions} onChange={(e) => setForm({ ...form, minimumEvaluatedQuestions: Number(e.target.value) })} className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="font-semibold text-slate-500">Min Coverage %</label>
                <input type="number" min={0} max={100} value={form.minimumAssessmentCoveragePct} onChange={(e) => setForm({ ...form, minimumAssessmentCoveragePct: Number(e.target.value) })} className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="font-semibold text-slate-500">Max Failed Critical</label>
                <input type="number" min={0} max={20} value={form.maxFailedCriticalQuestions} onChange={(e) => setForm({ ...form, maxFailedCriticalQuestions: Number(e.target.value) })} className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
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
                    required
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
              <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" disabled={totalWeight !== 100} className="px-4 py-2 text-xs font-semibold bg-blue-700 disabled:opacity-50 text-white rounded-lg cursor-pointer">Save Version</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
