import { screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { admin, paged } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { server } from '@/test/server';

// jsdom has no matchMedia, so the shell behaves as on a phone (sidebar off-canvas).
function signedIn() {
  server.use(
    http.get('/api/auth/me', () => HttpResponse.json({ user: admin })),
    http.get('/api/stats/badges', () => HttpResponse.json({ pendingOrders: 3 })),
    http.get('/api/users', () => HttpResponse.json(paged([]))),
    http.get('/api/products', () => HttpResponse.json(paged([]))),
  );
}

describe('app shell', () => {
  it('opens the sidebar with focus inside it, and Escape closes it and returns focus', async () => {
    signedIn();
    await renderApp('/users');
    const user = userEvent.setup();
    const toggle = await screen.findByRole('button', { name: 'Open menu' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close menu' })));

    await user.keyboard('{Escape}');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  it('makes the page behind the open drawer inert, and restores it on close', async () => {
    signedIn();
    await renderApp('/users');
    const user = userEvent.setup();
    const page = await screen.findByTestId('page-content');
    expect(page.hasAttribute('inert')).toBe(false);

    await user.click(await screen.findByRole('button', { name: 'Open menu' }));
    await waitFor(() => expect(page.hasAttribute('inert')).toBe(true));
    // The drawer itself stays usable.
    expect(screen.getByRole('navigation', { name: 'Main' }).closest('[inert]')).toBeNull();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(page.hasAttribute('inert')).toBe(false));
  });

  it('marks the current page in the navigation and shows the pending badge', async () => {
    signedIn();
    await renderApp('/users');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toContain('Users');
    expect((await screen.findByText(/pending/)).closest('a')?.textContent).toContain('3');
  });

  it('moves focus to the page after navigating', async () => {
    signedIn();
    const { router } = await renderApp('/users');
    await screen.findByRole('heading', { name: 'Users' });
    await router.push('/products');
    await screen.findByRole('heading', { name: 'Products' });
    await waitFor(() => expect(document.activeElement?.id).toBe('main'));
  });

  it('closes the profile menu with Escape before the sidebar', async () => {
    signedIn();
    await renderApp('/users');
    const user = userEvent.setup();
    const profile = await screen.findByRole('button', { name: /account menu/ });
    await user.click(profile);
    expect(profile.getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{Escape}');
    expect(profile.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(profile);
  });
});
