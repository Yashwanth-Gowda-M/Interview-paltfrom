import crypto from 'node:crypto';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getRuntimeConfig } from '../../packages/configuration/index.ts';
import { appendAuditLog, sendError, sendOk, writeOutboxEvent, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';

export async function dispatchTransactionalEmail(
  db: DatabaseSync,
  params: {
    organizationId: string;
    recipientUserId?: string;
    recipientEmail: string;
    eventType: string;
    subject: string;
    bodyText: string;
    idempotencyKey?: string;
    correlationId: string;
  },
): Promise<{ notificationId: string; status: string; provider: string; previewDelivered: boolean }> {
  const cfg = getRuntimeConfig();
  const idempotencyKey = params.idempotencyKey || `${params.eventType}:${params.recipientEmail}:${crypto.randomUUID()}`;
  const existing = db.prepare('SELECT id, status, provider FROM notif_notifications WHERE idempotency_key = ?').get(idempotencyKey) as
    | { id: string; status: string; provider: string }
    | undefined;
  if (existing) {
    return { notificationId: existing.id, status: existing.status, provider: existing.provider, previewDelivered: !cfg.resendApiKey };
  }

  const notificationId = `ntf_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  let status = 'queued';
  let provider = cfg.resendApiKey ? 'resend' : 'preview-sandbox';
  let providerMessageId = '';
  let responsePayload = '';

  if (cfg.resendApiKey) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: cfg.emailFrom,
          to: [params.recipientEmail],
          subject: params.subject,
          text: params.bodyText,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
      if (resp.ok) {
        status = 'delivered';
        providerMessageId = json.id || '';
        responsePayload = JSON.stringify(json);
      } else {
        status = 'failed';
        responsePayload = JSON.stringify(json);
      }
    } catch (err) {
      status = 'failed';
      responsePayload = err instanceof Error ? err.message : 'Resend network error';
    }
  } else {
    status = 'preview_delivered';
    providerMessageId = `prev_${crypto.randomUUID().slice(0, 8)}`;
    responsePayload = 'RESEND_API_KEY not configured; stored in tenant notification center for preview verification.';
  }

  // Never store raw OTP codes in long-term notification body previews
  const safePreview = params.eventType === 'LOGIN_OTP'
    ? 'One-time authentication code dispatched securely.'
    : params.bodyText.slice(0, 500);

  db.prepare(`
    INSERT INTO notif_notifications (
      id, organization_id, recipient_user_id, recipient_email, event_type,
      subject, body_preview, status, provider, provider_message_id, idempotency_key, is_read, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    notificationId,
    params.organizationId,
    params.recipientUserId || null,
    params.recipientEmail,
    params.eventType,
    params.subject,
    safePreview,
    status,
    provider,
    providerMessageId,
    idempotencyKey,
    now,
  );

  db.prepare(`
    INSERT INTO notif_delivery_logs (id, notification_id, attempt_number, status, response_payload, created_at)
    VALUES (?, ?, 1, ?, ?, ?)
  `).run(`ndl_${crypto.randomUUID()}`, notificationId, status, responsePayload, now);

  writeOutboxEvent(db, {
    eventName: 'notification.dispatched',
    organizationId: params.organizationId,
    correlationId: params.correlationId,
    producerService: 'notification-service',
    payload: { notificationId, eventType: params.eventType, status, provider },
  });

  return { notificationId, status, provider, previewDelivered: !cfg.resendApiKey };
}

export function createNotificationRouter(db: DatabaseSync) {
  const router = express.Router();
  const svc = 'notification-service';

  router.get('/health', (_req, res) => {
    res.json({
      service: svc,
      status: 'healthy',
      schema: 'notification',
      resendConfigured: Boolean(getRuntimeConfig().resendApiKey),
    });
  });

  router.get('/', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const notifications = db
      .prepare(
        `SELECT * FROM notif_notifications
         WHERE organization_id = ? AND (recipient_user_id = ? OR recipient_email = ? OR ? = 1)
         ORDER BY created_at DESC LIMIT 60`,
      )
      .all(
        ctx.organizationId,
        ctx.userId,
        ctx.email,
        hasPermission(ctx.permissions, 'notification:send') ? 1 : 0,
      );

    const templates = db
      .prepare('SELECT * FROM notif_templates WHERE organization_id = ? ORDER BY event_type ASC')
      .all(ctx.organizationId);

    return sendOk(res, req, svc, {
      notifications,
      templates,
      resendConfigured: Boolean(getRuntimeConfig().resendApiKey),
    });
  });

  router.patch('/:id/read', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    db.prepare('UPDATE notif_notifications SET is_read = 1 WHERE id = ? AND organization_id = ?').run(
      req.params.id,
      ctx.organizationId,
    );
    return sendOk(res, req, svc, { id: req.params.id, isRead: true });
  });

  router.put('/templates/:eventType', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'org:write') && !hasPermission(ctx.permissions, 'notification:send')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Insufficient permission to update templates');
    }
    const { subjectTemplate, bodyTemplate } = req.body as { subjectTemplate?: string; bodyTemplate?: string };
    if (!subjectTemplate || !bodyTemplate) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'subjectTemplate and bodyTemplate are required');
    }
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO notif_templates (id, organization_id, event_type, subject_template, body_template, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(organization_id, event_type) DO UPDATE SET
        subject_template = excluded.subject_template,
        body_template = excluded.body_template,
        updated_at = excluded.updated_at
    `).run(`ntpl_${crypto.randomUUID()}`, ctx.organizationId, req.params.eventType, subjectTemplate, bodyTemplate, now);

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'notification_template.updated',
      resourceType: 'notification_template',
      resourceId: req.params.eventType,
      correlationId: req.correlationId || 'cor_unknown',
    });

    return sendOk(res, req, svc, { eventType: req.params.eventType, updatedAt: now });
  });

  return router;
}
