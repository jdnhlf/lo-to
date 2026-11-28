"use client";

import type { Reaction } from "../../shared/protocol";
import { reactionTranslationKey } from "@/lib/reaction-labels";
import { useLanguage } from "./language-provider";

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
      {reactions.map((item, index) => (
        <div
          key={item.id}
          data-testid="reaction-bubble"
          style={{
            left: `${8 + ((item.id * 13) % 76)}%`,
            animationDelay: `${index * 120}ms`,
          }}
          className="reaction-float absolute bottom-24 flex flex-col rounded-full border border-amber-300 bg-white px-4 py-2 text-sm font-medium text-zinc-900 shadow-lg dark:border-amber-700 dark:bg-zinc-900 dark:text-zinc-100"
        >
          <span>{t(reactionTranslationKey(item.reaction))}</span>
          {showNicknames && item.nickname ? (
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {item.nickname}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
