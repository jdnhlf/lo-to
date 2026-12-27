# Contributing

Technical setup, architecture and deployment for lo-to. Product information is in [README.md](README.md).

## Local setup

1. Run `pnpm install`.
2. Copy `.dev.vars.example` to `.dev.vars` and set `ADMIN_TOKEN` and `TOKEN_SECRET`. The example sets `ADMIN_ORIGIN=http://localhost:3000`.
3. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_GAME_URL=http://localhost:8787`.
4. Run `pnpm dev` and open http://localhost:3000.
5. Run `pnpm worker:dev` for the Worker on http://localhost:8787.

Production builds set `NEXT_PUBLIC_GAME_URL=https://jdnhlf-lo-to.jd-2ed.workers.dev` in the Vercel build step. Node and pnpm versions are pinned by `.node-version` and the `packageManager` field.

A session room is at `ws://localhost:8787/parties/session-server/<sessionId>`. Connect with `?token=<token>` to resume a host, co-host or player seat, or with `?pin=<pin>` for a new player, which must then send a `join` message. A host connection creates the session on first contact.

## Commands

- `pnpm format` and `pnpm format:check`
- `pnpm lint`
- `pnpm test:unit`
- `pnpm test:worker`
- `pnpm worker:typecheck`
- `pnpm build`, then `pnpm test:e2e`
- `pnpm shadcn add <name>`
- `pnpm worker:dev`
- `pnpm worker:e2e`
- `pnpm worker:deploy`
- `pnpm worker:delete --name <worker> --force`
- `pnpm worker:secret <name>`
- `pnpm credentials <issue|list|revoke <id>>`

## Architecture

- `src/app` is the Next.js app router front end, deployed to Vercel. Routes, host tabs and screen behaviour are in [src/app/README.md](src/app/README.md).
- `src/components` holds shared components, including the shadcn primitives in `src/components/ui`.
- `src/lib` holds shared helpers: `src/lib/i18n.ts` has the English and Vietnamese dictionaries, defaulting to Vietnamese; `src/components/language-provider.tsx` stores the device language under `loto:language`, otherwise following the host's session default; `src/lib/app-name.ts` reads `NEXT_PUBLIC_APP_NAME`, then the Vercel project name.
- `worker` is the Cloudflare Worker, with one Durable Object per session and a registry Durable Object. Routing, HTTP API, passkeys and security are in [worker/README.md](worker/README.md).
- `e2e` is the Playwright suite and visual review workflow. See [e2e/README.md](e2e/README.md).
- `.github/workflows/deploy.yml` runs the tests, then deploys the app to Vercel and the Worker to Cloudflare. `.github/workflows/preview.yml` deploys an ephemeral Vercel preview and a per-PR Cloudflare Worker when a PR carries the `preview` label.
- `docs/plan.md` is the slice plan and architecture rules; read it before starting a slice.

## UI and components

The interface uses shadcn/ui with the new-york style. Primitives live in `src/components/ui`, and `components.json` points at `src/app/globals.css` with the `@/components`, `@/lib/utils`, `@/components/ui`, `@/lib` and `@/hooks` aliases. Add another primitive with `pnpm shadcn add <name>`; the CLI is a local dev dependency, so nothing runs through `pnpm dlx`.

The shadcn tokens map onto the Tet palette in `globals.css`: `--primary` is bright festival red, `--secondary` and `--ring` are the gold accent, `--card`, `--popover`, `--muted` and `--accent` use the warm ticket and panel papers, and `--border` and `--input` use the gold ticket edge. Dark mode stays under `prefers-color-scheme` with its own token block, and no `.dark` variant is registered, so Tailwind's `dark:` utilities follow the same media query. The 20px root size, festive ribbon, lanterns, animations and print rules all remain.

The interface uses large type by default, and the Tet fairground palette, ticket-paper cues and number animation live in `src/app/globals.css`. The home hero hangs two CSS lanterns over a gold-trimmed festive card, a fixed red-to-gold ribbon with bunting caps every page, and the body carries a warm confetti pattern.

## Secrets and credentials

`ADMIN_TOKEN` guards the admin endpoint and bootstraps passkey registration. `TOKEN_SECRET` signs host, co-host, player and ticket tokens, plus passkey challenges and admin sessions. Both are runtime secrets and never live in `wrangler.jsonc`.

`ADMIN_ORIGIN` is a Worker var declared in `wrangler.jsonc` and defaults to `https://jdnhlf-lo-to.vercel.app`. It is the public web origin that runs the WebAuthn ceremony, not the Worker origin. Override it per environment, for example `ADMIN_ORIGIN=http://localhost:3000` in `.dev.vars`. Use a hostname rather than an IP address, because browsers reject an IP address as a WebAuthn relying-party id.

For local development, `.dev.vars` supplies the secrets to `wrangler dev`. For the deployed Worker, set each secret with:

```sh
pnpm worker:secret ADMIN_TOKEN
pnpm worker:secret TOKEN_SECRET
```

Production Worker secrets are `ADMIN_TOKEN` and `TOKEN_SECRET`. Preview Workers get their own `ADMIN_TOKEN` and `TOKEN_SECRET` from the repository secrets `PREVIEW_ADMIN_TOKEN` and `PREVIEW_TOKEN_SECRET`, generated as fresh random values separate from production. Preview Workers are deployed, updated and deleted with the repository secret `CLOUDFLARE_PREVIEW_API_TOKEN`, which needs account-level access to deploy, set secrets on and delete Workers (for example Workers Scripts: Edit), and the `CLOUDFLARE_ACCOUNT_ID` organisation variable; the production `CLOUDFLARE_API_TOKEN` is scoped to the one production Worker and cannot manage PR Workers. The preview deploy also needs `VERCEL_TOKEN` and fails before touching Cloudflare or Vercel if any of these secrets or variables is missing.

