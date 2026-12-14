import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Request, Response } from 'express';
import { DEFAULT_GRADING_SCALE } from '../configuration/index.ts';
import { buildDomainEvent, type DomainEventName } from '../event-contracts/index.ts';
import { redactSensitiveFields } from '../security/index.ts';
import type { ApiMeta, AuthenticatedContext, GradingRange } from '../shared-types/index.ts';

export interface GatewayRequest extends Request {
  correlationId?: string;
  authContext?: AuthenticatedContext;
}

export function buildMeta(req: GatewayRequest, service: string, extra?: Partial<ApiMeta>): ApiMeta {
  return {
    correlationId: req.correlationId || 'cor_unknown',
    timestamp: new Date().toISOString(),
    service,
    ...extra,
  };
}

export function sendOk<T>(res: Response, req: GatewayRequest, service: string, data: T, extraMeta?: Partial<ApiMeta>, statusCode = 200) {
  return res.status(statusCode).json({
    success: true,
    data,
    meta: buildMeta(req, service, extraMeta),
  });
}

export function sendError(
  res: Response,
  req: GatewayRequest,
  service: string,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
) {
  return res.status(statusCode).json({
    success: false,
    error: { code, message, details },
    meta: buildMeta(req, service),
  });
}

export function writeOutboxEvent(
  db: DatabaseSync,
  params: {
    eventName: DomainEventName;
    organizationId: string;
    correlationId: string;
    producerService: string;
    idempotencyKey?: string;
    payload: Record<string, unknown>;
  },
) {
  const evt = buildDomainEvent({
    ...params,
    payload: redactSensitiveFields(params.payload),
  });
  try {
    db.prepare(`
      INSERT OR IGNORE INTO evt_outbox_events (
        id, event_name, organization_id, correlation_id, idempotency_key,
        producer_service, payload_json, status, attempts, created_at, processed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'processed', 1, ?, ?)
    `).run(
      evt.eventId,
      evt.eventName,
      evt.organizationId,
      evt.correlationId,
      evt.idempotencyKey,
      evt.producerService,
      JSON.stringify(evt.payload),
      evt.occurredAt,
      evt.occurredAt,
    );
    db.prepare(`
      INSERT OR IGNORE INTO evt_processed_events (event_id, consumer_service, processed_at)
      VALUES (?, 'event-bus', ?)
    `).run(evt.eventId, evt.occurredAt);
  } catch (err) {
    console.error('Outbox event insert failed:', err);
  }
  return evt;
}

export function appendAuditLog(
  db: DatabaseSync,
  params: {
    organizationId: string;
    actorId: string;
    actorEmail?: string;
    action: string;
    resourceType: string;
    resourceId: string;
    correlationId: string;
    metadata?: Record<string, unknown>;
  },
) {
  const safeMeta = redactSensitiveFields(params.metadata || {});
  db.prepare(`
    INSERT INTO audit_logs (
      id, organization_id, actor_id, actor_email, action, resource_type,
      resource_id, correlation_id, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `aud_${crypto.randomUUID()}`,
    params.organizationId,
    params.actorId,
    params.actorEmail || '',
    params.action,
    params.resourceType,
    params.resourceId,
    params.correlationId,
    JSON.stringify(safeMeta),
    new Date().toISOString(),
  );
}

export function appendSecurityEvent(
  db: DatabaseSync,
  params: {
    organizationId?: string;
    actorId?: string;
    eventType: string;
    severity: 'info' | 'warning' | 'high' | 'critical';
    correlationId: string;
    details?: Record<string, unknown>;
  },
) {
  db.prepare(`
    INSERT INTO audit_security_events (
      id, organization_id, actor_id, event_type, severity, correlation_id, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `sec_${crypto.randomUUID()}`,
    params.organizationId || null,
    params.actorId || null,
    params.eventType,
    params.severity,
    params.correlationId,
    JSON.stringify(redactSensitiveFields(params.details || {})),
    new Date().toISOString(),
  );
}

export function computeGrade(percentage: number, scale: GradingRange[] = DEFAULT_GRADING_SCALE): string {
  const clamped = Math.max(0, Math.min(100, Number(percentage.toFixed(2))));
  for (const range of scale) {
    if (range.inclusiveMax) {
      if (clamped >= range.minPercentage && clamped <= range.maxPercentage) return range.grade;
    } else {
      if (clamped >= range.minPercentage && clamped < range.maxPercentage) return range.grade;
    }
  }
  return clamped >= 100 ? 'A+' : 'F';
}

export function getOrgGradingScale(db: DatabaseSync, organizationId: string): GradingRange[] {
  const row = db.prepare('SELECT grading_scale_json FROM org_settings WHERE organization_id = ?').get(organizationId) as
    | { grading_scale_json: string }
    | undefined;
  if (!row) return DEFAULT_GRADING_SCALE;
  try {
    return JSON.parse(row.grading_scale_json) as GradingRange[];
  } catch {
    return DEFAULT_GRADING_SCALE;
  }
}
