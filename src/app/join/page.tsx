import { Suspense } from "react";
import { translate } from "@/lib/i18n";
import { JoinClient } from "./join-client";

export default function JoinPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto w-full max-w-xl flex-1 px-6 py-16">
          <p className="text-zinc-500">{translate("en", "loading")}</p>
        </main>
      }
    >
      <JoinClient />
    </Suspense>
  );
}
