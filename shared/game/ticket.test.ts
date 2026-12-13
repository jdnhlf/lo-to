import { describe, expect, it } from "vitest";
import {
  RANGE_MAX,
  RANGE_MIN,
  TICKET_COLUMNS,
  TICKET_ROWS,
  generateTicket,
  generateTickets,
} from "./ticket";

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function sortedNumbers(ticket: number[][]) {
  return ticket.flat().sort((left, right) => left - right);
}

function ticketKey(ticket: number[][]) {
  return JSON.stringify(ticket);
}

describe("generateTicket", () => {
  it("fills 4 rows of 5 unique numbers", () => {
    const ticket = generateTicket({
      rangeTop: RANGE_MAX,
      random: seededRandom(1),
    });

    expect(ticket).toHaveLength(TICKET_ROWS);
    for (const row of ticket) expect(row).toHaveLength(TICKET_COLUMNS);
    expect(ticket.flat()).toHaveLength(20);
    expect(new Set(ticket.flat()).size).toBe(20);
  });

  it("sorts each row ascending", () => {
    const ticket = generateTicket({
      rangeTop: RANGE_MAX,
      random: seededRandom(3),
    });

    for (const row of ticket) {
      expect(row).toEqual(row.toSorted((left, right) => left - right));
    }
  });

  it("uses every number when the range is exactly the ticket size", () => {
    const ticket = generateTicket({
      rangeTop: RANGE_MIN,
      random: seededRandom(2),
    });

    expect(sortedNumbers(ticket)).toEqual(
      Array.from({ length: RANGE_MIN }, (_, index) => index + 1),
    );
  });

  it("keeps every number inside the 90 range", () => {
    const ticket = generateTicket({
      rangeTop: RANGE_MAX,
      random: seededRandom(3),
    });

    expect(ticket.flat().every((number) => number >= 1)).toBe(true);
    expect(ticket.flat().every((number) => number <= RANGE_MAX)).toBe(true);
  });

  it("rejects a range outside the host limits", () => {
    expect(() => generateTicket({ rangeTop: RANGE_MIN - 1 })).toThrow(
      RangeError,
    );
    expect(() => generateTicket({ rangeTop: RANGE_MAX + 1 })).toThrow(
      RangeError,
    );
    expect(() => generateTicket({ rangeTop: 90.5 })).toThrow(RangeError);
  });
});

describe("generateTickets", () => {
  it("never repeats a ticket in a batch", () => {
    const tickets = generateTickets(50, {
      rangeTop: RANGE_MAX,
      random: seededRandom(4),
    });

    expect(new Set(tickets.map(ticketKey)).size).toBe(50);
  });

  it("generates distinct layouts at the smallest range", () => {
    const tickets = generateTickets(10, {
      rangeTop: RANGE_MIN,
      random: seededRandom(5),
    });

    expect(new Set(tickets.map(ticketKey)).size).toBe(10);
    expect(
      tickets.every((ticket) => new Set(ticket.flat()).size === RANGE_MIN),
    ).toBe(true);
  });

  it("avoids tickets that already exist in the session", () => {
    const random = seededRandom(6);
    const existing = generateTickets(10, { rangeTop: RANGE_MAX, random });
    const fresh = generateTickets(10, {
      rangeTop: RANGE_MAX,
      random,
      existing,
    });
    const existingKeys = new Set(existing.map(ticketKey));

    expect(fresh.every((ticket) => !existingKeys.has(ticketKey(ticket)))).toBe(
      true,
    );
  });

  it("rejects a negative count", () => {
    expect(() =>
      generateTickets(-1, { rangeTop: RANGE_MAX, random: seededRandom(7) }),
    ).toThrow(RangeError);
  });
});
