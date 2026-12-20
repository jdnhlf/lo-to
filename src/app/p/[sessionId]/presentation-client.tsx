"use client";

import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import type { GameStats } from "../../../../shared/game/rules";
import type { PublicResult, PublicState } from "../../../../shared/protocol";
import { useLanguage } from "@/components/language-provider";
import { LanguageToggle } from "@/components/language-toggle";
import { Button } from "@/components/ui/button";
import { useOrigin } from "@/lib/use-origin";
import { usePresentationSocket } from "@/lib/use-presentation-socket";
import { useQrDataUrl } from "@/lib/use-qr-data-url";

const DRUMROLL_SRC = "/sounds/drumroll.wav";
const DRUMROLL_VOLUME = 0.6;

export function PresentationClient({ sessionId }: { sessionId: string }) {
  const { t } = useLanguage();
  const origin = useOrigin();
  const { state, connected } = usePresentationSocket(sessionId);
  const joinLink = state && origin ? `${origin}/j?pin=${state.pin}` : "";
  const qrUrl = useQrDataUrl(joinLink);
  const drawing =
    state !== null &&
    (state.status === "playing" || state.status === "paused") &&
    state.currentNumber !== null &&
    !state.revealed;
  const { soundOn, toggleSound } = useDrawSound(drawing);

  return (
    <main
      data-testid="presentation"
      className="text-foreground relative flex min-h-dvh w-full flex-1 flex-col gap-8 px-6 py-8 sm:px-10"
    >
      <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
        <SoundToggle on={soundOn} onToggle={toggleSound} />
        <LanguageToggle />
      </div>
      {!state ? (
        <p className="text-muted-foreground m-auto text-3xl">
          {t(connected ? "loading" : "connecting")}
        </p>
      ) : state.status === "lobby" ? (
        <Lobby state={state} joinLink={joinLink} qrUrl={qrUrl} />
      ) : state.status === "finished" && state.result ? (
        <Finished result={state.result} sessionName={state.sessionName} />
      ) : (
        <Live state={state} />
      )}
    </main>
  );
}

function SoundToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const { t } = useLanguage();
  const Icon = on ? Volume2 : VolumeX;

  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      data-testid="sound-toggle"
      aria-pressed={on}
      aria-label={t(on ? "soundMute" : "soundEnable")}
      title={t(on ? "soundMute" : "soundEnable")}
      onClick={onToggle}
      className="h-6 rounded-full px-2 py-1"
    >
      <Icon aria-hidden="true" size={14} />
    </Button>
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
    <section className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
      {state.sessionName ? (
        <p
          data-testid="present-session-name"
          className="festive-title text-4xl font-semibold"
        >
          {state.sessionName}
        </p>
      ) : null}
      <div className="festive-card flex flex-col items-center gap-1 rounded-[2rem] px-8 py-5 sm:px-12">
        <p className="text-accent-red text-base font-semibold tracking-[0.5em] uppercase">
          {t("pinLabel")}
        </p>
        <p
          data-testid="present-pin"
          className="festive-title font-mono text-[clamp(5rem,13vw,10rem)] leading-none font-semibold tracking-[0.12em]"
        >
          {state.pin}
        </p>
      </div>

      <div className="flex flex-col items-center gap-8 sm:flex-row sm:items-center">
        {qrUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            data-testid="present-qr"
            src={qrUrl}
            alt={t("presentQrAlt")}
            className="border-accent-gold h-56 w-56 rounded-2xl border-4 bg-white p-3 shadow-xl"
          />
        ) : null}
        <div className="flex max-w-xl flex-col gap-3 text-center sm:text-left">
          <p className="text-accent-red text-2xl font-semibold sm:text-3xl">
            {t("presentJoinTitle")}
          </p>
          <div className="flex flex-col gap-1">
            <p className="text-muted-foreground text-sm font-medium tracking-widest uppercase">
              {t("hostJoinLinkLabel")}
            </p>
            <p className="text-foreground/80 text-xl break-all sm:text-2xl">
              {joinLink}
            </p>
          </div>
          <p
            data-testid="present-joined"
            className="festive-card rounded-2xl px-5 py-2 text-3xl font-semibold"
          >
            {t("joinedCount", { count: state.joinedCount })}
          </p>
        </div>
      </div>
    </section>
  );
}

