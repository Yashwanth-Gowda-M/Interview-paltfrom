import type { DatabaseSync } from 'node:sqlite';
import { ROLE_PERMISSION_DEFAULTS } from '../packages/configuration/index.ts';
import { RoleCode } from '../packages/shared-types/index.ts';

/**
 * Ensures ONLY system-level RBAC permission definitions and system role mappings exist.
 * Does NOT seed any fake organizations, users, candidates, jobs, questions, or interviews.
 */
export function ensureSystemRbacInitialized(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const allPerms = Array.from(new Set(Object.values(ROLE_PERMISSION_DEFAULTS).flat()));

  const insertPerm = db.prepare(
    `INSERT OR IGNORE INTO authz_permissions (code, category, description) VALUES (?, ?, ?)`,
  );
  for (const p of allPerms) {
    insertPerm.run(p, p.split(':')[0], `Permission to ${p.replace(':', ' ')}`);
  }

  const insertRole = db.prepare(`
    INSERT OR IGNORE INTO authz_roles (id, organization_id, code, name, description, is_system, created_at)
    VALUES (?, NULL, ?, ?, ?, 1, ?)
  `);
  const insertRolePerm = db.prepare(
    `INSERT OR IGNORE INTO authz_role_permissions (role_id, permission_code) VALUES (?, ?)`,
  );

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
    insertRole.run(r.id, r.code, r.name, r.desc, now);
    for (const perm of ROLE_PERMISSION_DEFAULTS[r.code]) {
      insertRolePerm.run(r.id, perm);
    }
  }
}
