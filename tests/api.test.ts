// HTTP-level tests that never reach the database: they cover routing, the auth guard and
// request validation, which all reject before any query runs.
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let server: Server;
let base: string;
let publicDir: string;

beforeAll(async () => {
  process.env.JWT_SECRET ??= 'test-secret-for-vitest-only-0123456789abcdef';
  // A placeholder URL is enough: these requests are rejected before any query.
  process.env.DATABASE_URL ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
  const { createApp } = await import('../src/create-app.js');
  // A stand-in for the Vite build, so these tests don't depend on `npm run build`.
  publicDir = await mkdtemp(path.join(tmpdir(), 'admin-public-'));
  await mkdir(path.join(publicDir, 'assets'));
  await writeFile(path.join(publicDir, 'index.html'), '<!doctype html><div id="app"></div>');
  await writeFile(path.join(publicDir, 'assets', 'app.js'), 'console.log(1)');
  server = createApp({ publicDir }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(publicDir, { recursive: true, force: true });
});

describe('routing', () => {
  it('serves the health check', async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('answers unknown API routes with JSON 404', async () => {
    const res = await fetch(`${base}/api/does-not-exist`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found.' });
  });

  it('serves the Vue app for page URLs (SPA fallback)', async () => {
    for (const page of ['/', '/login', '/orders?status=PENDING']) {
      const res = await fetch(base + page, { headers: { accept: 'text/html' } });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('<div id="app">');
    }
  });

  it('serves built assets, but not the app in place of a missing asset', async () => {
    expect((await fetch(`${base}/assets/app.js`)).status).toBe(200);
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
  });

  it('makes browsers fetch the app page fresh on every load', async () => {
    // Same size and mtime across deployments made the old ETag match, so browsers kept stale bundles.
    // Without ETag/Last-Modified a browser has nothing to revalidate with, so it always gets a fresh 200.
    for (const page of ['/', '/index.html', '/orders']) {
      const res = await fetch(base + page, { headers: { accept: 'text/html' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(res.headers.get('etag')).toBeNull();
      expect(res.headers.get('last-modified')).toBeNull();
    }
  });

  it('caches content-hashed assets for good', async () => {
    const res = await fetch(`${base}/assets/app.js`);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('does not answer API clients with the app', async () => {
    const res = await fetch(`${base}/api/nope`, { headers: { accept: 'text/html' } });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found.' });
  });
});

// State-changing requests need the CSRF cookie and matching header (see security.test.ts).
const TOKEN = 'a'.repeat(43);
const csrf = { cookie: `csrf_token=${TOKEN}`, 'X-CSRF-Token': TOKEN };

describe('auth guard', () => {
  const protectedRoutes: [string, string][] = [
    ['GET', '/api/auth/me'],
    ['GET', '/api/users'],
    ['POST', '/api/users'],
    ['PATCH', '/api/users/1'],
    ['DELETE', '/api/users/1'],
    ['GET', '/api/products'],
    ['POST', '/api/products'],
    ['GET', '/api/orders'],
    ['POST', '/api/orders'],
    ['DELETE', '/api/orders/1'],
    ['GET', '/api/stats/dashboard'],
    ['GET', '/api/stats/badges'],
  ];

  it.each(protectedRoutes)('%s %s needs a session', async (method, path) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...csrf }, body: method === 'GET' ? undefined : '{}' });
    expect(res.status).toBe(401);
  });

  it('rejects a forged access token cookie', async () => {
    const res = await fetch(`${base}/api/users`, { headers: { cookie: 'access_token=eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.' } });
    expect(res.status).toBe(401);
  });

  it('refresh without a cookie fails cleanly', async () => {
    const res = await fetch(`${base}/api/auth/refresh`, { method: 'POST', headers: csrf });
    expect(res.status).toBe(401);
  });
});

describe('login validation', () => {
  const login = (body: string) =>
    fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...csrf }, body });

  it('rejects malformed JSON with 400, not 500', async () => {
    const res = await login('{not json');
    expect(res.status).toBe(400);
  });

  it('rejects missing or invalid fields with 400', async () => {
    expect((await login('{}')).status).toBe(400);
    expect((await login(JSON.stringify({ email: 'not-an-email', password: 'x' }))).status).toBe(400);
    expect((await login(JSON.stringify({ email: 'a@example.com', password: '' }))).status).toBe(400);
  });
});

describe('refresh rotation grace', () => {
  it('treats a token rotated in the last 30 s as a parallel tab, older ones as reuse', async () => {
    const { withinRotationGrace } = await import('../src/auth/routes.js');
    const now = new Date('2026-12-07T10:00:00Z');
    expect(withinRotationGrace(new Date(now.getTime() - 1_000), now)).toBe(true);
    expect(withinRotationGrace(new Date(now.getTime() - 29_999), now)).toBe(true);
    expect(withinRotationGrace(new Date(now.getTime() - 30_000), now)).toBe(false);
    expect(withinRotationGrace(new Date(now.getTime() - 3_600_000), now)).toBe(false);
    expect(withinRotationGrace(new Date(now.getTime() + 5_000), now)).toBe(false);
  });
});

describe('demo login', () => {
  it('is opt-in with DEMO_LOGIN and never enabled in production', async () => {
    const { demoLoginEnabled } = await import('../src/auth/routes.js');
    expect(demoLoginEnabled({})).toBe(false);
    expect(demoLoginEnabled({ NODE_ENV: 'development' })).toBe(false);
    expect(demoLoginEnabled({ DEMO_LOGIN: 'true' })).toBe(true);
    expect(demoLoginEnabled({ NODE_ENV: 'production', DEMO_LOGIN: 'true' })).toBe(false);
    expect(demoLoginEnabled({ VERCEL: '1', VERCEL_ENV: 'preview', NODE_ENV: 'production' })).toBe(false);
    expect(demoLoginEnabled({ VERCEL: '1', VERCEL_ENV: 'preview', DEMO_LOGIN: 'true' })).toBe(true);
    // Vercel runs Preview with NODE_ENV=production too; VERCEL_ENV decides there.
    expect(demoLoginEnabled({ VERCEL: '1', VERCEL_ENV: 'preview', NODE_ENV: 'production', DEMO_LOGIN: 'true' })).toBe(true);
    expect(demoLoginEnabled({ VERCEL: '1', VERCEL_ENV: 'production', DEMO_LOGIN: 'true' })).toBe(false);
    expect(demoLoginEnabled({ VERCEL: '1', VERCEL_ENV: 'production', NODE_ENV: 'production', DEMO_LOGIN: 'true' })).toBe(false);
    expect(demoLoginEnabled({ VERCEL: '1', VERCEL_ENV: 'development', DEMO_LOGIN: 'true' })).toBe(false);
    expect(demoLoginEnabled({ VERCEL: '1', DEMO_LOGIN: 'true' })).toBe(false);
  });

  it('serves the demo login only when DEMO_LOGIN=true', async () => {
    const previous = process.env.DEMO_LOGIN;
    try {
      delete process.env.DEMO_LOGIN;
      expect((await fetch(`${base}/api/auth/demo`)).status).toBe(404);
      process.env.DEMO_LOGIN = 'true';
      const res = await fetch(`${base}/api/auth/demo`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ email: 'admin@example.com', password: 'admin123' });
    } finally {
      if (previous === undefined) delete process.env.DEMO_LOGIN;
      else process.env.DEMO_LOGIN = previous;
    }
  });

  it('keeps the demo password out of the sign-in page', async () => {
    expect(await (await fetch(`${base}/`)).text()).not.toContain('admin123');
  });
});
