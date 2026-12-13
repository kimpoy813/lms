#!/usr/bin/env node
// `prisma migrate deploy`, with the name of the installation's first school.
//
// A fresh database gets one school ("Main school"). A deployment that already knows what it is
// can name it: DISCENDA_SCHOOL_NAME and DISCENDA_SCHOOL_CODE in the environment. Migration
// 20261211000000 reads them from the session it runs in (`discenda.school_name`,
// `discenda.school_code`); the adapter in prisma/js-engine-adapter.js sets them on every
// connection it opens when DISCENDA_DEPLOY_SQL is present. Without them this is exactly
// `prisma migrate deploy`, and the school keeps its placeholder name until an administrator
// renames it in the app.
//
// Used by scripts/vercel-build.mjs and by `npm run db:deploy`.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(backend, 'package.json'));
const prisma = require.resolve('prisma/build/index.js');

const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const statements = [
  process.env.DISCENDA_SCHOOL_NAME?.trim() ? `SET discenda.school_name = ${quote(process.env.DISCENDA_SCHOOL_NAME.trim())}` : '',
  process.env.DISCENDA_SCHOOL_CODE?.trim() ? `SET discenda.school_code = ${quote(process.env.DISCENDA_SCHOOL_CODE.trim())}` : '',
].filter(Boolean);

const result = spawnSync(process.execPath, [prisma, 'migrate', 'deploy'], {
  cwd: backend,
  stdio: 'inherit',
  env: { ...process.env, DISCENDA_DEPLOY_SQL: statements.join('; ') },
});
process.exit(result.status ?? 1);
