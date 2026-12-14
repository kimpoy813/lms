// Hosting details that are easy to break without noticing: how a database URL turns into
// connection options, and whether vercel.json still matches what the application does.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { pgFieldsFromUrl, pgOptionsFromUrl } from '../../src/db/connection.js';
import { PYTHON_SANDBOX_PREFIX, pythonSandboxHeaders, webAppFileHeaders } from '../../src/lib/pythonSandbox.js';
import { isDatabaseUnavailable, isSchemaOutOfDate } from '../../src/middleware/errors.js';
import { allowsRequireOfEsModules, findRequiredEsModules } from '../../../scripts/required-es-modules.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('database connection options', () => {
  it('leaves a plain local URL alone', () => {
    const url = 'postgresql://postgres:postgres@127.0.0.1:5433/discenda';
    expect(pgOptionsFromUrl(url)).toEqual({ connectionString: url });
  });

  it('encrypts and checks the certificate when a hosted database asks for sslmode=require', () => {
    const options = pgOptionsFromUrl('postgresql://app:secret@ep-quiet-1.eu.aws.neon.tech/neondb?sslmode=require&channel_binding=require&connect_timeout=15');
    expect(options.ssl).toEqual({ rejectUnauthorized: true });
    expect(options.enableChannelBinding).toBe(true);
    // The TLS decisions are made here; node-postgres must not read them a second time.
    expect(options.connectionString).toBe('postgresql://app:secret@ep-quiet-1.eu.aws.neon.tech/neondb?connect_timeout=15');
  });

  it('skips the certificate check only when told to, and uses no TLS when told to', () => {
    expect(pgOptionsFromUrl('postgresql://u:p@db.internal/app?sslmode=no-verify').ssl).toEqual({ rejectUnauthorized: false });
    expect(pgOptionsFromUrl('postgresql://u:p@db.internal/app?sslmode=verify-full').ssl).toEqual({ rejectUnauthorized: true });
    expect(pgOptionsFromUrl('postgresql://u:p@db.internal/app?sslmode=disable').ssl).toBeUndefined();
    // Channel binding only means something on an encrypted connection.
    expect(pgOptionsFromUrl('postgresql://u:p@db.internal/app?channel_binding=require').enableChannelBinding).toBeUndefined();
  });

  it('passes unusual URLs through untouched', () => {
    const clientCert = 'postgresql://u:p@db.internal/app?sslmode=verify-full&sslcert=/etc/client.crt&sslkey=/etc/client.key';
    expect(pgOptionsFromUrl(clientCert)).toEqual({ connectionString: clientCert });
    expect(pgOptionsFromUrl('not a url')).toEqual({ connectionString: 'not a url' });
    const socket = 'postgresql:///app?host=/var/run/postgresql';
    expect(pgOptionsFromUrl(socket)).toEqual({ connectionString: socket });
  });

  it('gives the migration tool the same connection as separate fields', () => {
    expect(pgFieldsFromUrl('postgresql://app%40team:p%2Fss%3Aword@db.example.org:6543/school%20db?sslmode=require')).toEqual({
      host: 'db.example.org', port: 6543, user: 'app@team', password: 'p/ss:word', database: 'school db', ssl: { rejectUnauthorized: true },
    });
    expect(pgFieldsFromUrl('postgresql://postgres:postgres@127.0.0.1/discenda')).toEqual({ host: '127.0.0.1', port: 5432, user: 'postgres', password: 'postgres', database: 'discenda' });
  });
});

