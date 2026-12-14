import crypto from 'node:crypto';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import * as XLSX from 'xlsx';
import { appendAuditLog, sendError, sendOk, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';
import { RoleCode } from '../../packages/shared-types/index.ts';

export function buildComprehensiveScorecard(db: DatabaseSync, organizationId: string, interviewId: string) {
  const org = db.prepare('SELECT id, name, industry, primary_color, logo_text FROM org_organizations WHERE id = ?').get(organizationId);
  const iv = db
    .prepare(
      `SELECT i.*, c.full_name as candidate_name, c.email as candidate_email, c.candidate_code,
              c.current_designation, c.total_experience_years,
              j.title as job_title, j.job_code
       FROM int_interviews i
       JOIN cand_candidates c ON c.id = i.candidate_id
       JOIN job_profiles j ON j.id = i.job_id
       WHERE i.id = ? AND i.organization_id = ?`,
    )
    .get(interviewId, organizationId) as Record<string, unknown> | undefined;

  if (!iv) return null;

  const panel = db
    .prepare(
      `SELECT p.is_lead, p.weightage, u.id as user_id, u.full_name, u.title, sc.recommendation,
              sc.overall_remarks, sc.total_awarded, sc.total_max, sc.overall_percentage, sc.grade, sc.submitted_at
       FROM int_panels p
       JOIN identity_users u ON u.id = p.user_id
       LEFT JOIN asm_interviewer_scorecards sc ON sc.interview_id = p.interview_id AND sc.interviewer_id = p.user_id
       WHERE p.interview_id = ?`,
    )
    .all(interviewId);

  const publishedQuestions = db
    .prepare(
      `SELECT pq.*, e.outcome_type, e.awarded_marks, e.grade as eval_grade, e.comments, e.strengths,
              e.weaknesses, e.improvement_areas, u.full_name as interviewer_name
       FROM qd_published_questions pq
       LEFT JOIN asm_question_evaluations e ON e.published_question_id = pq.id
       LEFT JOIN identity_users u ON u.id = e.interviewer_id
       WHERE pq.interview_id = ?
       ORDER BY pq.sort_order ASC`,
    )
    .all(interviewId) as Array<Record<string, unknown>>;

  const questionsDetailed = publishedQuestions.map((row) => {
    const snap = JSON.parse(String(row.snapshot_json || '{}')) as Record<string, unknown>;
    return {
      publishedQuestionId: row.id,
      title: snap.title,
      module: row.module,
      topic: row.topic,
      difficulty: row.difficulty,
      questionType: row.question_type,
      status: row.status,
      outcomeType: row.outcome_type || 'Awaiting Evaluation',
      maxMarks: row.max_marks,
      awardedMarks: row.awarded_marks ?? 0,
      grade: row.eval_grade || 'N/A',
      comments: row.comments || '',
      strengths: row.strengths || '',
      weaknesses: row.weaknesses || '',
      improvementAreas: row.improvement_areas || '',
      interviewerName: row.interviewer_name || '',
    };
  });

  // Aggregate topic & difficulty performance
  const topicPerf = new Map<string, { awarded: number; max: number }>();
  const diffPerf = new Map<string, { awarded: number; max: number }>();
  for (const q of questionsDetailed) {
    if (q.status === 'Withdrawn') continue;
    const t = topicPerf.get(String(q.topic)) || { awarded: 0, max: 0 };
    t.awarded += Number(q.awardedMarks);
    t.max += Number(q.maxMarks);
    topicPerf.set(String(q.topic), t);

    const d = diffPerf.get(String(q.difficulty)) || { awarded: 0, max: 0 };
    d.awarded += Number(q.awardedMarks);
    d.max += Number(q.maxMarks);
    diffPerf.set(String(q.difficulty), d);
  }

  const evalResult = db
    .prepare('SELECT * FROM eval_interview_results WHERE interview_id = ?')
    .get(interviewId) as Record<string, unknown> | undefined;

  const decision = db
    .prepare('SELECT hd.*, u.full_name as decided_by_name FROM eval_hiring_decisions hd LEFT JOIN identity_users u ON u.id = hd.decided_by WHERE hd.interview_id = ?')
    .get(interviewId);

  return {
    organization: org,
    interview: iv,
    panel,
    questions: questionsDetailed,
    topicPerformance: Array.from(topicPerf.entries()).map(([topic, v]) => ({
      topic,
      awarded: v.awarded,
      max: v.max,
      percentage: v.max > 0 ? Number(((v.awarded / v.max) * 100).toFixed(2)) : 0,
    })),
    difficultyPerformance: Array.from(diffPerf.entries()).map(([difficulty, v]) => ({
      difficulty,
      awarded: v.awarded,
      max: v.max,
      percentage: v.max > 0 ? Number(((v.awarded / v.max) * 100).toFixed(2)) : 0,
    })),
    evaluationResult: evalResult
      ? {
          ...evalResult,
          moduleBreakdown: JSON.parse(String(evalResult.module_breakdown_json || '[]')),
          ruleResults: JSON.parse(String(evalResult.rule_results_json || '[]')),
          coverage: JSON.parse(String(evalResult.coverage_json || '{}')),
        }
      : null,
    hiringDecision: decision || null,
  };
}

export function createReportingRouter(db: DatabaseSync) {
  const router = express.Router();
  const svc = 'reporting-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'reporting' });
  });

  router.get('/scorecards', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE || !hasPermission(ctx.permissions, 'scorecard:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing scorecard:read permission');
    }

    const list = db
      .prepare(
        `SELECT i.id as interview_id, i.interview_code, i.title, i.round_name, i.scheduled_at_utc, i.status,
                c.full_name as candidate_name, j.title as job_title,
                er.eligibility_status, er.overall_percentage, er.weighted_percentage, er.grade,
                hd.decision
         FROM int_interviews i
         JOIN cand_candidates c ON c.id = i.candidate_id
         JOIN job_profiles j ON j.id = i.job_id
         LEFT JOIN eval_interview_results er ON er.interview_id = i.id
         LEFT JOIN eval_hiring_decisions hd ON hd.interview_id = i.id
         WHERE i.organization_id = ?
         ORDER BY i.scheduled_at_utc DESC`,
      )
      .all(ctx.organizationId);

    return sendOk(res, req, svc, { scorecards: list });
  });

  router.get('/scorecards/:interviewId', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE || !hasPermission(ctx.permissions, 'scorecard:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Unauthorized scorecard access');
    }

    const scorecard = buildComprehensiveScorecard(db, ctx.organizationId, req.params.interviewId);
    if (!scorecard) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Scorecard not found');

    return sendOk(res, req, svc, { scorecard });
  });

  router.get('/scorecards/:interviewId/export/:format', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE || !hasPermission(ctx.permissions, 'report:export')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing report:export permission');
    }

    const format = String(req.params.format).toLowerCase();
    const scorecard = buildComprehensiveScorecard(db, ctx.organizationId, req.params.interviewId);
    if (!scorecard) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Scorecard not found');

    const now = new Date().toISOString();
    const repId = `rep_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(`
      INSERT INTO rep_generated_reports (id, organization_id, interview_id, report_type, format, generated_by, created_at)
      VALUES (?, ?, ?, 'interview_scorecard', ?, ?, ?)
    `).run(repId, ctx.organizationId, req.params.interviewId, format, ctx.userId, now);

    db.prepare(`
      INSERT INTO rep_access_logs (id, organization_id, report_id, actor_id, action, created_at)
      VALUES (?, ?, ?, ?, 'download', ?)
    `).run(`ral_${crypto.randomUUID().slice(0, 8)}`, ctx.organizationId, repId, ctx.userId, now);

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'report.exported',
      resourceType: 'scorecard_report',
      resourceId: req.params.interviewId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { format },
    });

    if (format === 'json') {
      res.setHeader('Content-Disposition', `attachment; filename="scorecard-${req.params.interviewId}.json"`);
      return res.json(scorecard);
    }

    if (format === 'csv') {
      const headers = ['Question', 'Module', 'Topic', 'Difficulty', 'Outcome', 'Awarded', 'Max', 'Grade', 'Comments'];
      const lines = [
        headers.join(','),
        ...scorecard.questions.map((q) =>
          [
            `"${String(q.title || '').replace(/"/g, '""')}"`,
            q.module,
            q.topic,
            q.difficulty,
            q.outcomeType,
            q.awardedMarks,
            q.maxMarks,
            q.grade,
            `"${String(q.comments || '').replace(/"/g, '""')}"`,
          ].join(','),
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="scorecard-${req.params.interviewId}.csv"`);
      return res.send(lines.join('\n'));
    }

    if (format === 'xlsx') {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(scorecard.questions), 'Questions');
      if (scorecard.evaluationResult) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(scorecard.evaluationResult.moduleBreakdown), 'Modules');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(scorecard.evaluationResult.ruleResults), 'SelectionRules');
      }
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="scorecard-${req.params.interviewId}.xlsx"`);
      return res.send(buf);
    }

    return sendError(res, req, svc, 400, 'UNSUPPORTED_FORMAT', 'Supported export formats: json, csv, xlsx');
  });

  return router;
}
