import type { Server as HttpServer } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { WebSocket, WebSocketServer } from 'ws';
import { buildAuthContext, SESSION_COOKIE_NAME } from '../../services/identity-service/index.ts';
import { RoleCode } from '../../packages/shared-types/index.ts';

interface ConnectedPeer {
  ws: WebSocket;
  userId: string;
  displayName: string;
  roleCode: RoleCode;
  organizationId: string;
  interviewId: string;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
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

export function attachRealtimeWebSocketServer(httpServer: HttpServer, db: DatabaseSync) {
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
    const list = Array.from(peers.values()).map((p) => ({
      userId: p.userId,
      displayName: p.displayName,
      roleCode: p.roleCode,
      audioEnabled: p.audioEnabled,
      videoEnabled: p.videoEnabled,
      screenSharing: p.screenSharing,
    }));
    const payload = JSON.stringify({ type: 'presence:sync', payload: { participants: list } });
    for (const peer of peers.values()) {
      if (peer.ws.readyState === WebSocket.OPEN) {
        peer.ws.send(payload);
      }
    }
  }

  httpServer.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws/interview') {
      return; // Let Vite HMR or other handlers ignore/handle
    }

    const cookies = parseCookieHeader(request.headers.cookie);
    const token = url.searchParams.get('token') || cookies[SESSION_COOKIE_NAME] || '';
    const interviewId = url.searchParams.get('interviewId') || '';

    const auth = buildAuthContext(db, token);
    if (!auth || !interviewId) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const interview = db
      .prepare('SELECT id, organization_id, candidate_id FROM int_interviews WHERE id = ? AND organization_id = ?')
      .get(interviewId, auth.organizationId) as
      | { id: string; organization_id: string; candidate_id: string }
      | undefined;

    if (!interview) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    if (auth.roleCode === RoleCode.CANDIDATE) {
      const cand = db.prepare('SELECT email FROM cand_candidates WHERE id = ?').get(interview.candidate_id) as
        | { email: string }
        | undefined;
      if (!cand || cand.email !== auth.email) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, { auth, interviewId });
    });
  });

  wss.on(
    'connection',
    (
      ws: WebSocket,
      _req: unknown,
      ctx: { auth: NonNullable<ReturnType<typeof buildAuthContext>>; interviewId: string },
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
        audioEnabled: true,
        videoEnabled: true,
        screenSharing: false,
      };

      roomPeers.set(auth.userId, peer);
      broadcastPresence(roomKey);

      // Notify existing peers so WebRTC offers can be initiated
      for (const other of roomPeers.values()) {
        if (other.userId !== peer.userId && other.ws.readyState === WebSocket.OPEN) {
          other.ws.send(
            JSON.stringify({
              type: 'rtc:peer_joined',
              payload: { userId: peer.userId, displayName: peer.displayName, roleCode: peer.roleCode },
            }),
          );
        }
      }

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type: string; toUserId?: string; payload?: Record<string, unknown> };
          if (msg.type === 'media:state' && msg.payload) {
            peer.audioEnabled = Boolean(msg.payload.audioEnabled ?? peer.audioEnabled);
            peer.videoEnabled = Boolean(msg.payload.videoEnabled ?? peer.videoEnabled);
            peer.screenSharing = Boolean(msg.payload.screenSharing ?? peer.screenSharing);
            broadcastPresence(roomKey);
            return;
          }

          if (
            (msg.type === 'rtc:offer' || msg.type === 'rtc:answer' || msg.type === 'rtc:ice-candidate') &&
            msg.toUserId
          ) {
            const target = roomPeers.get(msg.toUserId);
            if (target && target.ws.readyState === WebSocket.OPEN) {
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
          current.delete(auth.userId);
          for (const other of current.values()) {
            if (other.ws.readyState === WebSocket.OPEN) {
              other.ws.send(JSON.stringify({ type: 'rtc:peer_left', payload: { userId: auth.userId } }));
            }
          }
          broadcastPresence(roomKey);
          if (current.size === 0) rooms.delete(roomKey);
        }
      });
    },
  );

  return { broadcastToRoom };
}
