"use client";

import { useId, useState, type FormEvent } from "react";
import { RANGE_MAX } from "../../shared/game/ticket";
import type {
  ClientMessage,
  Game,
  GameResult,
  SessionStatus,
} from "../../shared/protocol";
import { useLanguage } from "@/components/language-provider";

type HostGameProps = {
  role: "host" | "cohost";
  status: SessionStatus;
  game: Game;
  manualReveal: boolean;
  send: (message: ClientMessage) => void;
};

export function HostGame({
  role,
  status,
  game,
  manualReveal,
  send,
}: HostGameProps) {
  const { t } = useLanguage();
  const inputId = useId();
  const [physical, setPhysical] = useState("");
  const [pending, setPending] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const playing = status === "playing";
  const awaitingReveal = game.currentNumber !== null && !game.revealed;
  const canReveal = status === "playing" || status === "paused";

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending !== null) {
      send({ type: "physical-draw", number: pending });
      setPending(null);
      setPhysical("");
      setFormError(null);
      return;
    }

    const value = Number(physical);
    if (!Number.isInteger(value) || value < 1 || value > RANGE_MAX) {
      setFormError(t("errorOutOfRange"));
      return;
    }

    setFormError(null);
    setPending(value);
  }

  return (
    <section className="flex flex-col gap-5">
      <div className="rounded-xl border border-zinc-200 px-4 py-6 text-center dark:border-zinc-800">
        <p className="text-xs font-medium tracking-widest text-zinc-500 uppercase">
          {t("gameCurrentNumber")}
        </p>
        <p
          key={game.currentNumber ?? "none"}
          data-testid="current-number"
          className="number-pop text-accent-red font-mono text-7xl font-semibold tracking-tight"
        >
          {game.currentNumber ?? "-"}
        </p>
      </div>

      {awaitingReveal && canReveal ? (
        manualReveal ? (
          <button
            type="button"
            data-testid="reveal-button"
            onClick={() => send({ type: "reveal" })}
            className="festive-cta min-h-14 rounded-lg px-5 py-3 text-lg font-semibold"
          >
            {t("gameReveal")}
          </button>
        ) : (
          <p
            data-testid="auto-reveal"
            className="text-muted-foreground text-center text-sm font-medium"
          >
            {t("gameAutoReveal")}
          </p>
        )
      ) : null}

      {status === "finished" && game.result ? (
        <ResultPanel
          result={game.result}
          votes={game.rematchVotes}
          canRematch={role === "host"}
          send={send}
        />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => send({ type: "draw" })}
              disabled={!playing || awaitingReveal}
              className="festive-cta min-h-12 flex-1 rounded-lg px-5 py-3 text-base font-medium disabled:opacity-60"
            >
              {t("gameDraw")}
            </button>
            {status === "playing" || status === "paused" ? (
              <button
                type="button"
                onClick={() =>
                  send(
                    status === "playing"
                      ? { type: "pause" }
                      : { type: "resume-game" },
                  )
                }
                className="min-h-12 flex-1 rounded-lg border border-zinc-300 px-5 py-3 text-base font-medium dark:border-zinc-700"
              >
                {t(status === "playing" ? "gamePause" : "gameResume")}
              </button>
            ) : null}
          </div>

          <form
            onSubmit={handleSubmit}
            className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"
          >
            {pending === null ? (
              <div className="flex flex-wrap items-end gap-3">
                <label
                  htmlFor={inputId}
                  className="flex flex-col gap-1 text-sm"
                >
                  <span className="font-medium">{t("gamePhysicalLabel")}</span>
                  <input
                    id={inputId}
                    name="physical-number"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={RANGE_MAX}
                    value={physical}
                    onChange={(event) => setPhysical(event.target.value)}
                    disabled={!playing || awaitingReveal}
                    placeholder={t("gamePhysicalPlaceholder", {
                      top: RANGE_MAX,
                    })}
                    className="w-28 rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
                  />
                </label>
                <button
                  type="submit"
                  disabled={!playing || awaitingReveal}
                  className="festive-cta min-h-12 rounded-lg px-5 py-2 text-base font-medium disabled:opacity-60"
                >
                  {t("gamePhysicalRecord")}
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <p
                  data-testid="physical-confirm"
                  className="text-sm font-medium"
                >
                  {t("gamePhysicalConfirmPrompt", { number: pending })}
                </p>
                <button
                  type="submit"
                  disabled={!playing || awaitingReveal}
                  className="festive-cta min-h-12 rounded-lg px-5 py-2 text-base font-medium disabled:opacity-60"
                >
                  {t("gamePhysicalConfirm")}
                </button>
                <button
                  type="button"
                  onClick={() => setPending(null)}
                  className="min-h-12 rounded-lg border border-zinc-300 px-5 py-2 text-base font-medium dark:border-zinc-700"
                >
                  {t("gamePhysicalCancel")}
                </button>
              </div>
            )}
            {formError ? (
              <p
                role="alert"
                className="text-sm text-red-700 dark:text-red-300"
              >
                {formError}
              </p>
            ) : null}
          </form>

          {role === "host" && (status === "playing" || status === "paused") ? (
            confirmingEnd ? (
              <div className="flex flex-wrap items-center gap-3">
                <p
                  data-testid="end-game-confirm"
                  className="text-sm font-medium"
                >
                  {t("hostEndGameConfirmPrompt")}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    send({ type: "end-game" });
                    setConfirmingEnd(false);
                  }}
                  className="min-h-12 rounded-lg bg-red-700 px-5 py-2 text-base font-medium text-white"
                >
                  {t("hostEndGameConfirm")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingEnd(false)}
                  className="min-h-12 rounded-lg border border-zinc-300 px-5 py-2 text-base font-medium dark:border-zinc-700"
                >
                  {t("hostEndGameCancel")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingEnd(true)}
                className="min-h-12 rounded-lg border border-red-300 px-5 py-3 text-base font-medium text-red-700 dark:border-red-800 dark:text-red-300"
              >
                {t("hostEndGame")}
              </button>
            )
          ) : null}
        </>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-medium">{t("gameBoardTitle")}</h2>
          <p
            data-testid="drawn-count"
            className="text-sm text-zinc-500 dark:text-zinc-400"
          >
            {t("gameDrawnCount", { count: game.drawn.length })}
          </p>
        </div>
        {game.drawn.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-300 px-3 py-2 text-sm text-zinc-500 dark:border-zinc-700">
            {t("gameBoardEmpty")}
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {game.drawn.map((number, index) => (
              <li
                key={number}
                data-testid="drawn-chip"
                data-latest={index === game.drawn.length - 1 ? "true" : "false"}
                className={
                  index === game.drawn.length - 1
                    ? "rounded-lg bg-zinc-900 px-3 py-1 font-mono text-lg text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "rounded-lg border border-zinc-300 px-3 py-1 font-mono text-lg dark:border-zinc-700"
                }
              >
                {number}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function ResultPanel({
  result,
  votes,
  canRematch,
  send,
}: {
  result: GameResult;
  votes: number;
  canRematch: boolean;
  send: (message: ClientMessage) => void;
}) {
  const { t } = useLanguage();
  const [confirming, setConfirming] = useState(false);
  const [confirmingReject, setConfirmingReject] = useState(false);
  const stats = [
    { label: t("hostStatDraws"), value: result.stats.drawsTaken },
    { label: t("hostStatTicketsInPlay"), value: result.stats.ticketsInPlay },
    { label: t("hostStatOneAway"), value: result.stats.ticketsOneAway },
    {
      label: t("hostStatCompletedRows"),
      value: result.stats.ticketsWithCompletedRow,
    },
  ];

  return (
    <section
      data-testid="host-result"
      className="flex flex-col gap-4 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <h2 className="text-lg font-medium">{t("hostResultTitle")}</h2>
      <p className="text-base font-medium">
        {result.outcome === "win"
          ? result.winnerNickname
            ? t("hostResultWin", { nickname: result.winnerNickname })
            : t("hostResultWinAnonymous")
          : t("hostResultDraw")}
      </p>

      {result.winningRow ? (
        <p className="flex flex-col gap-1">
          <span className="text-xs font-medium tracking-widest text-zinc-500 uppercase">
            {t("hostWinningRow")}
          </span>
          <span
            data-testid="winning-row"
            className="font-mono text-xl tracking-widest"
          >
            {result.winningRow.join(", ")}
          </span>
        </p>
      ) : null}

      <dl className="grid grid-cols-2 gap-3">
        {stats.map((stat) => (
          <div
            key={stat.label}
            data-testid="result-stat"
            className="rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800"
          >
            <dt className="text-xs text-zinc-500 dark:text-zinc-400">
              {stat.label}
            </dt>
            <dd className="font-mono text-2xl font-semibold">{stat.value}</dd>
          </div>
        ))}
      </dl>

      {canRematch && result.outcome === "win" ? (
        <div className="flex flex-col gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          {confirmingReject ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm font-medium">
                {t("hostRejectClaimPrompt")}
              </p>
              <button
                type="button"
                data-testid="reject-claim-confirm"
                onClick={() => {
                  send({ type: "reject-claim" });
                  setConfirmingReject(false);
                }}
                className="festive-cta min-h-12 rounded-lg px-5 py-2 text-base font-medium"
              >
                {t("hostRejectClaimConfirm")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingReject(false)}
                className="min-h-12 rounded-lg border border-zinc-300 px-5 py-2 text-base font-medium dark:border-zinc-700"
              >
                {t("hostEndGameCancel")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="reject-claim-button"
              onClick={() => setConfirmingReject(true)}
              className="min-h-12 rounded-lg border border-zinc-300 px-5 py-3 text-base font-medium dark:border-zinc-700"
            >
              {t("hostRejectClaim")}
            </button>
          )}
        </div>
      ) : null}

      <div className="flex flex-col gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <p
          data-testid="rematch-votes"
          className="text-sm text-zinc-600 dark:text-zinc-300"
        >
          {t("rematchVotes", { count: votes })}
        </p>
        {canRematch ? (
          confirming ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm font-medium">{t("rematchConfirmPrompt")}</p>
              <button
                type="button"
                data-testid="rematch-confirm"
                onClick={() => {
                  send({ type: "rematch" });
                  setConfirming(false);
                }}
                className="festive-cta min-h-12 rounded-lg px-5 py-2 text-base font-medium"
              >
                {t("rematchConfirm")}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="min-h-12 rounded-lg border border-zinc-300 px-5 py-2 text-base font-medium dark:border-zinc-700"
              >
                {t("rematchCancel")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="rematch-button"
              onClick={() => setConfirming(true)}
              className="festive-cta min-h-12 rounded-lg px-5 py-2 text-base font-medium"
            >
              {t("rematch")}
            </button>
          )
        ) : null}
      </div>
    </section>
  );
}
