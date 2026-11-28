import { appName } from "@/lib/app-name";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-4 px-6 py-16">
      <p className="text-xs font-medium tracking-widest text-zinc-500 uppercase">
        {appName()}
      </p>
      <h1 className="text-4xl font-semibold tracking-tight">
        Vietnamese fairground bingo, played live with friends
      </h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-400">
        The game is being built. Sessions, tickets and the presentation screen
        land here next.
      </p>
    </main>
  );
}
