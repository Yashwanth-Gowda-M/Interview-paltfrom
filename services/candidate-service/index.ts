import crypto from 'node:crypto';
import type { AppDatabase } from '../../database/runtime-db.ts';
import { CreateCandidateSchema, UpdateCandidateSchema } from '../../packages/validation/index.ts';
import {
  appendAuditLog,
  createServiceRouter,
  sendError,
  sendOk,
  writeOutboxEvent,
  type GatewayRequest,
} from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';

export function createCandidateRouter(db: AppDatabase) {
  const router = createServiceRouter();
  const svc = 'candidate-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'candidate' });
  });

  router.get('/', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'candidate:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing candidate:read permission');
    }

    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const jobId = typeof req.query.jobId === 'string' ? req.query.jobId.trim() : '';
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20)));

    const conds = ['c.organization_id = ?', 'c.deleted_at IS NULL'];
    const params: (string | number)[] = [ctx.organizationId];

    if (search) {
      conds.push('(LOWER(c.full_name) LIKE ? OR LOWER(c.email) LIKE ? OR LOWER(c.skills_json) LIKE ?)');
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    if (status) {
      conds.push('c.final_hiring_status = ?');
      params.push(status);
    }
    if (jobId) {
      conds.push('c.applied_job_id = ?');
      params.push(jobId);
    }

    const where = conds.join(' AND ');
    const countRow = await db.get<{ total: number }>(`SELECT COUNT(*) as total FROM cand_candidates c WHERE ${where}`, ...params);
    const total = Number(countRow?.total ?? 0);
    const rows = await db.all<Record<string, unknown>>(
      `SELECT c.*, j.title as job_title
       FROM cand_candidates c
       LEFT JOIN job_profiles j ON j.id = c.applied_job_id
       WHERE ${where}
       ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
      ...params,
      pageSize,
      (page - 1) * pageSize,
    );

    const canViewPii = hasPermission(ctx.permissions, 'candidate:pii');
    const sanitized = rows.map((r) => ({
      ...r,
      email: canViewPii ? r.email : '[RESTRICTED]',
      phone: canViewPii ? r.phone : '[RESTRICTED]',
    }));

    return sendOk(res, req, svc, { candidates: sanitized }, {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    });
  });

  router.post('/', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'candidate:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing candidate:write permission');
    }

    const parsed = CreateCandidateSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid candidate payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const dup = await db.get(
      'SELECT id FROM cand_candidates WHERE organization_id = ? AND email = ? AND deleted_at IS NULL',
      ctx.organizationId,
      d.email,
    );
    if (dup) {
      return sendError(res, req, svc, 409, 'DUPLICATE_CANDIDATE', 'A candidate with this email already exists in your organization.');
    }

    const id = `cand_${crypto.randomUUID().slice(0, 8)}`;
    const code = `CAN-${new Date().getFullYear()}-${crypto.randomInt(100, 999)}`;
    const now = new Date().toISOString();

    await db.run(
      `INSERT INTO cand_candidates (
        id, organization_id, candidate_code, full_name, email, phone, current_designation,
        total_experience_years, relevant_experience_years, applied_job_id, skills_json,
        resume_summary, recruiter_remarks, interview_status, final_hiring_status,
        retention_days, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Applied', 'Decision Pending', ?, ?, ?)`,
      id,
      ctx.organizationId,
      code,
      d.fullName,
      d.email,
      d.phone || '',
      d.currentDesignation || '',
      d.totalExperienceYears,
      d.relevantExperienceYears,
      d.appliedJobId || null,
      JSON.stringify(d.skills),
      d.resumeSummary || '',
      d.recruiterRemarks || '',
      d.retentionDays,
      now,
      now,
    );

    if (d.appliedJobId) {
      await db.run(
        `INSERT INTO cand_applications (id, organization_id, candidate_id, job_id, current_round, status, created_at)
         VALUES (?, ?, ?, ?, 1, 'Active', ?)`,
        `app_${crypto.randomUUID().slice(0, 8)}`,
        ctx.organizationId,
        id,
        d.appliedJobId,
        now,
      );
    }

    // Ensure candidate user record exists so they can sign in with OTP for live interviews
    const candUser = await db.get<{ id: string }>('SELECT id FROM identity_users WHERE email = ?', d.email);
    if (!candUser) {
      const uid = `usr_${crypto.randomUUID().slice(0, 8)}`;
      await db.run(
        `INSERT INTO identity_users (id, email, full_name, title, timezone, is_active, is_super_admin, created_at, updated_at)
         VALUES (?, ?, ?, 'Candidate', 'UTC', 1, 0, ?, ?)`,
        uid,
        d.email,
        d.fullName,
        now,
        now,
      );
      await db.run(
        `INSERT OR IGNORE INTO org_memberships (id, organization_id, user_id, role_code, is_active, created_at)
         VALUES (?, ?, ?, 'CANDIDATE', 1, ?)`,
        `mem_${crypto.randomUUID().slice(0, 8)}`,
        ctx.organizationId,
        uid,
        now,
      );
    }

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'candidate.created',
      resourceType: 'candidate',
      resourceId: id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { candidateCode: code },
    });

    await writeOutboxEvent(db, {
      eventName: 'candidate.created',
      organizationId: ctx.organizationId,
      correlationId: req.correlationId || 'cor_unknown',
      producerService: svc,
      payload: { candidateId: id, candidateCode: code },
    });

    const created = await db.get('SELECT * FROM cand_candidates WHERE id = ?', id);
    return sendOk(res, req, svc, { candidate: created }, undefined, 201);
  });

  router.patch('/:id', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'candidate:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing candidate:write permission');
    }
    const existing = await db.get(
      'SELECT * FROM cand_candidates WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
      req.params.id,
      ctx.organizationId,
    );
    if (!existing) {
      return sendError(res, req, svc, 404, 'NOT_FOUND', 'Candidate not found');
    }

    const parsed = UpdateCandidateSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid candidate update payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    await db.run(
      `UPDATE cand_candidates SET
        full_name = COALESCE(?, full_name),
        email = COALESCE(?, email),
        phone = COALESCE(?, phone),
        current_designation = COALESCE(?, current_designation),
        total_experience_years = COALESCE(?, total_experience_years),
        relevant_experience_years = COALESCE(?, relevant_experience_years),
        applied_job_id = CASE WHEN ? = 1 THEN ? ELSE applied_job_id END,
        skills_json = COALESCE(?, skills_json),
        resume_summary = COALESCE(?, resume_summary),
        recruiter_remarks = COALESCE(?, recruiter_remarks),
        final_hiring_status = COALESCE(?, final_hiring_status),
        retention_days = COALESCE(?, retention_days),
        updated_at = ?
       WHERE id = ? AND organization_id = ?`,
      d.fullName ?? null,
      d.email ?? null,
      d.phone ?? null,
      d.currentDesignation ?? null,
      d.totalExperienceYears ?? null,
      d.relevantExperienceYears ?? null,
      d.appliedJobId !== undefined ? 1 : 0,
      d.appliedJobId || null,
      d.skills ? JSON.stringify(d.skills) : null,
      d.resumeSummary ?? null,
      d.recruiterRemarks ?? null,
      d.finalHiringStatus ?? null,
      d.retentionDays ?? null,
      now,
      req.params.id,
      ctx.organizationId,
    );

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'candidate.updated',
      resourceType: 'candidate',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
    });

    return sendOk(res, req, svc, { candidate: await db.get('SELECT * FROM cand_candidates WHERE id = ?', req.params.id) });
  });

  router.delete('/:id', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'candidate:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing candidate:write permission');
    }
    const existing = await db.get(
      'SELECT id FROM cand_candidates WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
      req.params.id,
      ctx.organizationId,
    );
    if (!existing) {
      return sendError(res, req, svc, 404, 'NOT_FOUND', 'Candidate not found');
    }
    const now = new Date().toISOString();
    await db.run(
      'UPDATE cand_candidates SET deleted_at = ?, updated_at = ? WHERE id = ? AND organization_id = ?',
      now,
      now,
      req.params.id,
      ctx.organizationId,
    );

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'candidate.soft_deleted',
      resourceType: 'candidate',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
    });

    return sendOk(res, req, svc, { deleted: true, id: req.params.id });
  });

  router.get('/export/json', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'candidate:read') || !hasPermission(ctx.permissions, 'candidate:pii')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing candidate export permissions');
    }
    const rows = await db.all(
      'SELECT * FROM cand_candidates WHERE organization_id = ? AND deleted_at IS NULL ORDER BY created_at DESC',
      ctx.organizationId,
    );

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'candidate.data_exported',
      resourceType: 'candidate',
      resourceId: 'bulk',
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { count: rows.length },
    });

    return sendOk(res, req, svc, { candidates: rows });
  });

  return router;
}
