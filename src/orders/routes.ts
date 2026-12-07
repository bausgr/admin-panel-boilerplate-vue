import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../db.js';
import { requireAdmin, requireAuth } from '../auth/middleware.js';
import { idParam, listQuery, pageInfo } from '../lib/http.js';
import { orderCreateSchema, orderStatusEnum, orderUpdateSchema } from '../shared/schemas.js';

export const ordersRouter = Router();
ordersRouter.use(requireAuth, requireAdmin);

const orderQuery = listQuery.extend({
  status: orderStatusEnum.optional(),
  customerId: z.coerce.number().int().positive().optional(),
});

// Body schemas are shared with the Vue forms (src/shared/schemas.ts).
/** Largest value Order.total (Decimal(10,2)) can hold; larger totals get a 400 instead of a DB error. */
export const MAX_ORDER_TOTAL = new Prisma.Decimal('99999999.99');

const createSchema = orderCreateSchema;
const updateSchema = orderUpdateSchema;

const listSelect = {
  id: true,
  number: true,
  status: true,
  total: true,
  createdAt: true,
  customer: { select: { id: true, name: true, email: true } },
  _count: { select: { items: true } },
} satisfies Prisma.OrderSelect;

const detailSelect = {
  ...listSelect,
  items: {
    select: { id: true, quantity: true, unitPrice: true, product: { select: { id: true, name: true, sku: true } } },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.OrderSelect;

/** Thrown inside a transaction to roll it back and answer with a 4xx. */
class OrderError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields?: Record<string, string[]>,
  ) {
    super(message);
  }
}

ordersRouter.get('/', async (req, res) => {
  const q = orderQuery.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: 'Invalid filters.' });
    return;
  }
  const { search, status, customerId, page, pageSize } = q.data;
  const where: Prisma.OrderWhereInput = {
    status,
    customerId,
    ...(search && {
      OR: [
        { number: { contains: search, mode: 'insensitive' } },
        { customer: { name: { contains: search, mode: 'insensitive' } } },
        { customer: { email: { contains: search, mode: 'insensitive' } } },
      ],
    }),
  };
  const [total, items] = await prisma.$transaction([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      select: listSelect,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  res.json({ items, ...pageInfo(total, page, pageSize) });
});

ordersRouter.get('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const order = id.success ? await prisma.order.findUnique({ where: { id: id.data }, select: detailSelect }) : null;
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  res.json(order);
});

/**
 * Creates an order. Prices come from the products table (never from the client), stock is
 * checked and reduced in the same transaction, and the order number is assigned from the id.
 */
ordersRouter.post('/', async (req, res) => {
  const body = createSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: 'Please check the form.', fields: z.flattenError(body.error).fieldErrors });
    return;
  }
  const { customerId, status, items } = body.data;

  // Merge duplicate product lines.
  const quantities = new Map<number, number>();
  for (const item of items) quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);

  try {
    const order = await prisma.$transaction(async (tx) => {
      const customer = await tx.user.findUnique({ where: { id: customerId }, select: { status: true } });
      if (!customer || customer.status !== 'ACTIVE') {
        throw new OrderError(400, 'Please check the form.', { customerId: ['Choose an active customer.'] });
      }

      const products = await tx.product.findMany({ where: { id: { in: [...quantities.keys()] } } });
      const lines = [];
      let total = new Prisma.Decimal(0);
      for (const [productId, quantity] of quantities) {
        const product = products.find((p) => p.id === productId);
        if (!product || product.status !== 'ACTIVE') {
          throw new OrderError(400, 'One of the products is no longer available.');
        }
        // Conditional decrement: fails (count 0) if another request took the stock first.
        const { count } = await tx.product.updateMany({
          where: { id: productId, stock: { gte: quantity } },
          data: { stock: { decrement: quantity } },
        });
        if (count !== 1) {
          throw new OrderError(409, `Only ${product.stock} × ${product.name} left in stock.`);
        }
        lines.push({ productId, quantity, unitPrice: product.price });
        total = total.add(product.price.mul(quantity));
      }
      if (total.greaterThan(MAX_ORDER_TOTAL)) {
        throw new OrderError(400, 'The order total is too large. Split it into smaller orders.');
      }

      const created = await tx.order.create({
        data: {
          number: `tmp-${crypto.randomUUID()}`,
          customerId,
          status,
          total,
          items: { create: lines },
        },
        select: { id: true },
      });
      return tx.order.update({
        where: { id: created.id },
        data: { number: `#${4000 + created.id}` },
        select: detailSelect,
      });
    });
    res.status(201).json(order);
  } catch (err) {
    if (err instanceof OrderError) {
      res.status(err.status).json({ error: err.message, fields: err.fields });
      return;
    }
    throw err;
  }
});

/** Status change. Cancelling puts the items back in stock; a cancelled order stays cancelled. */
ordersRouter.patch('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const body = updateSchema.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: 'Choose a valid status.' });
    return;
  }
  const { status } = body.data;
  try {
    const order = await prisma.$transaction(async (tx) => {
      // The conditional update is the gate: only one concurrent request can move an order out of
      // a non-cancelled state, so items are restocked at most once.
      const { count } = await tx.order.updateMany({
        where: { id: id.data, status: { not: 'CANCELLED' } },
        data: { status },
      });
      if (count === 0) {
        const exists = await tx.order.findUnique({ where: { id: id.data }, select: { status: true } });
        if (!exists) throw new OrderError(404, 'Order not found.');
        if (status !== 'CANCELLED') {
          throw new OrderError(400, 'A cancelled order cannot be reopened. Create a new order instead.');
        }
        // Already cancelled: nothing to do.
      } else if (status === 'CANCELLED') {
        await restock(tx, id.data);
      }
      return tx.order.findUniqueOrThrow({ where: { id: id.data }, select: detailSelect });
    });
    res.json(order);
  } catch (err) {
    if (err instanceof OrderError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    throw err;
  }
});

/** Deleting an order that wasn't cancelled also returns its items to stock. */
ordersRouter.delete('/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  try {
    await prisma.$transaction(async (tx) => {
      // Claim the order by cancelling it first (same gate as PATCH), so concurrent
      // cancel/delete requests can't restock the same items twice.
      const { count } = await tx.order.updateMany({
        where: { id: id.data, status: { not: 'CANCELLED' } },
        data: { status: 'CANCELLED' },
      });
      if (count === 1) await restock(tx, id.data);
      const deleted = await tx.order.deleteMany({ where: { id: id.data } }); // items cascade
      if (deleted.count === 0) throw new OrderError(404, 'Order not found.');
    });
    res.status(204).end();
  } catch (err) {
    if (err instanceof OrderError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    throw err;
  }
});

/** Returns an order's items to stock. Call only after winning the status gate above. */
async function restock(tx: Prisma.TransactionClient, orderId: number) {
  const items = await tx.orderItem.findMany({ where: { orderId }, select: { productId: true, quantity: true } });
  for (const item of items) {
    await tx.product.update({ where: { id: item.productId }, data: { stock: { increment: item.quantity } } });
  }
}
