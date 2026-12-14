import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { getDatabase } from './database/runtime-db.ts';
import { ensureSystemRbacInitialized } from './database/bootstrap.ts';
import { createApiGateway } from './apps/api-gateway/index.ts';
import { attachRealtimeWebSocketServer } from './apps/api-gateway/realtime-ws.ts';

async function startServer() {
  const db = await getDatabase();
  await ensureSystemRbacInitialized(db);

  const rootApp = express();
  const httpServer = http.createServer(rootApp);

  const { broadcastToRoom } = attachRealtimeWebSocketServer(httpServer, db);
  const apiGateway = createApiGateway(db, broadcastToRoom);
  rootApp.use(apiGateway);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    rootApp.use(vite.middlewares);
  } else {
    const distDir = path.resolve('dist');
    rootApp.use(express.static(distDir));
    rootApp.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`TalentGrid API Gateway & App listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
