# lo-to

Vietnamese fairground bingo, played live with friends. Phone-first Next.js app, a public presentation screen for a TV, and a Cloudflare Worker holding live session state.

## What is here

- `src/app` is the Next.js app router front end, deployed to Vercel: join by PIN or link, lobby and tickets, the live game and Kinh, results and rematch, host controls, and the presentation screen.
- `src/app/a` is the passkey-protected screen at `/a` for creating and revoking host credentials.
- Session creation uses an owner-issued, single-use credential. `worker/registry.ts` stores credential hashes and PINs in Durable Object SQLite, allocates unique six-digit PINs, releases them on close, and rate-limits PIN lookups and session creation by client IP. It also stores admin passkeys and verifies their registration and login. `worker/auth.ts` generates credentials, signs HMAC-SHA256 tokens, and signs passkey challenges and admin sessions.
- `worker/index.ts` routes `/admin/credentials`, the four `/admin/passkey` routes, `/sessions` and `/internal/release-pin` to the `RegistryServer` Durable Object, and WebSocket traffic to one PartyServer Durable Object per session.
- `worker/session.ts` is the session room. It initialises from the host token and keeps join, resume, lobby roles, presence, co-host promotion, the ticket desk, claims, marks, draws, settings, Kinh, results and rematch in Durable Object SQLite, so a reconnect restores the seat and the game.
- `src/app/h/[token]` creates or resumes a session from the owner credential and switches between the general, play, participants, tickets and settings tabs. It archives each finished game in host `localStorage`. The desk lists only unclaimed tickets and says when they are all claimed, while its counters cover every generated ticket. The host draws manually, either from the server or by entering a number called out loud. The host sees each number at once, and the presentation screen holds a drawing animation until the host taps Reveal; with Reveal turned off in settings, the number announces itself after five seconds. Draw and physical controls wait while a number is pending. Pause stops calling until the host resumes it, and a host disconnect pauses the game automatically. A host can reject a winning claim, even when its row is complete, which clears the result, drops rematch votes and resumes the same game. The session name from settings heads the host, player and presentation screens.
- `src/app/j` joins by PIN and resumes a stored player token. `src/app/t/[token]` joins, previews the ticket in that link and waits for a Claim tap. Players mark numbers and call Kinh from their ticket list. They see their own progress during play, then see the result and vote to play again. The lobby lists each player's own tickets under My tickets and does not list other players. The entry form and the player lobby both have an in-app scanner that decodes ticket and join QR codes with the device camera, and only accepts same-origin ticket and join links. The lobby and the live game also take the six-character code printed on a ticket, preview it and wait for a Claim tap, for players who would rather not scan. Claiming stays open after the game starts, and late joiners become players.
- `src/app/p/[sessionId]` is the read-only presentation screen. It takes only the public payload of PIN, status, joined count, player names for the lobby word cloud, drawn numbers sorted ascending, reveal state, anonymous stats and the public result, and has no game controls; a language toggle switches English and Vietnamese. Its lobby join link opens the player screen. A pending draw rolls through numbers and hides the last chip until the host reveals it. A win is announced as "Someone has claimed the win" with a paused note and the winning row, so the table checks the claim together. The count and word cloud are players plus co-hosts when the session lets co-hosts play.
- `src/lib/i18n.ts` holds the English and Vietnamese dictionaries, defaulting to Vietnamese. `src/components/language-provider.tsx` stores the device language under `loto:language`; the interface uses large type by default, and the Tet fairground palette, ticket-paper cues and number animation live in `src/app/globals.css`. The home hero hangs two CSS lanterns over a gold-trimmed festive card, a fixed red-to-gold ribbon with bunting caps every page, and the body carries a warm confetti pattern.
- A host disconnect pauses the game, a co-host can resume and draw, and after two minutes the longest-present player is offered host controls; an empty session closes after ten minutes, releases its PIN and is wiped an hour after close. Promoting a player to co-host opens the host screen in their tab.
- `src/lib/use-session-socket.ts` connects to a session room and exposes the latest role state, errors, close code and a reconnecting flag. Clients reconnect with their stored token after a phone lock or a network drop, retrying with backoff and on `online` and `visibilitychange`, while terminal close codes still end the seat. The presentation socket reconnects by itself after a short delay.
- `wrangler.jsonc` binds the `SessionServer` and `RegistryServer` Durable Objects, declares their SQLite migrations and turns on observability.
- `.github/workflows/deploy.yml` runs the tests, then deploys the app to Vercel and the Worker to Cloudflare.
- `src/lib/app-name.ts` reads `NEXT_PUBLIC_APP_NAME`, then the Vercel project name.

