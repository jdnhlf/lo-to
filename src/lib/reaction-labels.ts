import type { Reaction } from "../../shared/protocol";
import type { TranslationKey } from "./i18n";

const KEYS: Record<Reaction, TranslationKey> = {
  cheer: "reactionCheer",
  groan: "reactionGroan",
  clap: "reactionClap",
  heart: "reactionHeart",
};

export function reactionTranslationKey(reaction: Reaction): TranslationKey {
  return KEYS[reaction];
}
