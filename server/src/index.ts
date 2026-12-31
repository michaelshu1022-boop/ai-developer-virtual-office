import { resolve } from 'node:path';
import { createApp } from './app.js';
import { resolveServerPackageRoot } from './db/database.js';

const serverPackageRoot = resolveServerPackageRoot(import.meta.url);
const defaultDbPath =
  process.env.OFFICE_DB_PATH ||
  resolve(serverPackageRoot, 'data', 'office.db');

const workspaceRoot =
  process.env.OFFICE_WORKSPACE_ROOT ||
  resolve(serverPackageRoot, '..');

const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

async function main() {
  const { app } = await createApp({
    dbPath: defaultDbPath,
    defaultWorkspacePath: workspaceRoot,
    logger: true,
  });

  const shutdown = async () => {
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: PORT, host: HOST });
  console.log(`[VirtualOffice] Server listening at http://localhost:${PORT} (WS: ws://localhost:${PORT}/ws)`);
}

main().catch((err) => {
  console.error('[VirtualOffice] Failed to start server:', err);
  process.exit(1);
});
