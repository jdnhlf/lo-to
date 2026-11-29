"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { LanguageToggle } from "@/components/language-toggle";
import { LobbyList } from "@/components/lobby-list";
import { PlayerGame } from "@/components/player-game";
import { PlayerResult } from "@/components/player-result";
import { PlayerTickets } from "@/components/player-tickets";
import { QrScanner } from "@/components/qr-scanner";
import { ReconnectNotice } from "@/components/reconnect-notice";
import { useLanguage } from "@/components/language-provider";
import { gameHttpUrl } from "@/lib/game-url";
import type { TranslationKey } from "@/lib/i18n";
import { readScanTarget } from "@/lib/scan-target";
import { errorTranslationKey } from "@/lib/session-errors";
import {
  clearPlayerSession,
  readPlayerSession,
  writeHostSession,
  writePlayerSession,
  type PlayerSession,
} from "@/lib/session-storage";
import {
  useSessionSocket,
  type SessionConnection,
} from "@/lib/use-session-socket";
import { useStoredPlayerSession } from "@/lib/use-stored-session";
import type {
  ClientMessage,
  LobbyPlayer,
  RoleState,
} from "../../../shared/protocol";

export function JoinClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t } = useLanguage();
  const queryPin = normalizePin(searchParams.get("pin"));
  const storedSession = useStoredPlayerSession(queryPin);
  const storedNickname = storedSession?.nickname ?? null;

  const [pinOverride, setPinOverride] = useState<string | null>(null);
  const [nickname, setNickname] = useState("");
  const [localConnection, setLocalConnection] =
    useState<SessionConnection | null>(null);
  const [closed, setClosed] = useState(false);
  const [joining, setJoining] = useState(false);
  const [submitError, setSubmitError] = useState<TranslationKey | null>(null);
  const [notice, setNotice] = useState<TranslationKey | null>(null);
  const [scanning, setScanning] = useState(false);

  const lastNickname = useRef("");
  const lastPin = useRef<string | null>(null);
  const attempts = useRef(0);
  const savedSeat = useRef<string | null>(null);
  const hostRedirect = useRef<string | null>(null);

  const resumeConnection = useMemo<SessionConnection | null>(() => {
    if (!storedSession) return null;
    return {
      sessionId: storedSession.sessionId,
      query: `token=${encodeURIComponent(storedSession.token)}`,
      attempt: 0,
    };
  }, [storedSession]);

  const connection = closed ? null : (localConnection ?? resumeConnection);

  const handleClose = useCallback(
    (code: number) => {
      const joiningNewSeat = connection?.join !== undefined;
      setJoining(false);

      if (code === 4003) {
        const pin = storedSession?.pin ?? lastPin.current;
        if (pin) clearPlayerSession(pin);
        setLocalConnection(null);
        setClosed(true);
        setNotice("errorRemoved");
        return;
      }

      if (code === 4001) {
        const pin = storedSession?.pin ?? lastPin.current;
        if (pin) clearPlayerSession(pin);
        setLocalConnection(null);
        setClosed(true);
        setNotice(joiningNewSeat ? "errorInvalidPin" : "errorSeatExpired");
        return;
      }

      if (code === 4002) {
        setLocalConnection(null);
        setClosed(true);
        setNotice("errorSessionNotReady");
        return;
      }

      if (code === 4004) {
        const pin = storedSession?.pin ?? lastPin.current;
        if (pin) clearPlayerSession(pin);
        setLocalConnection(null);
        setClosed(true);
        setNotice("errorSessionClosed");
        return;
      }

      setLocalConnection(null);
      setClosed(true);
      setNotice("errorNetwork");
    },
    [connection, storedSession],
  );

  const socket = useSessionSocket(connection, handleClose);

  useEffect(() => {
    const state = socket.state;
    const token = socket.token;
    if (!state || !token) return;

    let session: PlayerSession;
    let seat: string;

    if (state.role === "player") {
      session = {
        sessionId: state.sessionId,
        pin: state.pin,
        token,
        nickname: state.me.nickname,
        playerId: state.me.id,
      };
      seat = `player:${state.sessionId}:${state.me.id}:${state.me.nickname}`;
    } else if (state.role === "spectator") {
      session = {
        sessionId: state.sessionId,
        pin: state.public.pin,
        token,
        nickname: lastNickname.current || storedNickname || "",
        playerId: null,
      };
      seat = `spectator:${state.sessionId}:${session.nickname}`;
    } else {
      return;
    }

    if (savedSeat.current !== seat) {
      savedSeat.current = seat;
      window.history.replaceState(null, "", `/join?pin=${session.pin}`);
    }

    const stored = readPlayerSession(session.pin);
    const unchanged =
      stored !== null &&
      stored.sessionId === session.sessionId &&
      stored.playerId === session.playerId &&
      stored.nickname === session.nickname;

    if (!unchanged) writePlayerSession(session);
  }, [socket.state, socket.token, storedNickname]);

  useEffect(() => {
    const message = socket.hostToken;
    if (!message || hostRedirect.current === message.token) return;

    hostRedirect.current = message.token;
    const credential = crypto.randomUUID();
    writeHostSession({
      credential,
      sessionId: message.sessionId,
      pin: message.pin,
      hostToken: message.token,
      hostPlayerId: message.playerId,
      nickname: message.nickname,
    });
    router.push(`/host/${credential}`);
  }, [router, socket.hostToken]);

  function handleScan(value: string) {
    const target = readScanTarget(value, window.location.origin);
    if (!target) return;

    setScanning(false);
    if (target.kind === "ticket") {
      router.push(target.path);
      return;
    }
    router.push(`/join?pin=${target.pin}`);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const pin = normalizePin(pinOverride ?? queryPin);
    const name = nickname.trim();

    setNotice(null);
    setSubmitError(null);

    if (pin.length !== 6) {
      setSubmitError("errorInvalidPin");
      return;
    }
    if (name.length < 1 || name.length > 20) {
      setSubmitError("errorNicknameInvalid");
      return;
    }

    setJoining(true);
    lastNickname.current = name;
    lastPin.current = pin;
    setClosed(false);

    try {
      const response = await fetch(`${gameHttpUrl()}/sessions?pin=${pin}`);
      if (response.status === 404) {
        setSubmitError("errorInvalidPin");
        setJoining(false);
        return;
      }
      if (!response.ok) {
        setSubmitError("errorNetwork");
        setJoining(false);
        return;
      }

      const body = (await response.json()) as { sessionId?: unknown };
      if (typeof body.sessionId !== "string") {
        setSubmitError("errorNetwork");
        setJoining(false);
        return;
      }

      attempts.current += 1;
      setLocalConnection({
        sessionId: body.sessionId,
        query: `pin=${pin}`,
        attempt: attempts.current,
        join: { pin, nickname: name },
      });
    } catch {
      setSubmitError("errorNetwork");
      setJoining(false);
    }
  }

  const socketError = socket.error
    ? errorTranslationKey(socket.error.code)
    : null;
  const errorKey = notice ?? submitError ?? socketError;
  const state = socket.state;
  const waiting = joining && state === null && !errorKey;
  const resuming =
    !joining && connection !== null && state === null && !errorKey;
  const players = state ? lobbyPlayers(state) : null;
  const currentPlayerId = state?.role === "player" ? state.me.id : null;
  const liveState =
    state?.role === "player" &&
    (state.status === "playing" || state.status === "paused")
      ? state
      : null;
  const finishedState =
    state?.role === "player" && state.status === "finished" ? state : null;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-6 py-12">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          {t("joinTitle")}
        </h1>
        <div className="flex items-center gap-2">
          <LanguageToggle />
        </div>
      </div>

      <ReconnectNotice reconnecting={socket.reconnecting} />

      {errorKey ? (
        <p
          data-testid="error-message"
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {t(errorKey)}
        </p>
      ) : null}

      {finishedState ? (
        <PlayerResult
          result={finishedState.result}
          tickets={finishedState.tickets}
          send={socket.send}
        />
      ) : liveState ? (
        <PlayerGame
          state={liveState}
          send={socket.send}
          reactions={socket.reactions}
        />
      ) : state ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-medium">{t("lobbyTitle")}</h2>
          {state.role === "player" ? (
            <button
              type="button"
              data-testid="scan-qr-button"
              onClick={() => setScanning(true)}
              className="rounded-lg border border-zinc-300 px-5 py-3 text-base font-medium dark:border-zinc-700"
            >
              {t("scanButton")}
            </button>
          ) : null}
          {state.role === "player" && state.status === "lobby" ? (
            <NicknameForm
              key={state.me.nickname}
              nickname={state.me.nickname}
              send={socket.send}
            />
          ) : null}
          {state.role === "spectator" ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {t("joinedCount", { count: state.public.joinedCount })}
            </p>
          ) : players ? (
            <LobbyList players={players} currentPlayerId={currentPlayerId} />
          ) : null}
          {state.role === "player" && state.tickets.length > 0 ? (
            <PlayerTickets tickets={state.tickets} />
          ) : null}
        </section>
      ) : waiting || resuming ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {t(waiting ? "joining" : "loading")}
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <button
            type="button"
            data-testid="scan-qr-button"
            onClick={() => setScanning(true)}
            className="rounded-lg border border-zinc-300 px-5 py-3 text-base font-medium dark:border-zinc-700"
          >
            {t("scanButton")}
          </button>

          <label htmlFor="join-pin" className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{t("pinLabel")}</span>
            <input
              id="join-pin"
              name="pin"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={pinOverride ?? queryPin}
              onChange={(event) =>
                setPinOverride(normalizePin(event.target.value))
              }
              placeholder={t("pinPlaceholder")}
              className="rounded-lg border border-zinc-300 px-3 py-2 font-mono text-lg tracking-widest dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>

          <label
            htmlFor="join-nickname"
            className="flex flex-col gap-1 text-sm"
          >
            <span className="font-medium">{t("nicknameLabel")}</span>
            <input
              id="join-nickname"
              name="nickname"
              autoComplete="nickname"
              maxLength={20}
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              placeholder={t("nicknamePlaceholder")}
              className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>

          <button
            type="submit"
            disabled={waiting}
            className="rounded-lg bg-zinc-900 px-5 py-3 text-base font-medium text-white disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {t(waiting ? "joining" : "joinButton")}
          </button>
        </form>
      )}

      {scanning ? (
        <QrScanner onResult={handleScan} onClose={() => setScanning(false)} />
      ) : null}
    </main>
  );
}

