import crypto from 'node:crypto';
import type { AppDatabase } from '../../database/runtime-db.ts';
import { CreateCustomRoleSchema, CreateUserSchema } from '../../packages/validation/index.ts';
import { appendAuditLog, createServiceRouter, sendError, sendOk, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';
import { dispatchTransactionalEmail } from '../notification-service/index.ts';

export function createUserRouter(db: AppDatabase) {
  const router = createServiceRouter();
  const svc = 'user-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'authorization' });
  });

  router.get('/', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'user:read') && !hasPermission(ctx.permissions, 'interview:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing user:read permission');
    }

    const users = await db.all(
      `SELECT u.id, u.email, u.full_name, u.title, u.timezone, u.is_active, u.last_login_at,
              m.role_code, m.department_id, d.name as department_name
       FROM identity_users u
       JOIN org_memberships m ON m.user_id = u.id
       LEFT JOIN org_departments d ON d.id = m.department_id
       WHERE m.organization_id = ?
       ORDER BY u.full_name ASC`,
      ctx.organizationId,
    );

    const roles = await db.all(
      `SELECT r.*, GROUP_CONCAT(rp.permission_code) as permissions_csv
       FROM authz_roles r
       LEFT JOIN authz_role_permissions rp ON rp.role_id = r.id
       WHERE r.organization_id IS NULL OR r.organization_id = ?
       GROUP BY r.id
       ORDER BY r.is_system DESC, r.name ASC`,
      ctx.organizationId,
    );

    const allPermissions = await db.all('SELECT * FROM authz_permissions ORDER BY category ASC, code ASC');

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
    let user = await db.get<{ id: string }>('SELECT id FROM identity_users WHERE email = ?', d.email);

    if (!user) {
      const userId = `usr_${crypto.randomUUID().slice(0, 8)}`;
      await db.run(
        `INSERT INTO identity_users (id, email, full_name, title, timezone, is_active, is_super_admin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
        userId,
        d.email,
        d.fullName,
        d.title || '',
        d.timezone,
        now,
        now,
      );
      user = { id: userId };
    }

    await db.run(
      `INSERT INTO org_memberships (id, organization_id, user_id, department_id, role_code, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(organization_id, user_id) DO UPDATE SET
         role_code = excluded.role_code,
         department_id = excluded.department_id,
         is_active = 1`,
      `mem_${crypto.randomUUID().slice(0, 8)}`,
      ctx.organizationId,
      user.id,
      d.departmentId || null,
      d.roleCode,
      now,
    );

    await dispatchTransactionalEmail(db, {
      organizationId: ctx.organizationId,
      recipientUserId: user.id,
      recipientEmail: d.email,
      eventType: 'ACCOUNT_INVITATION',
      subject: `You have been invited to ${ctx.organizationName} on TalentGrid`,
      bodyText: `Hello ${d.fullName}, your account with role ${d.roleCode} is active. Sign in with email OTP at TalentGrid.`,
      correlationId: req.correlationId || 'cor_unknown',
    });

    await appendAuditLog(db, {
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

  router.patch('/:userId/status', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'user:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing user:write permission');
    }
    const { isActive, roleCode } = req.body as { isActive?: boolean; roleCode?: string };
    if (isActive !== undefined) {
      await db.run(
        'UPDATE org_memberships SET is_active = ? WHERE organization_id = ? AND user_id = ?',
        isActive ? 1 : 0,
        ctx.organizationId,
        req.params.userId,
      );
    }
    if (roleCode) {
      await db.run(
        'UPDATE org_memberships SET role_code = ? WHERE organization_id = ? AND user_id = ?',
        roleCode,
        ctx.organizationId,
        req.params.userId,
      );
    }

    await appendAuditLog(db, {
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

  router.patch('/:userId', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'user:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing user:write permission');
    }
    const { fullName, title, timezone, roleCode, departmentId, isActive } = req.body as {
      fullName?: string;
      title?: string;
      timezone?: string;
      roleCode?: string;
      departmentId?: string | null;
      isActive?: boolean;
    };
    const now = new Date().toISOString();

    const membership = await db.get(
      'SELECT id FROM org_memberships WHERE organization_id = ? AND user_id = ?',
      ctx.organizationId,
      req.params.userId,
    );
    if (!membership) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Member not found in organization');

    if (fullName !== undefined || title !== undefined || timezone !== undefined) {
      await db.run(
        `UPDATE identity_users SET
          full_name = COALESCE(?, full_name),
          title = COALESCE(?, title),
          timezone = COALESCE(?, timezone),
          updated_at = ?
         WHERE id = ?`,
        fullName?.trim() || null,
        title ?? null,
        timezone ?? null,
        now,
        req.params.userId,
      );
    }

    await db.run(
      `UPDATE org_memberships SET
        role_code = COALESCE(?, role_code),
        department_id = CASE WHEN ? = 1 THEN ? ELSE department_id END,
        is_active = COALESCE(?, is_active)
       WHERE organization_id = ? AND user_id = ?`,
      roleCode ?? null,
      departmentId !== undefined ? 1 : 0,
      departmentId || null,
      isActive !== undefined ? (isActive ? 1 : 0) : null,
      ctx.organizationId,
      req.params.userId,
    );

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'user.updated',
      resourceType: 'user',
      resourceId: req.params.userId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { roleCode, isActive },
    });

    return sendOk(res, req, svc, { updated: true });
  });

  router.delete('/:userId', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'user:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing user:write permission');
    }
    if (req.params.userId === ctx.userId) {
      return sendError(res, req, svc, 400, 'SELF_DELETE_BLOCKED', 'You cannot remove your own active membership');
    }
    await db.run(
      'DELETE FROM org_memberships WHERE organization_id = ? AND user_id = ?',
      ctx.organizationId,
      req.params.userId,
    );
    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'user.removed_from_org',
      resourceType: 'user',
      resourceId: req.params.userId,
      correlationId: req.correlationId || 'cor_unknown',
    });
    return sendOk(res, req, svc, { deleted: true, userId: req.params.userId });
  });

  router.post('/roles', async (req: GatewayRequest, res) => {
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
    await db.run(
      `INSERT INTO authz_roles (id, organization_id, code, name, description, is_system, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
      roleId,
      ctx.organizationId,
      parsed.data.code,
      parsed.data.name,
      parsed.data.description || '',
      now,
    );

    for (const perm of parsed.data.permissions) {
      await db.run('INSERT OR IGNORE INTO authz_role_permissions (role_id, permission_code) VALUES (?, ?)', roleId, perm);
    }

    await appendAuditLog(db, {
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

  router.patch('/roles/:roleId', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'role:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing role:write permission');
    }
    const role = await db.get<{ id: string; is_system: number }>(
      'SELECT id, is_system FROM authz_roles WHERE id = ? AND organization_id = ?',
      req.params.roleId,
      ctx.organizationId,
    );
    if (!role) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Custom role not found');
    if (role.is_system) return sendError(res, req, svc, 400, 'SYSTEM_ROLE_IMMUTABLE', 'System roles cannot be deleted');

    const { name, description, permissions } = req.body as {
      name?: string;
      description?: string;
      permissions?: string[];
    };
    await db.run(
      `UPDATE authz_roles SET
        name = COALESCE(?, name),
        description = COALESCE(?, description)
       WHERE id = ?`,
      name ?? null,
      description ?? null,
      role.id,
    );

    if (Array.isArray(permissions)) {
      await db.run('DELETE FROM authz_role_permissions WHERE role_id = ?', role.id);
      for (const perm of permissions) {
        await db.run('INSERT OR IGNORE INTO authz_role_permissions (role_id, permission_code) VALUES (?, ?)', role.id, perm);
      }
    }

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'role.updated',
      resourceType: 'role',
      resourceId: role.id,
      correlationId: req.correlationId || 'cor_unknown',
    });

    return sendOk(res, req, svc, { updated: true, roleId: role.id });
  });

  router.delete('/roles/:roleId', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'role:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing role:write permission');
    }
    const role = await db.get<{ id: string; is_system: number }>(
      'SELECT id, is_system FROM authz_roles WHERE id = ? AND organization_id = ?',
      req.params.roleId,
      ctx.organizationId,
    );
    if (!role) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Custom role not found');
    if (role.is_system) return sendError(res, req, svc, 400, 'SYSTEM_ROLE_IMMUTABLE', 'System roles cannot be deleted');

    await db.run('DELETE FROM authz_role_permissions WHERE role_id = ?', role.id);
    await db.run('DELETE FROM authz_roles WHERE id = ?', role.id);

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'role.deleted',
      resourceType: 'role',
      resourceId: role.id,
      correlationId: req.correlationId || 'cor_unknown',
    });
    return sendOk(res, req, svc, { deleted: true, roleId: role.id });
  });

  return router;
}
