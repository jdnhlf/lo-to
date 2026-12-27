# src/app

The Next.js app router front end, deployed to Vercel: join by PIN or link, lobby and tickets, the live game and Kinh, results and rematch, host controls, and the presentation screen. The screen routes, behaviour and host tabs are described here; shared UI lives in `src/components` and `src/lib`.

## Routes

- `/` is the home page with the app name and the join entry.
- `/a` is the passkey-protected admin screen for creating and revoking host credentials. Signed out, it offers `Sign in with passkey` and a `First time or lost passkey` form that takes `ADMIN_TOKEN` to register a new passkey and sign in. Signed in, it issues a host credential, shows the token and host link once with copy buttons, lists credentials with status and issued, used and revoked times, and revokes unused ones. The admin session lives in `sessionStorage`, clears on sign-out and on a 401, and expires after 30 minutes.
- `/h/<credential>` and `/h/<credential>/<tab>` are the host screen. Creating or resuming a session uses the owner credential. See Host tabs below.
- `/j` joins by PIN, shows the player QR for host scanning and resumes a stored player token.
- `/p?pin=<pin>` is the read-only presentation screen and resolves the session from the PIN.

## Host tabs

The host screen keeps one session connection while five tabs switch beneath the header. The path token is the host credential, never the session id.

- `/h/<credential>` and `/h/<credential>/general` show the PIN, join link, join QR and presentation link, plus the start control in the lobby.
- `/h/<credential>/play` holds the current number, draw controls, the Reveal control and its automatic notice, pause and resume, end game, and the result with rematch. Starting the game from General opens it, and a rematch returns to General.
- `/h/<credential>/participants` lists players with their roles, ticket assignment, co-host promotion and removal.
- `/h/<credential>/tickets` scans a player QR or lists players to assign an absolute ticket count. Tickets generate and delete whole tickets immediately; assignment is available while the game is not finished.
- `/h/<credential>/settings` holds the session settings, including the default language for the session. Max tickets per player is disabled with a hint outside the lobby.

An unknown tab name renders the general tab.

## Host behaviour

- Each finished game is archived in host `localStorage`.
- Assigning replaces each player's ticket count: raising adds whole tickets (selected previous tickets first, then fresh unique 9-row tickets), and lowering deletes the newest tickets and their marks. In lobby, lowering releases matching previous tickets back to unused.
- The host draws manually, either from the server or by entering a number called out loud. The host sees each number at once, and the presentation screen holds a drawing animation until the host taps Reveal; with Reveal turned off in settings, the number announces itself after five seconds. Draw and physical controls wait while a number is pending.
- Pause stops calling until the host resumes it, and a host disconnect pauses the game automatically.
- A host can reject a winning claim, even when its row is complete, which clears the result, drops rematch votes and resumes the same game.
- The session name from settings heads the host, player and presentation screens.
- Promoting a player to co-host opens the host screen in their tab.

## Player behaviour

- Players mark numbers and call Kinh from their ticket list. They see their own progress during play, then see the result and vote to play again.
- The lobby lists each player's own assigned tickets under My tickets and does not list other players. New tickets render as three sections of three rows, each section its own ticket with the ticket border and padding and no overall border or padding around the nine rows; previous and legacy stored tickets render their stored rows unchanged.
- The lobby shows a player QR for the host to scan, visible during play and paused and hidden when finished. It encodes `/j?pin=<pin>&player=<playerId>` with no resume token.
- After a rematch the lobby lists whole previous tickets with keep toggles; only the owner can toggle an unused ticket, and selection affects future assignments only. Starting the game clears previous tickets.
- Tickets appear immediately when the host assigns them; there is no claim button, ticket code form, ticket scanner or ticket link on player screens. Late joiners become players and can be assigned tickets during play.

## Presentation behaviour

- The presentation screen takes only the public payload of PIN, status, joined count, player names for the lobby word cloud, drawn numbers sorted ascending, reveal state, anonymous stats and the public result, and has no game controls, player ids, ticket ids or player QR links.
- A language toggle switches English and Vietnamese on the device. Screens without a device choice follow the host's default language. Its lobby join link opens the player screen.
- A pending draw rolls through numbers and hides the last chip until the host reveals it.
- A win is announced as "Someone has claimed the win" with a paused note and the winning row, so the table checks the claim together.
- The count and word cloud are players plus co-hosts when the session lets co-hosts play.

## Client session connection

`src/lib/use-session-socket.ts` connects to a session room and exposes the latest role state, errors, close code and a reconnecting flag. Clients reconnect with their stored token after a phone lock or a network drop, retrying with backoff and on `online` and `visibilitychange`, while terminal close codes still end the seat. The presentation socket reconnects by itself after a short delay.
