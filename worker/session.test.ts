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
import { GRIDS_PER_TICKET, ticketGrids } from "../shared/game/ticket";
import { verifyToken } from "./auth";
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

function staffStateOf(state: RoleState) {
  if (state.role !== "host" && state.role !== "cohost") {
    throw new Error(`Expected host or cohost, got ${state.role}`);
  }
  return state;
}

async function addTickets(
  client: TestClient,
  playerId: string,
  count: number,
  total = count,
) {
  const state = client.next("state");
  client.send({
    type: "assign-tickets",
    playerId,
    count: total,
    add: count,
  });
  return staffStateOf((await state).state);
}

function addTicketsRejected(
  client: TestClient,
  message: { playerId: unknown; count: unknown; add?: unknown },
) {
  const error = client.next("error");
  client.send({ type: "assign-tickets", ...message });
  return error;
}

async function selectPreviousTicket(
  client: TestClient,
  previousTicketId: string,
  selected: boolean,
) {
  const state = client.next("state");
  client.send({ type: "select-previous-ticket", previousTicketId, selected });
  return playerStateOf((await state).state);
}

function previousSelectionRejected(
  client: TestClient,
  message: { previousTicketId: unknown; selected: unknown },
) {
  const error = client.next("error");
  client.send({ type: "select-previous-ticket", ...message });
  return error;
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
      tickets: count("player_tickets"),
      previousTickets: count("previous_tickets"),
      marks: count("ticket_marks"),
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

async function startGame(client: TestClient) {
  const state = client.next("state");
  client.send({ type: "start-game" });
  return staffStateOf((await state).state);
}

async function drawNumber(client: TestClient) {
  const state = client.next("state");
  client.send({ type: "draw" });
  return staffStateOf((await state).state);
}

async function resumeGame(client: TestClient) {
  const state = client.next("state");
  client.send({ type: "resume-game" });
  return staffStateOf((await state).state);
}

async function endGame(client: TestClient) {
  const state = client.next("state");
  client.send({ type: "end-game" });
  return staffStateOf((await state).state);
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
  return staffStateOf((await state).state);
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

function gridKeys(tickets: { rows: number[][] }[]): string[] {
  return tickets.flatMap((ticket) =>
    ticketGrids(ticket.rows).map((grid) => JSON.stringify(grid)),
  );
}

describe("SessionServer connection", () => {
  it("initialises the session and host player on first host connect", async () => {
    const { session, resumed } = await startSession("Chu Nha");
    const state = hostStateOf(resumed.state);

    expect(state.session.pin).toBe(session.pin);
    expect(state.session.status).toBe("lobby");
    expect(state.session.settings).toEqual({
      language: "vi",
      maxTicketsPerPlayer: null,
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
    expect(state.session.tickets).toEqual([]);
    expect(state).not.toHaveProperty("desk");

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
    expect(state.previousTickets).toEqual([]);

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
});

describe("resuming", () => {
  it("keeps the same player and tickets after reconnecting", async () => {
    const { session, host } = await startSession();
    const { client, joined } = await joinPlayer(session, "Mai");
    const player = playerStateOf(joined.state).me;
    await host.next("state");
    const assigned = await addTickets(host, player.id, 1);
    const ticket = assigned.session.tickets[0];
    await client.next("state");

    client.close();
    await host.next("state");

    const resumedClient = await connect(session.sessionId, {
      token: joined.token,
    });
    const resumed = playerStateOf((await resumedClient.next("resumed")).state);

    expect(resumed.me.id).toBe(player.id);
    expect(resumed.me.nickname).toBe("Mai");
    expect(resumed.me.connected).toBe(true);
    expect(resumed.tickets.map((entry) => entry.id)).toEqual([ticket.id]);
    expect(resumed.tickets[0].rows).toEqual(ticket.rows);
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

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec("UPDATE session SET status = 'playing'");
    });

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
    presenter.send({
      type: "assign-tickets",
      playerId: session.hostPlayerId,
      count: 1,
      add: 1,
    });
    presenter.send({
      type: "select-previous-ticket",
      previousTicketId: "missing",
      selected: true,
    });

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
          tickets: count("player_tickets"),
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

  it("publishes a win result without player ids, host or ticket ids", async () => {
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
      winnerNickname: "Mai",
      winningRow: row,
      stats: hostState.session.game.result?.stats,
    });
    expect(state.playerNames).toEqual(["Mai", "Tuan"]);
    const payload = JSON.stringify(state);
    for (const secret of [
      "Host",
      playerStateOf(maiJoined.state).me.id,
      playerStateOf(tuanJoined.state).me.id,
      maiTicket.id,
      tuanTicket.id,
    ]) {
      expect(payload).not.toContain(secret);
    }
    await tuan.next("state");
  });

  it("closing a presentation connection leaves every player connected", async () => {
    const { session, host } = await startSession();
    const { client: mai } = await joinPlayer(session, "Mai");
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
    expect(host.pending()).toEqual(["state"]);
    expect(mai.pending()).toEqual([]);
  });
});

async function twoPlayerGame() {
  const { session, host } = await startSession();
  const mai = await joinPlayer(session, "Mai");
  await host.next("state");
  const tuan = await joinPlayer(session, "Tuan");
  await host.next("state");
  await mai.client.next("state");

  const maiId = playerStateOf(mai.joined.state).me.id;
  const tuanId = playerStateOf(tuan.joined.state).me.id;
  await addTickets(host, maiId, 1);
  await mai.client.next("state");
  await tuan.client.next("state");
  const assigned = await addTickets(host, tuanId, 1);
  await mai.client.next("state");
  await tuan.client.next("state");

  const maiTicket = assigned.session.tickets.find(
    (ticket) => ticket.ownerId === maiId,
  );
  const tuanTicket = assigned.session.tickets.find(
    (ticket) => ticket.ownerId === tuanId,
  );
  if (!maiTicket || !tuanTicket) throw new Error("Missing added tickets");

  await startGame(host);
  await mai.client.next("state");
  await tuan.client.next("state");

  return {
    session,
    host,
    mai: mai.client,
    tuan: tuan.client,
    maiJoined: mai.joined,
    tuanJoined: tuan.joined,
    maiTicket,
    tuanTicket,
  };
}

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

describe("adding tickets", () => {
  it("adds fixed three-grid tickets regardless of the stored setting", async () => {
    const { session, host } = await startSession();
    const { client, joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");
    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec("UPDATE session SET grids_per_ticket = 2");
    });

    const state = await addTickets(host, maiId, 1);
    const ticket = state.session.tickets[0];
    expect(ticket.ownerId).toBe(maiId);
    expect(ticket.rows).toHaveLength(9);
    expect(ticket.rows.flat()).toHaveLength(45);
    expect(ticketGrids(ticket.rows)).toHaveLength(GRIDS_PER_TICKET);

    const playerState = playerStateOf((await client.next("state")).state);
    expect(playerState.me.ticketCount).toBe(1);
    expect(playerState.tickets).toEqual([
      {
        id: ticket.id,
        rows: ticket.rows,
        marks: [],
        status: ticketStatus(ticket.rows, []),
      },
    ]);
    expect(
      state.session.players.find((entry) => entry.id === maiId)?.ticketCount,
    ).toBe(1);
  });

  it("adds tickets to an existing player, preserving earlier ticket ids and marks", async () => {
    const { session, host } = await startSession();
    const { client, joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");

    const assigned = await addTickets(host, maiId, 3);
    const original = assigned.session.tickets.map((ticket) => ticket.id);
    expect(assigned.session.tickets).toHaveLength(3);
    expect(
      assigned.session.tickets.every((ticket) => ticket.rows.length === 9),
    ).toBe(true);
    await client.next("state");

    await startGame(host);
    await client.next("state");

    const first = assigned.session.tickets[0];
    const marked = await markNumber(client, first.id, first.rows[0][0]);
    expect(
      marked.tickets.find((ticket) => ticket.id === first.id)?.marks,
    ).toEqual([first.rows[0][0]]);
    await host.next("state");

    const added = await addTickets(host, maiId, 2, 5);
    expect(added.session.tickets).toHaveLength(5);
    expect(
      added.session.tickets.slice(0, 3).map((ticket) => ticket.id),
    ).toEqual(original);
    const afterAdd = playerStateOf((await client.next("state")).state);
    expect(afterAdd.tickets).toHaveLength(5);
    expect(afterAdd.tickets.slice(0, 3).map((ticket) => ticket.id)).toEqual(
      original,
    );
    expect(afterAdd.tickets[0].marks).toEqual([first.rows[0][0]]);
    const marks = await runInDurableObject(
      sessionStub(session),
      (_instance, state) =>
        state.storage.sql
          .exec<{ count: number }>("SELECT COUNT(*) AS count FROM ticket_marks")
          .toArray()[0]?.count ?? 0,
    );
    expect(marks).toBe(1);
  });

  it("adds upward from a legacy absolute count without add", async () => {
    const { session, host } = await startSession();
    const { client, joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");

    const initial = await addTickets(host, maiId, 1);
    const originalId = initial.session.tickets[0].id;
    await client.next("state");

    const state = host.next("state");
    host.send({ type: "assign-tickets", playerId: maiId, count: 3 });
    const legacy = staffStateOf((await state).state);
    expect(legacy.session.tickets).toHaveLength(3);
    expect(legacy.session.tickets[0].id).toBe(originalId);
  });

  it("rejects a legacy absolute count below the current ticket count", async () => {
    const { session, host } = await startSession();
    const { joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");

    await addTickets(host, maiId, 3);
    await expect(
      addTicketsRejected(host, { playerId: maiId, count: 2 }),
    ).resolves.toMatchObject({ code: "invalid-message" });
    await expect(tableCounts(session)).resolves.toMatchObject({ tickets: 3 });
  });

  it("keeps fresh grids unique across active tickets", async () => {
    const { session, host } = await startSession();
    const mai = await joinPlayer(session, "Mai");
    await host.next("state");
    const tuan = await joinPlayer(session, "Tuan");
    await host.next("state");
    const maiId = playerStateOf(mai.joined.state).me.id;
    const tuanId = playerStateOf(tuan.joined.state).me.id;
    await addTickets(host, maiId, 10);
    const state = await addTickets(host, tuanId, 10);
    const keys = gridKeys(state.session.tickets);
    expect(keys).toHaveLength(20 * GRIDS_PER_TICKET);
    expect(new Set(keys).size).toBe(20 * GRIDS_PER_TICKET);
  });

  it("rejects invalid counts, targets and closed games", async () => {
    const { session, host } = await startSession();
    const { joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");

    for (const count of [0, 201, 1.5, "2"]) {
      await expect(
        addTicketsRejected(host, { playerId: maiId, count, add: count }),
      ).resolves.toMatchObject({ code: "invalid-message" });
    }
    await expect(
      addTicketsRejected(host, { playerId: 5, count: 1, add: 1 }),
    ).resolves.toMatchObject({ code: "invalid-message" });
    await expect(
      addTicketsRejected(host, { playerId: "missing", count: 1, add: 1 }),
    ).resolves.toMatchObject({ code: "not-allowed" });
    await expect(
      addTicketsRejected(host, {
        playerId: session.hostPlayerId,
        count: 1,
        add: 1,
      }),
    ).resolves.toMatchObject({ code: "not-allowed" });

    await updateSettings(host, { maxTicketsPerPlayer: 2 });
    await expect(
      addTicketsRejected(host, { playerId: maiId, count: 3, add: 3 }),
    ).resolves.toMatchObject({ code: "invalid-message" });
    const capped = await addTickets(host, maiId, 2);
    expect(capped.session.tickets).toHaveLength(2);
    await expect(
      addTicketsRejected(host, { playerId: maiId, count: 1, add: 1 }),
    ).resolves.toMatchObject({ code: "invalid-message" });

    await startGame(host);
    await endGame(host);
    await expect(
      addTicketsRejected(host, { playerId: maiId, count: 1, add: 1 }),
    ).resolves.toMatchObject({ code: "not-allowed" });
  });

  it("allows adding in lobby, claiming, playing and paused", async () => {
    const { session, host } = await startSession();
    const { client, joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");

    await addTickets(host, maiId, 1);
    await client.next("state");

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec("UPDATE session SET status = 'claiming'");
    });
    const claiming = await addTickets(host, maiId, 1, 2);
    expect(claiming.session.tickets).toHaveLength(2);
    await client.next("state");

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec("UPDATE session SET status = 'lobby'");
    });
    await startGame(host);
    await client.next("state");

    const playing = await addTickets(host, maiId, 1, 3);
    expect(playing.session.tickets).toHaveLength(3);
    await client.next("state");

    const paused = host.next("state");
    host.send({ type: "pause" });
    await paused;
    await client.next("state");
    await addTickets(host, maiId, 1, 4);
    const player = playerStateOf((await client.next("state")).state);
    expect(player.tickets).toHaveLength(4);
  });

  it("lets a co-host add but refuses a player", async () => {
    const { session, host } = await startSession();
    const mai = await joinPlayer(session, "Mai");
    await host.next("state");
    const tuan = await joinPlayer(session, "Tuan");
    await host.next("state");
    await mai.client.next("state");
    const maiId = playerStateOf(mai.joined.state).me.id;
    const tuanId = playerStateOf(tuan.joined.state).me.id;

    await expect(
      addTicketsRejected(mai.client, { playerId: tuanId, count: 1, add: 1 }),
    ).resolves.toMatchObject({ code: "not-allowed" });

    host.send({ type: "appoint-cohost", playerId: maiId });
    await host.next("state");
    await mai.client.next("state");
    await tuan.client.next("state");
    const state = await addTickets(mai.client, tuanId, 1);
    expect(state.session.tickets).toHaveLength(1);
    await tuan.client.next("state");
  });
});

describe("previous tickets", () => {
  it("snapshots active tickets whole on rematch and clears game state", async () => {
    const { session, host, mai, tuan, maiJoined, maiTicket, tuanTicket } =
      await twoPlayerGame();
    await endGame(host);
    await mai.next("state");
    await tuan.next("state");

    const state = await rematch(host);
    expect(state.session.status).toBe("lobby");
    expect(state.session.tickets).toEqual([]);
    expect(state.session.game.result).toBeNull();
    await expect(tableCounts(session)).resolves.toEqual({
      tickets: 0,
      previousTickets: 2,
      marks: 0,
      locks: 0,
      votes: 0,
      games: 0,
      results: 0,
    });

    const maiState = playerStateOf((await mai.next("state")).state);
    expect(maiState.previousTickets).toEqual([
      {
        id: maiTicket.id,
        rows: maiTicket.rows,
        selected: false,
        used: false,
      },
    ]);
    const tuanState = playerStateOf((await tuan.next("state")).state);
    expect(tuanState.previousTickets).toEqual([
      {
        id: tuanTicket.id,
        rows: tuanTicket.rows,
        selected: false,
        used: false,
      },
    ]);
    expect(playerStateOf(maiJoined.state).me.id).toBeTruthy();
  });

  it("lets only the owner toggle an unused previous ticket in the lobby", async () => {
    const { host, mai, tuan, maiTicket } = await twoPlayerGame();
    await endGame(host);
    await mai.next("state");
    await tuan.next("state");
    await rematch(host);
    await mai.next("state");
    await tuan.next("state");

    const selected = await selectPreviousTicket(mai, maiTicket.id, true);
    expect(selected.previousTickets).toEqual([
      {
        id: maiTicket.id,
        rows: maiTicket.rows,
        selected: true,
        used: false,
      },
    ]);
    await host.next("state");
    await tuan.next("state");

    const deselected = await selectPreviousTicket(mai, maiTicket.id, false);
    expect(deselected.previousTickets).toEqual([
      {
        id: maiTicket.id,
        rows: maiTicket.rows,
        selected: false,
        used: false,
      },
    ]);
    await host.next("state");
    await tuan.next("state");

    await expect(
      previousSelectionRejected(tuan, {
        previousTicketId: maiTicket.id,
        selected: true,
      }),
    ).resolves.toMatchObject({ code: "ticket-not-found" });
    await expect(
      previousSelectionRejected(host, {
        previousTicketId: maiTicket.id,
        selected: true,
      }),
    ).resolves.toMatchObject({ code: "not-allowed" });
    await expect(
      previousSelectionRejected(mai, {
        previousTicketId: maiTicket.id,
        selected: "yes",
      }),
    ).resolves.toMatchObject({ code: "invalid-message" });
  });

  it("uses selected previous tickets first and keeps their stored rows", async () => {
    const { host, mai, maiJoined, maiTicket, tuan } = await twoPlayerGame();
    await endGame(host);
    await mai.next("state");
    await tuan.next("state");
    await rematch(host);
    await mai.next("state");
    await tuan.next("state");

    await selectPreviousTicket(mai, maiTicket.id, true);
    await host.next("state");
    await tuan.next("state");

    const maiId = playerStateOf(maiJoined.state).me.id;
    const state = await addTickets(host, maiId, 2);
    const assigned = state.session.tickets.filter(
      (ticket) => ticket.ownerId === maiId,
    );
    expect(assigned).toHaveLength(2);
    expect(assigned[0].id).toBe(maiTicket.id);
    expect(assigned[0].rows).toEqual(maiTicket.rows);
    expect(assigned[0].rows).toHaveLength(9);
    expect(assigned[1].id).not.toBe(maiTicket.id);
    expect(assigned[1].rows).toHaveLength(9);
    expect(assigned[1].rows.flat()).toHaveLength(45);
    const playerState = playerStateOf((await mai.next("state")).state);
    await tuan.next("state");
    expect(playerState.previousTickets[0].used).toBe(true);
    await expect(
      previousSelectionRejected(mai, {
        previousTicketId: maiTicket.id,
        selected: false,
      }),
    ).resolves.toMatchObject({ code: "not-allowed" });
  });

  it("avoids reserved previous grids when generating fresh tickets in lobby", async () => {
    const { host, mai, tuan, maiJoined, maiTicket, tuanTicket } =
      await twoPlayerGame();
    await endGame(host);
    await mai.next("state");
    await tuan.next("state");
    await rematch(host);
    await mai.next("state");
    await tuan.next("state");

    const reserved = new Set([
      ...gridKeys([maiTicket]),
      ...gridKeys([tuanTicket]),
    ]);
    const maiId = playerStateOf(maiJoined.state).me.id;
    const state = await addTickets(host, maiId, 5);
    const fresh = state.session.tickets.filter(
      (ticket) => ticket.ownerId === maiId,
    );
    expect(fresh).toHaveLength(5);
    for (const key of gridKeys(fresh)) {
      expect(reserved.has(key)).toBe(false);
    }
  });

  it("does not swap existing tickets when a previous ticket is selected", async () => {
    const { host, mai, maiJoined, maiTicket, tuan } = await twoPlayerGame();
    await endGame(host);
    await mai.next("state");
    await tuan.next("state");
    await rematch(host);
    await mai.next("state");
    await tuan.next("state");

    const maiId = playerStateOf(maiJoined.state).me.id;
    const state = await addTickets(host, maiId, 1);
    const fresh = state.session.tickets.find(
      (ticket) => ticket.ownerId === maiId,
    );
    expect(fresh?.id).not.toBe(maiTicket.id);
    await mai.next("state");
    await tuan.next("state");

    const selected = await selectPreviousTicket(mai, maiTicket.id, true);
    expect(selected.tickets.map((ticket) => ticket.id)).toEqual([fresh?.id]);
    expect(selected.previousTickets[0].used).toBe(false);
  });

  it("deletes previous tickets on start and keeps used previous tickets active", async () => {
    const { session, host, mai, tuan, maiJoined, maiTicket } =
      await twoPlayerGame();
    await endGame(host);
    await mai.next("state");
    await tuan.next("state");
    await rematch(host);
    await mai.next("state");
    await tuan.next("state");

    const maiId = playerStateOf(maiJoined.state).me.id;
    await selectPreviousTicket(mai, maiTicket.id, true);
    await host.next("state");
    await tuan.next("state");
    await addTickets(host, maiId, 1);
    await mai.next("state");
    await tuan.next("state");

    await startGame(host);
    const afterStart = playerStateOf((await mai.next("state")).state);
    expect(afterStart.tickets.map((ticket) => ticket.id)).toEqual([
      maiTicket.id,
    ]);
    await tuan.next("state");
    await expect(tableCounts(session)).resolves.toMatchObject({
      previousTickets: 0,
      tickets: 1,
    });

    await expect(
      previousSelectionRejected(mai, {
        previousTicketId: maiTicket.id,
        selected: false,
      }),
    ).resolves.toMatchObject({ code: "not-allowed" });
  });

  it("deletes a removed player's previous tickets", async () => {
    const { session, host, mai, tuan, maiJoined } = await twoPlayerGame();
    await endGame(host);
    await mai.next("state");
    await tuan.next("state");
    await rematch(host);
    await mai.next("state");
    await tuan.next("state");

    const maiId = playerStateOf(maiJoined.state).me.id;
    const state = host.next("state");
    host.send({ type: "remove-player", playerId: maiId });
    await state;
    await expect(tableCounts(session)).resolves.toMatchObject({
      previousTickets: 1,
      tickets: 0,
    });
    expect(await previousTicketCount(session, maiId)).toBe(0);
  });
});

async function previousTicketCount(
  session: Session,
  playerId: string,
): Promise<number> {
  return runInDurableObject(
    sessionStub(session),
    (_instance, state) =>
      state.storage.sql
        .exec<{ count: number }>(
          "SELECT COUNT(*) AS count FROM previous_tickets WHERE owner_id = ?",
          playerId,
        )
        .one().count,
  );
}

describe("game loop", () => {
  it("refuses start-game from a player", async () => {
    const { session, host } = await startSession();
    const { client } = await joinPlayer(session, "Mai");
    await host.next("state");

    client.send({ type: "start-game" });
    await expect(client.next("error")).resolves.toMatchObject({
      code: "not-allowed",
    });

    const state = await updateSettings(host, { sessionName: "Still lobby" });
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
    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE game SET drawn = ? WHERE id = 1",
        JSON.stringify(drawn),
      );
    });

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
    expect(staffStateOf((await paused).state).session.status).toBe("paused");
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
    expect(staffStateOf((await resumed).state).session.status).toBe("playing");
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
    const { session, host, mai, tuan, maiJoined, maiTicket, tuanTicket } =
      await twoPlayerGame();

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
    const mai = await joinPlayer(session, "Mai");
    await host.next("state");
    const assigned = await addTickets(
      host,
      playerStateOf(mai.joined.state).me.id,
      1,
    );
    const ticket = assigned.session.tickets[0];
    await mai.client.next("state");
    await startGame(host);
    await mai.client.next("state");

    const number = ticket.rows[0][0];
    const marked = mai.client.next("state");
    mai.client.send({ type: "mark", ticketId: ticket.id, number });
    await host.next("state");
    expect(playerStateOf((await marked).state).tickets[0].marks).toEqual([
      number,
    ]);

    const unmarked = mai.client.next("state");
    mai.client.send({ type: "unmark", ticketId: ticket.id, number });
    await host.next("state");
    expect(playerStateOf((await unmarked).state).tickets[0].marks).toEqual([]);
  });

  it("refuses marks on a foreign ticket, a missing number, a non-player and a non-integer", async () => {
    const { host, mai, maiTicket, tuanTicket } = await twoPlayerGame();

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
    const { client, joined } = await joinPlayer(session, "Mai");
    const playerId = playerStateOf(joined.state).me.id;
    await host.next("state");
    const assigned = await addTickets(host, playerId, 1);
    const ticket = assigned.session.tickets[0];
    await client.next("state");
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
      sessionStub(session),
      (_instance, state) =>
        state.storage.sql
          .exec<{ count: number }>("SELECT COUNT(*) AS count FROM ticket_marks")
          .toArray()[0]?.count ?? 0,
    );
    expect(marks).toBe(0);
  });
});

