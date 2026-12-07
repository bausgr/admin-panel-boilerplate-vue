import type { OrderDetail } from '@shared/api-types';
import { screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { admin, orders, paged, products, users } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { server } from '@/test/server';

const detail: OrderDetail = {
  ...orders[0]!,
  items: [{ id: 1, quantity: 2, unitPrice: '25.50', product: { id: 10, name: 'Desk Lamp', sku: 'LAMP-1' } }],
};

function signedIn() {
  const queries: URLSearchParams[] = [];
  server.use(
    http.get('/api/auth/me', () => HttpResponse.json({ user: admin })),
    http.get('/api/stats/badges', () => HttpResponse.json({ pendingOrders: 1 })),
    http.get('/api/orders', ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return HttpResponse.json(paged(orders));
    }),
    http.get('/api/orders/:id', () => HttpResponse.json(detail)),
    http.get('/api/users', () => HttpResponse.json(paged(users.filter((u) => u.role === 'CUSTOMER')))),
    http.get('/api/products', () => HttpResponse.json(paged(products))),
  );
  return queries;
}

describe('orders page', () => {
  it('preselects the status filter from ?status=', async () => {
    const queries = signedIn();
    await renderApp('/orders?status=PENDING');
    await screen.findByText('#4007', { selector: 'button' });
    expect((within(screen.getByRole('search')).getByLabelText('Status') as HTMLSelectElement).value).toBe('PENDING');
    expect(queries[0]?.get('status')).toBe('PENDING');
  });

  it('estimates the new order total from the product lines and creates the order', async () => {
    signedIn();
    let body: unknown;
    server.use(
      http.post('/api/orders', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...detail, id: 8, number: '#4008' }, { status: 201 });
      }),
    );
    await renderApp('/orders');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New order' }));
    const dialog = await screen.findByRole('dialog', { name: 'New order' });

    // First line defaults to the first product, quantity 1.
    expect(within(dialog).getByText('$25.50')).toBeTruthy();
    const qty = within(dialog).getByLabelText('Quantity for product 1');
    await user.clear(qty);
    await user.type(qty, '2');
    await user.click(within(dialog).getByRole('button', { name: 'Add product' }));
    await user.selectOptions(within(dialog).getByLabelText('Product 2'), '11');
    expect(within(dialog).getByText('$55.00')).toBeTruthy();

    // Customer is required (shared schema), so nothing is sent yet.
    await user.click(within(dialog).getByRole('button', { name: 'Create order' }));
    expect(await within(dialog).findByText('Choose a customer.')).toBeTruthy();
    expect(body).toBeUndefined();

    await user.selectOptions(within(dialog).getByLabelText('Customer'), '2');
    await user.click(within(dialog).getByRole('button', { name: 'Create order' }));
    expect(await screen.findByText('Order #4008 created.')).toBeTruthy();
    expect(body).toEqual({
      customerId: 2,
      status: 'PENDING',
      items: [
        { productId: 10, quantity: 2 },
        { productId: 11, quantity: 1 },
      ],
    });
  });

  it('says so when there are more customers or products than the dialog lists', async () => {
    signedIn();
    const customers = users.filter((u) => u.role === 'CUSTOMER');
    server.use(
      http.get('/api/users', () => HttpResponse.json({ ...paged(customers), total: 140 })),
      http.get('/api/products', () => HttpResponse.json({ ...paged(products), total: 230 })),
    );
    await renderApp('/orders');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New order' }));
    const dialog = await screen.findByRole('dialog', { name: 'New order' });
    expect(within(dialog).getByText(`Showing the first ${customers.length} of 140 active customers.`)).toBeTruthy();
    expect(within(dialog).getByText(`Showing the first ${products.length} of 230 products in stock.`)).toBeTruthy();
  });

  it('changes the status from the details dialog, confirming a cancellation', async () => {
    signedIn();
    let patched: unknown;
    server.use(
      http.patch('/api/orders/:id', async ({ request }) => {
        patched = await request.json();
        return HttpResponse.json({ ...detail, status: 'CANCELLED' });
      }),
    );
    await renderApp('/orders');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'View order #4007' }));
    const dialog = await screen.findByRole('dialog', { name: 'Order #4007' });
    expect(within(dialog).getByRole('row', { name: /Total/ }).textContent).toContain('$51.00');

    await user.selectOptions(within(dialog).getByLabelText('Status'), 'CANCELLED');
    await user.click(within(dialog).getByRole('button', { name: 'Save status' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Cancel order?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Cancel order' }));
    await waitFor(() => expect(patched).toEqual({ status: 'CANCELLED' }));
    expect(await screen.findByText('Order updated.')).toBeTruthy();
  });
});
