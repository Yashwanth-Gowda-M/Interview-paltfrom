import { useEffect, useState } from 'react';
import { UserPlus, Search, Download, Trash2, Eye } from 'lucide-react';
import { apiFetch, downloadAuthorizedFile } from '../lib/api';
import type { AuthUser } from '../types/app';

interface ToastFn {
  (type: 'success' | 'error' | 'info', title: string, message?: string): void;
}

export function CandidatesView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [candidates, setCandidates] = useState<Array<Record<string, unknown>>>([]);
  const [jobs, setJobs] = useState<Array<{ id: string; title: string }>>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selected, setSelected] = useState<Record<string, unknown> | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    currentDesignation: '',
    totalExperienceYears: 4,
    relevantExperienceYears: 3,
    appliedJobId: '',
    skills: 'Kubernetes, Terraform, AWS',
    resumeSummary: '',
    recruiterRemarks: '',
  });

  const load = () => {
    const qs = new URLSearchParams();
    if (search) qs.set('search', search);
    if (statusFilter) qs.set('status', statusFilter);
    apiFetch<{ candidates: Array<Record<string, unknown>> }>(`/api/v1/candidates?${qs.toString()}`)
      .then((r) => setCandidates(r.data.candidates))
      .catch((err) => toast('error', 'Failed to load candidates', err.message));
  };

  useEffect(() => {
    load();
    apiFetch<{ jobs: Array<{ id: string; title: string }> }>('/api/v1/jobs')
      .then((r) => {
        setJobs(r.data.jobs);
        if (r.data.jobs[0] && !form.appliedJobId) {
          setForm((prev) => ({ ...prev, appliedJobId: r.data.jobs[0].id }));
        }
      })
      .catch(() => {});
  }, [user.organizationId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/candidates', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          totalExperienceYears: Number(form.totalExperienceYears),
          relevantExperienceYears: Number(form.relevantExperienceYears),
          skills: form.skills.split(',').map((s) => s.trim()).filter(Boolean),
        }),
      });
      toast('success', 'Candidate profile created', form.fullName);
      setShowCreate(false);
      setForm({
        fullName: '',
        email: '',
        phone: '',
        currentDesignation: '',
        totalExperienceYears: 4,
        relevantExperienceYears: 3,
        appliedJobId: jobs[0]?.id || '',
        skills: 'Kubernetes, Terraform, AWS',
        resumeSummary: '',
        recruiterRemarks: '',
      });
      load();
    } catch (err) {
      toast('error', 'Failed to add candidate', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleSoftDelete(id: string) {
    try {
      await apiFetch(`/api/v1/candidates/${id}`, { method: 'DELETE' });
      toast('success', 'Candidate archived');
      setSelected(null);
      load();
    } catch (err) {
      toast('error', 'Delete failed', err instanceof Error ? err.message : undefined);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Candidate Directory</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Tenant-isolated candidate profiles, PII protection, resumes, and pipeline status
          </p>
        </div>
        <div className="flex items-center gap-3">
          {user.permissions.includes('candidate:pii') && (
            <button
              onClick={() => downloadAuthorizedFile('/api/v1/candidates/export/json', 'candidates-export.json').catch((e) => toast('error', 'Export failed', e.message))}
              className="px-3.5 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export JSON
            </button>
          )}
          {user.permissions.includes('candidate:write') && (
            <button
              onClick={() => setShowCreate(true)}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" /> Add Candidate
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="Search name, email, or skill..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
        >
          <option value="">All Hiring Statuses</option>
          <option value="Decision Pending">Decision Pending</option>
          <option value="Selected">Selected</option>
          <option value="Rejected">Rejected</option>
          <option value="On Hold">On Hold</option>
        </select>
        <button onClick={load} className="px-4 py-2 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold rounded-lg cursor-pointer">
          Apply Filters
        </button>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-3 px-6">Code</th>
                <th className="py-3 px-4">Candidate</th>
                <th className="py-3 px-4">Job Profile</th>
                <th className="py-3 px-4">Experience</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {candidates.map((c) => (
                <tr key={String(c.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3.5 px-6 font-mono text-xs text-slate-500 tabular-nums">{String(c.candidate_code)}</td>
                  <td className="py-3.5 px-4">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{String(c.full_name)}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {String(c.email)} · {String(c.current_designation || 'Applicant')}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300">{String(c.job_title || 'Unassigned')}</td>
                  <td className="py-3.5 px-4 text-xs tabular-nums text-slate-600 dark:text-slate-300">
                    {String(c.total_experience_years)} yrs ({String(c.relevant_experience_years)} rel)
                  </td>
                  <td className="py-3.5 px-4 text-xs font-semibold">
                    <span className={c.final_hiring_status === 'Selected' ? 'text-emerald-700 dark:text-emerald-400' : c.final_hiring_status === 'Rejected' ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'}>
                      {String(c.final_hiring_status)}
                    </span>
                  </td>
                  <td className="py-3.5 px-6 text-right space-x-2">
                    <button onClick={() => setSelected(c)} className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                      <Eye className="w-3.5 h-3.5" /> Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-xl space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-xs font-mono text-slate-500">{String(selected.candidate_code)}</div>
                <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">{String(selected.full_name)}</h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5">{String(selected.email)} · {String(selected.phone || 'No phone')}</p>
              </div>
              <button onClick={() => setSelected(null)} className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer">Close</button>
            </div>
            <div className="text-sm text-slate-700 dark:text-slate-300 space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
              <div><span className="font-semibold">Skills:</span> {(JSON.parse(String(selected.skills_json || '[]')) as string[]).join(' · ')}</div>
              <div><span className="font-semibold">Resume Summary:</span> {String(selected.resume_summary || 'N/A')}</div>
              <div><span className="font-semibold">Recruiter Remarks:</span> {String(selected.recruiter_remarks || 'None')}</div>
              <div className="text-xs text-slate-500">Data Retention Policy: {String(selected.retention_days)} days</div>
            </div>
            {user.permissions.includes('candidate:write') && (
              <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
                <button onClick={() => handleSoftDelete(String(selected.id))} className="px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg inline-flex items-center gap-1.5 cursor-pointer">
                  <Trash2 className="w-3.5 h-3.5" /> Archive Candidate
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleCreate} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-lg space-y-3.5">
            <h3 className="text-lg font-bold">Add Candidate Profile</h3>
            <div className="grid grid-cols-2 gap-3">
              <input required placeholder="Full Name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input required type="email" placeholder="Email Address" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input placeholder="Current Title" value={form.currentDesignation} onChange={(e) => setForm({ ...form, currentDesignation: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <input type="number" step="0.5" placeholder="Total Yrs" value={form.totalExperienceYears} onChange={(e) => setForm({ ...form, totalExperienceYears: Number(e.target.value) })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input type="number" step="0.5" placeholder="Relevant Yrs" value={form.relevantExperienceYears} onChange={(e) => setForm({ ...form, relevantExperienceYears: Number(e.target.value) })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <select value={form.appliedJobId} onChange={(e) => setForm({ ...form, appliedJobId: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                {jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
              </select>
            </div>
            <input placeholder="Skills (comma separated)" value={form.skills} onChange={(e) => setForm({ ...form, skills: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <textarea rows={3} placeholder="Resume summary & highlights" value={form.resumeSummary} onChange={(e) => setForm({ ...form, resumeSummary: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">Create Candidate</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
