"use client";

import { useEffect, useState } from "react";
import type { PresentationMessage, PublicState } from "../../shared/protocol";
import { gameHttpUrl, gameWebSocketUrl } from "./game-url";

export type PresentationSocket = {
  state: PublicState | null;
  connected: boolean;
};

type Snapshot = {
  pin: string;
  state: PublicState | null;
  connected: boolean;
};

const RETRY_DELAY_MS = 2000;
const TERMINAL_CLOSE_CODES = new Set([4001, 4002, 4003, 4004]);

export function usePresentationSocket(pin: string): PresentationSocket {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  useEffect(() => {
    if (!pin) return;

    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let socket: WebSocket | null = null;
    let sessionId: string | null = null;

    const scheduleRetry = (retry: () => void) => {
      if (!active || retryTimer !== null) return;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        retry();
      }, RETRY_DELAY_MS);
    };

    const connect = (resolvedSessionId: string) => {
      if (!active) return;

      const next = new WebSocket(
        `${gameWebSocketUrl()}/parties/session-server/${resolvedSessionId}?present=1&pin=${encodeURIComponent(pin)}`,
      );
      socket = next;

      next.addEventListener("open", () => {
        if (!active || socket !== next) return;
        setSnapshot((previous) =>
          previous && previous.pin === pin
            ? { ...previous, connected: true }
            : { pin, state: null, connected: true },
        );
      });

      next.addEventListener("message", (event) => {
        if (!active || socket !== next) return;

        const message = parsePresentationMessage(event.data);
        if (!message) return;

        if (message.type !== "public-state") return;

        setSnapshot((previous) =>
          previous && previous.pin === pin
            ? { ...previous, state: message.state }
            : previous,
        );
      });

      next.addEventListener("close", (event) => {
        if (!active || socket !== next) return;
        socket = null;
        setSnapshot((previous) =>
          previous && previous.pin === pin
            ? { ...previous, connected: false }
            : previous,
        );
        if (TERMINAL_CLOSE_CODES.has(event.code)) return;
        scheduleRetry(() => connect(resolvedSessionId));
      });
    };

    const open = () => {
      if (!active) return;
      if (sessionId) {
        connect(sessionId);
        return;
      }

      fetch(`${gameHttpUrl()}/sessions?pin=${encodeURIComponent(pin)}`)
        .then(async (response) => {
          if (!active) return;
          if (response.status === 404) return;
          if (!response.ok) {
            scheduleRetry(open);
            return;
          }
          const body: unknown = await response.json();
          const resolved =
            typeof body === "object" && body !== null
              ? (body as { sessionId?: unknown }).sessionId
              : null;
          if (!active) return;
          if (typeof resolved !== "string") {
            scheduleRetry(open);
            return;
          }
          sessionId = resolved;
          connect(sessionId);
        })
        .catch(() => {
          if (active) scheduleRetry(open);
        });
    };

    open();

    return () => {
      active = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
      const current = socket;
      socket = null;
      if (current) current.close();
    };
  }, [pin]);

  if (snapshot && snapshot.pin === pin) {
    return { state: snapshot.state, connected: snapshot.connected };
  }
  return { state: null, connected: false };
}

function parsePresentationMessage(data: unknown): PresentationMessage | null {
  if (typeof data !== "string") return null;

  try {
    const value = JSON.parse(data) as unknown;
    if (typeof value !== "object" || value === null) return null;
    if (typeof (value as { type?: unknown }).type !== "string") return null;
    return value as PresentationMessage;
  } catch {
    return null;
  }
}