describe('a database that is away', () => {
  // The shapes are what Prisma, its PostgreSQL adapter and node-postgres really throw.
  const adapterError = (cause) => ({ code: 'P2010', meta: { driverAdapterError: { name: 'DriverAdapterError', cause } } });

  it('is recognised however the failure is reported', () => {
    expect(isDatabaseUnavailable({ code: 'P1001', message: "Can't reach database server at db:5432" })).toBe(true);
    expect(isDatabaseUnavailable({ code: 'P2024', message: 'Timed out fetching a new connection from the connection pool.' })).toBe(true);
    expect(isDatabaseUnavailable(adapterError({ kind: 'DatabaseNotReachable', host: 'db', port: 5432 }))).toBe(true);
    expect(isDatabaseUnavailable(adapterError({ kind: 'ConnectionClosed' }))).toBe(true);
    expect(isDatabaseUnavailable(adapterError({ kind: 'TooManyConnections', cause: 'sorry, too many clients already' }))).toBe(true);
    // PostgreSQL itself: "the database system is starting up", an administrator's shutdown, a lost connection.
    expect(isDatabaseUnavailable(adapterError({ kind: 'postgres', originalCode: '57P03' }))).toBe(true);
    expect(isDatabaseUnavailable(adapterError({ kind: 'postgres', originalCode: '57P01' }))).toBe(true);
    expect(isDatabaseUnavailable(adapterError({ kind: 'postgres', originalCode: '08006' }))).toBe(true);
    expect(isDatabaseUnavailable(new Error('timeout exceeded when trying to connect'))).toBe(true);
    expect(isDatabaseUnavailable(new Error('Connection terminated unexpectedly'))).toBe(true);
  });

  it('is not confused with a mistake in the request or in the configuration', () => {
    expect(isDatabaseUnavailable(adapterError({ kind: 'UniqueConstraintViolation', originalCode: '23505' }))).toBe(false);
    expect(isDatabaseUnavailable(adapterError({ kind: 'TableDoesNotExist', originalCode: '42P01', table: 'User' }))).toBe(false);
    // These do not go away by trying again, so they stay server errors with the cause in the log.
    expect(isDatabaseUnavailable(adapterError({ kind: 'AuthenticationFailed', originalCode: '28P01', user: 'app' }))).toBe(false);
    expect(isDatabaseUnavailable(adapterError({ kind: 'TlsConnectionError', reason: 'self-signed certificate' }))).toBe(false);
    expect(isDatabaseUnavailable({ code: 'P2025', message: 'Record not found' })).toBe(false);
    expect(isDatabaseUnavailable(new Error('boom'))).toBe(false);
    expect(isDatabaseUnavailable(null)).toBe(false);
  });

  it('is told apart from a database whose tables were never created or updated', () => {
    const missingTable = adapterError({ kind: 'TableDoesNotExist', originalCode: '42P01', table: 'SystemSetting' });
    expect(isSchemaOutOfDate(missingTable)).toBe(true);
    expect(isSchemaOutOfDate(adapterError({ kind: 'ColumnNotFound', originalCode: '42703', column: 'runtime' }))).toBe(true);
    expect(isSchemaOutOfDate({ code: 'P2021', message: 'The table `public.User` does not exist in the current database.' })).toBe(true);
    expect(isSchemaOutOfDate(adapterError({ kind: 'UniqueConstraintViolation', originalCode: '23505' }))).toBe(false);
    expect(isSchemaOutOfDate(adapterError({ kind: 'DatabaseNotReachable' }))).toBe(false);
    expect(isSchemaOutOfDate(new Error('boom'))).toBe(false);
  });
});

describe('readiness', () => {
  it('means the database answers and has the tables this version needs', async () => {
    const res = await request(createApp()).get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready', databaseMs: expect.any(Number) });
  });
});

