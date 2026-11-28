"use client";

import { useLanguage } from "./language-provider";

export function DisplayToggle() {
  const { largeText, setLargeText, t } = useLanguage();

  return (
    <button
      type="button"
      onClick={() => setLargeText(!largeText)}
      aria-pressed={largeText}
      title={t("largeText")}
      className={
        largeText
          ? "border-accent-red bg-accent-red text-background rounded-full border px-3 py-1 text-xs font-medium"
          : "rounded-full border border-zinc-300 px-3 py-1 text-xs font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-400"
      }
    >
      {t("largeText")}
    </button>
  );
}
