const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

process.on('uncaughtException', (err) => {
  console.error('[Sentinela] Uncaught exception:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Sentinela] Unhandled rejection:', reason);
});

const rootDir = __dirname;
process.env.SENTINELA_ROOT = rootDir;

const compiledServerPath = path.resolve(rootDir, 'dist', 'server.cjs');
const builtFrontendPath = path.resolve(rootDir, 'dist', 'index.html');

if (fs.existsSync(builtFrontendPath)) {
  process.env.NODE_ENV = 'production';
}

if (fs.existsSync(compiledServerPath)) {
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
