export const RANGE_MIN = 20;
export const RANGE_MAX = 90;
export const TICKET_ROWS = 4;
export const TICKET_COLUMNS = 5;
export const TICKET_SIZE = TICKET_ROWS * TICKET_COLUMNS;

export type RandomSource = () => number;

export type TicketNumbers = number[][];

export type GenerateTicketOptions = {
  rangeTop: number;
  random?: RandomSource;
};

export type GenerateTicketsOptions = GenerateTicketOptions & {
  existing?: readonly TicketNumbers[];
};

const MAX_ATTEMPTS = 1000;

export function generateTicket(options: GenerateTicketOptions): TicketNumbers {
  return generateTickets(1, options)[0];
}

export function generateTickets(
  count: number,
  options: GenerateTicketsOptions,
): TicketNumbers[] {
  assertCount(count);
  assertRange(options.rangeTop);

  const random = options.random ?? Math.random;
  const seen = new Set((options.existing ?? []).map(ticketKey));
  const tickets: TicketNumbers[] = [];

  for (let index = 0; index < count; index += 1) {
    const ticket = generateUniqueTicket(options.rangeTop, random, seen);
    tickets.push(ticket);
  }

  return tickets;
}

function generateUniqueTicket(
  rangeTop: number,
  random: RandomSource,
  seen: Set<string>,
): TicketNumbers {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const ticket = buildTicket(rangeTop, random);
    const key = ticketKey(ticket);
    if (seen.has(key)) continue;
    seen.add(key);
    return ticket;
  }

  throw new Error(
    "Cannot generate a unique ticket for this range and ticket count",
  );
}

function buildTicket(rangeTop: number, random: RandomSource): TicketNumbers {
  const numbers = Array.from({ length: rangeTop }, (_, index) => index + 1);

  for (let index = 0; index < TICKET_SIZE; index += 1) {
    const swap = index + randomIndex(random, rangeTop - index);
    const current = numbers[index];
    numbers[index] = numbers[swap];
    numbers[swap] = current;
  }

  return Array.from({ length: TICKET_ROWS }, (_, row) =>
    numbers
      .slice(row * TICKET_COLUMNS, (row + 1) * TICKET_COLUMNS)
      .sort((left, right) => left - right),
  );
}

function ticketKey(ticket: TicketNumbers): string {
  return JSON.stringify(ticket);
}

function randomIndex(random: RandomSource, size: number): number {
  const value = Math.floor(random() * size);
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), size - 1);
}

function assertRange(rangeTop: number): void {
  if (
    !Number.isInteger(rangeTop) ||
    rangeTop < RANGE_MIN ||
    rangeTop > RANGE_MAX
  ) {
    throw new RangeError(
      `rangeTop must be an integer from ${RANGE_MIN} to ${RANGE_MAX}`,
    );
  }
}

function assertCount(count: number): void {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError("count must be a non-negative integer");
  }
}
