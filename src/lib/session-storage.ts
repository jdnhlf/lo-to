export type HostSession = {
  credential: string;
  sessionId: string;
  pin: string;
  hostToken: string;
  hostPlayerId: string;
  nickname: string;
};

export type PlayerSession = {
  sessionId: string;
  pin: string;
  token: string;
  nickname: string;
  playerId: string | null;
};

const HOST_PREFIX = "loto:host:";
const PLAYER_PREFIX = "loto:player:";
const STORAGE_EVENT = "loto:session-storage";

type CacheEntry = {
  raw: string | null;
  value: Record<string, unknown> | null;
};

const cache = new Map<string, CacheEntry>();

export function readHostSession(credential: string): HostSession | null {
  const value = readJson(`${HOST_PREFIX}${credential}`);
  if (!value) return null;

  if (
    value.credential !== credential ||
    typeof value.sessionId !== "string" ||
    typeof value.pin !== "string" ||
    typeof value.hostToken !== "string" ||
    typeof value.hostPlayerId !== "string" ||
    typeof value.nickname !== "string"
  ) {
    return null;
  }

  return value as unknown as HostSession;
}

export function writeHostSession(session: HostSession): void {
  writeJson(`${HOST_PREFIX}${session.credential}`, session);
}

export function clearHostSession(credential: string): void {
  remove(`${HOST_PREFIX}${credential}`);
}

export function readPlayerSession(pin: string): PlayerSession | null {
  const value = readJson(`${PLAYER_PREFIX}${pin}`);
  if (!value) return null;

  if (
    typeof value.sessionId !== "string" ||
    value.pin !== pin ||
    typeof value.token !== "string" ||
    typeof value.nickname !== "string" ||
    (value.playerId !== null && typeof value.playerId !== "string")
  ) {
    return null;
  }

  return value as unknown as PlayerSession;
}

export function writePlayerSession(session: PlayerSession): void {
  writeJson(`${PLAYER_PREFIX}${session.pin}`, session);
}

export function clearPlayerSession(pin: string): void {
  remove(`${PLAYER_PREFIX}${pin}`);
}

export function subscribeSessionStorage(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};

  const notify = () => listener();
  window.addEventListener(STORAGE_EVENT, notify);
  window.addEventListener("storage", notify);

  return () => {
    window.removeEventListener(STORAGE_EVENT, notify);
    window.removeEventListener("storage", notify);
  };
}

function readJson(key: string): Record<string, unknown> | null {
  if (typeof window === "undefined") return null;

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return null;
  }

  const cached = cache.get(key);
  if (cached && cached.raw === raw) return cached.value;

  let value: Record<string, unknown> | null = null;
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        !Array.isArray(parsed)
      ) {
        value = parsed as Record<string, unknown>;
      }
    } catch {
      value = null;
    }
  }

  cache.set(key, { raw, value });
  return value;
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === "undefined") return;

  try {
    const raw = JSON.stringify(value);
    window.localStorage.setItem(key, raw);
    cache.set(key, { raw, value: value as Record<string, unknown> });
    window.dispatchEvent(new Event(STORAGE_EVENT));
  } catch {
    // Storage can be full or blocked; the session still works for this tab.
  }
}

function remove(key: string): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.removeItem(key);
    cache.set(key, { raw: null, value: null });
    window.dispatchEvent(new Event(STORAGE_EVENT));
  } catch {
    // Storage can be blocked; nothing else to clear.
  }
}
