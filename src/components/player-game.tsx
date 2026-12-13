"use client";

import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { TicketStatus } from "../../shared/game/rules";
import type {
  ClientMessage,
  PlayerState,
  PlayerTicket,
} from "../../shared/protocol";
import type { ReactionEvent } from "@/lib/use-session-socket";
import { useLanguage } from "./language-provider";
import { ReactionBar } from "./reaction-bar";
import { ReactionOverlay } from "./reaction-overlay";

type PlayerGameProps = {
  state: PlayerState;
  send: (message: ClientMessage) => void;
  reactions: ReactionEvent[];
};

export function PlayerGame({ state, send, reactions }: PlayerGameProps) {
  const { t } = useLanguage();
  const [openTicketId, setOpenTicketId] = useState<string | null>(null);
  const [warningNumber, setWarningNumber] = useState<number | null>(null);

  const openTicket =
    openTicketId === null
      ? null
      : (state.tickets.find((ticket) => ticket.id === openTicketId) ?? null);
  const openTicketStatus = openTicket
    ? statusLabel(openTicket.status, t)
    : null;

  function openDetail(ticketId: string) {
    setWarningNumber(null);
    setOpenTicketId(ticketId);
  }

  function backToOverview() {
    setWarningNumber(null);
    setOpenTicketId(null);
  }

  function toggleMark(ticket: PlayerTicket, number: number) {
    const marked = ticket.marks.includes(number);
    setWarningNumber(!marked && !state.drawn.includes(number) ? number : null);

    send(
      marked
        ? { type: "unmark", ticketId: ticket.id, number }
        : { type: "mark", ticketId: ticket.id, number },
    );
  }

  const lockedUntil = state.me.claimLockedUntilDrawCount;
  const sitOutDraws =
    lockedUntil !== null && state.drawn.length < lockedUntil
      ? lockedUntil - state.drawn.length
      : 0;

  function claim(ticket: PlayerTicket) {
    send({
      type: "kinh",
      ticketId: ticket.id,
      rowIndex: ticket.status.completedRows[0] ?? 0,
    });
  }

  return (
    <section data-testid="player-game" className="flex flex-col gap-4">
      <ReactionOverlay reactions={reactions} showNicknames />
      {state.hostOffer ? (
        <div className="flex flex-col items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          <p>{t("playerHostOffer")}</p>
          <button
            type="button"
            data-testid="accept-host"
            onClick={() => send({ type: "accept-host" })}
            className="festive-cta min-h-11 rounded-lg px-4 py-2 text-sm font-medium"
          >
            {t("playerAcceptHost")}
          </button>
        </div>
      ) : null}
      {openTicket ? (
        <>
          <button
            type="button"
            onClick={backToOverview}
            className="self-start rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium dark:border-zinc-700"
          >
            {t("playerBack")}
          </button>

          <CurrentNumber
            currentNumber={state.currentNumber}
            revealed={state.revealed}
            drawnCount={state.drawn.length}
          />

          {state.status === "paused" ? <PausedNotice /> : null}

          <ReactionBar send={send} />

          <div
            data-testid="ticket-detail"
            data-ticket-id={openTicket.id}
            className="flex flex-col gap-3"
          >
            <h2 className="text-lg font-medium">{t("playerDetailTitle")}</h2>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-mono text-2xl tracking-widest">
                {openTicket.code}
              </span>
              {openTicketStatus ? (
                <span
                  data-testid="ticket-status"
                  className="text-sm text-zinc-600 dark:text-zinc-300"
                >
                  {openTicketStatus}
                </span>
              ) : null}
            </div>

            <div className="grid grid-cols-5 gap-2">
              {openTicket.rows.flatMap((row, rowIndex) =>
                row.map((number) => {
                  const marked = openTicket.marks.includes(number);
                  return (
                    <button
                      key={`${rowIndex}-${number}`}
                      type="button"
                      data-testid="ticket-cell"
                      data-number={number}
                      aria-pressed={marked}
                      onClick={() => toggleMark(openTicket, number)}
                      className={
                        marked
                          ? "bg-accent-red text-background min-h-11 rounded-lg px-1 py-3 font-mono text-xl font-semibold"
                          : "min-h-11 rounded-lg border border-zinc-300 px-1 py-3 font-mono text-xl font-semibold dark:border-zinc-700"
                      }
                    >
                      {number}
                    </button>
                  );
                }),
              )}
            </div>

            {warningNumber !== null ? (
              <p
                data-testid="uncalled-warning"
                role="alert"
                className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
              >
                {t("playerUncalledWarning", { number: warningNumber })}
              </p>
            ) : null}
          </div>

          <div className="sticky bottom-0 z-10 flex flex-col gap-2 bg-white pt-2 pb-1 dark:bg-black">
            {sitOutDraws > 0 ? (
              <p
                data-testid="sit-out"
                className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-center text-sm font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
              >
                {t("playerSitOut", { count: sitOutDraws })}
              </p>
            ) : null}
            <button
              type="button"
              data-testid="kinh-button"
              disabled={state.status !== "playing" || sitOutDraws > 0}
              onClick={() => claim(openTicket)}
              className="bg-accent-gold text-accent-gold-ink min-h-12 w-full rounded-lg px-5 py-3 text-lg font-semibold disabled:opacity-60"
            >
              {t("kinh")}
            </button>
          </div>
        </>
      ) : (
        <>
          <CurrentNumber
            currentNumber={state.currentNumber}
            revealed={state.revealed}
            drawnCount={state.drawn.length}
          />

          {state.status === "paused" ? <PausedNotice /> : null}

          <ReactionBar send={send} />

          <h2 className="text-lg font-medium">{t("playerOverviewTitle")}</h2>

          {state.tickets.length === 0 ? (
            <p className="rounded-lg border border-dashed border-zinc-300 px-3 py-2 text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
              {t("playerNoTickets")}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {state.tickets.map((ticket) => {
                const status = statusLabel(ticket.status, t);
                return (
                  <li
                    key={ticket.id}
                    className="flex flex-col gap-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800"
                  >
                    <button
                      type="button"
                      data-testid="player-ticket"
                      data-ticket-id={ticket.id}
                      onClick={() => openDetail(ticket.id)}
                      className="hover:bg-accent-gold/20 focus-visible:outline-accent-red flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      <span className="flex flex-col gap-1">
                        <span className="font-mono text-lg tracking-widest">
                          {ticket.code}
                        </span>
                        {status ? (
                          <span
                            data-testid="ticket-status"
                            className="text-sm text-zinc-600 dark:text-zinc-300"
                          >
                            {status}
                          </span>
                        ) : null}
                      </span>
                      <span className="text-accent-red flex items-center gap-1 text-sm font-semibold">
                        {t("playerOpenTicket")}
                        <ChevronRight aria-hidden="true" size={18} />
                      </span>
                    </button>

                    <div className="grid grid-cols-5 gap-2">
                      {ticket.rows.flatMap((row, rowIndex) =>
                        row.map((number) => {
                          const marked = ticket.marks.includes(number);
                          return (
                            <button
                              key={`${rowIndex}-${number}`}
                              type="button"
                              data-testid="overview-cell"
                              data-number={number}
                              aria-pressed={marked}
                              onClick={() => toggleMark(ticket, number)}
                              className={
                                marked
                                  ? "bg-accent-red text-background min-h-11 rounded-lg px-1 py-2 font-mono text-lg font-semibold"
                                  : "min-h-11 rounded-lg border border-zinc-300 px-1 py-2 font-mono text-lg font-semibold dark:border-zinc-700"
                              }
                            >
                              {number}
                            </button>
                          );
                        }),
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {warningNumber !== null ? (
            <p
              data-testid="uncalled-warning"
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
            >
              {t("playerUncalledWarning", { number: warningNumber })}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

type Translate = ReturnType<typeof useLanguage>["t"];

function statusLabel(status: TicketStatus, t: Translate): string | null {
  if (status.completedRows.length > 0) return null;
  if (status.oneAwayRows.length > 0) return t("playerOneAway");
  return null;
}

function CurrentNumber({
  currentNumber,
  revealed,
  drawnCount,
}: {
  currentNumber: number | null;
  revealed: boolean;
  drawnCount: number;
}) {
  const { t } = useLanguage();
  const drawing = currentNumber !== null && !revealed;

  return (
    <div className="rounded-xl border border-zinc-200 px-4 py-6 text-center dark:border-zinc-800">
      <p className="text-xs font-medium tracking-widest text-zinc-500 uppercase">
        {t("gameCurrentNumber")}
      </p>
      {drawing ? (
        <DrawingNumber />
      ) : (
        <p
          key={currentNumber ?? "none"}
          data-testid="current-number"
          className="number-pop text-accent-red font-mono text-7xl font-semibold tracking-tight"
        >
          {currentNumber ?? "-"}
        </p>
      )}
      <p
        data-testid="drawn-count"
        className="text-sm text-zinc-500 dark:text-zinc-400"
      >
        {t("gameDrawnCount", { count: drawnCount })}
      </p>
    </div>
  );
}

function DrawingNumber() {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((value) => value + 1), 90);
    return () => clearInterval(id);
  }, []);

  const shown = ((tick * 37) % 90) + 1;

  return (
    <p
      data-testid="drawing"
      className="text-accent-red animate-pulse text-center font-mono text-7xl font-semibold tracking-tight tabular-nums"
    >
      {shown}
    </p>
  );
}

function PausedNotice() {
  const { t } = useLanguage();

  return (
    <p
      data-testid="paused-notice"
      className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      {t("playerPaused")}
    </p>
  );
}
