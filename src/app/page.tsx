import { Counter } from "@/components/counter";
import { appName } from "@/lib/app-name";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-3">
        <p className="text-xs font-medium tracking-widest text-zinc-500 uppercase">
          {appName()}
        </p>
        <h1 className="text-4xl font-semibold tracking-tight">
          A Next.js starter with browser-only storage
        </h1>
        <p className="text-lg text-zinc-600 dark:text-zinc-400">
          The counter below is the whole persistence pattern: read from
          IndexedDB after mount, write on every change, and keep the
          server-rendered HTML identical to the first client render.
        </p>
      </header>

      <Counter />

      <section className="rounded-2xl border border-black/10 bg-zinc-50 p-6 text-sm leading-6 text-zinc-600 dark:border-white/15 dark:bg-white/5 dark:text-zinc-400">
        <h2 className="font-semibold text-zinc-900 dark:text-zinc-100">
          Where the data lives
        </h2>
        <p className="mt-2">
          Everything you store here lives in this browser only. It is not synced
          to any server or device, and it disappears if you clear site data. Use
          Export JSON for a backup and Import JSON to load it back.
        </p>
      </section>
    </main>
  );
}
