"use client";

import { useEffect, useRef, useState } from "react";

const SRC = "/sounds/drumroll.wav";
const VOLUME = 0.6;

export function useDrawSound(active: boolean) {
  const [soundOn, setSoundOn] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!active || !soundOn) return;
    const audio = audioRef.current;
    if (!audio) return;

    void audio.play().catch(() => {});

    return () => {
      audio.pause();
      audio.currentTime = 0;
    };
  }, [active, soundOn]);

  function toggleSound() {
    if (soundOn) {
      setSoundOn(false);
      return;
    }

    if (!audioRef.current) {
      const audio = new Audio(SRC);
      audio.loop = true;
      audio.volume = VOLUME;
      audioRef.current = audio;
    }
    if (active) void audioRef.current.play().catch(() => {});
    setSoundOn(true);
  }

  return { soundOn, toggleSound };
}
