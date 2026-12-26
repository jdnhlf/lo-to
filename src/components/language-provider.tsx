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
  DEFAULT_LANGUAGE,
  isLanguage,
  translate,
  type Language,
  type TranslationKey,
  type TranslationParams,
} from "@/lib/i18n";

const LANGUAGE_STORAGE_KEY = "loto:language";
const listeners = new Set<() => void>();

let sessionLanguage: Language = DEFAULT_LANGUAGE;
let unsavedLanguage: Language | null = null;

type LanguageContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  setSessionLanguage: (language: Language | null) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const language = useSyncExternalStore(
    subscribe,
    getLanguageSnapshot,
    getLanguageServerSnapshot,
  );

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    unsavedLanguage = next;
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // Storage can be blocked; the choice still applies to this tab.
    }
    for (const listener of listeners) listener();
  }, []);

  const setSessionLanguage = useCallback((next: Language | null) => {
    const resolved = next ?? DEFAULT_LANGUAGE;
    if (sessionLanguage === resolved) return;
    sessionLanguage = resolved;
    for (const listener of listeners) listener();
  }, []);

  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams) =>
      translate(language, key, params),
    [language],
  );

  const value = useMemo(
    () => ({ language, setLanguage, setSessionLanguage, t }),
    [language, setLanguage, setSessionLanguage, t],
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
    if (isLanguage(stored)) return stored;
  } catch {
    // Fall through to the in-memory choice or session default.
  }
  return unsavedLanguage ?? sessionLanguage;
}

function getLanguageServerSnapshot(): Language {
  return DEFAULT_LANGUAGE;
}
