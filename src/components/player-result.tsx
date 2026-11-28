"use client";

import type { OwnResult, PlayerTicket } from "../../shared/protocol";
import { useLanguage } from "./language-provider";
import { PlayerTickets } from "./player-tickets";

type PlayerResultProps = {
  result: OwnResult | null;
  tickets: PlayerTicket[];
};

export function PlayerResult({ result, tickets }: PlayerResultProps) {
  const { t } = useLanguage();
  const won = result?.won === true && result.winningRow !== null;

  return (
    <section data-testid="player-result" className="flex flex-col gap-4">
      <div className="rounded-xl border border-zinc-200 px-4 py-6 text-center dark:border-zinc-800">
        <p className="text-lg font-medium">
          {t(won ? "playerResultWon" : "playerResultFinished")}
        </p>
        {won ? (
          <p className="mt-3 flex flex-col gap-1">
            <span className="text-xs font-medium tracking-widest text-zinc-500 uppercase">
              {t("hostWinningRow")}
            </span>
            <span
              data-testid="winning-row"
              className="font-mono text-2xl tracking-widest"
            >
              {result.winningRow?.join(", ")}
            </span>
          </p>
        ) : null}
      </div>

      {tickets.length > 0 ? <PlayerTickets tickets={tickets} /> : null}
    </section>
  );
}
