"use client";

import { useParams } from "next/navigation";
import type { GameStats } from "../../../../shared/game/rules";
import type { PublicResult, PublicState } from "../../../../shared/protocol";
import { useLanguage } from "@/components/language-provider";
import { ReactionOverlay } from "@/components/reaction-overlay";
import { useOrigin } from "@/lib/use-origin";
import { usePresentationSocket } from "@/lib/use-presentation-socket";
import { useQrDataUrl } from "@/lib/use-qr-data-url";

export function PresentationClient() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = params.sessionId ?? "";
  const { t } = useLanguage();
  const origin = useOrigin();
  const { state, connected, reactions } = usePresentationSocket(sessionId);
  const joinLink = state && origin ? `${origin}/join?pin=${state.pin}` : "";
  const qrUrl = useQrDataUrl(joinLink);

  return (
    <main
      data-testid="presentation"
      className="flex min-h-dvh w-full flex-1 flex-col gap-10 bg-zinc-950 px-10 py-10 text-zinc-50"
    >
      <ReactionOverlay reactions={reactions} showNicknames={false} />
      {!state ? (
        <p className="m-auto text-3xl text-zinc-400">
          {t(connected ? "loading" : "connecting")}
        </p>
      ) : state.status === "lobby" ? (
        <Lobby state={state} joinLink={joinLink} qrUrl={qrUrl} />
      ) : state.status === "finished" && state.result ? (
        <Finished result={state.result} />
      ) : (
        <Live state={state} />
      )}
    </main>
  );
}

function Lobby({
  state,
  joinLink,
  qrUrl,
}: {
  state: PublicState;
  joinLink: string;
  qrUrl: string | null;
}) {
  const { t } = useLanguage();

  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-10 text-center">
      <div className="flex flex-col items-center gap-2">
        <p className="text-lg font-medium tracking-[0.5em] text-zinc-400 uppercase">
          {t("pinLabel")}
        </p>
        <p
          data-testid="present-pin"
          className="font-mono text-[11rem] leading-none font-semibold tracking-[0.15em]"
        >
          {state.pin}
        </p>
      </div>

      <div className="flex flex-col items-center gap-10 sm:flex-row sm:items-center">
        {qrUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            data-testid="present-qr"
            src={qrUrl}
            alt={t("presentQrAlt")}
            className="h-64 w-64 rounded-2xl bg-white p-4"
          />
        ) : null}
        <div className="flex max-w-xl flex-col gap-4 text-center sm:text-left">
          <p className="text-3xl font-semibold">{t("presentJoinTitle")}</p>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium tracking-widest text-zinc-400 uppercase">
              {t("hostJoinLinkLabel")}
            </p>
            <p className="text-2xl break-all text-zinc-200">{joinLink}</p>
          </div>
          <p data-testid="present-joined" className="text-4xl font-semibold">
            {t("joinedCount", { count: state.joinedCount })}
          </p>
        </div>
      </div>
    </section>
  );
}

function Live({ state }: { state: PublicState }) {
  const { t } = useLanguage();

  return (
    <section className="flex flex-1 flex-col gap-10">
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div className="flex flex-col gap-2">
          <p className="text-lg font-medium tracking-[0.4em] text-zinc-400 uppercase">
            {t("gameCurrentNumber")}
          </p>
          <p
            key={state.currentNumber ?? "none"}
            data-testid="current-number"
            className="number-pop font-mono text-[13rem] leading-none font-semibold"
          >
            {state.currentNumber ?? "-"}
          </p>
        </div>
        {state.status === "paused" ? (
          <p
            data-testid="present-paused"
            className="rounded-full border-2 border-amber-300 px-8 py-3 text-3xl font-semibold text-amber-300"
          >
            {t("playerPaused")}
          </p>
        ) : null}
      </header>

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h2 className="text-3xl font-medium">{t("gameBoardTitle")}</h2>
          <p className="text-2xl text-zinc-400">
            {t("gameDrawnCount", { count: state.drawn.length })}
          </p>
        </div>
        {state.drawn.length === 0 ? (
          <p className="text-2xl text-zinc-500">{t("gameBoardEmpty")}</p>
        ) : (
          <ul className="flex flex-wrap gap-3">
            {state.drawn.map((number, index) => (
              <li
                key={number}
                data-testid="drawn-chip"
                className={
                  index === state.drawn.length - 1
                    ? "rounded-xl bg-zinc-50 px-5 py-2 font-mono text-4xl text-zinc-900"
                    : "rounded-xl border border-zinc-700 px-5 py-2 font-mono text-4xl"
                }
              >
                {number}
              </li>
            ))}
          </ul>
        )}
      </div>

      <Stats stats={state.stats} />
    </section>
  );
}

function Finished({ result }: { result: PublicResult }) {
  const { t } = useLanguage();

  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-10 text-center">
      <p className="text-5xl font-semibold">
        {t(result.outcome === "win" ? "hostResultWin" : "hostResultDraw")}
      </p>

      {result.winningRow ? (
        <div className="flex flex-col items-center gap-2">
          <p className="text-sm font-medium tracking-widest text-zinc-400 uppercase">
            {t("hostWinningRow")}
          </p>
          <p
            data-testid="winning-row"
            className="font-mono text-6xl tracking-widest"
          >
            {result.winningRow.join(", ")}
          </p>
        </div>
      ) : null}

      <Stats stats={result.stats} />
    </section>
  );
}

function Stats({ stats }: { stats: GameStats }) {
  const { t } = useLanguage();
  const items = [
    { label: t("hostStatTicketsInPlay"), value: stats.ticketsInPlay },
    { label: t("hostStatOneAway"), value: stats.ticketsOneAway },
    {
      label: t("hostStatCompletedRows"),
      value: stats.ticketsWithCompletedRow,
    },
  ];

  return (
    <dl className="grid gap-5 sm:grid-cols-3">
      {items.map((item) => (
        <div
          key={item.label}
          data-testid="present-stat"
          className="rounded-2xl border border-zinc-800 bg-zinc-900 px-6 py-5"
        >
          <dt className="text-lg text-zinc-400">{item.label}</dt>
          <dd className="font-mono text-6xl font-semibold">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