describe('vercel.json', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const staticHeaders = Object.fromEntries(config.headers[0].headers.map((h) => [h.key.toLowerCase(), h.value]));

  it('gives the web app the same security headers the API sends', async () => {
    // On Vercel the pages come from the CDN, not from the API, so the headers are repeated in
    // vercel.json. This fails when one side changes without the other.
    const res = await request(createApp()).get('/healthz');
    const fromApi = Object.fromEntries(
      Object.entries(res.headers).filter(([name]) => /^(content-security-policy|permissions-policy|referrer-policy|origin-agent-cluster|cross-origin-|x-(?!request-id))/.test(name)),
    );
    expect(Object.keys(fromApi).length).toBeGreaterThanOrEqual(10);
    expect(staticHeaders).toEqual(fromApi);
  });

  it('keeps those headers away from API responses, which set their own', () => {
    // A stored file is served with a stricter policy than a page; a blanket header would undo it.
    // The frame for Python programs has a rule of its own (below).
    expect(config.headers[0].source).toBe('/((?!api$|api/|healthz$|readyz$|pyrunner/).*)');
  });

  it('shuts the frame that runs students’ Python programs off from the site, as the API does when it serves the web app', () => {
    const rule = config.headers[1];
    expect(rule.source).toBe(`${PYTHON_SANDBOX_PREFIX}(.*)`);
    const lower = (headers) => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
    // A page's headers, with the sandbox's own in place of three of them.
    expect(Object.fromEntries(rule.headers.map((h) => [h.key.toLowerCase(), h.value]))).toEqual({ ...staticHeaders, ...lower(pythonSandboxHeaders()) });
    expect(Object.keys(pythonSandboxHeaders()).sort()).toEqual(['Content-Security-Policy', 'Permissions-Policy', 'Referrer-Policy']);

    const policy = Object.fromEntries(pythonSandboxHeaders()['Content-Security-Policy'].split(';').map((directive) => { const [name, ...values] = directive.trim().split(/\s+/); return [name, values]; }));
    expect(policy.sandbox).toEqual(['allow-scripts']); // an origin of its own: no cookies, no storage, no same-origin anything
    expect(policy['default-src']).toEqual(["'none'"]);
    expect(policy['connect-src']).toEqual(["'none'"]); // no network for the program
    expect(policy['script-src']).not.toContain("'self'"); // nothing of the site is loaded as a script
    expect(policy['frame-ancestors']).toEqual(["'self'"]);
    expect(pythonSandboxHeaders('https://school.example')['Content-Security-Policy']).toContain('frame-ancestors https://school.example;');

    // Exactly the files below pyrunner/ get them, whatever the separator of the system.
    for (const file of ['pyrunner/frame.html', 'pyrunner\\frame.html']) expect(webAppFileHeaders(file, "'self'")).toEqual({ 'Cache-Control': 'no-cache', ...pythonSandboxHeaders() });
    expect(webAppFileHeaders('index.html', "'self'")).toEqual({ 'Cache-Control': 'no-cache' });
    expect(webAppFileHeaders('pyrunner.html', "'self'")).toEqual({ 'Cache-Control': 'no-cache' });
    expect(webAppFileHeaders('assets/pyodide.asm-abc123.wasm', "'self'")).toEqual({ 'Cache-Control': 'public, max-age=31536000, immutable' });
    expect(webAppFileHeaders('img/assets/logo.svg', "'self'")).toEqual({ 'Cache-Control': 'no-cache' });
    // An icon is asked of the server every time, so an installed app never keeps an old logo.
    for (const file of ['icons/icon-192-de601604.png', 'icons/maskable-512-5c1ddb38.png', 'icons/apple-touch-icon-ba0af44e.png', 'screenshots/desktop-wide.png']) {
      expect(webAppFileHeaders(file, "'self'")).toEqual({ 'Cache-Control': 'no-cache' });
    }

    // And the frame is where both sides expect it.
    expect(fs.existsSync(path.join(root, 'frontend', 'public', PYTHON_SANDBOX_PREFIX, 'frame.html'))).toBe(true);
    expect(fs.readFileSync(path.join(root, 'frontend', 'src', 'lib', 'pyRunner', 'sandbox.js'), 'utf8')).toContain('`${import.meta.env.BASE_URL}pyrunner/frame.html`');
  });

  it('sends the API paths and the health checks to the one function', () => {
    expect(config.rewrites.slice(0, 3)).toEqual([
      { source: '/api/(.*)', destination: '/api?__path=api/$1' },
      { source: '/healthz', destination: '/api?__path=healthz' },
      { source: '/readyz', destination: '/api?__path=readyz' },
    ]);
    expect(fs.existsSync(path.join(root, 'api', 'index.js'))).toBe(true);
    expect(Object.keys(config.functions)).toEqual(['api/index.js']);
  });

  it('ships the file the database client reads at run time but does not import', () => {
    // Vercel copies what the code imports. The query compiler is read from disk by its path, so
    // it has to be named; without it no query works.
    expect(config.functions['api/index.js'].includeFiles).toBe('node_modules/.prisma/client/query_compiler_bg.wasm');
    expect(fs.existsSync(path.join(root, config.functions['api/index.js'].includeFiles))).toBe(true);
  });

  it('schedules a call that the API answers', async () => {
    expect(config.crons).toEqual([{ path: '/api/internal/cron', schedule: expect.stringMatching(/^\d+ \d+ \* \* \*$/) }]);
    const res = await request(createApp()).get(config.crons[0].path);
    expect(res.status).not.toBe(404);
  });

  it('leaves .env files out of the function', () => {
    // A build made on somebody's own computer (`vercel build`) finds the developer's .env next to
    // the code, because the configuration names that path. It must not travel with the function.
    const excluded = /^\{(.+)\}$/.exec(config.functions['api/index.js'].excludeFiles)[1].split(',');
    expect(excluded).toEqual(expect.arrayContaining(['.env', '.env.*', 'backend/.env', 'backend/.env.*']));
    // Nothing the function needs is under these.
    expect(excluded.filter((pattern) => !pattern.includes('.env'))).toEqual(['frontend/**', 'e2e/**', 'docs/**']);
  });
});

