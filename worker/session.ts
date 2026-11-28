import {
  Server,
  type Connection,
  type ConnectionContext,
  type WSMessage,
} from "partyserver";
import type {
  ClaimRejectedMessage,
  CohostState,
  ErrorCode,
  HostState,
  LobbyPlayer,
  Player,
  PlayerState,
  PlayerTicket,
  PublicState,
  Role,
  RoleState,
  ServerMessage,
  SessionState,
  SessionStatus,
  Settings,
  SpectatorState,
  Ticket,
  TicketDesk,
  TicketOption,
} from "../shared/protocol";
import { ticketStatus } from "../shared/game/rules";
import { generateTickets } from "../shared/game/ticket";
import {
  signTicketToken,
  signToken,
  verifyTicketToken,
  verifyToken,
  type TokenPayload,
} from "./auth";

type SessionRow = {
  id: string;
  pin: string;
  status: string;
  range_top: number;
  draw_mode: string;
  auto_draw: number;
  pace: string;
  max_tickets_per_player: number | null;
  false_claim_penalty_kind: string;
  false_claim_penalty_draws: number;
  cohosts_can_play: number;
  session_name: string;
};

type PlayerRow = {
  id: string;
  nickname: string;
  nickname_key: string;
  role: string;
  connected: number;
  joined_at: number;
  ticket_count: number;
};

type TicketRow = {
  id: string;
  code: string;
  rows: string;
  owner_id: string | null;
  revoked: number;
  created_at: number;
  token: string;
};

type DeskRow = {
  generated: number;
  claimed: number;
  unclaimed: number;
  revoked: number;
};

const EMPTY_DESK: TicketDesk = {
  generated: 0,
  claimed: 0,
  unclaimed: 0,
  revoked: 0,
};

const TICKET_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TICKET_CODE_LENGTH = 6;
const MAX_TICKET_BATCH = 200;

const PLAYER_SELECT =
  "SELECT p.*, (SELECT COUNT(*) FROM tickets t " +
  "WHERE t.owner_id = p.id AND t.revoked = 0) AS ticket_count " +
  "FROM players p";

const DESK_SELECT =
  "SELECT " +
  "COUNT(*) AS generated, " +
  "COALESCE(SUM(CASE WHEN owner_id IS NOT NULL AND revoked = 0 " +
  "THEN 1 ELSE 0 END), 0) AS claimed, " +
  "COALESCE(SUM(CASE WHEN owner_id IS NULL AND revoked = 0 " +
  "THEN 1 ELSE 0 END), 0) AS unclaimed, " +
  "COALESCE(SUM(CASE WHEN revoked = 1 THEN 1 ELSE 0 END), 0) AS revoked " +
  "FROM tickets";

export class SessionServer extends Server<Env> {
  static options = { hibernate: true };

