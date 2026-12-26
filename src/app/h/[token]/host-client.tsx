"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { AssignTicketsDialog } from "@/components/assign-tickets-dialog";
import { HostGame } from "@/components/host-game";
import { HostSettings } from "@/components/host-settings";
import { HostTickets } from "@/components/host-tickets";
import { LanguageToggle } from "@/components/language-toggle";
import { LobbyList } from "@/components/lobby-list";
import { ReconnectNotice } from "@/components/reconnect-notice";
import { useLanguage } from "@/components/language-provider";
import { gameHttpUrl } from "@/lib/game-url";
import { archiveFinishedGame, removeArchivedGame } from "@/lib/host-archive";
import type { TranslationKey } from "@/lib/i18n";
import { errorTranslationKey } from "@/lib/session-errors";
import { writeHostSession, type HostSession } from "@/lib/session-storage";
import { useOrigin } from "@/lib/use-origin";
import { useQrDataUrl } from "@/lib/use-qr-data-url";
import { useSessionLanguage } from "@/lib/use-session-language";
import {
  useSessionSocket,
  type SessionConnection,
} from "@/lib/use-session-socket";
import { useStoredHostSession } from "@/lib/use-stored-session";
import type {
  ClientMessage,
  Player,
  SessionState,
} from "../../../../shared/protocol";

const HOST_TABS = [
  "general",
  "play",
  "participants",
  "tickets",
  "settings",
] as const;

type HostTab = (typeof HOST_TABS)[number];

const TAB_LABELS: Record<HostTab, TranslationKey> = {
  general: "hostTabGeneral",
  play: "hostTabPlay",
  participants: "hostTabParticipants",
  tickets: "hostTabTickets",
  settings: "hostTabSettings",
};

function normaliseTab(value: string | undefined): HostTab {
  return HOST_TABS.find((tab) => tab === value) ?? "general";
}

function tabHref(credential: string, tab: HostTab): string {
  return tab === "general" ? `/h/${credential}` : `/h/${credential}/${tab}`;
}

