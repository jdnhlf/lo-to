import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { RoleState, ServerMessage } from "../shared/protocol";
import { verifyToken } from "./auth";
import { REGISTRY_INSTANCE_NAME } from "./registry";

const ADMIN_URL = "https://example.com/admin/credentials";
const SESSIONS_URL = "https://example.com/sessions";
const TOKEN_SECRET = "test-token-secret";

type Session = {
  sessionId: string;
  pin: string;
  hostToken: string;
  hostPlayerId: string;
};

type MessageOf<T extends ServerMessage["type"]> = Extract<
  ServerMessage,
  { type: T }
>;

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
): Promise<TestClient> {
  const params = new URLSearchParams(query);
  const response = await exports.default.fetch(
    `https://example.com/parties/session-server/${sessionId}?${params}`,
    { headers: { Upgrade: "websocket" } },
  );

  const socket = response.webSocket;
  if (!socket) throw new Error(`No WebSocket: ${response.status}`);
  socket.accept();
  return new TestClient(socket);
}

async function startSession(nickname = "Host") {
  const session = await createSession();
  const host = await connect(session.sessionId, {
    token: session.hostToken,
    nickname,
  });
  const resumed = await host.next("resumed");
  return { session, host, resumed };
}

async function joinPlayer(session: Session, nickname: string) {
  const client = await connect(session.sessionId, { pin: session.pin });
  client.send({ type: "join", pin: session.pin, nickname });
  const joined = await client.next("joined");
  return { client, joined };
}

function hostStateOf(state: RoleState) {
  if (state.role !== "host")
    throw new Error(`Expected host, got ${state.role}`);
  return state;
}

function playerStateOf(state: RoleState) {
  if (state.role !== "player") {
    throw new Error(`Expected player, got ${state.role}`);
  }
  return state;
}

describe("SessionServer connection", () => {
  it("initialises the session and host player on first host connect", async () => {
    const { session, resumed } = await startSession("Chu Nha");
    const state = hostStateOf(resumed.state);

    expect(state.session.pin).toBe(session.pin);
    expect(state.session.status).toBe("lobby");
    expect(state.session.settings).toEqual({
      rangeTop: 90,
      drawMode: "game",
      autoDraw: false,
      pace: "normal",
      maxTicketsPerPlayer: null,
      falseClaimPenalty: { kind: "sit-out", draws: 3 },
      cohostsCanPlay: false,
      sessionName: "",
    });
    expect(state.session.players).toEqual([
      expect.objectContaining({
        id: session.hostPlayerId,
        nickname: "Chu Nha",
        role: "host",
        connected: true,
      }),
    ]);
    expect(state.desk).toEqual({
      generated: 0,
      claimed: 0,
      unclaimed: 0,
      revoked: 0,
    });

    await expect(
      verifyToken(resumed.token, TOKEN_SECRET),
    ).resolves.toMatchObject({
      sid: session.sessionId,
      role: "host",
      sub: session.hostPlayerId,
      pin: session.pin,
    });
  });

  it("closes an uninitialised PIN room as not ready", async () => {
    const session = await createSession();
    const client = await connect(session.sessionId, { pin: session.pin });

    await expect(client.waitForClose()).resolves.toBe(4002);
  });

  it("closes an invalid or foreign token", async () => {
    const { session } = await startSession();

    const invalid = await connect(session.sessionId, { token: "not-a-token" });
    await expect(invalid.waitForClose()).resolves.toBe(4001);

    const other = await createSession();
    const foreign = await connect(session.sessionId, {
      token: other.hostToken,
    });
    await expect(foreign.waitForClose()).resolves.toBe(4001);
  });

  it("closes a PIN that does not match the session", async () => {
    const { session } = await startSession();

    const wrong = session.pin === "000000" ? "111111" : "000000";
    const client = await connect(session.sessionId, { pin: wrong });

    await expect(client.waitForClose()).resolves.toBe(4001);
  });
});

