import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { AppDatabase } from '../../database/runtime-db.ts';
import { DEFAULT_GRADING_SCALE } from '../configuration/index.ts';
import { buildDomainEvent, type DomainEventName } from '../event-contracts/index.ts';
import { redactSensitiveFields } from '../security/index.ts';
import type { ApiMeta, AuthenticatedContext, GradingRange } from '../shared-types/index.ts';

export interface GatewayRequest extends Request {
  correlationId?: string;
  authContext?: AuthenticatedContext;
}

type AsyncRouteHandler = (req: GatewayRequest, res: Response, next: NextFunction) => unknown;

/**
 * Wraps Express 4 HTTP route handlers so rejected promises from async DB queries
 * automatically propagate to the centralized API Gateway error handler.
 */
export function createServiceRouter(): Router {
  const router = express.Router();
  const methods = ['get', 'post', 'put', 'patch', 'delete'] as const;
  for (const method of methods) {
    const original = router[method].bind(router);
    (router as unknown as Record<string, (...args: unknown[]) => Router>)[method] = (
      pathArg: unknown,
      ...rawHandlers: unknown[]
    ) => {
      const wrapped = rawHandlers.map((fn) => {
        if (typeof fn !== 'function' || fn.length === 4) return fn;
        const handler = fn as AsyncRouteHandler;
        return (req: GatewayRequest, res: Response, next: NextFunction) => {
          Promise.resolve(handler(req, res, next)).catch(next);
        };
      });
      return (original as (...args: unknown[]) => Router)(pathArg, ...wrapped);
    };
  }
  return router;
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

export async function writeOutboxEvent(
  db: AppDatabase,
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
    await db.run(
      `INSERT OR IGNORE INTO evt_outbox_events (
        id, event_name, organization_id, correlation_id, idempotency_key,
        producer_service, payload_json, status, attempts, created_at, processed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'processed', 1, ?, ?)`,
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
    await db.run(
      `INSERT OR IGNORE INTO evt_processed_events (event_id, consumer_service, processed_at)
       VALUES (?, 'event-bus', ?)`,
      evt.eventId,
      evt.occurredAt,
    );
  } catch (err) {
    console.error('Outbox event insert failed:', err);
  }
  return evt;
}

export async function appendAuditLog(
  db: AppDatabase,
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
): Promise<void> {
  const safeMeta = redactSensitiveFields(params.metadata || {});
  await db.run(
    `INSERT INTO audit_logs (
      id, organization_id, actor_id, actor_email, action, resource_type,
      resource_id, correlation_id, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

export async function appendSecurityEvent(
  db: AppDatabase,
  params: {
    organizationId?: string;
    actorId?: string;
    eventType: string;
    severity: 'info' | 'warning' | 'high' | 'critical';
    correlationId: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await db.run(
    `INSERT INTO audit_security_events (
      id, organization_id, actor_id, event_type, severity, correlation_id, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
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

export async function getOrgGradingScale(db: AppDatabase, organizationId: string): Promise<GradingRange[]> {
  const row = await db.get<{ grading_scale_json: string }>(
    'SELECT grading_scale_json FROM org_settings WHERE organization_id = ?',
    organizationId,
  );
  if (!row) return DEFAULT_GRADING_SCALE;
  try {
    return JSON.parse(row.grading_scale_json) as GradingRange[];
  } catch {
    return DEFAULT_GRADING_SCALE;
  }
}
