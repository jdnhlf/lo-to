"use client";

import { useId, useState, type FormEvent } from "react";
import type { ClientMessage, Player, Ticket } from "../../shared/protocol";
import { useLanguage } from "@/components/language-provider";
import { TicketGrid } from "@/components/ticket-grid";
import { maxTicketsForPlayer } from "../../shared/game/ticket";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type AddTicketsDialogProps = {
  player: Player;
  tickets: Ticket[];
  maxTickets: number | null;
  send: (message: ClientMessage) => void;
  onClose: () => void;
};

export function AddTicketsDialog({
  player,
  tickets,
  maxTickets,
  send,
  onClose,
}: AddTicketsDialogProps) {
  const { t } = useLanguage();
  const inputId = useId();
  const [count, setCount] = useState("1");
  const [formError, setFormError] = useState<string | null>(null);
  const upper = maxTicketsForPlayer(maxTickets);
  const remaining = Math.max(0, upper - player.ticketCount);
  const maxed = remaining === 0;
  const playerTickets = tickets.filter(
    (ticket) => ticket.ownerId === player.id,
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = count.trim();
    const value = trimmed === "" ? Number.NaN : Number(trimmed);
    if (!Number.isInteger(value) || value < 1 || value > remaining) {
      setFormError(t("addInvalid", { max: remaining }));
      return;
    }

    setFormError(null);
    send({
      type: "assign-tickets",
      playerId: player.id,
      count: player.ticketCount + value,
      add: value,
    });
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-testid="add-tickets-dialog"
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <form
          noValidate
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>
              {t("addDialogTitle", { nickname: player.nickname })}
            </DialogTitle>
            <DialogDescription>
              {t("addHint")}
              {maxTickets !== null
                ? ` ${t("addMaxHint", { count: maxTickets })}`
                : null}
            </DialogDescription>
          </DialogHeader>

          {maxed ? (
            <p
              data-testid="add-maxed-hint"
              className="text-sm text-zinc-600 dark:text-zinc-300"
            >
              {t("addMaxedHint")}
            </p>
          ) : null}

          {playerTickets.length > 0 ? (
            <section
              data-testid="add-current-tickets"
              className="flex flex-col gap-2"
            >
              <ul className="flex flex-col gap-3">
                {playerTickets.map((ticket) => (
                  <li
                    key={ticket.id}
                    data-testid="add-current-ticket"
                    data-ticket-id={ticket.id}
                  >
                    <TicketGrid rows={ticket.rows} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <label htmlFor={inputId} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{t("addCountLabel")}</span>
            <input
              id={inputId}
              data-testid="add-count"
              name="count"
              type="number"
              inputMode="numeric"
              min={maxed ? 0 : 1}
              max={remaining}
              value={maxed ? "0" : count}
              disabled={maxed}
              onChange={(event) => {
                setCount(event.target.value);
                setFormError(null);
              }}
              className="rounded-lg border border-zinc-300 px-3 py-2 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>

          {formError ? (
            <p
              role="alert"
              data-testid="add-error"
              className="text-sm text-red-700 dark:text-red-300"
            >
              {formError}
            </p>
          ) : null}

          <DialogFooter>
            <button
              type="button"
              data-testid="add-cancel"
              onClick={onClose}
              className="min-h-10 rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium dark:border-zinc-700"
            >
              {t("addCancel")}
            </button>
            <button
              type="submit"
              data-testid="add-save"
              disabled={maxed}
              className="festive-cta min-h-10 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-60"
            >
              {t("addSave")}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
