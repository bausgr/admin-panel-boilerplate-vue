<script setup lang="ts">
import type { OrderDetail, Product, User } from '@shared/api-types';
import { orderCreateSchema } from '@shared/schemas';
import { computed, nextTick, reactive, ref, useTemplateRef, watch } from 'vue';
import { api } from '@/api/client';
import BaseDialog from '@/components/BaseDialog.vue';
import { useFormErrors } from '@/composables/useFormErrors';
import { formatMoney } from '@/utils/format';
import { inputClass, primaryButtonClass, secondaryButtonClass } from '@/utils/styles';

const open = defineModel<boolean>('open', { required: true });
// customersTotal/productsTotal: how many exist on the server, when that is more than the lists hold.
const props = defineProps<{ customers: User[]; products: Product[]; customersTotal?: number; productsTotal?: number }>();
const emit = defineEmits<{ created: [order: OrderDetail] }>();

interface Line {
  key: number;
  productId: number | '';
  quantity: number | '';
}

const form = reactive({ customerId: '' as number | '', status: 'PENDING' as 'PENDING' | 'PAID' });
const lines = ref<Line[]>([]);
const saving = ref(false);
const formEl = useTemplateRef('formEl');
const addLineButton = useTemplateRef('addLineButton');
const errors = useFormErrors(formEl);
let lineSeq = 0;

const newLine = (): Line => ({ key: ++lineSeq, productId: props.products[0]?.id ?? '', quantity: 1 });

watch(open, (isOpen) => {
  if (!isOpen) return;
  form.customerId = '';
  form.status = 'PENDING';
  lines.value = [newLine()];
  errors.reset();
});

/** Estimate only: the server sets the real prices. */
const estimate = computed(() =>
  lines.value.reduce((sum, line) => {
    const product = props.products.find((p) => p.id === line.productId);
    return sum + (product ? Number(product.price) : 0) * (Number(line.quantity) || 0);
  }, 0),
);

async function addLine() {
  if (!props.products.length) return;
  const line = newLine();
  lines.value.push(line);
  await nextTick();
  formEl.value?.querySelector<HTMLSelectElement>(`#line-product-${line.key}`)?.focus();
}

function removeLine(key: number) {
  if (lines.value.length > 1) lines.value = lines.value.filter((l) => l.key !== key);
  addLineButton.value?.focus();
}

async function create() {
  const body = {
    customerId: form.customerId,
    status: form.status,
    items: lines.value.map((l) => ({ productId: l.productId, quantity: l.quantity })),
  };
  if (!(await errors.check(orderCreateSchema, body))) return;
  saving.value = true;
  try {
    const order = await api<OrderDetail>('/api/orders', { method: 'POST', body });
    open.value = false;
    emit('created', order);
  } catch (err) {
    await errors.fromError(err);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <BaseDialog v-model:open="open" labelledby="newTitle" size="lg">
    <form ref="formEl" class="p-6" novalidate @submit.prevent="create">
      <h2 id="newTitle" class="text-lg font-semibold text-slate-900">New order</h2>
      <p v-if="errors.summary.value" class="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{{ errors.summary.value }}</p>
      <div class="mt-4 space-y-4">
        <div>
          <label for="n-customer" class="block text-sm font-medium text-slate-700">Customer</label>
          <select
            id="n-customer"
            v-model="form.customerId"
            required
            autofocus
            :class="inputClass"
            :aria-invalid="errors.fields.value.customerId ? 'true' : undefined"
            :aria-describedby="errors.fields.value.customerId ? 'n-customer-error' : undefined"
          >
            <option value="">Choose a customer…</option>
            <option v-for="c in customers" :key="c.id" :value="c.id">{{ c.name }} ({{ c.email }})</option>
          </select>
          <p v-if="(customersTotal ?? 0) > customers.length" class="mt-1 text-sm text-amber-700">
            Showing the first {{ customers.length }} of {{ customersTotal }} active customers.
          </p>
          <p v-if="errors.fields.value.customerId" id="n-customer-error" class="mt-1 text-sm text-rose-700">{{ errors.fields.value.customerId }}</p>
        </div>
        <fieldset>
          <legend class="block text-sm font-medium text-slate-700">Products</legend>
          <div class="mt-1.5 space-y-2">
            <div v-for="(line, index) in lines" :key="line.key" class="flex items-center gap-2">
              <label :for="`line-product-${line.key}`" class="sr-only">Product {{ index + 1 }}</label>
              <select
                :id="`line-product-${line.key}`"
                v-model="line.productId"
                class="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-hidden focus:ring-2 focus:ring-brand-100"
              >
                <option v-for="p in products" :key="p.id" :value="p.id">{{ p.name }} · {{ formatMoney(p.price) }} ({{ p.stock }} in stock)</option>
              </select>
              <label :for="`line-qty-${line.key}`" class="sr-only">Quantity for product {{ index + 1 }}</label>
              <input
                :id="`line-qty-${line.key}`"
                v-model="line.quantity"
                type="number"
                min="1"
                step="1"
                inputmode="numeric"
                class="w-20 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-hidden focus:ring-2 focus:ring-brand-100"
              />
              <button
                type="button"
                class="rounded-md p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                :aria-label="`Remove product ${index + 1}`"
                @click="removeLine(line.key)"
              >
                <i aria-hidden="true" class="fas fa-xmark"></i>
              </button>
            </div>
          </div>
          <p v-if="errors.fields.value.items" class="mt-1 text-sm text-rose-700">{{ errors.fields.value.items }}</p>
          <p v-if="!products.length" class="mt-1 text-sm text-slate-500">No active products in stock.</p>
          <p v-if="(productsTotal ?? 0) > products.length" class="mt-1 text-sm text-amber-700">
            Showing the first {{ products.length }} of {{ productsTotal }} products in stock.
          </p>
          <button
            ref="addLineButton"
            type="button"
            class="mt-2 inline-flex items-center gap-2 rounded-lg px-2 py-1 text-sm font-medium text-brand-600 hover:bg-brand-50"
            @click="addLine"
          >
            <i aria-hidden="true" class="fas fa-plus text-xs"></i>Add product
          </button>
        </fieldset>
        <div>
          <label for="n-status" class="block text-sm font-medium text-slate-700">Status</label>
          <select id="n-status" v-model="form.status" :class="inputClass">
            <option value="PENDING">Pending</option>
            <option value="PAID">Paid</option>
          </select>
        </div>
        <p class="flex justify-between border-t border-slate-100 pt-3 text-sm">
          <span class="text-slate-500">Estimated total <span class="text-xs">(final price is set by the server)</span></span>
          <span class="font-semibold tabular-nums text-slate-900">{{ formatMoney(estimate) }}</span>
        </p>
      </div>
      <div class="mt-6 flex justify-end gap-2">
        <button type="button" :class="secondaryButtonClass" @click="open = false">Cancel</button>
        <button type="submit" :class="primaryButtonClass" :disabled="saving">Create order</button>
      </div>
    </form>
  </BaseDialog>
</template>
