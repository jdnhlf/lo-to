# lo-to

Vietnamese fairground bingo, played live with friends. Phone-first Next.js app, a public presentation screen for a TV, and a Cloudflare Worker holding live session state.

## What is here

- `src/app` is the Next.js app router front end, deployed to Vercel.
- `worker/index.ts` is the Cloudflare Worker. It routes admin, session creation and PIN lookup to the `RegistryServer` Durable Object, and WebSocket traffic to one PartyServer Durable Object per session.
- `worker/session.ts` is the session room. It initialises the session from the host token, handles join, resume, lobby roles, presence, co-host promotion and player removal in Durable Object SQLite, and holds the ticket table, desk counts and claims. A refused claim answers `claim-rejected` with a reason, the owner's nickname and the unclaimed tickets, and each player's state carries their own tickets. Start, draw and pause live in a single game row with the drawn numbers, and each ticket's marks are a separate table, so both survive a reconnect. Kinh verifies the claimed row against the drawn numbers, a false claim with the sit-out penalty writes a `claim_locks` row until enough draws pass, and a win or a host end writes one `game_results` row with the stats, the winning row and the finish time that both player and public state read back. The host edits every setting in one validated update, auto-draw runs on Durable Object alarms at the chosen pace, and a finished game takes rematch votes until the host resets everything except the players, settings and PIN.
- `worker/registry.ts` holds host credentials and PINs in Durable Object SQLite. `worker/auth.ts` generates credentials and signs HMAC-SHA256 tokens.
- A host disconnect pauses the game, a co-host can resume and draw, and after two minutes the longest-present player is offered host controls; an empty session closes after ten minutes, releases its PIN and is wiped an hour after close.
- `src/app/join` joins by PIN and resumes a stored player token. `src/app/host/[token]` creates or resumes a session from the owner credential, shows the host lobby and the ticket desk with the batch generator, live counts, ticket QR view and revoke. Once started, the host page shows the large current number and the drawn board, with Start, Draw, Pause, Resume and confirmed physical entry controls, plus End game with a confirmation and an anonymous result panel. Below the desk a host settings panel saves the session name, number range, draw mode, pace, auto-draw, ticket cap, false-claim penalty and co-host play, and the game controls show either the Draw button or physical entry while auto-draw names its pace. During play the player page shows the current number and an overview of every ticket, and the detail view marks and unmarks numbers, warns when marking an uncalled number, shows the ticket's own progress and holds a sticky Kinh button with its sit-out countdown, while the finished view says whether the player's claim won, lists their tickets and takes a one-press play-again vote. The host result panel shows the play-again vote count with a confirmed Rematch that resets the session to the lobby, and a player back in the lobby edits their nickname. `src/app/t/[token]` joins then claims the ticket in that link, and the lobby lists each player's own tickets under My tickets.
- Finished games are archived on the host device in `localStorage`, with no scoreboard UI.
- `src/lib/i18n.ts` holds the English and Vietnamese dictionaries. `src/components/language-provider.tsx` stores the device language under `loto:language` and large-text mode under `loto:largeText`, which raises the root font size; the Tet fairground palette, ticket-paper cues and number animation live in `src/app/globals.css`.
- `src/app/present/[sessionId]` is the read-only presentation screen. It connects with `?present=1`, takes only the public payload of PIN, status, joined count, drawn numbers, anonymous stats and the public result, and has no controls.
- `src/components/reaction-bar.tsx` and `src/components/reaction-overlay.tsx` add four one-tap reactions that float over the ticket without capturing taps. The Worker relays each reaction with the sender's nickname to player and host screens, and only the reaction itself to the presentation screen.
- `src/lib/use-session-socket.ts` connects to a session room and exposes the latest role state, errors and close code. It does not reconnect automatically.
- `wrangler.jsonc` binds the `SessionServer` and `RegistryServer` Durable Objects, declares their SQLite migrations and turns on observability.
- `.github/workflows/deploy.yml` runs the tests, then deploys the app to Vercel and the Worker to Cloudflare.
- `src/lib/app-name.ts` reads `NEXT_PUBLIC_APP_NAME`, then the Vercel project name.

