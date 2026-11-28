import { Suspense } from "react";
import { translate } from "@/lib/i18n";
import { HostClient } from "./host-client";

export default function HostPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-12">
          <p className="text-zinc-500">{translate("en", "loading")}</p>
        </main>
      }
    >
      <HostClient />
    </Suspense>
  );
}
