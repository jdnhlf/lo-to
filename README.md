# lo-to

Vietnamese fairground bingo, played live with friends. The host opens a session, players join on their phones by PIN or QR code, and a shared presentation screen for a TV shows the lobby, the drawn numbers and the result.

## How a game runs

1. The organiser issues a single-use owner credential from the admin screen at `/a` and sends the host link to the host.
2. The host opens the host link to create a session, then shares the six-digit PIN, join link and QR code from the General tab. A TV can open the presentation screen at `/p?pin=<pin>`.
3. The host assigns tickets on the Tickets tab by scanning a player's QR code or picking the player in the list or Participants tab. Tickets appear on the player's screen immediately; there is no claim step.
4. Players join at `/j` by PIN or join link and show their player QR to the host. The lobby shows their assigned tickets and lets them keep previous tickets after a rematch.
5. The host starts the game and draws numbers, either from the server pool or by entering a number called out loud. Players mark their tickets and call Kinh when a row is complete. Each ticket is fixed at three sections of three rows; max tickets per player lock at start, and hosts can still assign or lower tickets during play.
6. The host accepts or rejects a winning claim. A rejected claim clears the result, drops rematch votes and resumes the same game. After a result, players vote to play again and the host starts a rematch.

## Screens

- Admin (`/a`) is the passkey-protected screen for creating and revoking host credentials.
- Host (`/h/<credential>`) runs the session from five tabs: General, Play, Participants, Tickets and Settings. The host can also promote players to co-host, so a co-host opens the host screen in their own tab, resumes after a disconnect and draws numbers.
- Player (`/j`) joins a session, shows a player QR for ticket assignment, marks numbers and calls Kinh from a phone.
- Presentation (`/p?pin=<pin>`) is the read-only screen for a TV, with no game controls. It resolves the session from the PIN.

## Features

- English and Vietnamese throughout. The host sets the session's default language in settings, starting at Vietnamese; a device's language toggle overrides it and is remembered.
- A host disconnect pauses the game. A co-host can resume and draw, and after two minutes the longest-present player is offered host controls. An empty session closes after ten minutes, releases its PIN and is wiped an hour after close.
- Clients reconnect with their stored token after a phone lock or a network drop, so a player keeps their seat and the game continues.
- Installable as a standalone app from the browser. The service worker caches the app shell in production builds.
- A Tet fairground look: red and gold ribbon, lanterns, ticket-paper cues and large type by default.

## Technical overview

A phone-first Next.js app router front end on Vercel, a public presentation screen for a TV, and a Cloudflare Worker holding live session state in one Durable Object per session. No database, no accounts.

- [CONTRIBUTING.md](CONTRIBUTING.md): local setup, commands, architecture, secrets, deploy and design conventions.
- [src/app/README.md](src/app/README.md): routes, host tabs and screen behaviour.
- [worker/README.md](worker/README.md): Worker architecture, HTTP API, passkeys and security.
- [e2e/README.md](e2e/README.md): end-to-end suite, journey evidence and visual review.
- [docs/plan.md](docs/plan.md): the slice plan and architecture rules.

## Run locally

1. Run `pnpm install`.
2. Copy `.dev.vars.example` to `.dev.vars` and set `ADMIN_TOKEN` and `TOKEN_SECRET`.
3. Copy `.env.example` to `.env.local`.
4. Run `pnpm dev` and `pnpm worker:dev`, then open http://localhost:3000.

The full setup, including the deployed configuration, is in [CONTRIBUTING.md](CONTRIBUTING.md#local-setup).
