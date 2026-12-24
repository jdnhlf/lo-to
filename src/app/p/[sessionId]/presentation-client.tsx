"use client";

import { useEffect, useRef, useState } from "react";
import type { GameStats } from "../../../../shared/game/rules";
import type { PublicResult, PublicState } from "../../../../shared/protocol";
import { useLanguage } from "@/components/language-provider";
import { LanguageToggle } from "@/components/language-toggle";
import { useOrigin } from "@/lib/use-origin";
import { usePresentationSocket } from "@/lib/use-presentation-socket";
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

export function PresentationClient({ sessionId }: { sessionId: string }) {
  const { t } = useLanguage();
  const origin = useOrigin();
  const { state, connected } = usePresentationSocket(sessionId);
  const joinLink = state && origin ? `${origin}/j?pin=${state.pin}` : "";
  const qrUrl = useQrDataUrl(joinLink);

  return (
    <main
      data-testid="presentation"
      className="text-foreground relative flex min-h-dvh w-full flex-1 flex-col gap-8 px-6 py-8 sm:px-10"
    >
      <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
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
    <section className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
      {state.sessionName ? (
        <p
          data-testid="present-session-name"
          className="festive-title text-4xl font-semibold"
        >
          {state.sessionName}
        </p>
      ) : null}

      <div className="flex w-full flex-col items-center justify-center gap-6 sm:flex-row sm:items-center">
        <div className="festive-card flex shrink-0 flex-col items-center gap-1 rounded-[2rem] px-6 py-4">
          <p className="text-accent-red text-sm font-semibold tracking-[0.4em] uppercase">
            {t("pinLabel")}
          </p>
          <p
            data-testid="present-pin"
            className="festive-title font-mono text-[clamp(3.5rem,7vw,6rem)] leading-none font-semibold tracking-[0.12em]"
          >
            {state.pin}
          </p>
        </div>

        <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:gap-5">
          {qrUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              data-testid="present-qr"
              src={qrUrl}
              alt={t("presentQrAlt")}
              className="border-accent-gold h-48 w-48 rounded-2xl border-4 bg-white p-3 shadow-xl"
            />
          ) : null}
          <div className="flex max-w-sm flex-col gap-2 text-center sm:text-left">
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
      className="flex w-full max-w-5xl flex-wrap items-center justify-center gap-x-5 gap-y-3"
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
          {drawing && state.currentNumber !== null ? (
            <DrawingNumber number={state.currentNumber} />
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
            {sortedDrawn.map((number) => {
              const latest = number === state.currentNumber && !drawing;
              return (
                <li
                  key={number}
                  data-testid="drawn-chip"
                  data-latest={latest ? "true" : "false"}
                  className={
                    latest
                      ? "bg-accent-gold text-accent-gold-ink border-accent-red rounded-xl border-2 px-5 py-2 font-mono text-4xl shadow-lg"
                      : "border-accent-gold/60 bg-card text-foreground rounded-xl border-2 px-5 py-2 font-mono text-4xl"
                  }
                >
                  {number}
                </li>
              );
            })}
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
      className="festive-number min-w-[2ch] animate-pulse text-center font-mono text-[clamp(6rem,14vw,11rem)] leading-none font-semibold tabular-nums"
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
