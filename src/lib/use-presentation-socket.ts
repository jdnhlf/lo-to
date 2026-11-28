"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  PresentationMessage,
  PublicState,
  Reaction,
} from "../../shared/protocol";
import { gameWebSocketUrl } from "./game-url";

export type PresentationReaction = {
  id: number;
  reaction: Reaction;
};

export type PresentationSocket = {
  state: PublicState | null;
  connected: boolean;
  reactions: PresentationReaction[];
};

type Snapshot = {
  sessionId: string;
  state: PublicState | null;
  connected: boolean;
};

const REACTION_LIFETIME_MS = 3200;
const RETRY_DELAY_MS = 2000;
const TERMINAL_CLOSE_CODES = new Set([4001, 4002, 4003, 4004]);

export function usePresentationSocket(sessionId: string): PresentationSocket {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [reactions, setReactions] = useState<PresentationReaction[]>([]);
  const reactionSeq = useRef(0);
  const reactionTimers = useRef(
    new Map<number, ReturnType<typeof setTimeout>>(),
  );

  const clearReactions = useCallback(() => {
    for (const timer of reactionTimers.current.values()) clearTimeout(timer);
    reactionTimers.current.clear();
    setReactions([]);
  }, []);

  useEffect(() => {
    if (!sessionId) return;

    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let socket: WebSocket | null = null;

    const open = () => {
      if (!active) return;

      const next = new WebSocket(
        `${gameWebSocketUrl()}/parties/session-server/${sessionId}?present=1`,
      );
      socket = next;

      next.addEventListener("open", () => {
        if (!active) return;
        setSnapshot((previous) =>
          previous && previous.sessionId === sessionId
            ? { ...previous, connected: true }
            : { sessionId, state: null, connected: true },
        );
      });

      next.addEventListener("message", (event) => {
        if (!active) return;

        const message = parsePresentationMessage(event.data);
        if (!message) return;

        if (message.type === "public-reaction") {
          reactionSeq.current += 1;
          const id = reactionSeq.current;
          setReactions((previous) => [
            ...previous,
            { id, reaction: message.reaction },
          ]);
          const timer = setTimeout(() => {
            reactionTimers.current.delete(id);
            setReactions((previous) =>
              previous.filter((reaction) => reaction.id !== id),
            );
          }, REACTION_LIFETIME_MS);
          reactionTimers.current.set(id, timer);
          return;
        }

        if (message.type !== "public-state") return;

        setSnapshot((previous) =>
          previous && previous.sessionId === sessionId
            ? { ...previous, state: message.state }
            : previous,
        );
      });

      next.addEventListener("close", (event) => {
        if (!active) return;
        setSnapshot((previous) =>
          previous && previous.sessionId === sessionId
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
      clearReactions();
    };
  }, [sessionId, clearReactions]);

  if (snapshot && snapshot.sessionId === sessionId) {
    return { state: snapshot.state, connected: snapshot.connected, reactions };
  }
  return { state: null, connected: false, reactions: [] };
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
