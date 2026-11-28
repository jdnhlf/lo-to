import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { DurableObject } from "cloudflare:workers";
import {
  base64Url,
  fromBase64Url,
  generateCredential,
  hashToken,
  signAdminSession,
  signPasskeyChallenge,
  signToken,
  verifyAdminSession,
  verifyPasskeyChallenge,
} from "./auth";

export const REGISTRY_INSTANCE_NAME = "registry";

const MAX_PIN_ATTEMPTS = 100;
const PIN_RANGE = 1_000_000;
const RATE_WINDOW_MS = 60_000;
const PIN_RATE_LIMIT = 300;
const CREATE_RATE_LIMIT = 60;
const PASSKEY_LOGIN_RATE_LIMIT = 30;
const RP_NAME = "Lo To";
const ADMIN_USER_NAME = "admin";
const ADMIN_USER_DISPLAY_NAME = "Lo To admin";
const ADMIN_USER_ID = Uint8Array.from(new TextEncoder().encode("lo-to-admin"));
const SUPPORTED_ALGORITHMS = [-7, -257];
const MAX_LABEL_LENGTH = 40;
const DEFAULT_LABEL = "Passkey";

const SESSION_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

type PasskeyRoute =
  | "/admin/passkey/register/options"
  | "/admin/passkey/register/verify"
  | "/admin/passkey/login/options"
  | "/admin/passkey/login/verify";

const PASSKEY_ROUTES = new Set<string>([
  "/admin/passkey/register/options",
  "/admin/passkey/register/verify",
  "/admin/passkey/login/options",
  "/admin/passkey/login/verify",
]);

type CredentialStatus = "unused" | "used" | "revoked";

type CredentialRow = {
  id: string;
  token_hash: string;
  status: CredentialStatus;
  issued_at: number;
  used_at: number | null;
  revoked_at: number | null;
  session_id: string | null;
};

type PinRow = {
  pin: string;
  session_id: string;
  status: string;
};

type RateLimitRow = {
  window_start: number;
  count: number;
};

type AdminPasskeyRow = {
  id: string;
  public_key: string;
  counter: number;
  transports: string;
  label: string;
  created_at: number;
  last_used_at: number | null;
};

type AdminOrigin = {
  origin: string;
  rpID: string;
};

