"use client";

import { useSyncExternalStore } from "react";
import {
  readHostSession,
  readPlayerSession,
  subscribeSessionStorage,
  type HostSession,
  type PlayerSession,
} from "./session-storage";

export function useStoredHostSession(credential: string): HostSession | null {
  return useSyncExternalStore(
    subscribeSessionStorage,
    () => (credential ? readHostSession(credential) : null),
    () => null,
  );
}

export function useStoredPlayerSession(
  pin: string | null,
): PlayerSession | null {
  return useSyncExternalStore(
    subscribeSessionStorage,
    () => (pin ? readPlayerSession(pin) : null),
    () => null,
  );
}
