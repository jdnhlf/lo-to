"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { DisplayToggle } from "@/components/display-toggle";
import { LanguageToggle } from "@/components/language-toggle";
import { useLanguage } from "@/components/language-provider";
import { TicketGrid } from "@/components/ticket-grid";
import { gameHttpUrl } from "@/lib/game-url";
import type { TranslationKey } from "@/lib/i18n";
import { errorTranslationKey } from "@/lib/session-errors";
import {
  clearPlayerSession,
  readPlayerSession,
  writePlayerSession,
} from "@/lib/session-storage";
import { readTicketLink } from "@/lib/ticket-link";
import {
  useSessionSocket,
  type SessionConnection,
} from "@/lib/use-session-socket";
import { useStoredPlayerSession } from "@/lib/use-stored-session";
import type {
  ClaimRejectedMessage,
  PlayerState,
  TicketOption,
} from "../../../../shared/protocol";

export function ClaimClient() {
  const params = useParams<{ token: string }>();
  const token = params.token ?? "";
  const { t } = useLanguage();
  const link = useMemo(() => readTicketLink(token), [token]);
  const pin = link?.pin ?? null;
  const storedSession = useStoredPlayerSession(pin);

  const [nickname, setNickname] = useState("");
  const [localConnection, setLocalConnection] =
    useState<SessionConnection | null>(null);
  const [closed, setClosed] = useState(false);
  const [joining, setJoining] = useState(false);
  const [notice, setNotice] = useState<TranslationKey | null>(null);
  const [submitError, setSubmitError] = useState<TranslationKey | null>(null);
  const [chosenTicketId, setChosenTicketId] = useState<string | null>(null);

  const attempts = useRef(0);
  const sentClaim = useRef<string | null>(null);
  const claimedRef = useRef(false);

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
        if (pin) clearPlayerSession(pin);
        setClosed(true);
        setNotice("errorRemoved");
        return;
      }

      if (code === 4001) {
        if (joiningNewSeat) {
          setClosed(true);
          setNotice("errorInvalidPin");
          return;
        }
        if (pin) clearPlayerSession(pin);
        setClosed(true);
        setNotice("errorSeatExpired");
        return;
      }

      if (code === 4002) {
        setClosed(true);
        setNotice("errorSessionNotReady");
        return;
      }

      if (claimedRef.current) return;
      setClosed(true);
      setNotice("errorNetwork");
    },
    [connection, pin],
  );

  const socket = useSessionSocket(connection, handleClose);
  const { send } = socket;
  const state = socket.state;
  const player = state?.role === "player" ? state : null;
  const targetId = chosenTicketId ?? link?.ticketId ?? null;
  const claimedTicket =
    player && targetId
      ? (player.tickets.find((ticket) => ticket.id === targetId) ?? null)
      : null;

  useEffect(() => {
    claimedRef.current = claimedTicket !== null;
  }, [claimedTicket]);

  useEffect(() => {
    if (!player || !socket.token) return;

    const stored = readPlayerSession(player.pin);
    const unchanged =
      stored !== null &&
      stored.sessionId === player.sessionId &&
      stored.playerId === player.me.id &&
      stored.nickname === player.me.nickname;
    if (unchanged) return;

    writePlayerSession({
      sessionId: player.sessionId,
      pin: player.pin,
      token: socket.token,
      nickname: player.me.nickname,
      playerId: player.me.id,
    });
  }, [player, socket.token]);

  useEffect(() => {
    if (!link || !player || claimedTicket) return;
    if (socket.claimRejection) return;

    const key = `${player.sessionId}:${connection?.attempt ?? 0}`;
    if (sentClaim.current === key) return;

    sentClaim.current = key;
    send({ type: "claim-ticket", token });
  }, [
    claimedTicket,
    connection,
    link,
    player,
    send,
    socket.claimRejection,
    token,
  ]);

  async function handleJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!link) return;

    const name = nickname.trim();
    setNotice(null);
    setSubmitError(null);

    if (name.length < 1 || name.length > 20) {
      setSubmitError("errorNicknameInvalid");
      return;
    }

    setJoining(true);
    setClosed(false);

    try {
      const response = await fetch(`${gameHttpUrl()}/sessions?pin=${link.pin}`);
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
        query: `pin=${link.pin}`,
        attempt: attempts.current,
        join: { pin: link.pin, nickname: name },
      });
    } catch {
      setSubmitError("errorNetwork");
      setJoining(false);
    }
  }

  function handleClaimOption(option: TicketOption) {
    setChosenTicketId(option.id);
    send({ type: "claim-ticket", ticketId: option.id });
  }

  if (!link) {
    return (
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-6 py-12">
        <p
          data-testid="error-message"
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {t("claimInvalidLink")}
        </p>
      </main>
    );
  }

  const socketError = socket.error
    ? errorTranslationKey(socket.error.code)
    : null;
  const errorKey = claimedTicket
    ? null
    : (notice ?? submitError ?? socketError);
  const waiting =
    joining || (connection !== null && state === null && !errorKey);
  const rejection = socket.claimRejection;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-6 py-12">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          {t("claimTitle")}
        </h1>
        <div className="flex items-center gap-2">
          <DisplayToggle />
          <LanguageToggle />
        </div>
      </div>

      {errorKey ? (
        <p
          data-testid="error-message"
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {t(errorKey)}
        </p>
      ) : null}

      {claimedTicket ? (
        <section
          data-testid="claim-ticket"
          className="ticket-paper flex flex-col gap-3 rounded-lg px-4 py-4"
        >
          <p className="text-lg font-medium">{t("claimSuccess")}</p>
          <p
            data-testid="ticket-code"
            className="font-mono text-3xl tracking-widest"
          >
            {claimedTicket.code}
          </p>
          <TicketGrid rows={claimedTicket.rows} />
          <Link href={`/join?pin=${link.pin}`} className="text-sm underline">
            {t("claimLobbyLink")}
          </Link>
        </section>
      ) : rejection && player ? (
        <section className="flex flex-col gap-3">
          <p
            role="alert"
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
          >
            {rejectionMessage(rejection, player, t)}
          </p>
          {rejection.unclaimed.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {rejection.unclaimed.map((option) => (
                <li
                  key={option.id}
                  data-testid="unclaimed-option"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="font-mono text-lg tracking-widest">
                      {option.code}
                    </span>
                    <TicketGrid rows={option.rows} />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleClaimOption(option)}
                    className="min-h-10 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                  >
                    {t("claimButton")}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : player ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {t("claiming")}
        </p>
      ) : state ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {t("claimClosed")}
        </p>
      ) : waiting ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {t(joining ? "joining" : "loading")}
        </p>
      ) : (
        <form onSubmit={handleJoin} className="flex flex-col gap-4">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {t("claimJoinPrompt")}
          </p>
          <label
            htmlFor="claim-nickname"
            className="flex flex-col gap-1 text-sm"
          >
            <span className="font-medium">{t("nicknameLabel")}</span>
            <input
              id="claim-nickname"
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
            disabled={joining}
            className="rounded-lg bg-zinc-900 px-5 py-3 text-base font-medium text-white disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {t(joining ? "joining" : "joinButton")}
          </button>
        </form>
      )}
    </main>
  );
}

type Translate = ReturnType<typeof useLanguage>["t"];

function rejectionMessage(
  rejection: ClaimRejectedMessage,
  player: PlayerState,
  t: Translate,
): string {
  if (rejection.reason === "claimed") {
    return t("claimClaimedBy", { nickname: rejection.ownerNickname ?? "?" });
  }
  if (rejection.reason === "revoked") return t("claimRevoked");
  if (rejection.reason === "limit") {
    return t("claimLimit", {
      limit: player.settings.maxTicketsPerPlayer ?? 0,
    });
  }
  if (rejection.reason === "closed") return t("claimClosed");
  return t("claimNotFound");
}
