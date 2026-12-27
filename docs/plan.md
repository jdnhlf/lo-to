# Plan

v1 of Lo To Online, in slices. Each slice keeps the app runnable, adds tests at the layer it changes, and lands as one PR. FR numbers refer to the PRD.

## Architecture rules

- One `SessionServer` Durable Object per session, named by a random session id, not the PIN.
- `RegistryServer` owns host credentials and the PIN to session id mapping, so a PIN can be released and reused after close.
- All state that must survive hibernation lives in DO SQLite. Compute from that state on each message; keep nothing in instance fields.
- The server is authoritative. Clients send typed messages and receive events. No client decides a win.
- Tokens are HMAC-signed: host, co-host and player. They live in localStorage and resume the seat after refresh.
- The presentation screen connects read-only and receives public-safe payloads only.
- i18n plumbing lands with the first UI slice. Every later UI slice adds its English and Vietnamese keys together.
- QR codes encode same-origin join and player URLs. Host scanning uses the browser camera in the app; players show their player QR without scanning.

## M1 Foundations

### 1. Scaffold

Done in #1: Next.js shell, Worker with PartyServer, DO binding, worker tests, CI for web and worker.

### 2. Rules and protocol

- `shared/protocol.ts` with typed client and server messages for join, lobby, tickets, draw, mark, Kinh claim, settings and rematch.
- Ticket generator: 3 rows of 5, 15 unique numbers from 1 to 90, at most one number per ten-number column in each row, no duplicate tickets.
- Claim verification: every number in the claimed row must be drawn on the claimed ticket.
- Game stats: tickets in play, one away, row complete, draws taken.
- Draw pool excludes drawn numbers.

Done when unit tests cover the ten-number columns including 90, duplicate generation, true and false claims, and an exhausted pool.

### 3. Registry, credentials and session creation

- `RegistryServer` DO with SQLite tables for host credentials and PINs. Store credential hashes, status, issued, used and revoked times.
- `POST /admin/credentials` behind `ADMIN_TOKEN`, with issue, list and revoke.
- `POST /sessions` consumes the credential atomically, allocates a unique 6-digit PIN and a random session id, returns the host token.
- `scripts/credentials.mjs` for issue, list and revoke.

Done when tests prove two simultaneous uses create one session, revoked and used credentials fail clearly, and PIN allocation skips live PINs.

### 4. Join, lobby and identity

- Join by PIN or link, unique nickname, resume by token; late joiners become players with an empty ticket list.
- Roles: host, co-host, player. Host control shows the lobby list; the player lobby hides other players, and the presentation screen shows them as a word cloud.
- Co-host appointment by promoting a joined player and by a one-seat invite link.
- i18n plumbing with English and Vietnamese dictionaries, language stored on the device.

Done when an e2e run creates a session from a test credential, joins two players, rejects a duplicate nickname, and resumes after reload.

## M2 Tickets

### 5. Host ticket additions

- A ticket is one owned row with a flat 9-row array (45 numbers) rendered as three sections of 3 rows; legacy stored tickets keep their stored rows.
- Host or co-host adds tickets for a player from the Tickets tab by scanning a player QR or picking the player in the list or participants tab. Each submit adds a positive whole number of tickets immediately with no claim step.
- Adding N tickets adds whole tickets to the player's existing tickets without replacing or removing earlier tickets or marks: selected previous tickets fill slots first, then fresh unique 9-row tickets against every active grid and every reserved previous grid in lobby. There is no lowering or removal path.
- `maxTicketsPerPlayer` is editable only in the lobby. The server rejects updates outside the lobby and host settings disables the input with a hint; rematch unlocks it. Other settings stay editable.
- Adding is allowed in lobby, claiming, playing and paused, capped by `min(MAX_TICKETS, maxTicketsPerPlayer ?? MAX_TICKETS)` of the player's ticket count, and closed when the game is finished.

Done when adding creates whole tickets immediately, fresh grids stay unique, earlier tickets and marks remain, and ticket settings lock outside the lobby.

### 6. Previous tickets and player QR

- Rematch deletes old previous tickets, snapshots every active ticket whole into previous tickets with selected and used false, then clears tickets, marks, claim locks, votes, game and results.
- In the lobby a player toggles keep on their own unused previous tickets. Selection fills future add slots and never swaps existing tickets. Kept previous tickets retain their stored rows.
- Starting the game deletes remaining previous tickets and releases their grids. Removing a player deletes their previous tickets.
- Each player shows a QR at `/j?pin=<pin>&player=<playerId>` in lobby, playing and paused, hidden when finished. It carries the player id only, never the resume token.

Done when kept previous tickets return whole on add, and starting or removing a player releases them.

## M3 Game loop

### 7. Start, draw and mark

- Start deletes previous tickets and locks `maxTicketsPerPlayer`. Hosts can still add tickets during play, with fresh tickets always three sections of three rows.
- Game draw from the server pool, and physical entry validated for range and duplicates.
- Current number large, drawn board in draw order, pause and resume.
- Player overview of all tickets, detail view for marking only, warning when marking an uncalled number.
- Own status per ticket, private to the player.

