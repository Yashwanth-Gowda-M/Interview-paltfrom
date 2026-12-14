import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { AppDatabase } from '../../database/runtime-db.ts';
import { buildAuthContext, SESSION_COOKIE_NAME } from '../../services/identity-service/index.ts';
import { RoleCode, type AuthenticatedContext } from '../../packages/shared-types/index.ts';

interface ConnectedPeer {
  ws: WebSocket;
  userId: string;
  displayName: string;
  roleCode: RoleCode;
  organizationId: string;
  interviewId: string;
  inCall: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  screenStreamId: string | null;
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

async function isCandidateAdmitted(db: AppDatabase, interviewId: string, userId: string): Promise<boolean> {
  const row = await db.get<{ admission_status: string | null; waiting_room_enabled: number }>(
    `SELECT p.admission_status, r.waiting_room_enabled
     FROM mtg_rooms r
     LEFT JOIN mtg_participants p ON p.room_id = r.id AND p.participant_identity = ?
     WHERE r.interview_id = ?`,
    userId,
    interviewId,
  );

  if (!row) return false;
  if (!row.waiting_room_enabled) return true;
  return row.admission_status === 'admitted';
}

export function attachRealtimeWebSocketServer(httpServer: HttpServer, db: AppDatabase) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map<string, Map<string, ConnectedPeer>>();

  function broadcastToRoom(interviewId: string, event: { type: string; payload: unknown }) {
    for (const [roomKey, peers] of rooms.entries()) {
      if (!roomKey.endsWith(`:${interviewId}`)) continue;
      const serialized = JSON.stringify(event);
      for (const peer of peers.values()) {
        if (peer.ws.readyState === WebSocket.OPEN) {
          peer.ws.send(serialized);
        }
      }
    }
  }

  function broadcastPresence(roomKey: string) {
    const peers = rooms.get(roomKey);
    if (!peers) return;
    // Only participants who explicitly clicked "Join Live Call" (and are admitted) appear as active call peers
    const activeCallPeers = Array.from(peers.values())
      .filter((p) => p.inCall)
      .map((p) => ({
        userId: p.userId,
        displayName: p.displayName,
        roleCode: p.roleCode,
        audioEnabled: p.audioEnabled,
        videoEnabled: p.videoEnabled,
        screenSharing: p.screenSharing,
        screenStreamId: p.screenStreamId,
      }));
    const payload = JSON.stringify({ type: 'presence:sync', payload: { participants: activeCallPeers } });
    for (const peer of peers.values()) {
      if (peer.ws.readyState === WebSocket.OPEN) {
        peer.ws.send(payload);
      }
    }
  }

