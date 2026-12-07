import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const requiredEnvironmentKeys = [
  'VITE_AUTH0_DOMAIN',
  'VITE_AUTH0_CLIENT_ID',
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
  'VITE_FIREBASE_MEASUREMENT_ID',
  'VITE_FULL_ENDPOINT',
  'VITE_ORDER_PHOTOS_ENABLED',
];

export function checkEnvironment(env) {
  const missing = requiredEnvironmentKeys.filter((key) => !env[key]?.trim());
  if (missing.length) throw new Error(`Missing frontend configuration: ${missing.join(', ')}`);
  if (env.VITE_FIREBASE_PROJECT_ID !== 'caribbean-goods-db') {
    throw new Error('The frontend must use the existing production Firebase project.');
  }
  if (env.VITE_FULL_ENDPOINT.replace(/\/+$/, '') !== 'https://carbnodes.info') {
    throw new Error('The frontend must use the existing HTTPS production backend.');
  }
  if (env.VITE_ORDER_PHOTOS_ENABLED !== 'true') {
    throw new Error('Order photos must remain enabled in this production deployment.');
  }
}

export function checkOutput(directory) {
  const files = [];
  const forbiddenDirectory = new Set(['.git', '.aws', 'node_modules', 'backend', 'docs', 'src']);

  function visit(current, relative = '') {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const name = path.posix.join(relative, entry.name);
      const absolute = path.join(current, entry.name);
      const lowerName = entry.name.toLowerCase();
      if (entry.isSymbolicLink()) throw new Error(`Symlink cannot be published: ${name}`);
      if (entry.isDirectory()) {
        if (forbiddenDirectory.has(lowerName)) throw new Error(`Private directory in dist: ${name}`);
        visit(absolute, name);
        continue;
      }
      if (!entry.isFile()) throw new Error(`Unsupported build output: ${name}`);
      if (/^\.env(?:\.|$)/i.test(entry.name)
        || /\.(pem|key|p12|pfx|map)$/i.test(entry.name)
        || /^(credentials|credentials\.json)$/i.test(entry.name)
        || (/\.json$/i.test(entry.name) && /firebase-adminsdk|service[-_]?account/i.test(entry.name))) {
        throw new Error(`Private or source file in dist: ${name}`);
      }
      if (/\.(js|json|html|css|txt)$/i.test(entry.name)) {
        const content = fs.readFileSync(absolute, 'utf8');
        if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(content)) {
          throw new Error(`Private key found in build output: ${name}`);
        }
      }
      files.push(name);
    }
  }

  visit(directory);
  if (!files.includes('index.html') || fs.statSync(path.join(directory, 'index.html')).size === 0) {
    throw new Error('The build must contain a nonempty index.html.');
  }
  if (!files.some((name) => name.startsWith('assets/') && name.endsWith('.js'))) {
    throw new Error('The build must contain compiled JavaScript in assets/.');
  }
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === 'environment') {
      const { loadEnv } = await import('vite');
      checkEnvironment(loadEnv('production', process.cwd(), 'VITE_'));
      console.log('Production frontend configuration verified. No configuration values were printed.');
    } else if (process.argv[2] === 'output') {
      const files = checkOutput(path.resolve('dist'));
      console.log(`Verified ${files.length} public frontend files.`);
    } else {
      throw new Error('Usage: node scripts/check-frontend-deployment.mjs environment|output');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
