"use client";

import { useState } from "react";
import type {
  ClientMessage,
  OwnResult,
  PlayerTicket,
} from "../../shared/protocol";
import { useLanguage } from "./language-provider";
import { PlayerTickets } from "./player-tickets";

type PlayerResultProps = {
  result: OwnResult | null;
  tickets: PlayerTicket[];
  send: (message: ClientMessage) => void;
};

export function PlayerResult({ result, tickets, send }: PlayerResultProps) {
  const { t } = useLanguage();
  const [voted, setVoted] = useState(false);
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
        <div className="mt-4 flex flex-col items-center gap-2">
          <button
            type="button"
            data-testid="play-again"
            disabled={voted}
            onClick={() => {
              send({ type: "vote-rematch" });
              setVoted(true);
            }}
            className="min-h-12 rounded-lg bg-zinc-900 px-5 py-3 text-base font-medium text-white disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {t("playAgain")}
          </button>
          {voted ? (
            <p
              data-testid="vote-counted"
              className="text-sm text-zinc-600 dark:text-zinc-300"
            >
              {t("voteCounted")}
            </p>
          ) : null}
        </div>
      </div>

      {tickets.length > 0 ? <PlayerTickets tickets={tickets} /> : null}
    </section>
  );
}
