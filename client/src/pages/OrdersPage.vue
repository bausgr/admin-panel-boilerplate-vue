<script setup lang="ts">
import type { OrderDetail, OrderSummary, Paged, Product, User } from '@shared/api-types';
import { orderStatuses, type OrderStatus } from '@shared/schemas';
import { ref, shallowRef } from 'vue';
import { useRoute } from 'vue-router';
import { api, errorMessage } from '@/api/client';
import DataPagination from '@/components/DataPagination.vue';
import StatusBadge, { type BadgeColor } from '@/components/StatusBadge.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useListQuery } from '@/composables/useListQuery';
import { useSessionStore } from '@/stores/session';
import { useToastStore } from '@/stores/toast';
import { formatDate, formatMoney, titleCase } from '@/utils/format';
import { filterInputClass } from '@/utils/styles';
import NewOrderDialog from './NewOrderDialog.vue';
import OrderDetailsDialog from './OrderDetailsDialog.vue';

const STATUS_COLORS: Record<OrderStatus, BadgeColor> = { PENDING: 'amber', PAID: 'green', SHIPPED: 'brand', CANCELLED: 'slate' };

const route = useRoute();
const session = useSessionStore();
const toast = useToastStore();
const confirm = useConfirm();

// /orders?status=PENDING (dashboard link) opens with that filter.
const initialStatus = orderStatuses.find((s) => s === route.query.status) ?? '';
const list = useListQuery<OrderSummary, { status: '' | OrderStatus }>('/api/orders', { status: initialStatus });
const { search, filters, data, loading, error } = list;

/** After a change: reload the list and the sidebar's pending badge. */
function refresh(fromFirstPage = false) {
  void (fromFirstPage ? list.reload() : list.load());
  void session.refreshBadge();
}

// ---- Details ----
const detailsOpen = ref(false);
const current = shallowRef<OrderDetail | null>(null);

async function openDetails(order: OrderSummary) {
  try {
    current.value = await api<OrderDetail>(`/api/orders/${order.id}`);
    detailsOpen.value = true;
  } catch (err) {
    toast.show(errorMessage(err), 'error');
  }
}

function onUpdated() {
  toast.show('Order updated.');
  refresh();
}

// ---- New order ----
const newOpen = ref(false);
const customers = shallowRef<User[]>([]);
const products = shallowRef<Product[]>([]);
// The lists load at most 100 entries (the API's page-size limit); the dialog says so when more exist.
const customersTotal = ref(0);
const productsTotal = ref(0);

async function openNewOrder() {
  try {
    const [c, p] = await Promise.all([
      api<Paged<User>>('/api/users?role=CUSTOMER&status=ACTIVE&pageSize=100'),
      api<Paged<Product>>('/api/products?sellable=true&pageSize=100'),
    ]);
    customers.value = [...c.items].sort((a, b) => a.name.localeCompare(b.name));
    products.value = p.items;
    customersTotal.value = c.total;
    productsTotal.value = p.total;
    newOpen.value = true;
  } catch {
    toast.show('Could not load customers or products.', 'error');
  }
}

function onCreated(order: OrderDetail) {
  toast.show(`Order ${order.number} created.`);
  refresh(true);
}

// ---- Delete ----
async function remove(order: OrderSummary) {
  const restock = order.status === 'CANCELLED' ? '' : ' Its items go back into stock.';
  const ok = await confirm({ title: 'Delete order?', message: `Order ${order.number} will be permanently deleted.${restock}` });
  if (!ok) return;
  try {
    await api(`/api/orders/${order.id}`, { method: 'DELETE' });
    toast.show('Order deleted.');
    refresh();
  } catch (err) {
    toast.show(errorMessage(err), 'error');
  }
}
</script>

