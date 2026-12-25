import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { HostState, RoleState } from "../shared/protocol";

const ADMIN_URL = "https://example.com/admin/credentials";
const SESSIONS_URL = "https://example.com/sessions";
const PLAYER_COUNT = 200;
const TICKETS_PER_PLAYER = 2;
const TICKET_COUNT = PLAYER_COUNT * TICKETS_PER_PLAYER;
const TICKET_BATCH = 200;
const DRAW_COUNT = 20;
const IN_FLIGHT = 25;
const TEST_TIMEOUT_MS = 300_000;

type Session = {
  sessionId: string;
  pin: string;
  hostToken: string;
};

type StateMessage = {
  type: string;
  state?: RoleState;
};

type LoadClient = {
  socket: WebSocket;
  latest: () => RoleState | null;
  waitFor: (
    predicate: (state: RoleState) => boolean,
    label: string,
    timeout?: number,
  ) => Promise<void>;
};

async function createSession(): Promise<Session> {
  const issued = await exports.default.fetch(ADMIN_URL, {
    method: "POST",
    headers: {
      authorization: "Bearer test-admin",
      "content-type": "application/json",
    },
    body: JSON.stringify({ action: "issue" }),
  });
  const { token } = (await issued.json()) as { token: string };

  const response = await exports.default.fetch(SESSIONS_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ credential: token }),
  });

  return (await response.json()) as Session;
}

async function connect(
  sessionId: string,
  query: Record<string, string>,
): Promise<WebSocket> {
  const params = new URLSearchParams(query);
  const response = await exports.default.fetch(
    `https://example.com/parties/session-server/${sessionId}?${params}`,
    { headers: { Upgrade: "websocket" } },
  );

  const socket = response.webSocket;
  if (!socket) throw new Error(`No WebSocket: ${response.status}`);
  socket.accept();
  return socket;
}

function loadClient(socket: WebSocket): LoadClient {
  let latest: RoleState | null = null;
  const listeners = new Set<() => void>();

  socket.addEventListener("message", (event) => {
    if (typeof event.data !== "string") return;

    let message: StateMessage;
    try {
      message = JSON.parse(event.data) as StateMessage;
    } catch {
      return;
    }

    const carriesState =
      message.type === "joined" ||
      message.type === "resumed" ||
      message.type === "state";
    if (!carriesState || !message.state) return;

    latest = message.state;
    for (const listener of [...listeners]) listener();
  });

  return {
    socket,
    latest: () => latest,
    waitFor(predicate, label, timeout = 30_000) {
      if (latest && predicate(latest)) return Promise.resolve();

      return new Promise((resolve, reject) => {
        const check = () => {
          if (!latest || !predicate(latest)) return;
          clearTimeout(timer);
          listeners.delete(check);
          resolve();
        };

        const timer = setTimeout(() => {
          listeners.delete(check);
          reject(new Error(`Timed out waiting for ${label}`));
        }, timeout);

        listeners.add(check);
      });
    },
  };
}

function hostState(client: LoadClient): HostState {
  const state = client.latest();
  if (!state || state.role !== "host") throw new Error("Host state missing");
  return state;
}

function closeSocket(socket: WebSocket): void {
  try {
    socket.close(1000, "load-test");
  } catch {
    return;
  }
}

