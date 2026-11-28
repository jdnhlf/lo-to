"use client";

import type { ClientMessage, Reaction } from "../../shared/protocol";
import { reactionTranslationKey } from "@/lib/reaction-labels";
import { useLanguage } from "./language-provider";
import { ReactionIcon } from "./reaction-icon";

const REACTIONS: Reaction[] = ["cheer", "groan", "clap", "heart"];

const TINTS: Record<Reaction, string> = {
  cheer: "text-amber-700 dark:text-accent-gold",
  groan: "text-zinc-700 dark:text-zinc-200",
  clap: "text-zinc-700 dark:text-zinc-200",
  heart: "text-accent-red",
};

type ReactionBarProps = {
  send: (message: ClientMessage) => void;
};

export function ReactionBar({ send }: ReactionBarProps) {
  const { t } = useLanguage();

  return (
    <div data-testid="reaction-bar" className="flex flex-wrap gap-2">
      {REACTIONS.map((reaction) => {
        const label = t(reactionTranslationKey(reaction));

        return (
          <button
            key={reaction}
            type="button"
            onClick={() => send({ type: "react", reaction })}
            aria-label={label}
            className="flex min-h-11 min-w-11 flex-1 items-center justify-center rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700"
          >
            <ReactionIcon
              reaction={reaction}
              className={`h-6 w-6 ${TINTS[reaction]}`}
            />
            <span className="sr-only">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
