import crypto from 'node:crypto';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getRuntimeConfig } from '../../packages/configuration/index.ts';
import { appendAuditLog, sendError, sendOk, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { generateLiveKitJwt } from '../../packages/security/index.ts';
import { RoleCode } from '../../packages/shared-types/index.ts';

export function createMeetingRouter(db: DatabaseSync) {
  const router = express.Router();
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

  // Server-side meeting authorization & token generation (LiveKit JWT when configured + WebRTC WS signaling)
  router.post('/:interviewId/token', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const interview = db
      .prepare(
        `SELECT i.*, c.email as candidate_email, c.full_name as candidate_name
         FROM int_interviews i
         JOIN cand_candidates c ON c.id = i.candidate_id
         WHERE i.id = ? AND i.organization_id = ?`,
      )
      .get(req.params.interviewId, ctx.organizationId) as
      | { id: string; status: string; candidate_email: string; candidate_name: string }
      | undefined;

    if (!interview) {
      return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');
    }

    const isCandidate = ctx.roleCode === RoleCode.CANDIDATE;
    if (isCandidate && interview.candidate_email !== ctx.email) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Unauthorized to join this interview meeting room');
    }

    let room = db
      .prepare('SELECT * FROM mtg_rooms WHERE interview_id = ?')
      .get(interview.id) as { id: string; room_name: string; waiting_room_enabled: number } | undefined;

    const now = new Date().toISOString();
    if (!room) {
      const roomId = `room_${crypto.randomUUID().slice(0, 8)}`;
      const roomName = `talentgrid-${interview.id}`;
      db.prepare(`
        INSERT INTO mtg_rooms (id, organization_id, interview_id, room_name, provider, waiting_room_enabled, is_active, created_at)
        VALUES (?, ?, ?, ?, 'webrtc-ws', 1, 1, ?)
      `).run(roomId, ctx.organizationId, interview.id, roomName, now);
      room = { id: roomId, room_name: roomName, waiting_room_enabled: 1 };
    }

    const admissionStatus = isCandidate && room.waiting_room_enabled ? 'waiting' : 'admitted';
    db.prepare(`
      INSERT INTO mtg_participants (id, room_id, participant_identity, display_name, role, admission_status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(room_id, participant_identity) DO UPDATE SET
        display_name = excluded.display_name,
        updated_at = excluded.updated_at
    `).run(`mp_${crypto.randomUUID().slice(0, 8)}`, room.id, ctx.userId, ctx.fullName, ctx.roleCode, admissionStatus, now);

    db.prepare(`
      INSERT INTO mtg_events (id, room_id, actor_identity, event_type, metadata_json, created_at)
      VALUES (?, ?, ?, 'token_issued', ?, ?)
    `).run(`me_${crypto.randomUUID().slice(0, 8)}`, room.id, ctx.userId, JSON.stringify({ role: ctx.roleCode }), now);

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

    const participants = db.prepare('SELECT * FROM mtg_participants WHERE room_id = ?').all(room.id);

    appendAuditLog(db, {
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
      provider: livekitReady ? 'livekit' : 'webrtc-ws',
      livekitUrl: livekitReady ? cfg.livekitUrl : null,
      livekitToken,
      admissionStatus,
      waitingRoomEnabled: Boolean(room.waiting_room_enabled),
      participants,
    });
  });

  router.post('/:interviewId/admit', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Only interviewers or admins can admit waiting participants');
    }
    const { participantIdentity, action } = req.body as { participantIdentity?: string; action?: 'admitted' | 'rejected' };
    if (!participantIdentity || !action) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'participantIdentity and action are required');
    }

    const room = db.prepare('SELECT id FROM mtg_rooms WHERE interview_id = ? AND organization_id = ?').get(
      req.params.interviewId,
      ctx.organizationId,
    ) as { id: string } | undefined;
    if (!room) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Meeting room not found');

    const now = new Date().toISOString();
    db.prepare('UPDATE mtg_participants SET admission_status = ?, updated_at = ? WHERE room_id = ? AND participant_identity = ?').run(
      action,
      now,
      room.id,
      participantIdentity,
    );

    const participants = db.prepare('SELECT * FROM mtg_participants WHERE room_id = ?').all(room.id);
    return sendOk(res, req, svc, { participants });
  });

  return router;
}
