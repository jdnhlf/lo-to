"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  isLanguage,
  translate,
  type Language,
  type TranslationKey,
  type TranslationParams,
} from "@/lib/i18n";

const LANGUAGE_STORAGE_KEY = "loto:language";
const LARGE_TEXT_STORAGE_KEY = "loto:largeText";
const listeners = new Set<() => void>();

let languageMemory: Language = "en";
let largeTextMemory = false;

type LanguageContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  largeText: boolean;
  setLargeText: (enabled: boolean) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const language = useSyncExternalStore(
    subscribe,
    getLanguageSnapshot,
    getLanguageServerSnapshot,
  );
  const largeText = useSyncExternalStore(
    subscribe,
    getLargeTextSnapshot,
    getLargeTextServerSnapshot,
  );

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    document.documentElement.dataset.largeText = largeText ? "true" : "false";
  }, [largeText]);

  const setLanguage = useCallback((next: Language) => {
    languageMemory = next;
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // Storage can be blocked; the choice still applies to this tab.
    }
    for (const listener of listeners) listener();
  }, []);

  const setLargeText = useCallback((enabled: boolean) => {
    largeTextMemory = enabled;
    try {
      window.localStorage.setItem(LARGE_TEXT_STORAGE_KEY, String(enabled));
    } catch {
      // Storage can be blocked; the choice still applies to this tab.
    }
    for (const listener of listeners) listener();
  }, []);

  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams) =>
      translate(language, key, params),
    [language],
  );

  const value = useMemo(
    () => ({ language, setLanguage, largeText, setLargeText, t }),
    [language, setLanguage, largeText, setLargeText, t],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error("useLanguage must be used inside LanguageProvider");
  }
  return context;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);

  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function getLanguageSnapshot(): Language {
  try {
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return isLanguage(stored) ? stored : languageMemory;
  } catch {
    return languageMemory;
  }
}

function getLanguageServerSnapshot(): Language {
  return "en";
}

function getLargeTextSnapshot(): boolean {
  try {
    const stored = window.localStorage.getItem(LARGE_TEXT_STORAGE_KEY);
    return stored === null ? largeTextMemory : stored === "true";
  } catch {
    return largeTextMemory;
  }
}

function getLargeTextServerSnapshot(): boolean {
  return false;
}