  onStart(): void {
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS session (" +
        "id TEXT PRIMARY KEY, " +
        "pin TEXT NOT NULL, " +
        "status TEXT NOT NULL, " +
        "range_top INTEGER NOT NULL, " +
        "draw_mode TEXT NOT NULL, " +
        "auto_draw INTEGER NOT NULL, " +
        "pace TEXT NOT NULL, " +
        "max_tickets_per_player INTEGER, " +
        "false_claim_penalty_kind TEXT NOT NULL, " +
        "false_claim_penalty_draws INTEGER NOT NULL, " +
        "cohosts_can_play INTEGER NOT NULL, " +
        "session_name TEXT NOT NULL)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS players (" +
        "id TEXT PRIMARY KEY, " +
        "nickname TEXT NOT NULL, " +
        "nickname_key TEXT NOT NULL UNIQUE, " +
        "role TEXT NOT NULL, " +
        "connected INTEGER NOT NULL, " +
        "joined_at INTEGER NOT NULL)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS tickets (" +
        "id TEXT PRIMARY KEY, " +
        "code TEXT NOT NULL UNIQUE, " +
        "rows TEXT NOT NULL, " +
        "owner_id TEXT, " +
        "revoked INTEGER NOT NULL, " +
        "created_at INTEGER NOT NULL, " +
        "token TEXT NOT NULL)",
    );
    this.ctx.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS tickets_owner ON tickets(owner_id)",
    );
  }

  async onConnect(
    connection: Connection,
    context: ConnectionContext,
  ): Promise<void> {
    const url = new URL(context.request.url);
    const token = url.searchParams.get("token");

    if (token) {
      await this.connectWithToken(connection, url, token);
      return;
    }

    const pin = url.searchParams.get("pin");
    if (pin) {
      this.connectWithPin(connection, pin);
      return;
    }

    connection.close(4001, "invalid-token");
  }

  async onMessage(connection: Connection, message: WSMessage): Promise<void> {
    const received = parseMessage(message);
    if (!received) {
      this.sendError(connection, "invalid-message");
      return;
    }

    const playerId = connectionPlayerId(connection);

    if (received.type === "join") {
      if (playerId) {
        this.sendError(connection, "not-allowed");
        return;
      }
      await this.join(connection, received);
      return;
    }

    if (!playerId) {
      this.sendError(connection, "not-allowed");
      return;
    }

    const player = this.playerRow(playerId);
    if (!player) {
      connection.close(4003, "removed");
      return;
    }

    if (received.type === "appoint-cohost") {
      this.appointCohost(connection, player, received);
      return;
    }

    if (received.type === "remove-player") {
      this.removePlayer(connection, player, received);
      return;
    }

    if (received.type === "generate-tickets") {
      await this.generateTicketBatch(connection, player, received);
      return;
    }

    if (received.type === "revoke-ticket") {
      this.revokeTicket(connection, player, received);
      return;
    }

    if (received.type === "claim-ticket") {
      await this.claimTicket(connection, player, received);
      return;
    }

    this.sendError(connection, "invalid-message");
  }

  async onClose(connection: Connection): Promise<void> {
    const playerId = connectionPlayerId(connection);
    if (!playerId) return;

    const stillConnected = [...this.getConnections()].some(
      (other) =>
        other.id !== connection.id && connectionPlayerId(other) === playerId,
    );
    if (stillConnected) return;

    const player = this.playerRow(playerId);
    if (!player || player.connected === 0) return;

    this.ctx.storage.sql.exec(
      "UPDATE players SET connected = 0 WHERE id = ?",
      playerId,
    );
    this.broadcastState();
  }

  private async connectWithToken(
    connection: Connection,
    url: URL,
    token: string,
  ): Promise<void> {
    const secret = this.env.TOKEN_SECRET;
    const payload = secret ? await verifyToken(token, secret) : null;
    if (!payload || payload.sid !== this.name || !secret) {
      connection.close(4001, "invalid-token");
      return;
    }

    let session = this.sessionRow();

    if (payload.role === "host") {
      if (!payload.pin) {
        connection.close(4001, "invalid-token");
        return;
      }
      if (session) {
        if (session.pin !== payload.pin) {
          connection.close(4001, "invalid-token");
          return;
        }
      } else {
        this.createSession(payload);
        session = this.sessionRow();
      }
    }

    if (!session) {
      connection.close(4001, "invalid-token");
      return;
    }

    let player = this.playerRow(payload.sub);

    if (!player) {
      if (payload.role !== "host") {
        connection.close(4001, "invalid-token");
        return;
      }
      this.createPlayer(payload.sub, hostNickname(url), "host", true);
      player = this.playerRow(payload.sub);
    } else {
      this.ctx.storage.sql.exec(
        "UPDATE players SET connected = 1 WHERE id = ?",
        player.id,
      );
      player = { ...player, connected: 1 };
    }

    if (!player) {
      connection.close(4001, "invalid-token");
      return;
    }

    connection.setState({ playerId: player.id });

    const resumed = await signToken(
      {
        sid: this.name,
        role: player.role as Role,
        sub: player.id,
        iat: Date.now(),
        pin: session.pin,
      },
      secret,
    );

    const state = this.buildState(player.id);
    if (!state) {
      connection.close(4001, "invalid-token");
      return;
    }
    this.send(connection, { type: "resumed", token: resumed, state });
    this.broadcastState(connection);
  }

  private connectWithPin(connection: Connection, pin: string): void {
    const session = this.sessionRow();
    if (!session) {
      connection.close(4002, "session-not-ready");
      return;
    }
    if (session.pin !== pin) {
      connection.close(4001, "invalid-pin");
      return;
    }
  }

  private async join(
    connection: Connection,
    message: Record<string, unknown>,
  ): Promise<void> {
    const secret = this.env.TOKEN_SECRET;
    if (!secret) {
      connection.close(4001, "invalid-token");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }

    const nickname =
      typeof message.nickname === "string" ? message.nickname.trim() : "";
    if (nickname.length < 1 || nickname.length > 20) {
      this.sendError(connection, "nickname-invalid");
      return;
    }

    const nicknameKey = nickname.toLowerCase();
    if (this.playerRowByNickname(nicknameKey)) {
      this.sendError(connection, "nickname-taken");
      return;
    }

    const role: Role =
      session.status === "lobby" || session.status === "claiming"
        ? "player"
        : "spectator";

    const playerId = randomId();
    this.createPlayer(playerId, nickname, role, true);
    connection.setState({ playerId });

    const token = await signToken(
      {
        sid: this.name,
        role,
        sub: playerId,
        iat: Date.now(),
        pin: session.pin,
      },
      secret,
    );

    const state = this.buildState(playerId);
    if (!state) {
      connection.close(4002, "session-not-ready");
      return;
    }
    this.send(connection, {
      type: "joined",
      token,
      state,
    });
    this.broadcastState(connection);
  }

  private appointCohost(
    connection: Connection,
    player: PlayerRow,
    message: Record<string, unknown>,
  ): void {
    if (player.role !== "host") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const targetId = message.playerId;
    if (typeof targetId !== "string") {
      this.sendError(connection, "invalid-message");
      return;
    }

    const target = this.playerRow(targetId);
    if (!target || target.role === "host") {
      this.sendError(connection, "not-allowed");
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE players SET role = 'cohost' WHERE id = ?",
      targetId,
    );
    this.broadcastState();
  }

  private removePlayer(
    connection: Connection,
    player: PlayerRow,
    message: Record<string, unknown>,
  ): void {
    if (player.role !== "host") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const targetId = message.playerId;
    if (typeof targetId !== "string") {
      this.sendError(connection, "invalid-message");
      return;
    }
    if (targetId === player.id) {
      this.sendError(connection, "not-allowed");
      return;
    }

    const target = this.playerRow(targetId);
    if (!target) {
      this.sendError(connection, "not-allowed");
      return;
    }

    this.ctx.storage.sql.exec(
      "DELETE FROM tickets WHERE owner_id = ?",
      targetId,
    );
    this.ctx.storage.sql.exec("DELETE FROM players WHERE id = ?", targetId);

    for (const other of this.getConnections()) {
      if (connectionPlayerId(other) === targetId) {
        other.close(4003, "removed");
      }
    }

    this.broadcastState();
  }

  private async generateTicketBatch(
    connection: Connection,
    player: PlayerRow,
    message: Record<string, unknown>,
  ): Promise<void> {
    if (player.role !== "host" && player.role !== "cohost") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }

    if (session.status !== "lobby" && session.status !== "claiming") {
      this.sendError(connection, "claiming-closed");
      return;
    }

    const count = message.count;
    if (
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > MAX_TICKET_BATCH
    ) {
      this.sendError(connection, "invalid-message");
      return;
    }

    const secret = this.env.TOKEN_SECRET;
    const ids = Array.from({ length: count }, () => crypto.randomUUID());
    const tokens = await Promise.all(
      ids.map((id) => signTicketToken(this.name, id, session.pin, secret)),
    );
    const createdAt = Date.now();

    this.ctx.storage.transactionSync(() => {
      const existing = this.ticketRows();
      const generated = generateTickets(count, {
        rangeTop: session.range_top,
        existing: existing.map((row) => parseTicketRows(row.rows)),
      });
      const taken = new Set(existing.map((row) => row.code));

      for (const [index, rows] of generated.entries()) {
        this.ctx.storage.sql.exec(
          "INSERT INTO tickets " +
            "(id, code, rows, owner_id, revoked, created_at, token) " +
            "VALUES (?, ?, ?, NULL, 0, ?, ?)",
          ids[index],
          uniqueTicketCode(taken),
          JSON.stringify(rows),
          createdAt,
          tokens[index],
        );
      }
    });

    this.broadcastState();
  }

  private revokeTicket(
    connection: Connection,
    player: PlayerRow,
    message: Record<string, unknown>,
  ): void {
    if (player.role !== "host" && player.role !== "cohost") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const ticketId = message.ticketId;
    if (typeof ticketId !== "string") {
      this.sendError(connection, "invalid-message");
      return;
    }

    const ticket = this.ticketRow(ticketId);
    if (!ticket) {
      this.sendError(connection, "ticket-not-found");
      return;
    }
    if (ticket.owner_id !== null) {
      this.sendError(connection, "ticket-claimed");
      return;
    }
    if (ticket.revoked === 1) {
      this.sendError(connection, "ticket-revoked");
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE tickets SET revoked = 1 WHERE id = ?",
      ticketId,
    );
    this.broadcastState();
  }

  private async claimTicket(
    connection: Connection,
    player: PlayerRow,
    message: Record<string, unknown>,
  ): Promise<void> {
    if (player.role !== "player") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }

    if (session.status !== "lobby" && session.status !== "claiming") {
      this.claimRejected(connection, "closed", null, []);
      return;
    }

    const ticket = await this.resolveTicket(message);
    if (ticket === "invalid" || ticket === "missing") {
      this.claimRejected(connection, "not-found", null, []);
      return;
    }
    if (ticket.revoked === 1) {
      this.claimRejected(connection, "revoked", null, this.unclaimedTickets());
      return;
    }
    if (ticket.owner_id !== null) {
      const owner = this.playerRow(ticket.owner_id);
      this.claimRejected(
        connection,
        "claimed",
        owner?.nickname ?? null,
        this.unclaimedTickets(),
      );
      return;
    }

    const limit = session.max_tickets_per_player;
    if (limit !== null && this.ticketCount(player.id) >= limit) {
      this.claimRejected(connection, "limit", null, []);
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE tickets SET owner_id = ? WHERE id = ?",
      player.id,
      ticket.id,
    );
    this.broadcastState();
  }

  private async resolveTicket(
    message: Record<string, unknown>,
  ): Promise<TicketRow | "invalid" | "missing"> {
    if (typeof message.token === "string") {
      const payload = await verifyTicketToken(
        message.token,
        this.env.TOKEN_SECRET,
      );
      if (payload && payload.sid === this.name) {
        return this.ticketRow(payload.tid) ?? "missing";
      }
    }

    if (typeof message.ticketId === "string") {
      return this.ticketRow(message.ticketId) ?? "missing";
    }

    if (typeof message.code === "string") {
      const code = message.code.trim().toUpperCase();
      if (code) return this.ticketRowByCode(code) ?? "missing";
    }

    return "invalid";
  }

  private broadcastState(except?: Connection): void {
    for (const connection of this.getConnections()) {
      if (connection.id === except?.id) continue;

      const playerId = connectionPlayerId(connection);
      if (!playerId) continue;

      const state = this.buildState(playerId);
      if (!state) {
        connection.close(4003, "removed");
        continue;
      }

      this.send(connection, { type: "state", state });
    }
  }

  private buildState(playerId: string): RoleState | null {
    const session = this.sessionRow();
    const player = this.playerRow(playerId);
    if (!session || !player) return null;

    const status = session.status as SessionStatus;
    const settings = toSettings(session);

    if (player.role === "host" || player.role === "cohost") {
      const state = {
        session: this.sessionState(session, status, settings),
        desk: this.deskCounts(),
      };
      return player.role === "host"
        ? ({ role: "host", ...state } satisfies HostState)
        : ({ role: "cohost", ...state } satisfies CohostState);
    }

    if (player.role === "player") {
      return {
        role: "player",
        sessionId: session.id,
        pin: session.pin,
        status,
        settings,
        me: toPlayer(player),
        lobby: this.lobby(),
        tickets: this.playerTickets(player.id),
        drawn: [],
        currentNumber: null,
        result: null,
      } satisfies PlayerState;
    }

    return {
      role: "spectator",
      sessionId: session.id,
      public: this.publicState(session, status),
    } satisfies SpectatorState;
  }

  private sessionState(
    session: SessionRow,
    status: SessionStatus,
    settings: Settings,
  ): SessionState {
    return {
      id: session.id,
      pin: session.pin,
      status,
      settings,
      players: this.playerRows().map(toPlayer),
      tickets: this.ticketRows().map(toTicket),
      game: {
        drawn: [],
        currentNumber: null,
        startedAt: null,
        finishedAt: null,
        openClaim: null,
        result: null,
        rematchVotes: 0,
      },
    };
  }

  private publicState(session: SessionRow, status: SessionStatus): PublicState {
    return {
      pin: session.pin,
      status,
      joinedCount: this.playerRows().length,
      drawn: [],
      currentNumber: null,
      stats: {
        drawsTaken: 0,
        ticketsInPlay: 0,
        ticketsOneAway: 0,
        ticketsWithCompletedRow: 0,
      },
      result: null,
    };
  }

  private lobby(): LobbyPlayer[] {
    return this.playerRows().map((row) => ({
      id: row.id,
      nickname: row.nickname,
      role: row.role as Role,
      connected: row.connected === 1,
      ticketCount: row.ticket_count,
    }));
  }

  private createSession(payload: TokenPayload): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO session (" +
        "id, pin, status, range_top, draw_mode, auto_draw, pace, " +
        "max_tickets_per_player, false_claim_penalty_kind, " +
        "false_claim_penalty_draws, cohosts_can_play, session_name" +
        ") VALUES (?, ?, 'lobby', 90, 'game', 0, 'normal', NULL, " +
        "'sit-out', 3, 0, '')",
      payload.sid,
      payload.pin,
    );
  }

  private createPlayer(
    id: string,
    nickname: string,
    role: Role,
    connected: boolean,
  ): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO players " +
        "(id, nickname, nickname_key, role, connected, joined_at) " +
        "VALUES (?, ?, ?, ?, ?, ?)",
      id,
      nickname,
      nickname.toLowerCase(),
      role,
      connected ? 1 : 0,
      Date.now(),
    );
  }

  private sessionRow(): SessionRow | null {
    return (
      this.ctx.storage.sql
        .exec<SessionRow>("SELECT * FROM session")
        .toArray()[0] ?? null
    );
  }

  private playerRow(id: string): PlayerRow | null {
    return (
      this.ctx.storage.sql
        .exec<PlayerRow>(`${PLAYER_SELECT} WHERE p.id = ?`, id)
        .toArray()[0] ?? null
    );
  }

  private playerRowByNickname(key: string): PlayerRow | null {
    return (
      this.ctx.storage.sql
        .exec<PlayerRow>(`${PLAYER_SELECT} WHERE p.nickname_key = ?`, key)
        .toArray()[0] ?? null
    );
  }

  private playerRows(): PlayerRow[] {
    return this.ctx.storage.sql
      .exec<PlayerRow>(`${PLAYER_SELECT} ORDER BY p.joined_at, p.id`)
      .toArray();
  }

  private ticketRow(id: string): TicketRow | null {
    return (
      this.ctx.storage.sql
        .exec<TicketRow>("SELECT * FROM tickets WHERE id = ?", id)
        .toArray()[0] ?? null
    );
  }

  private ticketRowByCode(code: string): TicketRow | null {
    return (
      this.ctx.storage.sql
        .exec<TicketRow>("SELECT * FROM tickets WHERE code = ?", code)
        .toArray()[0] ?? null
    );
  }

  private ticketRows(): TicketRow[] {
    return this.ctx.storage.sql
      .exec<TicketRow>("SELECT * FROM tickets ORDER BY rowid")
      .toArray();
  }

  private unclaimedTickets(): TicketOption[] {
    return this.ctx.storage.sql
      .exec<TicketRow>(
        "SELECT * FROM tickets " +
          "WHERE owner_id IS NULL AND revoked = 0 ORDER BY rowid",
      )
      .toArray()
      .map(toTicketOption);
  }

  private playerTickets(playerId: string): PlayerTicket[] {
    return this.ctx.storage.sql
      .exec<TicketRow>(
        "SELECT * FROM tickets " +
          "WHERE owner_id = ? AND revoked = 0 ORDER BY rowid",
        playerId,
      )
      .toArray()
      .map((row) => {
        const rows = parseTicketRows(row.rows);
        return {
          id: row.id,
          code: row.code,
          rows,
          marks: [],
          status: ticketStatus(rows, []),
        };
      });
  }

  private ticketCount(playerId: string): number {
    const row = this.ctx.storage.sql
      .exec<{ count: number }>(
        "SELECT COUNT(*) AS count FROM tickets " +
          "WHERE owner_id = ? AND revoked = 0",
        playerId,
      )
      .toArray()[0];
    return row?.count ?? 0;
  }

  private deskCounts(): TicketDesk {
    const row = this.ctx.storage.sql.exec<DeskRow>(DESK_SELECT).toArray()[0];
    if (!row) return { ...EMPTY_DESK };
    return {
      generated: row.generated,
      claimed: row.claimed,
      unclaimed: row.unclaimed,
      revoked: row.revoked,
    };
  }

  private send(connection: Connection, message: ServerMessage): void {
    connection.send(JSON.stringify(message));
  }

  private sendError(
    connection: Connection,
    code: ErrorCode,
    message: string = code,
  ): void {
    this.send(connection, { type: "error", code, message });
  }

  private claimRejected(
    connection: Connection,
    reason: ClaimRejectedMessage["reason"],
    ownerNickname: string | null,
    unclaimed: TicketOption[],
  ): void {
    this.send(connection, {
      type: "claim-rejected",
      reason,
      ownerNickname,
      unclaimed,
    });
  }
}

