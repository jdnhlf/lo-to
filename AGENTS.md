# lo-to

Next.js app router front end on Vercel, plus a Cloudflare Worker that holds live session state in one Durable Object per session. No database, no accounts.

Read `docs/plan.md` before starting a slice.

## Testing

- Vitest covers the pure logic: ticket generation, claim verification, game stats, the draw pool, language dictionaries, ticket-link parsing and `appName` precedence.
- Worker tests run inside workerd through `@cloudflare/vitest-plugin` and drive the Worker with `exports.default.fetch`, including the WebSocket upgrade. They cover the registry and rate limits, session join and resume, the lobby, tickets and claims, the game loop, Kinh, settings, rematch, the public presentation payload and resilience. No hand-written Durable Object mock. `worker/load.test.ts` runs a full game with 200 players, 400 tickets and 20 draws in the same suite.
- Playwright covers the journeys that must not break: the home page, admin credentials, session creation from a credential, joining and claiming by link, code or QR scan, the ticket desk, host tabs, settings, the live game and marking, Kinh, rematch, the presentation screen, reconnect and resilience, co-host promotion and the host archive. Separate browser contexts stand in for host, player and presentation. Add a spec there when a user-visible flow changes.
- `e2e/journey.spec.ts` drives the critical flow with fixed data and captures journey evidence screenshots into `test-results/evidence`, attached to the Playwright report. CI uploads them as the `journey-evidence` artifact, publishes them to the unprotected `visual-evidence-store` branch under `pr-<number>/` or `main/`, and updates a sticky PR comment with the gallery and link to the Actions run.
- `e2e/visual.spec.ts` compares deterministic screenshots against committed chromium-linux baselines in `e2e/visual.spec.ts-snapshots`, using fixed viewports, English, fixed session data and masks for dynamic PINs, links, QR codes and ticket grids. When a PR changes a baseline, CI publishes main (expected), PR (actual) and diff images to `visual-evidence-store` and shows them under "Visual changes vs main" in the sticky comment with the `update-snapshots` label instruction.
- Baselines are updated only by applying the `update-snapshots` label to a PR. The Update snapshots workflow regenerates the visual snapshots on the PR head branch, commits only the snapshot directory as `github-actions[bot]`, pushes to the branch, dispatches the CI workflow for the new commit and removes the label. Because a `GITHUB_TOKEN` push does not trigger new workflow runs, the dispatch runs CI with `workflow_dispatch` and the `pr` input; the CI deploy jobs run only on pushes to `main` or manual `workflow_dispatch` without a `pr` input. Create the label once with `gh label create update-snapshots -R jdnhlf/lo-to` if it does not exist.
- Run `pnpm exec playwright test e2e/visual.spec.ts --update-snapshots` locally only to generate initial baselines or recover; do not edit baselines by hand in the normal PR flow.
- Do not mock your own modules. Stub only boundaries outside your control, such as a third-party HTTP call.

## Commands

- `pnpm format` and `pnpm format:check`
- `pnpm lint`
- `pnpm test:unit`
- `pnpm test:worker`
- `pnpm worker:typecheck`
- `pnpm build`, then `pnpm test:e2e`
- `pnpm worker:dev`
