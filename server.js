import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.on('uncaughtException', (err) => {
  console.error('[Sentinela] Uncaught exception:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Sentinela] Unhandled rejection:', reason);
});

const rootDir = path.dirname(fileURLToPath(import.meta.url));
process.env.SENTINELA_ROOT = rootDir;

const compiledServerPath = path.resolve(rootDir, 'dist', 'server.cjs');
const builtFrontendPath = path.resolve(rootDir, 'dist', 'index.html');

if (fs.existsSync(builtFrontendPath)) {
  process.env.NODE_ENV = 'production';
}

if (fs.existsSync(compiledServerPath)) {
  const require = createRequire(import.meta.url);
  require(compiledServerPath);
} else {
  (async () => {
    try {
      const { register } = await import('tsx/esm/api');
      register();
      await import(pathToFileURL(path.resolve(rootDir, 'server.ts')).href);
    } catch (err) {
      console.error('[Sentinela] Falha ao iniciar servidor:', err);
      process.exit(1);
    }
  })();
}
