"use client";

import { useLanguage } from "@/components/language-provider";
import { useOrigin } from "@/lib/use-origin";
import { useQrDataUrl } from "@/lib/use-qr-data-url";

type PlayerQrProps = {
  pin: string;
  playerId: string;
};

export function PlayerQr({ pin, playerId }: PlayerQrProps) {
  const { t } = useLanguage();
  const origin = useOrigin();
  const value =
    origin && pin && playerId
      ? `${origin}/j?pin=${encodeURIComponent(pin)}&player=${encodeURIComponent(playerId)}`
      : "";
  const qrUrl = useQrDataUrl(value);

  return (
    <section
      data-testid="player-qr-section"
      className="flex items-center gap-4 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800"
    >
      {qrUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          data-testid="player-qr"
          src={qrUrl}
          alt={t("playerQrAlt")}
          className="h-28 w-28 shrink-0 rounded-lg bg-white p-1"
        />
      ) : null}
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-base font-medium">{t("playerQrTitle")}</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          {t("playerQrHint")}
        </p>
      </div>
    </section>
  );
}