The CLI reads `LO_TO_WORKER_URL` (default `http://localhost:8787`), `ADMIN_TOKEN` and `LO_TO_APP_URL` (default `http://localhost:3000`). It authenticates with `ADMIN_TOKEN`, so passkeys are not needed:

```sh
pnpm credentials issue
pnpm credentials list
pnpm credentials revoke <id>
```

For the deployed Worker, pass the production URL and admin token:

```sh
LO_TO_WORKER_URL=https://jdnhlf-lo-to.jd-2ed.workers.dev ADMIN_TOKEN=... pnpm credentials issue
```

`issue` prints the credential id, the token and the host link at `LO_TO_APP_URL/h/<token>`.

For a preview Worker, pass its URL, the preview admin token and the Vercel preview URL:

```sh
LO_TO_WORKER_URL=https://jdnhlf-lo-to-pr-<number>.jd-2ed.workers.dev ADMIN_TOKEN=... LO_TO_APP_URL=<preview-url> pnpm credentials issue
```

The preview workflow runs this after each successful deploy and posts the resulting single-use host link in the sticky PR comment.

The Worker HTTP API and passkey routes are documented in [worker/README.md](worker/README.md).

## Deploy

Every push to `main` deploys both targets. The Vercel project and the Worker are both named `jdnhlf-lo-to`. `VERCEL_TOKEN` is an organisation secret. `CLOUDFLARE_API_TOKEN` is a repository secret scoped to the one Worker. `CLOUDFLARE_ACCOUNT_ID` is an organisation variable.

The Vercel deploy step hides `.git` for the duration of the upload because Hobby deployments carrying a commit author other than the account owner are blocked with `TEAM_ACCESS_REQUIRED`.

Applying the `preview` label to an open same-repo PR deploys an ephemeral Vercel preview and a per-PR Cloudflare Worker named `jdnhlf-lo-to-pr-<number>` at `https://jdnhlf-lo-to-pr-<number>.jd-2ed.workers.dev`, and puts both URLs in a sticky PR comment. Each preview Worker has its own Durable Objects, registry, credentials, sessions and SQLite state, so previews are isolated from production and from other PRs. Pushes and reopened PRs redeploy the same Worker and a new Vercel deployment while the label stays on, prune previous Vercel deployments and post a fresh single-use host link in the comment. Removing the label or closing the PR deletes the PR Worker and removes every preview deployment found in the comment, and clears the comment to `Preview removed.` only when everything is removed; failed removals stay under a pending-removal heading for retry on the next deploy or cleanup. Fork PRs are skipped and never receive Cloudflare or Vercel secrets. The preview deploy needs repository secrets `PREVIEW_ADMIN_TOKEN`, `PREVIEW_TOKEN_SECRET` and `CLOUDFLARE_PREVIEW_API_TOKEN`, the `CLOUDFLARE_ACCOUNT_ID` organisation variable and the existing `VERCEL_TOKEN` organisation secret; production `ADMIN_TOKEN` and `TOKEN_SECRET` are never used by preview Workers.

The preview workflow checks out the PR head, installs dependencies, deploys the PR Worker with `pnpm worker:deploy --name "jdnhlf-lo-to-pr-<number>"`, sets `ADMIN_TOKEN` and `TOKEN_SECRET` on it from `PREVIEW_ADMIN_TOKEN` and `PREVIEW_TOKEN_SECRET`, waits for `GET /health` to report ok, links and pulls the Vercel `preview` environment, builds with `NEXT_PUBLIC_GAME_URL` pointing at the PR Worker and the same `NEXT_PUBLIC_APP_NAME` as production, deploys with `vercel deploy --prebuilt` (hiding `.git` for the same Hobby reason), issues a host credential from the PR Worker, prunes previous Vercel deployments and updates the sticky comment with the Vercel preview URL, PR Worker URL, host link and commit/Actions run line. If the Worker deploy succeeds but a later step fails, the comment is not updated and the Worker remains for the next deploy or cleanup; if credential issuance fails, the job fails before updating the comment.

Each successful preview deploy issues a fresh single-use host credential with `pnpm credentials issue` against `LO_TO_WORKER_URL="https://jdnhlf-lo-to-pr-<number>.jd-2ed.workers.dev"`, `ADMIN_TOKEN="<PREVIEW_ADMIN_TOKEN>"` and `LO_TO_APP_URL="<Vercel preview URL>"`, and posts the resulting `/h/<token>` host link in the sticky comment. The host link is public in the PR comment but single-use and only grants a host session on that PR's isolated preview Worker; keep the preview secrets private. If a link has already been spent, rerun the workflow or issue another with `LO_TO_WORKER_URL=<worker-url> ADMIN_TOKEN=<preview-admin-token> LO_TO_APP_URL=<preview-url> pnpm credentials issue`. `/a` stays production-only: `ADMIN_ORIGIN` in `wrangler.jsonc` remains the production origin and admin passkey routes on preview Workers are not part of the supported preview flow, so test the preview by opening the issued host link on the Vercel preview rather than using `/a` on the preview Worker.

Create the label once with `gh label create preview -R jdnhlf/lo-to`. The label trigger only fires once the workflow is on the default branch; after it is, `workflow_dispatch` with the `pr` input deploys an open labelled PR or removes the PR Worker and any recorded preview deployments for a closed or unlabelled PR.

## Install as an app

The app ships a web app manifest at `/manifest.webmanifest` and a service worker at `/sw.js`, so a browser can install it as a standalone app. The worker caches the app shell and its assets. It only registers in a production build.
