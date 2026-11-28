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
  const body = base64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await hmac(body, secret);
  return `${body}.${signature}`;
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
  const body = base64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await hmac(body, secret);
  return `${body}.${signature}`;
}

export async function verifyTicketToken(
  token: string,
  secret: string,
): Promise<TicketTokenPayload | null> {
  const payload = await verifiedPayload(token, secret);
  return isTicketTokenPayload(payload) ? payload : null;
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

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
