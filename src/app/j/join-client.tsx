"use client";

import Link from "next/link";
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
import { PlayerGame } from "@/components/player-game";
import { PlayerResult } from "@/components/player-result";
import { PlayerTickets } from "@/components/player-tickets";
import { QrScanner } from "@/components/qr-scanner";
import { ReconnectNotice } from "@/components/reconnect-notice";
import { TicketGrid } from "@/components/ticket-grid";
import { useLanguage } from "@/components/language-provider";
import {
  claimFailureMessage,
  readClaimFailure,
  type ClaimFailure,
} from "@/lib/claim-failure";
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
  ClaimRejectedMessage,
  ClientMessage,
  SessionStatus,
  TicketOption,
  TicketPreviewMessage,
} from "../../../shared/protocol";

export function JoinClient() {
  const router = useRouter();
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
  const [scanning, setScanning] = useState(false);
  const [ticketCode, setTicketCode] = useState("");
  const [codePreview, setCodePreview] = useState<TicketPreviewMessage | null>(
    null,
  );
  const [codePending, setCodePending] = useState(false);
  const [codeClaiming, setCodeClaiming] = useState(false);
  const [codeError, setCodeError] = useState<TranslationKey | null>(null);
  const [claimFailure, setClaimFailure] = useState<ClaimFailure | null>(() =>
    readClaimFailure(searchParams),
  );
  const [lookup, setLookup] = useState<{
    pin: string;
    sessionId: string;
  } | null>(null);
  const effectivePin = normalizePin(pinOverride ?? queryPin);

  const lastPin = useRef<string | null>(null);
  const attempts = useRef(0);
  const savedSeat = useRef<string | null>(null);
  const hostRedirect = useRef<string | null>(null);
  const codeLookup = useRef(false);
  const seenPreview = useRef<TicketPreviewMessage | null>(null);
  const seenRejection = useRef<ClaimRejectedMessage | null>(null);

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
    if (state?.role === "player" || effectivePin.length !== 6) {
      return;
    }

    const controller = new AbortController();
    fetch(`${gameHttpUrl()}/sessions?pin=${effectivePin}`, {
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        if (typeof body !== "object" || body === null) return;
        const sessionId = (body as { sessionId?: unknown }).sessionId;
        if (typeof sessionId === "string") {
          setLookup({ pin: effectivePin, sessionId });
        }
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
    const preview = socket.ticketPreview;
    if (!preview || preview === seenPreview.current) return;
    seenPreview.current = preview;
    if (!codeLookup.current) return;
    setCodePending(false);
    setCodeClaiming(false);
    setCodePreview(preview);
  }, [socket.ticketPreview]);

  useEffect(() => {
    const rejection = socket.claimRejection;
    if (!rejection || rejection === seenRejection.current) return;
    seenRejection.current = rejection;
    if (!codeLookup.current) return;
    setCodeClaiming(false);
    setCodePreview(null);
    setCodeError(
      rejection.reason === "claimed"
        ? "claimRejectedAlreadyClaimed"
        : rejection.reason === "revoked"
          ? "claimRevoked"
          : rejection.reason === "limit"
            ? "claimRejectedLimit"
            : rejection.reason === "closed"
              ? "claimClosed"
              : "claimNotFound",
    );
  }, [socket.claimRejection]);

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

  function handleScan(value: string) {
    const target = readScanTarget(value, window.location.origin);
    if (!target) return;

    setScanning(false);
    if (target.kind === "ticket") {
      router.push(target.path);
      return;
    }
    router.push(`/j?pin=${target.pin}`);
  }

  function handleCodeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = ticketCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      setCodeError("ticketCodeInvalid");
      return;
    }

    codeLookup.current = true;
    setTicketCode(code);
    setClaimFailure(null);
    setCodeError(null);
    setCodePreview(null);
    setCodeClaiming(false);
    setCodePending(true);
    socket.send({ type: "preview-ticket", code });
  }

  function handleCodeClaim() {
    const ticket = codePreview?.ticket;
    if (!ticket) return;

    setClaimFailure(null);
    setCodeError(null);
    setCodeClaiming(true);
    socket.send({ type: "claim-ticket", code: ticket.code });
  }

  function clearTicketCode() {
    codeLookup.current = false;
    setTicketCode("");
    setCodePreview(null);
    setCodeError(null);
    setCodePending(false);
    setCodeClaiming(false);
  }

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
  const alertMessage = errorKey
    ? t(errorKey)
    : claimFailure
      ? claimFailureMessage(claimFailure, t)
      : null;
  const state = socket.state;
  const freeClaimLimitReached =
    state?.role === "player" &&
    state.settings.maxTicketsPerPlayer !== null &&
    state.me.ticketCount >= state.settings.maxTicketsPerPlayer;
  const freeClaimDisabled =
    state?.role !== "player" ||
    socket.reconnecting ||
    !claimingOpen(state.status) ||
    freeClaimLimitReached;
  const waiting = joining && state === null && !errorKey;
  const resuming =
    !joining && connection !== null && state === null && !errorKey;
  const codeTicket =
    codePreview?.status === "available" ? codePreview.ticket : null;
  const codeTicketOwned =
    codeTicket !== null &&
    state?.role === "player" &&
    state.tickets.some((ticket) => ticket.id === codeTicket.id);
  if (codeTicketOwned) {
    setTicketCode("");
    setCodePreview(null);
    setCodeError(null);
    setCodePending(false);
    setCodeClaiming(false);
  }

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
      ? `/p/${state.sessionId}`
      : effectivePin.length === 6 && lookup?.pin === effectivePin
        ? `/p/${lookup.sessionId}`
        : null;

  function handleFreeClaim() {
    if (freeClaimDisabled) return;
    socket.send({ type: "claim-free-ticket" });
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-6 py-12">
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
          <PlayerGame state={liveState} send={socket.send} />
          <ClaimPanel
            ticketCode={ticketCode}
            onTicketCodeChange={(value) => {
              setTicketCode(value);
              setCodeError(null);
            }}
            onCodeSubmit={handleCodeSubmit}
            codePending={codePending}
            codeError={codeError}
            reconnecting={socket.reconnecting}
            codePreview={codePreview}
            codeTicket={codeTicket}
            codeTicketOwned={codeTicketOwned}
            codeClaiming={codeClaiming}
            onCodeClaim={handleCodeClaim}
            onClearCode={clearTicketCode}
            onScan={() => setScanning(true)}
            onFreeClaim={handleFreeClaim}
            freeClaimDisabled={freeClaimDisabled}
            freeClaimLimitReached={freeClaimLimitReached}
          />
        </section>
      ) : state ? (
        <section
          data-testid={state.role === "player" ? "player-lobby" : undefined}
          className="flex flex-col gap-3"
        >
          {state.role === "player" ? (
            <ClaimPanel
              ticketCode={ticketCode}
              onTicketCodeChange={(value) => {
                setTicketCode(value);
                setCodeError(null);
              }}
              onCodeSubmit={handleCodeSubmit}
              codePending={codePending}
              codeError={codeError}
              reconnecting={socket.reconnecting}
              codePreview={codePreview}
              codeTicket={codeTicket}
              codeTicketOwned={codeTicketOwned}
              codeClaiming={codeClaiming}
              onCodeClaim={handleCodeClaim}
              onClearCode={clearTicketCode}
              onScan={() => setScanning(true)}
              onFreeClaim={handleFreeClaim}
              freeClaimDisabled={freeClaimDisabled}
              freeClaimLimitReached={freeClaimLimitReached}
            />
          ) : null}
          {state.role === "player" && state.tickets.length > 0 ? (
            <PlayerTickets tickets={state.tickets} />
          ) : null}
          {state.role === "player" && state.status === "lobby" ? (
            <NicknameForm
              key={state.me.nickname}
              nickname={state.me.nickname}
              send={socket.send}
            />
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
            className="festive-cta rounded-lg px-5 py-3 text-base font-medium disabled:opacity-60"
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

function claimingOpen(status: SessionStatus): boolean {
  return (
    status === "lobby" ||
    status === "claiming" ||
    status === "playing" ||
    status === "paused"
  );
}

function normalizePin(value: string | null): string {
  return (value ?? "").replace(/\D/g, "").slice(0, 6);
}

function ClaimPanel({
  ticketCode,
  onTicketCodeChange,
  onCodeSubmit,
  codePending,
  codeError,
  reconnecting,
  codePreview,
  codeTicket,
  codeTicketOwned,
  codeClaiming,
  onCodeClaim,
  onClearCode,
  onScan,
  onFreeClaim,
  freeClaimDisabled,
  freeClaimLimitReached,
}: {
  ticketCode: string;
  onTicketCodeChange: (value: string) => void;
  onCodeSubmit: (event: FormEvent<HTMLFormElement>) => void;
  codePending: boolean;
  codeError: TranslationKey | null;
  reconnecting: boolean;
  codePreview: TicketPreviewMessage | null;
  codeTicket: TicketOption | null;
  codeTicketOwned: boolean;
  codeClaiming: boolean;
  onCodeClaim: () => void;
  onClearCode: () => void;
  onScan: () => void;
  onFreeClaim: () => void;
  freeClaimDisabled: boolean;
  freeClaimLimitReached: boolean;
}) {
  const { t } = useLanguage();
  const codeInputId = useId();

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <button
          type="button"
          data-testid="claim-ticket-button"
          onClick={onFreeClaim}
          disabled={freeClaimDisabled}
          className="festive-cta min-h-12 rounded-lg px-5 py-3 text-base font-semibold disabled:opacity-60"
        >
          {t("claimTicketButton")}
        </button>
        {freeClaimLimitReached ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {t("claimRejectedLimit")}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        data-testid="scan-qr-button"
        onClick={onScan}
        className="border-accent-gold bg-accent-gold text-accent-gold-ink min-h-12 rounded-lg border-2 px-5 py-3 text-base font-semibold shadow-sm transition hover:brightness-105 active:translate-y-px"
      >
        {t("scanButton")}
      </button>
      <form
        onSubmit={onCodeSubmit}
        data-testid="ticket-code-form"
        className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"
      >
        <label htmlFor={codeInputId} className="text-sm font-medium">
          {t("ticketCodeLabel")}
        </label>
        <div className="flex gap-2">
          <input
            id={codeInputId}
            name="ticket-code"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={6}
            value={ticketCode}
            onChange={(event) =>
              onTicketCodeChange(
                event.target.value
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, "")
                  .slice(0, 6),
              )
            }
            placeholder={t("ticketCodePlaceholder")}
            className="min-w-0 flex-1 rounded-lg border border-zinc-300 px-3 py-2 font-mono text-lg tracking-widest uppercase dark:border-zinc-700 dark:bg-zinc-900"
          />
          <button
            type="submit"
            disabled={codePending || reconnecting}
            className="festive-cta min-h-11 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-60"
          >
            {t("ticketCodeButton")}
          </button>
        </div>
        {codePending ? (
          <p role="status" className="text-sm text-zinc-500 dark:text-zinc-400">
            {t("ticketCodeSearching")}
          </p>
        ) : null}
        {codeError ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {t(codeError)}
          </p>
        ) : null}
      </form>
      {codePreview ? (
        <section
          data-testid="ticket-code-preview"
          className="ticket-paper flex flex-col gap-3 rounded-xl p-4"
        >
          {codeTicket && !codeTicketOwned ? (
            <>
              <p className="text-center font-mono text-3xl tracking-widest">
                {codeTicket.code}
              </p>
              <TicketGrid rows={codeTicket.rows} />
              <p className="text-sm font-medium">{t("claimPreviewHeading")}</p>
              <button
                type="button"
                data-testid="ticket-code-claim"
                onClick={onCodeClaim}
                disabled={codeClaiming || reconnecting}
                className="festive-cta min-h-12 rounded-lg px-5 py-3 text-base font-semibold disabled:opacity-60"
              >
                {t(codeClaiming ? "claiming" : "claimButton")}
              </button>
            </>
          ) : (
            <p className="text-sm font-medium">
              {codeTicketOwned
                ? t("claimSuccess")
                : (codePreviewMessage(codePreview, t) ?? t("claimNotFound"))}
            </p>
          )}
          <button
            type="button"
            onClick={onClearCode}
            className="self-start text-sm underline"
          >
            {t("scanClose")}
          </button>
        </section>
      ) : null}
    </div>
  );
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

type Translate = ReturnType<typeof useLanguage>["t"];

function codePreviewMessage(
  preview: TicketPreviewMessage,
  t: Translate,
): string | null {
  if (preview.status === "owned") return t("claimSuccess");
  if (preview.status === "claimed") {
    return t("claimClaimedBy", { nickname: preview.ownerNickname ?? "?" });
  }
  if (preview.status === "revoked") return t("claimRevoked");
  if (preview.status === "closed") return t("claimClosed");
  if (preview.status === "not-found") return t("claimNotFound");
  return null;
}