function normalizePin(value: string | null): string {
  return (value ?? "").replace(/\D/g, "").slice(0, 6);
}

function NicknameForm({
  nickname,
  send,
}: {
  nickname: string;
  send: (message: ClientMessage) => void;
}) {
  const { t } = useLanguage();
  const inputId = useId();
  const [draft, setDraft] = useState(nickname);
  const [error, setError] = useState<TranslationKey | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = draft.trim();

    if (name.length < 1 || name.length > 20) {
      setError("errorNicknameInvalid");
      return;
    }

    setError(null);
    setDraft(name);
    send({ type: "update-nickname", nickname: name });
  }

  return (
    <form
      data-testid="nickname-form"
      onSubmit={handleSubmit}
      className="flex flex-wrap items-end gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"
    >
      <label htmlFor={inputId} className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{t("nicknameLabel")}</span>
        <input
          id={inputId}
          name="nickname"
          autoComplete="nickname"
          maxLength={20}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
        />
      </label>
      <button
        type="submit"
        className="min-h-12 rounded-lg bg-zinc-900 px-5 py-2 text-base font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
      >
        {t("nicknameSave")}
      </button>
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t(error)}
        </p>
      ) : null}
    </form>
  );
}

function lobbyPlayers(state: RoleState): LobbyPlayer[] | null {
  if (state.role === "player") return state.lobby;
  if (state.role === "host" || state.role === "cohost") {
    return state.session.players;
  }
  return null;
}
