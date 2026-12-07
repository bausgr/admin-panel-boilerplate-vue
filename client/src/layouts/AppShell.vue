<script setup lang="ts">
import { onKeyStroke, useMediaQuery } from '@vueuse/core';
import { nextTick, onMounted, ref, useTemplateRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import AppHeader from '@/components/AppHeader.vue';
import AppSidebar from '@/components/AppSidebar.vue';
import { useSessionStore } from '@/stores/session';

// Signed-in layout: sidebar (off-canvas below lg), top bar with profile menu, and the page.
const session = useSessionStore();
const route = useRoute();
const sidebarOpen = ref(false);
const menuOpen = ref(false);
const desktop = useMediaQuery('(min-width: 1024px)');
const header = useTemplateRef('header');
const sidebar = useTemplateRef('sidebar');
const main = useTemplateRef('main');

async function closeSidebar() {
  const hadFocus = sidebar.value?.$el.contains(document.activeElement);
  sidebarOpen.value = false;
  // Wait until the page is no longer inert, or the browser refuses to focus the toggle.
  await nextTick();
  if (hadFocus && !desktop.value) header.value?.focusSidebarToggle();
}

watch(desktop, (isDesktop) => {
  if (isDesktop) sidebarOpen.value = false;
});

// Escape closes the profile menu first, then the mobile sidebar.
onKeyStroke('Escape', () => {
  if (menuOpen.value) {
    menuOpen.value = false;
    header.value?.focusProfileButton();
  } else if (sidebarOpen.value) {
    closeSidebar();
  }
});

// After client-side navigation: close the drawer and move focus to the new page, like a page load would.
watch(
  () => route.fullPath,
  async (_to, from) => {
    if (from === undefined) return;
    sidebarOpen.value = false;
    menuOpen.value = false;
    await nextTick();
    main.value?.focus();
  },
);

onMounted(() => void session.refreshBadge());
</script>

<template>
  <a
    href="#main"
    class="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:shadow"
  >
    Skip to content
  </a>
  <div class="flex h-full">
    <AppSidebar ref="sidebar" :open="sidebarOpen" @close="closeSidebar" />
    <!-- While the mobile drawer is open, the page behind it is inert: no focus, clicks or screen-reader browsing. -->
    <div class="flex min-w-0 flex-1 flex-col" :inert="(sidebarOpen && !desktop) || undefined" data-testid="page-content">
      <AppHeader ref="header" v-model:menu-open="menuOpen" :sidebar-open="sidebarOpen" @open-sidebar="sidebarOpen = true" />
      <main id="main" ref="main" class="flex-1 overflow-y-auto focus:outline-hidden" tabindex="-1">
        <div class="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
          <RouterView />
        </div>
      </main>
    </div>
  </div>
</template>
