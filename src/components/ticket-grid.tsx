import { ticketGridRows } from "../../shared/game/ticket";

export function TicketGrid({ rows }: { rows: number[][] }) {
  return (
    <div className="ticket-paper text-ticket-ink grid grid-cols-9 gap-1 rounded-lg p-2 font-mono text-xs">
      {ticketGridRows(rows).flatMap((row, rowIndex) =>
        row.map((number, columnIndex) =>
          number === null ? (
            <span key={`${rowIndex}-${columnIndex}`} aria-hidden="true" />
          ) : (
            <span
              key={`${rowIndex}-${columnIndex}`}
              data-testid="ticket-number"
              className="flex h-6 min-w-6 items-center justify-center rounded border border-zinc-300 px-1 dark:border-zinc-700"
            >
              {number}
            </span>
          ),
        ),
      )}
    </div>
  );
}
