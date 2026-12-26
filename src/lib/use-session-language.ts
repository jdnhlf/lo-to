"use client";

import { useEffect } from "react";
import { useLanguage } from "@/components/language-provider";
import type { Language } from "@/lib/i18n";

export function useSessionLanguage(language: Language | undefined): void {
  const { setSessionLanguage } = useLanguage();

  useEffect(() => {
    setSessionLanguage(language ?? null);
  }, [language, setSessionLanguage]);

  useEffect(() => () => setSessionLanguage(null), [setSessionLanguage]);
}
