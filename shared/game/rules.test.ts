import { describe, expect, it } from "vitest";
import {
  drawNext,
  drawPool,
  gameStats,
  isRowComplete,
  ticketStatus,
  verifyClaim,
} from "./rules";

const rows = [
  [1, 2, 3, 4, 5],
  [6, 7, 8, 9, 10],
  [11, 12, 13, 14, 15],
  [16, 17, 18, 19, 20],
];

describe("isRowComplete", () => {
  it("is true only when every number in the row was drawn", () => {
    expect(isRowComplete(rows[0], [1, 2, 3, 4, 5])).toBe(true);
    expect(isRowComplete(rows[0], [1, 2, 3, 4])).toBe(false);
    expect(isRowComplete([], [])).toBe(false);
  });
});

describe("verifyClaim", () => {
  it("verifies a row whose numbers were all drawn", () => {
    expect(verifyClaim(rows, [1, 2, 3, 4, 5, 24, 35], 0)).toEqual({
      verified: true,
      rowIndex: 0,
      row: [1, 2, 3, 4, 5],
      missing: [],
    });
  });

  it("fails a claim with an undrawn number in the row", () => {
    expect(verifyClaim(rows, [1, 2, 3, 4], 0)).toEqual({
      verified: false,
      rowIndex: 0,
      row: [1, 2, 3, 4, 5],
      missing: [5],
    });
  });

  it("judges a claim only on drawn numbers, not on marks", () => {
    const fullyMarked = rows.flat();
    const claim = verifyClaim(rows, [6, 7, 8, 9, 10], 0);

    expect(fullyMarked).toHaveLength(20);
    expect(claim.verified).toBe(false);
    expect(claim.missing).toEqual([1, 2, 3, 4, 5]);
  });

  it("fails a claim for a row that does not exist", () => {
    expect(verifyClaim(rows, rows.flat(), 9).verified).toBe(false);
  });
});

describe("ticketStatus", () => {
  it("reports complete and one-away rows", () => {
    const status = ticketStatus(rows, [1, 2, 3, 4, 5, 6, 7, 8, 9]);

    expect(status.completedRows).toEqual([0]);
    expect(status.oneAwayRows).toEqual([1]);
    expect(status.rows[0]).toEqual({
      rowIndex: 0,
      complete: true,
      oneAway: false,
      missing: [],
    });
    expect(status.rows[1]).toEqual({
      rowIndex: 1,
      complete: false,
      oneAway: true,
      missing: [10],
    });
  });
});

describe("gameStats", () => {
  it("counts tickets in play, one away and with a completed row", () => {
    const tickets = [
      { rows: [[1, 2, 3, 4, 5]] },
      { rows: [[1, 2, 3, 4, 6]] },
      { rows: [[21, 22, 23, 24, 25]] },
    ];

    expect(gameStats(tickets, [1, 2, 3, 4, 5])).toEqual({
      drawsTaken: 5,
      ticketsInPlay: 3,
      ticketsOneAway: 1,
      ticketsWithCompletedRow: 1,
    });
  });

  it("counts a ticket in both totals when it has a complete and a one-away row", () => {
    const tickets = [
      {
        rows: [
          [1, 2, 3, 4, 5],
          [6, 7, 8, 9, 10],
        ],
      },
    ];

    expect(gameStats(tickets, [1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual({
      drawsTaken: 9,
      ticketsInPlay: 1,
      ticketsOneAway: 1,
      ticketsWithCompletedRow: 1,
    });
  });

  it("returns zero totals for no tickets", () => {
    expect(gameStats([], [])).toEqual({
      drawsTaken: 0,
      ticketsInPlay: 0,
      ticketsOneAway: 0,
      ticketsWithCompletedRow: 0,
    });
  });
});

describe("drawPool", () => {
  it("starts with the full 20-number range", () => {
    expect(drawPool(20)).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 1),
    );
  });

  it("excludes numbers already drawn", () => {
    const pool = drawPool(90, [1, 45, 90]);

    expect(pool).toHaveLength(87);
    expect(pool).not.toContain(1);
    expect(pool).not.toContain(45);
    expect(pool).not.toContain(90);
  });
});

describe("drawNext", () => {
  it("returns the drawn number and the remaining pool", () => {
    expect(drawNext([1, 2, 3], () => 0)).toEqual({
      number: 1,
      pool: [2, 3],
    });
  });

  it("returns no next number when the pool is exhausted", () => {
    let pool = drawPool(20);

    for (let index = 0; index < 20; index += 1) {
      const result = drawNext(pool, () => 0.5);
      if (!result) throw new Error("Expected a number from a non-empty pool");
      pool = result.pool;
    }

    expect(pool).toEqual([]);
    expect(drawNext(pool)).toBeNull();
  });
});
