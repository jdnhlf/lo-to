"use client";

import { useLanguage } from "@/components/language-provider";

export function ReconnectNotice({ reconnecting }: { reconnecting: boolean }) {
  const { t } = useLanguage();

  if (!reconnecting) return null;

  return (
    <p
      data-testid="reconnecting"
      role="status"
      className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      {t("reconnecting")}
    </p>
  );
}
