"use client";

import Link from "next/link";
import { DisplayToggle } from "./display-toggle";
import { useLanguage } from "./language-provider";
import { LanguageToggle } from "./language-toggle";

export function HomeContent({ name }: { name: string }) {
  const { t } = useLanguage();

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium tracking-widest text-zinc-500 uppercase">
          {name}
        </p>
        <div className="flex items-center gap-2">
          <DisplayToggle />
          <LanguageToggle />
        </div>
      </div>
      <h1 className="text-4xl font-semibold tracking-tight">
        {t("homeTagline")}
      </h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-400">
        {t("homeIntro")}
      </p>
      <div>
        <Link
          href="/join"
          className="inline-flex rounded-lg bg-zinc-900 px-5 py-3 text-base font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
        >
          {t("homeJoin")}
        </Link>
      </div>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        {t("homeHostNote")}
      </p>
    </main>
  );
}
