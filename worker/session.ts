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
  Game,
  GameResult,
  HostState,
  OwnResult,
  Player,
  PlayerState,
  PlayerTicket,
  PresentationMessage,
  PublicState,
  Role,
  RoleState,
  ServerMessage,
  SessionState,
  SessionStatus,
  Settings,
  Ticket,
  TicketDesk,
  TicketOption,
} from "../shared/protocol";
import {
  drawNext,
  drawPool,
  gameStats,
  ticketStatus,
  verifyClaim,
  type GameStats,
} from "../shared/game/rules";
import { generateTickets, RANGE_MAX, TICKET_ROWS } from "../shared/game/ticket";
import {
  signTicketToken,
  signToken,
  verifyTicketToken,
  verifyToken,
  type TokenPayload,
} from "./auth";
import { REGISTRY_INSTANCE_NAME } from "./registry";

type SessionRow = {
  id: string;
  pin: string;
  status: string;
  max_tickets_per_player: number | null;
  tickets_per_set: number;
  false_claim_penalty_kind: string;
  false_claim_penalty_draws: number;
  cohosts_can_play: number;
  manual_reveal: number;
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
  claim_locked_until: number | null;
};

type TicketRow = {
  id: string;
  set_id: string;
  code: string;
  rows: string;
  owner_id: string | null;
  revoked: number;
  created_at: number;
  token: string;
  display_code?: string;
};

type DeskRow = {
  generated: number;
  claimed: number;
  unclaimed: number;
  revoked: number;
};

type GameRow = {
  drawn: string;
  current_number: number | null;
  revealed: number;
  reveal_at: number | null;
  started_at: number | null;
  finished_at: number | null;
};

type GameResultRow = {
  outcome: string;
  winner_player_id: string | null;
  winning_ticket_id: string | null;
  winning_row: string | null;
  stats: string;
  finished_at: number;
};

