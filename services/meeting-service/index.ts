import crypto from 'node:crypto';
import type { AppDatabase } from '../../database/runtime-db.ts';
import { getRuntimeConfig } from '../../packages/configuration/index.ts';
import { appendAuditLog, createServiceRouter, sendError, sendOk, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { generateLiveKitJwt } from '../../packages/security/index.ts';
import { RoleCode } from '../../packages/shared-types/index.ts';
import type { RoomBroadcaster } from '../question-delivery-service/index.ts';

export function createMeetingRouter(db: AppDatabase, broadcastToRoom?: RoomBroadcaster) {
  const router = createServiceRouter();
  const svc = 'meeting-service';

  router.get('/health', (_req, res) => {
    const cfg = getRuntimeConfig();
    res.json({
      service: svc,
      status: 'healthy',
      schema: 'meeting',
      livekitConfigured: Boolean(cfg.livekitApiKey && cfg.livekitApiSecret && cfg.livekitUrl),
      webrtcSignalingActive: true,
    });
  });

  async function authorizeInterviewParticipant(interviewId: string, ctx: NonNullable<GatewayRequest['authContext']>) {
    const interview = await db.get<{ id: string; status: string; candidate_email: string; candidate_name: string }>(
      `SELECT i.*, c.email as candidate_email, c.full_name as candidate_name
       FROM int_interviews i
       JOIN cand_candidates c ON c.id = i.candidate_id
       WHERE i.id = ? AND i.organization_id = ?`,
      interviewId,
      ctx.organizationId,
    );

    if (!interview) return { error: { code: 404, key: 'NOT_FOUND', msg: 'Interview not found' } };
    const isCandidate = ctx.roleCode === RoleCode.CANDIDATE;
    if (isCandidate && interview.candidate_email !== ctx.email) {
      return { error: { code: 403, key: 'FORBIDDEN', msg: 'Unauthorized to join this interview meeting room' } };
    }
    return { interview, isCandidate };
  }

  // Server-side meeting authorization & check-in
  router.post('/:interviewId/token', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const authz = await authorizeInterviewParticipant(req.params.interviewId, ctx);
    if ('error' in authz && authz.error) {
      return sendError(res, req, svc, authz.error.code, authz.error.key, authz.error.msg);
    }
    const { interview, isCandidate } = authz;

    let room = await db.get<{ id: string; room_name: string; waiting_room_enabled: number; is_active: number }>(
      'SELECT * FROM mtg_rooms WHERE interview_id = ?',
      interview.id,
    );

    const now = new Date().toISOString();
    const endedStatuses = new Set(['Completed', 'Closed', 'Cancelled']);
    const isEnded = endedStatuses.has(interview.status) || (room ? room.is_active === 0 : false);

    if (!room) {
      const roomId = `room_${crypto.randomUUID().slice(0, 8)}`;
      const roomName = `talentgrid-${interview.id}`;
      await db.run(
        `INSERT INTO mtg_rooms (id, organization_id, interview_id, room_name, provider, waiting_room_enabled, is_active, created_at)
         VALUES (?, ?, ?, ?, 'webrtc-ws', 1, ?, ?)`,
        roomId,
        ctx.organizationId,
        interview.id,
        roomName,
        isEnded ? 0 : 1,
        now,
      );
      room = { id: roomId, room_name: roomName, waiting_room_enabled: 1, is_active: isEnded ? 0 : 1 };
    }

    const existingParticipant = await db.get<{ admission_status: string }>(
      'SELECT admission_status FROM mtg_participants WHERE room_id = ? AND participant_identity = ?',
      room.id,
      ctx.userId,
    );

    let admissionStatus = 'admitted';
    if (isCandidate && room.waiting_room_enabled) {
      if (existingParticipant?.admission_status === 'admitted') {
        admissionStatus = 'admitted';
      } else if (existingParticipant?.admission_status === 'rejected') {
        admissionStatus = 'rejected';
      } else {
        admissionStatus = 'waiting';
      }
    }

    await db.run(
      `INSERT INTO mtg_participants (id, room_id, participant_identity, display_name, role, admission_status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(room_id, participant_identity) DO UPDATE SET
         display_name = excluded.display_name,
         role = excluded.role,
         admission_status = CASE
           WHEN excluded.role != 'CANDIDATE' THEN 'admitted'
           WHEN mtg_participants.admission_status IN ('admitted', 'rejected') THEN mtg_participants.admission_status
           ELSE excluded.admission_status
         END,
         updated_at = excluded.updated_at`,
      `mp_${crypto.randomUUID().slice(0, 8)}`,
      room.id,
      ctx.userId,
      ctx.fullName,
      ctx.roleCode,
      admissionStatus,
      now,
    );

    await db.run(
      `INSERT INTO mtg_events (id, room_id, actor_identity, event_type, metadata_json, created_at)
       VALUES (?, ?, ?, 'token_issued', ?, ?)`,
      `me_${crypto.randomUUID().slice(0, 8)}`,
      room.id,
      ctx.userId,
      JSON.stringify({ role: ctx.roleCode }),
      now,
    );

    const cfg = getRuntimeConfig();
    const livekitReady = Boolean(cfg.livekitApiKey && cfg.livekitApiSecret && cfg.livekitUrl);
    const livekitToken = livekitReady
      ? generateLiveKitJwt({
          apiKey: cfg.livekitApiKey,
          apiSecret: cfg.livekitApiSecret,
          roomName: room.room_name,
          participantIdentity: ctx.userId,
          participantName: ctx.fullName,
          canPublish: true,
          canSubscribe: true,
        })
      : null;

    const participants = await db.all('SELECT * FROM mtg_participants WHERE room_id = ?', room.id);

    broadcastToRoom?.(interview.id, {
      type: 'waiting_room:updated',
      payload: { participants },
    });

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'meeting.token_issued',
      resourceType: 'meeting_room',
      resourceId: room.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { interviewId: interview.id, admissionStatus },
    });

    return sendOk(res, req, svc, {
      roomId: room.id,
      roomName: room.room_name,
      provider: 'webrtc-ws',
      livekitUrl: livekitReady ? cfg.livekitUrl : null,
      livekitToken,
      isActive: !isEnded,
      interviewStatus: interview.status,
      admissionStatus,
      waitingRoomEnabled: Boolean(room.waiting_room_enabled),
      participants,
    });
  });

  // Lightweight status & waiting-room polling endpoint (no audit log spam)
  router.get('/:interviewId/status', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const authz = await authorizeInterviewParticipant(req.params.interviewId, ctx);
    if ('error' in authz && authz.error) {
      return sendError(res, req, svc, authz.error.code, authz.error.key, authz.error.msg);
    }
    const { interview, isCandidate } = authz;

    const room = await db.get<{ id: string; room_name: string; waiting_room_enabled: number; is_active: number }>(
      'SELECT * FROM mtg_rooms WHERE interview_id = ?',
      interview.id,
    );

    if (!room) {
      return sendOk(res, req, svc, {
        isActive: !['Completed', 'Closed', 'Cancelled'].includes(interview.status),
        interviewStatus: interview.status,
        admissionStatus: isCandidate ? 'waiting' : 'admitted',
        participants: [],
      });
    }

    const me = await db.get<{ admission_status: string }>(
      'SELECT admission_status FROM mtg_participants WHERE room_id = ? AND participant_identity = ?',
      room.id,
      ctx.userId,
    );

    const participants = await db.all('SELECT * FROM mtg_participants WHERE room_id = ?', room.id);
    const endedStatuses = new Set(['Completed', 'Closed', 'Cancelled']);
    const isActive = room.is_active === 1 && !endedStatuses.has(interview.status);

    return sendOk(res, req, svc, {
      roomId: room.id,
      roomName: room.room_name,
      isActive,
      interviewStatus: interview.status,
      admissionStatus: isCandidate ? me?.admission_status || 'waiting' : 'admitted',
      participants,
    });
  });

  router.post('/:interviewId/admit', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Only interviewers or admins can admit waiting participants');
    }
    const { participantIdentity, action } = req.body as { participantIdentity?: string; action?: 'admitted' | 'rejected' };
    if (!participantIdentity || (action !== 'admitted' && action !== 'rejected')) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'participantIdentity and valid action are required');
    }

    const room = await db.get<{ id: string }>(
      'SELECT id FROM mtg_rooms WHERE interview_id = ? AND organization_id = ?',
      req.params.interviewId,
      ctx.organizationId,
    );
    if (!room) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Meeting room not found');

    const now = new Date().toISOString();
    await db.run(
      'UPDATE mtg_participants SET admission_status = ?, updated_at = ? WHERE room_id = ? AND participant_identity = ?',
      action,
      now,
      room.id,
      participantIdentity,
    );

    const participants = await db.all('SELECT * FROM mtg_participants WHERE room_id = ?', room.id);

    broadcastToRoom?.(req.params.interviewId, {
      type: action === 'admitted' ? 'waiting_room:admitted' : 'waiting_room:rejected',
      payload: { participantIdentity, action, participants },
    });
    broadcastToRoom?.(req.params.interviewId, {
      type: 'waiting_room:updated',
      payload: { participants },
    });

    return sendOk(res, req, svc, { participants });
  });

  // Start interview session (Scheduled/Rescheduled -> In Progress)
  router.post('/:interviewId/start', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Only panel members or admins can start the meeting');
    }

    const interview = await db.get<{ id: string; status: string }>(
      'SELECT id, status FROM int_interviews WHERE id = ? AND organization_id = ?',
      req.params.interviewId,
      ctx.organizationId,
    );
    if (!interview) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');

    const now = new Date().toISOString();
    await db.run(
      'UPDATE mtg_rooms SET is_active = 1 WHERE interview_id = ? AND organization_id = ?',
      interview.id,
      ctx.organizationId,
    );

    if (['Scheduled', 'Waiting', 'Rescheduled', 'Paused'].includes(interview.status)) {
      await db.run(
        "UPDATE int_interviews SET status = 'In Progress', started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ? AND organization_id = ?",
        now,
        now,
        interview.id,
        ctx.organizationId,
      );

      await db.run(
        `INSERT INTO int_status_history (id, organization_id, interview_id, from_status, to_status, changed_by, reason, created_at)
         VALUES (?, ?, ?, ?, 'In Progress', ?, 'Live session started', ?)`,
        `ish_${crypto.randomUUID().slice(0, 8)}`,
        ctx.organizationId,
        interview.id,
        interview.status,
        ctx.userId,
        now,
      );
    }

    broadcastToRoom?.(interview.id, {
      type: 'meeting:started',
      payload: { interviewId: interview.id, startedBy: ctx.fullName, startedAt: now },
    });

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'meeting.started',
      resourceType: 'interview',
      resourceId: interview.id,
      correlationId: req.correlationId || 'cor_unknown',
    });

    return sendOk(res, req, svc, { started: true, interviewStatus: 'In Progress' });
  });

  // Leave call cleanly without closing the room for others
  router.post('/:interviewId/leave', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const room = await db.get<{ id: string }>(
      'SELECT id FROM mtg_rooms WHERE interview_id = ? AND organization_id = ?',
      req.params.interviewId,
      ctx.organizationId,
    );

    if (room) {
      await db.run(
        `INSERT INTO mtg_events (id, room_id, actor_identity, event_type, metadata_json, created_at)
         VALUES (?, ?, ?, 'participant_left', ?, ?)`,
        `me_${crypto.randomUUID().slice(0, 8)}`,
        room.id,
        ctx.userId,
        JSON.stringify({ role: ctx.roleCode }),
        new Date().toISOString(),
      );
    }
    return sendOk(res, req, svc, { left: true });
  });

  // End live meeting for all participants & transition interview to Completed
  router.post('/:interviewId/end', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Only interviewers or admins can end the meeting');
    }

    const interview = await db.get<{ id: string; status: string }>(
      'SELECT id, status FROM int_interviews WHERE id = ? AND organization_id = ?',
      req.params.interviewId,
      ctx.organizationId,
    );
    if (!interview) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');

    const now = new Date().toISOString();
    const reason = String((req.body as { reason?: string })?.reason || 'Meeting ended by interviewer');

    await db.run(
      'UPDATE mtg_rooms SET is_active = 0 WHERE interview_id = ? AND organization_id = ?',
      interview.id,
      ctx.organizationId,
    );

    const nextStatus = ['Decision Pending', 'Closed'].includes(interview.status) ? interview.status : 'Completed';
    await db.run(
      `UPDATE int_interviews SET
        status = ?,
        ended_at = COALESCE(ended_at, ?),
        updated_at = ?
       WHERE id = ? AND organization_id = ?`,
      nextStatus,
      now,
      now,
      interview.id,
      ctx.organizationId,
    );

    if (interview.status !== nextStatus) {
      await db.run(
        `INSERT INTO int_status_history (id, organization_id, interview_id, from_status, to_status, changed_by, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        `ish_${crypto.randomUUID().slice(0, 8)}`,
        ctx.organizationId,
        interview.id,
        interview.status,
        nextStatus,
        ctx.userId,
        reason,
        now,
      );
    }

    broadcastToRoom?.(interview.id, {
      type: 'meeting:ended',
      payload: { interviewId: interview.id, endedBy: ctx.fullName, endedAt: now, status: nextStatus },
    });

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'meeting.ended',
      resourceType: 'interview',
      resourceId: interview.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { previousStatus: interview.status, newStatus: nextStatus, reason },
    });

    return sendOk(res, req, svc, { ended: true, interviewStatus: nextStatus });
  });

  return router;
}
