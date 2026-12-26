import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type {
  PresentationMessage,
  RoleState,
  ServerMessage,
  Settings,
} from "../shared/protocol";
import { ticketStatus } from "../shared/game/rules";
import { verifyTicketToken, verifyToken } from "./auth";
import { REGISTRY_INSTANCE_NAME } from "./registry";

const ADMIN_URL = "https://example.com/admin/credentials";
const SESSIONS_URL = "https://example.com/sessions";
const TOKEN_SECRET = "test-token-secret";

let sessionSeq = 0;

type Session = {
  sessionId: string;
  pin: string;
  hostToken: string;
  hostPlayerId: string;
};

type TestMessage = ServerMessage | PresentationMessage;

type MessageOf<T extends TestMessage["type"]> = Extract<
  TestMessage,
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
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": `test-${(sessionSeq += 1)}`,
    },
    body: JSON.stringify({ credential: token }),
  });
  return (await response.json()) as Session;
}

async function connect(
  sessionId: string,
  query: Record<string, string>,
  ip?: string,
): Promise<TestClient> {
  const params = new URLSearchParams(query);
  const headers: Record<string, string> = { Upgrade: "websocket" };
  if (ip) headers["cf-connecting-ip"] = ip;
  const response = await exports.default.fetch(
    `https://example.com/parties/session-server/${sessionId}?${params}`,
    { headers },
  );

  const socket = response.webSocket;
  if (!socket) throw new Error(`No WebSocket: ${response.status}`);
  socket.accept();
  return new TestClient(socket);
}

async function startSession(nickname = "Host", preserveDefaults = false) {
  const session = await createSession();
  const host = await connect(session.sessionId, {
    token: session.hostToken,
    nickname,
  });
  const resumed = await host.next("resumed");
  if (!preserveDefaults) {
    const state = host.next("state");
    host.send({ type: "update-settings", settings: { ticketsPerSet: 1 } });
    await state;
  }
  return { session, host, resumed };
}

async function joinPlayer(session: Session, nickname: string) {
  const client = await connect(session.sessionId, { pin: session.pin });
  client.send({ type: "join", pin: session.pin, nickname });
  const joined = await client.next("joined");
  return { client, joined };
}

async function connectPresentation(session: Session): Promise<TestClient> {
  return connect(session.sessionId, { present: "1", pin: session.pin });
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

function deskStateOf(state: RoleState) {
  if (state.role !== "host" && state.role !== "cohost") {
    throw new Error(`Expected host or cohost, got ${state.role}`);
  }
  return state;
}

async function generateTickets(client: TestClient, count: number) {
  const state = client.next("state");
  client.send({ type: "generate-tickets", count });
  return deskStateOf((await state).state);
}

function sessionStub(session: Session) {
  return env.SessionServer.get(env.SessionServer.idFromName(session.sessionId));
}

async function alarmAt(session: Session) {
  return runInDurableObject(sessionStub(session), (_instance, state) =>
    state.storage.getAlarm(),
  );
}

type TimerSnapshot = {
  host_lost_at: number | null;
  offered_player_id: string | null;
  empty_since: number | null;
  closed_at: number | null;
};

async function timersOf(session: Session): Promise<TimerSnapshot> {
  return runInDurableObject(sessionStub(session), (_instance, state) =>
    state.storage.sql
      .exec<TimerSnapshot>(
        "SELECT host_lost_at, offered_player_id, empty_since, closed_at " +
          "FROM session_timers WHERE id = 1",
      )
      .one(),
  );
}

function currentWindow(): number {
  const now = Date.now();
  return now - (now % 60_000);
}

async function seedSessionRateLimit(
  session: Session,
  bucket: string,
  windowStart: number,
  count: number,
): Promise<void> {
  await runInDurableObject(sessionStub(session), (_instance, state) => {
    state.storage.sql.exec(
      "INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, ?) " +
        "ON CONFLICT(bucket) DO UPDATE SET " +
        "window_start = excluded.window_start, count = excluded.count",
      bucket,
      windowStart,
      count,
    );
  });
}

async function backdateTimers(
  session: Session,
  changes: Partial<TimerSnapshot>,
): Promise<void> {
  await runInDurableObject(sessionStub(session), (_instance, state) => {
    const entries = Object.entries(changes);
    state.storage.sql.exec(
      `UPDATE session_timers SET ${entries
        .map(([column]) => `${column} = ?`)
        .join(", ")} WHERE id = 1`,
      ...entries.map(([, value]) => value),
    );
  });
}

async function sessionRowCount(session: Session): Promise<number> {
  return runInDurableObject(sessionStub(session), (_instance, state) => {
    try {
      return state.storage.sql
        .exec<{ count: number }>("SELECT COUNT(*) AS count FROM session")
        .one().count;
    } catch {
      return 0;
    }
  });
}

async function runAlarm(session: Session): Promise<void> {
  await expect(runDurableObjectAlarm(sessionStub(session))).resolves.toBe(true);
}

async function tableCounts(session: Session) {
  return runInDurableObject(sessionStub(session), (_instance, state) => {
    const count = (table: string) =>
      state.storage.sql
        .exec<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)
        .toArray()[0]?.count ?? 0;
    return {
      tickets: count("tickets"),
      marks: count("marks"),
      locks: count("claim_locks"),
      votes: count("rematch_votes"),
      games: count("game"),
      results: count("game_results"),
    };
  });
}

async function updateSettings(client: TestClient, settings: Partial<Settings>) {
  const state = client.next("state");
  client.send({ type: "update-settings", settings });
  return hostStateOf((await state).state);
}

function settingsRejected(client: TestClient, settings: unknown) {
  const error = client.next("error");
  client.send({ type: "update-settings", settings });
  return error;
}

async function updateNickname(client: TestClient, nickname: string) {
  const state = client.next("state");
  client.send({ type: "update-nickname", nickname });
  return (await state).state;
}

function nicknameRejected(client: TestClient, nickname: string) {
  const error = client.next("error");
  client.send({ type: "update-nickname", nickname });
  return error;
}

function rematchRejected(client: TestClient) {
  const error = client.next("error");
  client.send({ type: "rematch" });
  return error;
}

async function rematch(client: TestClient) {
  const state = client.next("state");
  client.send({ type: "rematch" });
  return hostStateOf((await state).state);
}

async function claimTicket(
  client: TestClient,
  message: { ticketId?: string; token?: string; code?: string },
) {
  const state = client.next("state");
  client.send({ type: "claim-ticket", ...message });
  return playerStateOf((await state).state);
}

async function claimRejected(
  client: TestClient,
  message: { ticketId?: string; token?: string; code?: string },
) {
  const rejected = client.next("claim-rejected");
  client.send({ type: "claim-ticket", ...message });
  return rejected;
}

async function previewTicket(client: TestClient, token: string) {
  const preview = client.next("ticket-preview");
  client.send({ type: "preview-ticket", token });
  return preview;
}

async function startGame(client: TestClient) {
  const state = client.next("state");
  client.send({ type: "start-game" });
  return deskStateOf((await state).state);
}

async function drawNumber(client: TestClient) {
  const state = client.next("state");
  client.send({ type: "draw" });
  return deskStateOf((await state).state);
}

async function resumeGame(client: TestClient) {
  const state = client.next("state");
  client.send({ type: "resume-game" });
  return deskStateOf((await state).state);
}

async function endGame(client: TestClient) {
  const state = client.next("state");
  client.send({ type: "end-game" });
  return deskStateOf((await state).state);
}

async function markNumber(
  client: TestClient,
  ticketId: string,
  number: number,
) {
  const state = client.next("state");
  client.send({ type: "mark", ticketId, number });
  return playerStateOf((await state).state);
}

async function physicalDraw(client: TestClient, number: number) {
  const state = client.next("state");
  client.send({ type: "physical-draw", number });
  return deskStateOf((await state).state);
}

async function kinh(client: TestClient, ticketId: string, rowIndex: number) {
  const state = client.next("state");
  client.send({ type: "kinh", ticketId, rowIndex });
  return playerStateOf((await state).state);
}

function numbersNotOnTicket(rows: number[][], rangeTop = 90): number[] {
  const onTicket = new Set(rows.flat());
  return Array.from({ length: rangeTop }, (_, index) => index + 1).filter(
    (number) => !onTicket.has(number),
  );
}