function connectionPlayerId(connection: Connection): string | null {
  const state = connection.state as { playerId?: unknown } | null;
  return typeof state?.playerId === "string" ? state.playerId : null;
}

function parseMessage(message: WSMessage): Record<string, unknown> | null {
  if (typeof message !== "string") return null;

  try {
    const value: unknown = JSON.parse(message);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return null;
    }
    if (typeof (value as { type?: unknown }).type !== "string") return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

function toSettings(row: SessionRow): Settings {
  return {
    rangeTop: row.range_top,
    drawMode: row.draw_mode as Settings["drawMode"],
    autoDraw: row.auto_draw === 1,
    pace: row.pace as Settings["pace"],
    maxTicketsPerPlayer: row.max_tickets_per_player,
    falseClaimPenalty:
      row.false_claim_penalty_kind === "sit-out"
        ? { kind: "sit-out", draws: row.false_claim_penalty_draws }
        : { kind: "none" },
    cohostsCanPlay: row.cohosts_can_play === 1,
    sessionName: row.session_name,
  };
}

function toPlayer(row: PlayerRow): Player {
  return {
    id: row.id,
    nickname: row.nickname,
    role: row.role as Role,
    connected: row.connected === 1,
    ticketCount: row.ticket_count,
    claimLockedUntilDrawCount: null,
    joinedAt: row.joined_at,
  };
}

function toTicket(row: TicketRow): Ticket {
  return {
    id: row.id,
    code: row.code,
    rows: parseTicketRows(row.rows),
    ownerId: row.owner_id,
    revoked: row.revoked === 1,
    createdAt: row.created_at,
    token: row.token,
  };
}

function parseTicketRows(rows: string): number[][] {
  return JSON.parse(rows) as number[][];
}

function toTicketOption(row: TicketRow): TicketOption {
  return {
    id: row.id,
    code: row.code,
    rows: parseTicketRows(row.rows),
  };
}

function uniqueTicketCode(taken: Set<string>): string {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const code = randomTicketCode();
    if (taken.has(code)) continue;
    taken.add(code);
    return code;
  }
  throw new Error("Cannot allocate a unique ticket code");
}

function randomTicketCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(TICKET_CODE_LENGTH));
  return Array.from(
    bytes,
    (byte) => TICKET_CODE_ALPHABET[byte % TICKET_CODE_ALPHABET.length],
  ).join("");
}

function hostNickname(url: URL): string {
  const nickname = url.searchParams.get("nickname")?.trim();
  return nickname ? nickname.slice(0, 20) : "Host";
}

function randomId(): string {
  return crypto.randomUUID().replace(/-/g, "");
}
