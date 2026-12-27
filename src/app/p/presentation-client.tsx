"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { GameStats } from "../../../shared/game/rules";
import type { PublicResult, PublicState } from "../../../shared/protocol";
import { useLanguage } from "@/components/language-provider";
import { LanguageToggle } from "@/components/language-toggle";
import { useOrigin } from "@/lib/use-origin";
import { usePresentationSocket } from "@/lib/use-presentation-socket";
import { useSessionLanguage } from "@/lib/use-session-language";
import { useQrDataUrl } from "@/lib/use-qr-data-url";

const REVEAL_SOUNDS = [
  "/sounds/sparkle.mp3",
  "/sounds/siren.mp3",
  "/sounds/ticking-clock.mp3",
  "/sounds/level-up.mp3",
  "/sounds/glitch.mp3",
  "/sounds/heartbeat.mp3",
] as const;
const REVEAL_SOUND_VOLUME = 0.9;
const GESTURE_EVENTS = ["pointerdown", "touchend", "keydown", "click"] as const;

const WORD_CLOUD_STYLES = [
  { className: "text-accent-red", size: "1.75rem" },
  { className: "text-foreground", size: "2.5rem" },
  { className: "text-amber-700 dark:text-amber-300", size: "2rem" },
  { className: "text-accent-red", size: "3rem" },
  { className: "text-foreground/80", size: "1.5rem" },
  { className: "text-red-800 dark:text-red-300", size: "2.25rem" },
] as const;

export function PresentationClient() {
  const { t } = useLanguage();
  const origin = useOrigin();
  const searchParams = useSearchParams();
  const pin = searchParams.get("pin") ?? "";
  const { state, connected } = usePresentationSocket(pin);
  useSessionLanguage(state?.language);
  const joinLink = state && origin ? `${origin}/j?pin=${state.pin}` : "";
  const qrUrl = useQrDataUrl(joinLink);

  return (
    <main
      data-testid="presentation"
      className="text-foreground relative flex min-h-dvh w-full flex-1 flex-col gap-6 px-4 pt-14 pb-6 sm:gap-8 sm:px-10 sm:py-8"
    >
      <div className="absolute top-3 right-3 z-20 flex items-center gap-2 sm:top-4 sm:right-4">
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
    <section className="flex flex-1 flex-col items-center justify-center gap-4 text-center sm:gap-6">
      {state.sessionName ? (
        <p
          data-testid="present-session-name"
          className="festive-title max-w-full text-3xl font-semibold break-words sm:text-4xl"
        >
          {state.sessionName}
        </p>
      ) : null}

      <div className="flex w-full flex-col items-center justify-center gap-4 sm:flex-row sm:items-center sm:gap-6">
        <div className="festive-card flex max-w-full shrink-0 flex-col items-center gap-1 rounded-[1.5rem] px-4 py-3 sm:rounded-[2rem] sm:px-6 sm:py-4">
          <p className="text-accent-red text-sm font-semibold tracking-[0.4em] uppercase">
            {t("pinLabel")}
          </p>
          <p
            data-testid="present-pin"
            className="festive-title font-mono text-[clamp(2.25rem,13vw,4rem)] leading-none font-semibold tracking-[0.12em] sm:text-[clamp(3.5rem,7vw,6rem)]"
          >
            {state.pin}
          </p>
        </div>

        <div className="flex w-full flex-col items-center gap-5 sm:w-auto sm:flex-row sm:items-center sm:gap-5">
          {qrUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              data-testid="present-qr"
              src={qrUrl}
              alt={t("presentQrAlt")}
              className="border-accent-gold h-40 w-40 rounded-2xl border-4 bg-white p-3 shadow-xl sm:h-48 sm:w-48"
            />
          ) : null}
          <div className="flex w-full max-w-sm flex-col gap-2 text-center sm:w-auto sm:text-left">
            <p className="text-accent-red text-xl font-semibold sm:text-2xl">
              {t("presentJoinTitle")}
            </p>
            <div className="flex flex-col gap-1">
              <p className="text-muted-foreground text-sm font-medium tracking-widest uppercase">
                {t("hostJoinLinkLabel")}
              </p>
              <a
                data-testid="present-player-link"
                href={joinLink}
                aria-label={t("hostJoinLinkText")}
                className="text-foreground/80 hover:text-accent-red text-base break-all underline decoration-2 underline-offset-4"
              >
                {joinLink}
              </a>
            </div>
            <p
              data-testid="present-joined"
              className="festive-card rounded-2xl px-4 py-2 text-2xl font-semibold"
            >
              {t("joinedCount", { count: state.joinedCount })}
            </p>
          </div>
        </div>
      </div>

      {state.playerNames.length > 0 ? (
        <div className="flex w-full flex-1 items-center justify-center">
          <PlayerWordCloud names={state.playerNames} />
        </div>
      ) : null}
    </section>
  );
}