describe('.env files', () => {
  const before = { NODE_ENV: process.env.NODE_ENV, VERCEL: process.env.VERCEL };
  afterEach(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.restoreAllMocks();
    vi.resetModules();
  });

  /** Which files the configuration reads when it is loaded in this environment. */
  async function filesRead(vars) {
    Object.assign(process.env, vars);
    const read = vi.spyOn(process, 'loadEnvFile').mockImplementation(() => {});
    vi.resetModules();
    await import('../../src/config/env.js');
    return read.mock.calls.map(([file]) => path.relative(root, file));
  }

  it('are read on a server, the one of the API first', async () => {
    delete process.env.VERCEL;
    expect(await filesRead({ NODE_ENV: 'development' })).toEqual([path.join('backend', '.env'), '.env']);
  });

  it('are never read on Vercel, where the project’s settings are the configuration', async () => {
    // Also not one that came along inside the function: with development settings in it
    // (cookies without "Secure", a folder for uploads that cannot be written) it would undo the site.
    expect(await filesRead({ NODE_ENV: 'development', VERCEL: '1' })).toEqual([]);
    expect(await filesRead({ NODE_ENV: 'production', VERCEL: '1' })).toEqual([]);
  });

  it('are not read by the tests', async () => {
    delete process.env.VERCEL;
    expect(await filesRead({ NODE_ENV: 'test' })).toEqual([]);
  });
});

