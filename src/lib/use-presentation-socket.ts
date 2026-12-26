"use client";

import { useEffect, useState } from "react";
import type { PresentationMessage, PublicState } from "../../shared/protocol";
import { gameWebSocketUrl } from "./game-url";

export type PresentationSocket = {
  state: PublicState | null;
  connected: boolean;
};

type Snapshot = {
  sessionId: string;
  pin: string;
  state: PublicState | null;
  connected: boolean;
};

const RETRY_DELAY_MS = 2000;
const TERMINAL_CLOSE_CODES = new Set([4001, 4002, 4003, 4004]);

export function usePresentationSocket(
  sessionId: string,
  pin: string,
): PresentationSocket {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  useEffect(() => {
    if (!sessionId || !pin) return;

    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let socket: WebSocket | null = null;

    const open = () => {
      if (!active) return;

      const next = new WebSocket(
        `${gameWebSocketUrl()}/parties/session-server/${sessionId}?present=1&pin=${encodeURIComponent(pin)}`,
      );
      socket = next;

      next.addEventListener("open", () => {
        if (!active) return;
        setSnapshot((previous) =>
          previous && previous.sessionId === sessionId && previous.pin === pin
            ? { ...previous, connected: true }
            : { sessionId, pin, state: null, connected: true },
        );
      });

      next.addEventListener("message", (event) => {
        if (!active) return;

        const message = parsePresentationMessage(event.data);
        if (!message) return;

        if (message.type !== "public-state") return;

        setSnapshot((previous) =>
          previous && previous.sessionId === sessionId && previous.pin === pin
            ? { ...previous, state: message.state }
            : previous,
        );
      });

      next.addEventListener("close", (event) => {
        if (!active) return;
        setSnapshot((previous) =>
          previous && previous.sessionId === sessionId && previous.pin === pin
            ? { ...previous, connected: false }
            : previous,
        );
        if (TERMINAL_CLOSE_CODES.has(event.code)) return;
        if (retryTimer !== null) return;
        retryTimer = setTimeout(() => {
          retryTimer = null;
          open();
        }, RETRY_DELAY_MS);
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
  }, [sessionId, pin]);

  if (snapshot && snapshot.sessionId === sessionId && snapshot.pin === pin) {
    return { state: snapshot.state, connected: snapshot.connected };
  }
  return { state: null, connected: false };
}

function parsePresentationMessage(data: unknown): PresentationMessage | null {
  if (typeof data !== "string") return null;

  try {
    const value: unknown = JSON.parse(data);
    if (typeof value !== "object" || value === null) return null;
    if (typeof (value as { type?: unknown }).type !== "string") return null;
    return value as PresentationMessage;
  } catch {
    return null;
  }
}
