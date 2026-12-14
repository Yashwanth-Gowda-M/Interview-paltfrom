import crypto from 'node:crypto';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import * as XLSX from 'xlsx';
import {
  BulkImportQuestionsSchema,
  CreateQuestionCollectionSchema,
  CreateQuestionSchema,
  UpdateQuestionSchema,
} from '../../packages/validation/index.ts';
import { appendAuditLog, sendError, sendOk, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';
import { QuestionStatus } from '../../packages/shared-types/index.ts';

function computeQuestionHash(title: string, domain: string, jobRole: string): string {
  return crypto
    .createHash('sha256')
    .update(`${title.trim().toLowerCase()}|${domain.trim().toLowerCase()}|${jobRole.trim().toLowerCase()}`)
    .digest('hex');
}

export function createQuestionBankRouter(db: DatabaseSync) {
  const router = express.Router();
  const svc = 'question-bank-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'question_bank' });
  });

  // Distinct taxonomy facets for cascading multi-level filters
  router.get('/facets', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'question:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing question:read permission');
    }

    const domain = typeof req.query.domain === 'string' ? req.query.domain : '';
    const jobRole = typeof req.query.jobRole === 'string' ? req.query.jobRole : '';
    const module = typeof req.query.module === 'string' ? req.query.module : '';
    const topic = typeof req.query.topic === 'string' ? req.query.topic : '';

    const getDistinct = (col: string, extraWhere = '', params: string[] = []) => {
      const rows = db
        .prepare(
          `SELECT DISTINCT ${col} as val FROM qb_questions WHERE organization_id = ? AND deleted_at IS NULL ${extraWhere} ORDER BY ${col} ASC`,
        )
        .all(ctx.organizationId, ...params) as Array<{ val: string }>;
      return rows.map((r) => r.val).filter(Boolean);
    };

    const domains = getDistinct('domain');
    const jobRoles = getDistinct('job_role', domain ? 'AND domain = ?' : '', domain ? [domain] : []);
    const modules = getDistinct(
      'module',
      `${domain ? 'AND domain = ?' : ''} ${jobRole ? 'AND job_role = ?' : ''}`,
      [...(domain ? [domain] : []), ...(jobRole ? [jobRole] : [])],
    );
    const topics = getDistinct(
      'topic',
      `${module ? 'AND module = ?' : ''}`,
      module ? [module] : [],
    );
    const subtopics = getDistinct(
      'subtopic',
      `${topic ? 'AND topic = ?' : ''}`,
      topic ? [topic] : [],
    );
    const technologies = getDistinct('technology_version');

    return sendOk(res, req, svc, { domains, jobRoles, modules, topics, subtopics, technologies });
  });

  // Server-side paginated & indexed multi-level search
  router.get('/', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'question:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing question:read permission');
    }

    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20)));
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const domain = typeof req.query.domain === 'string' ? req.query.domain.trim() : '';
    const jobRole = typeof req.query.jobRole === 'string' ? req.query.jobRole.trim() : '';
    const module = typeof req.query.module === 'string' ? req.query.module.trim() : '';
    const topic = typeof req.query.topic === 'string' ? req.query.topic.trim() : '';
    const subtopic = typeof req.query.subtopic === 'string' ? req.query.subtopic.trim() : '';
    const difficulty = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim() : '';
    const experienceLevel = typeof req.query.experienceLevel === 'string' ? req.query.experienceLevel.trim() : '';
    const questionType = typeof req.query.questionType === 'string' ? req.query.questionType.trim() : '';
    const priority = typeof req.query.priority === 'string' ? req.query.priority.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().toLowerCase() : '';
    const mandatoryOnly = req.query.mandatory === 'true';
    const favoritesOnly = req.query.favorites === 'true';
    const usageFilter = typeof req.query.usage === 'string' ? req.query.usage : '';

    const conds = ['q.organization_id = ?', 'q.deleted_at IS NULL'];
    const params: (string | number)[] = [ctx.organizationId];

    if (search) {
      conds.push('(LOWER(q.title) LIKE ? OR LOWER(q.description) LIKE ? OR LOWER(q.tags_json) LIKE ? OR LOWER(q.question_code) LIKE ?)');
      params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    }
    if (domain) { conds.push('q.domain = ?'); params.push(domain); }
    if (jobRole) { conds.push('q.job_role = ?'); params.push(jobRole); }
    if (module) { conds.push('q.module = ?'); params.push(module); }
    if (topic) { conds.push('q.topic = ?'); params.push(topic); }
    if (subtopic) { conds.push('q.subtopic = ?'); params.push(subtopic); }
    if (difficulty) { conds.push('q.difficulty = ?'); params.push(difficulty); }
    if (experienceLevel) { conds.push('q.experience_level = ?'); params.push(experienceLevel); }
    if (questionType) { conds.push('q.question_type = ?'); params.push(questionType); }
    if (priority) { conds.push('q.priority = ?'); params.push(priority); }
    if (status) { conds.push('q.status = ?'); params.push(status); }
    if (tag) { conds.push('LOWER(q.tags_json) LIKE ?'); params.push(`%${tag}%`); }
    if (mandatoryOnly) { conds.push('q.is_mandatory = 1'); }
    if (usageFilter === 'unused') { conds.push('q.interview_frequency = 0'); }
    if (usageFilter === 'used') { conds.push('q.interview_frequency > 0'); }
    if (favoritesOnly) {
      conds.push('EXISTS (SELECT 1 FROM qb_question_favorites f WHERE f.question_id = q.id AND f.user_id = ?)');
      params.push(ctx.userId);
    }

    const where = conds.join(' AND ');
    const countRow = db.prepare(`SELECT COUNT(*) as total FROM qb_questions q WHERE ${where}`).get(...params) as { total: number };
    const questions = db
      .prepare(
        `SELECT q.*,
                EXISTS(SELECT 1 FROM qb_question_favorites f WHERE f.question_id = q.id AND f.user_id = ?) as is_favorite
         FROM qb_questions q
         WHERE ${where}
         ORDER BY q.updated_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(ctx.userId, ...params, pageSize, (page - 1) * pageSize);

    return sendOk(res, req, svc, { questions }, {
      page,
      pageSize,
      total: countRow.total,
      totalPages: Math.max(1, Math.ceil(countRow.total / pageSize)),
    });
  });

  router.post('/', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'question:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing question:write permission');
    }

    const parsed = CreateQuestionSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid question payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const hash = computeQuestionHash(d.title, d.domain, d.jobRole);
    const dup = db
      .prepare('SELECT id, question_code FROM qb_questions WHERE organization_id = ? AND content_hash = ? AND deleted_at IS NULL')
      .get(ctx.organizationId, hash) as { id: string; question_code: string } | undefined;

    if (dup) {
      return sendError(res, req, svc, 409, 'DUPLICATE_QUESTION', `Duplicate question detected (${dup.question_code}).`);
    }

    const id = `q_${crypto.randomUUID().slice(0, 8)}`;
    const code = `QB-${d.module.slice(0, 3).toUpperCase()}-${crypto.randomInt(100, 999)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO qb_questions (
        id, organization_id, question_code, title, description, domain, job_role, module, topic, subtopic,
        technology, technology_version, difficulty, experience_level, question_type, expected_answer,
        alternative_answers_json, evaluation_rubric, max_marks, weightage, expected_duration_seconds, priority,
        tags_json, interview_frequency, is_mandatory, is_critical, code_snippet, code_language,
        created_by, approved_by, version, status, content_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `).run(
      id,
      ctx.organizationId,
      code,
      d.title,
      d.description,
      d.domain,
      d.jobRole,
      d.module,
      d.topic,
      d.subtopic,
      d.technology,
      d.technologyVersion,
      d.difficulty,
      d.experienceLevel,
      d.questionType,
      d.expectedAnswer,
      JSON.stringify(d.alternativeAnswers),
      d.evaluationRubric,
      d.maxMarks,
      d.weightage,
      d.expectedDurationSeconds,
      d.priority,
      JSON.stringify(d.tags),
      d.isMandatory ? 1 : 0,
      d.isCritical ? 1 : 0,
      d.codeSnippet || '',
      d.codeLanguage || 'plaintext',
      ctx.userId,
      d.status === QuestionStatus.APPROVED || d.status === QuestionStatus.ACTIVE ? ctx.userId : null,
      d.status,
      hash,
      now,
      now,
    );

    db.prepare(`
      INSERT INTO qb_question_versions (id, organization_id, question_id, version, snapshot_json, changed_by, created_at)
      VALUES (?, ?, ?, 1, ?, ?, ?)
    `).run(`qv_${crypto.randomUUID().slice(0, 8)}`, ctx.organizationId, id, JSON.stringify(d), ctx.userId, now);

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'question.created',
      resourceType: 'question',
      resourceId: id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { questionCode: code, module: d.module },
    });

    return sendOk(res, req, svc, { question: db.prepare('SELECT * FROM qb_questions WHERE id = ?').get(id) }, undefined, 201);
  });

  router.patch('/:id', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'question:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing question:write permission');
    }
    const existing = db
      .prepare('SELECT * FROM qb_questions WHERE id = ? AND organization_id = ? AND deleted_at IS NULL')
      .get(req.params.id, ctx.organizationId) as Record<string, unknown> | undefined;
    if (!existing) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Question not found');

    const parsed = UpdateQuestionSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid question update payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const nextTitle = d.title ?? String(existing.title);
    const nextDomain = d.domain ?? String(existing.domain);
    const nextJobRole = d.jobRole ?? String(existing.job_role);
    const nextHash = computeQuestionHash(nextTitle, nextDomain, nextJobRole);

    if (nextHash !== String(existing.content_hash)) {
      const dup = db
        .prepare('SELECT id, question_code FROM qb_questions WHERE organization_id = ? AND content_hash = ? AND id != ? AND deleted_at IS NULL')
        .get(ctx.organizationId, nextHash, req.params.id) as { id: string; question_code: string } | undefined;
      if (dup) {
        return sendError(res, req, svc, 409, 'DUPLICATE_QUESTION', `Duplicate question detected (${dup.question_code}).`);
      }
    }

    const nextVersion = Number(existing.version || 1) + 1;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE qb_questions SET
        title = COALESCE(?, title),
        description = COALESCE(?, description),
        domain = COALESCE(?, domain),
        job_role = COALESCE(?, job_role),
        module = COALESCE(?, module),
        topic = COALESCE(?, topic),
        subtopic = COALESCE(?, subtopic),
        technology = COALESCE(?, technology),
        technology_version = COALESCE(?, technology_version),
        difficulty = COALESCE(?, difficulty),
        experience_level = COALESCE(?, experience_level),
        question_type = COALESCE(?, question_type),
        expected_answer = COALESCE(?, expected_answer),
        alternative_answers_json = COALESCE(?, alternative_answers_json),
        evaluation_rubric = COALESCE(?, evaluation_rubric),
        max_marks = COALESCE(?, max_marks),
        weightage = COALESCE(?, weightage),
        expected_duration_seconds = COALESCE(?, expected_duration_seconds),
        priority = COALESCE(?, priority),
        tags_json = COALESCE(?, tags_json),
        is_mandatory = COALESCE(?, is_mandatory),
        is_critical = COALESCE(?, is_critical),
        code_snippet = COALESCE(?, code_snippet),
        code_language = COALESCE(?, code_language),
        status = COALESCE(?, status),
        content_hash = ?,
        version = ?,
        updated_at = ?
      WHERE id = ? AND organization_id = ?
    `).run(
      d.title ?? null,
      d.description ?? null,
      d.domain ?? null,
      d.jobRole ?? null,
      d.module ?? null,
      d.topic ?? null,
      d.subtopic ?? null,
      d.technology ?? null,
      d.technologyVersion ?? null,
      d.difficulty ?? null,
      d.experienceLevel ?? null,
      d.questionType ?? null,
      d.expectedAnswer ?? null,
      d.alternativeAnswers !== undefined ? JSON.stringify(d.alternativeAnswers) : null,
      d.evaluationRubric ?? null,
      d.maxMarks ?? null,
      d.weightage ?? null,
      d.expectedDurationSeconds ?? null,
      d.priority ?? null,
      d.tags !== undefined ? JSON.stringify(d.tags) : null,
      d.isMandatory !== undefined ? (d.isMandatory ? 1 : 0) : null,
      d.isCritical !== undefined ? (d.isCritical ? 1 : 0) : null,
      d.codeSnippet ?? null,
      d.codeLanguage ?? null,
      d.status ?? null,
      nextHash,
      nextVersion,
      now,
      req.params.id,
      ctx.organizationId,
    );

    const updated = db.prepare('SELECT * FROM qb_questions WHERE id = ?').get(req.params.id);
    db.prepare(`
      INSERT INTO qb_question_versions (id, organization_id, question_id, version, snapshot_json, changed_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(`qv_${crypto.randomUUID().slice(0, 8)}`, ctx.organizationId, req.params.id, nextVersion, JSON.stringify(updated), ctx.userId, now);

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'question.updated',
      resourceType: 'question',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { version: nextVersion },
    });

    return sendOk(res, req, svc, { question: updated });
  });

  router.delete('/:id', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'question:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing question:write permission');
    }
    const existing = db
      .prepare('SELECT id, question_code FROM qb_questions WHERE id = ? AND organization_id = ? AND deleted_at IS NULL')
      .get(req.params.id, ctx.organizationId) as { id: string; question_code: string } | undefined;
    if (!existing) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Question not found');

    const now = new Date().toISOString();
    db.prepare('UPDATE qb_questions SET deleted_at = ?, updated_at = ? WHERE id = ? AND organization_id = ?').run(
      now,
      now,
      req.params.id,
      ctx.organizationId,
    );
    db.prepare('DELETE FROM qb_question_collection_items WHERE question_id = ?').run(req.params.id);

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'question.soft_deleted',
      resourceType: 'question',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { questionCode: existing.question_code },
    });

    return sendOk(res, req, svc, { deleted: true, id: req.params.id });
  });

  router.post('/:id/favorite', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const existing = db
      .prepare('SELECT 1 FROM qb_question_favorites WHERE user_id = ? AND question_id = ?')
      .get(ctx.userId, req.params.id);
    if (existing) {
      db.prepare('DELETE FROM qb_question_favorites WHERE user_id = ? AND question_id = ?').run(ctx.userId, req.params.id);
      return sendOk(res, req, svc, { favorite: false });
    } else {
      db.prepare('INSERT INTO qb_question_favorites (user_id, question_id, created_at) VALUES (?, ?, ?)').run(
        ctx.userId,
        req.params.id,
        new Date().toISOString(),
      );
      return sendOk(res, req, svc, { favorite: true });
    }
  });

  router.post('/bulk-import', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'question:import')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing question:import permission');
    }

    const parsed = BulkImportQuestionsSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Bulk import validation failed', parsed.error.flatten());
    }

    const { rows, skipDuplicates } = parsed.data;
    const now = new Date().toISOString();
    let inserted = 0;
    let duplicates = 0;
    const errors: Array<{ row: number; message: string }> = [];

    const checkDup = db.prepare('SELECT id FROM qb_questions WHERE organization_id = ? AND content_hash = ? AND deleted_at IS NULL');
    const insQ = db.prepare(`
      INSERT INTO qb_questions (
        id, organization_id, question_code, title, description, domain, job_role, module, topic, subtopic,
        technology, technology_version, difficulty, experience_level, question_type, expected_answer,
        alternative_answers_json, evaluation_rubric, max_marks, weightage, expected_duration_seconds, priority,
        tags_json, interview_frequency, is_mandatory, is_critical, code_snippet, code_language,
        created_by, approved_by, version, status, content_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `);

    db.exec('BEGIN');
    try {
      rows.forEach((d, idx) => {
        const hash = computeQuestionHash(d.title, d.domain, d.jobRole);
        const dup = checkDup.get(ctx.organizationId, hash);
        if (dup) {
          duplicates++;
          if (!skipDuplicates) {
            errors.push({ row: idx + 1, message: `Duplicate title in ${d.domain} / ${d.jobRole}` });
          }
          return;
        }
        const id = `q_${crypto.randomUUID().slice(0, 8)}`;
        const code = `QB-IMP-${crypto.randomInt(1000, 9999)}`;
        insQ.run(
          id,
          ctx.organizationId,
          code,
          d.title,
          d.description,
          d.domain,
          d.jobRole,
          d.module,
          d.topic,
          d.subtopic,
          d.technology,
          d.technologyVersion,
          d.difficulty,
          d.experienceLevel,
          d.questionType,
          d.expectedAnswer,
          JSON.stringify(d.alternativeAnswers),
          d.evaluationRubric,
          d.maxMarks,
          d.weightage,
          d.expectedDurationSeconds,
          d.priority,
          JSON.stringify(d.tags),
          d.isMandatory ? 1 : 0,
          d.isCritical ? 1 : 0,
          d.codeSnippet || '',
          d.codeLanguage || 'plaintext',
          ctx.userId,
          ctx.userId,
          d.status,
          hash,
          now,
          now,
        );
        inserted++;
      });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const importId = `imp_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(`
      INSERT INTO qb_question_imports (id, organization_id, imported_by, file_name, total_rows, inserted_rows, duplicate_rows, failed_rows, errors_json, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Completed', ?)
    `).run(importId, ctx.organizationId, ctx.userId, 'batch-import', rows.length, inserted, duplicates, errors.length, JSON.stringify(errors), now);

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'question.bulk_imported',
      resourceType: 'question_import',
      resourceId: importId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { total: rows.length, inserted, duplicates, failed: errors.length },
    });

    return sendOk(res, req, svc, { importId, total: rows.length, inserted, duplicates, failed: errors.length, errors }, undefined, 201);
  });

  router.get('/export/xlsx', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'question:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing question:read permission');
    }
    const rows = db
      .prepare(
        `SELECT question_code, title, description, domain, job_role, module, topic, subtopic,
                difficulty, question_type, max_marks, expected_duration_seconds, priority, status
         FROM qb_questions WHERE organization_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 5000`,
      )
      .all(ctx.organizationId);

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'QuestionBank');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="talentgrid-question-bank.xlsx"');
    return res.send(buf);
  });

  // Collections
  router.get('/collections', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const collections = db
      .prepare(
        `SELECT c.*, COUNT(ci.question_id) as question_count,
                GROUP_CONCAT(ci.question_id) as question_ids_csv
         FROM qb_question_collections c
         LEFT JOIN qb_question_collection_items ci ON ci.collection_id = c.id
         WHERE c.organization_id = ?
         GROUP BY c.id ORDER BY c.created_at DESC`,
      )
      .all(ctx.organizationId);
    return sendOk(res, req, svc, { collections });
  });

  router.post('/collections', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'question:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing question:write permission');
    }
    const parsed = CreateQuestionCollectionSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid collection payload', parsed.error.flatten());
    }
    const id = `col_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO qb_question_collections (id, organization_id, name, description, job_role, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, ctx.organizationId, parsed.data.name, parsed.data.description || '', parsed.data.jobRole || '', ctx.userId, now);

    const insItem = db.prepare('INSERT OR IGNORE INTO qb_question_collection_items (collection_id, question_id, sort_order) VALUES (?, ?, ?)');
    parsed.data.questionIds.forEach((qid, idx) => insItem.run(id, qid, idx + 1));

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'question_collection.created',
      resourceType: 'question_collection',
      resourceId: id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { name: parsed.data.name, count: parsed.data.questionIds.length },
    });

    return sendOk(res, req, svc, { collectionId: id }, undefined, 201);
  });

  router.patch('/collections/:id', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'question:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing question:write permission');
    }
    const existing = db
      .prepare('SELECT id FROM qb_question_collections WHERE id = ? AND organization_id = ?')
      .get(req.params.id, ctx.organizationId);
    if (!existing) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Question collection not found');

    const parsed = CreateQuestionCollectionSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid collection update payload', parsed.error.flatten());
    }

    const d = parsed.data;
    db.prepare(`
      UPDATE qb_question_collections SET
        name = COALESCE(?, name),
        description = COALESCE(?, description),
        job_role = COALESCE(?, job_role)
      WHERE id = ? AND organization_id = ?
    `).run(d.name ?? null, d.description ?? null, d.jobRole ?? null, req.params.id, ctx.organizationId);

    if (d.questionIds !== undefined) {
      db.prepare('DELETE FROM qb_question_collection_items WHERE collection_id = ?').run(req.params.id);
      const insItem = db.prepare('INSERT OR IGNORE INTO qb_question_collection_items (collection_id, question_id, sort_order) VALUES (?, ?, ?)');
      d.questionIds.forEach((qid, idx) => insItem.run(req.params.id, qid, idx + 1));
    }

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'question_collection.updated',
      resourceType: 'question_collection',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
    });

    return sendOk(res, req, svc, { updated: true, collectionId: req.params.id });
  });

  router.delete('/collections/:id', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'question:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing question:write permission');
    }
    const existing = db
      .prepare('SELECT id, name FROM qb_question_collections WHERE id = ? AND organization_id = ?')
      .get(req.params.id, ctx.organizationId) as { id: string; name: string } | undefined;
    if (!existing) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Question collection not found');

    db.prepare('DELETE FROM qb_question_collection_items WHERE collection_id = ?').run(req.params.id);
    db.prepare('DELETE FROM qb_question_collections WHERE id = ? AND organization_id = ?').run(req.params.id, ctx.organizationId);

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'question_collection.deleted',
      resourceType: 'question_collection',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { name: existing.name },
    });

    return sendOk(res, req, svc, { deleted: true, id: req.params.id });
  });

  return router;
}
