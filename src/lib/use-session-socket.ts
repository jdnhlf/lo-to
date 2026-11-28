"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ClaimRejectedMessage,
  ClientMessage,
  ErrorMessage,
  RoleState,
  ServerMessage,
} from "../../shared/protocol";
import { gameWebSocketUrl } from "./game-url";

export type SessionJoin = {
  pin: string;
  nickname: string;
};

export type SessionConnection = {
  sessionId: string;
  query: string;
  attempt: number;
  join?: SessionJoin;
};

export type SessionSocket = {
  state: RoleState | null;
  token: string | null;
  error: ErrorMessage | null;
  claimRejection: ClaimRejectedMessage | null;
  closeCode: number | null;
  connected: boolean;
  send: (message: ClientMessage) => void;
};

type Snapshot = {
  key: string;
  state: RoleState | null;
  token: string | null;
  error: ErrorMessage | null;
  claimRejection: ClaimRejectedMessage | null;
  closeCode: number | null;
  connected: boolean;
};

const EMPTY = {
  state: null,
  token: null,
  error: null,
  claimRejection: null,
  closeCode: null,
  connected: false,
} satisfies Omit<Snapshot, "key">;

export function useSessionSocket(
  connection: SessionConnection | null,
  onClose?: (code: number) => void,
): SessionSocket {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const queueRef = useRef<ClientMessage[]>([]);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!connection) return;

    const key = connectionKey(connection);
    const params = new URLSearchParams(connection.query);
    const socket = new WebSocket(
      `${gameWebSocketUrl()}/parties/session-server/${connection.sessionId}?${params.toString()}`,
    );
    let active = true;
    queueRef.current = [];

    socket.addEventListener("open", () => {
      if (!active) return;

      setSnapshot({
        key,
        state: null,
        token: null,
        error: null,
        claimRejection: null,
        closeCode: null,
        connected: true,
      });

      if (connection.join) {
        socket.send(JSON.stringify({ type: "join", ...connection.join }));
      }
      for (const message of queueRef.current.splice(0)) {
        socket.send(JSON.stringify(message));
      }
    });

    socket.addEventListener("message", (event) => {
      if (!active) return;

      const message = parseServerMessage(event.data);
      if (!message) return;

      setSnapshot((previous) => {
        if (!previous || previous.key !== key) return previous;

        if (message.type === "joined" || message.type === "resumed") {
          return {
            ...previous,
            state: message.state,
            token: message.token,
            error: null,
          };
        }
        if (message.type === "state") {
          return { ...previous, state: message.state };
        }
        if (message.type === "claim-rejected") {
          return { ...previous, claimRejection: message };
        }
        if (message.type === "error") {
          return { ...previous, error: message };
        }
        return previous;
      });
    });

    socket.addEventListener("close", (event) => {
      if (!active) return;

      setSnapshot((previous) =>
        previous && previous.key === key
          ? { ...previous, connected: false, closeCode: event.code }
          : previous,
      );
      onCloseRef.current?.(event.code);
    });

    socketRef.current = socket;

    return () => {
      active = false;
      socketRef.current = null;
      queueRef.current = [];
      socket.close();
    };
  }, [connection]);

  const send = useCallback((message: ClientMessage) => {
    setSnapshot((previous) => {
      if (!previous) return previous;

      const clearError = previous.error !== null;
      const clearRejection =
        message.type === "claim-ticket" && previous.claimRejection !== null;
      if (!clearError && !clearRejection) return previous;

      return {
        ...previous,
        error: clearError ? null : previous.error,
        claimRejection: clearRejection ? null : previous.claimRejection,
      };
    });

    const socket = socketRef.current;
    if (!socket) return;
    if (socket.readyState === WebSocket.CONNECTING) {
      queueRef.current.push(message);
      return;
    }
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }, []);

  const current =
    connection && snapshot && snapshot.key === connectionKey(connection)
      ? snapshot
      : EMPTY;

  return { ...current, send };
}

function connectionKey(connection: SessionConnection): string {
  return `${connection.sessionId}|${connection.query}|${connection.attempt}`;
}

function parseServerMessage(data: unknown): ServerMessage | null {
  if (typeof data !== "string") return null;

  try {
    const value: unknown = JSON.parse(data);
    if (typeof value !== "object" || value === null) return null;
    if (typeof (value as { type?: unknown }).type !== "string") return null;
    return value as ServerMessage;
  } catch {
    return null;
  }
}
