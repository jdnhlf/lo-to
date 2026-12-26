type ScanTarget =
  | { kind: "join"; pin: string }
  | { kind: "player"; pin: string; playerId: string };

export function readScanTarget(
  value: string,
  origin: string,
): ScanTarget | null {
  if (!origin) return null;

  let url: URL;
  try {
    url = new URL(value, origin);
  } catch {
    return null;
  }

  if (url.origin !== origin) return null;
  if (url.pathname !== "/j" || url.hash) return null;

  const pin = url.searchParams.get("pin");
  if (pin === null || !/^\d{6}$/.test(pin)) return null;

  const playerId = url.searchParams.get("player");
  if (playerId === null) return { kind: "join", pin };
  if (playerId.length === 0) return null;

  return { kind: "player", pin, playerId };
}
