import type { ErrorCode } from "../../shared/protocol";
import type { TranslationKey } from "./i18n";

const KEYS: Partial<Record<ErrorCode, TranslationKey>> = {
  "invalid-pin": "errorInvalidPin",
  "nickname-taken": "errorNicknameTaken",
  "nickname-invalid": "errorNicknameInvalid",
  "session-not-found": "errorSessionNotFound",
  "session-not-ready": "errorSessionNotReady",
  "session-closed": "errorSessionClosed",
  "pool-empty": "errorPoolEmpty",
  "out-of-range": "errorOutOfRange",
  "already-drawn": "errorAlreadyDrawn",
  "not-allowed": "errorNotAllowed",
  "ticket-limit": "claimRejectedLimit",
  "claiming-closed": "claimClosed",
  "no-unclaimed-tickets": "errorNoUnclaimedTickets",
};

export function errorTranslationKey(code: ErrorCode): TranslationKey {
  return KEYS[code] ?? "errorUnknown";
}
