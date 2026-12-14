import crypto from 'node:crypto';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getRuntimeConfig } from '../../packages/configuration/index.ts';
import { CreateInterviewSchema, UpdateInterviewStatusSchema } from '../../packages/validation/index.ts';
import {
  appendAuditLog,
  sendError,
  sendOk,
  writeOutboxEvent,
  type GatewayRequest,
} from '../../packages/api-client/service-kit.ts';
import { generateOpaqueToken, hashToken, hasPermission } from '../../packages/security/index.ts';
import { InterviewStatus, RoleCode } from '../../packages/shared-types/index.ts';
import { dispatchTransactionalEmail } from '../notification-service/index.ts';

export function createInterviewRouter(db: DatabaseSync) {
  const router = express.Router();
  const svc = 'interview-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'interview' });
  });

  router.get('/', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const conds = ['i.organization_id = ?'];
    const params: (string | number)[] = [ctx.organizationId];

    if (status) {
      conds.push('i.status = ?');
      params.push(status);
    }

    // Candidates only see their own interviews
    if (ctx.roleCode === RoleCode.CANDIDATE) {
      conds.push('c.email = ?');
      params.push(ctx.email);
    }

    const where = conds.join(' AND ');
    const interviews = db
      .prepare(
        `SELECT i.*, c.full_name as candidate_name, c.email as candidate_email,
                j.title as job_title, j.job_code, sc.name as criteria_name,
                er.eligibility_status, er.weighted_percentage, er.grade as final_grade,
                hd.decision as hiring_decision
         FROM int_interviews i
         JOIN cand_candidates c ON c.id = i.candidate_id
         JOIN job_profiles j ON j.id = i.job_id
         LEFT JOIN eval_selection_criteria sc ON sc.id = i.selection_criteria_id
         LEFT JOIN eval_interview_results er ON er.interview_id = i.id
         LEFT JOIN eval_hiring_decisions hd ON hd.interview_id = i.id
         WHERE ${where}
         ORDER BY i.scheduled_at_utc DESC`,
      )
      .all(...params) as Array<Record<string, unknown>>;

    const panelStmt = db.prepare(`
      SELECT p.user_id, p.is_lead, p.weightage, u.full_name, u.email, u.title
      FROM int_panels p JOIN identity_users u ON u.id = p.user_id
      WHERE p.interview_id = ?
    `);

    const enriched = interviews.map((row) => ({
      ...row,
      candidate_email: ctx.roleCode === RoleCode.CANDIDATE || hasPermission(ctx.permissions, 'candidate:pii')
        ? row.candidate_email
        : '[RESTRICTED]',
      panel: panelStmt.all(String(row.id)),
    }));

    const templates = db.prepare('SELECT * FROM int_templates WHERE organization_id = ?').all(ctx.organizationId);

    return sendOk(res, req, svc, { interviews: enriched, templates });
  });

  router.get('/:id', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const interview = db
      .prepare(
        `SELECT i.*, c.full_name as candidate_name, c.email as candidate_email, c.skills_json as candidate_skills,
                c.current_designation, c.total_experience_years, c.resume_summary,
                j.title as job_title, j.job_code, j.mandatory_skills_json
         FROM int_interviews i
         JOIN cand_candidates c ON c.id = i.candidate_id
         JOIN job_profiles j ON j.id = i.job_id
         WHERE i.id = ? AND i.organization_id = ?`,
      )
      .get(req.params.id, ctx.organizationId) as Record<string, unknown> | undefined;

    if (!interview) {
      return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');
    }

    if (ctx.roleCode === RoleCode.CANDIDATE && interview.candidate_email !== ctx.email) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Candidates may only view their own scheduled interviews');
    }

    const panel = db
      .prepare(
        `SELECT p.user_id, p.is_lead, p.weightage, u.full_name, u.email, u.title
         FROM int_panels p JOIN identity_users u ON u.id = p.user_id
         WHERE p.interview_id = ?`,
      )
      .all(req.params.id);

    const history = db
      .prepare('SELECT * FROM int_status_history WHERE interview_id = ? ORDER BY created_at DESC')
      .all(req.params.id);

    const isCandidate = ctx.roleCode === RoleCode.CANDIDATE;
    return sendOk(res, req, svc, {
      interview: isCandidate
        ? {
            id: interview.id,
            interview_code: interview.interview_code,
            title: interview.title,
            round_name: interview.round_name,
            scheduled_at_utc: interview.scheduled_at_utc,
            duration_minutes: interview.duration_minutes,
            timezone: interview.timezone,
            status: interview.status,
            job_title: interview.job_title,
            candidate_name: interview.candidate_name,
          }
        : interview,
      panel,
      history,
    });
  });

  router.post('/', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'interview:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing interview:write permission');
    }

    const parsed = CreateInterviewSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid interview payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const startMs = new Date(d.scheduledAtUtc).getTime();
    if (Number.isNaN(startMs)) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid scheduledAtUtc timestamp');
    }
    const endIso = new Date(startMs + d.durationMinutes * 60 * 1000).toISOString();
    const startIso = new Date(startMs).toISOString();

    // Prevent conflicting interviewer schedules
    for (const interviewerId of d.interviewerIds) {
      const conflict = db
        .prepare(
          `SELECT i.interview_code, i.title, i.scheduled_at_utc
           FROM int_interviews i
           JOIN int_panels p ON p.interview_id = i.id
           WHERE i.organization_id = ?
             AND p.user_id = ?
             AND i.status IN ('Scheduled', 'Waiting', 'In Progress', 'Paused', 'Rescheduled')
             AND i.scheduled_at_utc < ?
             AND i.ends_at_utc > ?
           LIMIT 1`,
        )
        .get(ctx.organizationId, interviewerId, endIso, startIso) as
        | { interview_code: string; title: string }
        | undefined;

      if (conflict) {
        return sendError(
          res,
          req,
          svc,
          409,
          'SCHEDULING_CONFLICT',
          `Interviewer has a conflicting interview (${conflict.interview_code}: ${conflict.title}) during this time slot.`,
        );
      }
    }

    const candidate = db
      .prepare('SELECT id, full_name, email FROM cand_candidates WHERE id = ? AND organization_id = ?')
      .get(d.candidateId, ctx.organizationId) as { id: string; full_name: string; email: string } | undefined;
    if (!candidate) {
      return sendError(res, req, svc, 404, 'CANDIDATE_NOT_FOUND', 'Candidate not found in organization');
    }

    const job = db
      .prepare('SELECT id, title, selection_criteria_id FROM job_profiles WHERE id = ? AND organization_id = ?')
      .get(d.jobId, ctx.organizationId) as { id: string; title: string; selection_criteria_id: string | null } | undefined;
    if (!job) {
      return sendError(res, req, svc, 404, 'JOB_NOT_FOUND', 'Job profile not found in organization');
    }

    const interviewId = `int_${crypto.randomUUID().slice(0, 8)}`;
    const code = `INT-${new Date().getFullYear()}-${crypto.randomInt(200, 999)}`;
    const inviteToken = generateOpaqueToken(24);
    const inviteTokenHash = hashToken(inviteToken);
    const inviteExpiresAt = new Date(startMs + 48 * 3600 * 1000).toISOString();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO int_interviews (
        id, organization_id, interview_code, title, candidate_id, job_id, round_name, round_order,
        scheduled_at_utc, ends_at_utc, duration_minutes, timezone, question_collection_id,
        selection_criteria_id, aggregation_mode, blind_evaluation, status, invite_token_hash,
        invite_expires_at, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Scheduled', ?, ?, ?, ?, ?)
    `).run(
      interviewId,
      ctx.organizationId,
      code,
      d.title,
      d.candidateId,
      d.jobId,
      d.roundName,
      d.roundOrder,
      startIso,
      endIso,
      d.durationMinutes,
      d.timezone,
      d.questionCollectionId || null,
      d.selectionCriteriaId || job.selection_criteria_id || null,
      d.aggregationMode,
      d.blindEvaluation ? 1 : 0,
      inviteTokenHash,
      inviteExpiresAt,
      ctx.userId,
      now,
      now,
    );

    const insPanel = db.prepare(`
      INSERT INTO int_panels (id, organization_id, interview_id, user_id, is_lead, weightage, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    d.interviewerIds.forEach((uid, idx) => {
      const isLead = d.leadInterviewerId ? uid === d.leadInterviewerId : idx === 0;
      insPanel.run(`pan_${crypto.randomUUID().slice(0, 8)}`, ctx.organizationId, interviewId, uid, isLead ? 1 : 0, 1, now);
    });

    // Provision meeting room
    db.prepare(`
      INSERT INTO mtg_rooms (id, organization_id, interview_id, room_name, provider, waiting_room_enabled, is_active, created_at)
      VALUES (?, ?, ?, ?, 'webrtc-ws', 1, 1, ?)
    `).run(`room_${crypto.randomUUID().slice(0, 8)}`, ctx.organizationId, interviewId, `talentgrid-${interviewId}`, now);

    // If a question collection was selected, pre-queue its questions
    if (d.questionCollectionId) {
      const colItems = db
        .prepare('SELECT question_id, sort_order FROM qb_question_collection_items WHERE collection_id = ? ORDER BY sort_order ASC')
        .all(d.questionCollectionId) as Array<{ question_id: string; sort_order: number }>;
      const insQueue = db.prepare(`
        INSERT INTO qd_queues (id, organization_id, interview_id, question_id, sort_order, is_mandatory, status, added_by, created_at)
        VALUES (?, ?, ?, ?, ?, 0, 'Queued', ?, ?)
      `);
      for (const item of colItems) {
        insQueue.run(`qq_${crypto.randomUUID().slice(0, 8)}`, ctx.organizationId, interviewId, item.question_id, item.sort_order, ctx.userId, now);
      }
    }

    db.prepare(`
      INSERT INTO int_status_history (id, organization_id, interview_id, from_status, to_status, changed_by, reason, created_at)
      VALUES (?, ?, ?, NULL, 'Scheduled', ?, 'Interview created', ?)
    `).run(`ish_${crypto.randomUUID().slice(0, 8)}`, ctx.organizationId, interviewId, ctx.userId, now);

    if (d.sendInvitation) {
      const meetingUrl = `${getRuntimeConfig().appUrl}/?room=${interviewId}&invite=${inviteToken}`;
      await dispatchTransactionalEmail(db, {
        organizationId: ctx.organizationId,
        recipientEmail: candidate.email,
        eventType: 'CANDIDATE_INVITATION',
        subject: `Interview Scheduled: ${job.title} (${d.roundName}) at ${ctx.organizationName}`,
        bodyText: `Hello ${candidate.full_name}, your ${d.roundName} interview is scheduled for ${startIso} (${d.timezone}). Join link: ${meetingUrl}`,
        correlationId: req.correlationId || 'cor_unknown',
      });
    }

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'interview.scheduled',
      resourceType: 'interview',
      resourceId: interviewId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { code, roundName: d.roundName, scheduledAtUtc: startIso },
    });

    writeOutboxEvent(db, {
      eventName: 'interview.scheduled',
      organizationId: ctx.organizationId,
      correlationId: req.correlationId || 'cor_unknown',
      producerService: svc,
      payload: { interviewId, candidateId: d.candidateId, scheduledAtUtc: startIso },
    });

    const created = db.prepare('SELECT * FROM int_interviews WHERE id = ?').get(interviewId);
    return sendOk(res, req, svc, { interview: created, inviteToken }, undefined, 201);
  });

  router.patch('/:id/status', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'interview:write') && !hasPermission(ctx.permissions, 'interview:conduct')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Unauthorized to update interview lifecycle');
    }

    const parsed = UpdateInterviewStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid status payload', parsed.error.flatten());
    }

    const existing = db
      .prepare('SELECT * FROM int_interviews WHERE id = ? AND organization_id = ?')
      .get(req.params.id, ctx.organizationId) as Record<string, unknown> | undefined;
    if (!existing) {
      return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');
    }

    const now = new Date().toISOString();
    const { status, reason, scheduledAtUtc } = parsed.data;

    db.prepare(`
      UPDATE int_interviews SET
        status = ?,
        scheduled_at_utc = COALESCE(?, scheduled_at_utc),
        started_at = CASE WHEN ? = 'In Progress' AND started_at IS NULL THEN ? ELSE started_at END,
        ended_at = CASE WHEN ? IN ('Completed', 'Evaluation Pending', 'Decision Pending', 'Closed') AND ended_at IS NULL THEN ? ELSE ended_at END,
        updated_at = ?
      WHERE id = ? AND organization_id = ?
    `).run(status, scheduledAtUtc ?? null, status, now, status, now, now, req.params.id, ctx.organizationId);

    db.prepare(`
      INSERT INTO int_status_history (id, organization_id, interview_id, from_status, to_status, changed_by, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `ish_${crypto.randomUUID().slice(0, 8)}`,
      ctx.organizationId,
      req.params.id,
      String(existing.status),
      status,
      ctx.userId,
      reason || '',
      now,
    );

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'interview.status_changed',
      resourceType: 'interview',
      resourceId: req.params.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { from: existing.status, to: status, reason },
    });

    writeOutboxEvent(db, {
      eventName: 'interview.status_changed',
      organizationId: ctx.organizationId,
      correlationId: req.correlationId || 'cor_unknown',
      producerService: svc,
      payload: { interviewId: req.params.id, from: existing.status, to: status },
    });

    return sendOk(res, req, svc, { interview: db.prepare('SELECT * FROM int_interviews WHERE id = ?').get(req.params.id) });
  });

  // Generate RFC 5545 .ics calendar invitation download
  router.get('/:id/calendar.ics', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const iv = db
      .prepare('SELECT * FROM int_interviews WHERE id = ? AND organization_id = ?')
      .get(req.params.id, ctx.organizationId) as Record<string, string> | undefined;
    if (!iv) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');

    const fmt = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TalentGrid//Interview Platform//EN',
      'BEGIN:VEVENT',
      `UID:${iv.id}@talentgrid`,
      `DTSTAMP:${fmt(new Date().toISOString())}`,
      `DTSTART:${fmt(iv.scheduled_at_utc)}`,
      `DTEND:${fmt(iv.ends_at_utc)}`,
      `SUMMARY:${iv.title}`,
      `DESCRIPTION:Round: ${iv.round_name}. Join inside TalentGrid Live Interview Room.`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${iv.interview_code}.ics"`);
    return res.send(ics);
  });

  return router;
}
