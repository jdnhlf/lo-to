import type { Role } from "../../shared/protocol";
import type { TranslationKey } from "./i18n";

const KEYS: Record<Role, TranslationKey> = {
  host: "roleHost",
  cohost: "roleCohost",
  player: "rolePlayer",
};

export function roleTranslationKey(role: Role): TranslationKey {
  return KEYS[role];
}
