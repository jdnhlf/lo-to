"use client";

import { useId, useState, type FormEvent } from "react";
import type {
  ClientMessage,
  DrawMode,
  DrawPace,
  FalseClaimPenalty,
  SessionStatus,
  Settings,
} from "../../shared/protocol";
import { useLanguage } from "@/components/language-provider";

type HostSettingsProps = {
  settings: Settings;
  status: SessionStatus;
  canSave: boolean;
  send: (message: ClientMessage) => void;
};

type Draft = {
  sessionName: string;
  rangeTop: string;
  drawMode: DrawMode;
  pace: DrawPace;
  autoDraw: boolean;
  maxTickets: string;
  penalty: FalseClaimPenalty["kind"];
  penaltyDraws: string;
  cohostsCanPlay: boolean;
};

const MIN_RANGE = 20;
const MAX_RANGE = 90;
const MIN_TICKETS = 1;
const MAX_TICKETS = 200;
const MIN_PENALTY_DRAWS = 1;
const MAX_PENALTY_DRAWS = 20;
const DEFAULT_PENALTY_DRAWS = 3;

function draftFrom(settings: Settings): Draft {
  return {
    sessionName: settings.sessionName,
    rangeTop: String(settings.rangeTop),
    drawMode: settings.drawMode,
    pace: settings.pace,
    autoDraw: settings.autoDraw,
    maxTickets:
      settings.maxTicketsPerPlayer === null
        ? ""
        : String(settings.maxTicketsPerPlayer),
    penalty: settings.falseClaimPenalty.kind,
    penaltyDraws:
      settings.falseClaimPenalty.kind === "sit-out"
        ? String(settings.falseClaimPenalty.draws)
        : String(DEFAULT_PENALTY_DRAWS),
    cohostsCanPlay: settings.cohostsCanPlay,
  };
}

function inRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function HostSettings({
  settings,
  status,
  canSave,
  send,
}: HostSettingsProps) {
  const { t } = useLanguage();
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(settings));
  const [formError, setFormError] = useState<string | null>(null);
  const rangeLocked = status !== "lobby";

  function update(changes: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...changes }));
  }

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const rangeTop = Number(draft.rangeTop);
    const maxTickets =
      draft.maxTickets.trim() === "" ? null : Number(draft.maxTickets);
    const penaltyDraws = Number(draft.penaltyDraws);
    const ticketsValid =
      maxTickets === null || inRange(maxTickets, MIN_TICKETS, MAX_TICKETS);
    const penaltyValid =
      draft.penalty === "none" ||
      inRange(penaltyDraws, MIN_PENALTY_DRAWS, MAX_PENALTY_DRAWS);

    if (
      !inRange(rangeTop, MIN_RANGE, MAX_RANGE) ||
      !ticketsValid ||
      !penaltyValid
    ) {
      setFormError(t("settingsErrorInvalid"));
      return;
    }

    setFormError(null);
    send({
      type: "update-settings",
      settings: {
        sessionName: draft.sessionName.trim(),
        rangeTop,
        drawMode: draft.drawMode,
        pace: draft.pace,
        autoDraw: draft.autoDraw,
        maxTicketsPerPlayer: maxTickets,
        falseClaimPenalty:
          draft.penalty === "sit-out"
            ? { kind: "sit-out", draws: penaltyDraws }
            : { kind: "none" },
        cohostsCanPlay: draft.cohostsCanPlay,
      },
    });
  }

  return (
    <form
      data-testid="settings-panel"
      onSubmit={handleSave}
      className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <h2 className="text-lg font-medium">{t("settingsTitle")}</h2>

      <div className="grid gap-4 sm:grid-cols-2">
        <label
          htmlFor={`${id}-name`}
          className="flex flex-col gap-1 text-sm sm:col-span-2"
        >
          <span className="font-medium">{t("settingsNameLabel")}</span>
          <input
            id={`${id}-name`}
            data-testid="settings-name"
            name="session-name"
            maxLength={40}
            value={draft.sessionName}
            onChange={(event) => update({ sessionName: event.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
          />
        </label>

        <label htmlFor={`${id}-range`} className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("settingsRangeLabel")}</span>
          <input
            id={`${id}-range`}
            data-testid="settings-range"
            name="range-top"
            type="number"
            inputMode="numeric"
            min={MIN_RANGE}
            max={MAX_RANGE}
            value={draft.rangeTop}
            onChange={(event) => update({ rangeTop: event.target.value })}
            disabled={rangeLocked}
            className="rounded-lg border border-zinc-300 px-3 py-2 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900"
          />
          {rangeLocked ? (
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {t("settingsRangeHint")}
            </span>
          ) : null}
        </label>

        <label
          htmlFor={`${id}-draw-mode`}
          className="flex flex-col gap-1 text-sm"
        >
          <span className="font-medium">{t("settingsDrawModeLabel")}</span>
          <select
            id={`${id}-draw-mode`}
            data-testid="settings-draw-mode"
            name="draw-mode"
            value={draft.drawMode}
            onChange={(event) =>
              update({ drawMode: event.target.value as DrawMode })
            }
            className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
          >
            <option value="game">{t("settingsDrawModeGame")}</option>
            <option value="physical">{t("settingsDrawModePhysical")}</option>
          </select>
        </label>

        <label htmlFor={`${id}-pace`} className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("settingsPaceLabel")}</span>
          <select
            id={`${id}-pace`}
            data-testid="settings-pace"
            name="pace"
            value={draft.pace}
            onChange={(event) =>
              update({ pace: event.target.value as DrawPace })
            }
            className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
          >
            <option value="slow">{t("settingsPaceSlow")}</option>
            <option value="normal">{t("settingsPaceNormal")}</option>
            <option value="fast">{t("settingsPaceFast")}</option>
          </select>
        </label>

        <label
          htmlFor={`${id}-max-tickets`}
          className="flex flex-col gap-1 text-sm"
        >
          <span className="font-medium">{t("settingsMaxTicketsLabel")}</span>
          <input
            id={`${id}-max-tickets`}
            data-testid="settings-max-tickets"
            name="max-tickets"
            type="number"
            inputMode="numeric"
            min={MIN_TICKETS}
            max={MAX_TICKETS}
            placeholder={t("settingsMaxTicketsPlaceholder")}
            value={draft.maxTickets}
            onChange={(event) => update({ maxTickets: event.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
          />
        </label>

        <label
          htmlFor={`${id}-penalty`}
          className="flex flex-col gap-1 text-sm"
        >
          <span className="font-medium">{t("settingsPenaltyLabel")}</span>
          <select
            id={`${id}-penalty`}
            data-testid="settings-penalty"
            name="penalty"
            value={draft.penalty}
            onChange={(event) =>
              update({
                penalty: event.target.value as FalseClaimPenalty["kind"],
              })
            }
            className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
          >
            <option value="none">{t("settingsPenaltyNone")}</option>
            <option value="sit-out">{t("settingsPenaltySitOut")}</option>
          </select>
        </label>

        {draft.penalty === "sit-out" ? (
          <label
            htmlFor={`${id}-penalty-draws`}
            className="flex flex-col gap-1 text-sm"
          >
            <span className="font-medium">
              {t("settingsPenaltyDrawsLabel")}
            </span>
            <input
              id={`${id}-penalty-draws`}
              data-testid="settings-penalty-draws"
              name="penalty-draws"
              type="number"
              inputMode="numeric"
              min={MIN_PENALTY_DRAWS}
              max={MAX_PENALTY_DRAWS}
              value={draft.penaltyDraws}
              onChange={(event) => update({ penaltyDraws: event.target.value })}
              className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>
        ) : null}
      </div>

      <label
        htmlFor={`${id}-auto-draw`}
        className="flex items-center gap-2 text-sm"
      >
        <input
          id={`${id}-auto-draw`}
          data-testid="settings-auto-draw"
          name="auto-draw"
          type="checkbox"
          checked={draft.autoDraw}
          onChange={(event) => update({ autoDraw: event.target.checked })}
          className="size-4"
        />
        <span className="font-medium">{t("settingsAutoDrawLabel")}</span>
      </label>

      <label
        htmlFor={`${id}-cohost-play`}
        className="flex items-center gap-2 text-sm"
      >
        <input
          id={`${id}-cohost-play`}
          data-testid="settings-cohost-play"
          name="cohosts-can-play"
          type="checkbox"
          checked={draft.cohostsCanPlay}
          onChange={(event) => update({ cohostsCanPlay: event.target.checked })}
          className="size-4"
        />
        <span className="font-medium">{t("settingsCohostsPlayLabel")}</span>
      </label>

      {formError ? (
        <p
          data-testid="settings-error"
          role="alert"
          className="text-sm text-red-700 dark:text-red-300"
        >
          {formError}
        </p>
      ) : null}

      {canSave ? (
        <button
          type="submit"
          data-testid="settings-save"
          className="min-h-12 rounded-lg bg-zinc-900 px-5 py-2 text-base font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
        >
          {t("settingsSave")}
        </button>
      ) : null}
    </form>
  );
}
