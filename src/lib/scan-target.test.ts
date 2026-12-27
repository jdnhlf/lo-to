import { describe, expect, it } from "vitest";
import { readScanTarget } from "./scan-target";

const origin = "https://game.example";

describe("readScanTarget", () => {
  it("reads a same-origin join link", () => {
    expect(readScanTarget(`${origin}/j?pin=123456`, origin)).toEqual({
      kind: "join",
      pin: "123456",
    });
  });

  it("reads a same-origin player link", () => {
    expect(
      readScanTarget(`${origin}/j?pin=123456&player=player-1`, origin),
    ).toEqual({
      kind: "player",
      pin: "123456",
      playerId: "player-1",
    });
  });

  it("reads relative paths", () => {
    expect(readScanTarget("/j?pin=654321", origin)).toEqual({
      kind: "join",
      pin: "654321",
    });
    expect(readScanTarget("/j?pin=654321&player=abc", origin)).toEqual({
      kind: "player",
      pin: "654321",
      playerId: "abc",
    });
  });

  it("rejects links from another origin", () => {
    expect(
      readScanTarget("https://other.example/j?pin=123456", origin),
    ).toBeNull();
    expect(
      readScanTarget("https://other.example/j?pin=123456&player=abc", origin),
    ).toBeNull();
  });

  it("rejects malformed pin and player values", () => {
    expect(readScanTarget(`${origin}/j?pin=12345`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/j?pin=1234567`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/j?pin=12345a`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/j?pin=`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/j`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/j?pin=123456&player=`, origin)).toBeNull();
  });

  it("rejects arbitrary text", () => {
    expect(readScanTarget("", origin)).toBeNull();
    expect(readScanTarget("hello", origin)).toBeNull();
    expect(readScanTarget("not a link at all", origin)).toBeNull();
  });

  it("rejects old ticket links and other paths", () => {
    expect(readScanTarget(`${origin}/t/abc.def`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/t/`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/t/abc/extra`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/tickets/abc`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/not-t/abc`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/j?pin=123456#frag`, origin)).toBeNull();
    expect(readScanTarget(`${origin}/j/extra?pin=123456`, origin)).toBeNull();
  });

  it("rejects every link when the origin is unknown", () => {
    expect(readScanTarget("/j?pin=123456", "")).toBeNull();
  });
});
