"use client";

import { useId, useState, type FormEvent } from "react";
import type { ClientMessage, Player, Ticket } from "../../shared/protocol";
import { useLanguage } from "@/components/language-provider";
import { TicketGrid } from "@/components/ticket-grid";
import { MAX_TICKETS } from "../../shared/game/ticket";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type AssignTicketsDialogProps = {
  player: Player;
  tickets: Ticket[];
  maxTickets: number | null;
  send: (message: ClientMessage) => void;
  onClose: () => void;
};

export function AssignTicketsDialog({
  player,
  tickets,
  maxTickets,
  send,
  onClose,
}: AssignTicketsDialogProps) {
  const { t } = useLanguage();
  const inputId = useId();
  const [count, setCount] = useState(String(player.ticketCount));
  const [formError, setFormError] = useState<string | null>(null);
  const upper = Math.min(MAX_TICKETS, maxTickets ?? MAX_TICKETS);
  const playerTickets = tickets.filter(
    (ticket) => ticket.ownerId === player.id,
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = count.trim();
    const value = trimmed === "" ? Number.NaN : Number(trimmed);
    if (!Number.isInteger(value) || value < 0 || value > upper) {
      setFormError(t("assignInvalid", { max: upper }));
      return;
    }

    setFormError(null);
    send({ type: "assign-tickets", playerId: player.id, count: value });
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
        data-testid="assign-tickets-dialog"
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <form
          noValidate
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>
              {t("assignDialogTitle", { nickname: player.nickname })}
            </DialogTitle>
            <DialogDescription>
              {t("assignHint")}
              {maxTickets !== null
                ? ` ${t("assignMaxHint", { count: maxTickets })}`
                : null}
            </DialogDescription>
          </DialogHeader>

          {playerTickets.length > 0 ? (
            <section
              data-testid="assign-current-tickets"
              className="flex flex-col gap-2"
            >
              <ul className="flex flex-col gap-3">
                {playerTickets.map((ticket) => (
                  <li
                    key={ticket.id}
                    data-testid="assign-current-ticket"
                    data-ticket-id={ticket.id}
                  >
                    <TicketGrid rows={ticket.rows} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <label htmlFor={inputId} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{t("assignCountLabel")}</span>
            <input
              id={inputId}
              data-testid="assign-count"
              name="count"
              type="number"
              inputMode="numeric"
              min={0}
              max={upper}
              value={count}
              onChange={(event) => {
                setCount(event.target.value);
                setFormError(null);
              }}
              className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>

          {formError ? (
            <p
              role="alert"
              data-testid="assign-error"
              className="text-sm text-red-700 dark:text-red-300"
            >
              {formError}
            </p>
          ) : null}

          <DialogFooter>
            <button
              type="button"
              data-testid="assign-cancel"
              onClick={onClose}
              className="min-h-10 rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium dark:border-zinc-700"
            >
              {t("assignCancel")}
            </button>
            <button
              type="submit"
              data-testid="assign-save"
              className="festive-cta min-h-10 rounded-lg px-4 py-2 text-sm font-medium"
            >
              {t("assignSave")}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
