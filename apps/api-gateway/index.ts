import express, { type NextFunction, type Response } from 'express';
import type { AppDatabase } from '../../database/runtime-db.ts';
import { getRuntimeConfig, SERVICE_CATALOG } from '../../packages/configuration/index.ts';
import { createCorrelationId } from '../../packages/event-contracts/index.ts';
import { signServiceHeader } from '../../packages/security/index.ts';
import { sendError, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { buildAuthContext, createIdentityRouter, SESSION_COOKIE_NAME } from '../../services/identity-service/index.ts';
import { createOrganizationRouter } from '../../services/organization-service/index.ts';
import { createUserRouter } from '../../services/user-service/index.ts';
import { createCandidateRouter } from '../../services/candidate-service/index.ts';
import { createJobRouter } from '../../services/job-service/index.ts';
import { createQuestionBankRouter } from '../../services/question-bank-service/index.ts';
import { createInterviewRouter } from '../../services/interview-service/index.ts';
import { createMeetingRouter } from '../../services/meeting-service/index.ts';
import { createQuestionDeliveryRouter, type RoomBroadcaster } from '../../services/question-delivery-service/index.ts';
import { createAssessmentRouter } from '../../services/assessment-service/index.ts';
import { createEvaluationRouter } from '../../services/evaluation-service/index.ts';
import { createNotificationRouter } from '../../services/notification-service/index.ts';
import { createReportingRouter } from '../../services/reporting-service/index.ts';
import { createAuditRouter } from '../../services/audit-service/index.ts';
import { createAnalyticsRouter } from '../../services/analytics-service/index.ts';

function parseCookies(req: express.Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const cookies: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    cookies[k] = v;
  }
  return cookies;
}

// Sliding-window rate limiter per IP + route prefix
function createRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  return (req: GatewayRequest, res: Response, next: NextFunction) => {
    if (process.env.NODE_ENV === 'test') return next();
    const key = `${req.ip || 'local'}:${req.baseUrl}`;
    const now = Date.now();
    const timestamps = (buckets.get(key) || []).filter((t) => now - t < windowMs);
    if (timestamps.length >= maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      return sendError(res, req, 'api-gateway', 429, 'RATE_LIMITED', 'Too many requests. Please slow down.');
    }
    timestamps.push(now);
    buckets.set(key, timestamps);
    return next();
  };
}

