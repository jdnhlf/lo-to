"use client";

import type { ClientMessage, Reaction } from "../../shared/protocol";
import { reactionTranslationKey } from "@/lib/reaction-labels";
import { useLanguage } from "./language-provider";

const REACTIONS: Reaction[] = ["cheer", "groan", "clap", "heart"];

type ReactionBarProps = {
  send: (message: ClientMessage) => void;
};

export function ReactionBar({ send }: ReactionBarProps) {
  const { t } = useLanguage();

  return (
    <div data-testid="reaction-bar" className="flex flex-wrap gap-2">
      {REACTIONS.map((reaction) => (
        <button
          key={reaction}
          type="button"
          onClick={() => send({ type: "react", reaction })}
          className="min-h-11 flex-1 rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium dark:border-zinc-700"
        >
          {t(reactionTranslationKey(reaction))}
        </button>
      ))}
    </div>
  );
}
