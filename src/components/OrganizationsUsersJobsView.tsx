import { useEffect, useState } from 'react';
import { Plus, Building2, UserPlus, Briefcase, Shield, Pencil, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser } from '../types/app';

interface ToastFn {
  (type: 'success' | 'error' | 'info', title: string, message?: string): void;
}

export function OrganizationsView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [orgs, setOrgs] = useState<Array<Record<string, unknown>>>([]);
  const [departments, setDepartments] = useState<Array<Record<string, unknown>>>([]);
  const [orgSettings, setOrgSettings] = useState<Record<string, unknown> | null>(null);

  const [showOrgModal, setShowOrgModal] = useState(false);
  const [editingOrgId, setEditingOrgId] = useState<string | null>(null);
  const [orgForm, setOrgForm] = useState({
    name: '',
    slug: '',
    industry: 'Technology',
    primaryColor: '#1D4ED8',
    timezone: 'UTC',
    dataRetentionDays: 365,
    blindPanelEvaluation: false,
    recordingEnabled: false,
  });

  const [showDeptModal, setShowDeptModal] = useState(false);
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [deptForm, setDeptForm] = useState({ name: '', code: '' });
  const [confirmDeleteDeptId, setConfirmDeleteDeptId] = useState<string | null>(null);

  const load = () => {
    apiFetch<{
      organizations: Array<Record<string, unknown>>;
      departments: Array<Record<string, unknown>>;
      settings: Record<string, unknown> | null;
    }>('/api/v1/organizations')
      .then((r) => {
        setOrgs(r.data.organizations);
        setDepartments(r.data.departments);
        setOrgSettings(r.data.settings || null);
      })
      .catch((err) => toast('error', 'Failed to load organizations', err.message));
  };

  useEffect(() => {
    load();
  }, [user.organizationId]);

  function openCreateOrg() {
    setEditingOrgId(null);
    setOrgForm({
      name: '',
      slug: '',
      industry: 'Technology',
      primaryColor: '#1D4ED8',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      dataRetentionDays: 365,
      blindPanelEvaluation: false,
      recordingEnabled: false,
    });
    setShowOrgModal(true);
  }

  function openEditOrg(o: Record<string, unknown>) {
    setEditingOrgId(String(o.id));
    setOrgForm({
      name: String(o.name || ''),
      slug: String(o.slug || ''),
      industry: String(o.industry || 'Technology'),
      primaryColor: String(o.primary_color || '#1D4ED8'),
      timezone: String(o.timezone || 'UTC'),
      dataRetentionDays: Number(o.data_retention_days || 365),
      blindPanelEvaluation: String(o.id) === user.organizationId ? Boolean(orgSettings?.blind_panel_evaluation) : false,
      recordingEnabled: String(o.id) === user.organizationId ? Boolean(orgSettings?.recording_enabled) : false,
    });
    setShowOrgModal(true);
  }

  async function handleSaveOrg(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingOrgId) {
        await apiFetch(`/api/v1/organizations/${editingOrgId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: orgForm.name,
            industry: orgForm.industry,
            primaryColor: orgForm.primaryColor,
            timezone: orgForm.timezone,
            dataRetentionDays: Number(orgForm.dataRetentionDays),
            blindPanelEvaluation: orgForm.blindPanelEvaluation,
            recordingEnabled: orgForm.recordingEnabled,
          }),
        });
        toast('success', 'Organization updated', orgForm.name);
      } else {
        await apiFetch('/api/v1/organizations', {
          method: 'POST',
          body: JSON.stringify({
            name: orgForm.name,
            slug: orgForm.slug,
            industry: orgForm.industry,
            primaryColor: orgForm.primaryColor,
            timezone: orgForm.timezone,
            dataRetentionDays: Number(orgForm.dataRetentionDays),
          }),
        });
        toast('success', 'Organization created', orgForm.name);
      }
      setShowOrgModal(false);
      load();
    } catch (err) {
      toast('error', editingOrgId ? 'Could not update organization' : 'Could not create organization', err instanceof Error ? err.message : undefined);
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

  function openCreateDept() {
    setEditingDeptId(null);
    setDeptForm({ name: '', code: '' });
    setShowDeptModal(true);
  }

  function openEditDept(d: Record<string, unknown>) {
    setEditingDeptId(String(d.id));
    setDeptForm({ name: String(d.name || ''), code: String(d.code || '') });
    setShowDeptModal(true);
  }

  async function handleSaveDept(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingDeptId) {
        await apiFetch(`/api/v1/organizations/departments/${editingDeptId}`, {
          method: 'PATCH',
          body: JSON.stringify(deptForm),
        });
        toast('success', 'Department updated', deptForm.name);
      } else {
        await apiFetch('/api/v1/organizations/departments', { method: 'POST', body: JSON.stringify(deptForm) });
        toast('success', 'Department added', deptForm.name);
      }
      setShowDeptModal(false);
      setDeptForm({ name: '', code: '' });
      load();
    } catch (err) {
      toast('error', 'Failed to save department', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleDeleteDept(id: string) {
    try {
      await apiFetch(`/api/v1/organizations/departments/${id}`, { method: 'DELETE' });
      toast('success', 'Department deleted');
      setConfirmDeleteDeptId(null);
      load();
    } catch (err) {
      toast('error', 'Failed to delete department', err instanceof Error ? err.message : undefined);
    }
  }

  const canWriteOrg = user.isSuperAdmin || user.permissions.includes('org:write');

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Organizations &amp; Departments</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Multi-tenant isolation, corporate branding, retention policy, and departments
          </p>
        </div>
        <div className="flex items-center gap-3">
          {canWriteOrg && (
            <button
              onClick={openCreateDept}
              className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Department
            </button>
          )}
          {user.isSuperAdmin && (
            <button
              onClick={openCreateOrg}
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
                      className="w-6 h-6 rounded text-white text-xs font-bold flex items-center justify-center shrink-0"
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
                  <td className="py-3.5 px-6 text-right space-x-3 whitespace-nowrap">
                    {(user.isSuperAdmin || (String(o.id) === user.organizationId && canWriteOrg)) && (
                      <button
                        onClick={() => openEditOrg(o)}
                        className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                    )}
                    {user.isSuperAdmin && String(o.id) !== user.organizationId && (
                      <button
                        onClick={() => toggleOrgActive(String(o.id), Number(o.is_active))}
                        className="text-xs font-semibold text-slate-700 dark:text-slate-300 hover:underline cursor-pointer"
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
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Departments in {user.organizationName}
          </h2>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {departments.length === 0 ? (
            <div className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No departments created yet. Add a department to organize jobs and team members.
            </div>
          ) : (
            departments.map((d) => {
              const id = String(d.id);
              const confirming = confirmDeleteDeptId === id;
              return (
                <div key={id} className="px-6 py-3.5 flex items-center justify-between gap-4 text-sm">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{String(d.name)}</span>
                    <span className="ml-2 font-mono text-xs text-slate-500 dark:text-slate-400">· {String(d.code)}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums hidden sm:inline">
                      Created {new Date(String(d.created_at)).toLocaleDateString()}
                    </span>
                    {canWriteOrg && (
                      <>
                        <button
                          onClick={() => openEditDept(d)}
                          className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                        {confirming ? (
                          <span className="inline-flex items-center gap-1.5 text-xs">
                            <button onClick={() => handleDeleteDept(id)} className="font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer">
                              Confirm
                            </button>
                            <button onClick={() => setConfirmDeleteDeptId(null)} className="text-slate-500 hover:underline cursor-pointer">
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            onClick={() => setConfirmDeleteDeptId(id)}
                            className="text-xs font-semibold text-red-700 dark:text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {showOrgModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveOrg} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-md space-y-4">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {editingOrgId ? 'Edit Organization' : 'Create Tenant Organization'}
            </h3>
            <div>
              <label className="text-xs font-semibold text-slate-500">Organization Name</label>
              <input required placeholder="Organization Name" value={orgForm.name} onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            {!editingOrgId && (
              <div>
                <label className="text-xs font-semibold text-slate-500">Slug Identifier</label>
                <input required placeholder="slug-identifier" value={orgForm.slug} onChange={(e) => setOrgForm({ ...orgForm, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} className="mt-1 w-full px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-500">Industry</label>
                <input required value={orgForm.industry} onChange={(e) => setOrgForm({ ...orgForm, industry: e.target.value })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500">Timezone</label>
                <input required value={orgForm.timezone} onChange={(e) => setOrgForm({ ...orgForm, timezone: e.target.value })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-500">Brand Color</label>
                <input type="color" value={orgForm.primaryColor} onChange={(e) => setOrgForm({ ...orgForm, primaryColor: e.target.value })} className="mt-1 w-full h-9 p-1 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500">Data Retention (Days)</label>
                <input type="number" min={30} max={3650} value={orgForm.dataRetentionDays} onChange={(e) => setOrgForm({ ...orgForm, dataRetentionDays: Number(e.target.value) })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
            </div>
            {editingOrgId && (
              <div className="space-y-2 text-xs pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={orgForm.blindPanelEvaluation} onChange={(e) => setOrgForm({ ...orgForm, blindPanelEvaluation: e.target.checked })} />
                  <span>Enable blind panel evaluation by default</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={orgForm.recordingEnabled} onChange={(e) => setOrgForm({ ...orgForm, recordingEnabled: e.target.checked })} />
                  <span>Allow opt-in session recording</span>
                </label>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowOrgModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">
                {editingOrgId ? 'Save Changes' : 'Create'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showDeptModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveDept} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-md space-y-4">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {editingDeptId ? 'Edit Department' : 'Add Department'}
            </h3>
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
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [permissions, setPermissions] = useState<Array<{ code: string; category: string; description: string }>>([]);

  const [showMemberModal, setShowMemberModal] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [memberForm, setMemberForm] = useState({
    email: '',
    fullName: '',
    roleCode: 'INTERVIEWER',
    departmentId: '',
    title: '',
    isActive: true,
  });
  const [confirmRemoveUserId, setConfirmRemoveUserId] = useState<string | null>(null);

  const [showRoleModal, setShowRoleModal] = useState(false);
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [roleForm, setRoleForm] = useState<{ name: string; code: string; description: string; permissions: string[] }>({
    name: '',
    code: '',
    description: '',
    permissions: ['question:read', 'interview:read'],
  });
  const [confirmDeleteRoleId, setConfirmDeleteRoleId] = useState<string | null>(null);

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

    apiFetch<{ departments: Array<{ id: string; name: string }> }>('/api/v1/organizations')
      .then((r) => setDepartments(r.data.departments))
      .catch(() => {});
  };

  useEffect(() => {
    load();
  }, [user.organizationId]);

  function openInvite() {
    setEditingUserId(null);
    setMemberForm({ email: '', fullName: '', roleCode: 'INTERVIEWER', departmentId: '', title: '', isActive: true });
    setShowMemberModal(true);
  }

  function openEditMember(u: Record<string, unknown>) {
    setEditingUserId(String(u.id));
    setMemberForm({
      email: String(u.email || ''),
      fullName: String(u.full_name || ''),
      roleCode: String(u.role_code || 'INTERVIEWER'),
      departmentId: String(u.department_id || ''),
      title: String(u.title || ''),
      isActive: Boolean(u.is_active),
    });
    setShowMemberModal(true);
  }

  async function handleSaveMember(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingUserId) {
        await apiFetch(`/api/v1/users/${editingUserId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: memberForm.fullName,
            title: memberForm.title,
            roleCode: memberForm.roleCode,
            departmentId: memberForm.departmentId || null,
            isActive: memberForm.isActive,
          }),
        });
        toast('success', 'Member updated', memberForm.fullName);
      } else {
        await apiFetch('/api/v1/users', {
          method: 'POST',
          body: JSON.stringify({
            email: memberForm.email,
            fullName: memberForm.fullName,
            roleCode: memberForm.roleCode,
            departmentId: memberForm.departmentId || undefined,
            title: memberForm.title,
          }),
        });
        toast('success', 'User invited', `${memberForm.email} assigned ${memberForm.roleCode}`);
      }
      setShowMemberModal(false);
      load();
    } catch (err) {
      toast('error', editingUserId ? 'Update failed' : 'Invite failed', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleRemoveMember(targetId: string) {
    try {
      await apiFetch(`/api/v1/users/${targetId}`, { method: 'DELETE' });
      toast('success', 'Member removed from organization');
      setConfirmRemoveUserId(null);
      load();
    } catch (err) {
      toast('error', 'Remove failed', err instanceof Error ? err.message : undefined);
    }
  }

  function openCreateRole() {
    setEditingRoleId(null);
    setRoleForm({ name: '', code: '', description: '', permissions: ['question:read', 'interview:read'] });
    setShowRoleModal(true);
  }

  function openEditRole(r: Record<string, unknown>) {
    setEditingRoleId(String(r.id));
    setRoleForm({
      name: String(r.name || ''),
      code: String(r.code || ''),
      description: String(r.description || ''),
      permissions: String(r.permissions_csv || '').split(',').filter(Boolean),
    });
    setShowRoleModal(true);
  }

  async function handleSaveRole(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingRoleId) {
        await apiFetch(`/api/v1/users/roles/${editingRoleId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: roleForm.name,
            description: roleForm.description,
            permissions: roleForm.permissions,
          }),
        });
        toast('success', 'Custom role updated', roleForm.name);
      } else {
        await apiFetch('/api/v1/users/roles', { method: 'POST', body: JSON.stringify(roleForm) });
        toast('success', 'Custom role created', roleForm.name);
      }
      setShowRoleModal(false);
      load();
    } catch (err) {
      toast('error', 'Failed to save role', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleDeleteRole(roleId: string) {
    try {
      await apiFetch(`/api/v1/users/roles/${roleId}`, { method: 'DELETE' });
      toast('success', 'Custom role deleted');
      setConfirmDeleteRoleId(null);
      load();
    } catch (err) {
      toast('error', 'Delete role failed', err instanceof Error ? err.message : undefined);
    }
  }

  const canWriteUsers = user.isSuperAdmin || user.permissions.includes('user:write');
  const canWriteRoles = user.isSuperAdmin || user.permissions.includes('role:write');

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
          {canWriteRoles && (
            <button
              onClick={openCreateRole}
              className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5" /> New Custom Role
            </button>
          )}
          {canWriteUsers && (
            <button
              onClick={openInvite}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" /> Invite Member
            </button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-3 px-6">User</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Last Login</th>
                <th className="py-3 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {users.map((u) => {
                const uid = String(u.id);
                const confirming = confirmRemoveUserId === uid;
                return (
                  <tr key={uid}>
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
                    <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {u.last_login_at ? new Date(String(u.last_login_at)).toLocaleDateString() : 'Invited'}
                    </td>
                    <td className="py-3.5 px-6 text-right space-x-3 whitespace-nowrap">
                      {canWriteUsers && (
                        <>
                          <button
                            onClick={() => openEditMember(u)}
                            className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          {uid !== user.userId && (
                            confirming ? (
                              <span className="inline-flex items-center gap-1.5 text-xs">
                                <button onClick={() => handleRemoveMember(uid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer">
                                  Confirm
                                </button>
                                <button onClick={() => setConfirmRemoveUserId(null)} className="text-slate-500 hover:underline cursor-pointer">
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button
                                onClick={() => setConfirmRemoveUserId(uid)}
                                className="text-xs font-semibold text-red-700 dark:text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" /> Remove
                              </button>
                            )
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Configured Roles &amp; Permissions Matrix</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {roles.map((r) => {
            const rid = String(r.id);
            const isSystem = Boolean(r.is_system);
            const confirming = confirmDeleteRoleId === rid;
            return (
              <div key={rid} className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{String(r.name)}</span>
                    <span className="ml-2 text-xs font-mono text-slate-500 dark:text-slate-400">{String(r.code)}</span>
                  </div>
                  {canWriteRoles && !isSystem && (
                    <div className="flex items-center gap-2.5 text-xs">
                      <button onClick={() => openEditRole(r)} className="font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer">
                        Edit
                      </button>
                      {confirming ? (
                        <span className="inline-flex items-center gap-1.5">
                          <button onClick={() => handleDeleteRole(rid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer">Confirm</button>
                          <button onClick={() => setConfirmDeleteRoleId(null)} className="text-slate-500 hover:underline cursor-pointer">Cancel</button>
                        </span>
                      ) : (
                        <button onClick={() => setConfirmDeleteRoleId(rid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer">
                          Delete
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {Boolean(r.description) && <p className="text-xs text-slate-500 dark:text-slate-400">{String(r.description)}</p>}
                <div className="text-xs text-slate-600 dark:text-slate-300 font-mono leading-relaxed">
                  {String(r.permissions_csv || '').split(',').filter(Boolean).join(' · ')}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {showMemberModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveMember} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-md space-y-4">
            <h3 className="text-lg font-bold">{editingUserId ? 'Edit Organization Member' : 'Invite Organization Member'}</h3>
            <input required placeholder="Full Name" value={memberForm.fullName} onChange={(e) => setMemberForm({ ...memberForm, fullName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <input required type="email" disabled={Boolean(editingUserId)} placeholder="Email Address" value={memberForm.email} onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 disabled:opacity-60" />
            <input placeholder="Job Title" value={memberForm.title} onChange={(e) => setMemberForm({ ...memberForm, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="grid grid-cols-2 gap-3">
              <select value={memberForm.roleCode} onChange={(e) => setMemberForm({ ...memberForm, roleCode: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                <option value="ORG_ADMIN">Organization Admin</option>
                <option value="HR_RECRUITER">HR / Recruiter</option>
                <option value="HIRING_MANAGER">Hiring Manager</option>
                <option value="INTERVIEWER">Interviewer</option>
                <option value="AUDITOR">Auditor</option>
              </select>
              <select value={memberForm.departmentId} onChange={(e) => setMemberForm({ ...memberForm, departmentId: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                <option value="">General (No Dept)</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
            {editingUserId && (
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" checked={memberForm.isActive} onChange={(e) => setMemberForm({ ...memberForm, isActive: e.target.checked })} />
                <span>Membership Active</span>
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowMemberModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">
                {editingUserId ? 'Save Changes' : 'Send Invite'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showRoleModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveRole} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-lg space-y-4 max-h-[85vh] overflow-y-auto">
            <h3 className="text-lg font-bold">{editingRoleId ? 'Edit Custom RBAC Role' : 'Create Custom RBAC Role'}</h3>
            <input required placeholder="Role Display Name" value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <input required disabled={Boolean(editingRoleId)} placeholder="ROLE_CODE" value={roleForm.code} onChange={(e) => setRoleForm({ ...roleForm, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 disabled:opacity-60" />
            <input placeholder="Description" value={roleForm.description} onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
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
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">
                {editingRoleId ? 'Save Role' : 'Create Role'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

interface RoundConfig {
  name: string;
  durationMinutes: number;
  passingScore: number;
  weightage: number;
  mandatory: boolean;
}

export function JobsView({ user, toast }: { user: AuthUser; toast: ToastFn }) {
  const [jobs, setJobs] = useState<Array<Record<string, unknown>>>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [criteriaList, setCriteriaList] = useState<Array<{ id: string; name: string }>>([]);
  const [showModal, setShowModal] = useState(false);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [form, setForm] = useState({
    jobCode: '',
    title: '',
    departmentId: '',
    status: 'Open' as 'Open' | 'Draft' | 'Paused' | 'Closed',
    description: '',
    requiredExperienceYears: 3,
    mandatorySkills: '',
    optionalSkills: '',
    overallPassingScore: 70,
    selectionCriteriaId: '',
    rounds: [
      { name: 'Screening', durationMinutes: 30, passingScore: 65, weightage: 20, mandatory: true },
      { name: 'Technical Round 1', durationMinutes: 60, passingScore: 70, weightage: 80, mandatory: true },
    ] as RoundConfig[],
  });

  const load = () => {
    apiFetch<{ jobs: Array<Record<string, unknown>> }>('/api/v1/jobs')
      .then((r) => setJobs(r.data.jobs))
      .catch((err) => toast('error', 'Failed to load jobs', err.message));
    apiFetch<{ departments: Array<{ id: string; name: string }> }>('/api/v1/organizations')
      .then((r) => setDepartments(r.data.departments))
      .catch(() => {});
    if (user.permissions.includes('criteria:read') || user.isSuperAdmin) {
      apiFetch<{ criteria: Array<{ id: string; name: string }> }>('/api/v1/evaluations/criteria')
        .then((r) => setCriteriaList(r.data.criteria))
        .catch(() => {});
    }
  };

  useEffect(() => {
    load();
  }, [user.organizationId]);

  function openCreate() {
    setEditingJobId(null);
    setForm({
      jobCode: '',
      title: '',
      departmentId: departments[0]?.id || '',
      status: 'Open',
      description: '',
      requiredExperienceYears: 3,
      mandatorySkills: '',
      optionalSkills: '',
      overallPassingScore: 70,
      selectionCriteriaId: criteriaList[0]?.id || '',
      rounds: [
        { name: 'Screening', durationMinutes: 30, passingScore: 65, weightage: 20, mandatory: true },
        { name: 'Technical Round 1', durationMinutes: 60, passingScore: 70, weightage: 80, mandatory: true },
      ],
    });
    setShowModal(true);
  }

  function openEdit(job: Record<string, unknown>) {
    const mand = JSON.parse(String(job.mandatory_skills_json || '[]')) as string[];
    const opt = JSON.parse(String(job.optional_skills_json || '[]')) as string[];
    const rounds = JSON.parse(String(job.interview_rounds_json || '[]')) as RoundConfig[];
    setEditingJobId(String(job.id));
    setForm({
      jobCode: String(job.job_code || ''),
      title: String(job.title || ''),
      departmentId: String(job.department_id || ''),
      status: (String(job.status || 'Open') as 'Open' | 'Draft' | 'Paused' | 'Closed'),
      description: String(job.description || ''),
      requiredExperienceYears: Number(job.required_experience_years || 0),
      mandatorySkills: mand.join(', '),
      optionalSkills: opt.join(', '),
      overallPassingScore: Number(job.overall_passing_score || 70),
      selectionCriteriaId: String(job.selection_criteria_id || ''),
      rounds: rounds.length > 0 ? rounds : [{ name: 'Technical Round 1', durationMinutes: 60, passingScore: 70, weightage: 100, mandatory: true }],
    });
    setShowModal(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      jobCode: form.jobCode,
      title: form.title,
      departmentId: form.departmentId || undefined,
      status: form.status,
      description: form.description,
      requiredExperienceYears: Number(form.requiredExperienceYears),
      mandatorySkills: form.mandatorySkills.split(',').map((s) => s.trim()).filter(Boolean),
      optionalSkills: form.optionalSkills.split(',').map((s) => s.trim()).filter(Boolean),
      overallPassingScore: Number(form.overallPassingScore),
      selectionCriteriaId: form.selectionCriteriaId || undefined,
      interviewRoundsConfig: form.rounds,
    };
    try {
      if (editingJobId) {
        await apiFetch(`/api/v1/jobs/${editingJobId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast('success', 'Job profile updated', form.title);
      } else {
        await apiFetch('/api/v1/jobs', { method: 'POST', body: JSON.stringify(payload) });
        toast('success', 'Job profile created', form.title);
      }
      setShowModal(false);
      load();
    } catch (err) {
      toast('error', editingJobId ? 'Failed to update job profile' : 'Failed to create job profile', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleDelete(id: string) {
    try {
      await apiFetch(`/api/v1/jobs/${id}`, { method: 'DELETE' });
      toast('success', 'Job profile deleted');
      setConfirmDeleteId(null);
      load();
    } catch (err) {
      toast('error', 'Delete failed', err instanceof Error ? err.message : undefined);
    }
  }

  const canWrite = user.isSuperAdmin || user.permissions.includes('job:write');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Job Profiles</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Role specifications, mandatory skills, multi-round blueprints, and passing criteria
          </p>
        </div>
        {canWrite && (
          <button
            onClick={openCreate}
            className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Briefcase className="w-3.5 h-3.5" /> Create Job Profile
          </button>
        )}
      </div>

      {jobs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">No job profiles configured yet in {user.organizationName}.</p>
          {canWrite && (
            <button onClick={openCreate} className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg cursor-pointer">
              Create First Job Profile
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {jobs.map((job) => {
            const jid = String(job.id);
            const mandatory = JSON.parse(String(job.mandatory_skills_json || '[]')) as string[];
            const rounds = JSON.parse(String(job.interview_rounds_json || '[]')) as Array<{ name: string; durationMinutes: number }>;
            const confirming = confirmDeleteId === jid;
            return (
              <div key={jid} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {String(job.job_code)} · {String(job.department_name || 'General')} · {String(job.status)}
                    </div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">{String(job.title)}</h2>
                  </div>
                  <span className="text-sm font-bold text-blue-700 dark:text-blue-400 tabular-nums shrink-0">
                    {String(job.overall_passing_score)}% bar
                  </span>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{String(job.description)}</p>
                <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div><span className="font-semibold text-slate-700 dark:text-slate-200">Mandatory Skills:</span> {mandatory.join(' · ') || 'None specified'}</div>
                  <div><span className="font-semibold text-slate-700 dark:text-slate-200">Rounds:</span> {rounds.map((r) => `${r.name} (${r.durationMinutes}m)`).join(' → ') || 'Standard'}</div>
                  <div><span className="font-semibold text-slate-700 dark:text-slate-200">Criteria:</span> {String(job.criteria_name || 'Standard threshold')}</div>
                </div>
                {canWrite && (
                  <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                    <button onClick={() => openEdit(job)} className="font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                    {confirming ? (
                      <span className="inline-flex items-center gap-2">
                        <button onClick={() => handleDelete(jid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer">Confirm Delete</button>
                        <button onClick={() => setConfirmDeleteId(null)} className="text-slate-500 hover:underline cursor-pointer">Cancel</button>
                      </span>
                    ) : (
                      <button onClick={() => setConfirmDeleteId(jid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <h3 className="text-lg font-bold">{editingJobId ? 'Edit Job Profile' : 'Create Job Profile'}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input required placeholder="Job Code (JOB-ENG-101)" value={form.jobCode} onChange={(e) => setForm({ ...form, jobCode: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input required placeholder="Job Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="sm:col-span-2 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <select value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                <option value="">General Department</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as typeof form.status })} className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                <option value="Open">Open</option>
                <option value="Draft">Draft</option>
                <option value="Paused">Paused</option>
                <option value="Closed">Closed</option>
              </select>
              <input type="number" step="0.5" min={0} placeholder="Exp (yrs)" value={form.requiredExperienceYears} onChange={(e) => setForm({ ...form, requiredExperienceYears: Number(e.target.value) })} className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <textarea required minLength={10} rows={3} placeholder="Role description and responsibilities (min 10 chars)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input placeholder="Mandatory skills (comma separated)" value={form.mandatorySkills} onChange={(e) => setForm({ ...form, mandatorySkills: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input placeholder="Optional skills (comma separated)" value={form.optionalSkills} onChange={(e) => setForm({ ...form, optionalSkills: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-500">Passing Score %</label>
                <input type="number" min={0} max={100} value={form.overallPassingScore} onChange={(e) => setForm({ ...form, overallPassingScore: Number(e.target.value) })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500">Selection Criteria</label>
                <select value={form.selectionCriteriaId} onChange={(e) => setForm({ ...form, selectionCriteriaId: e.target.value })} className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                  <option value="">None (Default threshold)</option>
                  {criteriaList.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>Interview Rounds Configuration</span>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, rounds: [...form.rounds, { name: 'Technical Round', durationMinutes: 60, passingScore: 70, weightage: 50, mandatory: true }] })}
                  className="text-blue-700 dark:text-blue-400 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Round
                </button>
              </div>
              {form.rounds.map((r, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input value={r.name} placeholder="Round Name" onChange={(e) => { const next = [...form.rounds]; next[idx].name = e.target.value; setForm({ ...form, rounds: next }); }} className="col-span-5 px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                  <input type="number" min={15} max={240} value={r.durationMinutes} title="Duration (min)" onChange={(e) => { const next = [...form.rounds]; next[idx].durationMinutes = Number(e.target.value); setForm({ ...form, rounds: next }); }} className="col-span-2 px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                  <input type="number" min={0} max={100} value={r.passingScore} title="Pass %" onChange={(e) => { const next = [...form.rounds]; next[idx].passingScore = Number(e.target.value); setForm({ ...form, rounds: next }); }} className="col-span-2 px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                  <input type="number" min={0} max={100} value={r.weightage} title="Weight %" onChange={(e) => { const next = [...form.rounds]; next[idx].weightage = Number(e.target.value); setForm({ ...form, rounds: next }); }} className="col-span-2 px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
                  <button type="button" onClick={() => setForm({ ...form, rounds: form.rounds.filter((_, i) => i !== idx) })} className="col-span-1 text-slate-400 hover:text-red-600 cursor-pointer">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">
                {editingJobId ? 'Save Changes' : 'Create Job'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
