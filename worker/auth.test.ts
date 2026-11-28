import { describe, expect, it } from "vitest";
import {
  ADMIN_SESSION_TTL_MS,
  PASSKEY_CHALLENGE_TTL_MS,
  signAdminSession,
  signPasskeyChallenge,
  verifyAdminSession,
  verifyPasskeyChallenge,
} from "./auth";

const SECRET = "test-secret";
const NOW = 1_700_000_000_000;

function tamper(token: string): string {
  const last = token.slice(-1);
  return token.slice(0, -1) + (last === "A" ? "B" : "A");
}

describe("passkey challenge tokens", () => {
  it("round-trips the challenge and purpose", async () => {
    const token = await signPasskeyChallenge(
      { purpose: "register", challenge: "challenge-value" },
      SECRET,
      NOW,
    );

    await expect(
      verifyPasskeyChallenge(token, SECRET, "register", NOW),
    ).resolves.toEqual({
      kind: "passkey-challenge",
      purpose: "register",
      challenge: "challenge-value",
      exp: NOW + PASSKEY_CHALLENGE_TTL_MS,
    });
  });

  it("refuses a token signed for another purpose", async () => {
    const token = await signPasskeyChallenge(
      { purpose: "register", challenge: "challenge-value" },
      SECRET,
      NOW,
    );

    await expect(
      verifyPasskeyChallenge(token, SECRET, "login", NOW),
    ).resolves.toBeNull();
  });

  it("refuses a tampered token or the wrong secret", async () => {
    const token = await signPasskeyChallenge(
      { purpose: "login", challenge: "challenge-value" },
      SECRET,
      NOW,
    );

    await expect(
      verifyPasskeyChallenge(tamper(token), SECRET, "login", NOW),
    ).resolves.toBeNull();
    await expect(
      verifyPasskeyChallenge(token, "another-secret", "login", NOW),
    ).resolves.toBeNull();
  });

  it("refuses a token at or past its expiry", async () => {
    const token = await signPasskeyChallenge(
      { purpose: "login", challenge: "challenge-value" },
      SECRET,
      NOW,
    );
    const expiresAt = NOW + PASSKEY_CHALLENGE_TTL_MS;

    await expect(
      verifyPasskeyChallenge(token, SECRET, "login", expiresAt - 1),
    ).resolves.not.toBeNull();
    await expect(
      verifyPasskeyChallenge(token, SECRET, "login", expiresAt),
    ).resolves.toBeNull();
  });
});

describe("admin session tokens", () => {
  it("round-trips the session window", async () => {
    const token = await signAdminSession(SECRET, NOW);

    await expect(verifyAdminSession(token, SECRET, NOW)).resolves.toEqual({
      kind: "admin-session",
      iat: NOW,
      exp: NOW + ADMIN_SESSION_TTL_MS,
    });
  });

  it("refuses a tampered token or the wrong secret", async () => {
    const token = await signAdminSession(SECRET, NOW);

    await expect(
      verifyAdminSession(tamper(token), SECRET, NOW),
    ).resolves.toBeNull();
    await expect(
      verifyAdminSession(token, "another-secret", NOW),
    ).resolves.toBeNull();
  });

  it("refuses a token at or past its expiry", async () => {
    const token = await signAdminSession(SECRET, NOW);
    const expiresAt = NOW + ADMIN_SESSION_TTL_MS;

    await expect(
      verifyAdminSession(token, SECRET, expiresAt - 1),
    ).resolves.not.toBeNull();
    await expect(
      verifyAdminSession(token, SECRET, expiresAt),
    ).resolves.toBeNull();
  });
});
