# lo-to

Vietnamese fairground bingo, played live with friends. Phone-first Next.js app, a public presentation screen for a TV, and a Cloudflare Worker holding live session state.

## What is here

- `src/app` is the Next.js app router front end, deployed to Vercel.
- `worker/index.ts` is the Cloudflare Worker. One PartyServer Durable Object per session; for now it echoes WebSocket messages so the wiring can be tested.
- `wrangler.jsonc` binds the `SessionServer` Durable Object, declares its SQLite migration and turns on observability.
- `.github/workflows/deploy.yml` runs the tests, then deploys the app to Vercel and the Worker to Cloudflare.
- `src/lib/app-name.ts` reads `NEXT_PUBLIC_APP_NAME`, then the Vercel project name.

## Local setup

1. Run `pnpm install`.
2. Run `pnpm dev` and open http://localhost:3000.
3. Run `pnpm worker:dev` for the Worker on http://localhost:8787.

A session room is at `ws://localhost:8787/parties/session-server/<room>`. Node and pnpm versions are pinned by `.node-version` and the `packageManager` field.

## Commands

- `pnpm format` and `pnpm format:check`
- `pnpm lint`
- `pnpm test:unit`
- `pnpm test:worker`
- `pnpm worker:typecheck`
- `pnpm build`, then `pnpm test:e2e`
- `pnpm worker:dev`
- `pnpm worker:deploy`

## Deploy

Every push to `main` deploys both targets. The Vercel project and the Worker are both named `jdnhlf-lo-to`. `VERCEL_TOKEN` is an organisation secret. `CLOUDFLARE_API_TOKEN` is a repository secret scoped to the one Worker. `CLOUDFLARE_ACCOUNT_ID` is an organisation variable.

The Vercel deploy step hides `.git` for the duration of the upload because Hobby deployments carrying a commit author other than the account owner are blocked with `TEAM_ACCESS_REQUIRED`.

## Install as an app

The app ships a web app manifest at `/manifest.webmanifest` and a service worker at `/sw.js`, so a browser can install it as a standalone app. The worker caches the app shell and its assets. It only registers in a production build.
