import crypto from 'node:crypto';
import type { AppDatabase } from '../../database/runtime-db.ts';
import { DEFAULT_GRADING_SCALE } from '../../packages/configuration/index.ts';
import {
  CreateDepartmentSchema,
  CreateOrganizationSchema,
  UpdateOrganizationSchema,
} from '../../packages/validation/index.ts';
import {
  appendAuditLog,
  createServiceRouter,
  sendError,
  sendOk,
  writeOutboxEvent,
  type GatewayRequest,
} from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';

export function createOrganizationRouter(db: AppDatabase) {
  const router = createServiceRouter();
  const svc = 'organization-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'organization' });
  });

  router.get('/', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const orgs = ctx.isSuperAdmin
      ? await db.all('SELECT * FROM org_organizations ORDER BY created_at DESC')
      : await db.all(
          `SELECT o.* FROM org_organizations o
           JOIN org_memberships m ON m.organization_id = o.id
           WHERE m.user_id = ? AND m.is_active = 1`,
          ctx.userId,
        );

    const departments = await db.all(
      'SELECT * FROM org_departments WHERE organization_id = ? ORDER BY name ASC',
      ctx.organizationId,
    );

    const settings = await db.get('SELECT * FROM org_settings WHERE organization_id = ?', ctx.organizationId);

    return sendOk(res, req, svc, { organizations: orgs, departments, settings });
  });

  router.post('/', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!ctx.isSuperAdmin && !hasPermission(ctx.permissions, 'platform:manage')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Only Super Admin can create organizations');
    }

    const parsed = CreateOrganizationSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid organization details', parsed.error.flatten());
    }

    const data = parsed.data;
    const existing = await db.get('SELECT id FROM org_organizations WHERE slug = ?', data.slug);
    if (existing) {
      return sendError(res, req, svc, 409, 'DUPLICATE_SLUG', 'Organization slug already exists');
    }

    const id = `org_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const logoText = data.name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('');

    await db.run(
      `INSERT INTO org_organizations (id, name, slug, industry, primary_color, logo_text, timezone, is_active, data_retention_days, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      id,
      data.name,
      data.slug,
      data.industry,
      data.primaryColor,
      logoText || 'ORG',
      data.timezone,
      data.dataRetentionDays,
      now,
      now,
    );

    await db.run(
      `INSERT INTO org_settings (organization_id, grading_scale_json, blind_panel_evaluation, recording_enabled, otp_expiry_minutes, updated_at)
       VALUES (?, ?, 0, 0, 10, ?)`,
      id,
      JSON.stringify(DEFAULT_GRADING_SCALE),
      now,
    );

    // Grant creator membership so they can immediately manage it
    await db.run(
      `INSERT OR IGNORE INTO org_memberships (id, organization_id, user_id, role_code, is_active, created_at)
       VALUES (?, ?, ?, 'ORG_ADMIN', 1, ?)`,
      `mem_${crypto.randomUUID()}`,
      id,
      ctx.userId,
      now,
    );

    await appendAuditLog(db, {
      organizationId: id,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'organization.created',
      resourceType: 'organization',
      resourceId: id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { name: data.name, slug: data.slug },
    });

    await writeOutboxEvent(db, {
      eventName: 'organization.created',
      organizationId: id,
      correlationId: req.correlationId || 'cor_unknown',
      producerService: svc,
      payload: { organizationId: id, name: data.name },
    });

    const created = await db.get('SELECT * FROM org_organizations WHERE id = ?', id);
    return sendOk(res, req, svc, { organization: created }, undefined, 201);
  });

  router.patch('/:id', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const targetId = req.params.id;
    if (!ctx.isSuperAdmin && (targetId !== ctx.organizationId || !hasPermission(ctx.permissions, 'org:write'))) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Unauthorized to modify organization');
    }

    const parsed = UpdateOrganizationSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid organization update', parsed.error.flatten());
    }

    const current = await db.get<Record<string, unknown>>('SELECT * FROM org_organizations WHERE id = ?', targetId);
    if (!current) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Organization not found');

    const d = parsed.data;
    const now = new Date().toISOString();
    await db.run(
      `UPDATE org_organizations SET
        name = COALESCE(?, name),
        industry = COALESCE(?, industry),
        primary_color = COALESCE(?, primary_color),
        timezone = COALESCE(?, timezone),
        is_active = COALESCE(?, is_active),
        data_retention_days = COALESCE(?, data_retention_days),
        updated_at = ?
       WHERE id = ?`,
      d.name ?? null,
      d.industry ?? null,
      d.primaryColor ?? null,
      d.timezone ?? null,
      d.isActive !== undefined ? (d.isActive ? 1 : 0) : null,
      d.dataRetentionDays ?? null,
      now,
      targetId,
    );

    if (d.blindPanelEvaluation !== undefined || d.recordingEnabled !== undefined) {
      await db.run(
        `UPDATE org_settings SET
          blind_panel_evaluation = COALESCE(?, blind_panel_evaluation),
          recording_enabled = COALESCE(?, recording_enabled),
          updated_at = ?
         WHERE organization_id = ?`,
        d.blindPanelEvaluation !== undefined ? (d.blindPanelEvaluation ? 1 : 0) : null,
        d.recordingEnabled !== undefined ? (d.recordingEnabled ? 1 : 0) : null,
        now,
        targetId,
      );
    }

    await appendAuditLog(db, {
      organizationId: targetId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'organization.updated',
      resourceType: 'organization',
      resourceId: targetId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: d as Record<string, unknown>,
    });

    const updated = await db.get('SELECT * FROM org_organizations WHERE id = ?', targetId);
    return sendOk(res, req, svc, { organization: updated });
  });

  router.post('/departments', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'org:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing org:write permission');
    }
    const parsed = CreateDepartmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid department payload', parsed.error.flatten());
    }
    const id = `dept_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO org_departments (id, organization_id, name, code, head_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      ctx.organizationId,
      parsed.data.name,
      parsed.data.code.toUpperCase(),
      parsed.data.headUserId || null,
      now,
    );

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'department.created',
      resourceType: 'department',
      resourceId: id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { name: parsed.data.name },
    });

    return sendOk(res, req, svc, { department: await db.get('SELECT * FROM org_departments WHERE id = ?', id) }, undefined, 201);
  });

  router.patch('/departments/:id', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'org:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing org:write permission');
    }
    const { name, code } = req.body as { name?: string; code?: string };
    await db.run(
      `UPDATE org_departments SET
        name = COALESCE(?, name),
        code = COALESCE(?, code)
       WHERE id = ? AND organization_id = ?`,
      name?.trim() || null,
      code?.trim().toUpperCase() || null,
      req.params.id,
      ctx.organizationId,
    );

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'department.updated',
      resourceType: 'department',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
    });

    return sendOk(res, req, svc, { department: await db.get('SELECT * FROM org_departments WHERE id = ?', req.params.id) });
  });

  router.delete('/departments/:id', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'org:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing org:write permission');
    }
    await db.run('DELETE FROM org_departments WHERE id = ? AND organization_id = ?', req.params.id, ctx.organizationId);
    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'department.deleted',
      resourceType: 'department',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
    });
    return sendOk(res, req, svc, { deleted: true, id: req.params.id });
  });

  router.put('/settings/grading-scale', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'org:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing org:write permission');
    }
    const { gradingScale } = req.body as { gradingScale?: unknown[] };
    if (!Array.isArray(gradingScale) || gradingScale.length === 0) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'gradingScale array is required');
    }
    const now = new Date().toISOString();
    await db.run(
      'UPDATE org_settings SET grading_scale_json = ?, updated_at = ? WHERE organization_id = ?',
      JSON.stringify(gradingScale),
      now,
      ctx.organizationId,
    );
    return sendOk(res, req, svc, { updatedAt: now });
  });

  return router;
}