export class RegistryServer extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    this.ensureSchema();

    const { pathname } = new URL(request.url);
    if (pathname === "/admin/credentials" || PASSKEY_ROUTES.has(pathname)) {
      const cors = this.corsHeaders(request);
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: cors });
      }
      const response =
        pathname === "/admin/credentials"
          ? await this.handleAdminCredentials(request)
          : await this.handlePasskey(request, pathname as PasskeyRoute, cors);
      return withHeaders(response, cors);
    }
    if (pathname === "/sessions") {
      if (request.method === "GET") return this.handleLookupPin(request);
      return this.handleCreateSession(request);
    }
    if (pathname === "/internal/release-pin") {
      return this.handleReleasePin(request);
    }
    return json({ error: "not-found" }, 404);
  }

  private ensureSchema(): void {
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS credentials (" +
        "id TEXT PRIMARY KEY, " +
        "token_hash TEXT NOT NULL UNIQUE, " +
        "status TEXT NOT NULL, " +
        "issued_at INTEGER NOT NULL, " +
        "used_at INTEGER, " +
        "revoked_at INTEGER, " +
        "session_id TEXT)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS pins (" +
        "pin TEXT PRIMARY KEY, " +
        "session_id TEXT NOT NULL, " +
        "status TEXT NOT NULL, " +
        "created_at INTEGER NOT NULL, " +
        "released_at INTEGER)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS rate_limits (" +
        "bucket TEXT PRIMARY KEY, " +
        "window_start INTEGER NOT NULL, " +
        "count INTEGER NOT NULL)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS admin_passkeys (" +
        "id TEXT PRIMARY KEY, " +
        "public_key TEXT NOT NULL, " +
        "counter INTEGER NOT NULL, " +
        "transports TEXT NOT NULL, " +
        "label TEXT NOT NULL, " +
        "created_at INTEGER NOT NULL, " +
        "last_used_at INTEGER)",
    );
  }

  private checkRateLimit(
    bucket: string,
    limit: number,
    headers: Record<string, string> = SESSION_CORS_HEADERS,
  ): Response | null {
    const now = Date.now();
    const windowStart = now - (now % RATE_WINDOW_MS);
    const sql = this.ctx.storage.sql;
    const row = sql
      .exec<RateLimitRow>(
        "SELECT window_start, count FROM rate_limits WHERE bucket = ?",
        bucket,
      )
      .toArray()[0];

    if (!row || row.window_start !== windowStart) {
      sql.exec(
        "INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1) " +
          "ON CONFLICT(bucket) DO UPDATE SET " +
          "window_start = excluded.window_start, count = 1",
        bucket,
        windowStart,
      );
      return null;
    }

    if (row.count >= limit) {
      const retryAfter = Math.ceil((windowStart + RATE_WINDOW_MS - now) / 1000);
      return json({ error: "rate-limited" }, 429, {
        ...headers,
        "Retry-After": String(retryAfter),
      });
    }

    sql.exec(
      "UPDATE rate_limits SET count = count + 1 WHERE bucket = ?",
      bucket,
    );
    return null;
  }

  private async handleAdminCredentials(request: Request): Promise<Response> {
    if (!(await this.isAdminRequest(request))) {
      return json({ error: "unauthorized" }, 401);
    }
    if (request.method !== "POST") {
      return json({ error: "method-not-allowed" }, 405);
    }

    const body = await readJson(request);
    if (!body) return json({ error: "invalid-body" }, 400);

    if (body.action === "issue") return this.issueCredential();
    if (body.action === "list") return this.listCredentials();
    if (body.action === "revoke") return this.revokeCredential(body.id);
    return json({ error: "unknown-action" }, 400);
  }

  private async handlePasskey(
    request: Request,
    route: PasskeyRoute,
    cors: Record<string, string>,
  ): Promise<Response> {
    if (request.method !== "POST") {
      return json({ error: "method-not-allowed" }, 405);
    }

    const config = readAdminOrigin(this.env.ADMIN_ORIGIN);
    const secret = this.env.TOKEN_SECRET;
    if (!config || !secret) {
      return json({ error: "server-misconfigured" }, 500);
    }

    if (
      (route === "/admin/passkey/register/options" ||
        route === "/admin/passkey/register/verify") &&
      !(await this.isAdminRequest(request))
    ) {
      return json({ error: "unauthorized" }, 401);
    }

    if (route === "/admin/passkey/register/options") {
      return this.registerOptions(request, config, secret);
    }
    if (route === "/admin/passkey/register/verify") {
      return this.registerVerify(request, config, secret);
    }

    const limited = this.checkRateLimit(
      `passkey-login-${route === "/admin/passkey/login/options" ? "options" : "verify"}:${clientIp(request)}`,
      PASSKEY_LOGIN_RATE_LIMIT,
      cors,
    );
    if (limited) return limited;

    return route === "/admin/passkey/login/options"
      ? this.loginOptions(config, secret)
      : this.loginVerify(request, config, secret);
  }

  private async registerOptions(
    request: Request,
    config: AdminOrigin,
    secret: string,
  ): Promise<Response> {
    const body = await readOptionalJson(request);
    if (!body) return json({ error: "invalid-body" }, 400);
    const label = normaliseLabel(body.label);
    if (label === null) return json({ error: "invalid-label" }, 400);

    const existing = this.ctx.storage.sql
      .exec<AdminPasskeyRow>("SELECT id, transports FROM admin_passkeys")
      .toArray();

    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: config.rpID,
      userName: ADMIN_USER_NAME,
      userDisplayName: ADMIN_USER_DISPLAY_NAME,
      userID: ADMIN_USER_ID,
      attestationType: "none",
      excludeCredentials: existing.map((row) => ({
        id: row.id,
        transports: parseTransports(row.transports),
      })),
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "preferred",
      },
      supportedAlgorithmIDs: SUPPORTED_ALGORITHMS,
    });

    const challengeToken = await signPasskeyChallenge(
      { purpose: "register", challenge: options.challenge },
      secret,
    );

    return json({ options, challengeToken });
  }

  private async registerVerify(
    request: Request,
    config: AdminOrigin,
    secret: string,
  ): Promise<Response> {
    const body = await readJson(request);
    if (!body || !isCredentialResponse(body.response)) {
      return json({ error: "invalid-body" }, 400);
    }
    const label = normaliseLabel(body.label);
    if (label === null) return json({ error: "invalid-label" }, 400);
    if (typeof body.challengeToken !== "string") {
      return json({ error: "invalid-challenge" }, 401);
    }

    const challenge = await verifyPasskeyChallenge(
      body.challengeToken,
      secret,
      "register",
    );
    if (!challenge) {
      return json({ error: "invalid-challenge" }, 401);
    }

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.response as unknown as RegistrationResponseJSON,
        expectedChallenge: challenge.challenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpID,
        requireUserVerification: true,
        supportedAlgorithmIDs: SUPPORTED_ALGORITHMS,
      });
    } catch {
      return json({ error: "verification-failed" }, 400);
    }
    if (!verification.verified || !verification.registrationInfo) {
      return json({ error: "verification-failed" }, 400);
    }

    const { credential } = verification.registrationInfo;
    const now = Date.now();
    this.ctx.storage.sql.exec(
      "INSERT INTO admin_passkeys " +
        "(id, public_key, counter, transports, label, created_at, last_used_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, NULL) " +
        "ON CONFLICT(id) DO UPDATE SET " +
        "public_key = excluded.public_key, " +
        "counter = excluded.counter, " +
        "transports = excluded.transports, " +
        "label = excluded.label",
      credential.id,
      base64Url(credential.publicKey),
      credential.counter,
      JSON.stringify(credential.transports ?? []),
      label,
      now,
    );

    return json({ token: await signAdminSession(secret) });
  }

  private async loginOptions(
    config: AdminOrigin,
    secret: string,
  ): Promise<Response> {
    const rows = this.ctx.storage.sql
      .exec<AdminPasskeyRow>("SELECT * FROM admin_passkeys ORDER BY created_at")
      .toArray();
    if (rows.length === 0) return json({ error: "no-passkeys" }, 409);

    const options = await generateAuthenticationOptions({
      rpID: config.rpID,
      allowCredentials: rows.map((row) => ({
        id: row.id,
        transports: parseTransports(row.transports),
      })),
      userVerification: "required",
    });

    const challengeToken = await signPasskeyChallenge(
      { purpose: "login", challenge: options.challenge },
      secret,
    );

    return json({ options, challengeToken });
  }

  private async loginVerify(
    request: Request,
    config: AdminOrigin,
    secret: string,
  ): Promise<Response> {
    const body = await readJson(request);
    if (!body || !isCredentialResponse(body.response)) {
      return json({ error: "invalid-body" }, 400);
    }
    if (typeof body.challengeToken !== "string") {
      return json({ error: "invalid-challenge" }, 401);
    }

    const challenge = await verifyPasskeyChallenge(
      body.challengeToken,
      secret,
      "login",
    );
    if (!challenge) {
      return json({ error: "invalid-challenge" }, 401);
    }

    const response = body.response as unknown as AuthenticationResponseJSON;
    const row = this.ctx.storage.sql
      .exec<AdminPasskeyRow>(
        "SELECT * FROM admin_passkeys WHERE id = ?",
        response.id,
      )
      .toArray()[0];
    if (!row) return json({ error: "unauthorized" }, 401);

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpID,
        credential: {
          id: row.id,
          publicKey: fromBase64Url(row.public_key),
          counter: row.counter,
          transports: parseTransports(row.transports),
        },
        requireUserVerification: true,
      });
    } catch {
      return json({ error: "unauthorized" }, 401);
    }
    if (!verification.verified) {
      return json({ error: "unauthorized" }, 401);
    }

    this.ctx.storage.sql.exec(
      "UPDATE admin_passkeys SET counter = ?, last_used_at = ? WHERE id = ?",
      verification.authenticationInfo.newCounter,
      Date.now(),
      row.id,
    );

    return json({ token: await signAdminSession(secret) });
  }

  private isAdminToken(request: Request): boolean {
    const expected = this.env.ADMIN_TOKEN;
    if (!expected) return false;
    return request.headers.get("Authorization") === `Bearer ${expected}`;
  }

  private async isAdminRequest(request: Request): Promise<boolean> {
    if (this.isAdminToken(request)) return true;
    const secret = this.env.TOKEN_SECRET;
    const header = request.headers.get("Authorization");
    if (!secret || !header?.startsWith("Bearer ")) return false;
    const session = await verifyAdminSession(
      header.slice("Bearer ".length),
      secret,
    );
    return session !== null;
  }

  private corsHeaders(request: Request): Record<string, string> {
    const config = readAdminOrigin(this.env.ADMIN_ORIGIN);
    const headers: Record<string, string> = {
      Vary: "Origin",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
    };
    if (config && request.headers.get("Origin") === config.origin) {
      headers["Access-Control-Allow-Origin"] = config.origin;
    }
    return headers;
  }

  private async issueCredential(): Promise<Response> {
    const token = generateCredential();
    const id = randomId();
    const issuedAt = Date.now();
    const tokenHash = await hashToken(token);

    this.ctx.storage.sql.exec(
      "INSERT INTO credentials " +
        "(id, token_hash, status, issued_at, used_at, revoked_at, session_id) " +
        "VALUES (?, ?, 'unused', ?, NULL, NULL, NULL)",
      id,
      tokenHash,
      issuedAt,
    );

    return json(
      {
        credential: {
          id,
          status: "unused",
          issuedAt,
          usedAt: null,
          revokedAt: null,
          sessionId: null,
        },
        token,
      },
      201,
    );
  }

  private listCredentials(): Response {
    const rows = this.ctx.storage.sql
      .exec<CredentialRow>(
        "SELECT * FROM credentials ORDER BY issued_at DESC, id",
      )
      .toArray();

    return json({ credentials: rows.map(toCredential) });
  }

  private revokeCredential(id: unknown): Response {
    if (typeof id !== "string" || id.length === 0) {
      return json({ error: "invalid-id" }, 400);
    }

    const row = this.ctx.storage.sql
      .exec<CredentialRow>("SELECT * FROM credentials WHERE id = ?", id)
      .toArray()[0];
    if (!row) return json({ error: "not-found" }, 404);
    if (row.status !== "unused") {
      return json({ error: "credential-not-unused" }, 409);
    }

    const revokedAt = Date.now();
    this.ctx.storage.sql.exec(
      "UPDATE credentials SET status = 'revoked', revoked_at = ? " +
        "WHERE id = ? AND status = 'unused'",
      revokedAt,
      id,
    );

    const revoked = this.ctx.storage.sql
      .exec<CredentialRow>("SELECT * FROM credentials WHERE id = ?", id)
      .toArray()[0];

    return json({ credential: toCredential(revoked) });
  }

  private handleLookupPin(request: Request): Response {
    const limited = this.checkRateLimit(
      `pin:${clientIp(request)}`,
      PIN_RATE_LIMIT,
    );
    if (limited) return limited;

    const pin = new URL(request.url).searchParams.get("pin");
    if (!pin || !/^\d{6}$/.test(pin)) {
      return json({ error: "not-found" }, 404, SESSION_CORS_HEADERS);
    }

    const row = this.ctx.storage.sql
      .exec<PinRow>(
        "SELECT pin, session_id, status FROM pins WHERE pin = ?",
        pin,
      )
      .toArray()[0];
    if (!row || row.status !== "active") {
      return json({ error: "not-found" }, 404, SESSION_CORS_HEADERS);
    }

    return json({ sessionId: row.session_id }, 200, SESSION_CORS_HEADERS);
  }

  private async handleReleasePin(request: Request): Promise<Response> {
    if (!this.isAdminToken(request))
      return json({ error: "unauthorized" }, 401);
    if (request.method !== "POST") {
      return json({ error: "method-not-allowed" }, 405);
    }

    const body = await readJson(request);
    const pin = body?.pin;
    const sessionId = body?.sessionId;
    if (typeof pin !== "string" || typeof sessionId !== "string") {
      return json({ error: "invalid-body" }, 400);
    }

    const result = this.ctx.storage.sql.exec(
      "UPDATE pins SET status = 'released', released_at = ? " +
        "WHERE pin = ? AND session_id = ? AND status = 'active'",
      Date.now(),
      pin,
      sessionId,
    );

    return json({ released: result.rowsWritten > 0 });
  }

  private async handleCreateSession(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: SESSION_CORS_HEADERS,
      });
    }
    if (request.method !== "POST") {
      return json({ error: "method-not-allowed" }, 405, SESSION_CORS_HEADERS);
    }
    const limited = this.checkRateLimit(
      `create:${clientIp(request)}`,
      CREATE_RATE_LIMIT,
    );
    if (limited) return limited;
    if (!this.env.TOKEN_SECRET) {
      return json({ error: "server-misconfigured" }, 500, SESSION_CORS_HEADERS);
    }

    const body = await readJson(request);
    const credential = body?.credential;
    if (typeof credential !== "string" || credential.length === 0) {
      return json({ error: "invalid-credential" }, 400, SESSION_CORS_HEADERS);
    }

    const tokenHash = await hashToken(credential);
    const now = Date.now();

    const row = this.ctx.storage.sql
      .exec<CredentialRow>(
        "SELECT * FROM credentials WHERE token_hash = ?",
        tokenHash,
      )
      .toArray()[0];
    if (!row) {
      return json({ error: "invalid-credential" }, 404, SESSION_CORS_HEADERS);
    }
    if (row.status === "used") {
      return json({ error: "credential-used" }, 409, SESSION_CORS_HEADERS);
    }
    if (row.status === "revoked") {
      return json({ error: "credential-revoked" }, 410, SESSION_CORS_HEADERS);
    }

    const sessionId = randomId();
    const pin = this.allocatePin(sessionId, now);
    if (!pin) {
      return json({ error: "no-pin-available" }, 503, SESSION_CORS_HEADERS);
    }

    this.ctx.storage.sql.exec(
      "UPDATE credentials SET status = 'used', used_at = ?, session_id = ? " +
        "WHERE id = ? AND status = 'unused'",
      now,
      sessionId,
      row.id,
    );

    const hostPlayerId = randomId();
    const hostToken = await signToken(
      {
        sid: sessionId,
        role: "host",
        sub: hostPlayerId,
        iat: now,
        pin,
      },
      this.env.TOKEN_SECRET,
    );

    return json(
      { sessionId, pin, hostToken, hostPlayerId },
      201,
      SESSION_CORS_HEADERS,
    );
  }

  private allocatePin(sessionId: string, now: number): string | null {
    const sql = this.ctx.storage.sql;

    for (let attempt = 0; attempt < MAX_PIN_ATTEMPTS; attempt += 1) {
      const pin = randomPin();
      const existing = sql
        .exec<PinRow>(
          "SELECT pin, session_id, status FROM pins WHERE pin = ?",
          pin,
        )
        .toArray()[0];
      if (existing?.status === "active") continue;

      sql.exec(
        "INSERT INTO pins (pin, session_id, status, created_at, released_at) " +
          "VALUES (?, ?, 'active', ?, NULL) " +
          "ON CONFLICT(pin) DO UPDATE SET " +
          "session_id = excluded.session_id, " +
          "status = 'active', " +
          "created_at = excluded.created_at, " +
          "released_at = NULL",
        pin,
        sessionId,
        now,
      );
      return pin;
    }

    return null;
  }
}

