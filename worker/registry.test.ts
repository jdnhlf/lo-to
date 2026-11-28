import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  base64Url,
  signAdminSession,
  signPasskeyChallenge,
  verifyToken,
} from "./auth";
import { REGISTRY_INSTANCE_NAME } from "./registry";

const ADMIN_URL = "https://example.com/admin/credentials";
const SESSIONS_URL = "https://example.com/sessions";
const REGISTER_OPTIONS_URL =
  "https://example.com/admin/passkey/register/options";
const REGISTER_VERIFY_URL = "https://example.com/admin/passkey/register/verify";
const LOGIN_OPTIONS_URL = "https://example.com/admin/passkey/login/options";
const LOGIN_VERIFY_URL = "https://example.com/admin/passkey/login/verify";
const ADMIN_ORIGIN = "http://127.0.0.1:3000";
const TOKEN_SECRET = "test-token-secret";

type Credential = {
  id: string;
  status: string;
  issuedAt: number;
  usedAt: number | null;
  revokedAt: number | null;
  sessionId: string | null;
};

type IssueBody = { credential: Credential; token: string };
type ListBody = { credentials: Credential[] };
type SessionBody = {
  sessionId: string;
  pin: string;
  hostToken: string;
  hostPlayerId: string;
};
type CountRow = { count: number };

const ADMIN_HEADERS = {
  authorization: "Bearer test-admin",
  "content-type": "application/json",
};

const RELEASE_URL = "https://example.com/internal/release-pin";

function releasePin(
  body: unknown,
  headers: Record<string, string> = ADMIN_HEADERS,
): Promise<Response> {
  return exports.default.fetch(RELEASE_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function admin(
  body: unknown,
  headers: Record<string, string> = ADMIN_HEADERS,
): Promise<Response> {
  return exports.default.fetch(ADMIN_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function passkey(
  url: string,
  body: unknown,
  headers: Record<string, string> = ADMIN_HEADERS,
): Promise<Response> {
  return exports.default.fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function sessionHeaders(token: string): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
}

async function issueCredential(): Promise<IssueBody> {
  const response = await admin({ action: "issue" });
  return (await response.json()) as IssueBody;
}

function createSession(
  credential: string,
  headers: Record<string, string> = { "content-type": "application/json" },
): Promise<Response> {
  return exports.default.fetch(SESSIONS_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({ credential }),
  });
}

function lookupPin(pin: string, ip?: string): Promise<Response> {
  const headers: Record<string, string> = ip ? { "cf-connecting-ip": ip } : {};
  return exports.default.fetch(`${SESSIONS_URL}?pin=${pin}`, { headers });
}

function registryStub() {
  return env.RegistryServer.get(
    env.RegistryServer.idFromName(REGISTRY_INSTANCE_NAME),
  );
}

async function pinCount(): Promise<number> {
  return runInDurableObject(
    registryStub(),
    (_instance, state) =>
      state.storage.sql
        .exec<CountRow>("SELECT COUNT(*) AS count FROM pins")
        .one().count,
  );
}

function currentWindow(): number {
  const now = Date.now();
  return now - (now % 60_000);
}

async function seedRateLimit(
  bucket: string,
  windowStart: number,
  count: number,
): Promise<void> {
  await runInDurableObject(registryStub(), (_instance, state) => {
    state.storage.sql.exec(
      "INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, ?) " +
        "ON CONFLICT(bucket) DO UPDATE SET " +
        "window_start = excluded.window_start, count = excluded.count",
      bucket,
      windowStart,
      count,
    );
  });
}

async function rateLimitCount(bucket: string): Promise<number | null> {
  const row = await runInDurableObject(
    registryStub(),
    (_instance, state) =>
      state.storage.sql
        .exec<CountRow>(
          "SELECT count FROM rate_limits WHERE bucket = ?",
          bucket,
        )
        .toArray()[0],
  );
  return row?.count ?? null;
}

beforeEach(async () => {
  await admin({ action: "list" });
  await runInDurableObject(registryStub(), (_instance, state) => {
    state.storage.sql.exec("DELETE FROM credentials");
    state.storage.sql.exec("DELETE FROM pins");
    state.storage.sql.exec("DELETE FROM rate_limits");
    state.storage.sql.exec("DELETE FROM admin_passkeys");
  });
});

describe("admin credentials", () => {
  it("rejects a request with no token", async () => {
    const response = await exports.default.fetch(ADMIN_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "list" }),
    });

    expect(response.status).toBe(401);
  });

  it("rejects a request with the wrong token", async () => {
    const response = await admin(
      { action: "list" },
      {
        authorization: "Bearer wrong",
        "content-type": "application/json",
      },
    );

    expect(response.status).toBe(401);
  });

  it("issues a credential and lists it without the token", async () => {
    const issued = await issueCredential();

    const response = await admin({ action: "list" });
    const body = (await response.json()) as ListBody;

    expect(response.status).toBe(200);
    expect(body.credentials).toEqual([
      {
        id: issued.credential.id,
        status: "unused",
        issuedAt: expect.any(Number),
        usedAt: null,
        revokedAt: null,
        sessionId: null,
      },
    ]);
    expect(JSON.stringify(body)).not.toContain(issued.token);
    expect(body.credentials[0]).not.toHaveProperty("token");
  });

  it("refuses to revoke a credential that was already used", async () => {
    const { token, credential } = await issueCredential();
    expect((await createSession(token)).status).toBe(201);

    const response = await admin({ action: "revoke", id: credential.id });

    expect(response.status).toBe(409);
  });
});

