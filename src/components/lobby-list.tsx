"use client";

import type { ReactNode } from "react";
import type { Player } from "../../shared/protocol";
import { roleTranslationKey } from "@/lib/role-labels";
import { useLanguage } from "./language-provider";

type LobbyListProps = {
  players: Player[];
  emptyLabel?: string;
  renderActions?: (player: Player) => ReactNode;
};

export function LobbyList({
  players,
  emptyLabel,
  renderActions,
}: LobbyListProps) {
  const { t } = useLanguage();

  return (
    <ul data-testid="lobby" className="flex flex-col gap-2">
      {players.length === 0 && emptyLabel ? (
        <li className="rounded-lg border border-dashed border-zinc-300 px-3 py-2 text-sm text-zinc-500 dark:border-zinc-700">
          {emptyLabel}
        </li>
      ) : null}
      {players.map((player) => (
        <li
          key={player.id}
          data-testid="player-row"
          data-player-id={player.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800"
        >
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{player.nickname}</span>
            <span className="flex flex-wrap gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span>{t(roleTranslationKey(player.role))}</span>
              <span>
                {t(player.ticketCount === 1 ? "ticketsOne" : "ticketsOther", {
                  count: player.ticketCount,
                })}
              </span>
              <span>
                {player.connected ? t("connected") : t("disconnected")}
              </span>
            </span>
          </div>
          {renderActions ? (
            <div className="flex gap-2">{renderActions(player)}</div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
