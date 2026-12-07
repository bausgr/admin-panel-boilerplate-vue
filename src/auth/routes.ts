import crypto from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { Router } from 'express';
import { prisma } from '../db.js';
import { loginSchema } from '../shared/schemas.js';
import { requireAuth } from './middleware.js';
import {
  REFRESH_COOKIE,
  clearAuthCookies,
  hashToken,
  issueRefreshToken,
  setAuthCookies,
  signAccessToken,
  wasRemembered,
} from './tokens.js';

export const authRouter = Router();

const INVALID_LOGIN = 'Incorrect email or password.';

/**
 * The seeded demo login for the sign-in page's "demo" button. Opt-in only (DEMO_LOGIN=true in local .env or on
 * Vercel Preview), never in production, even if set there. Keeps the password out of the HTML.
 * On Vercel only VERCEL_ENV decides: every deployment, Preview included, runs with NODE_ENV=production.
 */
export function demoLoginEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.DEMO_LOGIN !== 'true') return false;
  if (env.VERCEL) return env.VERCEL_ENV === 'preview';
  return env.NODE_ENV !== 'production';
}

authRouter.get('/demo', (_req, res) => {
  if (!demoLoginEnabled()) {
    res.status(404).json({ error: 'Not found.' });
    return;
  }
  res.json({ email: 'admin@example.com', password: 'admin123' });
});

let dummyHashPromise: Promise<string> | undefined;
function dummyHash() {
  dummyHashPromise ??= hash(crypto.randomBytes(16).toString('hex'));
  return dummyHashPromise;
}

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and password.' });
    return;
  }
  const { email, password, remember } = parsed.data;

  const user = await prisma.user.findUnique({ where: { email } });
  // Always run argon2 (against a dummy hash if needed) so response time doesn't reveal which emails exist.
  const passwordOk = await verify(user?.passwordHash ?? (await dummyHash()), password);
  // Same message for unknown email, wrong password, or a user who may not sign in.
  if (!user || !passwordOk || user.role !== 'ADMIN' || user.status !== 'ACTIVE') {
    res.status(401).json({ error: INVALID_LOGIN });
    return;
  }

  const refresh = await issueRefreshToken(user.id, remember);
  setAuthCookies(res, signAccessToken(user), refresh, remember);
  res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
});

/** How long a rotated refresh token is treated as a parallel tab's refresh rather than reuse (theft). */
export const ROTATION_GRACE_MS = 30_000;

export function withinRotationGrace(revokedAt: Date, now: Date = new Date()): boolean {
  const age = now.getTime() - revokedAt.getTime();
  return age >= 0 && age < ROTATION_GRACE_MS;
}

authRouter.post('/refresh', async (req, res) => {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE];
  const stored = token
    ? await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } })
    : null;

  if (stored?.revokedAt && withinRotationGrace(stored.revokedAt)) {
    // Another tab (sharing this cookie) rotated it a moment ago: not theft. Keep the cookies that
    // rotation just set; the client retries its request with them.
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
    if (stored && stored.revokedAt) {
      // A revoked token was reused: possible theft. Revoke every session of this user.
      await prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    clearAuthCookies(res);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  const { user } = stored;
  if (user.role !== 'ADMIN' || user.status !== 'ACTIVE') {
    await prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
    clearAuthCookies(res);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  // Rotate: revoke the old token, issue a new one with the same remember-me choice.
  // The conditional update makes this atomic: of two concurrent refreshes with the same token,
  // only one gets count === 1. The other lost a race with a parallel tab (it was revoked just now),
  // so it gets a 401 without clearing the cookies the winner sets, and without revoking anything.
  const remember = wasRemembered(stored.createdAt, stored.expiresAt);
  const { count } = await prisma.refreshToken.updateMany({
    where: { id: stored.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count !== 1) {
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }
  const refresh = await issueRefreshToken(user.id, remember);
  setAuthCookies(res, signAccessToken(user), refresh, remember);
  res.json({ ok: true });
});

authRouter.post('/logout', async (req, res) => {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE];
  if (token) {
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  clearAuthCookies(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
    select: { id: true, name: true, email: true, role: true },
  });
  if (!user) {
    res.status(401).json({ error: 'Not signed in.' });
    return;
  }
  res.json({ user });
});