describe("PIN lookup", () => {
  it("resolves an active PIN to its session id", async () => {
    const session = await createSession();

    const response = await exports.default.fetch(
      `${SESSIONS_URL}?pin=${session.pin}`,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    await expect(response.json()).resolves.toEqual({
      sessionId: session.sessionId,
    });
  });

  it("answers 404 once the PIN is not active", async () => {
    const session = await createSession();

    await runInDurableObject(
      env.RegistryServer.get(
        env.RegistryServer.idFromName(REGISTRY_INSTANCE_NAME),
      ),
      (_instance, state) => {
        state.storage.sql.exec("DELETE FROM pins WHERE pin = ?", session.pin);
      },
    );

    const response = await exports.default.fetch(
      `${SESSIONS_URL}?pin=${session.pin}`,
    );

    expect(response.status).toBe(404);
  });
});

describe("joining", () => {
  it("adds a player and shows them to the host", async () => {
    const { session, host } = await startSession();
    const { joined } = await joinPlayer(session, "Mai");
    const state = playerStateOf(joined.state);

    expect(state.me).toEqual(
      expect.objectContaining({
        nickname: "Mai",
        role: "player",
        connected: true,
      }),
    );
    expect(state.pin).toBe(session.pin);
    expect(state.lobby.map((player) => player.nickname)).toEqual([
      "Host",
      "Mai",
    ]);
    expect(state.tickets).toEqual([]);

    const hostState = hostStateOf((await host.next("state")).state);
    expect(hostState.session.players.map((player) => player.nickname)).toEqual([
      "Host",
      "Mai",
    ]);
  });

  it("rejects a duplicate nickname case-insensitively and keeps the socket open", async () => {
    const { session, host } = await startSession();
    await joinPlayer(session, "Mai");
    await host.next("state");

    const client = await connect(session.sessionId, { pin: session.pin });
    client.send({ type: "join", pin: session.pin, nickname: "  mAI  " });
    const error = await client.next("error");
    expect(error.code).toBe("nickname-taken");

    client.send({ type: "join", pin: session.pin, nickname: "Tuan" });
    const joined = playerStateOf((await client.next("joined")).state);
    expect(joined.me.nickname).toBe("Tuan");

    const hostState = hostStateOf((await host.next("state")).state);
    expect(hostState.session.players.map((player) => player.nickname)).toEqual([
      "Host",
      "Mai",
      "Tuan",
    ]);
  });

  it("rejects an invalid nickname without creating a row", async () => {
    const { session, host } = await startSession();
    const client = await connect(session.sessionId, { pin: session.pin });

    client.send({ type: "join", pin: session.pin, nickname: "   " });
    await expect(client.next("error")).resolves.toMatchObject({
      code: "nickname-invalid",
    });

    client.send({ type: "join", pin: session.pin, nickname: "x".repeat(21) });
    await expect(client.next("error")).resolves.toMatchObject({
      code: "nickname-invalid",
    });

    client.send({ type: "join", pin: session.pin, nickname: "Mai" });
    await expect(client.next("joined")).resolves.toBeDefined();

    const hostState = hostStateOf((await host.next("state")).state);
    expect(hostState.session.players).toHaveLength(2);
  });
});

describe("resuming", () => {
  it("keeps the same player and tickets after reconnecting", async () => {
    const { session, host } = await startSession();
    const { client, joined } = await joinPlayer(session, "Mai");
    const player = playerStateOf(joined.state).me;
    await host.next("state");

    client.close();
    await host.next("state");

    const resumedClient = await connect(session.sessionId, {
      token: joined.token,
    });
    const resumed = playerStateOf((await resumedClient.next("resumed")).state);

    expect(resumed.me.id).toBe(player.id);
    expect(resumed.me.nickname).toBe("Mai");
    expect(resumed.me.connected).toBe(true);
    expect(resumed.tickets).toEqual([]);
  });

  it("marks the player disconnected when the last connection leaves", async () => {
    const { session, host } = await startSession();
    const { client } = await joinPlayer(session, "Mai");
    const joinedState = hostStateOf((await host.next("state")).state);
    expect(
      joinedState.session.players.find((player) => player.nickname === "Mai")
        ?.connected,
    ).toBe(true);

    client.close();

    const gone = hostStateOf((await host.next("state")).state);
    expect(
      gone.session.players.find((player) => player.nickname === "Mai")
        ?.connected,
    ).toBe(false);
  });
});

describe("mid-game joins", () => {
  it("makes a late joiner a spectator with no identity in public state", async () => {
    const { session } = await startSession();

    await runInDurableObject(
      env.SessionServer.get(env.SessionServer.idFromName(session.sessionId)),
      (_instance, state) => {
        state.storage.sql.exec("UPDATE session SET status = 'playing'");
      },
    );

    const client = await connect(session.sessionId, { pin: session.pin });
    client.send({ type: "join", pin: session.pin, nickname: "Late" });
    const state = (await client.next("joined")).state;

    expect(state.role).toBe("spectator");
    if (state.role !== "spectator") return;
    expect(state.public.joinedCount).toBe(2);
    expect(state.public.status).toBe("playing");
    expect(JSON.stringify(state)).not.toContain("Host");
    expect(JSON.stringify(state)).not.toContain("Late");
  });
});

describe("host actions", () => {
  it("promotes a player to co-host and resumes as the database role", async () => {
    const { session, host } = await startSession();
    const { client, joined } = await joinPlayer(session, "Mai");
    const player = playerStateOf(joined.state).me;
    await host.next("state");

    host.send({ type: "appoint-cohost", playerId: player.id });

    const promoted = (await client.next("state")).state;
    expect(promoted.role).toBe("cohost");

    const hostState = hostStateOf((await host.next("state")).state);
    expect(
      hostState.session.players.find((entry) => entry.id === player.id)?.role,
    ).toBe("cohost");

    const resumedClient = await connect(session.sessionId, {
      token: joined.token,
    });
    const resumed = await resumedClient.next("resumed");
    expect(resumed.state.role).toBe("cohost");
  });

  it("removes a player, closes their socket and frees the nickname", async () => {
    const { session, host } = await startSession();
    const { client, joined } = await joinPlayer(session, "Mai");
    const player = playerStateOf(joined.state).me;
    await host.next("state");

    const statePromise = host.next("state");
    host.send({ type: "remove-player", playerId: player.id });

    await expect(client.waitForClose()).resolves.toBe(4003);

    const hostState = hostStateOf((await statePromise).state);
    expect(hostState.session.players.map((entry) => entry.nickname)).toEqual([
      "Host",
    ]);

    const stale = await connect(session.sessionId, { token: joined.token });
    await expect(stale.waitForClose()).resolves.toBe(4001);

    const replacement = await joinPlayer(session, "Mai");
    const replacementState = playerStateOf(replacement.joined.state);
    expect(replacementState.me.id).not.toBe(player.id);
  });

  it("refuses host actions from a player", async () => {
    const { session, host } = await startSession();
    const { client, joined } = await joinPlayer(session, "Mai");
    await host.next("state");

    const player = playerStateOf(joined.state).me;
    client.send({ type: "appoint-cohost", playerId: player.id });

    await expect(client.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });

  it("refuses to remove the host", async () => {
    const { session, host } = await startSession();

    host.send({ type: "remove-player", playerId: session.hostPlayerId });

    await expect(host.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });
});

class TestClient {
  private readonly socket: WebSocket;
  private readonly queue: ServerMessage[] = [];
  private waiters: Array<{
    type: string;
    timer: ReturnType<typeof setTimeout>;
    resolve: (message: ServerMessage) => void;
  }> = [];
  private closeCode: number | null = null;
  private closeWaiters: Array<(code: number) => void> = [];

  constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener("message", (event) => {
      this.receive(String(event.data));
    });
    socket.addEventListener("close", (event) => {
      this.closeCode = event.code;
      for (const resolve of this.closeWaiters.splice(0)) resolve(event.code);
    });
  }

  next<T extends ServerMessage["type"]>(type: T): Promise<MessageOf<T>> {
    const index = this.queue.findIndex((message) => message.type === type);
    if (index !== -1) {
      const [message] = this.queue.splice(index, 1);
      return Promise.resolve(message as MessageOf<T>);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((waiter) => waiter.timer !== timer);
        reject(new Error(`Timed out waiting for ${type}`));
      }, 3000);
      this.waiters.push({
        type,
        timer,
        resolve: (message) => resolve(message as MessageOf<T>),
      });
    });
  }

  waitForClose(): Promise<number> {
    if (this.closeCode !== null) return Promise.resolve(this.closeCode);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Timed out waiting for close")),
        3000,
      );
      this.closeWaiters.push((code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  }

  send(message: unknown): void {
    this.socket.send(JSON.stringify(message));
  }

  close(): void {
    this.socket.close(1000, "test");
  }

  private receive(raw: string): void {
    const message = JSON.parse(raw) as ServerMessage;
    const index = this.waiters.findIndex(
      (waiter) => waiter.type === message.type,
    );
    if (index === -1) {
      this.queue.push(message);
      return;
    }

    const [waiter] = this.waiters.splice(index, 1);
    clearTimeout(waiter.timer);
    waiter.resolve(message);
  }
}
