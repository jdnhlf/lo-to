# lo-to

Next.js app router front end on Vercel, plus a Cloudflare Worker that holds live session state in one Durable Object per session. No database, no accounts.

Read `docs/plan.md` before starting a slice.

## Testing

- Vitest covers `appName` precedence.
- Worker tests run inside workerd through `@cloudflare/vitest-plugin` and drive the Worker with `exports.default.fetch`, including the WebSocket upgrade. No hand-written Durable Object mock.
- Playwright covers the journeys that must not break: the home page, an installable manifest and service worker registration. Add a spec there when a user-visible flow changes.
- Do not mock your own modules. Stub only boundaries outside your control, such as a third-party HTTP call.

## Commands

- `pnpm format` and `pnpm format:check`
- `pnpm lint`
- `pnpm test:unit`
- `pnpm test:worker`
- `pnpm worker:typecheck`
- `pnpm build`, then `pnpm test:e2e`
- `pnpm worker:dev`