describe("SessionServer connection", () => {
  it("initialises the session and host player on first host connect", async () => {
    const { session, resumed } = await startSession("Chu Nha", true);
    const state = hostStateOf(resumed.state);

    expect(state.session.pin).toBe(session.pin);
    expect(state.session.status).toBe("lobby");
    expect(state.session.settings).toEqual({
      language: "vi",
      maxTicketsPerPlayer: null,
      ticketsPerSet: 3,
      falseClaimPenalty: { kind: "sit-out", draws: 3 },
      cohostsCanPlay: false,
      manualReveal: true,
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

  it("refuses a join when the session already has 200 players", async () => {
    const { session } = await startSession();
    await runInDurableObject(sessionStub(session), (_instance, state) => {
      for (let index = 0; index < 200; index += 1) {
        state.storage.sql.exec(
          "INSERT INTO players " +
            "(id, nickname, nickname_key, role, connected, joined_at) " +
            "VALUES (?, ?, ?, 'player', 1, ?)",
          `seed-${index}`,
          `Seed ${index}`,
          `seed ${index}`,
          Date.now(),
        );
      }
    });

    const client = await connect(session.sessionId, { pin: session.pin });
    client.send({ type: "join", pin: session.pin, nickname: "Mai" });

    await expect(client.next("error")).resolves.toMatchObject({
      code: "session-full",
    });
  });

  it("rate-limits joins per client IP and resets the window", async () => {
    const { session } = await startSession();
    const limitedIp = "198.51.100.41";
    const otherIp = "198.51.100.42";
    const limited = await connect(
      session.sessionId,
      { pin: session.pin },
      limitedIp,
    );

    let limitedCode: string | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await seedSessionRateLimit(
        session,
        `join:${limitedIp}`,
        currentWindow(),
        300,
      );
      // The rate limit runs before nickname validation, so a rollover creates nothing.
      limited.send({ type: "join", pin: session.pin, nickname: "" });
      const error = await limited.next("error");
      limitedCode = error.code;
      if (limitedCode === "rate-limited") break;
      expect(limitedCode).toBe("nickname-invalid");
    }
    expect(limitedCode).toBe("rate-limited");

    const other = await connect(
      session.sessionId,
      { pin: session.pin },
      otherIp,
    );
    other.send({ type: "join", pin: session.pin, nickname: "Tuan" });
    await expect(other.next("joined")).resolves.toBeDefined();

    await seedSessionRateLimit(
      session,
      `join:${limitedIp}`,
      currentWindow() - 60_000,
      300,
    );
    const reset = await connect(
      session.sessionId,
      { pin: session.pin },
      limitedIp,
    );
    reset.send({ type: "join", pin: session.pin, nickname: "Mai" });
    await expect(reset.next("joined")).resolves.toBeDefined();
  });

  it("rate-limits ticket previews and claims per player", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 1);
    const token = generated.session.tickets[0].token;
    const { client, joined } = await joinPlayer(session, "Mai");
    const playerId = playerStateOf(joined.state).me.id;

    let previewCode: string | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await seedSessionRateLimit(
        session,
        `tickets:${playerId}`,
        currentWindow(),
        30,
      );
      client.send({ type: "preview-ticket", token });
      const message = await client.nextAny("error", "ticket-preview");
      if (message.type === "error") {
        previewCode = message.code;
        if (previewCode === "rate-limited") break;
      } else {
        expect(message).toMatchObject({
          type: "ticket-preview",
          status: "available",
        });
      }
    }
    expect(previewCode).toBe("rate-limited");

    let claimCode: string | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await seedSessionRateLimit(
        session,
        `tickets:${playerId}`,
        currentWindow(),
        30,
      );
      // The rate limit runs before ticket lookup, so a rollover claims nothing.
      client.send({ type: "claim-ticket", token: "not-a-ticket" });
      const message = await client.nextAny("error", "claim-rejected");
      if (message.type === "error") {
        claimCode = message.code;
        if (claimCode === "rate-limited") break;
      } else {
        expect(message).toEqual({
          type: "claim-rejected",
          reason: "not-found",
          ownerNickname: null,
        });
      }
    }
    expect(claimCode).toBe("rate-limited");

    const { client: tuan } = await joinPlayer(session, "Tuan");
    await expect(previewTicket(tuan, token)).resolves.toMatchObject({
      status: "available",
    });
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
  it("adds a late joiner as a player", async () => {
    const { session, host } = await startSession();

    await runInDurableObject(
      env.SessionServer.get(env.SessionServer.idFromName(session.sessionId)),
      (_instance, state) => {
        state.storage.sql.exec("UPDATE session SET status = 'playing'");
      },
    );

    const client = await connect(session.sessionId, { pin: session.pin });
    client.send({ type: "join", pin: session.pin, nickname: "Late" });
    const state = playerStateOf((await client.next("joined")).state);

    expect(state.me.nickname).toBe("Late");
    expect(state.me.role).toBe("player");
    expect(state.status).toBe("playing");

    const hostState = hostStateOf((await host.next("state")).state);
    expect(hostState.session.players.map((player) => player.nickname)).toEqual([
      "Host",
      "Late",
    ]);
  });
});

describe("presentation screen", () => {
  it("sends the public state on connect", async () => {
    const { session } = await startSession("Chu Nha");
    const presenter = await connectPresentation(session);
    const state = (await presenter.next("public-state")).state;

    expect(state).toEqual({
      pin: session.pin,
      sessionName: "",
      language: "vi",
      status: "lobby",
      joinedCount: 0,
      playerNames: [],
      drawn: [],
      currentNumber: null,
      revealed: true,
      manualReveal: true,
      stats: {
        drawsTaken: 0,
        ticketsInPlay: 0,
        ticketsOneAway: 0,
        ticketsWithCompletedRow: 0,
      },
      result: null,
    });
    expect(Object.keys(state).sort()).toEqual(
      [
        "currentNumber",
        "drawn",
        "joinedCount",
        "language",
        "manualReveal",
        "pin",
        "playerNames",
        "result",
        "revealed",
        "sessionName",
        "stats",
        "status",
      ].sort(),
    );
    expect(JSON.stringify(state)).not.toContain("Chu Nha");
  });

  it("carries the session name without the host nickname", async () => {
    const { session, host } = await startSession("Chu Nha");
    const presenter = await connectPresentation(session);
    await presenter.next("public-state");

    const pushed = presenter.next("public-state");
    host.send({
      type: "update-settings",
      settings: { sessionName: "Saturday night" },
    });
    await host.next("state");

    const state = (await pushed).state;
    expect(state.sessionName).toBe("Saturday night");
    expect(JSON.stringify(state)).not.toContain("Chu Nha");
  });

  it("pushes the host's default language to the presentation screen", async () => {
    const { session, host } = await startSession();
    const presenter = await connectPresentation(session);
    const initial = (await presenter.next("public-state")).state;
    expect(initial.language).toBe("vi");

    const pushed = presenter.next("public-state");
    host.send({
      type: "update-settings",
      settings: { language: "en" },
    });
    await host.next("state");

    const state = (await pushed).state;
    expect(state.language).toBe("en");
  });

  it("pushes the joined count and drawn numbers as the game moves", async () => {
    const { session, host } = await startSession();
    const presenter = await connectPresentation(session);
    await presenter.next("public-state");

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");
    const joined = (await presenter.next("public-state")).state;
    expect(joined.joinedCount).toBe(1);
    expect(joined.playerNames).toEqual(["Mai"]);

    await startGame(host);
    await presenter.next("public-state");
    const drawn = client.next("state");
    host.send({ type: "draw" });
    await drawn;
    const state = (await presenter.next("public-state")).state;
    expect(state.status).toBe("playing");
    expect(state.drawn).toHaveLength(1);
    expect(state.currentNumber).toBe(state.drawn[0]);
  });

  it("lists players but not hosts or co-hosts", async () => {
    const { session, host } = await startSession();
    const presenter = await connectPresentation(session);
    const initial = (await presenter.next("public-state")).state;
    expect(initial.joinedCount).toBe(0);
    expect(initial.playerNames).toEqual([]);

    const { client: mai, joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");
    const joinedState = (await presenter.next("public-state")).state;
    expect(joinedState.joinedCount).toBe(1);
    expect(joinedState.playerNames).toEqual(["Mai"]);

    host.send({ type: "appoint-cohost", playerId: maiId });
    await host.next("state");
    await mai.next("state");
    const cohostState = (await presenter.next("public-state")).state;
    expect(cohostState.joinedCount).toBe(0);
    expect(cohostState.playerNames).toEqual([]);

    await updateSettings(host, { cohostsCanPlay: true });
    const playingCohost = (await presenter.next("public-state")).state;
    expect(playingCohost.joinedCount).toBe(1);
    expect(playingCohost.playerNames).toEqual(["Mai"]);
  });

  it("adds a late joiner to the count", async () => {
    const { session, host } = await startSession();
    const presenter = await connectPresentation(session);
    await presenter.next("public-state");

    await joinPlayer(session, "Mai");
    await host.next("state");
    const before = (await presenter.next("public-state")).state;
    expect(before.joinedCount).toBe(1);
    expect(before.playerNames).toEqual(["Mai"]);

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec("UPDATE session SET status = 'playing'");
    });

    const late = await connect(session.sessionId, { pin: session.pin });
    late.send({ type: "join", pin: session.pin, nickname: "Late" });
    const lateState = (await late.next("joined")).state;
    expect(lateState.role).toBe("player");
    await host.next("state");
    const after = (await presenter.next("public-state")).state;
    expect(after.joinedCount).toBe(2);
    expect(after.playerNames).toEqual(["Mai", "Late"]);
  });

  it("refuses presentation connections without the session PIN", async () => {
    const { session } = await startSession();

    const missing = await connect(session.sessionId, { present: "1" });
    await expect(missing.waitForClose()).resolves.toBe(4001);

    const wrongPin = session.pin === "000000" ? "111111" : "000000";
    const wrong = await connect(session.sessionId, {
      present: "1",
      pin: wrongPin,
    });
    await expect(wrong.waitForClose()).resolves.toBe(4001);
  });

  it("ignores any client message from a presentation connection", async () => {
    const { session } = await startSession();
    const presenter = await connectPresentation(session);
    await presenter.next("public-state");

    presenter.send({ type: "join", pin: session.pin, nickname: "Mai" });
    presenter.send({ type: "start-game" });
    presenter.send({ type: "draw" });
    presenter.send({ type: "generate-tickets", count: 1 });
    presenter.send({ type: "claim-ticket", code: "AAAAAA" });

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(presenter.pending()).toEqual([]);

    const snapshot = await runInDurableObject(
      sessionStub(session),
      (_instance, state) => {
        const count = (table: string) =>
          state.storage.sql
            .exec<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)
            .toArray()[0]?.count ?? 0;
        const status = state.storage.sql
          .exec<{ status: string }>("SELECT status FROM session")
          .toArray()[0]?.status;
        return {
          status,
          players: count("players"),
          tickets: count("tickets"),
          games: count("game"),
        };
      },
    );
    expect(snapshot).toEqual({
      status: "lobby",
      players: 1,
      tickets: 0,
      games: 0,
    });
  });

  it("publishes a win result without player ids, host or ticket codes", async () => {
    const { session, host, mai, maiJoined, tuanJoined, maiTicket, tuanTicket } =
      await twoPlayerGame();
    const presenter = await connectPresentation(session);
    await presenter.next("public-state");

    const row = maiTicket.rows[0];
    for (const number of row) {
      const hostState = host.next("state");
      const publicState = presenter.next("public-state");
      host.send({ type: "physical-draw", number });
      await hostState;
      await publicState;
    }

    const hostResult = host.next("state");
    const publicResult = presenter.next("public-state");
    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });
    const hostState = hostStateOf((await hostResult).state);
    const state = (await publicResult).state;

    expect(state.result).toEqual({
      outcome: "win",
      winningRow: row,
      stats: hostState.session.game.result?.stats,
    });

    expect(state.playerNames).toEqual(["Mai", "Tuan"]);
    const payload = JSON.stringify(state);
    for (const secret of [
      "Host",
      playerStateOf(maiJoined.state).me.id,
      playerStateOf(tuanJoined.state).me.id,
      maiTicket.code,
      tuanTicket.code,
    ]) {
      expect(payload).not.toContain(secret);
    }
  });

  it("closing a presentation connection leaves every player connected", async () => {
    const { session } = await startSession();
    await joinPlayer(session, "Mai");
    const presenter = await connectPresentation(session);
    await presenter.next("public-state");

    presenter.close();
    await new Promise((resolve) => setTimeout(resolve, 100));

    const connected = await runInDurableObject(
      sessionStub(session),
      (_instance, state) =>
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM players WHERE connected = 1",
          )
          .toArray()[0]?.count ?? 0,
    );
    expect(connected).toBe(2);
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

describe("ticket desk", () => {
  it("generates three unique tickets with codes and signed tokens", async () => {
    const { session, host } = await startSession();
    const state = await generateTickets(host, 3);

    expect(state.desk).toEqual({
      generated: 3,
      claimed: 0,
      unclaimed: 3,
      revoked: 0,
    });
    expect(state.session.tickets).toHaveLength(3);

    const numberSets = state.session.tickets.map((ticket) =>
      JSON.stringify(ticket.rows.flat().sort((left, right) => left - right)),
    );
    expect(new Set(numberSets).size).toBe(3);

    const codes = state.session.tickets.map((ticket) => ticket.code);
    expect(new Set(codes).size).toBe(3);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z2-9]{6}$/);
      expect(code).not.toMatch(/[IO]/);
    }

    for (const ticket of state.session.tickets) {
      expect(ticket.ownerId).toBeNull();
      expect(ticket.revoked).toBe(false);
      await expect(
        verifyTicketToken(ticket.token, TOKEN_SECRET),
      ).resolves.toEqual({
        kind: "ticket",
        sid: session.sessionId,
        tid: ticket.id,
        pin: session.pin,
        iat: expect.any(Number),
      });
    }
  });

  it("rejects a count outside 1 to 200 without generating a ticket", async () => {
    const { host } = await startSession();

    for (const count of [0, 201]) {
      host.send({ type: "generate-tickets", count });
      await expect(host.next("error")).resolves.toMatchObject({
        code: "invalid-message",
      });
    }

    const state = await generateTickets(host, 1);
    expect(state.desk.generated).toBe(1);
  });

  it("lets a co-host generate tickets but refuses a player", async () => {
    const { session, host } = await startSession();
    const { client, joined } = await joinPlayer(session, "Mai");
    const player = playerStateOf(joined.state).me;
    await host.next("state");

    client.send({ type: "generate-tickets", count: 1 });
    await expect(client.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    host.send({ type: "appoint-cohost", playerId: player.id });
    await host.next("state");
    await client.next("state");

    const state = await generateTickets(client, 2);
    expect(state.desk).toEqual({
      generated: 2,
      claimed: 0,
      unclaimed: 2,
      revoked: 0,
    });
  });

  it("revokes an unclaimed ticket and refuses to revoke or claim it again", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 3);
    const ticket = generated.session.tickets[0];

    host.send({ type: "revoke-ticket", ticketId: ticket.id });
    const revoked = hostStateOf((await host.next("state")).state);
    expect(revoked.desk).toEqual({
      generated: 3,
      claimed: 0,
      unclaimed: 2,
      revoked: 1,
    });
    expect(
      revoked.session.tickets.find((entry) => entry.id === ticket.id)?.revoked,
    ).toBe(true);

    host.send({ type: "revoke-ticket", ticketId: ticket.id });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "ticket-revoked",
    });

    const { client } = await joinPlayer(session, "Mai");
    await expect(
      claimRejected(client, { ticketId: ticket.id }),
    ).resolves.toMatchObject({
      reason: "revoked",
      ownerNickname: null,
    });
  });

  it("claims a ticket by id and refuses a second owner", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 3);
    const ticket = generated.session.tickets[0];

    const { client: mai, joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");

    const claimed = await claimTicket(mai, { ticketId: ticket.id });
    expect(claimed.me.ticketCount).toBe(1);

    const hostState = hostStateOf((await host.next("state")).state);
    expect(hostState.desk).toEqual({
      generated: 3,
      claimed: 1,
      unclaimed: 2,
      revoked: 0,
    });
    expect(
      hostState.session.tickets.find((entry) => entry.id === ticket.id)
        ?.ownerId,
    ).toBe(maiId);
    expect(
      hostState.session.players.find((entry) => entry.id === maiId)
        ?.ticketCount,
    ).toBe(1);

    const { client: tuan } = await joinPlayer(session, "Tuan");
    await expect(
      claimRejected(tuan, { ticketId: ticket.id }),
    ).resolves.toMatchObject({
      reason: "claimed",
      ownerNickname: "Mai",
    });
  });

  it("claims a ticket by code and another by token", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 3);
    const first = generated.session.tickets[0];
    const third = generated.session.tickets[2];

    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");

    const maiState = await claimTicket(mai, {
      code: ` ${first.code.toLowerCase()} `,
    });
    expect(maiState.me.ticketCount).toBe(1);
    await host.next("state");

    const { client: tuan } = await joinPlayer(session, "Tuan");
    await host.next("state");

    const tuanState = await claimTicket(tuan, { token: third.token });
    expect(tuanState.me.ticketCount).toBe(1);

    const hostState = hostStateOf((await host.next("state")).state);
    expect(hostState.desk).toEqual({
      generated: 3,
      claimed: 2,
      unclaimed: 1,
      revoked: 0,
    });
    expect(
      hostState.session.tickets.filter((entry) => entry.ownerId !== null),
    ).toHaveLength(2);
  });

  it("refuses to revoke a claimed ticket", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 2);
    const ticket = generated.session.tickets[0];

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");
    await claimTicket(client, { ticketId: ticket.id });
    await host.next("state");

    host.send({ type: "revoke-ticket", ticketId: ticket.id });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "ticket-claimed",
    });
  });

  it("closes claiming and new joins after the game finishes", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 1);
    const ticket = generated.session.tickets[0];
    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    await runInDurableObject(
      env.SessionServer.get(env.SessionServer.idFromName(session.sessionId)),
      (_instance, state) => {
        state.storage.sql.exec("UPDATE session SET status = 'finished'");
      },
    );

    await expect(
      claimRejected(client, { ticketId: ticket.id }),
    ).resolves.toEqual({
      type: "claim-rejected",
      reason: "closed",
      ownerNickname: null,
    });

    const late = await connect(session.sessionId, { pin: session.pin });
    late.send({ type: "join", pin: session.pin, nickname: "Late" });
    await expect(late.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });

  it("keeps tickets after the host reconnects", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 3);

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");
    await claimTicket(client, { ticketId: generated.session.tickets[0].id });
    const claimedState = hostStateOf((await host.next("state")).state);

    const reconnected = await connect(session.sessionId, {
      token: session.hostToken,
    });
    const resumed = hostStateOf((await reconnected.next("resumed")).state);

    expect(resumed.desk).toEqual(claimedState.desk);
    expect(resumed.session.tickets).toEqual(claimedState.session.tickets);
  });

  it("drops a removed player's tickets from the desk", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 3);
    const first = generated.session.tickets[0];
    const second = generated.session.tickets[1];

    const { client: mai, joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");
    await claimTicket(mai, { ticketId: first.id });
    await host.next("state");

    const { client: tuan } = await joinPlayer(session, "Tuan");
    await host.next("state");
    await claimTicket(tuan, { ticketId: second.id });
    await host.next("state");

    const removal = host.next("state");
    host.send({ type: "remove-player", playerId: maiId });
    const state = hostStateOf((await removal).state);

    expect(state.desk).toEqual({
      generated: 2,
      claimed: 1,
      unclaimed: 1,
      revoked: 0,
    });
    expect(state.session.tickets.some((entry) => entry.ownerId === maiId)).toBe(
      false,
    );
    expect(state.desk.generated).toBe(
      state.desk.claimed + state.desk.unclaimed + state.desk.revoked,
    );
  });
});

