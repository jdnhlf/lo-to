import { ticketGridRows } from "../../shared/game/ticket";

export function TicketGrid({ rows }: { rows: number[][] }) {
  return (
    <div className="ticket-paper text-ticket-ink grid grid-cols-9 gap-1 rounded-lg p-2 font-mono sm:gap-2">
      {ticketGridRows(rows).flatMap((row, rowIndex) =>
        row.map((number, columnIndex) =>
          number === null ? (
            <span
              key={`${rowIndex}-${columnIndex}`}
              aria-hidden="true"
              className="min-h-11"
            />
          ) : (
            <span
              key={`${rowIndex}-${columnIndex}`}
              data-testid="ticket-number"
              className="flex min-h-11 min-w-6 items-center justify-center rounded-lg border border-zinc-300 px-0.5 py-2 font-mono text-base font-semibold sm:px-1 sm:text-lg dark:border-zinc-700"
            >
              {number}
            </span>
          ),
        ),
      )}
    </div>
  );
}
