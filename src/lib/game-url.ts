const DEFAULT_GAME_URL = "http://localhost:8787";

export function gameHttpUrl(): string {
  const configured = process.env.NEXT_PUBLIC_GAME_URL?.trim();
  return (configured || DEFAULT_GAME_URL).replace(/\/$/, "");
}

export function gameWebSocketUrl(): string {
  const url = new URL(gameHttpUrl());
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.origin;
}
