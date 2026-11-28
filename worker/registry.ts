import { DurableObject } from "cloudflare:workers";
import { generateCredential, hashToken, signToken } from "./auth";

export const REGISTRY_INSTANCE_NAME = "registry";

const MAX_PIN_ATTEMPTS = 100;
const PIN_RANGE = 1_000_000;
const RATE_WINDOW_MS = 60_000;
const PIN_RATE_LIMIT = 300;
const CREATE_RATE_LIMIT = 60;

const SESSION_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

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

export class RegistryServer extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    this.ensureSchema();

    const { pathname } = new URL(request.url);
    if (pathname === "/admin/credentials") {
      return this.handleAdminCredentials(request);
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
  }

  private checkRateLimit(bucket: string, limit: number): Response | null {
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
        ...SESSION_CORS_HEADERS,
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
    if (!this.isAdmin(request)) return json({ error: "unauthorized" }, 401);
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

  private isAdmin(request: Request): boolean {
    const expected = this.env.ADMIN_TOKEN;
    if (!expected) return false;
    return request.headers.get("Authorization") === `Bearer ${expected}`;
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
    if (!this.isAdmin(request)) return json({ error: "unauthorized" }, 401);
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
