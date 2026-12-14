import type { Request, Response } from 'express';
import type express from 'express';
import { getDatabase } from '../database/runtime-db.ts';
import { ensureSystemRbacInitialized } from '../database/bootstrap.ts';
import { createApiGateway } from '../apps/api-gateway/index.ts';

let gatewayPromise: Promise<express.Express> | null = null;

async function getServerlessGateway(): Promise<express.Express> {
  if (!gatewayPromise) {
    gatewayPromise = (async () => {
      const db = await getDatabase();
      await ensureSystemRbacInitialized(db);
      return createApiGateway(db);
    })().catch((err) => {
      gatewayPromise = null;
      throw err;
    });
  }
  return gatewayPromise;
}

export default async function handler(req: Request, res: Response) {
  try {
    const app = await getServerlessGateway();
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
