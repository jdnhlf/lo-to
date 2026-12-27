# lo-to

Next.js app router front end on Vercel, plus a Cloudflare Worker that holds live session state in one Durable Object per session. No database, no accounts.

Read `docs/plan.md` before starting a slice.

## Docs

- `CONTRIBUTING.md` has local setup, commands, architecture, secrets and deploy.
- `src/app/README.md` and `src/app/AGENTS.md` cover routes, host tabs and screen conventions.
- `worker/README.md` and `worker/AGENTS.md` cover the Worker API, session room, passkeys and security.
- `e2e/README.md` and `e2e/AGENTS.md` cover the Playwright suite, journey evidence and visual review.

## Testing

- Vitest covers the pure logic: ticket generation, claim verification, game stats, the draw pool, language dictionaries, scan-target parsing and `appName` precedence.
- Worker tests run inside workerd through `@cloudflare/vitest-plugin` and drive the Worker with `exports.default.fetch`, including the WebSocket upgrade. They cover the registry and rate limits, session join and resume, the lobby, ticket assignment and previous tickets, the game loop, Kinh, settings, rematch, the public presentation payload and resilience. No hand-written Durable Object mock. `worker/load.test.ts` runs a full game with 200 players, 400 tickets and 20 draws in the same suite.
- Playwright covers the journeys that must not break: the home page, admin credentials, session creation from a credential, joining, host player-QR scan and ticket assignment, previous-ticket keep, host tabs, settings, the live game and marking, Kinh, rematch, the presentation screen, reconnect and resilience, co-host promotion and the host archive. Separate browser contexts stand in for host, player and presentation. Add a spec there when a user-visible flow changes.
- Existing Playwright specs capture journey evidence, and tests tagged `{ tag: "@visual" }` compare deterministic screenshots against committed baselines in `e2e/snapshots`. CI compares PR screens against `main`, publishes evidence to `visual-evidence-store` and updates a sticky PR comment; baselines are updated only by applying the `update-snapshots` label to a PR, never by hand. The full workflow is in `e2e/README.md`.
- Ephemeral previews are deployed by `.github/workflows/preview.yml` when the `preview` label is on an open same-repo PR. `labeled`, `synchronize` and `reopened` deploy the PR head SHA with `pnpm worker:deploy --name "jdnhlf-lo-to-pr-<number>"`, set `ADMIN_TOKEN` and `TOKEN_SECRET` on that Worker from `PREVIEW_ADMIN_TOKEN` and `PREVIEW_TOKEN_SECRET`, wait for `/health`, then run `vercel pull --yes --environment=preview`, `vercel build` with `NEXT_PUBLIC_GAME_URL` set to `https://jdnhlf-lo-to-pr-<number>.jd-2ed.workers.dev` and `vercel deploy --prebuilt` (no `--prod`), issue a fresh single-use host credential from the preview Worker and update the sticky `<!-- preview -->` comment with the Vercel preview URL, Worker URL, `/h/<token>` host link and commit/Actions run; previous Vercel deployments are pruned. `unlabeled` and `closed` delete the PR Worker and every preview deployment in the comment and clear it to `Preview removed.` only when all removals succeed; failed removals stay under a pending-removal heading for retry. Fork PRs are skipped and never reach Cloudflare or Vercel secrets. Each preview Worker has isolated Durable Objects, registry, credentials, sessions and SQLite state, from repository secrets `PREVIEW_ADMIN_TOKEN`, `PREVIEW_TOKEN_SECRET` and `CLOUDFLARE_PREVIEW_API_TOKEN` (account-level Workers Scripts access) plus `vars.CLOUDFLARE_ACCOUNT_ID` and the existing `VERCEL_TOKEN`. The host link is public in the comment, single-use and grants only a host session on that isolated Worker; rerun the workflow or run `LO_TO_WORKER_URL=<worker-url> ADMIN_TOKEN=<preview-admin-token> LO_TO_APP_URL=<preview-url> pnpm credentials issue` for a new one. `/a` stays production-only: `ADMIN_ORIGIN` stays the production origin and previews are tested by opening the issued host link. Create the label once with `gh label create preview -R jdnhlf/lo-to`. The label trigger only fires once the workflow is on the default branch; after it is, `workflow_dispatch` with the `pr` input deploys an open labelled PR or removes the PR Worker and recorded preview deployments for a closed or unlabelled PR.
- Do not mock your own modules. Stub only boundaries outside your control, such as a third-party HTTP call.

## Acceptance

- Walk PR acceptance on the ephemeral preview deployment, not production: apply the `preview` label to an open same-repo PR (with the label present, `workflow_dispatch` with the `pr` input runs the same deploy), then use the Vercel preview URL and the issued `/h/<token>` host link from the sticky `<!-- preview -->` comment and confirm the comment's commit matches the PR head SHA. Check the preview Worker at `<worker-url>/health` for `{"ok":true}`; its root returns 404. `/a` stays production-only; previews are tested by opening the issued host link.
- Acceptance evidence is visual when the change is user-visible: on the preview, open the host link, create a session, join a player, start the game and draw until the changed behaviour is visible, then capture a screenshot at each checkpoint. Stop once the change has been shown; a full game is not required. Changes that cannot be exercised that way without complicated setup, such as CI or workflow config, skip the walk and note what was checked instead.
- Local runs are not part of acceptance; Playwright covers the journeys in CI and locally (`e2e/README.md`). User-visible flow changes are covered by extending Playwright under `e2e/`; note those steps as covered by the spec and walk only what it cannot cover. Never update visual baselines by hand.

## Commands

- `pnpm format` and `pnpm format:check`
- `pnpm lint`
- `pnpm test:unit`
- `pnpm test:worker`
- `pnpm worker:typecheck`
- `pnpm build`, then `pnpm test:e2e`
- `pnpm worker:dev`