<template>
  <div class="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
    <div>
      <h1 class="text-2xl font-semibold tracking-tight text-slate-900">Orders</h1>
      <p class="mt-1 text-sm text-slate-500">Create orders, track status and stock.</p>
    </div>
    <button
      type="button"
      class="inline-flex items-center gap-2 self-start rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white shadow-xs hover:bg-brand-700 sm:self-auto"
      @click="openNewOrder"
    >
      <i aria-hidden="true" class="fas fa-plus"></i>New order
    </button>
  </div>

  <section class="rounded-xl border border-slate-200 bg-white">
    <form class="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row" role="search" @submit.prevent>
      <div class="relative flex-1">
        <label for="search" class="sr-only">Search by order number or customer</label>
        <i aria-hidden="true" class="fas fa-magnifying-glass pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400"></i>
        <input
          id="search"
          v-model="search"
          type="search"
          placeholder="Search by order number or customer"
          class="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-brand-100"
        />
      </div>
      <div>
        <label for="statusFilter" class="sr-only">Status</label>
        <select id="statusFilter" v-model="filters.status" :class="filterInputClass">
          <option value="">All statuses</option>
          <option value="PENDING">Pending</option>
          <option value="PAID">Paid</option>
          <option value="SHIPPED">Shipped</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>
    </form>

    <div class="relative overflow-x-auto">
      <table class="w-full text-left text-sm">
        <caption class="sr-only">Orders</caption>
        <thead class="border-b border-slate-100 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th scope="col" class="px-5 py-3 font-medium">Order</th>
            <th scope="col" class="px-5 py-3 font-medium">Customer</th>
            <th scope="col" class="hidden px-5 py-3 font-medium md:table-cell">Date</th>
            <th scope="col" class="hidden px-5 py-3 text-right font-medium lg:table-cell">Items</th>
            <th scope="col" class="px-5 py-3 font-medium">Status</th>
            <th scope="col" class="px-5 py-3 text-right font-medium">Total</th>
            <th scope="col" class="px-5 py-3 text-right font-medium"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100" aria-live="polite">
          <tr v-if="error">
            <td colspan="7" class="px-5 py-8 text-center text-rose-700">{{ error }}</td>
          </tr>
          <tr v-else-if="loading && !data">
            <td colspan="7" class="px-5 py-8 text-center text-slate-500">Loading…</td>
          </tr>
          <tr v-else-if="data && !data.items.length">
            <td colspan="7" class="px-5 py-8 text-center text-slate-500">No orders match these filters.</td>
          </tr>
          <template v-else-if="data">
            <tr v-for="o in data.items" :key="o.id" class="hover:bg-slate-50">
              <td class="whitespace-nowrap px-5 py-3 font-medium text-slate-900">
                <button
                  type="button"
                  class="rounded-sm hover:text-brand-700 hover:underline focus:outline-hidden focus:ring-2 focus:ring-brand-500"
                  @click="openDetails(o)"
                >
                  {{ o.number }}
                </button>
              </td>
              <td class="px-5 py-3">
                <p class="text-slate-700">{{ o.customer.name }}</p>
                <p class="text-xs text-slate-500">{{ o.customer.email }}</p>
              </td>
              <td class="hidden whitespace-nowrap px-5 py-3 text-slate-500 md:table-cell">{{ formatDate(o.createdAt) }}</td>
              <td class="hidden px-5 py-3 text-right tabular-nums text-slate-600 lg:table-cell">{{ o._count.items }}</td>
              <td class="px-5 py-3"><StatusBadge :label="titleCase(o.status)" :color="STATUS_COLORS[o.status]" /></td>
              <td class="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-900">{{ formatMoney(o.total) }}</td>
              <td class="whitespace-nowrap px-5 py-3 text-right">
                <button type="button" class="rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800" :aria-label="`View order ${o.number}`" @click="openDetails(o)">
                  <i aria-hidden="true" class="fas fa-eye"></i>
                </button>
                <button type="button" class="rounded-md p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700" :aria-label="`Delete order ${o.number}`" @click="remove(o)">
                  <i aria-hidden="true" class="fas fa-trash"></i>
                </button>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
    <DataPagination v-if="data" :info="data" @page="list.setPage" />
  </section>

  <OrderDetailsDialog v-model:open="detailsOpen" :order="current" @updated="onUpdated" />
  <NewOrderDialog
    v-model:open="newOpen"
    :customers="customers"
    :products="products"
    :customers-total="customersTotal"
    :products-total="productsTotal"
    @created="onCreated"
  />
</template>