function randomId(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

function clientIp(request: Request): string {
  const header = request.headers.get("CF-Connecting-IP")?.trim();
  return header ? header : "local";
}

function randomPin(): string {
  const value = crypto.getRandomValues(new Uint32Array(1))[0] % PIN_RANGE;
  return String(value).padStart(6, "0");
}

function toCredential(row: CredentialRow) {
  return {
    id: row.id,
    status: row.status,
    issuedAt: row.issued_at,
    usedAt: row.used_at,
    revokedAt: row.revoked_at,
    sessionId: row.session_id,
  };
}

function readAdminOrigin(value: string | undefined): AdminOrigin | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname) return null;
    return { origin: url.origin, rpID: url.hostname };
  } catch {
    return null;
  }
}

function normaliseLabel(value: unknown): string | null {
  if (value === undefined || value === null) return DEFAULT_LABEL;
  if (typeof value !== "string") return null;
  const label = value.trim();
  if (label.length === 0) return DEFAULT_LABEL;
  return label.length > MAX_LABEL_LENGTH ? null : label;
}

function parseTransports(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function isCredentialResponse(
  value: unknown,
): value is Record<string, unknown> & { id: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).id === "string" &&
    (value as Record<string, unknown>).id !== ""
  );
}

function withHeaders(
  response: Response,
  headers: Record<string, string>,
): Response {
  const merged = new Headers(response.headers);
  for (const [key, value] of Object.entries(headers)) {
    merged.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged,
  });
}

async function readJson(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return null;
    }
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function readOptionalJson(
  request: Request,
): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.trim() === "") return {};
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return null;
    }
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}