function Live({ state }: { state: PublicState }) {
  const { t } = useLanguage();
  const drawing = state.currentNumber !== null && !state.revealed;
  const visibleDrawn = drawing ? state.drawn.slice(0, -1) : state.drawn;

  return (
    <section className="flex flex-1 flex-col gap-8">
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div
          data-testid="current-card"
          className="festive-card flex flex-col items-center gap-1 rounded-[2rem] px-8 py-4 text-center"
        >
          {state.sessionName ? (
            <p
              data-testid="present-session-name"
              className="text-accent-red text-lg font-semibold tracking-wide"
            >
              {state.sessionName}
            </p>
          ) : null}
          <p className="text-accent-red text-base font-semibold tracking-[0.4em] uppercase">
            {t("gameCurrentNumber")}
          </p>
          {drawing ? (
            <DrawingNumber />
          ) : (
            <p
              key={state.currentNumber ?? "none"}
              data-testid="current-number"
              className="festive-number number-pop min-w-[2ch] text-center font-mono text-[clamp(6rem,14vw,11rem)] leading-none font-semibold tabular-nums"
            >
              {state.currentNumber ?? "-"}
            </p>
          )}
        </div>
        {state.status === "paused" ? (
          <p
            data-testid="present-paused"
            className="border-accent-red/40 bg-accent-gold/20 text-accent-red rounded-full border-2 px-8 py-3 text-3xl font-semibold"
          >
            {t("playerPaused")}
          </p>
        ) : null}
      </header>

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h2 className="text-accent-red text-3xl font-medium">
            {t("gameBoardTitle")}
          </h2>
          <p className="text-muted-foreground text-2xl">
            {t("gameDrawnCount", { count: state.drawn.length })}
          </p>
        </div>
        {visibleDrawn.length === 0 && !drawing ? (
          <p className="text-muted-foreground text-2xl">
            {t("gameBoardEmpty")}
          </p>
        ) : (
          <ul className="flex flex-wrap gap-3">
            {visibleDrawn.map((number, index) => (
              <li
                key={number}
                data-testid="drawn-chip"
                className={
                  index === visibleDrawn.length - 1 && !drawing
                    ? "bg-accent-gold text-accent-gold-ink border-accent-red rounded-xl border-2 px-5 py-2 font-mono text-4xl shadow-lg"
                    : "border-accent-gold/60 bg-card text-foreground rounded-xl border-2 px-5 py-2 font-mono text-4xl"
                }
              >
                {number}
              </li>
            ))}
            {drawing ? (
              <li
                data-testid="pending-chip"
                className="bg-accent-gold text-accent-gold-ink border-accent-red animate-pulse rounded-xl border-2 px-5 py-2 font-mono text-4xl shadow-lg"
              >
                ?
              </li>
            ) : null}
          </ul>
        )}
      </div>

      <Stats stats={state.stats} />
    </section>
  );
}

function DrawingNumber() {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((value) => value + 1), 90);
    return () => clearInterval(id);
  }, []);

  const shown = ((tick * 37) % 90) + 1;

  return (
    <p
      data-testid="drawing"
      className="festive-number min-w-[2ch] animate-pulse text-center font-mono text-[clamp(6rem,14vw,11rem)] leading-none font-semibold tabular-nums"
    >
      {shown}
    </p>
  );
}

function Finished({
  result,
  sessionName,
}: {
  result: PublicResult;
  sessionName: string;
}) {
  const { t } = useLanguage();
  const won = result.outcome === "win";

  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-8 text-center">
      {sessionName ? (
        <p
          data-testid="present-session-name"
          className="text-accent-red text-xl font-semibold tracking-wide"
        >
          {sessionName}
        </p>
      ) : null}
      <p className="festive-title text-5xl font-semibold">
        {t(won ? "presentClaimWin" : "hostResultDraw")}
      </p>

      {won ? (
        <p className="border-accent-red/30 bg-accent-gold/15 text-accent-red rounded-full border-2 px-8 py-3 text-2xl font-semibold">
          {t("presentClaimPaused")}
        </p>
      ) : null}

      {result.winningRow ? (
        <div className="festive-card flex flex-col items-center gap-2 rounded-[2rem] px-10 py-6">
          <p className="text-accent-red text-sm font-medium tracking-widest uppercase">
            {t("hostWinningRow")}
          </p>
          <p
            data-testid="winning-row"
            className="festive-number font-mono text-6xl tracking-widest"
          >
            {result.winningRow.join(", ")}
          </p>
        </div>
      ) : null}

      <Stats stats={result.stats} />
    </section>
  );
}

function useDrawSound(active: boolean) {
  const [soundOn, setSoundOn] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!active || !soundOn) return;
    const audio = audioRef.current;
    if (!audio) return;

    void audio.play().catch(() => {});

    return () => {
      audio.pause();
      audio.currentTime = 0;
    };
  }, [active, soundOn]);

  function toggleSound() {
    if (soundOn) {
      setSoundOn(false);
      return;
    }

    if (!audioRef.current) {
      const audio = new Audio(DRUMROLL_SRC);
      audio.loop = true;
      audio.volume = DRUMROLL_VOLUME;
      audioRef.current = audio;
    }
    if (active) void audioRef.current.play().catch(() => {});
    setSoundOn(true);
  }

  return { soundOn, toggleSound };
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
          className="festive-card rounded-2xl px-6 py-5"
        >
          <dt className="text-muted-foreground text-lg">{item.label}</dt>
          <dd className="text-accent-red font-mono text-6xl font-semibold">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
