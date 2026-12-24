import { createServer } from 'node:http';
import { createApp } from './app';
import { COLLAB_WS_PATH, createCollabServer } from './collab';
import { config } from './config';
import { pool } from './db';
import { logger } from './logger';

const collab = createCollabServer();

const app = createApp({
  workspaceListener: {
    onMemberRoleChanged: (workspaceId, userId, role) => {
      collab.updateUserRoleInWorkspace(workspaceId, userId, role);
    },
    onMemberRemoved: (workspaceId, userId) => {
      collab.disconnectUserFromWorkspace(workspaceId, userId);
    },
  },
  documentListener: {
    onDocumentArchived: (documentId) => collab.closeDocument(documentId),
    onDocumentDeleted: (documentId) => collab.closeDocument(documentId),
  },
});

const server = createServer(app);
collab.attach(server);

server.listen(config.PORT, () => {
  logger.info(
    { port: config.PORT, env: config.NODE_ENV, wsPath: COLLAB_WS_PATH },
    'API and collaboration server listening',
  );
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info({ signal }, 'Shutting down');
  const forceTimer = setTimeout(() => process.exit(1), 10_000);
  forceTimer.unref();

  try {
    await collab.destroy();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await pool.end();
    process.exit(0);
  } catch (error) {
    logger.error({ error }, 'Error during shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