Done when every connected client sees the same draw, marks survive reconnection, and an uncalled mark warns without blocking.

### 8. Kinh and results

- Kinh pauses calling for the session and claims the open ticket.
- Verification against drawn numbers. False claim resumes play and applies the configured sit-out by draw count.
- End game button. A verified claim before it wins; otherwise the game is a draw.
- Results show the claiming player's nickname with the winning row, draws taken, tickets in play, one away and rows completed. The claimant's own screen says their claim won, other players see the winner's nickname, and draws keep the ended wording. Stats stay aggregate.

Done when a true claim ends the game, a false claim resumes and sits the claimant out, and no public result payload contains a player id, ticket id or host nickname.

### 9. Auto-draw, settings and rematch

- Auto-draw on DO alarms at 8, 5 and 3 seconds.
- Settings in one place: max tickets per player (lobby only), false-claim penalty, co-hosts can play, session name, language and reveal.
- Rematch full reset: active tickets snapshot whole as previous tickets, then board, marks, tickets, claim locks, votes, claims and scores clear; status returns to lobby, ticket settings unlock, PIN stays, players keep their seats and can change nicknames.

Done when auto-draw keeps calling across hibernation, and a rematch leaves no game state except whole previous tickets.

## M4 Surfacing

### 10. Presentation screen

- Lobby: PIN, join QR, join link to the player screen, joined count and player word cloud.
- Live: current number, drawn board, anonymous one-away and row-complete counts.
- Results: the winner's nickname with the winning row and stats, or the draw wording; stats stay aggregate.
- Read-only connection. No settings, controls, player ids, ticket ids, host nickname or player QR links.

Done when the public payload contains only nicknames as identity (the lobby word cloud and the winner nickname) and a presentation connection cannot mutate state.

### 11. Visual direction and language

- Tet fairground palette, ticket printing cues, number-first typography, draw animation.
- Marking cells and the Kinh button at least 44 points tall.
- Large-text mode and the Vietnamese copy pass.

Done when both languages cover every string and the detail view is usable at arm's length.

### 12. Presence

- Presence by nickname on player and host screens only.

Done when a dropped player is visible to the host.

### 13. Host archive

- One row per finished game in host localStorage, kept after the session closes.
- No scoreboard UI. This is the agreed departure from FR-37.

Done when reloading after close keeps the archive, and a rematch does not duplicate a row.

## M5 Hardening

### 14. Resilience

- Reconnect with a token, including after hibernation.
- Host disconnect pauses the game. A co-host can resume and draw. After two minutes, offer host controls to the longest-present player.
- Empty session closes after 10 minutes. Session data is wiped one hour after close.

Done when tests cover a host drop, a co-host takeover, a reconnect mid-game and an abandoned session.

### 15. Hardening

- Rate-limit PIN and host-code guesses. The 200-player session cap and join and lookup rate limits stay.
- Load test with 200 players and 2 tickets each.
- Rollback-safe session schema: the new model uses `player_tickets`, `ticket_marks` and `previous_tickets`; legacy `tickets`, `marks` and the session `tickets_per_set` column stay intact for a Worker rollback, and migration copies legacy owned rows once into the new tables and copies `tickets_per_set` into `grids_per_ticket` for rollback. New tickets are fixed at three sections of three rows.
- Security review of the admin route, token scope and the public payload.
- README and AGENTS.md reflect the final shape.

Done when 200 simulated players finish a game inside the free-tier limits and no unauthenticated request can mutate a session.

## Decisions taken for v1

| Area                     | Decision                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------- |
| Host loss                | Pause, co-host cover, offer host controls to the longest-present player after 2 minutes |
| Session data             | Wiped one hour after close; host archive is the only lasting record                     |
| Co-hosts                 | Appointed by promotion and by one-seat invite link                                      |
| Auto-draw pace           | 8, 5 and 3 seconds                                                                      |
| Uncalled mark            | Warn but allow                                                                          |
| Range                    | Fixed 1 to 90                                                                           |
| PIN                      | 6 digits, unique among live sessions, released on close                                 |
| Language                 | Host-set session default (Vietnamese unless changed), device choice overrides           |
| End of game              | Host taps End game; a verified claim before it wins, otherwise a draw                   |
| Tickets                  | Host adds whole tickets immediately; no desk, codes, claims or ticket tokens            |
| Ticket settings lock     | Max tickets per player changes only in the lobby                                        |
| Previous tickets         | Whole snapshots on rematch; keep in lobby; released on start or player removal          |
| Scoreboard               | Host-local archive only, no UI                                                          |
| Auto-mark, rhymes, voice | v1.1 or later                                                                           |

## Testing

- Vitest for rules and protocol logic.
- Worker tests for DO state and message flows, through the real runtime.
- Playwright for user journeys, with separate browser contexts for host, player and presentation.
- No mocks of our own modules. Stub only boundaries outside our control.

## Out of scope

Registration and accounts, chat, public matchmaking, tournaments, money or prizes, analytics, automated voice, extra languages, rule variants, in-app QR scanning, reactions.