## Host tabs

The host screen keeps one session connection while five tabs switch beneath the header. The path token is the host credential, never the session id.

- `/h/<credential>` and `/h/<credential>/general` show the PIN, join link, join QR and presentation link, plus the start control in the lobby.
- `/h/<credential>/play` holds the current number, draw controls, the Reveal control and its automatic notice, pause and resume, end game, and the result with rematch. Starting the game from General opens it, and a rematch returns to General.
- `/h/<credential>/participants` lists players with their roles, co-host promotion and removal.
- `/h/<credential>/tickets` is the ticket desk with counts, generation, revocation and QR printing; generation is always available and revocation closes when the game starts.
- `/h/<credential>/settings` holds the session settings.

An unknown tab name renders the general tab.

## Components

The interface uses shadcn/ui with the new-york style. Primitives live in `src/components/ui`, and `components.json` points at `src/app/globals.css` with the `@/components`, `@/lib/utils`, `@/components/ui`, `@/lib` and `@/hooks` aliases. Add another primitive with `pnpm shadcn add <name>`; the CLI is a local dev dependency, so nothing runs through `pnpm dlx`.

The shadcn tokens map onto the Tet palette in `globals.css`: `--primary` is bright festival red, `--secondary` and `--ring` are the gold accent, `--card`, `--popover`, `--muted` and `--accent` use the warm ticket and panel papers, and `--border` and `--input` use the gold ticket edge. Dark mode stays under `prefers-color-scheme` with its own token block, and no `.dark` variant is registered, so Tailwind's `dark:` utilities follow the same media query. The 20px root size, festive ribbon, lanterns, animations and print rules all remain.

## Local setup

1. Run `pnpm install`.
2. Copy `.dev.vars.example` to `.dev.vars` and set `ADMIN_TOKEN` and `TOKEN_SECRET`. The example sets `ADMIN_ORIGIN=http://localhost:3000`.
3. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_GAME_URL=http://localhost:8787`.
4. Run `pnpm dev` and open http://localhost:3000.
5. Run `pnpm worker:dev` for the Worker on http://localhost:8787.

Production builds set `NEXT_PUBLIC_GAME_URL=https://jdnhlf-lo-to.jd-2ed.workers.dev` in the Vercel build step.

A session room is at `ws://localhost:8787/parties/session-server/<sessionId>`. Connect with `?token=<token>` to resume a host, co-host or player seat, or with `?pin=<pin>` for a new player, which must then send a `join` message. A host connection creates the session on first contact. Node and pnpm versions are pinned by `.node-version` and the `packageManager` field.

## Host credentials

Creating a session requires an owner-issued, single-use credential. The Worker stores only the SHA-256 hash of each token, plus its status and issued, used and revoked times.

`POST /admin/credentials` requires `Authorization: Bearer <ADMIN_TOKEN>` or an admin session token from a passkey login, and a JSON body with an `action`:

- `{"action":"issue"}` returns the token once, with its id and timestamps.
- `{"action":"list"}` returns every credential without tokens.
- `{"action":"revoke","id":"<id>"}` revokes an unused credential. A used or already revoked credential returns 409.

`POST /internal/release-pin` stays on `ADMIN_TOKEN` only. The `pnpm credentials` CLI also uses `ADMIN_TOKEN` and needs no passkey.

### Passkeys