describe("Kinh and results", () => {
  it("ends the game with a win and private results", async () => {
    const { session, host, mai, tuan, maiJoined, maiTicket } =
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
      winnerNickname: "Mai",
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
    expect(maiState.result).toEqual({
      won: true,
      winnerNickname: "Mai",
      winningRow: row,
    });
    expect(maiState.me.claimLockedUntilDrawCount).toBeNull();

    const tuanState = playerStateOf((await tuanResult).state);
    expect(tuanState.result).toEqual({
      won: false,
      winnerNickname: "Mai",
      winningRow: null,
    });

    const presenter = await connectPresentation(session);
    const publicResult = (await presenter.next("public-state")).state.result;
    expect(publicResult).toEqual({
      outcome: "win",
      winnerNickname: "Mai",
      winningRow: row,
      stats: hostState.session.game.result?.stats,
    });
    expect(Object.keys(publicResult ?? {}).sort()).toEqual([
      "outcome",
      "stats",
      "winnerNickname",
      "winningRow",
    ]);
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
    expect(maiState.result).toEqual({
      won: true,
      winnerNickname: "Mai",
      winningRow: row,
    });
    expect(maiState.me.claimLockedUntilDrawCount).toBeNull();
    expect(playerStateOf((await tuanResult).state).result).toEqual({
      won: false,
      winnerNickname: "Mai",
      winningRow: null,
    });
  });

  it("leaves no lock when the false-claim penalty is off", async () => {
    const { session, host, mai, tuan, maiTicket } = await twoPlayerGame();

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE session SET false_claim_penalty_kind = 'none'",
      );
    });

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
      sessionStub(session),
      (_instance, state) =>
        state.storage.sql
          .exec<{ count: number }>("SELECT COUNT(*) AS count FROM claim_locks")
          .toArray()[0]?.count ?? 0,
    );
    expect(locks).toBe(0);
  });

  it("validates Kinh row indexes against the ticket's actual rows", async () => {
    const { host, mai, tuan, maiTicket } = await twoPlayerGame();
    expect(maiTicket.rows).toHaveLength(9);
    for (const number of maiTicket.rows[3]) {
      await physicalDraw(host, number);
      await mai.next("state");
      await tuan.next("state");
    }
    const hostResult = host.next("state");
    const maiResult = mai.next("state");
    const tuanResult = tuan.next("state");
    mai.send({ type: "kinh", ticketId: maiTicket.id, rowIndex: 3 });
    const hostState = hostStateOf((await hostResult).state);
    expect(hostState.session.game.result).toMatchObject({
      outcome: "win",
      winningRow: maiTicket.rows[3],
    });
    await maiResult;
    await tuanResult;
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

    for (const rowIndex of [-1, 9]) {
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
      winnerNickname: null,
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
      winnerNickname: null,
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
    expect(maiResumed.result).toEqual({
      won: false,
      winnerNickname: null,
      winningRow: null,
    });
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
      winnerNickname: null,
      winningTicketId: null,
      winningRow: null,
    });
  });

  it("lists player nicknames but keeps ids, host and ticket ids out of the public payload", async () => {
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
      maiTicket.id,
      tuanTicket.id,
    ]) {
      expect(payload).not.toContain(secret);
    }
    expect(state.result).toEqual({
      outcome: "win",
      winnerNickname: "Mai",
      winningRow: row,
      stats: result?.stats,
    });
  });

  it("falls back to the live player nickname for a legacy result without a snapshot", async () => {
    const { session, host, mai, tuan, maiJoined, maiTicket } =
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
    await hostResult;
    await maiResult;
    await tuanResult;

    await runInDurableObject(sessionStub(session), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE game_results SET winner_nickname = NULL WHERE id = 1",
      );
    });

    const presenter = await connectPresentation(session);
    const publicResult = (await presenter.next("public-state")).state.result;
    expect(publicResult?.winnerNickname).toBe("Mai");

    const hostBack = await connect(session.sessionId, {
      token: session.hostToken,
    });
    const hostResumed = hostStateOf((await hostBack.next("resumed")).state);
    expect(hostResumed.session.game.result?.winnerNickname).toBe("Mai");

    const removal = host.next("state");
    host.send({ type: "remove-player", playerId: maiId });
    await removal;

    const presenterAfter = await connectPresentation(session);
    const resultAfter = (await presenterAfter.next("public-state")).state
      .result;
    expect(resultAfter?.winnerNickname).toBeNull();
    expect(resultAfter?.outcome).toBe("win");
  });
});

