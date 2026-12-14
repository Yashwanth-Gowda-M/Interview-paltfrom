import { useEffect, useState } from 'react';
import { Plus, Building2, UserPlus, Briefcase, Shield } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser } from '../types/app';

interface ToastFn {
  (type: 'success' | 'error' | 'info', title: string, message?: string): void;
}

export function OrganizationsView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [orgs, setOrgs] = useState<Array<Record<string, unknown>>>([]);
  const [departments, setDepartments] = useState<Array<Record<string, unknown>>>([]);
  const [showOrgModal, setShowOrgModal] = useState(false);
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [orgForm, setOrgForm] = useState({ name: '', slug: '', industry: 'Cloud Software', primaryColor: '#1D4ED8', timezone: 'UTC' });
  const [deptForm, setDeptForm] = useState({ name: '', code: '' });

  const load = () => {
    apiFetch<{ organizations: Array<Record<string, unknown>>; departments: Array<Record<string, unknown>> }>('/api/v1/organizations')
      .then((r) => {
        setOrgs(r.data.organizations);
        setDepartments(r.data.departments);
      })
      .catch((err) => toast('error', 'Failed to load organizations', err.message));
  };

  useEffect(() => {
    load();
  }, [user.organizationId]);

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/organizations', { method: 'POST', body: JSON.stringify(orgForm) });
      toast('success', 'Organization created', orgForm.name);
      setShowOrgModal(false);
      setOrgForm({ name: '', slug: '', industry: 'Cloud Software', primaryColor: '#1D4ED8', timezone: 'UTC' });
      load();
    } catch (err) {
      toast('error', 'Could not create organization', err instanceof Error ? err.message : undefined);
    }
  }

  async function toggleOrgActive(id: string, current: number) {
    try {
      await apiFetch(`/api/v1/organizations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !current }),
      });
      toast('success', `Organization ${current ? 'deactivated' : 'activated'}`);
      load();
    } catch (err) {
      toast('error', 'Update failed', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleCreateDept(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/organizations/departments', { method: 'POST', body: JSON.stringify(deptForm) });
      toast('success', 'Department added', deptForm.name);
      setShowDeptModal(false);
      setDeptForm({ name: '', code: '' });
      load();
    } catch (err) {
      toast('error', 'Failed to add department', err instanceof Error ? err.message : undefined);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Organizations &amp; Departments</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Multi-tenant isolation, corporate branding, and organizational departments
          </p>
        </div>
        <div className="flex items-center gap-3">
          {user.permissions.includes('org:write') && (
            <button
              onClick={() => setShowDeptModal(true)}
              className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Department
            </button>
          )}
          {user.isSuperAdmin && (
            <button
              onClick={() => setShowOrgModal(true)}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Building2 className="w-3.5 h-3.5" /> New Organization
            </button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Tenant Organizations</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-3 px-6">Organization</th>
                <th className="py-3 px-4">Slug</th>
                <th className="py-3 px-4">Industry</th>
                <th className="py-3 px-4">Timezone</th>
                <th className="py-3 px-4">Retention</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {orgs.map((o) => (
                <tr key={String(o.id)}>
                  <td className="py-3.5 px-6 font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
                    <span
                      className="w-6 h-6 rounded text-white text-xs font-bold flex items-center justify-center"
                      style={{ backgroundColor: String(o.primary_color || '#1D4ED8') }}
                    >
                      {String(o.logo_text || 'OR')}
                    </span>
                    {String(o.name)}
                  </td>
                  <td className="py-3.5 px-4 font-mono text-xs text-slate-500 dark:text-slate-400">{String(o.slug)}</td>
                  <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">{String(o.industry)}</td>
                  <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">{String(o.timezone)}</td>
                  <td className="py-3.5 px-4 text-xs tabular-nums text-slate-600 dark:text-slate-300">{String(o.data_retention_days)}d</td>
                  <td className="py-3.5 px-4 text-xs font-semibold">
                    <span className={o.is_active ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>
                      {o.is_active ? 'Active' : 'Suspended'}
                    </span>
                  </td>
                  <td className="py-3.5 px-6 text-right">
                    {user.isSuperAdmin && String(o.id) !== user.organizationId && (
                      <button
                        onClick={() => toggleOrgActive(String(o.id), Number(o.is_active))}
                        className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {o.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Departments in {user.organizationName}
          </h2>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {departments.map((d) => (
            <div key={String(d.id)} className="px-6 py-3.5 flex items-center justify-between text-sm">
              <div>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{String(d.name)}</span>
                <span className="ml-2 font-mono text-xs text-slate-500 dark:text-slate-400">· {String(d.code)}</span>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Created {new Date(String(d.created_at)).toLocaleDateString()}
              </span>
            </div>
          ))}
        </div>
      </div>

      {showOrgModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateOrg} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-md space-y-4">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Create Tenant Organization</h3>
            <input required placeholder="Organization Name" value={orgForm.name} onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <input required placeholder="slug-identifier" value={orgForm.slug} onChange={(e) => setOrgForm({ ...orgForm, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <input required placeholder="Industry" value={orgForm.industry} onChange={(e) => setOrgForm({ ...orgForm, industry: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowOrgModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">Create</button>
            </div>
          </form>
        </div>
      )}

      {showDeptModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateDept} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-md space-y-4">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Add Department</h3>
            <input required placeholder="Department Name" value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <input required placeholder="Code (e.g. ENG)" value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value.toUpperCase() })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowDeptModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">Save</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export function UsersRolesView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [roles, setRoles] = useState<Array<Record<string, unknown>>>([]);
  const [permissions, setPermissions] = useState<Array<{ code: string; category: string; description: string }>>([]);
  const [showInvite, setShowInvite] = useState(false);
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [inviteForm, setInviteForm] = useState({ email: '', fullName: '', roleCode: 'INTERVIEWER', title: '' });
  const [roleForm, setRoleForm] = useState<{ name: string; code: string; description: string; permissions: string[] }>({
    name: '',
    code: '',
    description: '',
    permissions: ['question:read', 'interview:read'],
  });

  const load = () => {
    apiFetch<{
      users: Array<Record<string, unknown>>;
      roles: Array<Record<string, unknown>>;
      permissions: Array<{ code: string; category: string; description: string }>;
    }>('/api/v1/users')
      .then((r) => {
        setUsers(r.data.users);
        setRoles(r.data.roles);
        setPermissions(r.data.permissions);
      })
      .catch((err) => toast('error', 'Failed to load users', err.message));
  };

  useEffect(() => {
    load();
  }, [user.organizationId]);

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/users', { method: 'POST', body: JSON.stringify(inviteForm) });
      toast('success', 'User invited', `${inviteForm.email} assigned ${inviteForm.roleCode}`);
      setShowInvite(false);
      setInviteForm({ email: '', fullName: '', roleCode: 'INTERVIEWER', title: '' });
      load();
    } catch (err) {
      toast('error', 'Invite failed', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleCreateRole(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/users/roles', { method: 'POST', body: JSON.stringify(roleForm) });
      toast('success', 'Custom role created', roleForm.name);
      setShowRoleModal(false);
      load();
    } catch (err) {
      toast('error', 'Failed to create role', err instanceof Error ? err.message : undefined);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Users &amp; Granular RBAC</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage organization memberships, custom roles, and permission-based access control
          </p>
        </div>
        <div className="flex items-center gap-3">
          {user.permissions.includes('role:write') && (
            <button
              onClick={() => setShowRoleModal(true)}
              className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5" /> New Custom Role
            </button>
          )}
          {user.permissions.includes('user:write') && (
            <button
              onClick={() => setShowInvite(true)}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" /> Invite Member
            </button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
              <th className="py-3 px-6">User</th>
              <th className="py-3 px-4">Role</th>
              <th className="py-3 px-4">Department</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-6 text-right">Last Login</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
            {users.map((u) => (
              <tr key={String(u.id)}>
                <td className="py-3.5 px-6">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{String(u.full_name)}</div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{String(u.email)} · {String(u.title || 'Member')}</div>
                </td>
                <td className="py-3.5 px-4 text-xs font-semibold text-blue-700 dark:text-blue-400">
                  {String(u.role_code).replace(/_/g, ' ')}
                </td>
                <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">{String(u.department_name || 'General')}</td>
                <td className="py-3.5 px-4 text-xs font-semibold">
                  <span className={u.is_active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}>
                    {u.is_active ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td className="py-3.5 px-6 text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {u.last_login_at ? new Date(String(u.last_login_at)).toLocaleDateString() : 'Invited'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Configured Roles &amp; Permissions Matrix</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {roles.map((r) => (
            <div key={String(r.id)} className="p-4 rounded-lg border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{String(r.name)}</span>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{String(r.code)}</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{String(r.description || '')}</p>
              <div className="mt-2 text-xs text-slate-600 dark:text-slate-300 font-mono leading-relaxed">
                {String(r.permissions_csv || '').split(',').filter(Boolean).join(' · ')}
              </div>
            </div>
          ))}
        </div>
      </div>

      {showInvite && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleInvite} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-md space-y-4">
            <h3 className="text-lg font-bold">Invite Organization Member</h3>
            <input required placeholder="Full Name" value={inviteForm.fullName} onChange={(e) => setInviteForm({ ...inviteForm, fullName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <input required type="email" placeholder="Email Address" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <input placeholder="Job Title" value={inviteForm.title} onChange={(e) => setInviteForm({ ...inviteForm, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <select value={inviteForm.roleCode} onChange={(e) => setInviteForm({ ...inviteForm, roleCode: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
              <option value="ORG_ADMIN">Organization Admin</option>
              <option value="HR_RECRUITER">HR / Recruiter</option>
              <option value="HIRING_MANAGER">Hiring Manager</option>
              <option value="INTERVIEWER">Interviewer</option>
              <option value="AUDITOR">Auditor</option>
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowInvite(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">Send Invite</button>
            </div>
          </form>
        </div>
      )}

      {showRoleModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateRole} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-lg space-y-4 max-h-[85vh] overflow-y-auto">
            <h3 className="text-lg font-bold">Create Custom RBAC Role</h3>
            <input required placeholder="Role Display Name" value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <input required placeholder="ROLE_CODE" value={roleForm.code} onChange={(e) => setRoleForm({ ...roleForm, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="grid grid-cols-2 gap-2 max-h-48 overflow-y-auto p-2 border border-slate-200 dark:border-slate-800 rounded-lg">
              {permissions.map((p) => {
                const checked = roleForm.permissions.includes(p.code);
                return (
                  <label key={p.code} className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setRoleForm({
                          ...roleForm,
                          permissions: checked ? roleForm.permissions.filter((x) => x !== p.code) : [...roleForm.permissions, p.code],
                        })
                      }
                    />
                    <span className="font-mono">{p.code}</span>
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowRoleModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">Create Role</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export function JobsView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [jobs, setJobs] = useState<Array<Record<string, unknown>>>([]);
  const [criteriaList, setCriteriaList] = useState<Array<{ id: string; name: string }>>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    jobCode: '',
    title: '',
    description: '',
    requiredExperienceYears: 4,
    mandatorySkills: 'Kubernetes, Terraform',
    optionalSkills: 'ArgoCD',
    overallPassingScore: 75,
    selectionCriteriaId: '',
  });

  const load = () => {
    apiFetch<{ jobs: Array<Record<string, unknown>> }>('/api/v1/jobs')
      .then((r) => setJobs(r.data.jobs))
      .catch((err) => toast('error', 'Failed to load jobs', err.message));
    if (user.permissions.includes('criteria:read')) {
      apiFetch<{ criteria: Array<{ id: string; name: string }> }>('/api/v1/evaluations/criteria')
        .then((r) => setCriteriaList(r.data.criteria))
        .catch(() => {});
    }
  };

  useEffect(() => {
    load();
  }, [user.organizationId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/jobs', {
        method: 'POST',
        body: JSON.stringify({
          jobCode: form.jobCode,
          title: form.title,
          description: form.description,
          requiredExperienceYears: Number(form.requiredExperienceYears),
          mandatorySkills: form.mandatorySkills.split(',').map((s) => s.trim()).filter(Boolean),
          optionalSkills: form.optionalSkills.split(',').map((s) => s.trim()).filter(Boolean),
          overallPassingScore: Number(form.overallPassingScore),
          selectionCriteriaId: form.selectionCriteriaId || undefined,
          interviewRoundsConfig: [
            { name: 'Screening', durationMinutes: 30, passingScore: 65, weightage: 20, mandatory: true },
            { name: 'Technical Round 1', durationMinutes: 60, passingScore: Number(form.overallPassingScore), weightage: 80, mandatory: true },
          ],
        }),
      });
      toast('success', 'Job profile created', form.title);
      setShowCreate(false);
      load();
    } catch (err) {
      toast('error', 'Failed to create job profile', err instanceof Error ? err.message : undefined);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Job Profiles</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Role specifications, mandatory skills, multi-round blueprints, and passing criteria
          </p>
        </div>
        {user.permissions.includes('job:write') && (
          <button
            onClick={() => setShowCreate(true)}
            className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Briefcase className="w-3.5 h-3.5" /> Create Job Profile
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {jobs.map((job) => {
          const mandatory = JSON.parse(String(job.mandatory_skills_json || '[]')) as string[];
          const rounds = JSON.parse(String(job.interview_rounds_json || '[]')) as Array<{ name: string; durationMinutes: number }>;
          return (
            <div key={String(job.id)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {String(job.job_code)} · {String(job.department_name || 'General')} · {String(job.status)}
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">{String(job.title)}</h2>
                </div>
                <span className="text-sm font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                  {String(job.overall_passing_score)}% bar
                </span>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{String(job.description)}</p>
              <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div><span className="font-semibold text-slate-700 dark:text-slate-200">Mandatory Skills:</span> {mandatory.join(' · ')}</div>
                <div><span className="font-semibold text-slate-700 dark:text-slate-200">Rounds:</span> {rounds.map((r) => `${r.name} (${r.durationMinutes}m)`).join(' → ')}</div>
                <div><span className="font-semibold text-slate-700 dark:text-slate-200">Criteria:</span> {String(job.criteria_name || 'Standard threshold')}</div>
              </div>
            </div>
          );
        })}
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleCreate} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-lg space-y-4">
            <h3 className="text-lg font-bold">Create Job Profile</h3>
            <div className="grid grid-cols-2 gap-3">
              <input required placeholder="Job Code (JOB-ENG-101)" value={form.jobCode} onChange={(e) => setForm({ ...form, jobCode: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input required placeholder="Job Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <textarea required rows={3} placeholder="Role description and responsibilities" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <input placeholder="Mandatory skills (comma separated)" value={form.mandatorySkills} onChange={(e) => setForm({ ...form, mandatorySkills: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-500">Passing Score %</label>
                <input type="number" min={0} max={100} value={form.overallPassingScore} onChange={(e) => setForm({ ...form, overallPassingScore: Number(e.target.value) })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500">Selection Criteria</label>
                <select value={form.selectionCriteriaId} onChange={(e) => setForm({ ...form, selectionCriteriaId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                  <option value="">None (Default threshold)</option>
                  {criteriaList.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">Create Job</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
