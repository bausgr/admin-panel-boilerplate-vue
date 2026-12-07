// Dummy data for local development. Wipes users, products and orders, then recreates them.
// Run with: npm run db:seed
import 'dotenv/config';
import { hash } from '@node-rs/argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type OrderStatus, type ProductStatus } from '../src/generated/prisma/client.js';

// The seed deletes all data and creates a known admin password: never run it in production.
if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed with NODE_ENV=production.');

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is not set.');

// A remote database (Vercel Preview, first-time Production) needs an explicit opt-in, so a .env that
// points somewhere unexpected can't be wiped by accident. Only the host is printed, never the URL.
const host = new URL(connectionString).hostname;
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) && process.env.ALLOW_REMOTE_SEED !== 'true') {
  throw new Error(`Refusing to seed the remote database at ${host}. Set ALLOW_REMOTE_SEED=true to seed it on purpose.`);
}
console.log(`Seeding the database at ${host}...`);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const PEOPLE = [
  'Emma Wilson', 'Liam Johnson', 'Olivia Brown', 'Noah Davis', 'Ava Martinez',
  'Lucas Garcia', 'Mia Anderson', 'Ethan Thomas', 'Sophia Taylor', 'Mason Moore',
  'Isabella Jackson', 'Logan White', 'Amelia Harris', 'James Clark', 'Harper Lewis',
  'Benjamin Walker', 'Ella Hall', 'Henry Young', 'Grace King', 'Jack Wright',
];

const PRODUCTS: { name: string; price: number; stock: number; status: ProductStatus }[] = [
  { name: 'Wireless Headphones', price: 129.0, stock: 84, status: 'ACTIVE' },
  { name: 'Smart Watch', price: 249.0, stock: 41, status: 'ACTIVE' },
  { name: 'Laptop Stand', price: 49.9, stock: 160, status: 'ACTIVE' },
  { name: 'USB-C Hub', price: 39.0, stock: 210, status: 'ACTIVE' },
  { name: 'Mechanical Keyboard', price: 109.0, stock: 57, status: 'ACTIVE' },
  { name: 'Wireless Mouse', price: 29.5, stock: 300, status: 'ACTIVE' },
  { name: '27" Monitor', price: 329.0, stock: 22, status: 'ACTIVE' },
  { name: 'Webcam HD', price: 69.0, stock: 95, status: 'ACTIVE' },
  { name: 'Desk Lamp', price: 34.0, stock: 120, status: 'ACTIVE' },
  { name: 'Noise-Cancelling Earbuds', price: 159.0, stock: 0, status: 'ACTIVE' },
  { name: 'Portable SSD 1TB', price: 119.0, stock: 64, status: 'ACTIVE' },
  { name: 'Phone Charger 65W', price: 45.0, stock: 180, status: 'ACTIVE' },
  { name: 'Ergonomic Chair', price: 289.0, stock: 12, status: 'DRAFT' },
  { name: 'Standing Desk Mat', price: 59.0, stock: 40, status: 'DRAFT' },
  { name: 'Retro Speaker', price: 89.0, stock: 5, status: 'ARCHIVED' },
];

const ORDER_COUNT = 150;
const DAY_MS = 24 * 60 * 60 * 1000;

const ORDER_STATUSES: OrderStatus[] =['PAID', 'SHIPPED', 'SHIPPED', 'PAID', 'PENDING', 'CANCELLED'];

// Small deterministic pseudo-random generator so every seed run gives the same data.
let state = 42;
function rand(): number {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
}
function pick<T>(items: T[]): T {
  return items[Math.floor(rand() * items.length)] as T;
}

async function main() {
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.product.deleteMany();
  await prisma.user.deleteMany();

  // Sample admin login (also filled in by the sign-in page's demo button).
  await prisma.user.create({
    data: {
      name: 'John Doe',
      email: 'admin@example.com',
      passwordHash: await hash('admin123'),
      role: 'ADMIN',
    },
  });

  await prisma.user.create({
    data: { name: 'Sarah Miller', email: 'staff@example.com', role: 'STAFF' },
  });

  // Customers joined at different times over the last year, so "new users" stats have something to show.
  const now = Date.now();
  const customers = [];
  for (const [i, name] of PEOPLE.entries()) {
    const email = `${name.toLowerCase().replace(' ', '.')}@example.com`;
    const createdAt = new Date(now - Math.floor(rand() * 365) * DAY_MS);
    customers.push(
      await prisma.user.create({
        data: { name, email, role: 'CUSTOMER', status: i % 7 === 6 ? 'INACTIVE' : 'ACTIVE', createdAt },
      }),
    );
  }

  const products = [];
  for (const [i, p] of PRODUCTS.entries()) {
    products.push(
      await prisma.product.create({
        data: { ...p, sku: `SKU-${String(1001 + i)}` },
      }),
    );
  }
  const sellable = products.filter((p) => p.status === 'ACTIVE');

  // Orders over the last 12 months, slightly more in recent months (a growing shop).
  for (let i = 0; i < ORDER_COUNT; i++) {
    const daysAgo = Math.floor(Math.pow(rand(), 1.3) * 365);
    const createdAt = new Date(now - daysAgo * DAY_MS);
    const lineCount = 1 + Math.floor(rand() * 3);
    const items = Array.from({ length: lineCount }, () => {
      const product = pick(sellable);
      return { productId: product.id, quantity: 1 + Math.floor(rand() * 3), unitPrice: product.price };
    });
    const total = items.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0);

    await prisma.order.create({
      data: {
        number: `#${3200 + i}`,
        customerId: pick(customers).id,
        status: pick(ORDER_STATUSES),
        total: total.toFixed(2),
        createdAt,
        items: { create: items },
      },
    });
  }

  console.log(`Seeded ${customers.length + 2} users, ${products.length} products, ${ORDER_COUNT} orders.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
