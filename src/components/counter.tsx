"use client";

import { useEffect, useRef, useState } from "react";
import { storage, type StorageMode } from "@/lib/storage";

const KEY = "counter";
const DEFAULT_COUNT = 0;
const FILE_NAME = "template-web-local-counter.json";

export function Counter() {
  const [count, setCount] = useState<number | null>(null);
  const [mode, setMode] = useState<StorageMode | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;

    void Promise.all([storage.load(KEY, DEFAULT_COUNT), storage.mode()]).then(
      ([stored, storageMode]) => {
        if (!active) return;
        setCount(stored);
        setMode(storageMode);
      },
    );

    return () => {
      active = false;
    };
  }, []);

  async function update(next: number) {
    setCount(next);
    setStatus("saving");
    await storage.save(KEY, next);
    setStatus("saved");
  }

  function increment() {
    if (count === null) return;
    void update(count + 1);
  }

  function reset() {
    void update(DEFAULT_COUNT);
    setMessage(null);
  }

  function exportCounter() {
    if (count === null) return;

    const blob = new Blob([JSON.stringify({ counter: count }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = FILE_NAME;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async function importCounter(file: File) {
    setMessage(null);

    try {
      const data: unknown = JSON.parse(await file.text());
      const value =
        typeof data === "object" && data !== null && "counter" in data
          ? (data as { counter: unknown }).counter
          : undefined;

      if (typeof value !== "number" || !Number.isInteger(value)) {
        setMessage("That file does not contain a whole-number counter.");
        return;
      }

      void update(value);
      setMessage("Loaded the counter from the file.");
    } catch {
      setMessage("That file is not valid JSON.");
    }
  }

  const buttonClass =
    "rounded-lg border border-black/15 px-4 py-2 text-sm font-medium transition-colors hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/10";

  return (
    <section className="rounded-2xl border border-black/10 bg-white p-6 shadow-sm dark:border-white/15 dark:bg-zinc-950">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
            Stored count
          </p>
          <p
            className="mt-1 font-mono text-5xl tabular-nums"
            aria-live="polite"
          >
            {count === null ? "Loading..." : count}
          </p>
        </div>
        <span className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-600 dark:bg-white/10 dark:text-zinc-300">
          {mode === null
            ? "Checking storage"
            : mode === "indexeddb"
              ? "IndexedDB"
              : "Memory only"}
        </span>
      </div>

      <p
        className="mt-2 h-4 text-xs text-zinc-500 dark:text-zinc-400"
        role="status"
      >
        {status === "saving" ? "Saving..." : status === "saved" ? "Saved" : ""}
      </p>

      <div className="mt-6 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={increment}
          disabled={count === null}
          className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          Add one
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={count === null}
          className={buttonClass}
        >
          Reset
        </button>
        <button
          type="button"
          onClick={exportCounter}
          disabled={count === null}
          className={buttonClass}
        >
          Export JSON
        </button>
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={count === null}
          className={buttonClass}
        >
          Import JSON
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void importCounter(file);
          }}
        />
      </div>

      {message ? (
        <p
          className="mt-4 text-sm text-zinc-600 dark:text-zinc-400"
          role="status"
        >
          {message}
        </p>
      ) : null}

      {mode === "memory" ? (
        <p className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200">
          This browser blocked IndexedDB, so the count is kept in memory only
          and is lost when you reload the page.
        </p>
      ) : null}
    </section>
  );
}
