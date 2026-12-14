import type { Request, Response } from 'express';
import type express from 'express';
import { getDatabase } from '../database/runtime-db.ts';
import { ensureSystemRbacInitialized } from '../database/bootstrap.ts';
import { createApiGateway } from '../apps/api-gateway/index.ts';

let cachedApp: express.Express | null = null;
let initError: Error | null = null;

function getServerlessGateway(): express.Express {
  if (cachedApp) return cachedApp;
  if (initError) throw initError;

  try {
    const db = getDatabase();
    ensureSystemRbacInitialized(db);
    cachedApp = createApiGateway(db);
    return cachedApp;
  } catch (err) {
    initError = err instanceof Error ? err : new Error(String(err));
    throw initError;
  }
}

export default function handler(req: Request, res: Response) {
  try {
    const app = getServerlessGateway();
    return app(req, res);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Serverless gateway initialization failed';
    console.error('Vercel API handler error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        error: {
          code: 'SERVER_INIT_ERROR',
          message,
        },
      });
    }
    return undefined;
  }
}