describe("ticket sets", () => {
  it("generates sets of three tickets by default", async () => {
    const { host } = await startSession("Host", true);
    const generated = await generateTickets(host, 1);

    expect(generated.session.settings.ticketsPerSet).toBe(3);
    expect(generated.desk).toEqual({
      generated: 3,
      claimed: 0,
      unclaimed: 3,
      revoked: 0,
    });
    expect(generated.session.tickets).toHaveLength(3);
    expect(
      new Set(generated.session.tickets.map((ticket) => ticket.setId)).size,
    ).toBe(1);
  });

  it("generates sets and claiming adds every ticket in the set to the player", async () => {
    const { session, host } = await startSession();
    await updateSettings(host, { ticketsPerSet: 3 });
    const generated = await generateTickets(host, 2);

    expect(generated.desk).toEqual({
      generated: 6,
      claimed: 0,
      unclaimed: 6,
      revoked: 0,
    });
    expect(generated.session.tickets).toHaveLength(6);
    const setIds = new Set(
      generated.session.tickets.map((ticket) => ticket.setId),
    );
    expect(setIds.size).toBe(2);
    for (const ticket of generated.session.tickets) {
      const members = generated.session.tickets.filter(
        (entry) => entry.setId === ticket.setId,
      );
      expect(members).toHaveLength(3);
      expect(members.every((entry) => entry.code === ticket.code)).toBe(true);
      expect(new Set(members.map((entry) => entry.id)).size).toBe(3);
    }

    const first = generated.session.tickets[0];
    const { client: mai, joined } = await joinPlayer(session, "Mai");
    await host.next("state");
    const preview = await previewTicket(mai, first.token);
    expect(preview.ticket?.tickets).toHaveLength(3);

    const claimed = await claimTicket(mai, { ticketId: first.id });
    expect(claimed.me.ticketCount).toBe(3);
    expect(claimed.tickets).toHaveLength(3);
    expect(claimed.tickets.every((ticket) => ticket.code === first.code)).toBe(
      true,
    );

    const hostState = hostStateOf((await host.next("state")).state);
    expect(hostState.desk).toEqual({
      generated: 6,
      claimed: 3,
      unclaimed: 3,
      revoked: 0,
    });
    expect(
      hostState.session.players.find(
        (entry) => entry.id === playerStateOf(joined.state).me.id,
      )?.ticketCount,
    ).toBe(3);

    const { client: tuan } = await joinPlayer(session, "Tuan");
    await host.next("state");
    await expect(claimRejected(tuan, { ticketId: first.id })).resolves.toEqual({
      type: "claim-rejected",
      reason: "claimed",
      ownerNickname: "Mai",
    });
  });

  it("refuses a set that would exceed the per-player limit", async () => {
    const { session, host } = await startSession();
    await updateSettings(host, {
      ticketsPerSet: 2,
      maxTicketsPerPlayer: 1,
    });
    const generated = await generateTickets(host, 1);

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    await expect(
      claimRejected(client, { ticketId: generated.session.tickets[0].id }),
    ).resolves.toEqual({
      type: "claim-rejected",
      reason: "limit",
      ownerNickname: null,
    });
  });

  it("revokes a whole set from any member", async () => {
    const { host } = await startSession();
    await updateSettings(host, { ticketsPerSet: 3 });
    const generated = await generateTickets(host, 1);
    const member = generated.session.tickets[1];

    host.send({ type: "revoke-ticket", ticketId: member.id });
    const state = hostStateOf((await host.next("state")).state);

    expect(state.desk).toEqual({
      generated: 3,
      claimed: 0,
      unclaimed: 0,
      revoked: 3,
    });
    expect(state.session.tickets.every((ticket) => ticket.revoked)).toBe(true);
  });
});

