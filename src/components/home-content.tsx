"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useLanguage } from "./language-provider";
import { LanguageToggle } from "./language-toggle";

export function HomeContent({ name }: { name: string }) {
  const { t } = useLanguage();

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 px-4 py-8 sm:px-6 sm:py-16">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-accent-red dark:text-accent-gold text-xs font-semibold tracking-widest uppercase">
          {name}
        </p>
        <div className="flex items-center gap-2">
          <LanguageToggle />
        </div>
      </div>
      <section className="festive-card relative flex flex-col gap-4 overflow-hidden rounded-2xl px-6 py-8 sm:px-10">
        <div className="hidden h-20 sm:block" aria-hidden="true">
          <span className="festive-lantern festive-lantern--left" />
          <span className="festive-lantern festive-lantern--right" />
        </div>
        <h1 className="festive-title text-4xl font-semibold tracking-tight">
          {t("homeTagline")}
        </h1>
        <p className="text-foreground/75 text-lg">{t("homeIntro")}</p>
        <div className="festive-rule" aria-hidden="true" />
        <div>
          <Button
            asChild
            className="festive-cta h-auto rounded-lg px-5 py-3 text-base font-medium"
          >
            <Link href="/j">{t("homeJoin")}</Link>
          </Button>
        </div>
        <p className="text-foreground/65 text-sm">{t("homeHostNote")}</p>
      </section>
      <footer className="flex justify-end">
        <Link
          href="/a"
          className="text-muted-foreground hover:text-foreground text-xs underline-offset-4 hover:underline"
        >
          Admin
        </Link>
      </footer>
    </main>
  );
}
