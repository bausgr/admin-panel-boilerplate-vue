# client/CLAUDE.md

Vue client conventions (loaded when working under `client/`). Project-wide rules stay in the root `CLAUDE.md`.

## Vue client

- Vite root `client/` (`client/vite.config.ts`, `client/tsconfig.json`, `client/index.html`), output `public/` (gitignored, emptied on each build). Aliases `@` → `client/src`, `@shared` → `src/shared`. Follow the `vue-development` skill: `<script setup lang="ts">`, typed `defineProps<{}>()` / `defineEmits<{}>()`, `defineModel()` for v-model, computed over watchers, composables start inline and move to `composables/` once reused (no toasts/UI in them; expose error state).
- `api/client.ts`: `api<T>(url, { method, body, refresh, redirectOn401 })`: JSON in/out, CSRF header from the `csrf_token` cookie, one shared `/api/auth/refresh` on 401 then retry, then the unauthorized handler (back to sign-in); throws `ApiError` (`status`, `message`, `fields`). `errorMessage(err)`, `ensureCsrfCookie()` (fallback in case the cookie is missing; sign-in calls it). Every API call goes through `api()`, or data-changing requests get 403.

## Styling conventions

- Front-end assets are npm packages bundled by Vite (no CDNs): Tailwind CSS v4 via `@tailwindcss/vite`, Inter (`@fontsource-variable/inter`), Font Awesome free (`@fortawesome/fontawesome-free`, solid icons, `fas fa-*` classes).
- Theme lives once in `client/src/style.css` (`@theme`: Inter as `font-sans`, `brand-50/100/500/600/700` indigo). Tailwind v4 names: `shadow-xs` (v3 `shadow-sm`), `rounded-sm` (v3 `rounded`), `outline-hidden` (v3 `outline-none`).
- Palette is `slate` neutrals plus `brand`; status badges use emerald/amber/slate/rose/brand with `ring-1 ring-inset` (`StatusBadge`).
- Active nav item is marked with `aria-current="page"` (styled by the `.nav-link[aria-current='page']` rule), not a class. Interactive controls carry ARIA attributes (`aria-expanded`, `aria-label`) bound to state.