describe("claiming", () => {
  it("shows a claimed ticket in the claimant's state only", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 2);
    const ticket = generated.session.tickets[0];

    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");

    const claimed = await claimTicket(mai, { ticketId: ticket.id });
    expect(claimed.tickets).toEqual([
      {
        id: ticket.id,
        code: ticket.code,
        rows: ticket.rows,
        marks: [],
        status: ticketStatus(ticket.rows, []),
      },
    ]);
    expect(claimed.tickets[0].status.completedRows).toEqual([]);
    expect(claimed.tickets[0].status.oneAwayRows).toEqual([]);

    const { joined: tuan } = await joinPlayer(session, "Tuan");
    expect(playerStateOf(tuan.state).tickets).toEqual([]);
  });

  it("names the owner on a second claim without listing other tickets", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 3);
    const ticket = generated.session.tickets[0];

    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");
    await claimTicket(mai, { ticketId: ticket.id });
    await host.next("state");

    const { client: tuan } = await joinPlayer(session, "Tuan");
    await host.next("state");

    await expect(claimRejected(tuan, { ticketId: ticket.id })).resolves.toEqual(
      {
        type: "claim-rejected",
        reason: "claimed",
        ownerNickname: "Mai",
      },
    );
  });

  it("answers a claim with no resolvable ticket as not-found", async () => {
    const { session, host } = await startSession();
    await generateTickets(host, 1);

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    await expect(claimRejected(client, {})).resolves.toEqual({
      type: "claim-rejected",
      reason: "not-found",
      ownerNickname: null,
    });
    await expect(
      claimRejected(client, { ticketId: "missing-ticket" }),
    ).resolves.toMatchObject({ reason: "not-found" });
  });

  it("explains the per-player limit", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 2);

    await runInDurableObject(
      env.SessionServer.get(env.SessionServer.idFromName(session.sessionId)),
      (_instance, state) => {
        state.storage.sql.exec("UPDATE session SET max_tickets_per_player = 1");
      },
    );

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");
    await claimTicket(client, { ticketId: generated.session.tickets[0].id });
    await host.next("state");

    await expect(
      claimRejected(client, { ticketId: generated.session.tickets[1].id }),
    ).resolves.toEqual({
      type: "claim-rejected",
      reason: "limit",
      ownerNickname: null,
    });
  });

  it("allows claiming while the game is playing and paused", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 2);

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec("UPDATE session SET status = 'playing'");
    });
    const playing = await claimTicket(client, {
      ticketId: generated.session.tickets[0].id,
    });
    expect(playing.tickets.map((ticket) => ticket.id)).toEqual([
      generated.session.tickets[0].id,
    ]);

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec("UPDATE session SET status = 'paused'");
    });
    const paused = await claimTicket(client, {
      ticketId: generated.session.tickets[1].id,
    });
    expect(paused.tickets.map((ticket) => ticket.id)).toEqual(
      generated.session.tickets.map((ticket) => ticket.id),
    );
  });

  it("keeps generation open but closes claiming once the session is finished", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 1);

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec("UPDATE session SET status = 'finished'");
    });

    const extra = await generateTickets(host, 1);
    expect(extra.desk.generated).toBe(2);

    await expect(
      claimRejected(client, {
        ticketId: generated.session.tickets[0].id,
      }),
    ).resolves.toEqual({
      type: "claim-rejected",
      reason: "closed",
      ownerNickname: null,
    });
  });
});

describe("ticket preview", () => {
  it("previews an available ticket without claiming it", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 2);
    const ticket = generated.session.tickets[0];

    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");

    await expect(previewTicket(mai, ticket.token)).resolves.toEqual({
      type: "ticket-preview",
      ticket: {
        id: ticket.id,
        code: ticket.code,
        rows: ticket.rows,
        tickets: [{ id: ticket.id, rows: ticket.rows }],
      },
      status: "available",
      ownerNickname: null,
    });

    await joinPlayer(session, "Tuan");
    const state = hostStateOf((await host.next("state")).state);
    expect(state.desk).toEqual({
      generated: 2,
      claimed: 0,
      unclaimed: 2,
      revoked: 0,
    });
  });

  it("names the owner for a claimed ticket without listing other tickets", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 3);
    const ticket = generated.session.tickets[0];

    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");
    await claimTicket(mai, { ticketId: ticket.id });
    await host.next("state");

    const { client: tuan } = await joinPlayer(session, "Tuan");
    await host.next("state");

    await expect(previewTicket(tuan, ticket.token)).resolves.toEqual({
      type: "ticket-preview",
      ticket: null,
      status: "claimed",
      ownerNickname: "Mai",
    });
  });

  it("reports an already owned ticket as owned", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 2);
    const ticket = generated.session.tickets[0];

    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");
    await claimTicket(mai, { ticketId: ticket.id });
    await host.next("state");

    await expect(previewTicket(mai, ticket.token)).resolves.toEqual({
      type: "ticket-preview",
      ticket: {
        id: ticket.id,
        code: ticket.code,
        rows: ticket.rows,
        tickets: [{ id: ticket.id, rows: ticket.rows }],
      },
      status: "owned",
      ownerNickname: "Mai",
    });
  });

  it("reports a revoked ticket without listing other tickets", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 3);
    const ticket = generated.session.tickets[0];

    host.send({ type: "revoke-ticket", ticketId: ticket.id });
    await host.next("state");

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    await expect(previewTicket(client, ticket.token)).resolves.toEqual({
      type: "ticket-preview",
      ticket: null,
      status: "revoked",
      ownerNickname: null,
    });
  });

  it("previews an available ticket while the game is playing", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 1);
    const ticket = generated.session.tickets[0];

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec("UPDATE session SET status = 'playing'");
    });

    await expect(previewTicket(client, ticket.token)).resolves.toEqual({
      type: "ticket-preview",
      ticket: {
        id: ticket.id,
        code: ticket.code,
        rows: ticket.rows,
        tickets: [{ id: ticket.id, rows: ticket.rows }],
      },
      status: "available",
      ownerNickname: null,
    });
  });

  it("reports a closed game once the session is finished", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 1);

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec("UPDATE session SET status = 'finished'");
    });

    await expect(
      previewTicket(client, generated.session.tickets[0].token),
    ).resolves.toEqual({
      type: "ticket-preview",
      ticket: null,
      status: "closed",
      ownerNickname: null,
    });
  });

  it("refuses a preview from a non-player", async () => {
    const { host } = await startSession();
    const generated = await generateTickets(host, 1);

    host.send({
      type: "preview-ticket",
      token: generated.session.tickets[0].token,
    });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });

  it("accepts a signed token and rejects forged and foreign tokens", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 1);

    const other = await startSession();
    const otherGenerated = await generateTickets(other.host, 1);

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    await expect(
      previewTicket(client, generated.session.tickets[0].token),
    ).resolves.toMatchObject({ status: "available" });

    await expect(previewTicket(client, "not-a-token")).resolves.toEqual({
      type: "ticket-preview",
      ticket: null,
      status: "not-found",
      ownerNickname: null,
    });

    await expect(
      previewTicket(client, otherGenerated.session.tickets[0].token),
    ).resolves.toEqual({
      type: "ticket-preview",
      ticket: null,
      status: "not-found",
      ownerNickname: null,
    });
  });
});

