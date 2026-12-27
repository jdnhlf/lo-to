import type { GameStats, TicketStatus } from "./game/rules";

export type Role = "host" | "cohost" | "player";

export type Language = "en" | "vi";

export type SessionStatus =
  "lobby" | "claiming" | "playing" | "paused" | "checking" | "finished";

export type DrawSource = "game" | "physical";

export type FalseClaimPenalty =
  { kind: "none" } | { kind: "sit-out"; draws: number };

export type Settings = {
  language: Language;
  maxTicketsPerPlayer: number | null;
  falseClaimPenalty: FalseClaimPenalty;
  cohostsCanPlay: boolean;
  manualReveal: boolean;
  sessionName: string;
};

export type Player = {
  id: string;
  nickname: string;
  role: Role;
  connected: boolean;
  ticketCount: number;
  claimLockedUntilDrawCount: number | null;
  joinedAt: number;
};

export type Ticket = {
  id: string;
  rows: number[][];
  ownerId: string;
  createdAt: number;
};

export type PlayerTicket = {
  id: string;
  rows: number[][];
  marks: number[];
  status: TicketStatus;
};

export type PreviousTicket = {
  id: string;
  rows: number[][];
  selected: boolean;
  used: boolean;
};

export type Claim = {
  id: string;
  playerId: string;
  ticketId: string;
  rowIndex: number;
  status: "checking" | "verified" | "rejected";
  submittedAt: number;
};

export type GameResult = {
  outcome: "win" | "draw";
  winnerPlayerId: string | null;
  winnerNickname: string | null;
  winningTicketId: string | null;
  winningRow: number[] | null;
  stats: GameStats;
  finishedAt: number;
};

export type Game = {
  drawn: number[];
  currentNumber: number | null;
  revealed: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  openClaim: Claim | null;
  result: GameResult | null;
  rematchVotes: number;
};

export type SessionState = {
  id: string;
  pin: string;
  status: SessionStatus;
  settings: Settings;
  players: Player[];
  tickets: Ticket[];
  game: Game;
};

export type PublicResult = {
  outcome: "win" | "draw";
  winnerNickname: string | null;
  winningRow: number[] | null;
  stats: GameStats;
};

export type PublicState = {
  pin: string;
  sessionName: string;
  language: Language;
  status: SessionStatus;
  joinedCount: number;
  playerNames: string[];
  drawn: number[];
  currentNumber: number | null;
  revealed: boolean;
  manualReveal: boolean;
  stats: GameStats;
  result: PublicResult | null;
};

export type OwnResult = {
  won: boolean;
  winnerNickname: string | null;
  winningRow: number[] | null;
};

export type HostState = {
  role: "host";
  session: SessionState;
};

export type CohostState = {
  role: "cohost";
  session: SessionState;
};

export type PlayerState = {
  role: "player";
  sessionId: string;
  pin: string;
  status: SessionStatus;
  settings: Settings;
  me: Player;
  tickets: PlayerTicket[];
  previousTickets: PreviousTicket[];
  drawn: number[];
  result: OwnResult | null;
  hostOffer: boolean;
};

export type RoleState = HostState | CohostState | PlayerState;

export type JoinMessage = {
  type: "join";
  pin: string;
  nickname: string;
};

export type ResumeMessage = {
  type: "resume";
  sessionId: string;
  token: string;
};

export type AssignTicketsMessage = {
  type: "assign-tickets";
  playerId: string;
  // Legacy absolute total for older Workers; the new Worker applies add as a delta.
  count: number;
  add?: number;
};

export type SelectPreviousTicketMessage = {
  type: "select-previous-ticket";
  previousTicketId: string;
  selected: boolean;
};

export type UpdateNicknameMessage = {
  type: "update-nickname";
  nickname: string;
};

export type StartGameMessage = {
  type: "start-game";
};

export type RevealMessage = {
  type: "reveal";
};

export type DrawMessage = {
  type: "draw";
};

export type PhysicalDrawMessage = {
  type: "physical-draw";
  number: number;
};

export type PauseMessage = {
  type: "pause";
};

export type ResumeGameMessage = {
  type: "resume-game";
};

export type MarkMessage = {
  type: "mark";
  ticketId: string;
  number: number;
};

export type UnmarkMessage = {
  type: "unmark";
  ticketId: string;
  number: number;
};

export type KinhMessage = {
  type: "kinh";
  ticketId: string;
  rowIndex: number;
};

export type EndGameMessage = {
  type: "end-game";
};

export type RejectClaimMessage = {
  type: "reject-claim";
};

export type RematchMessage = {
  type: "rematch";
};

export type VoteRematchMessage = {
  type: "vote-rematch";
};

export type UpdateSettingsMessage = {
  type: "update-settings";
  settings: Partial<Settings>;
};

export type AppointCohostMessage = {
  type: "appoint-cohost";
  playerId: string;
};

export type RemovePlayerMessage = {
  type: "remove-player";
  playerId: string;
};

export type AcceptHostMessage = {
  type: "accept-host";
};

export type ClientMessage =
  | JoinMessage
  | ResumeMessage
  | AssignTicketsMessage
  | SelectPreviousTicketMessage
  | UpdateNicknameMessage
  | StartGameMessage
  | RevealMessage
  | DrawMessage
  | PhysicalDrawMessage
  | PauseMessage
  | ResumeGameMessage
  | MarkMessage
  | UnmarkMessage
  | KinhMessage
  | EndGameMessage
  | RejectClaimMessage
  | RematchMessage
  | VoteRematchMessage
  | UpdateSettingsMessage
  | AppointCohostMessage
  | RemovePlayerMessage
  | AcceptHostMessage;

export type ErrorCode =
  | "invalid-pin"
  | "invalid-token"
  | "session-closed"
  | "session-not-found"
  | "session-not-ready"
  | "invalid-message"
  | "nickname-taken"
  | "nickname-invalid"
  | "not-allowed"
  | "session-full"
  | "rate-limited"
  | "ticket-not-found"
  | "out-of-range"
  | "already-drawn"
  | "pool-empty"
  | "claims-locked"
  | "unknown";

export type JoinedMessage = {
  type: "joined";
  token: string;
  state: RoleState;
};

export type ResumedMessage = {
  type: "resumed";
  token: string;
  state: RoleState;
};

export type StateMessage = {
  type: "state";
  state: RoleState;
};

export type DrawnMessage = {
  type: "drawn";
  number: number;
  source: DrawSource;
};

export type ErrorMessage = {
  type: "error";
  code: ErrorCode;
  message: string;
};

export type HostTokenMessage = {
  type: "host-token";
  token: string;
  sessionId: string;
  pin: string;
  playerId: string;
  nickname: string;
};

export type ServerMessage =
  | JoinedMessage
  | ResumedMessage
  | StateMessage
  | DrawnMessage
  | HostTokenMessage
  | ErrorMessage;

export type PublicStateMessage = {
  type: "public-state";
  state: PublicState;
};

export type PresentationMessage = PublicStateMessage;
