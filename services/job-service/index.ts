import crypto from 'node:crypto';
import type { AppDatabase } from '../../database/runtime-db.ts';
import { CreateJobProfileSchema, UpdateJobProfileSchema } from '../../packages/validation/index.ts';
import { appendAuditLog, createServiceRouter, sendError, sendOk, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';

export function createJobRouter(db: AppDatabase) {
  const router = createServiceRouter();
  const svc = 'job-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'job' });
  });

  router.get('/', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'job:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing job:read permission');
    }

    const jobs = await db.all(
      `SELECT j.*, d.name as department_name, sc.name as criteria_name
       FROM job_profiles j
       LEFT JOIN org_departments d ON d.id = j.department_id
       LEFT JOIN eval_selection_criteria sc ON sc.id = j.selection_criteria_id
       WHERE j.organization_id = ?
       ORDER BY j.created_at DESC`,
      ctx.organizationId,
    );

    return sendOk(res, req, svc, { jobs });
  });

  router.post('/', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'job:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing job:write permission');
    }

    const parsed = CreateJobProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid job profile payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const id = `job_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    await db.run(
      `INSERT INTO job_profiles (
        id, organization_id, job_code, title, department_id, description, required_experience_years,
        mandatory_skills_json, optional_skills_json, required_technologies_json, interview_rounds_json,
        overall_passing_score, selection_criteria_id, is_template, status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      ctx.organizationId,
      d.jobCode,
      d.title,
      d.departmentId || null,
      d.description,
      d.requiredExperienceYears,
      JSON.stringify(d.mandatorySkills),
      JSON.stringify(d.optionalSkills),
      JSON.stringify(d.requiredTechnologies),
      JSON.stringify(d.interviewRoundsConfig),
      d.overallPassingScore,
      d.selectionCriteriaId || null,
      d.isTemplate ? 1 : 0,
      d.status,
      ctx.userId,
      now,
      now,
    );

    for (const s of d.mandatorySkills) {
      await db.run(
        `INSERT INTO job_skills (id, organization_id, job_id, skill_name, is_mandatory, min_score)
         VALUES (?, ?, ?, ?, ?, ?)`,
        `jsk_${crypto.randomUUID().slice(0, 8)}`,
        ctx.organizationId,
        id,
        s,
        1,
        d.overallPassingScore,
      );
    }
    for (const s of d.optionalSkills) {
      await db.run(
        `INSERT INTO job_skills (id, organization_id, job_id, skill_name, is_mandatory, min_score)
         VALUES (?, ?, ?, ?, ?, ?)`,
        `jsk_${crypto.randomUUID().slice(0, 8)}`,
        ctx.organizationId,
        id,
        s,
        0,
        50,
      );
    }

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'job_profile.created',
      resourceType: 'job_profile',
      resourceId: id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { jobCode: d.jobCode, title: d.title },
    });

    return sendOk(res, req, svc, { job: await db.get('SELECT * FROM job_profiles WHERE id = ?', id) }, undefined, 201);
  });

  router.patch('/:id', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'job:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing job:write permission');
    }

    const existing = await db.get<Record<string, unknown>>(
      'SELECT * FROM job_profiles WHERE id = ? AND organization_id = ?',
      req.params.id,
      ctx.organizationId,
    );
    if (!existing) {
      return sendError(res, req, svc, 404, 'NOT_FOUND', 'Job profile not found');
    }

    const parsed = UpdateJobProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid job profile update payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const now = new Date().toISOString();

    await db.run(
      `UPDATE job_profiles SET
        job_code = COALESCE(?, job_code),
        title = COALESCE(?, title),
        department_id = CASE WHEN ? = 1 THEN ? ELSE department_id END,
        description = COALESCE(?, description),
        required_experience_years = COALESCE(?, required_experience_years),
        mandatory_skills_json = COALESCE(?, mandatory_skills_json),
        optional_skills_json = COALESCE(?, optional_skills_json),
        required_technologies_json = COALESCE(?, required_technologies_json),
        interview_rounds_json = COALESCE(?, interview_rounds_json),
        overall_passing_score = COALESCE(?, overall_passing_score),
        selection_criteria_id = CASE WHEN ? = 1 THEN ? ELSE selection_criteria_id END,
        is_template = COALESCE(?, is_template),
        status = COALESCE(?, status),
        updated_at = ?
       WHERE id = ? AND organization_id = ?`,
      d.jobCode ?? null,
      d.title ?? null,
      d.departmentId !== undefined ? 1 : 0,
      d.departmentId || null,
      d.description ?? null,
      d.requiredExperienceYears ?? null,
      d.mandatorySkills !== undefined ? JSON.stringify(d.mandatorySkills) : null,
      d.optionalSkills !== undefined ? JSON.stringify(d.optionalSkills) : null,
      d.requiredTechnologies !== undefined ? JSON.stringify(d.requiredTechnologies) : null,
      d.interviewRoundsConfig !== undefined ? JSON.stringify(d.interviewRoundsConfig) : null,
      d.overallPassingScore ?? null,
      d.selectionCriteriaId !== undefined ? 1 : 0,
      d.selectionCriteriaId || null,
      d.isTemplate !== undefined ? (d.isTemplate ? 1 : 0) : null,
      d.status ?? null,
      now,
      req.params.id,
      ctx.organizationId,
    );

    if (d.mandatorySkills !== undefined || d.optionalSkills !== undefined) {
      await db.run('DELETE FROM job_skills WHERE job_id = ? AND organization_id = ?', req.params.id, ctx.organizationId);
      const mand = d.mandatorySkills ?? (JSON.parse(String(existing.mandatory_skills_json || '[]')) as string[]);
      const opt = d.optionalSkills ?? (JSON.parse(String(existing.optional_skills_json || '[]')) as string[]);
      const passScore = d.overallPassingScore ?? Number(existing.overall_passing_score || 70);
      for (const s of mand) {
        await db.run(
          `INSERT INTO job_skills (id, organization_id, job_id, skill_name, is_mandatory, min_score)
           VALUES (?, ?, ?, ?, ?, ?)`,
          `jsk_${crypto.randomUUID().slice(0, 8)}`,
          ctx.organizationId,
          req.params.id,
          s,
          1,
          passScore,
        );
      }
      for (const s of opt) {
        await db.run(
          `INSERT INTO job_skills (id, organization_id, job_id, skill_name, is_mandatory, min_score)
           VALUES (?, ?, ?, ?, ?, ?)`,
          `jsk_${crypto.randomUUID().slice(0, 8)}`,
          ctx.organizationId,
          req.params.id,
          s,
          0,
          50,
        );
      }
    }

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'job_profile.updated',
      resourceType: 'job_profile',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { title: d.title ?? existing.title, status: d.status ?? existing.status },
    });

    return sendOk(res, req, svc, { job: await db.get('SELECT * FROM job_profiles WHERE id = ?', req.params.id) });
  });

  router.delete('/:id', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'job:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing job:write permission');
    }

    const existing = await db.get<{ id: string; title: string }>(
      'SELECT id, title FROM job_profiles WHERE id = ? AND organization_id = ?',
      req.params.id,
      ctx.organizationId,
    );
    if (!existing) {
      return sendError(res, req, svc, 404, 'NOT_FOUND', 'Job profile not found');
    }

    const activeInterview = await db.get(
      "SELECT id FROM int_interviews WHERE job_id = ? AND organization_id = ? AND status NOT IN ('Cancelled', 'Closed') LIMIT 1",
      req.params.id,
      ctx.organizationId,
    );
    if (activeInterview) {
      return sendError(res, req, svc, 409, 'JOB_IN_USE', 'Cannot delete a job profile with active scheduled interviews. Close or cancel them first.');
    }

    await db.run('DELETE FROM job_skills WHERE job_id = ? AND organization_id = ?', req.params.id, ctx.organizationId);
    await db.run('DELETE FROM job_profiles WHERE id = ? AND organization_id = ?', req.params.id, ctx.organizationId);

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'job_profile.deleted',
      resourceType: 'job_profile',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { title: existing.title },
    });

    return sendOk(res, req, svc, { deleted: true, id: req.params.id });
  });

  return router;
}