describe("game loop", () => {
  it("starts from the lobby, host only, and keeps generating and claiming open while the game runs", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 2);

    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");
    await claimTicket(mai, { ticketId: generated.session.tickets[0].id });
    await host.next("state");

    const started = await startGame(host);
    expect(started.session.status).toBe("playing");
    expect(started.session.game.startedAt).toEqual(expect.any(Number));
    expect(started.session.game.finishedAt).toBeNull();
    expect(started.session.game.drawn).toEqual([]);
    expect(started.session.game.currentNumber).toBeNull();

    const playing = playerStateOf((await mai.next("state")).state);
    expect(playing.status).toBe("playing");

    const claimed = await claimTicket(mai, {
      ticketId: generated.session.tickets[1].id,
    });
    expect(claimed.tickets.map((ticket) => ticket.id)).toEqual(
      generated.session.tickets.map((ticket) => ticket.id),
    );
    await host.next("state");

    const playingBatch = await generateTickets(host, 1);
    expect(playingBatch.desk.generated).toBe(3);
    expect(playingBatch.session.tickets).toHaveLength(3);
    await mai.next("state");

    const paused = host.next("state");
    host.send({ type: "pause" });
    expect(hostStateOf((await paused).state).session.status).toBe("paused");
    expect(playerStateOf((await mai.next("state")).state).status).toBe(
      "paused",
    );

    const pausedBatch = await generateTickets(host, 1);
    expect(pausedBatch.desk.generated).toBe(4);
    expect(pausedBatch.session.tickets).toHaveLength(4);
    await mai.next("state");

    host.send({
      type: "revoke-ticket",
      ticketId: generated.session.tickets[1].id,
    });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "claiming-closed",
    });

    host.send({ type: "start-game" });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });

  it("refuses start-game from a player", async () => {
    const { session, host } = await startSession();
    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    client.send({ type: "start-game" });
    await expect(client.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    const state = await generateTickets(host, 1);
    expect(state.session.status).toBe("lobby");
  });

  it("draws fresh numbers into the shared state", async () => {
    const { session, host } = await startSession();
    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");
    await startGame(host);
    await client.next("state");

    const seen = new Set<number>();
    for (let index = 0; index < 20; index += 1) {
      const hostState = await drawNumber(host);
      const playerState = playerStateOf((await client.next("state")).state);
      const number = hostState.session.game.currentNumber;
      if (number === null) throw new Error("No current number after a draw");

      expect(number).toBeGreaterThanOrEqual(1);
      expect(number).toBeLessThanOrEqual(90);
      expect(seen.has(number)).toBe(false);
      seen.add(number);

      expect(hostState.session.game.drawn).toHaveLength(index + 1);
      expect(hostState.session.game.drawn.at(-1)).toBe(number);
      expect(playerState.drawn).toEqual(hostState.session.game.drawn);
    }
  });

  it("answers pool-empty once every number is drawn", async () => {
    const { session, host } = await startSession();
    await startGame(host);

    const drawn = Array.from({ length: 89 }, (_, index) => index + 1);
    await runInDurableObject(
      env.SessionServer.get(env.SessionServer.idFromName(session.sessionId)),
      (_instance, state) => {
        state.storage.sql.exec(
          "UPDATE game SET drawn = ? WHERE id = 1",
          JSON.stringify(drawn),
        );
      },
    );

    const state = await drawNumber(host);
    expect(state.session.game.drawn).toHaveLength(90);

    host.send({ type: "draw" });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "pool-empty",
    });
  });

  it("records a physical draw and validates range and repeats", async () => {
    const { host } = await startSession();
    await startGame(host);

    const state = await physicalDraw(host, 34);
    expect(state.session.game.drawn).toEqual([34]);
    expect(state.session.game.currentNumber).toBe(34);

    for (const number of [0, 91]) {
      host.send({ type: "physical-draw", number });
      await expect(host.next("error")).resolves.toMatchObject({
        code: "out-of-range",
      });
    }

    host.send({ type: "physical-draw", number: 34 });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "already-drawn",
    });

    const next = await physicalDraw(host, 1);
    expect(next.session.game.drawn).toEqual([34, 1]);
  });

  it("pauses and resumes drawing for the host only", async () => {
    const { session, host } = await startSession();
    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");
    await startGame(host);
    await client.next("state");

    const paused = host.next("state");
    host.send({ type: "pause" });
    expect(hostStateOf((await paused).state).session.status).toBe("paused");
    expect(playerStateOf((await client.next("state")).state).status).toBe(
      "paused",
    );

    host.send({ type: "draw" });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    host.send({ type: "physical-draw", number: 1 });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    host.send({ type: "pause" });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    const resumed = host.next("state");
    host.send({ type: "resume-game" });
    expect(hostStateOf((await resumed).state).session.status).toBe("playing");
    await client.next("state");

    const drawn = await drawNumber(host);
    expect(drawn.session.game.drawn).toHaveLength(1);
    await client.next("state");

    const physicalNumber = drawn.session.game.drawn[0] === 1 ? 2 : 1;
    const physical = await physicalDraw(host, physicalNumber);
    expect(physical.session.game.drawn).toEqual([
      drawn.session.game.drawn[0],
      physicalNumber,
    ]);
    await client.next("state");

    client.send({ type: "pause" });
    await expect(client.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    client.send({ type: "resume-game" });
    await expect(client.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });

  it("marks a ticket number for its owner, allows an uncalled number and survives a reconnect", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 2);
    const [maiTicket, tuanTicket] = generated.session.tickets;

    const { client: mai, joined: maiJoined } = await joinPlayer(session, "Mai");
    await host.next("state");
    await claimTicket(mai, { ticketId: maiTicket.id });
    await host.next("state");

    const { client: tuan } = await joinPlayer(session, "Tuan");
    await host.next("state");
    await mai.next("state");
    await claimTicket(tuan, { ticketId: tuanTicket.id });
    await host.next("state");
    await mai.next("state");

    await startGame(host);
    await mai.next("state");
    await tuan.next("state");

    const row = maiTicket.rows[0];
    let hostState = await physicalDraw(host, row[0]);
    await mai.next("state");
    await tuan.next("state");
    for (const number of row.slice(1, 4)) {
      hostState = await physicalDraw(host, number);
      await mai.next("state");
      await tuan.next("state");
    }
    expect(hostState.session.game.drawn).toHaveLength(4);

    const drawnNumber = row[0];
    const uncalled = maiTicket.rows
      .flat()
      .find((number) => !hostState.session.game.drawn.includes(number));
    if (uncalled === undefined) throw new Error("No uncalled number on ticket");

    const marked = mai.next("state");
    mai.send({ type: "mark", ticketId: maiTicket.id, number: drawnNumber });
    await host.next("state");
    const tuanState = playerStateOf((await tuan.next("state")).state);
    const markedTicket = playerStateOf((await marked).state).tickets.find(
      (entry) => entry.id === maiTicket.id,
    );
    expect(markedTicket?.marks).toEqual([drawnNumber]);
    expect(markedTicket?.status.oneAwayRows).toEqual([0]);
    expect(
      tuanState.tickets.find((entry) => entry.id === tuanTicket.id)?.marks,
    ).toEqual([]);

    const uncalledState = mai.next("state");
    mai.send({ type: "mark", ticketId: maiTicket.id, number: uncalled });
    await host.next("state");
    await tuan.next("state");
    const expectedMarks = [drawnNumber, uncalled].sort(
      (left, right) => left - right,
    );
    expect(
      playerStateOf((await uncalledState).state).tickets.find(
        (entry) => entry.id === maiTicket.id,
      )?.marks,
    ).toEqual(expectedMarks);

    mai.close();
    await host.next("state");

    const resumedClient = await connect(session.sessionId, {
      token: maiJoined.token,
    });
    const resumed = playerStateOf((await resumedClient.next("resumed")).state);
    const resumedTicket = resumed.tickets.find(
      (entry) => entry.id === maiTicket.id,
    );
    expect(resumedTicket?.marks).toEqual(expectedMarks);
    expect(resumedTicket?.status.oneAwayRows).toEqual([0]);
  });

  it("unmarks a number", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 1);
    const ticket = generated.session.tickets[0];

    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");
    await claimTicket(client, { ticketId: ticket.id });
    await host.next("state");
    await startGame(host);
    await client.next("state");

    const number = ticket.rows[0][0];
    const marked = client.next("state");
    client.send({ type: "mark", ticketId: ticket.id, number });
    await host.next("state");
    expect(playerStateOf((await marked).state).tickets[0].marks).toEqual([
      number,
    ]);

    const unmarked = client.next("state");
    client.send({ type: "unmark", ticketId: ticket.id, number });
    await host.next("state");
    expect(playerStateOf((await unmarked).state).tickets[0].marks).toEqual([]);
  });

  it("refuses marks on a foreign ticket, a missing number, a non-player and a non-integer", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 2);
    const [maiTicket, tuanTicket] = generated.session.tickets;

    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");
    await claimTicket(mai, { ticketId: maiTicket.id });
    await host.next("state");

    const { client: tuan } = await joinPlayer(session, "Tuan");
    await host.next("state");
    await mai.next("state");
    await claimTicket(tuan, { ticketId: tuanTicket.id });
    await host.next("state");
    await mai.next("state");

    await startGame(host);
    await mai.next("state");
    await tuan.next("state");

    mai.send({
      type: "mark",
      ticketId: tuanTicket.id,
      number: tuanTicket.rows[0][0],
    });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "ticket-not-found",
    });

    const missing = numbersNotOnTicket(maiTicket.rows)[0];
    mai.send({ type: "mark", ticketId: maiTicket.id, number: missing });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "invalid-message",
    });

    mai.send({ type: "mark", ticketId: maiTicket.id, number: 1.5 });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "invalid-message",
    });

    host.send({
      type: "mark",
      ticketId: maiTicket.id,
      number: maiTicket.rows[0][0],
    });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });

  it("drops a removed player's marks with their tickets", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 1);
    const ticket = generated.session.tickets[0];

    const { client, joined } = await joinPlayer(session, "Mai");
    const playerId = playerStateOf(joined.state).me.id;
    await host.next("state");
    await claimTicket(client, { ticketId: ticket.id });
    await host.next("state");
    await startGame(host);
    await client.next("state");

    const marked = client.next("state");
    client.send({
      type: "mark",
      ticketId: ticket.id,
      number: ticket.rows[0][0],
    });
    await host.next("state");
    await marked;

    const removal = host.next("state");
    host.send({ type: "remove-player", playerId });
    await removal;
    await expect(client.waitForClose()).resolves.toBe(4003);

    const marks = await runInDurableObject(
      env.SessionServer.get(env.SessionServer.idFromName(session.sessionId)),
      (_instance, state) =>
        state.storage.sql
          .exec<{ count: number }>("SELECT COUNT(*) AS count FROM marks")
          .toArray()[0]?.count ?? 0,
    );
    expect(marks).toBe(0);
  });
});

async function twoPlayerGame() {
  const { session, host } = await startSession();
  const generated = await generateTickets(host, 2);
  const [maiTicket, tuanTicket] = generated.session.tickets;

  const { client: mai, joined: maiJoined } = await joinPlayer(session, "Mai");
  await host.next("state");
  await claimTicket(mai, { ticketId: maiTicket.id });
  await host.next("state");

  const { client: tuan, joined: tuanJoined } = await joinPlayer(
    session,
    "Tuan",
  );
  await host.next("state");
  await mai.next("state");
  await claimTicket(tuan, { ticketId: tuanTicket.id });
  await host.next("state");
  await mai.next("state");

  await startGame(host);
  await mai.next("state");
  await tuan.next("state");

  return {
    session,
    host,
    mai,
    tuan,
    maiJoined,
    tuanJoined,
    maiTicket,
    tuanTicket,
  };
}

