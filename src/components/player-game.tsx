"use client";

import { Fragment, useState } from "react";
import { ticketGrids, ticketGridRows } from "../../shared/game/ticket";
import type { TicketStatus } from "../../shared/game/rules";
import type {
  ClientMessage,
  PlayerState,
  PlayerTicket,
} from "../../shared/protocol";
import { useLanguage } from "./language-provider";

type PlayerGameProps = {
  state: PlayerState;
  send: (message: ClientMessage) => void;
};

export function PlayerGame({ state, send }: PlayerGameProps) {
  const { t } = useLanguage();
  const [warningNumbers, setWarningNumbers] = useState<
    Record<string, number[]>
  >({});
  const [confirmingTicketId, setConfirmingTicketId] = useState<string | null>(
    null,
  );

  function toggleMark(ticket: PlayerTicket, number: number) {
    const marked = ticket.marks.includes(number);
    const uncalled = !marked && !state.drawn.includes(number);
    setWarningNumbers((current) => {
      const existing = current[ticket.id] ?? [];
      if (uncalled) {
        if (existing.includes(number)) return current;
        return { ...current, [ticket.id]: [...existing, number] };
      }
      if (!existing.includes(number)) return current;
      const remaining = existing.filter((entry) => entry !== number);
      const next = { ...current };
      if (remaining.length === 0) delete next[ticket.id];
      else next[ticket.id] = remaining;
      return next;
    });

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

      {state.status === "paused" ? <PausedNotice /> : null}

      <h2 className="text-lg font-medium">{t("playerOverviewTitle")}</h2>

      {sitOutDraws > 0 ? (
        <p
          data-testid="sit-out"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-center text-sm font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
        >
          {t("playerSitOut", { count: sitOutDraws })}
        </p>
      ) : null}

      {state.tickets.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-300 px-3 py-2 text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
          {t("playerNoTickets")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {state.tickets.map((ticket) => {
            const status = statusLabel(ticket.status, t);
            const uncalledNumbers = (warningNumbers[ticket.id] ?? []).filter(
              (number) => !state.drawn.includes(number),
            );
            return (
              <li
                key={ticket.id}
                data-testid="player-ticket"
                data-ticket-id={ticket.id}
                className="flex flex-col gap-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800"
              >
                {status ? (
                  <div className="flex flex-wrap items-baseline justify-end gap-2">
                    <span
                      data-testid="ticket-status"
                      className="text-sm text-zinc-600 dark:text-zinc-300"
                    >
                      {status}
                    </span>
                  </div>
                ) : null}

                <div className="flex flex-col gap-3">
                  {ticketGrids(ticket.rows).map((grid, gridIndex) => (
                    <Fragment key={gridIndex}>
                      {gridIndex > 0 ? (
                        <hr
                          data-testid="ticket-divider"
                          className="w-full border-t-2 border-zinc-400 dark:border-zinc-600"
                        />
                      ) : null}
                      <div className="grid grid-cols-9 gap-1 sm:gap-2">
                        {ticketGridRows(grid).flatMap((row, rowIndex) =>
                          row.map((number, columnIndex) =>
                            number === null ? (
                              <span
                                key={`${gridIndex}-${rowIndex}-${columnIndex}`}
                                aria-hidden="true"
                                className="min-h-9"
                              />
                            ) : (
                              <button
                                key={`${gridIndex}-${rowIndex}-${columnIndex}`}
                                type="button"
                                data-testid="overview-cell"
                                data-number={number}
                                aria-pressed={ticket.marks.includes(number)}
                                onClick={() => toggleMark(ticket, number)}
                                className={
                                  ticket.marks.includes(number)
                                    ? "bg-accent-red text-background flex min-h-9 min-w-6 items-center justify-center rounded border border-transparent px-0.5 py-1 font-mono text-base font-semibold sm:px-1 sm:text-lg"
                                    : "flex min-h-9 min-w-6 items-center justify-center rounded border border-zinc-300 px-0.5 py-1 font-mono text-base font-semibold sm:px-1 sm:text-lg dark:border-zinc-700"
                                }
                              >
                                {number}
                              </button>
                            ),
                          ),
                        )}
                      </div>
                    </Fragment>
                  ))}
                </div>

                {confirmingTicketId === ticket.id ? (
                  <div className="flex flex-col gap-2">
                    <p className="text-sm font-medium">
                      {t("kinhConfirmPrompt")}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        data-testid="kinh-confirm"
                        disabled={state.status !== "playing" || sitOutDraws > 0}
                        onClick={() => {
                          setConfirmingTicketId(null);
                          claim(ticket);
                        }}
                        className="bg-accent-gold text-accent-gold-ink min-h-12 flex-1 rounded-lg px-5 py-3 text-lg font-semibold disabled:opacity-60"
                      >
                        {t("kinhConfirm")}
                      </button>
                      <button
                        type="button"
                        data-testid="kinh-cancel"
                        onClick={() => setConfirmingTicketId(null)}
                        className="min-h-12 flex-1 rounded-lg border border-zinc-300 px-5 py-3 text-base font-medium dark:border-zinc-700"
                      >
                        {t("kinhCancel")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="kinh-button"
                    disabled={state.status !== "playing" || sitOutDraws > 0}
                    onClick={() => setConfirmingTicketId(ticket.id)}
                    className="bg-accent-gold text-accent-gold-ink min-h-12 w-full rounded-lg px-5 py-3 text-lg font-semibold disabled:opacity-60"
                  >
                    {t("kinh")}
                  </button>
                )}

                {uncalledNumbers.length > 0 ? (
                  <p
                    data-testid="uncalled-warning"
                    role="alert"
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
                  >
                    {uncalledNumbers.length === 1
                      ? t("playerUncalledWarning", {
                          number: uncalledNumbers[0],
                        })
                      : t("playerUncalledWarningMultiple", {
                          numbers: uncalledNumbers.join(", "),
                        })}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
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
