"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ClaimRejectedMessage,
  ClientMessage,
  ErrorMessage,
  HostTokenMessage,
  RoleState,
  ServerMessage,
  TicketPreviewMessage,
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
  hostToken: HostTokenMessage | null;
  error: ErrorMessage | null;
  claimRejection: ClaimRejectedMessage | null;
  ticketPreview: TicketPreviewMessage | null;
  closeCode: number | null;
  connected: boolean;
  reconnecting: boolean;
  send: (message: ClientMessage) => void;
};

type Snapshot = {
  key: string;
  state: RoleState | null;
  token: string | null;
  hostToken: HostTokenMessage | null;
  error: ErrorMessage | null;
  claimRejection: ClaimRejectedMessage | null;
  ticketPreview: TicketPreviewMessage | null;
  closeCode: number | null;
  connected: boolean;
  reconnecting: boolean;
};

const EMPTY = {
  state: null,
  token: null,
  hostToken: null,
  error: null,
  claimRejection: null,
  ticketPreview: null,
  closeCode: null,
  connected: false,
  reconnecting: false,
} satisfies Omit<Snapshot, "key">;

const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];
const TERMINAL_CLOSE_CODES = new Set([4001, 4002, 4003, 4004]);
const HIDDEN_RECONNECT_AFTER_MS = 15000;

export function useSessionSocket(
  connection: SessionConnection | null,
  onClose?: (code: number) => void,
): SessionSocket {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const queueRef = useRef<ClientMessage[]>([]);
  const resumeRef = useRef<{ key: string; token: string | null }>({
    key: "",
    token: null,
  });
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!connection) return;

    const key = connectionKey(connection);
    if (resumeRef.current.key !== key) {
      resumeRef.current = { key, token: null };
    }
    const endpoint = `${gameWebSocketUrl()}/parties/session-server/${connection.sessionId}`;
    const baseUrl = `${endpoint}?${connection.query}`;
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryIndex = 0;
    let hiddenAt: number | null = null;

    queueRef.current = [];

    const clearRetry = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const update = (change: (current: Snapshot) => Snapshot) => {
      setSnapshot((previous) =>
        previous && previous.key === key ? change(previous) : previous,
      );
    };

    const scheduleRetry = () => {
      if (!active || retryTimer !== null) return;
      const delay =
        RETRY_DELAYS_MS[Math.min(retryIndex, RETRY_DELAYS_MS.length - 1)];
      retryIndex += 1;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        connect();
      }, delay);
    };

    const connect = () => {
      if (!active) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false)
        return;
      const existing = socketRef.current;
      if (
        existing &&
        (existing.readyState === WebSocket.OPEN ||
          existing.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }

      const token = resumeRef.current.token;
      const url = token
        ? `${endpoint}?token=${encodeURIComponent(token)}`
        : baseUrl;
      const next = new WebSocket(url);
      socketRef.current = next;

      next.addEventListener("open", () => {
        if (!active || socketRef.current !== next) return;

        retryIndex = 0;
        setSnapshot((previous) =>
          previous && previous.key === key
            ? {
                ...previous,
                connected: true,
                reconnecting: false,
                closeCode: null,
              }
            : { key, ...EMPTY, connected: true },
        );

        if (!resumeRef.current.token && connection.join) {
          next.send(JSON.stringify({ type: "join", ...connection.join }));
        }
        for (const message of queueRef.current.splice(0)) {
          next.send(JSON.stringify(message));
        }
      });

      next.addEventListener("message", (event) => {
        if (!active || socketRef.current !== next) return;

        const message = parseServerMessage(event.data);
        if (!message) return;

        if (message.type === "joined" || message.type === "resumed") {
          resumeRef.current.token = message.token;
        }

        update((previous) => {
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
          if (message.type === "host-token") {
            return { ...previous, hostToken: message };
          }
          if (message.type === "claim-rejected") {
            return { ...previous, claimRejection: message };
          }
          if (message.type === "ticket-preview") {
            return { ...previous, ticketPreview: message };
          }
          if (message.type === "error") {
            return { ...previous, error: message };
          }
          return previous;
        });
      });

      next.addEventListener("close", (event) => {
        if (!active || socketRef.current !== next) return;
        socketRef.current = null;

        if (TERMINAL_CLOSE_CODES.has(event.code)) {
          clearRetry();
          update((previous) => ({
            ...previous,
            connected: false,
            reconnecting: false,
            hostToken: null,
            ticketPreview: null,
            closeCode: event.code,
          }));
          onCloseRef.current?.(event.code);
          return;
        }

        queueRef.current = [];
        update((previous) => ({
          ...previous,
          connected: false,
          reconnecting: true,
        }));

        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          return;
        }
        scheduleRetry();
      });
    };

    const retryNow = () => {
      clearRetry();
      connect();
    };

    const dropSocket = () => {
      const current = socketRef.current;
      socketRef.current = null;
      if (current) current.close();
    };

    const handleOnline = () => {
      if (!active) return;
      retryNow();
    };

    const handleOffline = () => {
      if (!active) return;
      clearRetry();
      dropSocket();
      queueRef.current = [];
      update((previous) => ({
        ...previous,
        connected: false,
        reconnecting: true,
      }));
    };

    const handleVisibility = () => {
      if (!active) return;
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }

      const since = hiddenAt;
      hiddenAt = null;
      if (since === null || Date.now() - since < HIDDEN_RECONNECT_AFTER_MS) {
        return;
      }

      dropSocket();
      retryNow();
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibility);

    connect();

    return () => {
      active = false;
      clearRetry();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibility);
      const current = socketRef.current;
      socketRef.current = null;
      queueRef.current = [];
      if (current) current.close();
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
