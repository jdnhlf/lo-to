# template-web-local

A small Next.js starter with no backend: app router, TypeScript, Tailwind, and a counter that persists to the browser's IndexedDB. There is no database, no auth, no API routes and no secrets beyond the Vercel token used by CI.

## First steps after generating

1. Confirm the app name. The deploy workflow sets `NEXT_PUBLIC_APP_NAME` from the repository name, so the default is usually right already.
2. Replace `public/icons/icon-192.png` and `public/icons/icon-512.png`.
3. Rewrite the opening paragraph above.

## What is here

- `src/lib/storage.ts` wraps `idb-keyval` with typed `load` and `save` helpers, an in-memory fallback and an IndexedDB availability probe.
- `src/components/counter.tsx` reads the stored count after mount, writes on change, and exports and imports the value as JSON.
- `src/app/page.tsx` is the single page and states that the data is device-bound.
- `.github/workflows/deploy.yml` deploys every push to `main` to Vercel.

## Local setup

1. Run `pnpm install`.
2. Run `pnpm dev` and open http://localhost:3000.

Use `pnpm build` for a production build and `pnpm lint` for ESLint. Node and pnpm versions are pinned by `.node-version` and the `packageManager` field.

Tests are `pnpm test:unit` for Vitest and `pnpm test:e2e` for Playwright, which needs `pnpm build` first because it starts the production server. Run `pnpm format` after edits; `pnpm format:check` runs in CI and Prettier also sorts Tailwind classes.

## How the counter persists

The count is stored under the `counter` key in IndexedDB. The component renders a loading state on the server and during the first client render, then loads the stored value in `useEffect`; the server HTML and the first client render therefore agree and hydration does not mismatch. If IndexedDB is unavailable, for example in some private or embedded browsers, storage falls back to an in-memory map for the life of the page and the UI says so. Nothing is sent to a server, so clearing site data deletes the count; Export JSON is the only backup.

## Install as an app

The app ships a web app manifest at `/manifest.webmanifest` and a service worker at `/sw.js`, so a browser can install it as a standalone app. The worker caches the app shell and its assets, which keeps the counter working offline: the page loads from the cache and the count is read from and written to IndexedDB as usual. The data itself already lives in IndexedDB, so clearing site data removes both the stored count and the cached shell. The worker only registers in a production build.

## Deployment model

A test job runs the Vitest unit suite with `pnpm test:unit` and a chromium-only Playwright suite against a production build, and it gates the deploy. Every push to `main`, and any manual run of the Deploy workflow, links the Vercel project named `jdnhlf-<repo name>`, pulls the production environment, builds with `vercel build --prod` and ships with `vercel deploy --prebuilt --prod`. The only secret is `VERCEL_TOKEN`; set its repository access to all repositories. The deploy step hides `.git` for the duration of the upload because Hobby deployments carrying a commit author other than the account owner are blocked with `TEAM_ACCESS_REQUIRED`. Whether a project created by the first `vercel link` picks the Next.js framework preset has not been verified, so check the project settings if the first deploy fails. The app name comes from `NEXT_PUBLIC_APP_NAME`, which the build step sets from the repository name.