describe('dependencies that load an ES module with require()', () => {
  // Vercel's Node.js runtime refuses that unless NODE_OPTIONS=--experimental-require-module is
  // set; a function that needs it does not start. The build step stops on what this finds.
  function install(dir, files) {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(dir, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    }
  }

  it('finds them among what a package installs for running, and nothing else', () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'required-es-modules-'));
    try {
      install(app, {
        'package.json': { name: 'app', type: 'module', dependencies: { old: '*', modern: '*' }, devDependencies: { tool: '*' } },
        // CommonJS that requires: an ES-module-only package (twice), one with a CommonJS build,
        // a CommonJS one, and one that is not installed.
        'node_modules/old/package.json': { name: 'old', dependencies: { modern: '*', both: '*', plain: '*' } },
        'node_modules/old/index.js': "require('modern'); require('both'); require('plain'); require('missing'); module.exports = require('./lib/more');",
        'node_modules/old/lib/more.js': 'const again = require("modern"); const part = require("modern/part.js");',
        'node_modules/old/lib/imports.mjs': "import 'modern';",
        'node_modules/modern/package.json': { name: 'modern', type: 'module', main: 'index.js' },
        'node_modules/modern/index.js': 'export const x = 1;',
        'node_modules/modern/part.js': 'export const y = 2;',
        'node_modules/both/package.json': { name: 'both', type: 'module', exports: { '.': { import: './index.js', require: './index.cjs' } } },
        'node_modules/both/index.js': 'export const z = 3;',
        'node_modules/both/index.cjs': 'exports.z = 3;',
        'node_modules/plain/package.json': { name: 'plain' },
        'node_modules/plain/index.js': 'module.exports = 4;',
        // A development tool doing the same is not part of what runs.
        'node_modules/tool/package.json': { name: 'tool', dependencies: { modern: '*' } },
        'node_modules/tool/index.js': "require('modern');",
      });
      expect(findRequiredEsModules(app)).toEqual([
        { package: 'old', file: 'index.js', requires: 'modern' },
        { package: 'old', file: path.join('lib', 'more.js'), requires: 'modern/part.js' },
      ]);
    } finally {
      fs.rmSync(app, { recursive: true, force: true });
    }
  });

  it('recognises the setting that allows it', () => {
    expect(allowsRequireOfEsModules('--experimental-require-module')).toBe(true);
    expect(allowsRequireOfEsModules('--max-old-space-size=2048 --require-module')).toBe(true);
    expect(allowsRequireOfEsModules('--no-experimental-require-module')).toBe(false);
    expect(allowsRequireOfEsModules('')).toBe(false);
  });

  it('is documented for as long as this project needs it', () => {
    const found = findRequiredEsModules(path.join(root, 'backend'));
    const guide = fs.readFileSync(path.join(root, 'docs', 'DEPLOYMENT.md'), 'utf8');
    // When this list becomes empty, NODE_OPTIONS can leave the guide and the Vercel project.
    if (found.length > 0) expect(guide).toContain('NODE_OPTIONS=--experimental-require-module');
    for (const entry of found) expect(guide).toContain(entry.package);
  });
});

