import { gameHttpUrl } from "./game-url";

export async function lookupSessionByPin(
  pin: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const response = await fetch(
    `${gameHttpUrl()}/sessions?pin=${encodeURIComponent(pin)}`,
    signal ? { signal } : undefined,
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`PIN lookup failed with status ${response.status}`);
  }

  const body: unknown = await response.json();
  const sessionId =
    typeof body === "object" && body !== null
      ? (body as { sessionId?: unknown }).sessionId
      : undefined;
  if (typeof sessionId !== "string") {
    throw new Error("PIN lookup returned no session id");
  }
  return sessionId;
}