  httpServer.on('upgrade', async (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws/interview') {
        return; // Let Vite HMR or other handlers ignore/handle
      }

      const cookies = parseCookieHeader(request.headers.cookie);
      const token = url.searchParams.get('token') || cookies[SESSION_COOKIE_NAME] || '';
      const interviewId = url.searchParams.get('interviewId') || '';

      const auth = await buildAuthContext(db, token);
      if (!auth || !interviewId) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const interview = await db.get<{ id: string; organization_id: string; candidate_id: string }>(
        'SELECT id, organization_id, candidate_id FROM int_interviews WHERE id = ? AND organization_id = ?',
        interviewId,
        auth.organizationId,
      );

      if (!interview) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      if (auth.roleCode === RoleCode.CANDIDATE) {
        const cand = await db.get<{ email: string }>('SELECT email FROM cand_candidates WHERE id = ?', interview.candidate_id);
        if (!cand || cand.email !== auth.email) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request, { auth, interviewId });
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on(
    'connection',
    (
      ws: WebSocket,
      _req: unknown,
      ctx: { auth: AuthenticatedContext; interviewId: string },
    ) => {
      const { auth, interviewId } = ctx;
      const roomKey = `${auth.organizationId}:${interviewId}`;
      if (!rooms.has(roomKey)) rooms.set(roomKey, new Map());
      const roomPeers = rooms.get(roomKey)!;

      const peer: ConnectedPeer = {
        ws,
        userId: auth.userId,
        displayName: auth.fullName,
        roleCode: auth.roleCode,
        organizationId: auth.organizationId,
        interviewId,
        inCall: false,
        audioEnabled: false,
        videoEnabled: false,
        screenSharing: false,
        screenStreamId: null,
      };

      roomPeers.set(auth.userId, peer);
      // Sync current active call peers to newly connected socket (without adding them to active call yet)
      broadcastPresence(roomKey);

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type: string; toUserId?: string; payload?: Record<string, unknown> };

          if (msg.type === 'call:join') {
            if (peer.roleCode === RoleCode.CANDIDATE && !(await isCandidateAdmitted(db, interviewId, peer.userId))) {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'call:denied', payload: { reason: 'Waiting for interviewer admission' } }));
              }
              return;
            }
            peer.inCall = true;
            if (msg.payload) {
              peer.audioEnabled = Boolean(msg.payload.audioEnabled ?? peer.audioEnabled);
              peer.videoEnabled = Boolean(msg.payload.videoEnabled ?? peer.videoEnabled);
              peer.screenSharing = Boolean(msg.payload.screenSharing ?? peer.screenSharing);
              peer.screenStreamId =
                typeof msg.payload.screenStreamId === 'string' ? msg.payload.screenStreamId : null;
            }
            broadcastPresence(roomKey);

            // Notify active call peers so WebRTC PeerConnections are established
            for (const other of roomPeers.values()) {
              if (other.inCall && other.userId !== peer.userId && other.ws.readyState === WebSocket.OPEN) {
                other.ws.send(
                  JSON.stringify({
                    type: 'rtc:peer_joined',
                    payload: { userId: peer.userId, displayName: peer.displayName, roleCode: peer.roleCode },
                  }),
                );
              }
            }
            return;
          }

          if (msg.type === 'call:leave') {
            if (peer.inCall) {
              peer.inCall = false;
              peer.audioEnabled = false;
              peer.videoEnabled = false;
              peer.screenSharing = false;
              peer.screenStreamId = null;
              for (const other of roomPeers.values()) {
                if (other.userId !== peer.userId && other.ws.readyState === WebSocket.OPEN) {
                  other.ws.send(JSON.stringify({ type: 'rtc:peer_left', payload: { userId: peer.userId } }));
                }
              }
              broadcastPresence(roomKey);
            }
            return;
          }

          if (msg.type === 'media:state' && msg.payload) {
            peer.audioEnabled = Boolean(msg.payload.audioEnabled ?? peer.audioEnabled);
            peer.videoEnabled = Boolean(msg.payload.videoEnabled ?? peer.videoEnabled);
            peer.screenSharing = Boolean(msg.payload.screenSharing ?? peer.screenSharing);
            if ('screenStreamId' in msg.payload) {
              peer.screenStreamId =
                typeof msg.payload.screenStreamId === 'string' ? msg.payload.screenStreamId : null;
            }
            broadcastPresence(roomKey);
            return;
          }

          if (
            (msg.type === 'rtc:offer' || msg.type === 'rtc:answer' || msg.type === 'rtc:ice-candidate') &&
            msg.toUserId
          ) {
            const target = roomPeers.get(msg.toUserId);
            if (target && target.inCall && peer.inCall && target.ws.readyState === WebSocket.OPEN) {
              target.ws.send(
                JSON.stringify({
                  type: msg.type,
                  fromUserId: peer.userId,
                  fromName: peer.displayName,
                  fromRole: peer.roleCode,
                  payload: msg.payload,
                }),
              );
            }
            return;
          }

          if (msg.type === 'waiting_room:admitted' && peer.roleCode !== RoleCode.CANDIDATE) {
            for (const other of roomPeers.values()) {
              if (other.ws.readyState === WebSocket.OPEN) {
                other.ws.send(JSON.stringify({ type: 'waiting_room:admitted', payload: msg.payload }));
              }
            }
          }
        } catch {
          // Ignore malformed WS packets
        }
      });

      ws.on('close', () => {
        const current = rooms.get(roomKey);
        if (!current) return;
        if (current.get(auth.userId)?.ws === ws) {
          const wasInCall = peer.inCall;
          current.delete(auth.userId);
          if (wasInCall) {
            for (const other of current.values()) {
              if (other.ws.readyState === WebSocket.OPEN) {
                other.ws.send(JSON.stringify({ type: 'rtc:peer_left', payload: { userId: auth.userId } }));
              }
            }
            broadcastPresence(roomKey);
          }
          if (current.size === 0) rooms.delete(roomKey);
        }
      });
    },
  );

  return { broadcastToRoom };
}
