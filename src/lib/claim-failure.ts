import type { TranslationKey, TranslationParams } from "@/lib/i18n";
import type { ClaimRejectedMessage } from "../../shared/protocol";

export type ClaimFailure = {
  reason: ClaimRejectedMessage["reason"];
  ownerNickname: string | null;
};

export function claimFailureHref(pin: string, failure: ClaimFailure): string {
  const params = new URLSearchParams({ pin, claimError: failure.reason });
  if (failure.ownerNickname !== null) {
    params.set("owner", failure.ownerNickname);
  }
  return `/j?${params.toString()}`;
}

export function readClaimFailure(
  params: Pick<URLSearchParams, "get">,
): ClaimFailure | null {
  const reason = params.get("claimError");
  if (!isReason(reason)) return null;
  return { reason, ownerNickname: params.get("owner") };
}

export function claimFailureMessage(
  failure: ClaimFailure,
  t: (key: TranslationKey, params?: TranslationParams) => string,
): string {
  if (failure.reason === "claimed") {
    return t("claimClaimedBy", { nickname: failure.ownerNickname ?? "?" });
  }
  if (failure.reason === "revoked") return t("claimRevoked");
  if (failure.reason === "limit") return t("claimRejectedLimit");
  if (failure.reason === "closed") return t("claimClosed");
  return t("claimNotFound");
}

function isReason(value: string | null): value is ClaimFailure["reason"] {
  return (
    value === "claimed" ||
    value === "revoked" ||
    value === "limit" ||
    value === "closed" ||
    value === "not-found"
  );
}
