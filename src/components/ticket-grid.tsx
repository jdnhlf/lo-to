import { Fragment } from "react";
import { ticketGridRows, ticketGrids } from "../../shared/game/ticket";

export function TicketGrid({ rows }: { rows: number[][] }) {
  return (
    <div className="ticket-paper text-ticket-ink flex flex-col gap-3 rounded-lg p-2 font-mono">
      {ticketGrids(rows).map((grid, gridIndex) => (
        <Fragment key={gridIndex}>
          {gridIndex > 0 ? (
            <hr
              data-testid="ticket-divider"
              className="w-full border-t-2 border-zinc-400 dark:border-zinc-600"
            />
          ) : null}
          <div
            data-testid="ticket-grid"
            className="grid grid-cols-9 gap-1 sm:gap-2"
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
        </Fragment>
      ))}
    </div>
  );
}
