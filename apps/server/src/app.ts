import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config';
import { pool } from './db';
import { AppError } from './errors';
import { asyncHandler } from './lib/async-handler';
import { errorHandler, notFoundHandler } from './middleware/error';
import { authRouter } from './routes/auth';
import { createDocumentsRouter, type DocumentLifecycleListener } from './routes/documents';
import { invitationsRouter } from './routes/invitations';
import { createWorkspacesRouter, type WorkspaceLifecycleListener } from './routes/workspaces';

export interface CreateAppOptions {
  workspaceListener?: WorkspaceLifecycleListener;
  documentListener?: DocumentLifecycleListener;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // Allow non-browser clients (curl, health checks, server-to-server).
        if (!origin || config.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, 'cors_not_allowed', 'Origin not allowed'));
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.get(
    '/health',
    asyncHandler(async (_req, res) => {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', db: 'up' });
    }),
  );

  app.use('/api/auth', authRouter);
  app.use('/api/workspaces', createWorkspacesRouter(options.workspaceListener));
  app.use(
    '/api/workspaces/:workspaceId/documents',
    createDocumentsRouter(options.documentListener),
  );
  app.use('/api/invitations', invitationsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
