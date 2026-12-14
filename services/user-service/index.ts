import crypto from 'node:crypto';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { CreateCustomRoleSchema, CreateUserSchema } from '../../packages/validation/index.ts';
import { appendAuditLog, sendError, sendOk, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';
import { dispatchTransactionalEmail } from '../notification-service/index.ts';

export function createUserRouter(db: DatabaseSync) {
  const router = express.Router();
  const svc = 'user-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'authorization' });
  });

  router.get('/', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'user:read') && !hasPermission(ctx.permissions, 'interview:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing user:read permission');
    }

    const users = db
      .prepare(
        `SELECT u.id, u.email, u.full_name, u.title, u.timezone, u.is_active, u.last_login_at,
                m.role_code, m.department_id, d.name as department_name
         FROM identity_users u
         JOIN org_memberships m ON m.user_id = u.id
         LEFT JOIN org_departments d ON d.id = m.department_id
         WHERE m.organization_id = ?
         ORDER BY u.full_name ASC`,
      )
      .all(ctx.organizationId);

    const roles = db
      .prepare(
        `SELECT r.*, GROUP_CONCAT(rp.permission_code) as permissions_csv
         FROM authz_roles r
         LEFT JOIN authz_role_permissions rp ON rp.role_id = r.id
         WHERE r.organization_id IS NULL OR r.organization_id = ?
         GROUP BY r.id
         ORDER BY r.is_system DESC, r.name ASC`,
      )
      .all(ctx.organizationId);

    const allPermissions = db.prepare('SELECT * FROM authz_permissions ORDER BY category ASC, code ASC').all();

    return sendOk(res, req, svc, { users, roles, permissions: allPermissions });
  });

  router.post('/', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'user:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing user:write permission');
    }

    const parsed = CreateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid user payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    let user = db.prepare('SELECT id FROM identity_users WHERE email = ?').get(d.email) as { id: string } | undefined;

    if (!user) {
      const userId = `usr_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(`
        INSERT INTO identity_users (id, email, full_name, title, timezone, is_active, is_super_admin, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)
      `).run(userId, d.email, d.fullName, d.title || '', d.timezone, now, now);
      user = { id: userId };
    }

    db.prepare(`
      INSERT INTO org_memberships (id, organization_id, user_id, department_id, role_code, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(organization_id, user_id) DO UPDATE SET
        role_code = excluded.role_code,
        department_id = excluded.department_id,
        is_active = 1
    `).run(`mem_${crypto.randomUUID().slice(0, 8)}`, ctx.organizationId, user.id, d.departmentId || null, d.roleCode, now);

    await dispatchTransactionalEmail(db, {
      organizationId: ctx.organizationId,
      recipientUserId: user.id,
      recipientEmail: d.email,
      eventType: 'ACCOUNT_INVITATION',
      subject: `You have been invited to ${ctx.organizationName} on TalentGrid`,
      bodyText: `Hello ${d.fullName}, your account with role ${d.roleCode} is active. Sign in with email OTP at TalentGrid.`,
      correlationId: req.correlationId || 'cor_unknown',
    });

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'user.invited_or_assigned',
      resourceType: 'user',
      resourceId: user.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { email: d.email, roleCode: d.roleCode },
    });

    return sendOk(res, req, svc, { userId: user.id, email: d.email, roleCode: d.roleCode }, undefined, 201);
  });

  router.patch('/:userId/status', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'user:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing user:write permission');
    }
    const { isActive, roleCode } = req.body as { isActive?: boolean; roleCode?: string };
    if (isActive !== undefined) {
      db.prepare('UPDATE org_memberships SET is_active = ? WHERE organization_id = ? AND user_id = ?').run(
        isActive ? 1 : 0,
        ctx.organizationId,
        req.params.userId,
      );
    }
    if (roleCode) {
      db.prepare('UPDATE org_memberships SET role_code = ? WHERE organization_id = ? AND user_id = ?').run(
        roleCode,
        ctx.organizationId,
        req.params.userId,
      );
    }

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'user.membership_updated',
      resourceType: 'user',
      resourceId: req.params.userId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { isActive, roleCode },
    });

    return sendOk(res, req, svc, { updated: true });
  });

  router.post('/roles', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'role:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing role:write permission');
    }
    const parsed = CreateCustomRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid role payload', parsed.error.flatten());
    }

    const roleId = `role_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO authz_roles (id, organization_id, code, name, description, is_system, created_at)
      VALUES (?, ?, ?, ?, ?, 0, ?)
    `).run(roleId, ctx.organizationId, parsed.data.code, parsed.data.name, parsed.data.description || '', now);

    const insPerm = db.prepare('INSERT OR IGNORE INTO authz_role_permissions (role_id, permission_code) VALUES (?, ?)');
    for (const perm of parsed.data.permissions) {
      insPerm.run(roleId, perm);
    }

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'role.created',
      resourceType: 'role',
      resourceId: roleId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { code: parsed.data.code, permissionsCount: parsed.data.permissions.length },
    });

    return sendOk(res, req, svc, { roleId, code: parsed.data.code }, undefined, 201);
  });

  return router;
}