describe("Kinh and results", () => {
  it("ends the game with a win and private results", async () => {
    const { session, host, mai, tuan, maiJoined, maiTicket, tuanTicket } =
      await twoPlayerGame();
    const maiId = playerStateOf(maiJoined.state).me.id;

    const row = maiTicket.rows[0];
    for (const number of row) {
      await physicalDraw(host, number);
      await mai.next("state");
      await tuan.next("state");
    }

    const hostResult = host.next("state");
    const maiResult = mai.next("state");
    const tuanResult = tuan.next("state");
    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });

    const hostState = hostStateOf((await hostResult).state);
    expect(hostState.session.status).toBe("finished");
    expect(hostState.session.game.finishedAt).toEqual(expect.any(Number));
    expect(hostState.session.game.revealed).toBe(true);
    expect(hostState.session.game.result).toEqual({
      outcome: "win",
      winnerPlayerId: maiId,
      winningTicketId: maiTicket.id,
      winningRow: row,
      stats: {
        drawsTaken: 5,
        ticketsInPlay: 2,
        ticketsOneAway: expect.any(Number),
        ticketsWithCompletedRow: expect.any(Number),
      },
      finishedAt: expect.any(Number),
    });

    const maiState = playerStateOf((await maiResult).state);
    expect(maiState.result).toEqual({ won: true, winningRow: row });
    expect(maiState.me.claimLockedUntilDrawCount).toBeNull();

    const tuanState = playerStateOf((await tuanResult).state);
    expect(tuanState.result).toEqual({ won: false, winningRow: null });

    const presenter = await connectPresentation(session);
    const publicResult = (await presenter.next("public-state")).state.result;
    expect(publicResult).toEqual({
      outcome: "win",
      winningRow: row,
      stats: hostState.session.game.result?.stats,
    });
    expect(Object.keys(publicResult ?? {}).sort()).toEqual([
      "outcome",
      "stats",
      "winningRow",
    ]);

    expect(tuanTicket.id).not.toBe(maiTicket.id);
  });

  it("rejects a valid claim and resumes the game", async () => {
    const { host, mai, tuan, maiTicket } = await twoPlayerGame();

    const row = maiTicket.rows[0];
    for (const number of row) {
      await physicalDraw(host, number);
      await mai.next("state");
      await tuan.next("state");
    }

    const hostResult = host.next("state");
    const maiResult = mai.next("state");
    const tuanResult = tuan.next("state");
    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });

    expect(hostStateOf((await hostResult).state).session.status).toBe(
      "finished",
    );
    await maiResult;
    await tuanResult;

    mai.send({ type: "reject-claim" });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    const hostAfter = host.next("state");
    const maiAfter = mai.next("state");
    const tuanAfter = tuan.next("state");
    host.send({ type: "reject-claim" });

    const resumed = hostStateOf((await hostAfter).state).session;
    expect(resumed.status).toBe("playing");
    expect(resumed.game.result).toBeNull();
    expect(resumed.game.finishedAt).toBeNull();
    expect(resumed.game.drawn).toEqual(row);
    expect(playerStateOf((await maiAfter).state).result).toBeNull();
    expect(playerStateOf((await tuanAfter).state).result).toBeNull();
  });

  it("sits a false claimant out for the configured draws, then accepts a complete row", async () => {
    const { host, mai, tuan, maiTicket } = await twoPlayerGame();

    const row = maiTicket.rows[0];
    for (const number of row.slice(0, 2)) {
      await physicalDraw(host, number);
      await mai.next("state");
      await tuan.next("state");
    }

    const rejected = await kinh(mai, maiTicket.id, 0);
    expect(rejected.me.claimLockedUntilDrawCount).toBe(5);
    const afterReject = hostStateOf((await host.next("state")).state);
    expect(afterReject.session.status).toBe("playing");
    expect(afterReject.session.game.result).toBeNull();
    expect(
      playerStateOf((await tuan.next("state")).state).me
        .claimLockedUntilDrawCount,
    ).toBeNull();

    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "claims-locked",
    });

    for (const number of row.slice(2, 4)) {
      await physicalDraw(host, number);
      await mai.next("state");
      await tuan.next("state");
    }

    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "claims-locked",
    });

    await physicalDraw(host, row[4]);
    await mai.next("state");
    await tuan.next("state");

    const hostResult = host.next("state");
    const maiResult = mai.next("state");
    const tuanResult = tuan.next("state");
    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });

    const hostState = hostStateOf((await hostResult).state);
    expect(hostState.session.status).toBe("finished");
    expect(hostState.session.game.result).toMatchObject({
      outcome: "win",
      winningRow: row,
    });
    const maiState = playerStateOf((await maiResult).state);
    expect(maiState.result).toEqual({ won: true, winningRow: row });
    expect(maiState.me.claimLockedUntilDrawCount).toBeNull();
    expect(playerStateOf((await tuanResult).state).result).toEqual({
      won: false,
      winningRow: null,
    });
  });

  it("leaves no lock when the false-claim penalty is off", async () => {
    const { session, host, mai, tuan, maiTicket } = await twoPlayerGame();

    await runInDurableObject(
      env.SessionServer.get(env.SessionServer.idFromName(session.sessionId)),
      (_instance, state) => {
        state.storage.sql.exec(
          "UPDATE session SET false_claim_penalty_kind = 'none'",
        );
      },
    );

    const first = await kinh(mai, maiTicket.id, 0);
    expect(first.me.claimLockedUntilDrawCount).toBeNull();
    await host.next("state");
    await tuan.next("state");

    const second = await kinh(mai, maiTicket.id, 0);
    expect(second.me.claimLockedUntilDrawCount).toBeNull();
    const hostState = hostStateOf((await host.next("state")).state);
    expect(hostState.session.status).toBe("playing");
    expect(hostState.session.game.result).toBeNull();

    const locks = await runInDurableObject(
      env.SessionServer.get(env.SessionServer.idFromName(session.sessionId)),
      (_instance, state) =>
        state.storage.sql
          .exec<{ count: number }>("SELECT COUNT(*) AS count FROM claim_locks")
          .toArray()[0]?.count ?? 0,
    );
    expect(locks).toBe(0);
  });

  it("refuses Kinh for a non-player, a foreign ticket, a bad row index, a paused game and a finished game", async () => {
    const { session, host, mai, tuan, maiTicket, tuanTicket } =
      await twoPlayerGame();

    const late = await connect(session.sessionId, { pin: session.pin });
    late.send({ type: "join", pin: session.pin, nickname: "Late" });
    expect((await late.next("joined")).state.role).toBe("player");
    await host.next("state");
    await mai.next("state");
    await tuan.next("state");

    late.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });
    await expect(late.next("error")).resolves.toMatchObject({
      code: "ticket-not-found",
    });

    host.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    mai.send({ type: "kinh", ticketId: tuanTicket.id, rowIndex: 0 });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "ticket-not-found",
    });

    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 1.5 });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "invalid-message",
    });

    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: "0" });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "invalid-message",
    });

    for (const rowIndex of [-1, 4]) {
      mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex });
      await expect(mai.next("error")).resolves.toMatchObject({
        code: "invalid-message",
      });
    }

    mai.send({ type: "kinh", rowIndex: 0 });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "invalid-message",
    });

    host.send({ type: "pause" });
    expect(hostStateOf((await host.next("state")).state).session.status).toBe(
      "paused",
    );
    await mai.next("state");
    await tuan.next("state");
    await late.next("state");

    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    host.send({ type: "resume-game" });
    expect(hostStateOf((await host.next("state")).state).session.status).toBe(
      "playing",
    );
    await mai.next("state");
    await tuan.next("state");
    await late.next("state");

    host.send({ type: "end-game" });
    expect(hostStateOf((await host.next("state")).state).session.status).toBe(
      "finished",
    );
    await mai.next("state");
    await tuan.next("state");
    await late.next("state");

    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });

  it("ends the game as a draw for the host only and refuses a second end", async () => {
    const { host, mai, tuan, maiTicket } = await twoPlayerGame();

    for (const number of maiTicket.rows[0].slice(0, 2)) {
      await physicalDraw(host, number);
      await mai.next("state");
      await tuan.next("state");
    }

    mai.send({ type: "end-game" });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    const hostResult = host.next("state");
    const maiResult = mai.next("state");
    host.send({ type: "end-game" });

    const hostState = hostStateOf((await hostResult).state);
    expect(hostState.session.status).toBe("finished");
    expect(hostState.session.game.result).toEqual({
      outcome: "draw",
      winnerPlayerId: null,
      winningTicketId: null,
      winningRow: null,
      stats: {
        drawsTaken: 2,
        ticketsInPlay: 2,
        ticketsOneAway: expect.any(Number),
        ticketsWithCompletedRow: expect.any(Number),
      },
      finishedAt: expect.any(Number),
    });
    expect(playerStateOf((await maiResult).state).result).toEqual({
      won: false,
      winningRow: null,
    });
    await tuan.next("state");

    host.send({ type: "end-game" });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });

  it("records a draw with zero stats when ended before any draws", async () => {
    const { host } = await startSession();
    await startGame(host);

    const statePromise = host.next("state");
    host.send({ type: "end-game" });
    const state = hostStateOf((await statePromise).state);

    expect(state.session.status).toBe("finished");
    expect(state.session.game.result?.stats).toEqual({
      drawsTaken: 0,
      ticketsInPlay: 0,
      ticketsOneAway: 0,
      ticketsWithCompletedRow: 0,
    });
  });

  it("keeps a result and a sit-out lock across a reconnect", async () => {
    const { session, host, mai, tuan, maiJoined, maiTicket } =
      await twoPlayerGame();

    await kinh(mai, maiTicket.id, 0);
    await host.next("state");
    await tuan.next("state");

    host.send({ type: "end-game" });
    expect(hostStateOf((await host.next("state")).state).session.status).toBe(
      "finished",
    );
    await mai.next("state");
    await tuan.next("state");

    mai.close();
    await host.next("state");
    await tuan.next("state");

    const maiBack = await connect(session.sessionId, {
      token: maiJoined.token,
    });
    const maiResumed = playerStateOf((await maiBack.next("resumed")).state);
    expect(maiResumed.me.claimLockedUntilDrawCount).toBe(3);
    expect(maiResumed.result).toEqual({ won: false, winningRow: null });
    await host.next("state");
    await tuan.next("state");

    const hostBack = await connect(session.sessionId, {
      token: session.hostToken,
    });
    const hostResumed = hostStateOf((await hostBack.next("resumed")).state);
    expect(hostResumed.session.status).toBe("finished");
    expect(hostResumed.session.game.result).toMatchObject({
      outcome: "draw",
      winnerPlayerId: null,
      winningTicketId: null,
      winningRow: null,
    });
  });

  it("lists player nicknames but keeps ids, host and ticket codes out of the public payload", async () => {
    const {
      session,
      host,
      mai,
      tuan,
      maiJoined,
      tuanJoined,
      maiTicket,
      tuanTicket,
    } = await twoPlayerGame();

    const winnerId = playerStateOf(maiJoined.state).me.id;
    const tuanId = playerStateOf(tuanJoined.state).me.id;

    const row = maiTicket.rows[0];
    for (const number of row) {
      await physicalDraw(host, number);
      await mai.next("state");
      await tuan.next("state");
    }

    const hostResult = host.next("state");
    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });
    const result = hostStateOf((await hostResult).state).session.game.result;

    const presenter = await connectPresentation(session);
    const state = (await presenter.next("public-state")).state;

    expect(state.playerNames).toEqual(["Mai", "Tuan"]);
    const payload = JSON.stringify(state);
    for (const secret of [
      "Host",
      winnerId,
      tuanId,
      maiTicket.code,
      tuanTicket.code,
    ]) {
      expect(payload).not.toContain(secret);
    }
    expect(state.result).toEqual({
      outcome: "win",
      winningRow: row,
      stats: result?.stats,
    });
  });
});

describe("settings", () => {
  it("updates every setting and keeps them after a reconnect", async () => {
    const { session, host } = await startSession();
    const settings: Settings = {
      language: "en",
      maxTicketsPerPlayer: 4,
      ticketsPerSet: 2,
      falseClaimPenalty: { kind: "sit-out", draws: 5 },
      cohostsCanPlay: true,
      manualReveal: false,
      sessionName: "  Tet 2026  ",
    };

    const state = await updateSettings(host, settings);
    expect(state.session.settings).toEqual({
      ...settings,
      sessionName: "Tet 2026",
    });

    const back = await connect(session.sessionId, { token: session.hostToken });
    const resumed = hostStateOf((await back.next("resumed")).state);
    expect(resumed.session.settings).toEqual({
      ...settings,
      sessionName: "Tet 2026",
    });
  });

  it("rejects every invalid value and leaves the row unchanged", async () => {
    const { session, host } = await startSession("Host", true);
    const invalid: unknown[] = [
      { language: "fr" },
      { language: "EN" },
      { language: 1 },
      { maxTicketsPerPlayer: 0 },
      { maxTicketsPerPlayer: 201 },
      { maxTicketsPerPlayer: 1.5 },
      { ticketsPerSet: 0 },
      { ticketsPerSet: 4 },
      { ticketsPerSet: 1.5 },
      { ticketsPerSet: "2" },
      { falseClaimPenalty: { kind: "banana" } },
      { falseClaimPenalty: { kind: "sit-out", draws: 0 } },
      { falseClaimPenalty: { kind: "sit-out", draws: 21 } },
      { falseClaimPenalty: { kind: "sit-out" } },
      { cohostsCanPlay: 1 },
      { manualReveal: 1 },
      { sessionName: 7 },
      { sessionName: "x".repeat(41) },
      { flavour: "salty" },
      {},
    ];

    for (const settings of invalid) {
      await expect(settingsRejected(host, settings)).resolves.toMatchObject({
        code: "invalid-message",
      });
    }

    const back = await connect(session.sessionId, { token: session.hostToken });
    const resumed = hostStateOf((await back.next("resumed")).state);
    expect(resumed.session.settings).toEqual({
      language: "vi",
      maxTicketsPerPlayer: null,
      ticketsPerSet: 3,
      falseClaimPenalty: { kind: "sit-out", draws: 3 },
      cohostsCanPlay: false,
      manualReveal: true,
      sessionName: "",
    });
  });

  it("ignores stale removed keys and applies the rest", async () => {
    const { host } = await startSession();

    const state = host.next("state");
    host.send({
      type: "update-settings",
      settings: {
        rangeTop: 60,
        drawMode: "physical",
        autoDraw: true,
        pace: "slow",
        sessionName: "  Mixed  ",
      },
    });
    const updated = hostStateOf((await state).state);
    expect(updated.session.settings.sessionName).toBe("Mixed");
    expect(updated.session.settings).not.toHaveProperty("rangeTop");
    expect(host.pending()).not.toContain("error");
  });

  it("refuses settings from a player", async () => {
    const { session } = await startSession();
    const { client } = await joinPlayer(session, "Mai");

    await expect(
      settingsRejected(client, { sessionName: "Hijack" }),
    ).resolves.toMatchObject({ code: "not-allowed" });
  });
});

