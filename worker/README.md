# worker/

The Cloudflare Worker holding live session state in Durable Objects. It owns host credential storage, PIN allocation and lookup, admin passkeys, and one `SessionServer` Durable Object per session. No database, no accounts.

## Layout

- `index.ts` routes `/admin/credentials`, the four `/admin/passkey` routes, `/sessions` and `/internal/release-pin` to the `RegistryServer` Durable Object, and WebSocket traffic to one PartyServer Durable Object per session. `/health` returns `{"ok": true}`.
- `registry.ts` stores credential hashes and PINs in Durable Object SQLite, allocates unique six-digit PINs, releases them on close, and rate-limits PIN lookups and session creation by client IP. It also stores admin passkeys and verifies their registration and login.
- `auth.ts` generates credentials, signs HMAC-SHA256 tokens, and signs passkey challenges and admin sessions.
- `session.ts` is the session room. It initialises from the host token and keeps join, resume, lobby roles, presence, co-host promotion, host ticket additions, previous tickets, marks, draws, settings, Kinh, results and rematch in Durable Object SQLite, so a reconnect restores the seat and the game.
- `wrangler.jsonc` binds the `SessionServer` and `RegistryServer` Durable Objects, declares their SQLite migrations and turns on observability.
- `*.test.ts` run inside workerd through `@cloudflare/vitest-plugin` and drive the Worker with `exports.default.fetch`, including the WebSocket upgrade. `load.test.ts` runs a full game with 200 players, 400 tickets and 20 draws in the same suite.

## Session lifecycle

- A host disconnect pauses the game, a co-host can resume and draw, and after two minutes the longest-present player is offered host controls.
- An empty session closes after ten minutes, releases its PIN and is wiped an hour after close.
- A session holds at most 200 players. Joins are refused once the game is finished. Joins are rate-limited per client IP (300 a minute); tickets have no preview or claim rate limits because host and co-host additions replace claiming.
- Host or co-host adds a positive number of whole tickets to a player; each new ticket holds a flat 9 rows (45 numbers) rendered as three sections of 3 rows, and no ticket carries a code or token. Adding generates whole tickets immediately, consumes selected previous tickets first and rejects additions that exceed the player's remaining capacity or arrive when the game is finished.
- `maxTicketsPerPlayer` rejects updates outside the lobby. Rematch snapshots active tickets whole into previous tickets for player keep selection in the lobby, and kept previous tickets retain their stored rows; starting the game or removing a player deletes previous tickets.
- Session state uses the new `player_tickets`, `ticket_marks` and `previous_tickets` tables. On first init of an older room the Worker copies legacy `tickets` grouped by `set_id` and remaps legacy `marks` into the new tables, and copies `tickets_per_set` into `grids_per_ticket` for rollback; legacy tables and column stay intact so an older Worker can roll back. New tickets are fixed at three sections of three rows. The 200-player cap and join and lookup rate limits stay.
- `game_results` snapshots the claiming player's nickname in `winner_nickname` when a win is recorded and leaves it NULL on a draw. A legacy row with no snapshot falls back to the player row when the result is read, and a removed player yields null so the client shows its anonymous fallback.
- A session room is at `ws://localhost:8787/parties/session-server/<sessionId>`. Connect with `?token=<token>` to resume a host, co-host or player seat, or with `?pin=<pin>` for a new player, which must then send a `join` message. A host connection creates the session on first contact. The presentation screen connects with `?present=1&pin=<pin>`, and the PIN must match the session PIN.

## Host credentials

Creating a session requires an owner-issued, single-use credential. The Worker stores only the SHA-256 hash of each token, plus its status and issued, used and revoked times.

`POST /admin/credentials` requires `Authorization: Bearer <ADMIN_TOKEN>` or an admin session token from a passkey login, and a JSON body with an `action`:

- `{"action":"issue"}` returns the token once, with its id and timestamps.
- `{"action":"list"}` returns every credential without tokens.
- `{"action":"revoke","id":"<id>"}` revokes an unused credential. A used or already revoked credential returns 409.

`POST /internal/release-pin` stays on `ADMIN_TOKEN` only. The `pnpm credentials` CLI also uses `ADMIN_TOKEN` and needs no passkey.

