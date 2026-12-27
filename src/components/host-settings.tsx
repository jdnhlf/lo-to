"use client";

import { useId, useState, type FormEvent } from "react";
import type {
  ClientMessage,
  FalseClaimPenalty,
  Language,
  Settings,
} from "../../shared/protocol";
import { useLanguage } from "@/components/language-provider";
import { MAX_TICKETS } from "../../shared/game/ticket";
import { LANGUAGES } from "@/lib/i18n";

type HostSettingsProps = {
  settings: Settings;
  canSave: boolean;
  locked: boolean;
  send: (message: ClientMessage) => void;
};

type Draft = {
  sessionName: string;
  language: Language;
  maxTickets: string;
  gridsPerTicket: string;
  penalty: FalseClaimPenalty["kind"];
  penaltyDraws: string;
  cohostsCanPlay: boolean;
  manualReveal: boolean;
};

const MIN_TICKETS = 1;
const MIN_GRIDS_PER_TICKET = 1;
const MAX_GRIDS_PER_TICKET = 3;
const MIN_PENALTY_DRAWS = 1;
const MAX_PENALTY_DRAWS = 20;
const DEFAULT_PENALTY_DRAWS = 3;

function draftFrom(settings: Settings): Draft {
  return {
    sessionName: settings.sessionName,
    language: settings.language,
    maxTickets:
      settings.maxTicketsPerPlayer === null
        ? ""
        : String(settings.maxTicketsPerPlayer),
    gridsPerTicket: String(settings.gridsPerTicket ?? 3),
    penalty: settings.falseClaimPenalty.kind,
    penaltyDraws:
      settings.falseClaimPenalty.kind === "sit-out"
        ? String(settings.falseClaimPenalty.draws)
        : String(DEFAULT_PENALTY_DRAWS),
    cohostsCanPlay: settings.cohostsCanPlay,
    manualReveal: settings.manualReveal,
  };
}

function inRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function HostSettings({
  settings,
  canSave,
  locked,
  send,
}: HostSettingsProps) {
  const { t } = useLanguage();
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(settings));
  const [formError, setFormError] = useState<string | null>(null);

  function update(changes: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...changes }));
  }

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const penaltyDraws = Number(draft.penaltyDraws);
    const penaltyValid =
      draft.penalty === "none" ||
      inRange(penaltyDraws, MIN_PENALTY_DRAWS, MAX_PENALTY_DRAWS);
    const maxTickets =
      draft.maxTickets.trim() === "" ? null : Number(draft.maxTickets);
    const gridsPerTicket = Number(draft.gridsPerTicket);
    const ticketSettingsValid =
      locked ||
      ((maxTickets === null || inRange(maxTickets, MIN_TICKETS, MAX_TICKETS)) &&
        inRange(gridsPerTicket, MIN_GRIDS_PER_TICKET, MAX_GRIDS_PER_TICKET));

    if (!ticketSettingsValid || !penaltyValid) {
      setFormError(t("settingsErrorInvalid"));
      return;
    }

    setFormError(null);
    send({
      type: "update-settings",
      settings: {
        sessionName: draft.sessionName.trim(),
        language: draft.language,
        ...(locked
          ? {}
          : {
              maxTicketsPerPlayer: maxTickets,
              gridsPerTicket,
            }),
        falseClaimPenalty:
          draft.penalty === "sit-out"
            ? { kind: "sit-out", draws: penaltyDraws }
            : { kind: "none" },
        cohostsCanPlay: draft.cohostsCanPlay,
        manualReveal: draft.manualReveal,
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

        <label
          htmlFor={`${id}-language`}
          className="flex flex-col gap-1 text-sm"
        >
          <span className="font-medium">{t("settingsLanguageLabel")}</span>
          <select
            id={`${id}-language`}
            data-testid="settings-language"
            name="language"
            value={draft.language}
            onChange={(event) =>
              update({ language: event.target.value as Language })
            }
            className="rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
          >
            {LANGUAGES.map((code) => (
              <option key={code} value={code}>
                {t(code === "en" ? "languageEnglish" : "languageVietnamese")}
              </option>
            ))}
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
            disabled={locked}
            onChange={(event) => update({ maxTickets: event.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900"
          />
        </label>

        <label
          htmlFor={`${id}-grids-per-ticket`}
          className="flex flex-col gap-1 text-sm"
        >
          <span className="font-medium">
            {t("settingsGridsPerTicketLabel")}
          </span>
          <select
            id={`${id}-grids-per-ticket`}
            data-testid="settings-grids-per-ticket"
            name="grids-per-ticket"
            value={draft.gridsPerTicket}
            disabled={locked}
            onChange={(event) => update({ gridsPerTicket: event.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900"
          >
            {Array.from(
              {
                length: MAX_GRIDS_PER_TICKET - MIN_GRIDS_PER_TICKET + 1,
              },
              (_, index) => MIN_GRIDS_PER_TICKET + index,
            ).map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            {t("settingsGridsPerTicketHint")}
          </span>
        </label>

        {locked ? (
          <p
            data-testid="settings-tickets-locked"
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:col-span-2 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
          >
            {t("settingsTicketsLockedHint")}
          </p>
        ) : null}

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

      <label
        htmlFor={`${id}-reveal`}
        className="flex items-start gap-2 text-sm"
      >
        <input
          id={`${id}-reveal`}
          data-testid="settings-reveal"
          name="manual-reveal"
          type="checkbox"
          checked={draft.manualReveal}
          onChange={(event) => update({ manualReveal: event.target.checked })}
          className="mt-1 size-4"
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">{t("settingsRevealLabel")}</span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            {t("settingsRevealHint")}
          </span>
        </span>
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
          className="festive-cta min-h-12 rounded-lg px-5 py-2 text-base font-medium"
        >
          {t("settingsSave")}
        </button>
      ) : null}
    </form>
  );
}