describe('PWABuilder readiness', () => {
  const publicDir = path.join(root, 'frontend', 'public');
  const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));

  it('provides a complete manifest with verified icons, maskables, screenshots, and shortcuts on disk', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8'));
    expect(manifest.id).toBe('/');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.lang).toBe('en');
    expect(manifest.dir).toBe('ltr');
    expect(manifest.prefer_related_applications).toBe(false);
    expect(manifest.launch_handler).toEqual({ client_mode: ['navigate-existing', 'auto'] });

    expect(manifest.icons.some((i) => i.sizes === '192x192' && i.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '192x192' && i.purpose === 'maskable')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);

    expect(manifest.screenshots.some((s) => s.form_factor === 'wide' && s.sizes === '1280x720')).toBe(true);
    expect(manifest.screenshots.some((s) => s.form_factor === 'narrow' && s.sizes === '390x844')).toBe(true);
    expect(manifest.shortcuts.every((s) => Array.isArray(s.icons) && s.icons.length > 0)).toBe(true);

    for (const entry of [...manifest.icons, ...manifest.screenshots, ...manifest.shortcuts.flatMap((s) => s.icons)]) {
      const rel = entry.src.replace(/^\/+/, '');
      expect(fs.existsSync(path.join(publicDir, rel))).toBe(true);
      // A name that does not change lets a browser keep an old logo; the icons carry a hash of
      // their content, so a new logo is a new address that nothing can have cached.
      if (entry.src.startsWith('/icons/') && entry.src !== '/icons/apple-touch-icon.png') expect(rel).toMatch(/-[0-9a-f]{8}\.png$/);
    }
    // The iOS home-screen icon is named in the pages, not the manifest; find it the way they do.
    const indexHtml = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
    const appleTouchIcon = indexHtml.match(/rel="apple-touch-icon"[^>]*href="([^"]+)"/)?.[1];
    expect(appleTouchIcon).toMatch(/^\/icons\/apple-touch-icon-[0-9a-f]{8}\.png$/);
    expect(fs.existsSync(path.join(publicDir, appleTouchIcon.replace(/^\/+/, '')))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, 'offline.html'))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, 'sw.js'))).toBe(true);
  });

  it('configures Vercel rewrites and PWA headers for assetlinks.json, sw.js, and manifest.webmanifest', () => {
    expect(config.rewrites).toContainEqual({ source: '/.well-known/assetlinks.json', destination: '/api?__path=.well-known/assetlinks.json' });
    const swHeader = config.headers.find((h) => h.source === '/sw.js');
    const manifestHeader = config.headers.find((h) => h.source === '/manifest.webmanifest');
    expect(swHeader.headers).toContainEqual({ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' });
    expect(manifestHeader.headers).toContainEqual({ key: 'Content-Type', value: 'application/manifest+json; charset=utf-8' });

    // The CDN revalidates the app's icons and screenshots instead of holding them for a year, so a
    // replaced logo reaches an installed app as soon as the deploy is live.
    for (const source of ['/icons/(.*)', '/screenshots/(.*)']) {
      expect(config.headers.find((h) => h.source === source)?.headers).toContainEqual({ key: 'Cache-Control', value: 'no-cache' });
    }
    // Files whose content changes get no immutable caching; the hashed build assets keep theirs.
    const cachesLongest = (source) => config.headers.find((h) => h.source === source)?.headers?.some((h) => h.key === 'Cache-Control' && h.value.includes('immutable'));
    expect(cachesLongest('/icons/(.*)')).toBeFalsy();
    expect(cachesLongest('/assets/(.*)')).toBe(true);
  });

  it('serves /.well-known/assetlinks.json cleanly before and after TWA signing configuration', async () => {
    const emptyRes = await request(createApp()).get('/.well-known/assetlinks.json');
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual([]);

    const prevPkg = process.env.ANDROID_TWA_PACKAGE;
    const prevSha = process.env.ANDROID_TWA_SHA256;
    try {
      process.env.ANDROID_TWA_PACKAGE = 'app.discenda.lms';
      process.env.ANDROID_TWA_SHA256 = 'AA:BB:CC, 11:22:33';
      vi.resetModules();
      const { createApp: createFreshApp } = await import('../../src/app.js');
      const res = await request(createFreshApp()).get('/.well-known/assetlinks.json');
      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'app.discenda.lms',
            sha256_cert_fingerprints: ['AA:BB:CC', '11:22:33'],
          },
        },
      ]);
    } finally {
      if (prevPkg === undefined) delete process.env.ANDROID_TWA_PACKAGE;
      else process.env.ANDROID_TWA_PACKAGE = prevPkg;
      if (prevSha === undefined) delete process.env.ANDROID_TWA_SHA256;
      else process.env.ANDROID_TWA_SHA256 = prevSha;
      vi.resetModules();
    }
  });

  it('normalizes VAPID keys and derives an Apple-compatible HTTPS VAPID_SUBJECT from APP_URL', async () => {
    const prev = {
      VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
      VAPID_SUBJECT: process.env.VAPID_SUBJECT,
      APP_URL: process.env.APP_URL,
    };
    try {
      process.env.VAPID_PUBLIC_KEY = '"BEl6+Test/Key=="';
      process.env.VAPID_PRIVATE_KEY = 'UUxI+Priv/Key=';
      delete process.env.VAPID_SUBJECT;
      process.env.APP_URL = 'https://discenda.example.edu/';
      vi.resetModules();
      const { env: freshEnv } = await import('../../src/config/env.js');
      expect(freshEnv.push).toEqual({
        configured: true,
        publicKey: 'BEl6-Test_Key',
        privateKey: 'UUxI-Priv_Key',
        subject: 'https://discenda.example.edu',
      });
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      vi.resetModules();
    }
  });
});
