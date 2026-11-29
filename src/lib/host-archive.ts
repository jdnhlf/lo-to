import type { GameResult, SessionState } from "../../shared/protocol";

const ARCHIVE_KEY = "loto:archive";
const MAX_ENTRIES = 100;

type ArchiveEntry = {
  id: string;
  sessionId: string;
  pin: string;
  sessionName: string;
  finishedAt: number;
  outcome: GameResult["outcome"];
  winnerNickname: string | null;
  winningRow: number[] | null;
  stats: GameResult["stats"];
  drawnCount: number;
};

export function archiveFinishedGame(session: SessionState): void {
  if (typeof window === "undefined") return;

  const result = session.game.result;
  if (!result) return;

  const id = `${session.id}:${result.finishedAt}`;
  const entries = readEntries();
  if (entries.some((entry) => entryId(entry) === id)) return;

  const winner = result.winnerPlayerId
    ? session.players.find((player) => player.id === result.winnerPlayerId)
    : undefined;

  const entry: ArchiveEntry = {
    id,
    sessionId: session.id,
    pin: session.pin,
    sessionName: session.settings.sessionName,
    finishedAt: result.finishedAt,
    outcome: result.outcome,
    winnerNickname: winner?.nickname ?? null,
    winningRow: result.winningRow ? [...result.winningRow] : null,
    stats: result.stats,
    drawnCount: session.game.drawn.length,
  };

  const next = [...entries, entry].slice(-MAX_ENTRIES);
  try {
    window.localStorage.setItem(ARCHIVE_KEY, JSON.stringify(next));
  } catch {
    // Storage can be full or blocked; the game still finishes.
  }
}

export function removeArchivedGame(
  sessionId: string,
  finishedAt: number,
): void {
  if (typeof window === "undefined") return;

  const id = `${sessionId}:${finishedAt}`;
  const next = readEntries().filter((entry) => entryId(entry) !== id);
  try {
    window.localStorage.setItem(ARCHIVE_KEY, JSON.stringify(next));
  } catch {
    // Storage can be full or blocked; the game still resumes.
  }
}

function readEntries(): unknown[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(ARCHIVE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function entryId(entry: unknown): string | null {
  if (typeof entry !== "object" || entry === null) return null;
  const id = (entry as { id?: unknown }).id;
  return typeof id === "string" ? id : null;
}
