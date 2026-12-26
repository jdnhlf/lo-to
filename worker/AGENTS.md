# worker

Read `README.md` in this folder for routes, HTTP API, passkeys and security. All state that must survive hibernation lives in Durable Object SQLite; keep nothing in instance fields. The server is authoritative. A presentation connection receives only the public payload and cannot mutate the session.

Worker tests run inside workerd through `@cloudflare/vitest-plugin` and drive the Worker with `exports.default.fetch`, including the WebSocket upgrade. Use no hand-written Durable Object mock.
