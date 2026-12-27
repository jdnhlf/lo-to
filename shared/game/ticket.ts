export const RANGE_MAX = 90;
export const MAX_TICKETS = 200;
export const GRIDS_PER_TICKET = 3;

export function maxTicketsForPlayer(maxTickets: number | null): number {
  return Math.min(MAX_TICKETS, maxTickets ?? MAX_TICKETS);
}
export const TICKET_ROWS = 3;
export const TICKET_COLUMNS = 5;
export const TICKET_GRID_COLUMNS = 9;

export type RandomSource = () => number;

export type TicketNumbers = number[][];

export type TicketGridRow = (number | null)[];

export type GenerateTicketOptions = {
  random?: RandomSource;
};

export type GenerateTicketsOptions = GenerateTicketOptions & {
  existing?: readonly TicketNumbers[];
};

const MAX_ATTEMPTS = 1000;

export function generateTicket(
  options: GenerateTicketOptions = {},
): TicketNumbers {
  return generateTickets(1, options)[0];
}

export function generateTickets(
  count: number,
  options: GenerateTicketsOptions = {},
): TicketNumbers[] {
  assertCount(count);

  const random = options.random ?? Math.random;
  const seen = new Set((options.existing ?? []).map(ticketKey));
  const tickets: TicketNumbers[] = [];

  for (let index = 0; index < count; index += 1) {
    const ticket = generateUniqueTicket(random, seen);
    tickets.push(ticket);
  }

  return tickets;
}

export function ticketColumn(number: number): number {
  return Math.min(Math.floor(number / 10), TICKET_GRID_COLUMNS - 1);
}

export function ticketGridRows(
  rows: readonly (readonly number[])[],
): TicketGridRow[] {
  return rows.map((row) => {
    const cells: TicketGridRow = Array.from(
      { length: TICKET_GRID_COLUMNS },
      () => null,
    );
    for (const number of row) {
      cells[ticketColumn(number)] = number;
    }
    return cells;
  });
}

export function ticketGrids(
  rows: readonly (readonly number[])[],
): TicketNumbers[] {
  const grids: TicketNumbers[] = [];
  for (let index = 0; index < rows.length; index += TICKET_ROWS) {
    grids.push(rows.slice(index, index + TICKET_ROWS).map((row) => [...row]));
  }
  return grids;
}

function generateUniqueTicket(
  random: RandomSource,
  seen: Set<string>,
): TicketNumbers {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const ticket = buildTicket(random);
    const key = ticketKey(ticket);
    if (seen.has(key)) continue;
    seen.add(key);
    return ticket;
  }

  throw new Error("Cannot generate a unique ticket for this ticket count");
}

function buildTicket(random: RandomSource): TicketNumbers {
  const numbers = shuffledNumbers(random);
  const used = new Set<number>();
  const rows: TicketNumbers = [];

  for (let rowIndex = 0; rowIndex < TICKET_ROWS; rowIndex += 1) {
    const row: number[] = [];
    const columns = new Set<number>();
    for (const number of numbers) {
      if (used.has(number)) continue;
      const column = ticketColumn(number);
      if (columns.has(column)) continue;
      used.add(number);
      columns.add(column);
      row.push(number);
      if (row.length === TICKET_COLUMNS) break;
    }
    rows.push(row.sort((left, right) => left - right));
  }

  return rows;
}

function shuffledNumbers(random: RandomSource): number[] {
  const numbers = Array.from({ length: RANGE_MAX }, (_, index) => index + 1);

  for (let index = 0; index < numbers.length - 1; index += 1) {
    const swap = index + randomIndex(random, numbers.length - index);
    const current = numbers[index];
    numbers[index] = numbers[swap];
    numbers[swap] = current;
  }

  return numbers;
}

function ticketKey(ticket: TicketNumbers): string {
  return JSON.stringify(ticket);
}

function randomIndex(random: RandomSource, size: number): number {
  const value = Math.floor(random() * size);
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), size - 1);
}

function assertCount(count: number): void {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError("count must be a non-negative integer");
  }
}
