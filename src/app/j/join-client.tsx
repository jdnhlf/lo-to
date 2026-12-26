"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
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
import { PlayerGame } from "@/components/player-game";
import { PlayerQr } from "@/components/player-qr";
import { PlayerResult } from "@/components/player-result";
import { PlayerTickets } from "@/components/player-tickets";
import { PreviousTickets } from "@/components/previous-tickets";
import { ReconnectNotice } from "@/components/reconnect-notice";
import { useLanguage } from "@/components/language-provider";
import type { TranslationKey } from "@/lib/i18n";
import { errorTranslationKey } from "@/lib/session-errors";
import { lookupSessionByPin } from "@/lib/session-lookup";
import {
  clearPlayerSession,
  readPlayerSession,
  writeHostSession,
  writePlayerSession,
  type PlayerSession,
} from "@/lib/session-storage";
import { useSessionLanguage } from "@/lib/use-session-language";
import {
  useSessionSocket,
  type SessionConnection,
} from "@/lib/use-session-socket";
import { useStoredPlayerSession } from "@/lib/use-stored-session";
import type { ClientMessage } from "../../../shared/protocol";

export function JoinClient() {
  const searchParams = useSearchParams();
  const { t } = useLanguage();
  const queryPin = normalizePin(searchParams.get("pin"));
  const storedSession = useStoredPlayerSession(queryPin);

  const [pinOverride, setPinOverride] = useState<string | null>(null);
  const [nickname, setNickname] = useState("");
  const [localConnection, setLocalConnection] =
    useState<SessionConnection | null>(null);
  const [closed, setClosed] = useState(false);
  const [joining, setJoining] = useState(false);
  const [submitError, setSubmitError] = useState<TranslationKey | null>(null);
  const [notice, setNotice] = useState<TranslationKey | null>(null);
  const [lookedUpPin, setLookedUpPin] = useState<string | null>(null);
  const effectivePin = normalizePin(pinOverride ?? queryPin);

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
  useSessionLanguage(
    socket.state?.role === "player"
      ? socket.state.settings.language
      : undefined,
  );

  useEffect(() => {
    const state = socket.state;
    if (state?.role === "player" || effectivePin.length !== 6) {
      return;
    }

    const controller = new AbortController();
    lookupSessionByPin(effectivePin, controller.signal)
      .then((sessionId) => {
        if (sessionId !== null) setLookedUpPin(effectivePin);
      })
      .catch(() => {});

    return () => controller.abort();
  }, [effectivePin, socket.state]);

  useEffect(() => {
    const state = socket.state;
    const token = socket.token;
    if (!state || !token) return;

    if (state.role !== "player") return;

    const session: PlayerSession = {
      sessionId: state.sessionId,
      pin: state.pin,
      token,
      nickname: state.me.nickname,
      playerId: state.me.id,
    };
    const seat = `player:${state.sessionId}:${state.me.id}:${state.me.nickname}`;

    if (savedSeat.current !== seat) {
      savedSeat.current = seat;
      window.history.replaceState(null, "", `/j?pin=${session.pin}`);
    }

    const stored = readPlayerSession(session.pin);
    const unchanged =
      stored !== null &&
      stored.sessionId === session.sessionId &&
      stored.playerId === session.playerId &&
      stored.nickname === session.nickname;

    if (!unchanged) writePlayerSession(session);
  }, [socket.state, socket.token]);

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
    window.location.replace(`/h/${credential}`);
  }, [socket.hostToken]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const pin = effectivePin;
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
    lastPin.current = pin;
    setClosed(false);

    try {
      const sessionId = await lookupSessionByPin(pin);
      if (sessionId === null) {
        setSubmitError("errorInvalidPin");
        setJoining(false);
        return;
      }

      attempts.current += 1;
      setLocalConnection({
        sessionId,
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
  const alertMessage = errorKey ? t(errorKey) : null;
  const state = socket.state;
  const waiting = joining && state === null && !errorKey;
  const resuming =
    !joining && connection !== null && state === null && !errorKey;

  const liveState =
    state?.role === "player" &&
    (state.status === "playing" || state.status === "paused")
      ? state
      : null;
  const finishedState =
    state?.role === "player" && state.status === "finished" ? state : null;
  const sessionName =
    state?.role === "player" ? state.settings.sessionName : "";
  const presentationHref =
    state?.role === "player"
      ? `/p?pin=${state.pin}`
      : effectivePin.length === 6 && lookedUpPin === effectivePin
        ? `/p?pin=${effectivePin}`
        : null;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1
          data-testid="player-session-title"
          className="text-3xl font-semibold tracking-tight"
        >
          {sessionName || t(state ? "lobbyTitle" : "joinTitle")}
        </h1>
        <div className="flex items-center gap-2">
          {presentationHref ? (
            <Link
              href={presentationHref}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="player-presentation-link"
              className="text-sm underline"
            >
              {t("hostPresentationLink")}
            </Link>
          ) : null}
          <LanguageToggle />
        </div>
      </div>

      <ReconnectNotice reconnecting={socket.reconnecting} />

      {alertMessage ? (
        <p
          data-testid="error-message"
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {alertMessage}
        </p>
      ) : null}

      {finishedState ? (
        <PlayerResult
          result={finishedState.result}
          tickets={finishedState.tickets}
          send={socket.send}
        />
      ) : liveState ? (
        <section className="flex flex-col gap-4">
          <PlayerQr pin={liveState.pin} playerId={liveState.me.id} />
          <PlayerGame state={liveState} send={socket.send} />
        </section>
      ) : state?.role === "player" ? (
        <section data-testid="player-lobby" className="flex flex-col gap-3">
          {state.status === "lobby" ? (
            <PlayerQr pin={state.pin} playerId={state.me.id} />
          ) : null}
          {state.tickets.length > 0 ? (
            <PlayerTickets tickets={state.tickets} />
          ) : null}
          {state.status === "lobby" &&
          (state.previousTickets ?? []).length > 0 ? (
            <PreviousTickets
              tickets={state.previousTickets ?? []}
              send={socket.send}
            />
          ) : null}
          {state.status === "lobby" ? (
            <NicknameForm
              key={state.me.nickname}
              nickname={state.me.nickname}
              send={socket.send}
            />
          ) : null}
        </section>
      ) : state ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {t("loading")}
        </p>
      ) : waiting || resuming ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {t(waiting ? "joining" : "loading")}
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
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
            className="festive-cta rounded-lg px-5 py-3 text-base font-medium disabled:opacity-60"
          >
            {t(waiting ? "joining" : "joinButton")}
          </button>
        </form>
      )}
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
        className="festive-cta min-h-12 rounded-lg px-5 py-2 text-base font-medium"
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
