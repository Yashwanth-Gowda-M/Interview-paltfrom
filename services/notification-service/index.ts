import crypto from 'node:crypto';
import type { AppDatabase } from '../../database/runtime-db.ts';
import { getRuntimeConfig } from '../../packages/configuration/index.ts';
import {
  appendAuditLog,
  createServiceRouter,
  sendError,
  sendOk,
  writeOutboxEvent,
  type GatewayRequest,
} from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';

export async function dispatchTransactionalEmail(
  db: AppDatabase,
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
  const existing = await db.get<{ id: string; status: string; provider: string }>(
    'SELECT id, status, provider FROM notif_notifications WHERE idempotency_key = ?',
    idempotencyKey,
  );
  if (existing) {
    return { notificationId: existing.id, status: existing.status, provider: existing.provider, previewDelivered: !cfg.resendApiKey };
  }

  const notificationId = `ntf_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  let status = 'queued';
  const provider = cfg.resendApiKey ? 'resend' : 'preview-sandbox';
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

  await db.run(
    `INSERT INTO notif_notifications (
      id, organization_id, recipient_user_id, recipient_email, event_type,
      subject, body_preview, status, provider, provider_message_id, idempotency_key, is_read, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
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

  await db.run(
    `INSERT INTO notif_delivery_logs (id, notification_id, attempt_number, status, response_payload, created_at)
     VALUES (?, ?, 1, ?, ?, ?)`,
    `ndl_${crypto.randomUUID()}`,
    notificationId,
    status,
    responsePayload,
    now,
  );

  await writeOutboxEvent(db, {
    eventName: 'notification.dispatched',
    organizationId: params.organizationId,
    correlationId: params.correlationId,
    producerService: 'notification-service',
    payload: { notificationId, eventType: params.eventType, status, provider },
  });

  return { notificationId, status, provider, previewDelivered: !cfg.resendApiKey };
}

export function createNotificationRouter(db: AppDatabase) {
  const router = createServiceRouter();
  const svc = 'notification-service';

  router.get('/health', (_req, res) => {
    res.json({
      service: svc,
      status: 'healthy',
      schema: 'notification',
      resendConfigured: Boolean(getRuntimeConfig().resendApiKey),
    });
  });

  router.get('/', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const notifications = await db.all(
      `SELECT * FROM notif_notifications
       WHERE organization_id = ? AND (recipient_user_id = ? OR recipient_email = ? OR ? = 1)
       ORDER BY created_at DESC LIMIT 60`,
      ctx.organizationId,
      ctx.userId,
      ctx.email,
      hasPermission(ctx.permissions, 'notification:send') ? 1 : 0,
    );

    const templates = await db.all(
      'SELECT * FROM notif_templates WHERE organization_id = ? ORDER BY event_type ASC',
      ctx.organizationId,
    );

    return sendOk(res, req, svc, {
      notifications,
      templates,
      resendConfigured: Boolean(getRuntimeConfig().resendApiKey),
    });
  });

  router.patch('/:id/read', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    await db.run(
      'UPDATE notif_notifications SET is_read = 1 WHERE id = ? AND organization_id = ?',
      req.params.id,
      ctx.organizationId,
    );
    return sendOk(res, req, svc, { id: req.params.id, isRead: true });
  });

  router.put('/templates/:eventType', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'org:write') && !hasPermission(ctx.permissions, 'notification:send')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Insufficient permission to update templates');
    }
    const { subjectTemplate, bodyTemplate } = req.body as { subjectTemplate?: string; bodyTemplate?: string };
    if (!subjectTemplate || !bodyTemplate) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'subjectTemplate and bodyTemplate are required');
    }
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO notif_templates (id, organization_id, event_type, subject_template, body_template, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(organization_id, event_type) DO UPDATE SET
         subject_template = excluded.subject_template,
         body_template = excluded.body_template,
         updated_at = excluded.updated_at`,
      `ntpl_${crypto.randomUUID()}`,
      ctx.organizationId,
      req.params.eventType,
      subjectTemplate,
      bodyTemplate,
      now,
    );

    await appendAuditLog(db, {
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
