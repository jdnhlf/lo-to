import { describe, expect, it } from "vitest";
import { readScanTarget } from "./scan-target";

const origin = "https://game.example";

describe("readScanTarget", () => {
  it("reads a same-origin ticket link", () => {
    expect(readScanTarget(`${origin}/t/abc.def`, origin)).toEqual({
      kind: "ticket",
      path: "/t/abc.def",
    });
  });

  it("reads a same-origin join link", () => {
    expect(readScanTarget(`${origin}/join?pin=123456`, origin)).toEqual({
      kind: "join",
      pin: "123456",
    });
  });

  it("reads relative paths", () => {
    expect(readScanTarget("/t/abc.def", origin)).toEqual({
      kind: "ticket",
      path: "/t/abc.def",
    });
    expect(readScanTarget("/join?pin=654321", origin)).toEqual({
      kind: "join",
      pin: "654321",
    });
  });

  it("rejects links from another origin", () => {
    expect(
      readScanTarget("https://other.example/t/abc.def", origin),
    ).toBeNull();
    expect(
      readScanTarget("https://other.example/join?pin=123456", origin),
    ).toBeNull();
  });

  it("rejects malformed pin values", () => {
    expect(readScanTarget(`${origin}/join?pin=12345`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/join?pin=1234567`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/join?pin=12345a`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/join?pin=`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/join`, origin)).toBeNull();
  });

  it("rejects arbitrary text", () => {
    expect(readScanTarget("", origin)).toBeNull();
    expect(readScanTarget("hello", origin)).toBeNull();
    expect(readScanTarget("not a link at all", origin)).toBeNull();
  });

  it("rejects paths that only look like a ticket link", () => {
    expect(readScanTarget(`${origin}/t/`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/t/abc/extra`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/tickets/abc`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/not-t/abc`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/t/abc?ref=qr`, origin)).toBeNull();
  });

  it("rejects every link when the origin is unknown", () => {
    expect(readScanTarget("/t/abc", "")).toBeNull();
  });
});
