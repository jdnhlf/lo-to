import { describe, expect, it } from "vitest";
import { readTicketLink } from "./ticket-link";

function token(payload: unknown): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return `${body}.signature`;
}

describe("readTicketLink", () => {
  it("reads the PIN and ticket id from a ticket token", () => {
    const value = token({
      kind: "ticket",
      sid: "session",
      tid: "ticket-1",
      pin: "123456",
      iat: 1,
    });

    expect(readTicketLink(value)).toEqual({
      pin: "123456",
      ticketId: "ticket-1",
    });
  });

  it("rejects a payload that is not a ticket", () => {
    const value = token({
      sid: "session",
      role: "player",
      sub: "player-1",
      iat: 1,
    });

    expect(readTicketLink(value)).toBeNull();
  });

  it("rejects a ticket payload with missing fields", () => {
    expect(
      readTicketLink(token({ kind: "ticket", tid: "ticket-1" })),
    ).toBeNull();
  });

  it("rejects a PIN that is not six digits", () => {
    expect(
      readTicketLink(token({ kind: "ticket", tid: "ticket-1", pin: "12345" })),
    ).toBeNull();
    expect(
      readTicketLink(token({ kind: "ticket", tid: "ticket-1", pin: "12345a" })),
    ).toBeNull();
  });

  it("rejects a token without a payload", () => {
    expect(readTicketLink("")).toBeNull();
    expect(readTicketLink("not-a-token")).toBeNull();
  });

  it("rejects a payload that is not JSON", () => {
    expect(readTicketLink("aaaa.signature")).toBeNull();
  });
});
