import { Suspense } from "react";
import { DEFAULT_LANGUAGE, translate } from "@/lib/i18n";
import { PresentationClient } from "./presentation-client";

export default function PresentationPage({
  params,
}: PageProps<"/p/[sessionId]">) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-dvh flex-1 items-center justify-center bg-zinc-950 px-4 py-10 text-3xl text-zinc-400 sm:px-10">
          {translate(DEFAULT_LANGUAGE, "loading")}
        </main>
      }
    >
      {params.then(({ sessionId }) => (
        <PresentationClient key={sessionId} sessionId={sessionId} />
      ))}
    </Suspense>
  );
}