describe("reveal", () => {
  it("holds the public number until the host reveals it", async () => {
    const { session, host } = await startSession();
    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");
    const presenter = await connectPresentation(session);
    await presenter.next("public-state");
    await startGame(host);
    await presenter.next("public-state");

    const publicDrawn = presenter.next("public-state");
    const drawn = await drawNumber(host);
    expect(drawn.session.game.currentNumber).not.toBeNull();
    expect(drawn.session.game.revealed).toBe(false);

    const held = (await publicDrawn).state;
    expect(held.revealed).toBe(false);
    expect(held.manualReveal).toBe(true);

    mai.send({ type: "reveal" });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    const hostRevealed = host.next("state");
    const publicRevealed = presenter.next("public-state");
    host.send({ type: "reveal" });

    expect(hostStateOf((await hostRevealed).state).session.game.revealed).toBe(
      true,
    );
    expect((await publicRevealed).state.revealed).toBe(true);
  });

  it("reveals automatically when the reveal button is off", async () => {
    const { session, host } = await startSession();
    await updateSettings(host, { manualReveal: false });
    await startGame(host);

    const drawn = await drawNumber(host);
    expect(drawn.session.game.revealed).toBe(false);

    const revealed = host.next("state");
    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE game SET reveal_at = ? WHERE id = 1",
        Date.now() - 1,
      );
    });
    await expect(runDurableObjectAlarm(sessionStub(session))).resolves.toBe(
      true,
    );

    expect(hostStateOf((await revealed).state).session.game.revealed).toBe(
      true,
    );
  });

  it("drops the pending reveal alarm when the game ends", async () => {
    const { session, host } = await startSession();
    await updateSettings(host, { manualReveal: false });
    await startGame(host);
    await drawNumber(host);

    const ended = await endGame(host);
    expect(ended.session.status).toBe("finished");
    expect(ended.session.game.revealed).toBe(true);
    expect(await alarmAt(session)).toBeNull();
  });
});

describe("draw controls", () => {
  it("draws from the server and records a physical number in the same game", async () => {
    const { host } = await startSession();
    await startGame(host);

    const gameDraw = await drawNumber(host);
    expect(gameDraw.session.game.drawn).toHaveLength(1);
    const first = gameDraw.session.game.currentNumber;
    if (first === null) throw new Error("No current number after a draw");

    const physicalNumber = first === 34 ? 35 : 34;
    const physical = await physicalDraw(host, physicalNumber);
    expect(physical.session.game.drawn).toEqual([first, physicalNumber]);
    expect(physical.session.game.currentNumber).toBe(physicalNumber);

    for (const number of [0, 91]) {
      host.send({ type: "physical-draw", number });
      await expect(host.next("error")).resolves.toMatchObject({
        code: "out-of-range",
      });
    }

    host.send({ type: "physical-draw", number: physicalNumber });
    await expect(host.next("error")).resolves.toMatchObject({
      code: "already-drawn",
    });

    const after = await drawNumber(host);
    expect(after.session.game.drawn).toHaveLength(3);
  });

  it("migrates an existing room that still has removed settings columns", async () => {
    const { session, host } = await startSession();

    await runInDurableObject(sessionStub(session), (instance, state) => {
      state.storage.sql.exec(
        "ALTER TABLE session ADD COLUMN draw_mode TEXT NOT NULL " +
          "DEFAULT 'game'",
      );
      state.storage.sql.exec(
        "ALTER TABLE session ADD COLUMN auto_draw INTEGER NOT NULL DEFAULT 0",
      );
      state.storage.sql.exec(
        "ALTER TABLE session ADD COLUMN pace TEXT NOT NULL DEFAULT 'normal'",
      );
      state.storage.sql.exec(
        "UPDATE session SET draw_mode = 'physical', auto_draw = 1, " +
          "pace = 'fast'",
      );
      state.storage.sql.exec("ALTER TABLE session DROP COLUMN language");
      instance.onStart();
      const columns = state.storage.sql
        .exec<{ name: string }>("PRAGMA table_info(session)")
        .toArray();
      const names = columns.map((column) => column.name);
      for (const removed of ["draw_mode", "auto_draw", "pace"]) {
        expect(names).not.toContain(removed);
      }
      expect(names).toContain("language");
    });

    const migrated = await updateSettings(host, { sessionName: "Migrated" });
    expect(migrated.session.settings.language).toBe("vi");
    expect(host.pending()).not.toContain("error");

    await startGame(host);
    expect(host.pending()).not.toContain("error");

    const state = await drawNumber(host);
    expect(state.session.game.drawn).toHaveLength(1);
    expect(host.pending()).not.toContain("error");
  });
});

describe("rematch", () => {
  it("resets to the lobby after a win and keeps players and the PIN", async () => {
    const { session, host, mai, tuan, maiTicket } = await twoPlayerGame();
    for (const number of maiTicket.rows[0]) {
      await physicalDraw(host, number);
      await mai.next("state");
      await tuan.next("state");
    }

    const won = host.next("state");
    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });
    const finished = hostStateOf((await won).state);
    await mai.next("state");
    await tuan.next("state");
    expect(finished.session.status).toBe("finished");

    const seats = finished.session.players.map(({ id, nickname, role }) => ({
      id,
      nickname,
      role,
    }));

    const state = await rematch(host);
    expect(state.session.status).toBe("lobby");
    expect(state.session.pin).toBe(session.pin);
    expect(
      state.session.players.map(({ id, nickname, role }) => ({
        id,
        nickname,
        role,
      })),
    ).toEqual(seats);
    expect(
      state.session.players.every((player) => player.ticketCount === 0),
    ).toBe(true);
    expect(state.session.tickets).toEqual([]);
    expect(state.desk).toEqual({
      generated: 0,
      claimed: 0,
      unclaimed: 0,
      revoked: 0,
    });
    expect(state.session.game).toEqual({
      drawn: [],
      currentNumber: null,
      revealed: true,
      startedAt: null,
      finishedAt: null,
      openClaim: null,
      result: null,
      rematchVotes: 0,
    });
    await expect(tableCounts(session)).resolves.toEqual({
      tickets: 0,
      marks: 0,
      locks: 0,
      votes: 0,
      games: 0,
      results: 0,
    });

    const maiState = playerStateOf((await mai.next("state")).state);
    expect(maiState.status).toBe("lobby");
    expect(maiState.tickets).toEqual([]);

    await expect(rematchRejected(host)).resolves.toMatchObject({
      code: "not-allowed",
    });
    await expect(rematchRejected(mai)).resolves.toMatchObject({
      code: "not-allowed",
    });
  });

  it("clears marks, locks and votes on a rematch after a draw", async () => {
    const { session, host, mai, tuan, maiTicket } = await twoPlayerGame();
    const number = maiTicket.rows[0][0];

    const marked = mai.next("state");
    mai.send({ type: "mark", ticketId: maiTicket.id, number });
    expect(playerStateOf((await marked).state).tickets[0].marks).toEqual([
      number,
    ]);
    await host.next("state");
    await tuan.next("state");

    const locked = mai.next("state");
    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 0 });
    expect(
      playerStateOf((await locked).state).me.claimLockedUntilDrawCount,
    ).toBe(3);
    await host.next("state");
    await tuan.next("state");

    const ended = host.next("state");
    host.send({ type: "end-game" });
    expect(deskStateOf((await ended).state).session.status).toBe("finished");
    await mai.next("state");
    await tuan.next("state");

    const vote = host.next("state");
    const voteForMai = mai.next("state");
    const voteForTuan = tuan.next("state");
    mai.send({ type: "vote-rematch" });
    expect(hostStateOf((await vote).state).session.game.rematchVotes).toBe(1);
    await voteForMai;
    await voteForTuan;

    const state = await rematch(host);
    expect(state.session.status).toBe("lobby");
    expect(state.session.game.rematchVotes).toBe(0);
    await expect(tableCounts(session)).resolves.toEqual({
      tickets: 0,
      marks: 0,
      locks: 0,
      votes: 0,
      games: 0,
      results: 0,
    });
  });
});

describe("rematch votes", () => {
  it("counts one vote per non-host seat and refuses a duplicate", async () => {
    const { host, mai, tuan } = await twoPlayerGame();

    const playing = mai.next("error");
    mai.send({ type: "vote-rematch" });
    await expect(playing).resolves.toMatchObject({ code: "not-allowed" });

    const ended = host.next("state");
    host.send({ type: "end-game" });
    const finished = hostStateOf((await ended).state);
    expect(finished.session.status).toBe("finished");
    expect(finished.session.game.rematchVotes).toBe(0);
    await mai.next("state");
    await tuan.next("state");

    const hostVote = host.next("error");
    host.send({ type: "vote-rematch" });
    await expect(hostVote).resolves.toMatchObject({ code: "not-allowed" });

    const first = host.next("state");
    const firstForMai = mai.next("state");
    const firstForTuan = tuan.next("state");
    mai.send({ type: "vote-rematch" });
    expect(hostStateOf((await first).state).session.game.rematchVotes).toBe(1);
    await firstForMai;
    await firstForTuan;

    const second = host.next("state");
    const secondForMai = mai.next("state");
    const secondForTuan = tuan.next("state");
    tuan.send({ type: "vote-rematch" });
    expect(hostStateOf((await second).state).session.game.rematchVotes).toBe(2);
    await secondForMai;
    await secondForTuan;

    const duplicate = host.next("state");
    const duplicateForMai = mai.next("state");
    const duplicateForTuan = tuan.next("state");
    mai.send({ type: "vote-rematch" });
    expect(hostStateOf((await duplicate).state).session.game.rematchVotes).toBe(
      2,
    );
    await duplicateForMai;
    await duplicateForTuan;
  });
});