describe("settings", () => {
  it("updates every setting and keeps them after a reconnect", async () => {
    const { session, host } = await startSession();
    const settings: Settings = {
      language: "en",
      maxTicketsPerPlayer: 4,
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
    const { session, host } = await startSession();
    const invalid: unknown[] = [
      { language: "fr" },
      { language: "EN" },
      { language: 1 },
      { maxTicketsPerPlayer: 0 },
      { maxTicketsPerPlayer: 201 },
      { maxTicketsPerPlayer: 1.5 },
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
        ticketsPerSet: 2,
        gridsPerTicket: 2,
        sessionName: "  Mixed  ",
      },
    });
    const updated = hostStateOf((await state).state);
    expect(updated.session.settings.sessionName).toBe("Mixed");
    expect(updated.session.settings).not.toHaveProperty("rangeTop");
    expect(updated.session.settings).not.toHaveProperty("gridsPerTicket");
    expect(host.pending()).not.toContain("error");

    await expect(
      settingsRejected(host, { gridsPerTicket: 2 }),
    ).resolves.toMatchObject({ code: "invalid-message" });
  });

  it("locks max tickets outside the lobby and unlocks after rematch", async () => {
    const { host, mai, tuan } = await twoPlayerGame();
    void mai;
    void tuan;

    await expect(
      settingsRejected(host, { maxTicketsPerPlayer: 5 }),
    ).resolves.toMatchObject({ code: "not-allowed" });
    await expect(
      settingsRejected(host, { gridsPerTicket: 2 }),
    ).resolves.toMatchObject({ code: "invalid-message" });
    await expect(
      settingsRejected(host, {
        maxTicketsPerPlayer: 5,
        sessionName: "Mixed",
      }),
    ).resolves.toMatchObject({ code: "not-allowed" });

    const updated = await updateSettings(host, {
      sessionName: "Editable",
      language: "en",
    });
    expect(updated.session.settings.sessionName).toBe("Editable");
    expect(updated.session.settings.maxTicketsPerPlayer).toBeNull();

    await endGame(host);
    await rematch(host);
    const unlocked = await updateSettings(host, {
      maxTicketsPerPlayer: 3,
    });
    expect(unlocked.session.settings.maxTicketsPerPlayer).toBe(3);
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

  it("creates new-model ticket tables without legacy tickets or marks tables", async () => {
    const { session } = await startSession();

    const tables = await runInDurableObject(
      sessionStub(session),
      (_instance, state) =>
        state.storage.sql
          .exec<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table'",
          )
          .toArray()
          .map((row) => row.name),
    );

    expect(tables).toContain("player_tickets");
    expect(tables).toContain("ticket_marks");
    expect(tables).not.toContain("tickets");
    expect(tables).not.toContain("marks");
  });

  it("migrates legacy ticket rows, marks and grids_per_ticket without touching legacy data", async () => {
    const { session, host } = await startSession();
    const gridA = [
      [1, 12, 23, 34, 45],
      [2, 13, 24, 35, 46],
      [3, 14, 25, 36, 47],
    ];
    const gridB = [
      [4, 15, 26, 37, 48],
      [5, 16, 27, 38, 49],
      [6, 17, 28, 39, 50],
    ];
    const gridC = [
      [7, 18, 29, 40, 51],
      [8, 19, 30, 41, 52],
      [9, 20, 31, 42, 53],
    ];

    await runInDurableObject(sessionStub(session), (instance, state) => {
      state.storage.sql.exec("DROP TABLE player_tickets");
      state.storage.sql.exec("DROP TABLE ticket_marks");
      state.storage.sql.exec("DROP TABLE previous_tickets");
      state.storage.sql.exec(
        "ALTER TABLE session RENAME COLUMN grids_per_ticket TO tickets_per_set",
      );
      state.storage.sql.exec(
        "UPDATE session SET tickets_per_set = 2 WHERE id = ?",
        session.sessionId,
      );
      state.storage.sql.exec(
        "CREATE TABLE tickets (" +
          "id TEXT PRIMARY KEY, " +
          "set_id TEXT NOT NULL DEFAULT '', " +
          "code TEXT NOT NULL UNIQUE, " +
          "rows TEXT NOT NULL, " +
          "owner_id TEXT, " +
          "revoked INTEGER NOT NULL, " +
          "created_at INTEGER NOT NULL, " +
          "token TEXT NOT NULL)",
      );
      const insert = (
        id: string,
        setId: string,
        rows: number[][],
        owner: string | null,
        revoked: number,
        code: string,
      ) => {
        state.storage.sql.exec(
          "INSERT INTO tickets " +
            "(id, set_id, code, rows, owner_id, revoked, created_at, token) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          id,
          setId,
          code,
          JSON.stringify(rows),
          owner,
          revoked,
          1000,
          "token",
        );
      };
      insert("keep", "keep", gridA, "owner-1", 0, "AAAAAA");
      insert("member", "keep", gridB, "owner-1", 0, "BBBBBB");
      insert("revoked", "revoked", gridC, null, 1, "CCCCCC");
      insert("unowned", "unowned", gridC, null, 0, "DDDDDD");
      state.storage.sql.exec(
        "CREATE TABLE marks (" +
          "ticket_id TEXT NOT NULL, " +
          "number INTEGER NOT NULL, " +
          "PRIMARY KEY (ticket_id, number))",
      );
      state.storage.sql.exec(
        "INSERT INTO marks (ticket_id, number) VALUES ('member', 4)",
      );
      state.storage.sql.exec(
        "INSERT INTO marks (ticket_id, number) VALUES ('revoked', 7)",
      );
      instance.onStart();

      const sessionColumns = state.storage.sql
        .exec<{ name: string }>("PRAGMA table_info(session)")
        .toArray()
        .map((column) => column.name);
      expect(sessionColumns).toContain("grids_per_ticket");
      expect(sessionColumns).toContain("tickets_per_set");
      const sessionValues = state.storage.sql
        .exec<{ grids_per_ticket: number; tickets_per_set: number }>(
          "SELECT grids_per_ticket, tickets_per_set FROM session",
        )
        .one();
      expect(sessionValues.grids_per_ticket).toBe(2);
      expect(sessionValues.tickets_per_set).toBe(2);

      const legacyRows = state.storage.sql
        .exec<{
          id: string;
          set_id: string;
          code: string;
          rows: string;
          owner_id: string | null;
          revoked: number;
          created_at: number;
          token: string;
        }>(
          "SELECT id, set_id, code, rows, owner_id, revoked, created_at, token " +
            "FROM tickets ORDER BY rowid",
        )
        .toArray();
      expect(legacyRows.map((row) => row.id)).toEqual([
        "keep",
        "member",
        "revoked",
        "unowned",
      ]);
      expect(legacyRows[0].rows).toBe(JSON.stringify(gridA));
      expect(legacyRows[1].rows).toBe(JSON.stringify(gridB));
      const legacyMarks = state.storage.sql
        .exec<{ ticket_id: string; number: number }>(
          "SELECT ticket_id, number FROM marks ORDER BY ticket_id, number",
        )
        .toArray();
      expect(legacyMarks).toEqual([
        { ticket_id: "member", number: 4 },
        { ticket_id: "revoked", number: 7 },
      ]);

      const migratedTickets = state.storage.sql
        .exec<{
          id: string;
          owner_id: string;
          rows: string;
          created_at: number;
        }>(
          "SELECT id, owner_id, rows, created_at FROM player_tickets " +
            "ORDER BY rowid",
        )
        .toArray();
      expect(migratedTickets).toEqual([
        {
          id: "keep",
          owner_id: "owner-1",
          rows: JSON.stringify([...gridA, ...gridB]),
          created_at: 1000,
        },
      ]);
      const migratedMarks = state.storage.sql
        .exec<{ ticket_id: string; number: number }>(
          "SELECT ticket_id, number FROM ticket_marks ORDER BY number",
        )
        .toArray();
      expect(migratedMarks).toEqual([{ ticket_id: "keep", number: 4 }]);

      state.storage.sql.exec(
        "INSERT INTO player_tickets (id, rows, owner_id, created_at) " +
          "VALUES ('new-ticket', ?, 'owner-1', 2000)",
        JSON.stringify(gridC),
      );
      state.storage.sql.exec(
        "INSERT INTO ticket_marks (ticket_id, number) VALUES ('new-ticket', 9)",
      );
      state.storage.sql.exec("DELETE FROM player_tickets WHERE id = 'keep'");
      state.storage.sql.exec(
        "DELETE FROM ticket_marks WHERE ticket_id = 'keep'",
      );
      instance.onStart();
      instance.onStart();

      const stableTickets = state.storage.sql
        .exec<{ id: string; rows: string }>(
          "SELECT id, rows FROM player_tickets ORDER BY rowid",
        )
        .toArray();
      expect(stableTickets).toEqual([
        { id: "new-ticket", rows: JSON.stringify(gridC) },
      ]);
      const stableMarks = state.storage.sql
        .exec<{ ticket_id: string; number: number }>(
          "SELECT ticket_id, number FROM ticket_marks ORDER BY number",
        )
        .toArray();
      expect(stableMarks).toEqual([{ ticket_id: "new-ticket", number: 9 }]);
      expect(
        state.storage.sql
          .exec<{ count: number }>("SELECT COUNT(*) AS count FROM tickets")
          .one().count,
      ).toBe(4);
      expect(
        state.storage.sql
          .exec<{ count: number }>("SELECT COUNT(*) AS count FROM marks")
          .one().count,
      ).toBe(2);
    });

    const state = await updateSettings(host, { sessionName: "Migrated" });
    expect(state.session.settings).not.toHaveProperty("gridsPerTicket");
  });

  it("migrates legacy ticket rows when the legacy marks table is absent", async () => {
    const { session } = await startSession();
    const grid = [
      [1, 12, 23, 34, 45],
      [2, 13, 24, 35, 46],
      [3, 14, 25, 36, 47],
    ];

    await runInDurableObject(sessionStub(session), (instance, state) => {
      state.storage.sql.exec("DROP TABLE player_tickets");
      state.storage.sql.exec("DROP TABLE ticket_marks");
      state.storage.sql.exec(
        "ALTER TABLE session RENAME COLUMN grids_per_ticket TO tickets_per_set",
      );
      state.storage.sql.exec(
        "CREATE TABLE tickets (" +
          "id TEXT PRIMARY KEY, " +
          "set_id TEXT NOT NULL DEFAULT '', " +
          "code TEXT NOT NULL UNIQUE, " +
          "rows TEXT NOT NULL, " +
          "owner_id TEXT, " +
          "revoked INTEGER NOT NULL, " +
          "created_at INTEGER NOT NULL, " +
          "token TEXT NOT NULL)",
      );
      state.storage.sql.exec(
        "INSERT INTO tickets " +
          "(id, set_id, code, rows, owner_id, revoked, created_at, token) " +
          "VALUES ('only', 'only', 'AAAAAA', ?, 'owner-1', 0, 1000, 'token')",
        JSON.stringify(grid),
      );
      instance.onStart();

      const rows = state.storage.sql
        .exec<{ id: string; rows: string }>(
          "SELECT id, rows FROM player_tickets ORDER BY rowid",
        )
        .toArray();
      expect(rows).toEqual([{ id: "only", rows: JSON.stringify(grid) }]);
      expect(
        state.storage.sql
          .exec<{ count: number }>("SELECT COUNT(*) AS count FROM ticket_marks")
          .one().count,
      ).toBe(0);
    });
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
      previousTickets: 2,
      marks: 0,
      locks: 0,
      votes: 0,
      games: 0,
      results: 0,
    });

    const maiState = playerStateOf((await mai.next("state")).state);
    expect(maiState.status).toBe("lobby");
    expect(maiState.tickets).toEqual([]);
    expect(maiState.previousTickets.map((ticket) => ticket.id)).toEqual([
      maiTicket.id,
    ]);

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
    expect(staffStateOf((await ended).state).session.status).toBe("finished");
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
      previousTickets: 2,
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
    const { client: mai, joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");
    const assigned = await addTickets(host, maiId, 1);
    await mai.next("state");

    await startGame(host);
    await mai.next("state");
    const drawn = await drawNumber(host);
    const number = drawn.session.game.drawn[0];
    await mai.next("state");

    const ticket = assigned.session.tickets[0];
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
    const paused = staffStateOf((await mai.next("state")).state);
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
    const { client: mai, joined } = await joinPlayer(session, "Mai");
    const maiId = playerStateOf(joined.state).me.id;
    await host.next("state");
    const claimed = await addTickets(host, maiId, 1);
    await mai.next("state");

    await startGame(host);
    await mai.next("state");
    const drawn = await drawNumber(host);
    await mai.next("state");

    const ticket = claimed.session.tickets[0];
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
