import { useSyncExternalStore } from "react";

const subscribeToOrigin = () => () => {};

export function useOrigin(): string {
  return useSyncExternalStore(
    subscribeToOrigin,
    () => window.location.origin,
    () => "",
  );
}
