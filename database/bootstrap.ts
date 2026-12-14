import { ROLE_PERMISSION_DEFAULTS } from '../packages/configuration/index.ts';
import { RoleCode } from '../packages/shared-types/index.ts';
import type { AppDatabase } from './runtime-db.ts';

/**
 * Ensures ONLY system-level RBAC permission definitions and system role mappings exist.
 * Does NOT seed any fake organizations, users, candidates, jobs, questions, or interviews.
 */
export async function ensureSystemRbacInitialized(db: AppDatabase): Promise<void> {
  const now = new Date().toISOString();
  const allPerms = Array.from(new Set(Object.values(ROLE_PERMISSION_DEFAULTS).flat()));

  for (const p of allPerms) {
    await db.run(
      `INSERT OR IGNORE INTO authz_permissions (code, category, description) VALUES (?, ?, ?)`,
      p,
      p.split(':')[0],
      `Permission to ${p.replace(':', ' ')}`,
    );
  }

  const roleDefs: Array<{ id: string; code: RoleCode; name: string; desc: string }> = [
    { id: 'role_super_admin', code: RoleCode.SUPER_ADMIN, name: 'Super Admin', desc: 'Global platform administrator' },
    { id: 'role_org_admin', code: RoleCode.ORG_ADMIN, name: 'Organization Admin', desc: 'Full tenant administration' },
    { id: 'role_hr', code: RoleCode.HR_RECRUITER, name: 'HR / Recruiter', desc: 'Candidate & scheduling operations' },
    { id: 'role_hm', code: RoleCode.HIRING_MANAGER, name: 'Hiring Manager', desc: 'Criteria & final hiring decisions' },
    { id: 'role_interviewer', code: RoleCode.INTERVIEWER, name: 'Interviewer', desc: 'Conducts live interviews & grading' },
    { id: 'role_candidate', code: RoleCode.CANDIDATE, name: 'Candidate', desc: 'Joins live interview rooms' },
    { id: 'role_auditor', code: RoleCode.AUDITOR, name: 'Auditor', desc: 'Read-only compliance & audit review' },
  ];

  for (const r of roleDefs) {
    await db.run(
      `INSERT OR IGNORE INTO authz_roles (id, organization_id, code, name, description, is_system, created_at)
       VALUES (?, NULL, ?, ?, ?, 1, ?)`,
      r.id,
      r.code,
      r.name,
      r.desc,
      now,
    );
    for (const perm of ROLE_PERMISSION_DEFAULTS[r.code]) {
      await db.run(
        `INSERT OR IGNORE INTO authz_role_permissions (role_id, permission_code) VALUES (?, ?)`,
        r.id,
        perm,
      );
    }
  }
}