describe("session creation", () => {
  it("consumes a credential and returns a session with a six-digit PIN", async () => {
    const { token } = await issueCredential();

    const response = await createSession(token);
    const body = (await response.json()) as SessionBody;

    expect(response.status).toBe(201);
    expect(body.sessionId).toMatch(/^[0-9a-f]{32}$/);
    expect(body.pin).toMatch(/^\d{6}$/);
    expect(body.hostPlayerId).toMatch(/^[0-9a-f]{32}$/);
    await expect(
      verifyToken(body.hostToken, "test-token-secret"),
    ).resolves.toMatchObject({
      sid: body.sessionId,
      role: "host",
      sub: body.hostPlayerId,
    });
  });

  it("rejects a second use with 409 and creates nothing", async () => {
    const { token } = await issueCredential();
    expect((await createSession(token)).status).toBe(201);

    const response = await createSession(token);

    expect(response.status).toBe(409);
    await expect(pinCount()).resolves.toBe(1);
  });

  it("serialises two simultaneous uses into one session", async () => {
    const { token } = await issueCredential();

    const responses = await Promise.all([
      createSession(token),
      createSession(token),
    ]);
    const statuses = responses.map((response) => response.status).sort();

    expect(statuses).toEqual([201, 409]);
    await expect(pinCount()).resolves.toBe(1);
  });

  it("rejects a revoked credential with 410", async () => {
    const { token, credential } = await issueCredential();
    const revoke = await admin({ action: "revoke", id: credential.id });
    expect(revoke.status).toBe(200);

    const response = await createSession(token);

    expect(response.status).toBe(410);
  });

  it("rejects an unknown credential with 404", async () => {
    const response = await createSession("not-a-real-credential");

    expect(response.status).toBe(404);
  });

  it("allocates a unique PIN across many sessions", async () => {
    const issued = await Promise.all(
      Array.from({ length: 30 }, () => issueCredential()),
    );
    const responses = await Promise.all(
      issued.map(({ token }) => createSession(token)),
    );
    const sessions = (await Promise.all(
      responses.map((response) => response.json()),
    )) as SessionBody[];
    const pins = sessions.map((session) => session.pin);

    expect(responses.every((response) => response.status === 201)).toBe(true);
    expect(pins.every((pin) => /^\d{6}$/.test(pin))).toBe(true);
    expect(new Set(pins).size).toBe(pins.length);
  });

  it("answers the CORS preflight", async () => {
    const response = await exports.default.fetch(SESSIONS_URL, {
      method: "OPTIONS",
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});

describe("PIN release", () => {
  it("releases an active PIN and makes the lookup fail", async () => {
    const { token } = await issueCredential();
    const session = (await (await createSession(token)).json()) as SessionBody;

    const response = await releasePin({
      pin: session.pin,
      sessionId: session.sessionId,
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ released: true });

    const lookup = await exports.default.fetch(
      `${SESSIONS_URL}?pin=${session.pin}`,
    );
    expect(lookup.status).toBe(404);
  });

  it("leaves the PIN active when the session id does not match", async () => {
    const { token } = await issueCredential();
    const session = (await (await createSession(token)).json()) as SessionBody;

    const response = await releasePin({
      pin: session.pin,
      sessionId: "another-session",
    });

    await expect(response.json()).resolves.toEqual({ released: false });
    const lookup = await exports.default.fetch(
      `${SESSIONS_URL}?pin=${session.pin}`,
    );
    expect(lookup.status).toBe(200);
  });

  it("reports false for an unknown PIN", async () => {
    const response = await releasePin({
      pin: "000000",
      sessionId: "any-session",
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ released: false });
  });

  it("rejects a release with no token", async () => {
    const { token } = await issueCredential();
    const session = (await (await createSession(token)).json()) as SessionBody;

    const response = await releasePin(
      { pin: session.pin, sessionId: session.sessionId },
      { "content-type": "application/json" },
    );

    expect(response.status).toBe(401);
    const lookup = await exports.default.fetch(
      `${SESSIONS_URL}?pin=${session.pin}`,
    );
    expect(lookup.status).toBe(200);
  });
});

describe("rate limits", () => {
  const PIN_IP = "198.51.100.7";
  const OTHER_IP = "198.51.100.8";

  async function activeSession(): Promise<SessionBody> {
    const { token } = await issueCredential();
    const response = await createSession(token);
    return (await response.json()) as SessionBody;
  }

  it("rejects a PIN lookup from an IP at the limit", async () => {
    const session = await activeSession();
    await seedRateLimit(`pin:${PIN_IP}`, currentWindow(), 300);

    const response = await lookupPin(session.pin, PIN_IP);

    expect(response.status).toBe(429);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const retryAfter = Number(response.headers.get("Retry-After"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    await expect(response.json()).resolves.toEqual({ error: "rate-limited" });
  });

  it("lets another IP look up the same PIN", async () => {
    const session = await activeSession();
    await seedRateLimit(`pin:${PIN_IP}`, currentWindow(), 300);

    const limited = await lookupPin(session.pin, PIN_IP);
    const response = await lookupPin(session.pin, OTHER_IP);

    expect(limited.status).toBe(429);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      sessionId: session.sessionId,
    });
  });

  it("resets an expired window", async () => {
    const session = await activeSession();
    await seedRateLimit(`pin:${PIN_IP}`, currentWindow() - 60_000, 300);

    const response = await lookupPin(session.pin, PIN_IP);

    expect(response.status).toBe(200);
    await expect(rateLimitCount(`pin:${PIN_IP}`)).resolves.toBe(1);
  });

  it("rejects session creation from an IP at the limit", async () => {
    const { token } = await issueCredential();
    await seedRateLimit(`create:${PIN_IP}`, currentWindow(), 60);

    const response = await createSession(token, {
      "content-type": "application/json",
      "cf-connecting-ip": PIN_IP,
    });

    expect(response.status).toBe(429);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    await expect(response.json()).resolves.toEqual({ error: "rate-limited" });
    await expect(pinCount()).resolves.toBe(0);
  });

  it("keeps the creation limit separate from the PIN limit", async () => {
    const session = await activeSession();
    await seedRateLimit(`pin:${PIN_IP}`, currentWindow(), 300);

    const created = await createSession((await issueCredential()).token, {
      "content-type": "application/json",
      "cf-connecting-ip": PIN_IP,
    });
    expect(created.status).toBe(201);

    await seedRateLimit(`create:${OTHER_IP}`, currentWindow(), 60);
    const lookup = await lookupPin(session.pin, OTHER_IP);
    expect(lookup.status).toBe(200);
  });
});

describe("passkey registration options", () => {
  type RegistrationOptionsBody = {
    options: {
      challenge: string;
      rp: { id: string; name: string };
      user: { id: string; name: string; displayName: string };
      pubKeyCredParams: Array<{ alg: number; type: string }>;
      authenticatorSelection?: {
        residentKey?: string;
        userVerification?: string;
      };
    };
    challengeToken: string;
  };

  it("rejects a request with no admin token or session", async () => {
    const response = await passkey(
      REGISTER_OPTIONS_URL,
      {},
      { "content-type": "application/json" },
    );

    expect(response.status).toBe(401);
  });

  it("returns the relying party, admin user and ES256 with ADMIN_TOKEN", async () => {
    const response = await passkey(REGISTER_OPTIONS_URL, {});
    const body = (await response.json()) as RegistrationOptionsBody;

    expect(response.status).toBe(200);
    expect(body.options.rp).toEqual({ id: "127.0.0.1", name: "Lo To" });
    expect(body.options.challenge).toEqual(expect.any(String));
    expect(body.options.challenge.length).toBeGreaterThan(0);
    expect(body.options.user).toMatchObject({
      id: base64Url(new TextEncoder().encode("lo-to-admin")),
      name: "admin",
      displayName: "Lo To admin",
    });
    expect(body.options.pubKeyCredParams).toContainEqual({
      alg: -7,
      type: "public-key",
    });
    expect(body.options.authenticatorSelection).toMatchObject({
      residentKey: "preferred",
      userVerification: "preferred",
    });
    expect(body.challengeToken).toEqual(expect.any(String));
  });

  it("accepts a valid admin session in place of the token", async () => {
    const token = await signAdminSession(TOKEN_SECRET);

    const response = await passkey(
      REGISTER_OPTIONS_URL,
      {},
      sessionHeaders(token),
    );
    const body = (await response.json()) as RegistrationOptionsBody;

    expect(response.status).toBe(200);
    expect(body.options.rp.id).toBe("127.0.0.1");
  });

  it("rejects a label longer than forty characters", async () => {
    const response = await passkey(REGISTER_OPTIONS_URL, {
      label: "x".repeat(41),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid-label" });
  });
});

describe("passkey login options", () => {
  it("returns 409 when no passkey is registered", async () => {
    const response = await passkey(
      LOGIN_OPTIONS_URL,
      {},
      { "content-type": "application/json" },
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "no-passkeys" });
  });
});

describe("passkey verification challenges", () => {
  const dummyResponse = {
    id: "credential-id",
    rawId: "credential-id",
    type: "public-key",
    response: {},
    clientExtensionResults: {},
  };

  it("refuses a tampered registration challenge token", async () => {
    const token = await signPasskeyChallenge(
      { purpose: "register", challenge: "challenge" },
      TOKEN_SECRET,
    );
    const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");

    const response = await passkey(REGISTER_VERIFY_URL, {
      response: dummyResponse,
      challengeToken: tampered,
      label: "Laptop",
    });

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: "invalid-challenge",
    });
  });

  it("refuses an expired registration challenge token", async () => {
    const token = await signPasskeyChallenge(
      { purpose: "register", challenge: "challenge" },
      TOKEN_SECRET,
      Date.now() - 6 * 60_000,
    );

    const response = await passkey(REGISTER_VERIFY_URL, {
      response: dummyResponse,
      challengeToken: token,
      label: "Laptop",
    });

    expect(response.status).toBe(401);
  });

  it("refuses a login challenge token used for registration", async () => {
    const token = await signPasskeyChallenge(
      { purpose: "login", challenge: "challenge" },
      TOKEN_SECRET,
    );

    const response = await passkey(REGISTER_VERIFY_URL, {
      response: dummyResponse,
      challengeToken: token,
      label: "Laptop",
    });

    expect(response.status).toBe(401);
  });

  it("refuses a tampered login challenge token", async () => {
    const token = await signPasskeyChallenge(
      { purpose: "login", challenge: "challenge" },
      TOKEN_SECRET,
    );
    const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");

    const response = await passkey(LOGIN_VERIFY_URL, {
      response: dummyResponse,
      challengeToken: tampered,
    });

    expect(response.status).toBe(401);
  });
});

describe("admin session on credentials", () => {
  it("issues and lists a credential with a valid session", async () => {
    const token = await signAdminSession(TOKEN_SECRET);
    const headers = sessionHeaders(token);

    const issuedResponse = await admin({ action: "issue" }, headers);
    const issued = (await issuedResponse.json()) as IssueBody;

    expect(issuedResponse.status).toBe(201);

    const listResponse = await admin({ action: "list" }, headers);
    const list = (await listResponse.json()) as ListBody;

    expect(listResponse.status).toBe(200);
    expect(list.credentials.map((credential) => credential.id)).toEqual([
      issued.credential.id,
    ]);
  });

  it("rejects an expired session", async () => {
    const token = await signAdminSession(
      TOKEN_SECRET,
      Date.now() - 31 * 60_000,
    );

    const response = await admin({ action: "list" }, sessionHeaders(token));

    expect(response.status).toBe(401);
  });

  it("rejects a tampered session", async () => {
    const token = await signAdminSession(TOKEN_SECRET);
    const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");

    const response = await admin({ action: "list" }, sessionHeaders(tampered));

    expect(response.status).toBe(401);
  });

  it("keeps PIN release on ADMIN_TOKEN only", async () => {
    const token = await signAdminSession(TOKEN_SECRET);

    const response = await releasePin(
      { pin: "000000", sessionId: "any-session" },
      sessionHeaders(token),
    );

    expect(response.status).toBe(401);
  });
});

describe("admin CORS", () => {
  for (const url of [
    REGISTER_OPTIONS_URL,
    REGISTER_VERIFY_URL,
    LOGIN_OPTIONS_URL,
    LOGIN_VERIFY_URL,
    ADMIN_URL,
  ]) {
    it(`allows ${new URL(url).pathname} from ADMIN_ORIGIN`, async () => {
      const response = await exports.default.fetch(url, {
        method: "OPTIONS",
        headers: {
          origin: ADMIN_ORIGIN,
          "access-control-request-method": "POST",
        },
      });

      expect(response.status).toBe(204);
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
        ADMIN_ORIGIN,
      );
      expect(response.headers.get("Vary")).toBe("Origin");
      expect(response.headers.get("Access-Control-Allow-Methods")).toBe(
        "GET, POST, OPTIONS",
      );
      expect(response.headers.get("Access-Control-Allow-Headers")).toBe(
        "Authorization, Content-Type",
      );
    });

    it(`omits the allow origin for ${new URL(url).pathname} from another origin`, async () => {
      const response = await exports.default.fetch(url, {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" },
      });

      expect(response.status).toBe(204);
      expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(response.headers.get("Vary")).toBe("Origin");
    });
  }
});

describe("passkey rate limits", () => {
  const PASSKEY_IP = "198.51.100.9";

  it("rejects login options from an IP at the limit", async () => {
    await seedRateLimit(
      `passkey-login-options:${PASSKEY_IP}`,
      currentWindow(),
      30,
    );

    const response = await passkey(
      LOGIN_OPTIONS_URL,
      {},
      { "content-type": "application/json", "cf-connecting-ip": PASSKEY_IP },
    );

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({ error: "rate-limited" });
  });

  it("rejects login verification from an IP at the limit", async () => {
    await seedRateLimit(
      `passkey-login-verify:${PASSKEY_IP}`,
      currentWindow(),
      30,
    );

    const response = await passkey(
      LOGIN_VERIFY_URL,
      { response: { id: "credential-id" }, challengeToken: "token" },
      { "content-type": "application/json", "cf-connecting-ip": PASSKEY_IP },
    );

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({ error: "rate-limited" });
  });

  it("keeps the login limit separate from the PIN limit", async () => {
    await seedRateLimit(`pin:${PASSKEY_IP}`, currentWindow(), 300);

    const response = await passkey(
      LOGIN_OPTIONS_URL,
      {},
      { "content-type": "application/json", "cf-connecting-ip": PASSKEY_IP },
    );

    expect(response.status).toBe(409);
  });
});

describe("credential storage", () => {
  it("stores a hash instead of the raw token", async () => {
    const { token } = await issueCredential();

    const rows = await runInDurableObject(registryStub(), (_instance, state) =>
      state.storage.sql.exec("SELECT * FROM credentials").toArray(),
    );

    expect(rows).toHaveLength(1);
    expect(String(rows[0].token_hash)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("rejects a tampered host token", async () => {
    const { token } = await issueCredential();
    const response = await createSession(token);
    const body = (await response.json()) as SessionBody;

    const tampered =
      body.hostToken.slice(0, -1) + (body.hostToken.endsWith("A") ? "B" : "A");

    await expect(
      verifyToken(tampered, "test-token-secret"),
    ).resolves.toBeNull();
    await expect(
      verifyToken(body.hostToken, "another-secret"),
    ).resolves.toBeNull();
  });
});
