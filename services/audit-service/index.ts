import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { sendOk, sendError, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';

export function createAuditRouter(db: DatabaseSync) {
  const router = express.Router();
  const svc = 'audit-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'audit' });
  });

  router.get('/', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'audit:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing audit:read permission');
    }

    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 25)));
    const actionFilter = typeof req.query.action === 'string' ? req.query.action.trim() : '';
    const resourceType = typeof req.query.resourceType === 'string' ? req.query.resourceType.trim() : '';
    const orgScope = ctx.isSuperAdmin && typeof req.query.organizationId === 'string' && req.query.organizationId
      ? req.query.organizationId
      : ctx.organizationId;

    const conditions: string[] = ['organization_id = ?'];
    const params: (string | number)[] = [orgScope];

    if (actionFilter) {
      conditions.push('action LIKE ?');
      params.push(`%${actionFilter}%`);
    }
    if (resourceType) {
      conditions.push('resource_type = ?');
      params.push(resourceType);
    }

    const where = conditions.join(' AND ');
    const countRow = db.prepare(`SELECT COUNT(*) as total FROM audit_logs WHERE ${where}`).get(...params) as { total: number };
    const rows = db
      .prepare(`SELECT * FROM audit_logs WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize);

    const securityEvents = db
      .prepare('SELECT * FROM audit_security_events WHERE organization_id = ? OR organization_id IS NULL ORDER BY created_at DESC LIMIT 25')
      .all(orgScope);

    return sendOk(res, req, svc, { logs: rows, securityEvents }, {
      page,
      pageSize,
      total: countRow.total,
      totalPages: Math.max(1, Math.ceil(countRow.total / pageSize)),
    });
  });

  return router;
}
