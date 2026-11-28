export type TicketLink = {
  pin: string;
  ticketId: string;
};

export function readTicketLink(token: string): TicketLink | null {
  const [body] = token.split(".");
  if (!body) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(decodePayload(body));
  } catch {
    return null;
  }

  if (typeof payload !== "object" || payload === null) return null;
  const candidate = payload as Record<string, unknown>;
  if (
    candidate.kind !== "ticket" ||
    typeof candidate.pin !== "string" ||
    !/^\d{6}$/.test(candidate.pin) ||
    typeof candidate.tid !== "string" ||
    candidate.tid.length === 0
  ) {
    return null;
  }

  return { pin: candidate.pin, ticketId: candidate.tid };
}

function decodePayload(body: string): string {
  const base64 = body.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
