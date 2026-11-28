"use client";

import { LANGUAGES, type Language } from "@/lib/i18n";
import { useLanguage } from "./language-provider";

const LABELS = {
  en: { short: "languageEnglishShort", long: "languageEnglish" },
  vi: { short: "languageVietnameseShort", long: "languageVietnamese" },
} as const;

export function LanguageToggle() {
  const { language, setLanguage, t } = useLanguage();

  return (
    <div
      role="group"
      aria-label={t("languageLabel")}
      className="flex overflow-hidden rounded-full border border-zinc-300 text-xs font-medium dark:border-zinc-700"
    >
      {LANGUAGES.map((code: Language) => {
        const active = code === language;
        return (
          <button
            key={code}
            type="button"
            onClick={() => setLanguage(code)}
            aria-pressed={active}
            title={t(LABELS[code].long)}
            className={
              active
                ? "bg-zinc-900 px-3 py-1 text-white dark:bg-zinc-100 dark:text-zinc-900"
                : "px-3 py-1 text-zinc-600 dark:text-zinc-400"
            }
          >
            {t(LABELS[code].short)}
          </button>
        );
      })}
    </div>
  );
}
