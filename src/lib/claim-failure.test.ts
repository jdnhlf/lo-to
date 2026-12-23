import { describe, expect, it } from "vitest";
import { claimFailureHref, readClaimFailure } from "./claim-failure";

describe("claim failure links", () => {
  it("round-trips a claimed ticket owner", () => {
    const href = claimFailureHref("123456", {
      reason: "claimed",
      ownerNickname: "Mai",
    });
    const params = new URL(href, "https://example.test").searchParams;

    expect(params.get("pin")).toBe("123456");
    expect(readClaimFailure(params)).toEqual({
      reason: "claimed",
      ownerNickname: "Mai",
    });
  });

  it("omits the owner when there is none", () => {
    const href = claimFailureHref("123456", {
      reason: "revoked",
      ownerNickname: null,
    });
    const params = new URL(href, "https://example.test").searchParams;

    expect(params.has("owner")).toBe(false);
    expect(readClaimFailure(params)).toEqual({
      reason: "revoked",
      ownerNickname: null,
    });
  });

  it("ignores unknown failure reasons", () => {
    expect(
      readClaimFailure(new URLSearchParams("claimError=other")),
    ).toBeNull();
    expect(readClaimFailure(new URLSearchParams(""))).toBeNull();
  });
});
