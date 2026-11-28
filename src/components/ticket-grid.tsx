export function TicketGrid({ rows }: { rows: number[][] }) {
  return (
    <div className="grid grid-cols-5 gap-1 font-mono text-xs text-zinc-600 dark:text-zinc-300">
      {rows.flatMap((row, rowIndex) =>
        row.map((number, columnIndex) => (
          <span
            key={`${rowIndex}-${columnIndex}`}
            data-testid="ticket-number"
            className="flex h-6 min-w-6 items-center justify-center rounded border border-zinc-200 px-1 dark:border-zinc-700"
          >
            {number}
          </span>
        )),
      )}
    </div>
  );
}