## Local setup

1. Run `pnpm install`.
2. Copy `.dev.vars.example` to `.dev.vars` and set `ADMIN_TOKEN` and `TOKEN_SECRET`.
3. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_GAME_URL=http://localhost:8787`.
4. Run `pnpm dev` and open http://localhost:3000.
5. Run `pnpm worker:dev` for the Worker on http://localhost:8787.

Production builds set `NEXT_PUBLIC_GAME_URL=https://jdnhlf-lo-to.jd-2ed.workers.dev` in the Vercel build step.

A session room is at `ws://localhost:8787/parties/session-server/<sessionId>`. Connect with `?token=<token>` to resume a host, co-host or player seat, or with `?pin=<pin>` for a new player, which must then send a `join` message. A host connection creates the session on first contact. Node and pnpm versions are pinned by `.node-version` and the `packageManager` field.

## Host credentials

Creating a session requires an owner-issued, single-use credential. The Worker stores only the SHA-256 hash of each token, plus its status and issued, used and revoked times.

`POST /admin/credentials` requires `Authorization: Bearer <ADMIN_TOKEN>` and a JSON body with an `action`:

- `{"action":"issue"}` returns the token once, with its id and timestamps.
- `{"action":"list"}` returns every credential without tokens.
- `{"action":"revoke","id":"<id>"}` revokes an unused credential. A used or already revoked credential returns 409.

`POST /sessions` with `{"credential":"<token>"}` spends the credential atomically and returns `{ sessionId, pin, hostToken, hostPlayerId }`. An unknown credential returns 404, a used one 409 and a revoked one 410. The route allows cross-origin calls from the Vercel app and answers `OPTIONS` with 204.

`GET /sessions?pin=<pin>` returns `{ sessionId }` while the PIN is active, so a typed PIN becomes a session room address. Any other PIN returns 404. The lookup carries the same CORS headers as creation.

## Secrets

`ADMIN_TOKEN` guards the admin endpoint. `TOKEN_SECRET` signs host, co-host and player tokens. Both are runtime secrets and never live in `wrangler.jsonc`.

For local development, `.dev.vars` supplies them to `wrangler dev`. For the deployed Worker, set each one with:

```sh
pnpm worker:secret ADMIN_TOKEN
pnpm worker:secret TOKEN_SECRET
```

The CLI reads `LO_TO_WORKER_URL` (default `http://localhost:8787`), `ADMIN_TOKEN` and `LO_TO_APP_URL` (default `http://localhost:3000`):

```sh
pnpm credentials issue
pnpm credentials list
pnpm credentials revoke <id>
```

For the deployed Worker, pass the production URL and admin token:

```sh
LO_TO_WORKER_URL=https://jdnhlf-lo-to.jd-2ed.workers.dev ADMIN_TOKEN=... pnpm credentials issue
```

`issue` prints the credential id, the token and the host link at `LO_TO_APP_URL/host/<token>`.

## Commands

- `pnpm format` and `pnpm format:check`
- `pnpm lint`
- `pnpm test:unit`
- `pnpm test:worker`
- `pnpm worker:typecheck`
- `pnpm build`, then `pnpm test:e2e`
- `pnpm worker:dev`
- `pnpm worker:e2e`
- `pnpm worker:deploy`
- `pnpm worker:secret <name>`
- `pnpm credentials <issue|list|revoke <id>>`

## Deploy

Every push to `main` deploys both targets. The Vercel project and the Worker are both named `jdnhlf-lo-to`. `VERCEL_TOKEN` is an organisation secret. `CLOUDFLARE_API_TOKEN` is a repository secret scoped to the one Worker. `CLOUDFLARE_ACCOUNT_ID` is an organisation variable.

The Vercel deploy step hides `.git` for the duration of the upload because Hobby deployments carrying a commit author other than the account owner are blocked with `TEAM_ACCESS_REQUIRED`.

## Install as an app

The app ships a web app manifest at `/manifest.webmanifest` and a service worker at `/sw.js`, so a browser can install it as a standalone app. The worker caches the app shell and its assets. It only registers in a production build.