Passkeys protect the admin credentials screen, which runs the WebAuthn ceremony on the public web origin in `ADMIN_ORIGIN`. The relying-party id is the hostname of `ADMIN_ORIGIN`, so a missing or invalid value makes every admin passkey route return 500 `server-misconfigured`. `ADMIN_TOKEN` still bootstraps the first passkey and recovers access if the passkey is lost.

- `POST /admin/passkey/register/options` requires `ADMIN_TOKEN` or a valid admin session. An optional `{ "label": "Laptop" }` names the passkey, up to 40 characters. It returns `{ options, challengeToken }` with the existing credentials excluded, `residentKey` and `userVerification` set to `preferred`, and ES256 and RS256 allowed.
- `POST /admin/passkey/register/verify` takes `{ response, challengeToken, label }` under the same auth, verifies the registration against `ADMIN_ORIGIN` and the relying-party id, stores the credential, and returns `{ token }` for a 30 minute admin session.
- `POST /admin/passkey/login/options` is unauthenticated. It returns `{ options, challengeToken }` with the stored credentials as the allow-list, or 409 `{ "error": "no-passkeys" }` when none are registered.
- `POST /admin/passkey/login/verify` takes `{ response, challengeToken }`, verifies the assertion, updates the counter and last-used time, and returns `{ token }`.

Challenge tokens are HMAC-signed and expire after 5 minutes. Admin sessions are HMAC-signed and expire after 30 minutes, both with `TOKEN_SECRET`. Login options and login verification allow 30 requests a minute per client IP and return 429 with `Retry-After` past that. The admin routes answer `OPTIONS` with 204 and send `Access-Control-Allow-Origin` only when the request origin equals `ADMIN_ORIGIN`.

`/a` runs the full WebAuthn ceremony in the browser. Signed out, it offers `Sign in with passkey`, and a `First time or lost passkey` form that takes `ADMIN_TOKEN` to register a new passkey and sign in. Signed in, it issues a host credential, shows the token and host link once with copy buttons, lists credentials with status and issued, used and revoked times, and revokes unused ones. The admin session lives in `sessionStorage`, clears on sign-out and on a 401, and expires after 30 minutes. Playwright drives the ceremony with a Chromium virtual authenticator.

`POST /sessions` with `{"credential":"<token>"}` spends the credential atomically and returns `{ sessionId, pin, hostToken, hostPlayerId }`. An unknown credential returns 404, a used one 409 and a revoked one 410. The route allows cross-origin calls from the Vercel app and answers `OPTIONS` with 204. More than 60 requests a minute from one client IP return 429 with `Retry-After`.

`GET /sessions?pin=<pin>` returns `{ sessionId }` while the PIN is active, so a typed PIN becomes a session room address. Any other PIN returns 404. The lookup carries the same CORS headers as creation. More than 300 lookups a minute from one client IP return 429 with `Retry-After`.

## Security

- Admin credential routes require `Authorization: Bearer <ADMIN_TOKEN>` or a valid 30 minute admin session from a passkey. `/internal/release-pin` requires `ADMIN_TOKEN`.
- Passkey challenges and admin sessions are HMAC-SHA256 signed with `TOKEN_SECRET` and checked in constant time.
- Host, co-host, player and ticket tokens are HMAC-SHA256 signed and bound to the session id.
- A presentation connection receives only the public payload and cannot mutate the session.
- PIN lookups, session creation, passkey login options and passkey login verification are rate-limited per client IP.
- `ADMIN_TOKEN` and `TOKEN_SECRET` stay in Worker bindings and are never sent to the browser.

## Secrets

`ADMIN_TOKEN` guards the admin endpoint and bootstraps passkey registration. `TOKEN_SECRET` signs host, co-host, player and ticket tokens, plus passkey challenges and admin sessions. Both are runtime secrets and never live in `wrangler.jsonc`.

