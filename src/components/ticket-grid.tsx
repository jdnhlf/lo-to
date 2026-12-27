import { ticketGridRows, ticketGrids } from "../../shared/game/ticket";

export function TicketGrid({ rows }: { rows: number[][] }) {
  return (
    <div className="flex flex-col gap-3">
      {ticketGrids(rows).map((grid, gridIndex) => (
        <div
          key={gridIndex}
          data-testid="ticket-grid"
          className="ticket-paper text-ticket-ink grid grid-cols-9 gap-1 rounded-lg p-2 font-mono sm:gap-2"
        >
          {ticketGridRows(grid).flatMap((row, rowIndex) =>
            row.map((number, columnIndex) =>
              number === null ? (
                <span
                  key={`${gridIndex}-${rowIndex}-${columnIndex}`}
                  aria-hidden="true"
                  className="min-h-9"
                />
              ) : (
                <span
                  key={`${gridIndex}-${rowIndex}-${columnIndex}`}
                  data-testid="ticket-number"
                  className="flex min-h-9 min-w-6 items-center justify-center rounded border border-zinc-300 px-0.5 py-1 font-mono text-base font-semibold sm:px-1 sm:text-lg dark:border-zinc-700"
                >
                  {number}
                </span>
              ),
            ),
          )}
        </div>
      ))}
    </div>
  );
}
