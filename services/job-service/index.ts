import crypto from 'node:crypto';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { CreateJobProfileSchema } from '../../packages/validation/index.ts';
import { appendAuditLog, sendError, sendOk, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';

export function createJobRouter(db: DatabaseSync) {
  const router = express.Router();
  const svc = 'job-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'job' });
  });

  router.get('/', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'job:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing job:read permission');
    }

    const jobs = db
      .prepare(
        `SELECT j.*, d.name as department_name, sc.name as criteria_name
         FROM job_profiles j
         LEFT JOIN org_departments d ON d.id = j.department_id
         LEFT JOIN eval_selection_criteria sc ON sc.id = j.selection_criteria_id
         WHERE j.organization_id = ?
         ORDER BY j.created_at DESC`,
      )
      .all(ctx.organizationId);

    return sendOk(res, req, svc, { jobs });
  });

  router.post('/', (req: GatewayRequest, res) => {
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

    db.prepare(`
      INSERT INTO job_profiles (
        id, organization_id, job_code, title, department_id, description, required_experience_years,
        mandatory_skills_json, optional_skills_json, required_technologies_json, interview_rounds_json,
        overall_passing_score, selection_criteria_id, is_template, status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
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

    const insSkill = db.prepare(`
      INSERT INTO job_skills (id, organization_id, job_id, skill_name, is_mandatory, min_score)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const s of d.mandatorySkills) {
      insSkill.run(`jsk_${crypto.randomUUID().slice(0, 8)}`, ctx.organizationId, id, s, 1, d.overallPassingScore);
    }
    for (const s of d.optionalSkills) {
      insSkill.run(`jsk_${crypto.randomUUID().slice(0, 8)}`, ctx.organizationId, id, s, 0, 50);
    }

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'job_profile.created',
      resourceType: 'job_profile',
      resourceId: id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { jobCode: d.jobCode, title: d.title },
    });

    return sendOk(res, req, svc, { job: db.prepare('SELECT * FROM job_profiles WHERE id = ?').get(id) }, undefined, 201);
  });

  return router;
}
