import type { GameStats, TicketStatus } from "./game/rules";

export type Role = "host" | "cohost" | "player" | "spectator";

export type SessionStatus =
  "lobby" | "claiming" | "playing" | "paused" | "checking" | "finished";

export type DrawSource = "game" | "physical";

export type FalseClaimPenalty =
  { kind: "none" } | { kind: "sit-out"; draws: number };

export type Settings = {
  rangeTop: number;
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

export type LobbyPlayer = {
  id: string;
  nickname: string;
  role: Role;
  connected: boolean;
  ticketCount: number;
};

export type Ticket = {
  id: string;
  code: string;
  rows: number[][];
  ownerId: string | null;
  revoked: boolean;
  createdAt: number;
  token: string;
};

export type TicketOption = {
  id: string;
  code: string;
  rows: number[][];
};

export type PlayerTicket = {
  id: string;
  code: string;
  rows: number[][];
  marks: number[];
  status: TicketStatus;
};

export type TicketDesk = {
  generated: number;
  claimed: number;
  unclaimed: number;
  revoked: number;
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
  winningRow: number[] | null;
  stats: GameStats;
};

export type PublicState = {
  pin: string;
  sessionName: string;
  status: SessionStatus;
  joinedCount: number;
  drawn: number[];
  currentNumber: number | null;
  revealed: boolean;
  manualReveal: boolean;
  stats: GameStats;
  result: PublicResult | null;
};

export type OwnResult = {
  won: boolean;
  winningRow: number[] | null;
};

export type HostState = {
  role: "host";
  session: SessionState;
  desk: TicketDesk;
};

export type CohostState = {
  role: "cohost";
  session: SessionState;
  desk: TicketDesk;
};

export type PlayerState = {
  role: "player";
  sessionId: string;
  pin: string;
  status: SessionStatus;
  settings: Settings;
  me: Player;
  lobby: LobbyPlayer[];
  tickets: PlayerTicket[];
  drawn: number[];
  currentNumber: number | null;
  revealed: boolean;
  result: OwnResult | null;
  hostOffer: boolean;
};

export type SpectatorState = {
  role: "spectator";
  sessionId: string;
  public: PublicState;
};

export type RoleState = HostState | CohostState | PlayerState | SpectatorState;

export type Reaction = "cheer" | "groan" | "clap" | "heart";

export type JoinMessage = {
  type: "join";
  pin: string;
  nickname: string;
  ticketCode?: string;
};

export type ResumeMessage = {
  type: "resume";
  sessionId: string;
  token: string;
};

export type GenerateTicketsMessage = {
  type: "generate-tickets";
  count: number;
};

export type RevokeTicketMessage = {
  type: "revoke-ticket";
  ticketId: string;
};

export type ClaimTicketMessage = {
  type: "claim-ticket";
  ticketId?: string;
  token?: string;
  code?: string;
};

export type PreviewTicketMessage = {
  type: "preview-ticket";
  token?: string;
  code?: string;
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

export type ReactMessage = {
  type: "react";
  reaction: Reaction;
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
  | GenerateTicketsMessage
  | RevokeTicketMessage
  | ClaimTicketMessage
  | PreviewTicketMessage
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
  | ReactMessage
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
  | "claiming-closed"
  | "ticket-not-found"
  | "ticket-claimed"
  | "ticket-revoked"
  | "ticket-limit"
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

export type ReactionMessage = {
  type: "reaction";
  reaction: Reaction;
  nickname: string;
};

export type ClaimRejectedMessage = {
  type: "claim-rejected";
  reason: "claimed" | "revoked" | "limit" | "closed" | "not-found";
  ownerNickname: string | null;
  unclaimed: TicketOption[];
};

export type TicketPreviewMessage = {
  type: "ticket-preview";
  ticket: TicketOption | null;
  status:
    "available" | "owned" | "claimed" | "revoked" | "closed" | "not-found";
  ownerNickname: string | null;
  unclaimed: TicketOption[];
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
  | ReactionMessage
  | ClaimRejectedMessage
  | TicketPreviewMessage
  | HostTokenMessage
  | ErrorMessage;

export type PublicStateMessage = {
  type: "public-state";
  state: PublicState;
};

export type PublicReactionMessage = {
  type: "public-reaction";
  reaction: Reaction;
};

export type PresentationMessage = PublicStateMessage | PublicReactionMessage;
