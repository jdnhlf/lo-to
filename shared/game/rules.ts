import type { RandomSource } from "./ticket";

export type TicketRows = readonly (readonly number[])[];
export type TicketLike = { rows: TicketRows };

export type RowStatus = {
  rowIndex: number;
  complete: boolean;
  oneAway: boolean;
  missing: number[];
};

export type TicketStatus = {
  rows: RowStatus[];
  completedRows: number[];
  oneAwayRows: number[];
};

export type ClaimVerification = {
  verified: boolean;
  rowIndex: number;
  row: number[];
  missing: number[];
};

export type GameStats = {
  drawsTaken: number;
  ticketsInPlay: number;
  ticketsOneAway: number;
  ticketsWithCompletedRow: number;
};

export type DrawResult = {
  number: number;
  pool: number[];
};

export function isRowComplete(
  row: readonly number[],
  drawn: readonly number[],
): boolean {
  const drawnSet = new Set(drawn);
  return row.length > 0 && row.every((number) => drawnSet.has(number));
}

export function ticketStatus(
  rows: TicketRows,
  drawn: readonly number[],
): TicketStatus {
  const drawnSet = new Set(drawn);
  const statuses = rows.map((row, rowIndex) =>
    rowStatus(row, rowIndex, drawnSet),
  );

  return {
    rows: statuses,
    completedRows: statuses
      .filter((row) => row.complete)
      .map((row) => row.rowIndex),
    oneAwayRows: statuses
      .filter((row) => row.oneAway)
      .map((row) => row.rowIndex),
  };
}

export function verifyClaim(
  rows: TicketRows,
  drawn: readonly number[],
  rowIndex: number,
): ClaimVerification {
  const row = rows[rowIndex];
  if (!row) {
    return { verified: false, rowIndex, row: [], missing: [] };
  }

  const drawnSet = new Set(drawn);
  const missing = row.filter((number) => !drawnSet.has(number));

  return {
    verified: row.length > 0 && missing.length === 0,
    rowIndex,
    row: [...row],
    missing,
  };
}

export function gameStats(
  tickets: readonly TicketLike[],
  drawn: readonly number[],
): GameStats {
  const drawnSet = new Set(drawn);
  let ticketsOneAway = 0;
  let ticketsWithCompletedRow = 0;

  for (const ticket of tickets) {
    const statuses = ticket.rows.map((row, rowIndex) =>
      rowStatus(row, rowIndex, drawnSet),
    );
    if (statuses.some((row) => row.complete)) ticketsWithCompletedRow += 1;
    if (statuses.some((row) => row.oneAway)) ticketsOneAway += 1;
  }

  return {
    drawsTaken: drawn.length,
    ticketsInPlay: tickets.length,
    ticketsOneAway,
    ticketsWithCompletedRow,
  };
}

export function drawPool(
  rangeTop: number,
  drawn: readonly number[] = [],
): number[] {
  const drawnSet = new Set(drawn);
  const pool: number[] = [];

  for (let number = 1; number <= rangeTop; number += 1) {
    if (!drawnSet.has(number)) pool.push(number);
  }

  return pool;
}

export function drawNext(
  pool: readonly number[],
  random: RandomSource = Math.random,
): DrawResult | null {
  if (pool.length === 0) return null;

  const index = randomIndex(random, pool.length);
  return {
    number: pool[index],
    pool: pool.filter((_, position) => position !== index),
  };
}

function rowStatus(
  row: readonly number[],
  rowIndex: number,
  drawn: ReadonlySet<number>,
): RowStatus {
  const missing = row.filter((number) => !drawn.has(number));

  return {
    rowIndex,
    complete: row.length > 0 && missing.length === 0,
    oneAway: row.length > 0 && missing.length === 1,
    missing,
  };
}

function randomIndex(random: RandomSource, size: number): number {
  const value = Math.floor(random() * size);
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), size - 1);
}
