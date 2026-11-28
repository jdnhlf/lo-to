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
  state: PublicState | null;
  connected: boolean;
};

export function usePresentationSocket(sessionId: string): PresentationSocket {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  useEffect(() => {
    if (!sessionId) return;

    const socket = new WebSocket(
      `${gameWebSocketUrl()}/parties/session-server/${sessionId}?present=1`,
    );
    let active = true;

    socket.addEventListener("open", () => {
      if (!active) return;
      setSnapshot({ sessionId, state: null, connected: true });
    });

    socket.addEventListener("message", (event) => {
      if (!active) return;

      const message = parsePresentationMessage(event.data);
      if (message?.type !== "public-state") return;

      setSnapshot((previous) =>
        previous && previous.sessionId === sessionId
          ? { ...previous, state: message.state }
          : previous,
      );
    });

    socket.addEventListener("close", () => {
      if (!active) return;
      setSnapshot((previous) =>
        previous && previous.sessionId === sessionId
          ? { ...previous, connected: false }
          : previous,
      );
    });

    return () => {
      active = false;
      socket.close();
    };
  }, [sessionId]);

  if (snapshot && snapshot.sessionId === sessionId) {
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
