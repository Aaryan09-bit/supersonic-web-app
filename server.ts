import 'dotenv/config';
import express from 'express';
import compression from 'compression';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createApiRouter } from './src/server/routes.ts';
import {
  overloadGuardMiddleware,
  requestTimeoutMiddleware,
} from './src/server/middleware.ts';
import { closeDatabaseGracefully } from './src/server/db.ts';
import {
  startTestSchedulerDaemon,
  stopTestSchedulerDaemon,
} from './src/server/testSchedulerService.ts';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Compress JSON & static payloads to reduce bandwidth under 500+ concurrent users
  app.use(compression({ threshold: 1024 }));

  app.use(express.json({ limit: '4mb' }));
  app.use(express.urlencoded({ extended: true, limit: '4mb' }));

  // Resilience guards on API routes: overload protection & per-request timeouts
  app.use('/api', overloadGuardMiddleware());
  app.use('/api', requestTimeoutMiddleware(25_000, 120_000));

  // Start background server-side scheduler & automatic 10-minute absent/lock enforcer
  startTestSchedulerDaemon(15_000);

  // Mount API routes
  app.use('/api', createApiRouter());

  // Structured API error handler (multer, JSON parse, unexpected errors)
  app.use(
    '/api',
    (
      err: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (res.headersSent) return;
      const status =
        err?.code === 'LIMIT_FILE_SIZE'
          ? 413
          : err?.status || (err?.type === 'entity.parse.failed' ? 400 : 500);
      res.status(status).json({
        error:
          status >= 500
            ? 'An unexpected server error occurred. Please retry in a moment.'
            : err?.message || 'Invalid API request.',
        retryable: status >= 500 || status === 429,
      });
    }
  );

  let viteServer: Awaited<ReturnType<typeof createViteServer>> | null = null;
  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    viteServer = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        etag: true,
        setHeaders(res, filePath) {
          if (filePath.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Listen with elevated TCP backlog (1024) for simultaneous 500-user traffic bursts
  const server = app.listen(PORT, '0.0.0.0', 1024, () => {
    console.log(
      `Super Sonic Computers Education server running on http://localhost:${PORT} (pid=${process.pid}, uv_threads=${process.env.UV_THREADPOOL_SIZE || 4})`
    );
  });

  // Tune HTTP Keep-Alive timeouts for high concurrency behind proxies / load balancers
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 130_000;
  server.maxRequestsPerSocket = 0;

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopTestSchedulerDaemon();
    console.log(`[Server] Received ${signal}, draining connections & flushing DB...`);

    const forceExitTimer = setTimeout(() => {
      server.closeAllConnections?.();
      closeDatabaseGracefully();
      process.exit(0);
    }, 1_500);
    forceExitTimer.unref();

    server.closeIdleConnections?.();
    server.close(async () => {
      try {
        if (viteServer) {
          await viteServer.close();
        }
      } catch {
        // Ignore Vite shutdown errors during exit
      }
      closeDatabaseGracefully();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  closeDatabaseGracefully();
  process.exit(1);
});
