"use client";

import { Button } from "@/components/ui/button";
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
      className="border-border flex overflow-hidden rounded-full border text-xs font-medium"
    >
      {LANGUAGES.map((code: Language) => {
        const active = code === language;
        return (
          <Button
            key={code}
            type="button"
            size="xs"
            variant={active ? "secondary" : "outline"}
            onClick={() => setLanguage(code)}
            aria-pressed={active}
            title={t(LABELS[code].long)}
            className={
              active
                ? "h-6 rounded-none border-0 px-3 py-1 text-xs shadow-none focus-visible:ring-inset"
                : "text-muted-foreground h-6 rounded-none border-0 bg-transparent px-3 py-1 text-xs shadow-none focus-visible:ring-inset dark:bg-transparent"
            }
          >
            {t(LABELS[code].short)}
          </Button>
        );
      })}
    </div>
  );
}
