"use client";

import type { Reaction } from "../../shared/protocol";
import { reactionTranslationKey } from "@/lib/reaction-labels";
import { useLanguage } from "./language-provider";
import { ReactionIcon } from "./reaction-icon";

type ReactionBubble = {
  id: number;
  reaction: Reaction;
  nickname?: string;
};

type ReactionOverlayProps = {
  reactions: ReactionBubble[];
  showNicknames: boolean;
};

export function ReactionOverlay({
  reactions,
  showNicknames,
}: ReactionOverlayProps) {
  const { t } = useLanguage();

  return (
    <div
      data-testid="reaction-overlay"
      aria-live="polite"
      className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
    >
      {reactions.map((item, index) => {
        const label = t(reactionTranslationKey(item.reaction));

        return (
          <div
            key={item.id}
            data-testid="reaction-bubble"
            style={{
              left: `${8 + ((item.id * 13) % 76)}%`,
              bottom: `${8 + ((item.id * 29) % 60)}%`,
              animationDelay: `${index * 120}ms`,
            }}
            className="reaction-float absolute flex min-w-[4.5rem] flex-col items-center gap-0.5 rounded-2xl border border-amber-300 bg-white px-3 py-2 text-sm font-medium text-zinc-900 shadow-lg dark:border-amber-700 dark:bg-zinc-900 dark:text-zinc-100"
          >
            <ReactionIcon reaction={item.reaction} className="h-8 w-8" />
            {showNicknames && item.nickname ? (
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {item.nickname}
              </span>
            ) : null}
            <span className="sr-only">{label}</span>
          </div>
        );
      })}
    </div>
  );
}
