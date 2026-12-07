import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '@/test/server';
import { api, ApiError, setUnauthorizedHandler } from './client';

const TOKEN = 'a'.repeat(43);

describe('api()', () => {
  it('echoes the csrf_token cookie in the X-CSRF-Token header', async () => {
    document.cookie = `csrf_token=${TOKEN}; path=/`;
    let header: string | null = null;
    server.use(
      http.post('/api/things', ({ request }) => {
        header = request.headers.get('x-csrf-token');
        return HttpResponse.json({ ok: true });
      }),
    );
    await expect(api('/api/things', { method: 'POST', body: { a: 1 } })).resolves.toEqual({ ok: true });
    expect(header).toBe(TOKEN);
  });

  it('refreshes the session once for concurrent 401s, then retries each request', async () => {
    let refreshes = 0;
    let signedIn = false;
    server.use(
      http.post('/api/auth/refresh', () => {
        refreshes++;
        signedIn = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get('/api/things/:id', ({ params }) =>
        signedIn ? HttpResponse.json({ id: params.id }) : HttpResponse.json({ error: 'Expired.' }, { status: 401 }),
      ),
    );
    const results = await Promise.all([api('/api/things/1'), api('/api/things/2'), api('/api/things/3')]);
    expect(results).toEqual([{ id: '1' }, { id: '2' }, { id: '3' }]);
    expect(refreshes).toBe(1);
  });

  it('calls the unauthorized handler when the refresh fails', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    server.use(
      http.post('/api/auth/refresh', () => HttpResponse.json({ error: 'Session expired.' }, { status: 401 })),
      http.get('/api/things', () => HttpResponse.json({ error: 'Not signed in.' }, { status: 401 })),
    );
    await expect(api('/api/things')).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('retries once after a lost refresh, since another tab may have renewed the cookies', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    let calls = 0;
    server.use(
      http.post('/api/auth/refresh', () => HttpResponse.json({ error: 'Session expired.' }, { status: 401 })),
      http.get('/api/things', () => {
        calls++;
        return calls === 1 ? HttpResponse.json({ error: 'Expired.' }, { status: 401 }) : HttpResponse.json({ ok: true });
      }),
    );
    await expect(api('/api/things')).resolves.toEqual({ ok: true });
    expect(calls).toBe(2);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("throws the server's message and field errors", async () => {
    server.use(
      http.post('/api/users', () =>
        HttpResponse.json({ error: 'A user with this email already exists.', fields: { email: ['Already in use.'] } }, { status: 409 }),
      ),
    );
    const error = await api('/api/users', { method: 'POST', body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: 'A user with this email already exists.', fields: { email: ['Already in use.'] } });
  });
});