export function createApiGateway(db: AppDatabase, broadcastToRoom?: RoomBroadcaster) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '8mb' }));

  // Parse cookies into req.cookies
  app.use((req, _res, next) => {
    (req as express.Request & { cookies: Record<string, string> }).cookies = parseCookies(req);
    next();
  });

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Correlation ID + Auth Context attachment
  app.use((req: GatewayRequest, res, next) => {
    const cid = (req.headers['x-correlation-id'] as string) || createCorrelationId();
    req.correlationId = cid;
    res.setHeader('X-Correlation-Id', cid);

    const cookieToken = (req as express.Request & { cookies?: Record<string, string> }).cookies?.[SESSION_COOKIE_NAME];
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = bearerToken || cookieToken || '';

    if (!token) {
      return next();
    }

    buildAuthContext(db, token)
      .then((ctx) => {
        req.authContext = ctx || undefined;
        next();
      })
      .catch(next);
  });

  // CSRF check for cookie-authenticated state-changing requests
  const verifyCsrf: express.RequestHandler = (req: GatewayRequest, res, next) => {
    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    const hasCookieAuth = Boolean(
      (req as express.Request & { cookies?: Record<string, string> }).cookies?.[SESSION_COOKIE_NAME],
    );
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    if (isMutating && hasCookieAuth && !hasBearer && process.env.NODE_ENV !== 'test') {
      const origin = req.headers.origin;
      const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
      const customHeader = req.headers['x-requested-with'];
      if (origin && host) {
        try {
          const originHost = new URL(origin).host;
          if (originHost !== host && !customHeader) {
            return sendError(res, req, 'api-gateway', 403, 'CSRF_BLOCKED', 'Cross-origin state mutation blocked');
          }
        } catch {
          return sendError(res, req, 'api-gateway', 403, 'CSRF_BLOCKED', 'Invalid Origin header');
        }
      }
    }
    next();
  };

  const requireAuth: express.RequestHandler = (req: GatewayRequest, res, next) => {
    if (!req.authContext) {
      return sendError(res, req, 'api-gateway', 401, 'UNAUTHORIZED', 'Authentication required');
    }
    // Sign internal service-to-service dispatch header
    req.headers['x-service-signature'] = signServiceHeader(
      'api-gateway',
      req.correlationId || 'cor_unknown',
      req.authContext.organizationId,
    );
    next();
  };

  const v1 = express.Router();
  v1.use(verifyCsrf);

  // Gateway & Microservice Health Registry
  v1.get('/health', (req: GatewayRequest, res, next) => {
    db.get<{ ok: number }>('SELECT 1 AS ok')
      .then((row) => {
        const cfg = getRuntimeConfig();
        res.json({
          success: true,
          data: {
            gateway: 'healthy',
            timestamp: new Date().toISOString(),
            database: {
              dialect: db.dialect,
              connected: Boolean(row?.ok === 1),
              persistence:
                db.dialect === 'postgres'
                  ? 'postgresql'
                  : process.env.VERCEL
                    ? 'ephemeral-sqlite-tmp'
                    : 'local-sqlite',
              postgresConfigured: Boolean(cfg.databaseUrl),
            },
            services: SERVICE_CATALOG.map((s) => ({
              name: s.name,
              displayName: s.displayName,
              schema: s.schema,
              basePath: s.basePath,
              status: 'healthy',
            })),
          },
          meta: { correlationId: req.correlationId || 'cor_health', timestamp: new Date().toISOString() },
        });
      })
      .catch(next);
  });

  // OpenAPI 3.1 Specification
  v1.get('/openapi.json', (_req, res) => {
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'TalentGrid Interview Management & Assessment Platform API',
        version: '1.0.0',
        description: 'Versioned REST API Gateway routing across 15 domain-owned microservices.',
      },
      servers: [{ url: '/api/v1' }],
      paths: Object.fromEntries(
        SERVICE_CATALOG.filter((s) => s.name !== 'api-gateway').map((s) => [
          s.basePath.replace('/api/v1', ''),
          {
            get: {
              summary: `${s.displayName} endpoint`,
              description: s.description,
              responses: { '200': { description: 'Standardized API envelope' } },
            },
          },
        ]),
      ),
    });
  });

  // Public / Auth routes (rate-limited)
  v1.use('/auth', createRateLimiter(60, 60_000), createIdentityRouter(db));

  // Authenticated tenant-scoped microservice routes
  v1.use('/organizations', requireAuth, createOrganizationRouter(db));
  v1.use('/users', requireAuth, createUserRouter(db));
  v1.use('/candidates', requireAuth, createCandidateRouter(db));
  v1.use('/jobs', requireAuth, createJobRouter(db));
  const qbRouter = createQuestionBankRouter(db);
  v1.use('/questions', requireAuth, qbRouter);
  v1.use('/question-collections', requireAuth, (req, res, next) => {
    req.url = `/collections${req.url === '/' ? '' : req.url}`;
    qbRouter(req, res, next);
  });
  v1.use('/interviews', requireAuth, createInterviewRouter(db));
  v1.use('/meetings', requireAuth, createMeetingRouter(db, broadcastToRoom));
  v1.use('/question-delivery', requireAuth, createQuestionDeliveryRouter(db, broadcastToRoom));
  v1.use('/assessments', requireAuth, createAssessmentRouter(db));
  v1.use('/evaluations', requireAuth, createEvaluationRouter(db));
  v1.use('/notifications', requireAuth, createNotificationRouter(db));
  v1.use('/reports', requireAuth, createReportingRouter(db));
  v1.use('/analytics', requireAuth, createAnalyticsRouter(db));
  v1.use('/audit', requireAuth, createAuditRouter(db));

  app.use('/api/v1', v1);

  // Centralized error handler
  app.use((err: unknown, req: GatewayRequest, res: Response, _next: NextFunction) => {
    console.error('API Gateway unhandled error:', err);
    return sendError(res, req, 'api-gateway', 500, 'INTERNAL_ERROR', 'An unexpected server error occurred.');
  });

  return app;
}
