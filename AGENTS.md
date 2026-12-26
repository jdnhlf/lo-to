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
- Ephemeral previews are deployed by `.github/workflows/preview.yml` when the `preview` label is on an open same-repo PR. `labeled`, `synchronize` and `reopened` deploy the PR head SHA with `vercel pull --yes --environment=preview`, `vercel build` and `vercel deploy --prebuilt` (no `--prod`), update the sticky `<!-- preview -->` comment with the URL and remove previous deployments when the URL changes; `unlabeled` and `closed` remove every preview deployment in the comment and clear it. Failed removals stay in a pending-removal section of the comment for the next deploy or cleanup to retry. Fork PRs never reach `VERCEL_TOKEN`. Previews share the production Worker, so `/a` stays production-only: issue a host credential from production `/a` and open `/h/<token>` on the preview origin, since `/sessions` allows any origin. Create the label once with `gh label create preview -R jdnhlf/lo-to`. The label trigger only fires once the workflow is on the default branch; after it is, `workflow_dispatch` with the `pr` input deploys an open labelled PR or removes any recorded preview deployments.
- Do not mock your own modules. Stub only boundaries outside your control, such as a third-party HTTP call.

## Commands

- `pnpm format` and `pnpm format:check`
- `pnpm lint`
- `pnpm test:unit`
- `pnpm test:worker`
- `pnpm worker:typecheck`
- `pnpm build`, then `pnpm test:e2e`
- `pnpm worker:dev`