type TimerRow = {
  host_lost_at: number | null;
  offered_player_id: string | null;
  empty_since: number | null;
  closed_at: number | null;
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
const MAX_SESSION_NAME = 40;
const MAX_PLAYERS = 200;
const RATE_WINDOW_MS = 60_000;
const JOIN_RATE_LIMIT = 300;
const TICKET_RATE_LIMIT = 30;
const TAKEOVER_MS = 2 * 60 * 1000;
const EMPTY_CLOSE_MS = 10 * 60 * 1000;
const WIPE_MS = 60 * 60 * 1000;
const AUTO_REVEAL_MS = 5000;

const PLAYER_SELECT =
  "SELECT p.*, (SELECT COUNT(*) FROM tickets t " +
  "WHERE t.owner_id = p.id AND t.revoked = 0) AS ticket_count, " +
  "(SELECT until_draw FROM claim_locks WHERE player_id = p.id) " +
  "AS claim_locked_until FROM players p";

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
    this.ensureSchema();
  }

  private ensureSchema(): void {
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS session (" +
        "id TEXT PRIMARY KEY, " +
        "pin TEXT NOT NULL, " +
        "status TEXT NOT NULL, " +
        "max_tickets_per_player INTEGER, " +
        "tickets_per_set INTEGER NOT NULL DEFAULT 3, " +
        "false_claim_penalty_kind TEXT NOT NULL, " +
        "false_claim_penalty_draws INTEGER NOT NULL, " +
        "cohosts_can_play INTEGER NOT NULL, " +
        "manual_reveal INTEGER NOT NULL DEFAULT 1, " +
        "session_name TEXT NOT NULL)",
    );
    const sessionColumns = this.ctx.storage.sql
      .exec<{ name: string }>("PRAGMA table_info(session)")
      .toArray();
    for (const column of ["range_top", "draw_mode", "auto_draw", "pace"]) {
      if (sessionColumns.some((entry) => entry.name === column)) {
        this.ctx.storage.sql.exec(`ALTER TABLE session DROP COLUMN ${column}`);
      }
    }
    if (!sessionColumns.some((entry) => entry.name === "manual_reveal")) {
      this.ctx.storage.sql.exec(
        "ALTER TABLE session ADD COLUMN manual_reveal INTEGER NOT NULL DEFAULT 1",
      );
    }
    if (!sessionColumns.some((entry) => entry.name === "tickets_per_set")) {
      this.ctx.storage.sql.exec(
        "ALTER TABLE session ADD COLUMN tickets_per_set INTEGER NOT NULL DEFAULT 3",
      );
    }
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
        "set_id TEXT NOT NULL DEFAULT '', " +
        "code TEXT NOT NULL UNIQUE, " +
        "rows TEXT NOT NULL, " +
        "owner_id TEXT, " +
        "revoked INTEGER NOT NULL, " +
        "created_at INTEGER NOT NULL, " +
        "token TEXT NOT NULL)",
    );
    const ticketColumns = this.ctx.storage.sql
      .exec<{ name: string }>("PRAGMA table_info(tickets)")
      .toArray();
    if (!ticketColumns.some((entry) => entry.name === "set_id")) {
      this.ctx.storage.sql.exec(
        "ALTER TABLE tickets ADD COLUMN set_id TEXT NOT NULL DEFAULT ''",
      );
    }
    this.ctx.storage.sql.exec(
      "UPDATE tickets SET set_id = id WHERE set_id = ''",
    );
    this.ctx.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS tickets_owner ON tickets(owner_id)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS game (" +
        "id INTEGER PRIMARY KEY CHECK (id = 1), " +
        "drawn TEXT NOT NULL, " +
        "current_number INTEGER, " +
        "revealed INTEGER NOT NULL DEFAULT 1, " +
        "reveal_at INTEGER, " +
        "started_at INTEGER, " +
        "finished_at INTEGER)",
    );
    const gameColumns = this.ctx.storage.sql
      .exec<{ name: string }>("PRAGMA table_info(game)")
      .toArray();
    if (!gameColumns.some((entry) => entry.name === "revealed")) {
      this.ctx.storage.sql.exec(
        "ALTER TABLE game ADD COLUMN revealed INTEGER NOT NULL DEFAULT 1",
      );
    }
    if (!gameColumns.some((entry) => entry.name === "reveal_at")) {
      this.ctx.storage.sql.exec(
        "ALTER TABLE game ADD COLUMN reveal_at INTEGER",
      );
    }
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS marks (" +
        "ticket_id TEXT NOT NULL, " +
        "number INTEGER NOT NULL, " +
        "PRIMARY KEY (ticket_id, number))",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS claim_locks (" +
        "player_id TEXT PRIMARY KEY, " +
        "until_draw INTEGER NOT NULL)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS game_results (" +
        "id INTEGER PRIMARY KEY CHECK (id = 1), " +
        "outcome TEXT NOT NULL, " +
        "winner_player_id TEXT, " +
        "winning_ticket_id TEXT, " +
        "winning_row TEXT, " +
        "stats TEXT NOT NULL, " +
        "finished_at INTEGER NOT NULL)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS rematch_votes (" +
        "player_id TEXT PRIMARY KEY)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS session_timers (" +
        "id INTEGER PRIMARY KEY CHECK (id = 1), " +
        "host_lost_at INTEGER, " +
        "offered_player_id TEXT, " +
        "empty_since INTEGER, " +
        "closed_at INTEGER)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS rate_limits (" +
        "bucket TEXT PRIMARY KEY, " +
        "window_start INTEGER NOT NULL, " +
        "count INTEGER NOT NULL)",
    );
  }

  async onConnect(
    connection: Connection,
    context: ConnectionContext,
  ): Promise<void> {
    const url = new URL(context.request.url);
    const timers = this.timersRow();
    if (timers.closed_at !== null) {
      connection.close(4004, "session-closed");
      return;
    }

    if (url.searchParams.has("present")) {
      const session = this.sessionRow();
      if (!session) {
        connection.close(4002, "session-not-ready");
        return;
      }
      if (url.searchParams.get("pin") !== session.pin) {
        connection.close(4001, "invalid-pin");
        return;
      }
      connection.setState({ presentation: true });
      this.sendPublicState(connection, session);
      return;
    }

    const token = url.searchParams.get("token");

    if (token) {
      await this.connectWithToken(connection, url, token);
      return;
    }

    const pin = url.searchParams.get("pin");
    if (pin) {
      connection.setState({ clientIp: clientIp(context.request) });
      await this.connectWithPin(connection, pin);
      return;
    }

    connection.close(4001, "invalid-token");
  }

  async onMessage(connection: Connection, message: WSMessage): Promise<void> {
    if (isPresentation(connection)) return;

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

    if (received.type === "update-nickname") {
      this.updateNickname(connection, player, received);
      return;
    }

    if (received.type === "update-settings") {
      await this.updateSettings(connection, player, received);
      return;
    }

    if (received.type === "appoint-cohost") {
      await this.appointCohost(connection, player, received);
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

    if (received.type === "preview-ticket") {
      await this.previewTicket(connection, player, received);
      return;
    }

    if (received.type === "accept-host") {
      await this.acceptHost(connection, player);
      return;
    }

    if (received.type === "start-game") {
      await this.startGame(connection, player);
      return;
    }

    if (received.type === "draw") {
      await this.draw(connection, player);
      return;
    }

    if (received.type === "physical-draw") {
      await this.physicalDraw(connection, player, received);
      return;
    }

    if (received.type === "reveal") {
      await this.reveal(connection, player);
      return;
    }

    if (received.type === "pause") {
      await this.changeGameStatus(connection, player, "playing", "paused");
      return;
    }

    if (received.type === "resume-game") {
      await this.changeGameStatus(connection, player, "paused", "playing");
      return;
    }

    if (received.type === "mark") {
      this.updateMark(connection, player, received, true);
      return;
    }

    if (received.type === "unmark") {
      this.updateMark(connection, player, received, false);
      return;
    }

    if (received.type === "kinh") {
      await this.kinh(connection, player, received);
      return;
    }

    if (received.type === "end-game") {
      await this.endGame(connection, player);
      return;
    }

    if (received.type === "reject-claim") {
      await this.rejectClaim(connection, player);
      return;
    }

    if (received.type === "rematch") {
      await this.rematch(connection, player);
      return;
    }

    if (received.type === "vote-rematch") {
      this.voteRematch(connection, player);
      return;
    }

    this.sendError(connection, "invalid-message");
  }

  async onClose(connection: Connection): Promise<void> {
    if (isPresentation(connection)) return;

    const remaining = [...this.getConnections()].filter(
      (other) => other.id !== connection.id,
    );
    const playerId = connectionPlayerId(connection);
    if (!playerId) {
      if (
        remaining.every((other) => isPresentation(other)) &&
        this.timersRow().empty_since === null
      ) {
        this.updateTimers({ empty_since: Date.now() });
        await this.scheduleAlarm();
      }
      return;
    }

    const stillConnected = remaining.some(
      (other) => connectionPlayerId(other) === playerId,
    );
    if (stillConnected) return;

    const timers = this.timersRow();
    const player = this.playerRow(playerId);
    let broadcast = false;

    if (timers.offered_player_id === playerId) {
      this.updateTimers({ offered_player_id: null });
    }

    if (
      remaining.every((other) => isPresentation(other)) &&
      timers.empty_since === null
    ) {
      this.updateTimers({ empty_since: Date.now() });
    }

    if (player && player.connected === 1) {
      this.ctx.storage.sql.exec(
        "UPDATE players SET connected = 0 WHERE id = ?",
        playerId,
      );
      broadcast = true;
    }

    if (player && player.role === "host") {
      const session = this.sessionRow();
      if (session) {
        if (session.status === "playing") {
          this.ctx.storage.sql.exec(
            "UPDATE session SET status = 'paused' WHERE id = ?",
            session.id,
          );
          broadcast = true;
        }
        if (this.timersRow().host_lost_at === null) {
          this.updateTimers({ host_lost_at: Date.now() });
        }
      }
    }

    if (broadcast) this.broadcastState();

    await this.scheduleAlarm();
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
        if (!(await this.pinBelongsToSession(payload.pin))) {
          connection.close(4004, "session-closed");
          return;
        }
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

    if (payload.role === "host") {
      const timers = this.timersRow();
      if (timers.host_lost_at !== null || timers.offered_player_id !== null) {
        this.updateTimers({ host_lost_at: null, offered_player_id: null });
      }
      await this.scheduleAlarm();
    }

    await this.clearEmptySince();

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

  private async connectWithPin(
    connection: Connection,
    pin: string,
  ): Promise<void> {
    const session = this.sessionRow();
    if (!session) {
      connection.close(4002, "session-not-ready");
      return;
    }
    if (session.pin !== pin) {
      connection.close(4001, "invalid-pin");
      return;
    }
    await this.clearEmptySince();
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

    if (!claimingOpen(session.status as SessionStatus)) {
      this.sendError(connection, "not-allowed");
      return;
    }

    const connectionState = connection.state as {
      clientIp?: unknown;
    } | null;
    const ip =
      typeof connectionState?.clientIp === "string"
        ? connectionState.clientIp
        : "local";
    if (!this.allowRateLimit(`join:${ip}`, JOIN_RATE_LIMIT)) {
      this.sendError(connection, "rate-limited");
      return;
    }

    const playerCount = this.ctx.storage.sql
      .exec<{ count: number }>(
        "SELECT COUNT(*) AS count FROM players WHERE role = 'player'",
      )
      .one().count;
    if (playerCount >= MAX_PLAYERS) {
      this.sendError(connection, "session-full");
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

    const playerId = randomId();
    this.createPlayer(playerId, nickname, "player", true);
    connection.setState({ playerId });

    const token = await signToken(
      {
        sid: this.name,
        role: "player",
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

  private updateNickname(
    connection: Connection,
    player: PlayerRow,
    message: Record<string, unknown>,
  ): void {
    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }
    if (session.status !== "lobby") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const nickname =
      typeof message.nickname === "string" ? message.nickname.trim() : "";
    if (nickname.length < 1 || nickname.length > 20) {
      this.sendError(connection, "nickname-invalid");
      return;
    }

    const nicknameKey = nickname.toLowerCase();
    const existing = this.playerRowByNickname(nicknameKey);
    if (existing && existing.id !== player.id) {
      this.sendError(connection, "nickname-taken");
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE players SET nickname = ?, nickname_key = ? WHERE id = ?",
      nickname,
      nicknameKey,
      player.id,
    );
    this.broadcastState();
  }

  private async updateSettings(
    connection: Connection,
    player: PlayerRow,
    message: Record<string, unknown>,
  ): Promise<void> {
    if (player.role !== "host") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }

    const input = message.settings;
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      this.sendError(connection, "invalid-message");
      return;
    }

    const raw = input as Record<string, unknown>;
    const next: Settings = { ...toSettings(session) };
    let recognised = 0;

    if (Object.hasOwn(raw, "maxTicketsPerPlayer")) {
      const value = raw.maxTicketsPerPlayer;
      if (
        value !== null &&
        (typeof value !== "number" ||
          !Number.isInteger(value) ||
          value < 1 ||
          value > 200)
      ) {
        this.sendError(connection, "invalid-message");
        return;
      }
      next.maxTicketsPerPlayer = value;
      recognised += 1;
    }

    if (Object.hasOwn(raw, "ticketsPerSet")) {
      const value = raw.ticketsPerSet;
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 3
      ) {
        this.sendError(connection, "invalid-message");
        return;
      }
      next.ticketsPerSet = value;
      recognised += 1;
    }

    if (Object.hasOwn(raw, "falseClaimPenalty")) {
      const value = raw.falseClaimPenalty;
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        this.sendError(connection, "invalid-message");
        return;
      }
      const penalty = value as Record<string, unknown>;
      if (penalty.kind === "none") {
        next.falseClaimPenalty = { kind: "none" };
      } else if (penalty.kind === "sit-out") {
        const draws = penalty.draws;
        if (
          typeof draws !== "number" ||
          !Number.isInteger(draws) ||
          draws < 1 ||
          draws > 20
        ) {
          this.sendError(connection, "invalid-message");
          return;
        }
        next.falseClaimPenalty = { kind: "sit-out", draws };
      } else {
        this.sendError(connection, "invalid-message");
        return;
      }
      recognised += 1;
    }

    if (Object.hasOwn(raw, "cohostsCanPlay")) {
      if (typeof raw.cohostsCanPlay !== "boolean") {
        this.sendError(connection, "invalid-message");
        return;
      }
      next.cohostsCanPlay = raw.cohostsCanPlay;
      recognised += 1;
    }

    if (Object.hasOwn(raw, "manualReveal")) {
      if (typeof raw.manualReveal !== "boolean") {
        this.sendError(connection, "invalid-message");
        return;
      }
      next.manualReveal = raw.manualReveal;
      recognised += 1;
    }

    if (Object.hasOwn(raw, "sessionName")) {
      const value = raw.sessionName;
      if (typeof value !== "string") {
        this.sendError(connection, "invalid-message");
        return;
      }
      const trimmed = value.trim();
      if (trimmed.length > MAX_SESSION_NAME) {
        this.sendError(connection, "invalid-message");
        return;
      }
      next.sessionName = trimmed;
      recognised += 1;
    }

    if (recognised === 0) {
      this.sendError(connection, "invalid-message");
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE session SET max_tickets_per_player = ?, tickets_per_set = ?, " +
        "false_claim_penalty_kind = ?, false_claim_penalty_draws = ?, " +
        "cohosts_can_play = ?, manual_reveal = ?, session_name = ? " +
        "WHERE id = ?",
      next.maxTicketsPerPlayer,
      next.ticketsPerSet,
      next.falseClaimPenalty.kind,
      next.falseClaimPenalty.kind === "sit-out"
        ? next.falseClaimPenalty.draws
        : 0,
      next.cohostsCanPlay ? 1 : 0,
      next.manualReveal ? 1 : 0,
      next.sessionName,
      session.id,
    );

    if (next.manualReveal) {
      this.ctx.storage.sql.exec(
        "UPDATE game SET reveal_at = NULL WHERE id = 1 AND revealed = 0",
      );
    } else {
      this.ctx.storage.sql.exec(
        "UPDATE game SET reveal_at = COALESCE(reveal_at, ?) " +
          "WHERE id = 1 AND current_number IS NOT NULL AND revealed = 0",
        Date.now() + AUTO_REVEAL_MS,
      );
    }

    await this.scheduleAlarm();
    this.broadcastState();
  }

  private async appointCohost(
    connection: Connection,
    player: PlayerRow,
    message: Record<string, unknown>,
  ): Promise<void> {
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

    const secret = this.env.TOKEN_SECRET;
    const session = this.sessionRow();
    if (secret && session) {
      const token = await signToken(
        {
          sid: this.name,
          role: "cohost",
          sub: target.id,
          iat: Date.now(),
          pin: session.pin,
        },
        secret,
      );
      this.sendHostToken(target, token, session.pin);
    }

    this.broadcastState();
  }

  private sendHostToken(player: PlayerRow, token: string, pin: string): void {
    for (const target of this.getConnections()) {
      if (connectionPlayerId(target) !== player.id) continue;
      this.send(target, {
        type: "host-token",
        token,
        sessionId: this.name,
        pin,
        playerId: player.id,
        nickname: player.nickname,
      });
    }
  }

  private async acceptHost(
    connection: Connection,
    player: PlayerRow,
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

    const timers = this.timersRow();
    if (
      timers.closed_at !== null ||
      timers.offered_player_id !== player.id ||
      this.connectedStaffCount() > 0
    ) {
      this.sendError(connection, "not-allowed");
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE players SET role = 'host' WHERE id = ?",
      player.id,
    );
    this.updateTimers({ host_lost_at: null, offered_player_id: null });

    const token = await signToken(
      {
        sid: this.name,
        role: "host",
        sub: player.id,
        iat: Date.now(),
        pin: session.pin,
      },
      secret,
    );
    this.sendHostToken(player, token, session.pin);

    await this.scheduleAlarm();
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
      "DELETE FROM marks WHERE ticket_id IN " +
        "(SELECT id FROM tickets WHERE owner_id = ?)",
      targetId,
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM tickets WHERE owner_id = ?",
      targetId,
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM claim_locks WHERE player_id = ?",
      targetId,
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM rematch_votes WHERE player_id = ?",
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
    const setSize = session.tickets_per_set;
    const ids = Array.from({ length: count * setSize }, () =>
      crypto.randomUUID(),
    );
    const tokens = await Promise.all(
      ids.map((id) => signTicketToken(this.name, id, session.pin, secret)),
    );
    const createdAt = Date.now();

    this.ctx.storage.transactionSync(() => {
      const existing = this.ticketRows();
      const generated = generateTickets(ids.length, {
        existing: existing.map((row) => parseTicketRows(row.rows)),
      });
      const taken = new Set(existing.map((row) => row.code));

      for (const [index, rows] of generated.entries()) {
        const setId = ids[Math.floor(index / setSize) * setSize];
        this.ctx.storage.sql.exec(
          "INSERT INTO tickets " +
            "(id, set_id, code, rows, owner_id, revoked, created_at, token) " +
            "VALUES (?, ?, ?, ?, NULL, 0, ?, ?)",
          ids[index],
          setId,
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

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }
    if (session.status !== "lobby" && session.status !== "claiming") {
      this.sendError(connection, "claiming-closed");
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
    const set = this.setTickets(ticket.set_id);
    if (set.some((row) => row.owner_id !== null)) {
      this.sendError(connection, "ticket-claimed");
      return;
    }
    if (set.some((row) => row.revoked === 1)) {
      this.sendError(connection, "ticket-revoked");
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE tickets SET revoked = 1 WHERE set_id = ?",
      ticket.set_id,
    );
    this.broadcastState();
  }

  private async previewTicket(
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

    if (!this.allowRateLimit(`tickets:${player.id}`, TICKET_RATE_LIMIT)) {
      this.sendError(connection, "rate-limited");
      return;
    }

    const ticket = await this.resolveTicket(message);
    const closed = !claimingOpen(session.status as SessionStatus);

    if (closed || ticket === "invalid" || ticket === "missing") {
      this.send(connection, {
        type: "ticket-preview",
        ticket: null,
        status: closed ? "closed" : "not-found",
        ownerNickname: null,
      });
      return;
    }

    const set = this.setTickets(ticket.set_id);
    const tickets = set.length > 0 ? set : [ticket];

    if (tickets.some((row) => row.revoked === 1)) {
      this.send(connection, {
        type: "ticket-preview",
        ticket: null,
        status: "revoked",
        ownerNickname: null,
      });
      return;
    }

    const owned = tickets.find((row) => row.owner_id !== null);
    if (owned && owned.owner_id === player.id) {
      this.send(connection, {
        type: "ticket-preview",
        ticket: toTicketOption(tickets),
        status: "owned",
        ownerNickname: player.nickname,
      });
      return;
    }

    if (owned) {
      const owner = this.playerRow(owned.owner_id ?? "");
      this.send(connection, {
        type: "ticket-preview",
        ticket: null,
        status: "claimed",
        ownerNickname: owner?.nickname ?? null,
      });
      return;
    }

    this.send(connection, {
      type: "ticket-preview",
      ticket: toTicketOption(tickets),
      status: "available",
      ownerNickname: null,
    });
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

    if (!this.allowRateLimit(`tickets:${player.id}`, TICKET_RATE_LIMIT)) {
      this.sendError(connection, "rate-limited");
      return;
    }

    if (!claimingOpen(session.status as SessionStatus)) {
      this.claimRejected(connection, "closed", null);
      return;
    }

    const ticket = await this.resolveTicket(message);
    if (ticket === "invalid" || ticket === "missing") {
      this.claimRejected(connection, "not-found", null);
      return;
    }
    const set = this.setTickets(ticket.set_id);
    const tickets = set.length > 0 ? set : [ticket];
    if (tickets.some((row) => row.revoked === 1)) {
      this.claimRejected(connection, "revoked", null);
      return;
    }
    const owned = tickets.find((row) => row.owner_id !== null);
    if (owned) {
      const owner = this.playerRow(owned.owner_id ?? "");
      this.claimRejected(connection, "claimed", owner?.nickname ?? null);
      return;
    }

    const limit = session.max_tickets_per_player;
    if (
      limit !== null &&
      this.ticketCount(player.id) + tickets.length > limit
    ) {
      this.claimRejected(connection, "limit", null);
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE tickets SET owner_id = ? WHERE set_id = ?",
      player.id,
      ticket.set_id,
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

  private async startGame(
    connection: Connection,
    player: PlayerRow,
  ): Promise<void> {
    if (player.role !== "host") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }
    if (session.status !== "lobby") {
      this.sendError(connection, "not-allowed");
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE session SET status = 'playing' WHERE id = ?",
      session.id,
    );
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO game " +
        "(id, drawn, current_number, started_at, finished_at) " +
        "VALUES (1, '[]', NULL, ?, NULL)",
      Date.now(),
    );
    await this.scheduleAlarm();
    this.broadcastState();
  }

  private async draw(connection: Connection, player: PlayerRow): Promise<void> {
    if (player.role !== "host" && player.role !== "cohost") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }
    if (session.status !== "playing") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const game = this.gameState();
    const next = drawNext(drawPool(RANGE_MAX, game.drawn));
    if (!next) {
      this.sendError(connection, "pool-empty");
      return;
    }

    const manualReveal = toSettings(session).manualReveal;
    this.appendDraw(
      game,
      next.number,
      manualReveal ? null : Date.now() + AUTO_REVEAL_MS,
    );
    await this.scheduleAlarm();
    this.broadcastState();
  }

  private async physicalDraw(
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
    if (session.status !== "playing") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const number = message.number;
    if (
      typeof number !== "number" ||
      !Number.isInteger(number) ||
      number < 1 ||
      number > RANGE_MAX
    ) {
      this.sendError(connection, "out-of-range");
      return;
    }

    const game = this.gameState();
    if (game.drawn.includes(number)) {
      this.sendError(connection, "already-drawn");
      return;
    }

    const manualReveal = toSettings(session).manualReveal;
    this.appendDraw(
      game,
      number,
      manualReveal ? null : Date.now() + AUTO_REVEAL_MS,
    );
    await this.scheduleAlarm();
    this.broadcastState();
  }

  private async reveal(
    connection: Connection,
    player: PlayerRow,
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
    if (session.status !== "playing" && session.status !== "paused") {
      this.sendError(connection, "not-allowed");
      return;
    }
    if (!toSettings(session).manualReveal) {
      this.sendError(connection, "not-allowed");
      return;
    }

    const game = this.gameState();
    if (game.currentNumber === null || game.revealed) {
      this.sendError(connection, "not-allowed");
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE game SET revealed = 1, reveal_at = NULL WHERE id = 1",
    );
    await this.scheduleAlarm();
    this.broadcastState();
  }

  private async changeGameStatus(
    connection: Connection,
    player: PlayerRow,
    from: SessionStatus,
    to: SessionStatus,
  ): Promise<void> {
    const cohostCover =
      player.role === "cohost" &&
      ((from === "paused" && to === "playing") ||
        (from === "playing" && to === "paused"));
    if (player.role !== "host" && !cohostCover) {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }
    if (session.status !== from) {
      this.sendError(connection, "not-allowed");
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE session SET status = ? WHERE id = ?",
      to,
      session.id,
    );
    await this.scheduleAlarm();
    this.broadcastState();
  }

  private updateMark(
    connection: Connection,
    player: PlayerRow,
    message: Record<string, unknown>,
    add: boolean,
  ): void {
    if (player.role !== "player") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }
    if (session.status !== "playing" && session.status !== "paused") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const ticketId = message.ticketId;
    const number = message.number;
    if (
      typeof ticketId !== "string" ||
      typeof number !== "number" ||
      !Number.isInteger(number)
    ) {
      this.sendError(connection, "invalid-message");
      return;
    }

    const ticket = this.ticketRow(ticketId);
    if (!ticket || ticket.owner_id !== player.id || ticket.revoked === 1) {
      this.sendError(connection, "ticket-not-found");
      return;
    }

    const rows = parseTicketRows(ticket.rows);
    if (!rows.some((row) => row.includes(number))) {
      this.sendError(connection, "invalid-message");
      return;
    }

    if (add) {
      this.ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO marks (ticket_id, number) VALUES (?, ?)",
        ticketId,
        number,
      );
    } else {
      this.ctx.storage.sql.exec(
        "DELETE FROM marks WHERE ticket_id = ? AND number = ?",
        ticketId,
        number,
      );
    }
    this.broadcastState();
  }

  private async kinh(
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
    if (session.status !== "playing") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const ticketId = message.ticketId;
    const rowIndex = message.rowIndex;
    if (
      typeof ticketId !== "string" ||
      typeof rowIndex !== "number" ||
      !Number.isInteger(rowIndex) ||
      rowIndex < 0 ||
      rowIndex >= TICKET_ROWS
    ) {
      this.sendError(connection, "invalid-message");
      return;
    }

    const ticket = this.ticketRow(ticketId);
    if (!ticket || ticket.owner_id !== player.id || ticket.revoked === 1) {
      this.sendError(connection, "ticket-not-found");
      return;
    }

    const game = this.gameState();
    if (
      player.claim_locked_until !== null &&
      game.drawn.length < player.claim_locked_until
    ) {
      this.sendError(connection, "claims-locked");
      return;
    }

    const claim = verifyClaim(
      parseTicketRows(ticket.rows),
      game.drawn,
      rowIndex,
    );

    if (claim.verified) {
      await this.finishWithWin(
        session,
        player.id,
        ticket.id,
        claim.row,
        game.drawn,
      );
    } else {
      const penalty = toSettings(session).falseClaimPenalty;
      if (penalty.kind === "sit-out") {
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO claim_locks (player_id, until_draw) " +
            "VALUES (?, ?)",
          player.id,
          game.drawn.length + penalty.draws,
        );
      } else {
        this.ctx.storage.sql.exec(
          "DELETE FROM claim_locks WHERE player_id = ?",
          player.id,
        );
      }
    }

    this.broadcastState();
  }

  private async endGame(
    connection: Connection,
    player: PlayerRow,
  ): Promise<void> {
    if (player.role !== "host") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }
    if (session.status !== "playing" && session.status !== "paused") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const game = this.gameState();
    const finishedAt = Date.now();
    const stats = gameStats(this.ticketsInPlay(), game.drawn);

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        "UPDATE session SET status = 'finished' WHERE id = ?",
        session.id,
      );
      this.ctx.storage.sql.exec(
        "UPDATE game SET finished_at = ?, revealed = 1, reveal_at = NULL WHERE id = 1",
        finishedAt,
      );
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO game_results " +
          "(id, outcome, winner_player_id, winning_ticket_id, " +
          "winning_row, stats, finished_at) " +
          "VALUES (1, 'draw', NULL, NULL, NULL, ?, ?)",
        JSON.stringify(stats),
        finishedAt,
      );
    });

    await this.scheduleAlarm();
    this.broadcastState();
  }

  private async rejectClaim(
    connection: Connection,
    player: PlayerRow,
  ): Promise<void> {
    if (player.role !== "host") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }
    const game = this.gameState();
    if (session.status !== "finished" || game.result?.outcome !== "win") {
      this.sendError(connection, "not-allowed");
      return;
    }

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        "UPDATE session SET status = 'playing' WHERE id = ?",
        session.id,
      );
      this.ctx.storage.sql.exec("UPDATE game SET finished_at = NULL");
      this.ctx.storage.sql.exec("DELETE FROM game_results");
      this.ctx.storage.sql.exec("DELETE FROM rematch_votes");
    });

    await this.scheduleAlarm();
    this.broadcastState();
  }

  private async finishWithWin(
    session: SessionRow,
    playerId: string,
    ticketId: string,
    row: number[],
    drawn: readonly number[],
  ): Promise<void> {
    const finishedAt = Date.now();
    const stats = gameStats(this.ticketsInPlay(), drawn);

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        "UPDATE session SET status = 'finished' WHERE id = ?",
        session.id,
      );
      this.ctx.storage.sql.exec(
        "UPDATE game SET finished_at = ?, revealed = 1, reveal_at = NULL WHERE id = 1",
        finishedAt,
      );
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO game_results " +
          "(id, outcome, winner_player_id, winning_ticket_id, " +
          "winning_row, stats, finished_at) " +
          "VALUES (1, 'win', ?, ?, ?, ?, ?)",
        playerId,
        ticketId,
        JSON.stringify(row),
        JSON.stringify(stats),
        finishedAt,
      );
      this.ctx.storage.sql.exec(
        "DELETE FROM claim_locks WHERE player_id = ?",
        playerId,
      );
    });

    await this.scheduleAlarm();
  }

  private async rematch(
    connection: Connection,
    player: PlayerRow,
  ): Promise<void> {
    if (player.role !== "host") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }
    if (session.status !== "finished") {
      this.sendError(connection, "not-allowed");
      return;
    }

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM tickets");
      this.ctx.storage.sql.exec("DELETE FROM marks");
      this.ctx.storage.sql.exec("DELETE FROM claim_locks");
      this.ctx.storage.sql.exec("DELETE FROM rematch_votes");
      this.ctx.storage.sql.exec("DELETE FROM game");
      this.ctx.storage.sql.exec("DELETE FROM game_results");
      this.ctx.storage.sql.exec(
        "UPDATE session SET status = 'lobby' WHERE id = ?",
        session.id,
      );
    });

    await this.ctx.storage.deleteAlarm();
    this.broadcastState();
  }

  private voteRematch(connection: Connection, player: PlayerRow): void {
    if (player.role === "host") {
      this.sendError(connection, "not-allowed");
      return;
    }

    const session = this.sessionRow();
    if (!session) {
      this.sendError(connection, "session-not-found");
      return;
    }
    if (session.status !== "finished") {
      this.sendError(connection, "not-allowed");
      return;
    }

    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO rematch_votes (player_id) VALUES (?)",
      player.id,
    );
    this.broadcastState();
  }

  async onAlarm(): Promise<void> {
    const session = this.sessionRow();
    if (!session) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const now = Date.now();
    let timers = this.timersRow();

    if (
      timers.closed_at === null &&
      timers.empty_since !== null &&
      now - timers.empty_since >= EMPTY_CLOSE_MS &&
      this.presenceCount() === 0
    ) {
      await this.closeSession(session);
      timers = this.timersRow();
    }

    if (timers.closed_at !== null) {
      if (now - timers.closed_at >= WIPE_MS) {
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
        this.ensureSchema();
        return;
      }
    } else {
      const game = this.ctx.storage.sql
        .exec<{ reveal_at: number | null }>(
          "SELECT reveal_at FROM game WHERE id = 1",
        )
        .toArray()[0];
      if (
        (session.status === "playing" || session.status === "paused") &&
        game?.reveal_at != null &&
        now >= game.reveal_at
      ) {
        this.ctx.storage.sql.exec(
          "UPDATE game SET revealed = 1, reveal_at = NULL WHERE id = 1",
        );
        this.broadcastState();
      }
      await this.runTakeover(timers, now);
    }

    await this.scheduleAlarm();
  }

  private async runTakeover(timers: TimerRow, now: number): Promise<void> {
    if (
      timers.host_lost_at === null ||
      now - timers.host_lost_at < TAKEOVER_MS
    ) {
      return;
    }

    if (this.connectedStaffCount() > 0) {
      if (timers.offered_player_id !== null) {
        this.updateTimers({ host_lost_at: null, offered_player_id: null });
        this.broadcastState();
      } else {
        this.updateTimers({ host_lost_at: null });
      }
      return;
    }

    if (timers.offered_player_id !== null) return;

    const offered = this.earliestConnectedPlayer();
    if (!offered) return;

    this.updateTimers({ offered_player_id: offered });
    this.broadcastState();
  }

  private async closeSession(session: SessionRow): Promise<void> {
    this.updateTimers({
      closed_at: Date.now(),
      host_lost_at: null,
      offered_player_id: null,
      empty_since: null,
    });
    await this.releasePin(session.pin, session.id);
  }

  private async releasePin(pin: string, sessionId: string): Promise<void> {
    try {
      const id = this.env.RegistryServer.idFromName(REGISTRY_INSTANCE_NAME);
      await this.env.RegistryServer.get(id).fetch(
        "https://registry.internal/internal/release-pin",
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.env.ADMIN_TOKEN}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ pin, sessionId }),
        },
      );
    } catch {
      return;
    }
  }

  private async pinBelongsToSession(pin: string): Promise<boolean> {
    try {
      const id = this.env.RegistryServer.idFromName(REGISTRY_INSTANCE_NAME);
      const response = await this.env.RegistryServer.get(id).fetch(
        `https://registry.internal/sessions?pin=${encodeURIComponent(pin)}`,
      );
      if (!response.ok) return false;
      const body = (await response.json()) as { sessionId?: unknown };
      return body.sessionId === this.name;
    } catch {
      return false;
    }
  }

  private async clearEmptySince(): Promise<void> {
    if (this.timersRow().empty_since === null) return;
    this.updateTimers({ empty_since: null });
    await this.scheduleAlarm();
  }

  private async scheduleAlarm(): Promise<void> {
    const session = this.sessionRow();
    if (!session) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const timers = this.timersRow();
    const now = Date.now();
    const candidates: number[] = [];

    if (timers.closed_at !== null) {
      candidates.push(timers.closed_at + WIPE_MS);
    } else {
      if (
        timers.host_lost_at !== null &&
        timers.offered_player_id === null &&
        (this.earliestConnectedPlayer() !== null ||
          this.connectedStaffCount() > 0)
      ) {
        candidates.push(timers.host_lost_at + TAKEOVER_MS);
      }
      if (timers.empty_since !== null && this.presenceCount() === 0) {
        candidates.push(timers.empty_since + EMPTY_CLOSE_MS);
      }
      const game = this.ctx.storage.sql
        .exec<{ reveal_at: number | null }>(
          "SELECT reveal_at FROM game WHERE id = 1",
        )
        .toArray()[0];
      if (
        (session.status === "playing" || session.status === "paused") &&
        game?.reveal_at != null
      ) {
        candidates.push(game.reveal_at);
      }
    }

    if (candidates.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(Math.max(now, ...candidates));
  }

  private timersRow(): TimerRow {
    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO session_timers " +
        "(id, host_lost_at, offered_player_id, empty_since, closed_at) " +
        "VALUES (1, NULL, NULL, NULL, NULL)",
    );
    return this.ctx.storage.sql
      .exec<TimerRow>(
        "SELECT host_lost_at, offered_player_id, empty_since, closed_at " +
          "FROM session_timers WHERE id = 1",
      )
      .one();
  }

  private updateTimers(changes: Partial<TimerRow>): void {
    const entries = Object.entries(changes);
    if (entries.length === 0) return;

    this.ctx.storage.sql.exec(
      `UPDATE session_timers SET ${entries
        .map(([column]) => `${column} = ?`)
        .join(", ")} WHERE id = 1`,
      ...entries.map(([, value]) => value),
    );
  }

  private presenceCount(): number {
    let count = 0;
    for (const connection of this.getConnections()) {
      if (!isPresentation(connection)) count += 1;
    }
    return count;
  }

  private connectedStaffCount(): number {
    return this.ctx.storage.sql
      .exec<{ count: number }>(
        "SELECT COUNT(*) AS count FROM players " +
          "WHERE role IN ('host', 'cohost') AND connected = 1",
      )
      .one().count;
  }

  private earliestConnectedPlayer(): string | null {
    const row = this.ctx.storage.sql
      .exec<{ id: string }>(
        "SELECT id FROM players WHERE role = 'player' AND connected = 1 " +
          "ORDER BY joined_at, rowid LIMIT 1",
      )
      .toArray()[0];
    return row?.id ?? null;
  }

  private ticketsInPlay(): { rows: number[][] }[] {
    return this.ctx.storage.sql
      .exec<TicketRow>(
        "SELECT * FROM tickets " +
          "WHERE owner_id IS NOT NULL AND revoked = 0 ORDER BY rowid",
      )
      .toArray()
      .map((row) => ({ rows: parseTicketRows(row.rows) }));
  }

  private appendDraw(
    game: Game,
    number: number,
    revealAt: number | null,
  ): void {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO game " +
        "(id, drawn, current_number, revealed, reveal_at, started_at, " +
        "finished_at) VALUES (1, ?, ?, 0, ?, ?, ?)",
      JSON.stringify([...game.drawn, number]),
      number,
      revealAt,
      game.startedAt,
      game.finishedAt,
    );
  }

  private broadcastState(except?: Connection): void {
    const connections = [...this.getConnections()];
    const hasPresentation = connections.some(isPresentation);
    const session = hasPresentation ? this.sessionRow() : null;
    let publicState: PublicState | null = null;

    for (const connection of connections) {
      if (connection.id === except?.id) continue;

      if (isPresentation(connection)) {
        if (!session || connection.readyState !== WebSocket.OPEN) continue;
        publicState ??= this.publicState(
          session,
          session.status as SessionStatus,
        );
        this.send(connection, { type: "public-state", state: publicState });
        continue;
      }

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

    const game = this.gameState();
    return {
      role: "player",
      sessionId: session.id,
      pin: session.pin,
      status,
      settings,
      me: toPlayer(player),
      tickets: this.playerTickets(player.id, game.drawn),
      drawn: game.drawn,
      result: ownResult(game.result, player.id),
      hostOffer: this.timersRow().offered_player_id === player.id,
    } satisfies PlayerState;
  }

  private sessionState(
    session: SessionRow,
    status: SessionStatus,
    settings: Settings,
  ): SessionState {
    const rows = this.ticketRows();
    const setCodes = new Map<string, string>();
    for (const row of rows) {
      if (row.id === row.set_id) setCodes.set(row.set_id, row.code);
    }

    return {
      id: session.id,
      pin: session.pin,
      status,
      settings,
      players: this.playerRows().map(toPlayer),
      tickets: rows.map((row) =>
        toTicket(row, setCodes.get(row.set_id) ?? row.code),
      ),
      game: this.gameState(),
    };
  }

  private publicState(session: SessionRow, status: SessionStatus): PublicState {
    const game = this.gameState();
    const result = game.result;
    const playerNames = this.playerRows()
      .filter(
        (row) =>
          row.role === "player" ||
          (row.role === "cohost" && session.cohosts_can_play === 1),
      )
      .map((row) => row.nickname);

    return {
      pin: session.pin,
      sessionName: session.session_name,
      status,
      joinedCount: playerNames.length,
      playerNames,
      drawn: game.drawn,
      currentNumber: game.currentNumber,
      revealed: game.revealed,
      manualReveal: session.manual_reveal === 1,
      stats: gameStats(this.ticketsInPlay(), game.drawn),
      result: result
        ? {
            outcome: result.outcome,
            winningRow: result.winningRow,
            stats: result.stats,
          }
        : null,
    };
  }

  private sendPublicState(connection: Connection, session: SessionRow): void {
    this.send(connection, {
      type: "public-state",
      state: this.publicState(session, session.status as SessionStatus),
    });
  }

  private createSession(payload: TokenPayload): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO session (" +
        "id, pin, status, " +
        "max_tickets_per_player, tickets_per_set, false_claim_penalty_kind, " +
        "false_claim_penalty_draws, cohosts_can_play, manual_reveal, " +
        "session_name" +
        ") VALUES (?, ?, 'lobby', NULL, 3, " +
        "'sit-out', 3, 0, 1, '')",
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

  private gameState(): Game {
    const row = this.ctx.storage.sql
      .exec<GameRow>("SELECT * FROM game WHERE id = 1")
      .toArray()[0];

    return {
      drawn: row ? (JSON.parse(row.drawn) as number[]) : [],
      currentNumber: row?.current_number ?? null,
      revealed: row?.revealed !== 0,
      startedAt: row?.started_at ?? null,
      finishedAt: row?.finished_at ?? null,
      openClaim: null,
      result: this.gameResult(),
      rematchVotes: this.rematchVoteCount(),
    };
  }

  private rematchVoteCount(): number {
    const row = this.ctx.storage.sql
      .exec<{ count: number }>("SELECT COUNT(*) AS count FROM rematch_votes")
      .toArray()[0];
    return row?.count ?? 0;
  }

  private gameResult(): GameResult | null {
    const row = this.ctx.storage.sql
      .exec<GameResultRow>("SELECT * FROM game_results WHERE id = 1")
      .toArray()[0];
    if (!row) return null;

    return {
      outcome: row.outcome as GameResult["outcome"],
      winnerPlayerId: row.winner_player_id,
      winningTicketId: row.winning_ticket_id,
      winningRow: row.winning_row
        ? (JSON.parse(row.winning_row) as number[])
        : null,
      stats: JSON.parse(row.stats) as GameStats,
      finishedAt: row.finished_at,
    };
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

  private setTickets(setId: string): TicketRow[] {
    return this.ctx.storage.sql
      .exec<TicketRow>(
        "SELECT * FROM tickets WHERE set_id = ? ORDER BY rowid",
        setId,
      )
      .toArray();
  }

  private playerTickets(
    playerId: string,
    drawn: readonly number[],
  ): PlayerTicket[] {
    return this.ctx.storage.sql
      .exec<TicketRow>(
        "SELECT t.*, COALESCE(s.code, t.code) AS display_code " +
          "FROM tickets t LEFT JOIN tickets s ON s.id = t.set_id " +
          "WHERE t.owner_id = ? AND t.revoked = 0 ORDER BY t.rowid",
        playerId,
      )
      .toArray()
      .map((row) => {
        const rows = parseTicketRows(row.rows);
        return {
          id: row.id,
          code: row.display_code ?? row.code,
          rows,
          marks: this.ticketMarks(row.id),
          status: ticketStatus(rows, drawn),
        };
      });
  }

  private ticketMarks(ticketId: string): number[] {
    return this.ctx.storage.sql
      .exec<{ number: number }>(
        "SELECT number FROM marks WHERE ticket_id = ? ORDER BY number",
        ticketId,
      )
      .toArray()
      .map((row) => row.number);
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

  private allowRateLimit(bucket: string, limit: number): boolean {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    const windowStart = now - (now % RATE_WINDOW_MS);
    const row = sql
      .exec<{ window_start: number; count: number }>(
        "SELECT window_start, count FROM rate_limits WHERE bucket = ?",
        bucket,
      )
      .toArray()[0];

    if (!row || row.window_start !== windowStart) {
      sql.exec(
        "INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1) " +
          "ON CONFLICT(bucket) DO UPDATE SET " +
          "window_start = excluded.window_start, count = 1",
        bucket,
        windowStart,
      );
      return true;
    }
    if (row.count >= limit) return false;
    sql.exec(
      "UPDATE rate_limits SET count = count + 1 WHERE bucket = ?",
      bucket,
    );
    return true;
  }

  private send(
    connection: Connection,
    message: ServerMessage | PresentationMessage,
  ): void {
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
  ): void {
    this.send(connection, {
      type: "claim-rejected",
      reason,
      ownerNickname,
    });
  }
}

function claimingOpen(status: SessionStatus): boolean {
  return (
    status === "lobby" ||
    status === "claiming" ||
    status === "playing" ||
    status === "paused"
  );
}

function connectionPlayerId(connection: Connection): string | null {
  const state = connection.state as { playerId?: unknown } | null;
  return typeof state?.playerId === "string" ? state.playerId : null;
}

function isPresentation(connection: Connection): boolean {
  const state = connection.state as { presentation?: unknown } | null;
  return state?.presentation === true;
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
    maxTicketsPerPlayer: row.max_tickets_per_player,
    ticketsPerSet: row.tickets_per_set,
    falseClaimPenalty:
      row.false_claim_penalty_kind === "sit-out"
        ? { kind: "sit-out", draws: row.false_claim_penalty_draws }
        : { kind: "none" },
    cohostsCanPlay: row.cohosts_can_play === 1,
    manualReveal: row.manual_reveal === 1,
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
    claimLockedUntilDrawCount: row.claim_locked_until,
    joinedAt: row.joined_at,
  };
}

function ownResult(
  result: GameResult | null,
  playerId: string,
): OwnResult | null {
  if (!result) return null;
  if (result.outcome === "win" && result.winnerPlayerId === playerId) {
    return { won: true, winningRow: result.winningRow };
  }
  return { won: false, winningRow: null };
}

function toTicket(row: TicketRow, code: string): Ticket {
  return {
    id: row.id,
    setId: row.set_id,
    code,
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

function toTicketOption(rows: TicketRow[]): TicketOption {
  const lead = rows.find((row) => row.id === row.set_id) ?? rows[0];
  return {
    id: lead.id,
    code: lead.code,
    rows: parseTicketRows(lead.rows),
    tickets: rows.map((row) => ({
      id: row.id,
      rows: parseTicketRows(row.rows),
    })),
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

function clientIp(request: Request): string {
  const header = request.headers.get("CF-Connecting-IP")?.trim();
  return header ? header : "local";
}
