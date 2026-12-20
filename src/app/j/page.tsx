import { Suspense } from "react";
import { DEFAULT_LANGUAGE, translate } from "@/lib/i18n";
import { JoinClient } from "./join-client";

export default function JoinPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto w-full max-w-xl flex-1 px-6 py-16">
          <p className="text-zinc-500">
            {translate(DEFAULT_LANGUAGE, "loading")}
          </p>
        </main>
      }
    >
      <JoinClient />
    </Suspense>
  );
}
