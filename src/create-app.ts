import 'dotenv/config';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authRouter } from './auth/routes.js';
import { ordersRouter } from './orders/routes.js';
import { productsRouter } from './products/routes.js';
import { statsRouter } from './stats/routes.js';
import { createLimiter, csrfProtection, issueCsrfCookie, securityHeaders } from './lib/security.js';
import { usersRouter } from './users/routes.js';

// public/ sits next to src/ and dist/, so resolve it from this file's folder.
const defaultPublicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

/**
 * Builds the Express app without listening, so tests can start it on a random port.
 * `publicDir`: the built Vue client (Vite output); tests point it at a temporary folder.
 */
export function createApp({ publicDir = defaultPublicDir }: { publicDir?: string } = {}) {
  const app = express();

  // On Vercel the edge overwrites X-Forwarded-For with the real client IP, so trust exactly one hop
  // (req.ip then keys the rate limiters per visitor). Elsewhere stay off so the header can't be spoofed.
  if (process.env.VERCEL) app.set('trust proxy', 1);
  // No ETags anywhere: API responses are no-store, and index.html must not get one (see the static
  // section below). res.sendFile ignores its own `etag` option and follows this setting.
  app.set('etag', false);

  app.use(securityHeaders());
  // Limiters run before body parsing and the CSRF check, so malformed, oversized or forged
  // requests are throttled too.
  app.use('/api', createLimiter({ name: 'api', windowMs: 60_000, limit: 300 }));
  app.use(
    '/api/auth/login',
    createLimiter({
      name: 'login',
      windowMs: 15 * 60_000,
      limit: 10,
      message: 'Too many sign-in attempts. Try again in 15 minutes.',
    }),
  );
  app.use('/api/auth/refresh', createLimiter({ name: 'refresh', windowMs: 60_000, limit: 30 }));
  // API responses carry session data: never let a shared cache store them.
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(issueCsrfCookie);
  app.use('/api', csrfProtection);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/stats', statsRouter);

  // Unknown API routes return JSON, not the static 404 page.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // The built client. This runs on Vercel too: the Express function serves public/ (vercel.json rewrites
  // page URLs to /index.html and adds the same security headers).
  // Vite gives every bundle a content-hashed name, so assets can be cached for good.
  app.use(
    '/assets',
    express.static(path.join(publicDir, 'assets'), { index: false, immutable: true, maxAge: '1y' }),
  );
  // index.html (and any other root file) must be fetched fresh on every load: it names the current bundles.
  // No ETag/Last-Modified: on Vercel every file has the same mtime and every index.html the same size, so
  // the validators matched across deployments, browsers got 304 and kept loading deleted bundles.
  const noValidators = { etag: false, lastModified: false } as const;
  app.use(
    express.static(publicDir, {
      ...noValidators,
      index: false,
      setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
    }),
  );

  // SPA fallback: page URLs like /orders get the Vue app, which routes on the client.
  // Missing assets stay 404, and nothing is served before `npm run build`.
  app.get(/^\/(?!assets\/).*/, (req, res, next) => {
    if (!req.accepts('html')) return next();
    res.sendFile(
      path.join(publicDir, 'index.html'),
      { lastModified: false, headers: { 'Cache-Control': 'no-cache' } },
      (err) => {
        if (err) next();
      },
    );
  });

  // Express 5 forwards rejected async handlers here.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // Body-parser errors (malformed JSON, body too large) carry their own 4xx status.
    const status = (err as { status?: number }).status;
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ error: 'Invalid request body.' });
      return;
    }
    // Log only the error's identity, not the whole object: Prisma errors can carry query parameters (emails...).
    const { name, code, message } = err as { name?: string; code?: string; message?: string };
    console.error('Unhandled error:', { name, code, message });
    res.status(500).json({ error: 'Something went wrong.' });
  });

  return app;
}
