"use client";

import type { ClientMessage, PreviousTicket } from "../../shared/protocol";
import { useLanguage } from "./language-provider";
import { TicketGrid } from "./ticket-grid";

type PreviousTicketsProps = {
  tickets: PreviousTicket[];
  send: (message: ClientMessage) => void;
};

export function PreviousTickets({ tickets, send }: PreviousTicketsProps) {
  const { t } = useLanguage();

  return (
    <section data-testid="previous-tickets" className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-medium">{t("previousTicketsTitle")}</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          {t("previousTicketsHint")}
        </p>
      </div>
      <ul className="flex flex-col gap-3">
        {tickets.map((ticket) => (
          <li
            key={ticket.id}
            data-testid="previous-ticket"
            data-previous-ticket-id={ticket.id}
            data-selected={ticket.selected ? "true" : "false"}
            data-used={ticket.used ? "true" : "false"}
            className="flex flex-col gap-3 rounded-lg border border-zinc-200 px-3 py-3 dark:border-zinc-800"
          >
            <div className="flex items-center justify-end gap-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  data-testid="previous-ticket-toggle"
                  checked={ticket.used ? true : ticket.selected}
                  disabled={ticket.used}
                  onChange={(event) =>
                    send({
                      type: "select-previous-ticket",
                      previousTicketId: ticket.id,
                      selected: event.target.checked,
                    })
                  }
                  className="size-4"
                />
                <span>
                  {t(
                    ticket.used ? "previousTicketInUse" : "previousTicketKeep",
                  )}
                </span>
              </label>
            </div>
            <TicketGrid rows={ticket.rows} />
          </li>
        ))}
      </ul>
    </section>
  );
}