`POST /sessions` with `{"credential":"<token>"}` spends the credential atomically and returns `{ sessionId, pin, hostToken, hostPlayerId }`. An unknown credential returns 404, a used one 409 and a revoked one 410. The route allows cross-origin calls from the Vercel app and answers `OPTIONS` with 204. More than 60 requests a minute from one client IP return 429 with `Retry-After`.

`GET /sessions?pin=<pin>` returns `{ sessionId }` while the PIN is active, so a typed PIN becomes a session room address. Any other PIN returns 404. The lookup carries the same CORS headers as creation. More than 300 lookups a minute from one client IP return 429 with `Retry-After`.

Preview Workers deployed by `.github/workflows/preview.yml` are separate Workers per PR, so each PR has its own Durable Objects, registry, credentials and sessions. `ADMIN_ORIGIN` in `wrangler.jsonc` remains the production origin, so `/a` and the admin passkey routes are production-only; the preview workflow issues a host credential with the preview Worker's `ADMIN_TOKEN` and posts the `/h/<token>` link in the PR comment.

## Passkeys

Passkeys protect the admin credentials screen, which runs the WebAuthn ceremony on the public web origin in `ADMIN_ORIGIN`. The relying-party id is the hostname of `ADMIN_ORIGIN`, so a missing or invalid value makes every admin passkey route return 500 `server-misconfigured`. `ADMIN_TOKEN` still bootstraps the first passkey and recovers access if the passkey is lost. Use a hostname rather than an IP address, because browsers reject an IP address as a WebAuthn relying-party id.

- `POST /admin/passkey/register/options` requires `ADMIN_TOKEN` or a valid admin session. An optional `{ "label": "Laptop" }` names the passkey, up to 40 characters. It returns `{ options, challengeToken }` with the existing credentials excluded, `residentKey` and `userVerification` set to `preferred`, and ES256 and RS256 allowed.
- `POST /admin/passkey/register/verify` takes `{ response, challengeToken, label }` under the same auth, verifies the registration against `ADMIN_ORIGIN` and the relying-party id, stores the credential, and returns `{ token }` for a 30 minute admin session.
- `POST /admin/passkey/login/options` is unauthenticated. It returns `{ options, challengeToken }` with the stored credentials as the allow-list, or 409 `{ "error": "no-passkeys" }` when none are registered.
- `POST /admin/passkey/login/verify` takes `{ response, challengeToken }`, verifies the assertion, updates the counter and last-used time, and returns `{ token }`.

Challenge tokens are HMAC-signed and expire after 5 minutes. Admin sessions are HMAC-signed and expire after 30 minutes, both with `TOKEN_SECRET`. Login options and login verification allow 30 requests a minute per client IP and return 429 with `Retry-After` past that. The admin routes answer `OPTIONS` with 204 and send `Access-Control-Allow-Origin` only when the request origin equals `ADMIN_ORIGIN`.

Playwright drives the WebAuthn ceremony with a Chromium virtual authenticator.

## Security

- Admin credential routes require `Authorization: Bearer <ADMIN_TOKEN>` or a valid 30 minute admin session from a passkey. `/internal/release-pin` requires `ADMIN_TOKEN`.
- Passkey challenges and admin sessions are HMAC-SHA256 signed with `TOKEN_SECRET` and checked in constant time.
- Host, co-host and player session tokens are HMAC-SHA256 signed and bound to the session id.
- A presentation connection requires the session PIN, receives only the public payload and cannot mutate the session.
- PIN lookups, session creation, passkey login options and passkey login verification are rate-limited per client IP. Joins are rate-limited inside the session room.
- `ADMIN_TOKEN` and `TOKEN_SECRET` stay in Worker bindings and are never sent to the browser.

`ADMIN_ORIGIN` defaults to `https://jdnhlf-lo-to.vercel.app` in `wrangler.jsonc`. It is the public web origin that runs the WebAuthn ceremony, not the Worker origin. Override it per environment, for example `ADMIN_ORIGIN=http://localhost:3000` in `.dev.vars`. Secret setup and the credentials CLI are in [../CONTRIBUTING.md](../CONTRIBUTING.md#secrets-and-credentials).
