import { describe, expect, it } from "vitest";
import {
  RANGE_MAX,
  TICKET_COLUMNS,
  TICKET_GRID_COLUMNS,
  TICKET_ROWS,
  generateTicket,
  generateTickets,
  ticketColumn,
  ticketGridRows,
} from "./ticket";

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function ticketKey(ticket: number[][]) {
  return JSON.stringify(ticket);
}

describe("generateTicket", () => {
  it("fills 3 rows of 5 unique numbers", () => {
    const ticket = generateTicket({ random: seededRandom(1) });

    expect(ticket).toHaveLength(TICKET_ROWS);
    for (const row of ticket) expect(row).toHaveLength(TICKET_COLUMNS);
    expect(ticket.flat()).toHaveLength(TICKET_ROWS * TICKET_COLUMNS);
    expect(new Set(ticket.flat()).size).toBe(TICKET_ROWS * TICKET_COLUMNS);
  });

  it("sorts each row ascending", () => {
    const ticket = generateTicket({ random: seededRandom(3) });

    for (const row of ticket) {
      expect(row).toEqual(row.toSorted((left, right) => left - right));
    }
  });

  it("keeps every number inside the 90 numbers", () => {
    const ticket = generateTicket({ random: seededRandom(3) });

    expect(ticket.flat().every((number) => number >= 1)).toBe(true);
    expect(ticket.flat().every((number) => number <= RANGE_MAX)).toBe(true);
  });

  it("puts at most one number per ten-number column in each row", () => {
    const ticket = generateTicket({ random: seededRandom(8) });

    for (const row of ticket) {
      const columns = row.map(ticketColumn);
      expect(new Set(columns).size).toBe(columns.length);
    }
  });
});

describe("generateTickets", () => {
  it("never repeats a ticket in a batch", () => {
    const tickets = generateTickets(50, { random: seededRandom(4) });

    expect(new Set(tickets.map(ticketKey)).size).toBe(50);
  });

  it("avoids tickets that already exist in the session", () => {
    const random = seededRandom(6);
    const existing = generateTickets(10, { random });
    const fresh = generateTickets(10, { random, existing });
    const existingKeys = new Set(existing.map(ticketKey));

    expect(fresh.every((ticket) => !existingKeys.has(ticketKey(ticket)))).toBe(
      true,
    );
  });

  it("rejects a negative count", () => {
    expect(() => generateTickets(-1, { random: seededRandom(7) })).toThrow(
      RangeError,
    );
  });
});

describe("ticketColumn", () => {
  it("groups numbers by tens and puts 90 in the last column", () => {
    expect(ticketColumn(1)).toBe(0);
    expect(ticketColumn(9)).toBe(0);
    expect(ticketColumn(10)).toBe(1);
    expect(ticketColumn(19)).toBe(1);
    expect(ticketColumn(80)).toBe(8);
    expect(ticketColumn(90)).toBe(8);
  });
});

describe("ticketGridRows", () => {
  it("places each number in its ten-number column with blanks elsewhere", () => {
    const rows = ticketGridRows([
      [1, 12, 34, 75, 89],
      [2, 16, 42, 55, 77],
      [5, 24, 33, 67, 83],
    ]);

    expect(rows).toHaveLength(TICKET_ROWS);
    expect(rows[0]).toHaveLength(TICKET_GRID_COLUMNS);
    expect(rows[0]).toEqual([1, 12, null, 34, null, null, null, 75, 89]);
    expect(ticketGridRows([[90]])[0]).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      90,
    ]);
  });
});
