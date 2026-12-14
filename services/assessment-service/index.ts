import crypto from 'node:crypto';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  SaveQuestionEvaluationSchema,
  SubmitInterviewerScorecardSchema,
} from '../../packages/validation/index.ts';
import {
  appendAuditLog,
  computeGrade,
  getOrgGradingScale,
  sendError,
  sendOk,
  writeOutboxEvent,
  type GatewayRequest,
} from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';
import { RoleCode } from '../../packages/shared-types/index.ts';

export function createAssessmentRouter(db: DatabaseSync) {
  const router = express.Router();
  const svc = 'assessment-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'assessment' });
  });

  router.get('/:interviewId', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    // Candidates NEVER receive private real-time interviewer scores or notes
    if (ctx.roleCode === RoleCode.CANDIDATE || !hasPermission(ctx.permissions, 'assessment:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Unauthorized to view interviewer assessments');
    }

    const interview = db
      .prepare('SELECT id, blind_evaluation, aggregation_mode FROM int_interviews WHERE id = ? AND organization_id = ?')
      .get(req.params.interviewId, ctx.organizationId) as
      | { id: string; blind_evaluation: number; aggregation_mode: string }
      | undefined;
    if (!interview) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');

    const myScorecard = db
      .prepare('SELECT * FROM asm_interviewer_scorecards WHERE interview_id = ? AND interviewer_id = ?')
      .get(interview.id, ctx.userId) as { is_locked: number } | undefined;

    const isBlindLocked =
      Boolean(interview.blind_evaluation) &&
      ctx.roleCode === RoleCode.INTERVIEWER &&
      !myScorecard?.is_locked;

    const evaluations = db
      .prepare(
        `SELECT e.*, u.full_name as interviewer_name
         FROM asm_question_evaluations e
         JOIN identity_users u ON u.id = e.interviewer_id
         WHERE e.interview_id = ? AND e.organization_id = ?
         ${isBlindLocked ? 'AND e.interviewer_id = ?' : ''}
         ORDER BY e.evaluated_at ASC`,
      )
      .all(...(isBlindLocked ? [interview.id, ctx.organizationId, ctx.userId] : [interview.id, ctx.organizationId]));

    const scorecards = db
      .prepare(
        `SELECT s.*, u.full_name as interviewer_name, u.title as interviewer_title
         FROM asm_interviewer_scorecards s
         JOIN identity_users u ON u.id = s.interviewer_id
         WHERE s.interview_id = ? AND s.organization_id = ?
         ${isBlindLocked ? 'AND s.interviewer_id = ?' : ''}`,
      )
      .all(...(isBlindLocked ? [interview.id, ctx.organizationId, ctx.userId] : [interview.id, ctx.organizationId]));

    const history = db
      .prepare('SELECT * FROM asm_evaluation_history WHERE interview_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(interview.id);

    return sendOk(res, req, svc, {
      blindHidden: isBlindLocked,
      aggregationMode: interview.aggregation_mode,
      evaluations,
      scorecards,
      history,
    });
  });

  router.post('/:interviewId/grade', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE || !hasPermission(ctx.permissions, 'assessment:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing assessment:write permission');
    }

    const parsed = SaveQuestionEvaluationSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid evaluation payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const pq = db
      .prepare('SELECT id, max_marks, status FROM qd_published_questions WHERE id = ? AND interview_id = ? AND organization_id = ?')
      .get(d.publishedQuestionId, req.params.interviewId, ctx.organizationId) as
      | { id: string; max_marks: number; status: string }
      | undefined;

    if (!pq) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Published question not found');

    // Prevent awarded marks from exceeding maximum marks
    if (d.awardedMarks > pq.max_marks) {
      return sendError(
        res,
        req,
        svc,
        400,
        'MARKS_EXCEED_MAX',
        `Awarded marks (${d.awardedMarks}) cannot exceed maximum marks (${pq.max_marks}).`,
      );
    }

    const existing = db
      .prepare('SELECT * FROM asm_question_evaluations WHERE published_question_id = ? AND interviewer_id = ?')
      .get(d.publishedQuestionId, ctx.userId) as
      | { id: string; is_locked: number; awarded_marks: number; outcome_type: string }
      | undefined;

    if (existing?.is_locked) {
      return sendError(res, req, svc, 409, 'EVALUATION_LOCKED', 'This evaluation is locked. Request authorized reopening first.');
    }

    const scale = getOrgGradingScale(db, ctx.organizationId);
    const pct = pq.max_marks > 0 ? (d.awardedMarks / pq.max_marks) * 100 : 0;
    const grade = computeGrade(pct, scale);
    const now = new Date().toISOString();
    const evalId = existing?.id || `ev_${crypto.randomUUID().slice(0, 8)}`;

    db.prepare(`
      INSERT INTO asm_question_evaluations (
        id, organization_id, interview_id, published_question_id, interviewer_id, outcome_type,
        max_marks, awarded_marks, grade, technical_accuracy, conceptual_understanding,
        problem_solving, practical_knowledge, communication, answer_completeness,
        comments, strengths, weaknesses, improvement_areas, is_draft, is_locked, evaluated_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      ON CONFLICT(published_question_id, interviewer_id) DO UPDATE SET
        outcome_type = excluded.outcome_type,
        awarded_marks = excluded.awarded_marks,
        grade = excluded.grade,
        technical_accuracy = excluded.technical_accuracy,
        conceptual_understanding = excluded.conceptual_understanding,
        problem_solving = excluded.problem_solving,
        practical_knowledge = excluded.practical_knowledge,
        communication = excluded.communication,
        answer_completeness = excluded.answer_completeness,
        comments = excluded.comments,
        strengths = excluded.strengths,
        weaknesses = excluded.weaknesses,
        improvement_areas = excluded.improvement_areas,
        is_draft = excluded.is_draft,
        updated_at = excluded.updated_at
    `).run(
      evalId,
      ctx.organizationId,
      req.params.interviewId,
      d.publishedQuestionId,
      ctx.userId,
      d.outcomeType,
      pq.max_marks,
      d.awardedMarks,
      grade,
      d.technicalAccuracy,
      d.conceptualUnderstanding,
      d.problemSolving,
      d.practicalKnowledge,
      d.communication,
      d.answerCompleteness,
      d.comments,
      d.strengths,
      d.weaknesses,
      d.improvementAreas,
      d.isDraft ? 1 : 0,
      now,
      now,
    );

    if (!d.isDraft && d.outcomeType === 'Evaluated') {
      db.prepare("UPDATE qd_published_questions SET status = 'Evaluated' WHERE id = ?").run(d.publishedQuestionId);
    }

    if (existing) {
      db.prepare(`
        INSERT INTO asm_evaluation_history (
          id, organization_id, evaluation_id, interview_id, changed_by,
          previous_marks, new_marks, previous_outcome, new_outcome, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `evh_${crypto.randomUUID().slice(0, 8)}`,
        ctx.organizationId,
        evalId,
        req.params.interviewId,
        ctx.userId,
        existing.awarded_marks,
        d.awardedMarks,
        existing.outcome_type,
        d.outcomeType,
        d.modificationReason || 'Updated evaluation',
        now,
      );
    }

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'assessment.question_graded',
      resourceType: 'question_evaluation',
      resourceId: evalId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { interviewId: req.params.interviewId, awardedMarks: d.awardedMarks, maxMarks: pq.max_marks, outcomeType: d.outcomeType },
    });

    writeOutboxEvent(db, {
      eventName: 'question.evaluated',
      organizationId: ctx.organizationId,
      correlationId: req.correlationId || 'cor_unknown',
      producerService: svc,
      payload: { interviewId: req.params.interviewId, evalId, grade },
    });

    return sendOk(res, req, svc, { evaluation: db.prepare('SELECT * FROM asm_question_evaluations WHERE id = ?').get(evalId) });
  });

  router.post('/:interviewId/submit-scorecard', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE || !hasPermission(ctx.permissions, 'assessment:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing assessment:write permission');
    }

    const parsed = SubmitInterviewerScorecardSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid scorecard submission', parsed.error.flatten());
    }

    const myEvals = db
      .prepare(
        `SELECT awarded_marks, max_marks, outcome_type
         FROM asm_question_evaluations
         WHERE interview_id = ? AND interviewer_id = ? AND organization_id = ?`,
      )
      .all(req.params.interviewId, ctx.userId, ctx.organizationId) as Array<{
      awarded_marks: number;
      max_marks: number;
      outcome_type: string;
    }>;

    const eligible = myEvals.filter((e) => e.outcome_type !== 'Withdrawn' && e.outcome_type !== 'Awaiting Evaluation');
    const totalAwarded = eligible.reduce((s, e) => s + e.awarded_marks, 0);
    const totalMax = eligible.reduce((s, e) => s + e.max_marks, 0);
    const pct = totalMax > 0 ? Number(((totalAwarded / totalMax) * 100).toFixed(2)) : 0;
    const grade = computeGrade(pct, getOrgGradingScale(db, ctx.organizationId));
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO asm_interviewer_scorecards (
        id, organization_id, interview_id, interviewer_id, recommendation, overall_remarks,
        total_awarded, total_max, overall_percentage, grade, is_locked, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(interview_id, interviewer_id) DO UPDATE SET
        recommendation = excluded.recommendation,
        overall_remarks = excluded.overall_remarks,
        total_awarded = excluded.total_awarded,
        total_max = excluded.total_max,
        overall_percentage = excluded.overall_percentage,
        grade = excluded.grade,
        is_locked = excluded.is_locked,
        submitted_at = excluded.submitted_at
    `).run(
      `isc_${crypto.randomUUID().slice(0, 8)}`,
      ctx.organizationId,
      req.params.interviewId,
      ctx.userId,
      parsed.data.recommendation,
      parsed.data.overallRemarks,
      totalAwarded,
      totalMax,
      pct,
      grade,
      parsed.data.lockScorecard ? 1 : 0,
      now,
    );

    if (parsed.data.lockScorecard) {
      db.prepare('UPDATE asm_question_evaluations SET is_draft = 0, is_locked = 1 WHERE interview_id = ? AND interviewer_id = ?').run(
        req.params.interviewId,
        ctx.userId,
      );
    }

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'assessment.scorecard_submitted',
      resourceType: 'interviewer_scorecard',
      resourceId: req.params.interviewId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { recommendation: parsed.data.recommendation, overallPercentage: pct },
    });

    return sendOk(res, req, svc, {
      scorecard: db
        .prepare('SELECT * FROM asm_interviewer_scorecards WHERE interview_id = ? AND interviewer_id = ?')
        .get(req.params.interviewId, ctx.userId),
    });
  });

  router.post('/:interviewId/reopen', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'assessment:reopen')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing assessment:reopen permission');
    }
    const { interviewerId, reason } = req.body as { interviewerId?: string; reason?: string };
    const target = interviewerId || ctx.userId;
    db.prepare('UPDATE asm_question_evaluations SET is_locked = 0 WHERE interview_id = ? AND interviewer_id = ? AND organization_id = ?').run(
      req.params.interviewId,
      target,
      ctx.organizationId,
    );
    db.prepare('UPDATE asm_interviewer_scorecards SET is_locked = 0 WHERE interview_id = ? AND interviewer_id = ? AND organization_id = ?').run(
      req.params.interviewId,
      target,
      ctx.organizationId,
    );
    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'assessment.reopened',
      resourceType: 'interview',
      resourceId: req.params.interviewId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { interviewerId: target, reason: reason || 'Authorized reopen' },
    });
    return sendOk(res, req, svc, { reopened: true });
  });

  return router;
}