`ADMIN_ORIGIN` is a Worker var declared in `wrangler.jsonc` and defaults to `https://jdnhlf-lo-to.vercel.app`. It is the public web origin that runs the WebAuthn ceremony, not the Worker origin. Override it per environment, for example `ADMIN_ORIGIN=http://localhost:3000` in `.dev.vars`. Use a hostname rather than an IP address, because browsers reject an IP address as a WebAuthn relying-party id.

For local development, `.dev.vars` supplies the secrets to `wrangler dev`. For the deployed Worker, set each secret with:

```sh
pnpm worker:secret ADMIN_TOKEN
pnpm worker:secret TOKEN_SECRET
```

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
- `pnpm worker:secret <name>`
- `pnpm credentials <issue|list|revoke <id>>`

## Visual review

- Existing end-to-end specs capture journey evidence at key checkpoints into `test-results/evidence`, attached to the Playwright report. CI uploads the PNGs as the `journey-evidence` artifact, stores them on the unprotected `visual-evidence-store` branch under `pr-<number>/` or `main/`, and updates a sticky PR comment with the tested commit SHA, the run outcome, a link to the Actions run, visual changes first, and the full journey gallery in a collapsed `<details>` block below.
- Tests tagged `{ tag: "@visual" }` compare deterministic screenshots against committed baselines in `e2e/snapshots`, using fixed viewports, English, light colour scheme, reduced motion, fixed session data and draws, and masks for dynamic PINs, join links, QR codes and ticket grids. On same-repo PRs CI runs the normal e2e suite against the PR's own baselines first, then compares the PR screens against `main`'s committed snapshots into `test-results/visual-main`, so visual changes are always compared with `main`, even after the `update-snapshots` workflow has committed new PR baselines. CI stores only the changed snapshots' expected (main), actual (PR) and diff images on `visual-evidence-store` under `pr-<number>/visual/` and lists them under "Visual changes vs main" in the same sticky comment, above the collapsed journey evidence gallery; it shows the `update-snapshots` instruction when the normal run failed, or notes that the changes are already reflected in the PR's snapshot baselines when it passed.
- The expected/actual/diff images from `test-results/visual-main` also live in the `playwright-results` artifact uploaded when the end-to-end job fails, together with journey evidence and Playwright error contexts.
- Apply the `update-snapshots` label to a PR to accept visual changes. The Update snapshots workflow checks the PR comes from this repository, runs the `@visual` tests with `--update-snapshots`, commits only `e2e/snapshots` as `github-actions[bot]`, pushes to the PR head branch without force, dispatches CI for the new commit with the `workflow_dispatch` `pr` input and always removes the label; the normal e2e run still checks the PR's baselines for acceptance, while the separate comparison run keeps showing the PR's visual changes against `main`. If the label does not exist, create it once with `gh label create update-snapshots -R jdnhlf/lo-to`.
- A push made with `GITHUB_TOKEN` does not trigger new workflow runs, so the workflow dispatches `.github/workflows/deploy.yml` on the PR head branch; the CI deploy jobs run only on pushes to `main` or manual `workflow_dispatch` without a `pr` input. If a push fails because the branch moved, the workflow fetches and merges before retrying.
- Run `pnpm exec playwright test --grep @visual --update-snapshots` locally only when generating initial baselines or recovering. To test the update workflow before it exists on `main`, run the Update snapshots workflow via `workflow_dispatch` with the PR number; the `pull_request` labeled trigger only fires once the workflow is on the default branch.

## Deploy

Every push to `main` deploys both targets. The Vercel project and the Worker are both named `jdnhlf-lo-to`. `VERCEL_TOKEN` is an organisation secret. `CLOUDFLARE_API_TOKEN` is a repository secret scoped to the one Worker. `CLOUDFLARE_ACCOUNT_ID` is an organisation variable.

The Vercel deploy step hides `.git` for the duration of the upload because Hobby deployments carrying a commit author other than the account owner are blocked with `TEAM_ACCESS_REQUIRED`.

## Install as an app

The app ships a web app manifest at `/manifest.webmanifest` and a service worker at `/sw.js`, so a browser can install it as a standalone app. The worker caches the app shell and its assets. It only registers in a production build.
