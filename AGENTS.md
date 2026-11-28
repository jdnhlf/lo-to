# template-web-local

Next.js app router with no backend. All state lives in IndexedDB in the visitor's browser.

## Testing

- Vitest covers the storage wrapper against `fake-indexeddb`, which runs the real IndexedDB API in memory, plus `appName` precedence. No hand-written storage mock.
- Playwright covers the journeys that must not break: the counter increments, survives a reload, exports JSON, plus the manifest and service worker. Add a spec there when a user-visible flow changes.
- Quota pressure, install prompts and iOS storage eviction cannot be exercised in CI. State them as unverified rather than simulating them.
- Do not mock your own modules. Stub only boundaries outside your control, such as a third-party HTTP call.

## Commands

- `pnpm format` and `pnpm format:check`
- `pnpm lint`
- `pnpm test:unit`
- `pnpm build`, then `pnpm test:e2e`