export function HostClient({ credential }: { credential: string }) {
  const pathname = usePathname();
  const tab = normaliseTab(pathname.split("/").filter(Boolean)[2]);
  const { t } = useLanguage();
  const origin = useOrigin();
  const router = useRouter();
  const storedSession = useStoredHostSession(credential);

  const [localConnection, setLocalConnection] =
    useState<SessionConnection | null>(null);
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<TranslationKey | null>(null);
  const [terminal, setTerminal] = useState<TranslationKey | null>(null);
  const [assigningPlayerId, setAssigningPlayerId] = useState<string | null>(
    null,
  );
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const attempts = useRef(0);

  const resumeConnection = useMemo<SessionConnection | null>(() => {
    if (!storedSession) return null;
    return {
      sessionId: storedSession.sessionId,
      query: `token=${encodeURIComponent(storedSession.hostToken)}`,
      attempt: 0,
    };
  }, [storedSession]);

  const connection = localConnection ?? resumeConnection;
  const socket = useSessionSocket(connection);

  const state = socket.state;
  const hostState =
    state && (state.role === "host" || state.role === "cohost") ? state : null;

  useSessionLanguage(hostState?.session.settings.language);

  const assigningPlayer =
    hostState?.session.players.find(
      (player) => player.id === assigningPlayerId,
    ) ?? null;
  const finishedSession = useRef<SessionState | null>(null);

  const finishedAt =
    hostState && hostState.session.status === "finished"
      ? (hostState.session.game.result?.finishedAt ?? null)
      : null;
  const finishKey =
    hostState && finishedAt !== null
      ? `${hostState.session.id}:${finishedAt}`
      : null;

  useEffect(() => {
    finishedSession.current = hostState?.session ?? null;
  }, [hostState]);

  useEffect(() => {
    const session = finishedSession.current;
    if (!session || session.status !== "finished" || !session.game.result) {
      return;
    }
    archiveFinishedGame(session);
  }, [finishKey]);

  function sendGameMessage(message: ClientMessage) {
    if (message.type === "reject-claim") {
      const result = hostState?.session.game.result;
      if (hostState && result) {
        removeArchivedGame(hostState.session.id, result.finishedAt);
      }
    }
    if (message.type === "rematch") {
      router.push(tabHref(credential, "general"));
    }
    socket.send(message);
  }

  function startGame() {
    socket.send({ type: "start-game" });
    router.push(tabHref(credential, "play"));
  }

  function openAssignment(player: Player) {
    setAssigningPlayerId(player.id);
  }

  const socketError = socket.error
    ? errorTranslationKey(socket.error.code)
    : null;
  const closeError =
    socket.closeCode === 4001
      ? "hostSessionExpired"
      : socket.closeCode === 4002
        ? "errorSessionNotReady"
        : socket.closeCode === 4004
          ? "errorSessionClosed"
          : socket.closeCode !== null
            ? "errorNetwork"
            : null;
  const errorKey =
    terminal ??
    formError ??
    socketError ??
    closeError ??
    (state && !hostState ? "hostStateError" : null);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const nickname = name.trim();
    setFormError(null);
    setTerminal(null);

    if (!nickname || nickname.length > 20) {
      setFormError("errorNicknameInvalid");
      return;
    }
    if (!credential) {
      setTerminal("hostCredentialInvalid");
      return;
    }

    setSubmitting(true);

    try {
      const response = await fetch(`${gameHttpUrl()}/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ credential }),
      });

      if (response.status === 409) {
        setTerminal("hostCredentialUsed");
        return;
      }
      if (response.status === 410) {
        setTerminal("hostCredentialRevoked");
        return;
      }
      if (response.status === 404) {
        setTerminal("hostCredentialInvalid");
        return;
      }
      if (!response.ok) {
        setFormError("errorNetwork");
        return;
      }

      const body = (await response.json()) as {
        sessionId?: unknown;
        pin?: unknown;
        hostToken?: unknown;
        hostPlayerId?: unknown;
      };
      if (
        typeof body.sessionId !== "string" ||
        typeof body.pin !== "string" ||
        typeof body.hostToken !== "string" ||
        typeof body.hostPlayerId !== "string"
      ) {
        setFormError("errorNetwork");
        return;
      }

      const stored: HostSession = {
        credential,
        sessionId: body.sessionId,
        pin: body.pin,
        hostToken: body.hostToken,
        hostPlayerId: body.hostPlayerId,
        nickname,
      };
      writeHostSession(stored);

      attempts.current += 1;
      setLocalConnection({
        sessionId: stored.sessionId,
        query:
          `token=${encodeURIComponent(stored.hostToken)}` +
          `&nickname=${encodeURIComponent(nickname)}`,
        attempt: attempts.current,
      });
    } catch {
      setFormError("errorNetwork");
    } finally {
      setSubmitting(false);
    }
  }

  const pin = hostState?.session.pin ?? storedSession?.pin ?? null;
  const joinLink = pin ? `${origin}/j?pin=${pin}` : "";
  const qrUrl = useQrDataUrl(tab === "general" ? joinLink : "");

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1
          data-testid="host-session-title"
          className="text-3xl font-semibold tracking-tight"
        >
          {mounted
            ? hostState?.session.settings.sessionName ||
              t(hostState || connection ? "hostLobbyTitle" : "hostTitle")
            : t("loading")}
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

      {terminal ? (
        <Link href="/j" className="text-sm underline">
          {t("hostJoinLinkText")}
        </Link>
      ) : hostState && pin ? (
        <>
          <nav
            aria-label={t("hostTabsLabel")}
            className="border-b border-zinc-200 dark:border-zinc-800"
          >
            <ul className="-mb-px flex gap-1 overflow-x-auto">
              {HOST_TABS.map((item) => {
                const active = item === tab;
                return (
                  <li key={item} className="shrink-0">
                    <Link
                      href={tabHref(credential, item)}
                      data-testid={`host-tab-${item}`}
                      aria-current={active ? "page" : undefined}
                      className={
                        active
                          ? "flex min-h-11 items-center border-b-2 border-zinc-900 px-4 text-sm font-semibold whitespace-nowrap text-zinc-900 dark:border-zinc-100 dark:text-zinc-100"
                          : "flex min-h-11 items-center border-b-2 border-transparent px-4 text-sm font-medium whitespace-nowrap text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                      }
                    >
                      {t(TAB_LABELS[item])}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          {tab === "general" ? (
            <section
              data-testid="host-panel-general"
              className="flex flex-col gap-4"
            >
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-medium tracking-widest text-zinc-500 uppercase">
                    {t("hostPinLabel")}
                  </p>
                  <p
                    data-testid="pin-display"
                    className="font-mono text-4xl tracking-widest"
                  >
                    {pin}
                  </p>
                </div>
                <div className="min-w-0 text-sm">
                  <p className="text-xs font-medium tracking-widest text-zinc-500 uppercase">
                    {t("hostJoinLinkLabel")}
                  </p>
                  <a href={joinLink} className="break-all underline">
                    {joinLink}
                  </a>
                </div>
                <div className="text-sm">
                  <a
                    data-testid="presentation-link"
                    href={`${origin}/p?pin=${pin}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    {t("hostPresentationLink")}
                  </a>
                </div>
                {qrUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    data-testid="host-join-qr"
                    src={qrUrl}
                    alt={t("presentQrAlt")}
                    className="h-32 w-32 rounded-lg bg-white p-2"
                  />
                ) : null}
              </div>

              {hostState.session.status === "lobby" ? (
                hostState.role === "host" ? (
                  <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                    <p className="text-sm text-zinc-600 dark:text-zinc-300">
                      {t("hostStartHint")}
                    </p>
                    <button
                      type="button"
                      onClick={startGame}
                      className="festive-cta min-h-12 rounded-lg px-5 py-3 text-base font-medium"
                    >
                      {t("hostStartButton")}
                    </button>
                  </section>
                ) : null
              ) : null}
            </section>
          ) : tab === "play" ? (
            <section
              data-testid="host-panel-play"
              className="flex flex-col gap-4"
            >
              {hostState.session.status === "lobby" ? (
                <p className="text-sm text-zinc-600 dark:text-zinc-300">
                  {t("hostPlayWaiting")}
                </p>
              ) : (
                <HostGame
                  role={hostState.role}
                  status={hostState.session.status}
                  game={hostState.session.game}
                  manualReveal={hostState.session.settings.manualReveal}
                  send={sendGameMessage}
                />
              )}
            </section>
          ) : tab === "participants" ? (
            <section
              data-testid="host-panel-participants"
              className="flex flex-col gap-4"
            >
              <LobbyList
                players={hostState.session.players}
                emptyLabel={t("hostWaiting")}
                renderActions={(player) =>
                  player.role === "host" ? null : (
                    <>
                      {player.role === "player" ? (
                        <button
                          type="button"
                          data-testid="assign-tickets-button"
                          data-player-id={player.id}
                          disabled={hostState.session.status === "finished"}
                          onClick={() => openAssignment(player)}
                          className="min-h-10 rounded-lg border border-zinc-300 px-3 py-1 text-xs font-medium disabled:opacity-60 dark:border-zinc-700"
                        >
                          {t("assignTickets")}
                        </button>
                      ) : null}
                      {player.role !== "cohost" ? (
                        <button
                          type="button"
                          onClick={() =>
                            socket.send({
                              type: "appoint-cohost",
                              playerId: player.id,
                            })
                          }
                          className="rounded-lg border border-zinc-300 px-3 py-1 text-xs font-medium dark:border-zinc-700"
                        >
                          {t("hostMakeCohost")}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() =>
                          socket.send({
                            type: "remove-player",
                            playerId: player.id,
                          })
                        }
                        className="rounded-lg border border-red-300 px-3 py-1 text-xs font-medium text-red-700 dark:border-red-800 dark:text-red-300"
                      >
                        {t("hostRemove")}
                      </button>
                    </>
                  )
                }
              />
            </section>
          ) : tab === "tickets" ? (
            <section
              data-testid="host-panel-tickets"
              className="flex flex-col gap-4"
            >
              <HostTickets
                session={hostState.session}
                onAssign={openAssignment}
              />
            </section>
          ) : (
            <section
              data-testid="host-panel-settings"
              className="flex flex-col gap-4"
            >
              <HostSettings
                settings={hostState.session.settings}
                canSave={hostState.role === "host"}
                locked={hostState.session.status !== "lobby"}
                send={socket.send}
              />
            </section>
          )}

          {assigningPlayer ? (
            <AssignTicketsDialog
              key={assigningPlayer.id}
              player={assigningPlayer}
              tickets={hostState.session.tickets}
              maxTickets={hostState.session.settings.maxTicketsPerPlayer}
              send={socket.send}
              onClose={() => setAssigningPlayerId(null)}
            />
          ) : null}
        </>
      ) : !mounted || (connection && !errorKey) ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {t("connecting")}
        </p>
      ) : (
        <form onSubmit={handleCreate} className="flex flex-col gap-4">
          <label htmlFor="host-name" className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{t("hostNameLabel")}</span>
            <input
              id="host-name"
              name="nickname"
              autoComplete="nickname"
              maxLength={20}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("hostNamePlaceholder")}
              className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="festive-cta rounded-lg px-5 py-3 text-base font-medium disabled:opacity-60"
          >
            {t(submitting ? "hostCreating" : "hostCreateButton")}
          </button>
        </form>
      )}
    </main>
  );
}
