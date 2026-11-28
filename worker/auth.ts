import type { Role } from "../shared/protocol";

export type TokenPayload = {
  sid: string;
  role: Role;
  sub: string;
  iat: number;
  pin?: string;
};

export type TicketTokenPayload = {
  kind: "ticket";
  sid: string;
  tid: string;
  pin: string;
  iat: number;
};

export type PasskeyChallengePurpose = "register" | "login";

export type PasskeyChallengePayload = {
  kind: "passkey-challenge";
  purpose: PasskeyChallengePurpose;
  challenge: string;
  exp: number;
};

export type PasskeyChallengeInput = {
  purpose: PasskeyChallengePurpose;
  challenge: string;
};

export type AdminSessionPayload = {
  kind: "admin-session";
  iat: number;
  exp: number;
};

export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60_000;
export const ADMIN_SESSION_TTL_MS = 30 * 60_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function generateCredential(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function signToken(
  payload: TokenPayload,
  secret: string,
): Promise<string> {
  return signedPayload(payload, secret);
}

export async function verifyToken(
  token: string,
  secret: string,
): Promise<TokenPayload | null> {
  const payload = await verifiedPayload(token, secret);
  return isTokenPayload(payload) ? payload : null;
}

export async function signTicketToken(
  sessionId: string,
  ticketId: string,
  pin: string,
  secret: string,
): Promise<string> {
  const payload: TicketTokenPayload = {
    kind: "ticket",
    sid: sessionId,
    tid: ticketId,
    pin,
    iat: Date.now(),
  };
  return signedPayload(payload, secret);
}

export async function verifyTicketToken(
  token: string,
  secret: string,
): Promise<TicketTokenPayload | null> {
  const payload = await verifiedPayload(token, secret);
  return isTicketTokenPayload(payload) ? payload : null;
}

export async function signPasskeyChallenge(
  input: PasskeyChallengeInput,
  secret: string,
  now = Date.now(),
): Promise<string> {
  const payload: PasskeyChallengePayload = {
    kind: "passkey-challenge",
    purpose: input.purpose,
    challenge: input.challenge,
    exp: now + PASSKEY_CHALLENGE_TTL_MS,
  };
  return signedPayload(payload, secret);
}

export async function verifyPasskeyChallenge(
  token: string,
  secret: string,
  purpose: PasskeyChallengePurpose,
  now = Date.now(),
): Promise<PasskeyChallengePayload | null> {
  const payload = await verifiedPayload(token, secret);
  if (!isPasskeyChallengePayload(payload)) return null;
  if (payload.purpose !== purpose) return null;
  return payload.exp > now ? payload : null;
}

export async function signAdminSession(
  secret: string,
  now = Date.now(),
): Promise<string> {
  const payload: AdminSessionPayload = {
    kind: "admin-session",
    iat: now,
    exp: now + ADMIN_SESSION_TTL_MS,
  };
  return signedPayload(payload, secret);
}

export async function verifyAdminSession(
  token: string,
  secret: string,
  now = Date.now(),
): Promise<AdminSessionPayload | null> {
  const payload = await verifiedPayload(token, secret);
  if (!isAdminSessionPayload(payload)) return null;
  return payload.exp > now ? payload : null;
}

async function signedPayload(
  payload: unknown,
  secret: string,
): Promise<string> {
  const body = base64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await hmac(body, secret);
  return `${body}.${signature}`;
}

async function verifiedPayload(
  token: string,
  secret: string,
): Promise<unknown> {
  const [body, signature, ...rest] = token.split(".");
  if (!body || !signature || rest.length > 0) return null;

  const expected = await hmac(body, secret);
  if (!timingSafeEqual(signature, expected)) return null;

  try {
    return JSON.parse(decoder.decode(fromBase64Url(body)));
  } catch {
    return null;
  }
}

async function hmac(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(value),
  );
  return base64Url(new Uint8Array(signature));
}

function isTokenPayload(value: unknown): value is TokenPayload {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.sid === "string" &&
    typeof candidate.role === "string" &&
    ["host", "cohost", "player", "spectator"].includes(candidate.role) &&
    typeof candidate.sub === "string" &&
    typeof candidate.iat === "number" &&
    (candidate.pin === undefined || typeof candidate.pin === "string")
  );
}

function isTicketTokenPayload(value: unknown): value is TicketTokenPayload {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.kind === "ticket" &&
    typeof candidate.sid === "string" &&
    typeof candidate.tid === "string" &&
    typeof candidate.pin === "string" &&
    typeof candidate.iat === "number"
  );
}

function isPasskeyChallengePayload(
  value: unknown,
): value is PasskeyChallengePayload {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.kind === "passkey-challenge" &&
    (candidate.purpose === "register" || candidate.purpose === "login") &&
    typeof candidate.challenge === "string" &&
    candidate.challenge.length > 0 &&
    typeof candidate.exp === "number"
  );
}

function isAdminSessionPayload(value: unknown): value is AdminSessionPayload {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.kind === "admin-session" &&
    typeof candidate.iat === "number" &&
    typeof candidate.exp === "number"
  );
}

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
