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
- QR codes encode URLs. Scanning uses the phone camera and the browser; there is no in-app scanner.

## M1 Foundations

### 1. Scaffold

Done in #1: Next.js shell, Worker with PartyServer, DO binding, worker tests, CI for web and worker.

### 2. Rules and protocol

- `shared/protocol.ts` with typed client and server messages for join, lobby, tickets, draw, mark, claim, settings and rematch.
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

### 5. Ticket desk

- Generate a batch of N tickets, unique against every existing ticket in the session.
- Each ticket gets a short code and a QR URL carrying a signed ticket token.
- Desk shows generated, claimed, unclaimed and revoked, with claimed nicknames on private screens only.
- Revoke an unclaimed ticket; print from the on-screen view.

Done when generated equals claimed plus unclaimed plus revoked after every action, and a revoked ticket cannot be claimed.

### 6. Claim and My tickets

- Claim page shows the ticket, then claims it. Not joined yet: nickname, join, claim.
- One owner per ticket. A second scan names the owner and shows the error in the player lobby.
- Per-player limit, unlimited by default. Claiming stays open after the host starts, and late joiners become players.

Done when a second scan is refused, the join-then-claim flow works from a QR URL, and the limit message names the limit.

## M3 Game loop

### 7. Start, draw and mark

- Start closes ticket generation and revocation. Existing owners stay frozen, while unclaimed tickets remain claimable during play.
- Game draw from the server pool, and physical entry validated for range and duplicates.
- Current number large, drawn board in draw order, pause and resume.
- Player overview of all tickets, detail view for marking only, warning when marking an uncalled number.
- Own status per ticket, private to the player.

Done when every connected client sees the same draw, marks survive reconnection, and an uncalled mark warns without blocking.

### 8. Kinh and results

- Kinh pauses calling for the session and claims the open ticket.
- Verification against drawn numbers. False claim resumes play and applies the configured sit-out by draw count.
- End game button. A verified claim before it wins; otherwise the game is a draw.
- Anonymous results: winning row, draws taken, tickets in play, one away, rows completed. The claimant's own screen says their claim won.

Done when a true claim ends the game, a false claim resumes and sits the claimant out, and no result payload contains a nickname or ticket code.

### 9. Auto-draw, settings and rematch

- Auto-draw on DO alarms at 8, 5 and 3 seconds.
- Settings in one place: max tickets, false-claim penalty, co-hosts can play, session name.
- Rematch full reset: board, marks, tickets, claims and scores clear, claiming reopens, PIN stays, players keep their seats and can change nicknames.

Done when auto-draw keeps calling across hibernation, and a rematch leaves no state from the previous game.

## M4 Surfacing

### 10. Presentation screen

- Lobby: PIN, join QR, join link to the player screen, joined count and player word cloud.
- Live: current number, drawn board, anonymous one-away and row-complete counts.
- Results: anonymous stats only.
- Read-only connection. No settings, controls, player ids, host nickname or ticket codes.

Done when the public payload contains only the player word cloud names as identity and a presentation connection cannot mutate state.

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

- Rate-limit PIN and host-code guesses.
- Load test with 200 players and 2 tickets each.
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
| Scoreboard               | Host-local archive only, no UI                                                          |
| Auto-mark, rhymes, voice | v1.1 or later                                                                           |

## Testing

- Vitest for rules and protocol logic.
- Worker tests for DO state and message flows, through the real runtime.
- Playwright for user journeys, with separate browser contexts for host, player and presentation.
- No mocks of our own modules. Stub only boundaries outside our control.

## Out of scope

Registration and accounts, chat, public matchmaking, tournaments, money or prizes, analytics, automated voice, extra languages, rule variants, in-app QR scanning, reactions.
