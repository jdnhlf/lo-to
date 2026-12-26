import { Suspense } from "react";
import { DEFAULT_LANGUAGE, translate } from "@/lib/i18n";
import { HostClient } from "./host-client";

export default function HostLayout({
  children,
  params,
}: LayoutProps<"/h/[token]">) {
  return (
    <>
      <Suspense
        fallback={
          <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
            <p className="text-zinc-500">
              {translate(DEFAULT_LANGUAGE, "loading")}
            </p>
          </main>
        }
      >
        {params.then(({ token }) => (
          <HostClient key={token} credential={token} />
        ))}
      </Suspense>
      {children}
    </>
  );
}
