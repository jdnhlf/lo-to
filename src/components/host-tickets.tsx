"use client";

import { useState } from "react";
import type { Player, SessionState } from "../../shared/protocol";
import { LobbyList } from "@/components/lobby-list";
import { QrScanner } from "@/components/qr-scanner";
import { useLanguage } from "@/components/language-provider";
import type { TranslationKey } from "@/lib/i18n";
import { readScanTarget } from "@/lib/scan-target";

type HostTicketsProps = {
  session: SessionState;
  onAssign: (player: Player) => void;
};

export function HostTickets({ session, onAssign }: HostTicketsProps) {
  const { t } = useLanguage();
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<TranslationKey | null>(null);
  const finished = session.status === "finished";
  const players = session.players.filter((player) => player.role === "player");

  function handleScan(value: string) {
    const target = readScanTarget(value, window.location.origin);
    const player =
      target?.kind === "player" && target.pin === session.pin
        ? players.find((entry) => entry.id === target.playerId)
        : undefined;
    if (!player) {
      setScanning(false);
      setScanError("scanNotPlayer");
      return;
    }

    setScanning(false);
    setScanError(null);
    onAssign(player);
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          {t("hostTicketsHint")}
        </p>
        <button
          type="button"
          data-testid="scan-player-qr"
          disabled={finished}
          onClick={() => {
            setScanError(null);
            setScanning(true);
          }}
          className="min-h-11 rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium disabled:opacity-60 dark:border-zinc-700"
        >
          {t("hostScanPlayerQr")}
        </button>
        {finished ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t("assignClosedHint")}
          </p>
        ) : null}
        {scanError ? (
          <p
            role="alert"
            data-testid="scan-player-error"
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
          >
            {t(scanError)}
          </p>
        ) : null}
      </div>

      <LobbyList
        players={players}
        emptyLabel={t("hostWaiting")}
        renderActions={(player) => (
          <button
            type="button"
            data-testid="assign-tickets-button"
            data-player-id={player.id}
            disabled={finished}
            onClick={() => onAssign(player)}
            className="min-h-10 rounded-lg border border-zinc-300 px-3 py-1 text-sm font-medium disabled:opacity-60 dark:border-zinc-700"
          >
            {t("assignTickets")}
          </button>
        )}
      />

      {scanning ? (
        <QrScanner onResult={handleScan} onClose={() => setScanning(false)} />
      ) : null}
    </section>
  );
}