describe("load", () => {
  it(
    "runs a full game with 200 players and two tickets each",
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const startedAt = Date.now();
      const sockets: WebSocket[] = [];

      try {
        const session = await createSession();

        const hostSocket = await connect(session.sessionId, {
          token: session.hostToken,
          nickname: "Load Host",
        });
        sockets.push(hostSocket);
        const host = loadClient(hostSocket);
        await host.waitFor((state) => state.role === "host", "host connection");

        hostSocket.send(
          JSON.stringify({
            type: "update-settings",
            settings: { ticketsPerSet: 1 },
          }),
        );
        await host.waitFor(
          (state) =>
            state.role === "host" && state.session.settings.ticketsPerSet === 1,
          "single ticket sets",
        );

        hostSocket.send(
          JSON.stringify({ type: "generate-tickets", count: TICKET_BATCH }),
        );
        await host.waitFor(
          (state) =>
            state.role === "host" &&
            state.session.tickets.length === TICKET_BATCH,
          "first ticket batch",
        );

        hostSocket.send(
          JSON.stringify({ type: "generate-tickets", count: TICKET_BATCH }),
        );
        await host.waitFor(
          (state) =>
            state.role === "host" &&
            state.session.tickets.length === TICKET_COUNT,
          "second ticket batch",
        );

        const ticketIds = hostState(host).session.tickets.map(
          (ticket) => ticket.id,
        );
        expect(ticketIds).toHaveLength(TICKET_COUNT);

        const players: LoadClient[] = [];

        async function joinAndClaim(index: number): Promise<void> {
          const socket = await connect(session.sessionId, { pin: session.pin });
          sockets.push(socket);
          const client = loadClient(socket);
          players[index] = client;

          socket.send(
            JSON.stringify({
              type: "join",
              pin: session.pin,
              nickname: `Load ${index + 1}`,
            }),
          );
          await client.waitFor(
            (state) => state.role === "player",
            `player ${index + 1} join`,
          );

          const owned = [
            ticketIds[index * TICKETS_PER_PLAYER],
            ticketIds[index * TICKETS_PER_PLAYER + 1],
          ];

          for (const [claimIndex, ticketId] of owned.entries()) {
            socket.send(JSON.stringify({ type: "claim-ticket", ticketId }));
            await client.waitFor(
              (state) =>
                state.role === "player" &&
                state.tickets.length === claimIndex + 1,
              `player ${index + 1} claim ${claimIndex + 1}`,
            );
          }
        }

        for (let start = 0; start < PLAYER_COUNT; start += IN_FLIGHT) {
          const batch = Array.from(
            { length: Math.min(IN_FLIGHT, PLAYER_COUNT - start) },
            (_, offset) => joinAndClaim(start + offset),
          );
          await Promise.all(batch);
        }

        await host.waitFor(
          (state) =>
            state.role === "host" &&
            state.desk.claimed === TICKET_COUNT &&
            state.desk.unclaimed === 0,
          "host claimed count",
          60_000,
        );

        hostSocket.send(JSON.stringify({ type: "start-game" }));
        await host.waitFor(
          (state) =>
            state.role === "host" && state.session.status === "playing",
          "game start",
          30_000,
        );

        for (let draw = 0; draw < DRAW_COUNT; draw += 1) {
          hostSocket.send(JSON.stringify({ type: "draw" }));
        }
        await host.waitFor(
          (state) =>
            state.role === "host" &&
            state.session.game.drawn.length === DRAW_COUNT,
          "draws",
          60_000,
        );

        hostSocket.send(JSON.stringify({ type: "end-game" }));
        await host.waitFor(
          (state) =>
            state.role === "host" &&
            state.session.status === "finished" &&
            state.session.game.result !== null,
          "game end",
          60_000,
        );

        const finalHost = hostState(host);
        const claimed = finalHost.session.tickets.filter(
          (ticket) => ticket.ownerId !== null && !ticket.revoked,
        );

        expect(claimed).toHaveLength(TICKET_COUNT);
        expect(new Set(claimed.map((ticket) => ticket.ownerId)).size).toBe(
          PLAYER_COUNT,
        );
        expect(finalHost.desk).toEqual({
          generated: TICKET_COUNT,
          claimed: TICKET_COUNT,
          unclaimed: 0,
          revoked: 0,
        });
        expect(finalHost.session.game.drawn).toHaveLength(DRAW_COUNT);
        expect(finalHost.session.game.result?.outcome).toBe("draw");

        expect(players).toHaveLength(PLAYER_COUNT);
        const allOwnTickets = players.every((client, index) => {
          const state = client.latest();
          if (!state || state.role !== "player") return false;

          const owned = state.tickets.map((ticket) => ticket.id).sort();
          const expected = [
            ticketIds[index * TICKETS_PER_PLAYER],
            ticketIds[index * TICKETS_PER_PLAYER + 1],
          ].sort();

          return owned.join(",") === expected.join(",");
        });
        expect(allOwnTickets).toBe(true);

        console.info(
          `load: ${PLAYER_COUNT} players, ${TICKET_COUNT} tickets, ` +
            `${DRAW_COUNT} draws in ${Date.now() - startedAt} ms ` +
            `with ${IN_FLIGHT} in flight`,
        );
      } finally {
        for (const socket of sockets) closeSocket(socket);
      }
    },
  );
});
