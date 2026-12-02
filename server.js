import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const compiledServerPath = path.resolve(rootDir, 'dist', 'server.mjs');
const builtFrontendPath = path.resolve(rootDir, 'dist', 'index.html');

// When launched via `node server.js` (e.g. Hostinger Node.js Web App),
// always serve the compiled production build when dist/index.html exists.
if (fs.existsSync(builtFrontendPath)) {
  process.env.NODE_ENV = 'production';
}

if (fs.existsSync(compiledServerPath)) {
  await import(pathToFileURL(compiledServerPath).href);
} else {
  const { register } = await import('tsx/esm/api');
  register();
  await import('./server.ts');
}