function PlayerWordCloud({ names }: { names: string[] }) {
  const { t } = useLanguage();

  return (
    <ul
      data-testid="player-word-cloud"
      aria-label={t("presentPlayersLabel")}
      className="flex w-full max-w-5xl flex-wrap items-center justify-center gap-x-3 gap-y-2 sm:gap-x-5 sm:gap-y-3"
    >
      {names.map((name) => {
        const hash = hashName(name);
        const style = WORD_CLOUD_STYLES[hash % WORD_CLOUD_STYLES.length];
        const tilt = ((hash >>> 8) % 5) - 2;
        return (
          <li
            key={name}
            data-testid="word-cloud-name"
            style={{
              fontSize: style.size,
              transform: `rotate(${tilt * 3}deg)`,
            }}
            className={`inline-block max-w-full leading-none font-bold break-words ${style.className}`}
          >
            {name}
          </li>
        );
      })}
    </ul>
  );
}

function hashName(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (Math.imul(hash, 31) + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function Live({ state }: { state: PublicState }) {
  const { t } = useLanguage();
  const drawing = state.currentNumber !== null && !state.revealed;
  const visibleDrawn = drawing ? state.drawn.slice(0, -1) : state.drawn;
  const sortedDrawn = visibleDrawn.toSorted((left, right) => left - right);
  const audioRef = useRef<HTMLAudioElement[]>([]);
  const lastSoundRef = useRef(-1);

  useEffect(() => {
    const tracks = REVEAL_SOUNDS.map((src) => {
      const audio = new Audio(src);
      audio.preload = "auto";
      audio.loop = true;
      audio.volume = REVEAL_SOUND_VOLUME;
      return audio;
    });
    audioRef.current = tracks;
    lastSoundRef.current = -1;

    return () => {
      for (const audio of tracks) audio.pause();
      if (audioRef.current === tracks) audioRef.current = [];
    };
  }, []);

  useEffect(() => {
    const tracks = audioRef.current;
    if (!drawing || tracks.length === 0) return;
    let index = Math.floor(Math.random() * tracks.length);
    if (tracks.length > 1 && index === lastSoundRef.current) {
      index = (index + 1) % tracks.length;
    }
    lastSoundRef.current = index;
    const audio = tracks[index];

    let cancelled = false;
    let retry: (() => void) | null = null;
    const detachRetry = () => {
      if (!retry) return;
      for (const event of GESTURE_EVENTS) {
        window.removeEventListener(event, retry);
      }
      retry = null;
    };
    const start = () => {
      void audio.play().catch(() => {
        if (cancelled || retry) return;
        // Browsers block playback until a user gesture; retry on the next one.
        retry = () => {
          detachRetry();
          start();
        };
        for (const event of GESTURE_EVENTS) {
          window.addEventListener(event, retry, { once: true });
        }
      });
    };
    start();

    return () => {
      cancelled = true;
      detachRetry();
      audio.pause();
      audio.currentTime = 0;
    };
  }, [drawing]);

  return (
    <section className="flex flex-1 flex-col gap-6 sm:gap-8">
      <header className="flex flex-col items-center justify-center gap-4 text-center">
        <div className="grid w-full grid-cols-2 items-stretch gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-center lg:gap-6">
          <div
            data-testid="current-card"
            className="festive-card col-span-2 flex w-full max-w-md flex-col items-center gap-1 justify-self-center rounded-[1.5rem] px-4 py-3 text-center sm:rounded-[2rem] sm:px-8 sm:py-4 lg:order-2 lg:col-span-1 lg:w-auto lg:max-w-sm"
          >
            {state.sessionName ? (
              <p
                data-testid="present-session-name"
                className="text-accent-red max-w-full text-base font-semibold tracking-wide break-words sm:text-lg"
              >
                {state.sessionName}
              </p>
            ) : null}
            <p className="text-accent-red text-base font-semibold tracking-[0.4em] uppercase">
              {t("gameCurrentNumber")}
            </p>
            {drawing && state.currentNumber !== null ? (
              <DrawingNumber number={state.currentNumber} />
            ) : (
              <p
                key={state.currentNumber ?? "none"}
                data-testid="current-number"
                className="festive-number number-pop min-w-[2ch] text-center font-mono text-[clamp(4rem,20vw,8rem)] leading-none font-semibold tabular-nums sm:text-[clamp(6rem,14vw,11rem)]"
              >
                {state.currentNumber ?? "-"}
              </p>
            )}
          </div>
          <dl className="min-w-0 lg:order-1 lg:w-full lg:max-w-xs lg:justify-self-end">
            <StatCard
              label={t("hostStatOneAway")}
              value={state.stats.ticketsOneAway}
            />
          </dl>
          <dl className="min-w-0 lg:order-3 lg:w-full lg:max-w-xs lg:justify-self-start">
            <StatCard
              label={t("hostStatCompletedRows")}
              value={state.stats.ticketsWithCompletedRow}
            />
          </dl>
        </div>
        {state.status === "paused" ? (
          <p
            data-testid="present-paused"
            className="border-accent-red/40 bg-accent-gold/20 text-accent-red rounded-full border-2 px-6 py-2 text-2xl font-semibold sm:px-8 sm:py-3 sm:text-3xl"
          >
            {t("playerPaused")}
          </p>
        ) : null}
      </header>

      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-accent-red text-2xl font-medium sm:text-3xl">
            {t("gameBoardTitle")}
          </h2>
          <p className="text-muted-foreground text-lg sm:text-2xl">
            {t("gameDrawnCount", { count: state.drawn.length })}
          </p>
        </div>
        {visibleDrawn.length === 0 && !drawing ? (
          <p className="text-muted-foreground text-lg sm:text-2xl">
            {t("gameBoardEmpty")}
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2 sm:gap-3">
            {sortedDrawn.map((number) => {
              const latest = number === state.currentNumber && !drawing;
              return (
                <li
                  key={number}
                  data-testid="drawn-chip"
                  data-latest={latest ? "true" : "false"}
                  className={
                    latest
                      ? "bg-accent-gold text-accent-gold-ink border-accent-red rounded-lg border-2 px-3 py-1.5 font-mono text-3xl shadow-lg sm:rounded-xl sm:px-5 sm:py-2 sm:text-5xl"
                      : "border-accent-gold/60 bg-card text-foreground rounded-lg border-2 px-3 py-1.5 font-mono text-3xl sm:rounded-xl sm:px-5 sm:py-2 sm:text-5xl"
                  }
                >
                  {number}
                </li>
              );
            })}
            {drawing ? (
              <li
                data-testid="pending-chip"
                className="bg-accent-gold text-accent-gold-ink border-accent-red animate-pulse rounded-lg border-2 px-3 py-1.5 font-mono text-3xl shadow-lg sm:rounded-xl sm:px-5 sm:py-2 sm:text-5xl"
              >
                ?
              </li>
            ) : null}
          </ul>
        )}
      </div>
    </section>
  );
}

function DrawingNumber({ number }: { number: number }) {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((value) => value + 1), 90);
    return () => clearInterval(id);
  }, []);

  const digits = String(number);
  const firstDigit = digits.slice(0, 1);
  const spinning = digits.length > 1;

  return (
    <p
      data-testid="drawing"
      className="festive-number min-w-[2ch] animate-pulse text-center font-mono text-[clamp(4rem,20vw,8rem)] leading-none font-semibold tabular-nums sm:text-[clamp(6rem,14vw,11rem)]"
    >
      {firstDigit}
      {spinning ? String((tick * 7) % 10) : null}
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
    <section className="flex flex-1 flex-col items-center justify-center gap-6 text-center sm:gap-8">
      {sessionName ? (
        <p
          data-testid="present-session-name"
          className="text-accent-red max-w-full text-lg font-semibold tracking-wide break-words sm:text-xl"
        >
          {sessionName}
        </p>
      ) : null}
      <p className="festive-title max-w-full text-3xl font-semibold break-words sm:text-5xl">
        {t(won ? "presentClaimWin" : "hostResultDraw")}
      </p>

      {won ? (
        <p className="border-accent-red/30 bg-accent-gold/15 text-accent-red rounded-full border-2 px-6 py-2 text-xl font-semibold sm:px-8 sm:py-3 sm:text-2xl">
          {t("presentClaimPaused")}
        </p>
      ) : null}

      {result.winningRow ? (
        <div className="festive-card flex w-full max-w-md flex-col items-center gap-2 rounded-[1.5rem] px-4 py-4 sm:w-auto sm:max-w-none sm:rounded-[2rem] sm:px-10 sm:py-6">
          <p className="text-accent-red text-sm font-medium tracking-widest uppercase">
            {t("hostWinningRow")}
          </p>
          <p
            data-testid="winning-row"
            className="festive-number max-w-full font-mono text-4xl tracking-widest break-words sm:text-6xl"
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
    <dl className="grid w-full gap-3 sm:grid-cols-3 sm:gap-5">
      {items.map((item) => (
        <StatCard key={item.label} label={item.label} value={item.value} />
      ))}
    </dl>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div
      data-testid="present-stat"
      className="festive-card h-full rounded-xl px-3 py-2 sm:rounded-2xl sm:px-4 sm:py-3"
    >
      <dt className="text-muted-foreground text-sm sm:text-base">{label}</dt>
      <dd className="text-accent-red font-mono text-2xl font-semibold sm:text-4xl">
        {value}
      </dd>
    </div>
  );
}