describe("nicknames", () => {
  it("changes a lobby nickname and frees the old one", async () => {
    const { session, host } = await startSession();
    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");

    const changed = await updateNickname(mai, "  Mai Anh  ");
    expect(playerStateOf(changed).me.nickname).toBe("Mai Anh");
    const hostState = hostStateOf((await host.next("state")).state);
    expect(hostState.session.players.map((player) => player.nickname)).toEqual([
      "Host",
      "Mai Anh",
    ]);

    const freed = await joinPlayer(session, "Mai");
    expect(playerStateOf(freed.joined.state).me.nickname).toBe("Mai");
    await host.next("state");

    await joinPlayer(session, "Tuan");
    await host.next("state");

    await expect(nicknameRejected(mai, "tUaN")).resolves.toMatchObject({
      code: "nickname-taken",
    });
    await expect(nicknameRejected(mai, "")).resolves.toMatchObject({
      code: "nickname-invalid",
    });
    await expect(nicknameRejected(mai, "   ")).resolves.toMatchObject({
      code: "nickname-invalid",
    });
    await expect(nicknameRejected(mai, "x".repeat(21))).resolves.toMatchObject({
      code: "nickname-invalid",
    });
  });

  it("refuses a nickname change once playing", async () => {
    const { session, host } = await startSession();
    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");
    await startGame(host);
    await client.next("state");

    await expect(nicknameRejected(client, "Mai Anh")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });
});

describe("resilience", () => {
  it("pauses a playing game on host loss, keeps the board, and clears on host reconnect", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 1);
    const { client: mai } = await joinPlayer(session, "Mai");
    await host.next("state");
    const claimed = await claimTicket(mai, {
      ticketId: generated.session.tickets[0].id,
    });
    await host.next("state");

    await startGame(host);
    await mai.next("state");
    const drawn = await drawNumber(host);
    const number = drawn.session.game.drawn[0];
    await mai.next("state");

    const ticket = claimed.tickets[0];
    await markNumber(mai, ticket.id, ticket.rows[0][0]);

    host.close();
    const paused = playerStateOf((await mai.next("state")).state);
    expect(paused.status).toBe("paused");
    expect(paused.drawn).toEqual([number]);
    expect(paused.tickets[0].marks).toEqual([ticket.rows[0][0]]);

    const timers = await timersOf(session);
    expect(timers.host_lost_at).toEqual(expect.any(Number));
    expect(timers.offered_player_id).toBeNull();
    expect(timers.empty_since).toBeNull();

    const alarm = await alarmAt(session);
    const takeoverAt = (timers.host_lost_at ?? 0) + 2 * 60 * 1000;
    expect(alarm).toBeGreaterThanOrEqual(takeoverAt);
    expect(alarm).toBeLessThanOrEqual(takeoverAt + 1000);

    const back = await connect(session.sessionId, {
      token: session.hostToken,
    });
    const resumed = hostStateOf((await back.next("resumed")).state);
    expect(resumed.session.status).toBe("paused");
    expect(resumed.session.game.drawn).toEqual([number]);
    expect((await timersOf(session)).host_lost_at).toBeNull();
    expect(await alarmAt(session)).toBeNull();

    const playing = await resumeGame(back);
    expect(playing.session.status).toBe("playing");
  });

  it("lets a promoted co-host resume and draw while host-only actions stay refused", async () => {
    const { session, host } = await startSession();
    const { client: mai, joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");

    const tokenMessage = mai.next("host-token");
    host.send({ type: "appoint-cohost", playerId: maiId });
    const cohostToken = await tokenMessage;
    await mai.next("state");
    await host.next("state");

    expect(cohostToken).toMatchObject({
      sessionId: session.sessionId,
      pin: session.pin,
      playerId: maiId,
      nickname: "Mai",
    });
    await expect(
      verifyToken(cohostToken.token, TOKEN_SECRET),
    ).resolves.toMatchObject({
      sid: session.sessionId,
      role: "cohost",
      sub: maiId,
      pin: session.pin,
    });

    await startGame(host);
    await mai.next("state");
    await drawNumber(host);
    await mai.next("state");

    host.close();
    const paused = deskStateOf((await mai.next("state")).state);
    expect(paused.session.status).toBe("paused");

    const resumed = await resumeGame(mai);
    expect(resumed.session.status).toBe("playing");

    const drawnAgain = await drawNumber(mai);
    expect(drawnAgain.session.game.drawn).toHaveLength(2);

    mai.send({ type: "start-game" });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    mai.send({ type: "end-game" });
    await expect(mai.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });
  });

  it("offers host controls to the longest-present player and honours acceptance", async () => {
    const { session, host } = await startSession();
    const first = await joinPlayer(session, "Mai");
    await host.next("state");
    const second = await joinPlayer(session, "Tuan");
    await host.next("state");
    await first.client.next("state");

    const firstId = playerStateOf(first.joined.state).me.id;
    const secondId = playerStateOf(second.joined.state).me.id;

    await startGame(host);
    await first.client.next("state");
    await second.client.next("state");

    host.close();
    await first.client.next("state");
    await second.client.next("state");

    await backdateTimers(session, {
      host_lost_at: Date.now() - 2 * 60 * 1000 - 1000,
    });
    await runAlarm(session);

    const offered = playerStateOf((await first.client.next("state")).state);
    const other = playerStateOf((await second.client.next("state")).state);
    expect(offered.hostOffer).toBe(true);
    expect(other.hostOffer).toBe(false);
    expect((await timersOf(session)).offered_player_id).toBe(firstId);

    second.client.send({ type: "accept-host" });
    await expect(second.client.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    const tokenMessage = first.client.next("host-token");
    first.client.send({ type: "accept-host" });
    const hostToken = await tokenMessage;
    await expect(
      verifyToken(hostToken.token, TOKEN_SECRET),
    ).resolves.toMatchObject({
      sid: session.sessionId,
      role: "host",
      sub: firstId,
      pin: session.pin,
    });

    const promoted = hostStateOf((await first.client.next("state")).state);
    expect(
      promoted.session.players.find((player) => player.id === firstId)?.role,
    ).toBe("host");
    expect(
      promoted.session.players.find((player) => player.id === secondId)?.role,
    ).toBe("player");
    const timers = await timersOf(session);
    expect(timers.host_lost_at).toBeNull();
    expect(timers.offered_player_id).toBeNull();

    await resumeGame(first.client);
    const drawn = await drawNumber(first.client);
    expect(drawn.session.game.drawn).toHaveLength(1);

    const finished = await endGame(first.client);
    expect(finished.session.status).toBe("finished");
  });

  it("hands the offer to the next player when the offered player disconnects", async () => {
    const { session, host } = await startSession();
    const first = await joinPlayer(session, "Mai");
    await host.next("state");
    const second = await joinPlayer(session, "Tuan");
    await host.next("state");
    await first.client.next("state");

    const secondId = playerStateOf(second.joined.state).me.id;

    await startGame(host);
    await first.client.next("state");
    await second.client.next("state");

    host.close();
    await first.client.next("state");
    await second.client.next("state");

    await backdateTimers(session, {
      host_lost_at: Date.now() - 2 * 60 * 1000 - 1000,
    });
    await runAlarm(session);
    await first.client.next("state");
    await second.client.next("state");

    first.client.close();
    await second.client.next("state");
    await expect(timersOf(session)).resolves.toMatchObject({
      offered_player_id: null,
    });
    expect(await alarmAt(session)).not.toBeNull();

    await runAlarm(session);
    const offered = playerStateOf((await second.client.next("state")).state);
    expect(offered.hostOffer).toBe(true);
    expect((await timersOf(session)).offered_player_id).toBe(secondId);
  });

  it("restores tickets, marks and draws when a player reconnects mid-game", async () => {
    const { session, host } = await startSession();
    const generated = await generateTickets(host, 1);
    const { client: mai, joined } = await joinPlayer(session, "Mai");
    await host.next("state");
    const claimed = await claimTicket(mai, {
      ticketId: generated.session.tickets[0].id,
    });
    await host.next("state");

    await startGame(host);
    await mai.next("state");
    const drawn = await drawNumber(host);
    await mai.next("state");

    const ticket = claimed.tickets[0];
    const mine = await markNumber(mai, ticket.id, ticket.rows[0][0]);
    await host.next("state");

    mai.close();
    await host.next("state");

    const back = await connect(session.sessionId, { token: joined.token });
    const resumed = playerStateOf((await back.next("resumed")).state);
    expect(resumed.tickets.map((entry) => entry.id)).toEqual([ticket.id]);
    expect(resumed.tickets[0].marks).toEqual([ticket.rows[0][0]]);
    expect(resumed.drawn).toEqual(drawn.session.game.drawn);
    expect(resumed.tickets).toEqual(mine.tickets);
  });

  it("closes an abandoned session, releases the PIN and wipes storage an hour later", async () => {
    const { session, host } = await startSession();
    host.close();

    const timers = await timersOf(session);
    expect(timers.empty_since).toEqual(expect.any(Number));

    await backdateTimers(session, {
      empty_since: Date.now() - 10 * 60 * 1000 - 1000,
    });
    await runAlarm(session);

    const closed = await timersOf(session);
    expect(closed.closed_at).toEqual(expect.any(Number));
    expect(closed.empty_since).toBeNull();

    const lookup = await exports.default.fetch(
      `${SESSIONS_URL}?pin=${session.pin}`,
    );
    expect(lookup.status).toBe(404);

    const late = await connect(session.sessionId, {
      token: session.hostToken,
    });
    await expect(late.waitForClose()).resolves.toBe(4004);

    await backdateTimers(session, {
      closed_at: Date.now() - 60 * 60 * 1000 - 1000,
    });
    await runAlarm(session);

    expect(await sessionRowCount(session)).toBe(0);
    expect(await alarmAt(session)).toBeNull();

    const ghost = await connect(session.sessionId, {
      token: session.hostToken,
    });
    await expect(ghost.waitForClose()).resolves.toBe(4004);
    expect(await sessionRowCount(session)).toBe(0);

    const stillReleased = await exports.default.fetch(
      `${SESSIONS_URL}?pin=${session.pin}`,
    );
    expect(stillReleased.status).toBe(404);
  });

  it("keeps the empty timer when a connection has no token or PIN", async () => {
    const { session, host } = await startSession();
    host.close();

    const staleSince = Date.now() - 5 * 60 * 1000;
    await backdateTimers(session, { empty_since: staleSince });

    const stranger = await connect(session.sessionId, {});
    await expect(stranger.waitForClose()).resolves.toBe(4001);

    const timers = await timersOf(session);
    expect(timers.empty_since).toBe(staleSince);
    expect(timers.closed_at).toBeNull();
    expect(await alarmAt(session)).not.toBeNull();
  });

  it("ignores presentation connections for presence and the empty close", async () => {
    const { session, host } = await startSession();
    const presenter = await connectPresentation(session);
    await presenter.next("public-state");

    host.close();
    const timers = await timersOf(session);
    expect(timers.empty_since).toEqual(expect.any(Number));

    await backdateTimers(session, {
      empty_since: Date.now() - 10 * 60 * 1000 - 1000,
    });
    await runAlarm(session);

    expect((await timersOf(session)).closed_at).toEqual(expect.any(Number));

    const refused = await connectPresentation(session);
    await expect(refused.waitForClose()).resolves.toBe(4004);
  });
});

class TestClient {
  private readonly socket: WebSocket;
  private readonly queue: TestMessage[] = [];
  private waiters: Array<{
    types: readonly string[];
    timer: ReturnType<typeof setTimeout>;
    resolve: (message: TestMessage) => void;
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

  next<T extends TestMessage["type"]>(type: T): Promise<MessageOf<T>> {
    return this.nextAny(type) as Promise<MessageOf<T>>;
  }

  nextAny(...types: TestMessage["type"][]): Promise<TestMessage> {
    const index = this.queue.findIndex((message) =>
      types.includes(message.type),
    );
    if (index !== -1) {
      const [message] = this.queue.splice(index, 1);
      return Promise.resolve(message);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((waiter) => waiter.timer !== timer);
        reject(new Error(`Timed out waiting for ${types.join(" or ")}`));
      }, 3000);
      this.waiters.push({
        types,
        timer,
        resolve,
      });
    });
  }

  pending(): string[] {
    return this.queue.map((message) => message.type);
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
    const message = JSON.parse(raw) as TestMessage;
    const index = this.waiters.findIndex((waiter) =>
      waiter.types.includes(message.type),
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
