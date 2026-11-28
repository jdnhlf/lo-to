"use client";

import type { PlayerTicket } from "../../shared/protocol";
import { useLanguage } from "./language-provider";
import { TicketGrid } from "./ticket-grid";

export function PlayerTickets({ tickets }: { tickets: PlayerTicket[] }) {
  const { t } = useLanguage();

  return (
    <section data-testid="my-tickets" className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{t("myTicketsTitle")}</h2>
      <ul className="flex flex-col gap-2">
        {tickets.map((ticket) => (
          <li
            key={ticket.id}
            data-ticket-id={ticket.id}
            className="flex flex-wrap items-center gap-3 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800"
          >
            <span
              data-testid="ticket-code"
              className="font-mono text-lg tracking-widest"
            >
              {ticket.code}
            </span>
            <TicketGrid rows={ticket.rows} />
          </li>
        ))}
      </ul>
    </section>
  );
}
