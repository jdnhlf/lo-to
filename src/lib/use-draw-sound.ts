"use client";

import { useEffect, useRef, useState } from "react";

const HIT_SECONDS = 0.055;
const SCHEDULE_AHEAD_SECONDS = 0.2;
const SCHEDULE_EVERY_MS = 80;

export function useDrawSound(active: boolean) {
  const [soundOn, setSoundOn] = useState(false);
  const [running, setRunning] = useState(false);
  const contextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    return () => {
      const audio = contextRef.current;
      contextRef.current = null;
      if (audio) void audio.close();
    };
  }, []);

  useEffect(() => {
    const audio = contextRef.current;
    if (!active || !soundOn || !running || !audio) return;
    return startRoll(audio);
  }, [active, soundOn, running]);

  function ensureContext(): AudioContext | null {
    if (contextRef.current) return contextRef.current;
    if (typeof window === "undefined" || !window.AudioContext) return null;
    const audio = new window.AudioContext();
    contextRef.current = audio;
    audio.addEventListener("statechange", () => {
      setRunning(audio.state === "running");
    });
    setRunning(audio.state === "running");
    return audio;
  }

  function toggleSound() {
    if (soundOn) {
      setSoundOn(false);
      return;
    }
    const audio = ensureContext();
    if (!audio) return;
    void audio.resume().catch(() => {});
    setSoundOn(true);
  }

  return { soundOn, toggleSound };
}

function startRoll(context: AudioContext) {
  const output = context.createGain();
  const start = context.currentTime;
  output.gain.setValueAtTime(0, start);
  output.gain.linearRampToValueAtTime(0.5, start + 0.2);
  output.connect(context.destination);

  const noise = createNoise(context);
  let nextHit = start;
  let hit = 0;

  const schedule = () => {
    const horizon = context.currentTime + SCHEDULE_AHEAD_SECONDS;
    while (nextHit < horizon) {
      playHit(context, output, noise, nextHit, hit);
      nextHit += HIT_SECONDS * (0.85 + Math.random() * 0.3);
      hit += 1;
    }
  };

  schedule();
  const timer = setInterval(schedule, SCHEDULE_EVERY_MS);

  return () => {
    clearInterval(timer);
    if (context.state === "closed") return;
    const stop = context.currentTime;
    output.gain.cancelScheduledValues(stop);
    output.gain.setValueAtTime(output.gain.value, stop);
    output.gain.linearRampToValueAtTime(0, stop + 0.15);
    setTimeout(() => output.disconnect(), 250);
  };
}

function playHit(
  context: AudioContext,
  output: GainNode,
  noise: AudioBuffer,
  at: number,
  index: number,
) {
  const source = context.createBufferSource();
  source.buffer = noise;

  const filter = context.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 1400 + Math.random() * 1400;
  filter.Q.value = 0.7;

  const gain = context.createGain();
  gain.gain.setValueAtTime(0.14 + Math.random() * 0.08, at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);

  source.connect(filter).connect(gain).connect(output);
  source.start(at);
  source.stop(at + 0.08);

  if (index % 4 !== 0) return;

  const thump = context.createOscillator();
  thump.type = "sine";
  thump.frequency.setValueAtTime(120, at);
  thump.frequency.exponentialRampToValueAtTime(55, at + 0.12);

  const thumpGain = context.createGain();
  thumpGain.gain.setValueAtTime(0.22, at);
  thumpGain.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);

  thump.connect(thumpGain).connect(output);
  thump.start(at);
  thump.stop(at + 0.15);
}

function createNoise(context: AudioContext): AudioBuffer {
  const length = Math.ceil(context.sampleRate * 0.08);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < length; index += 1) {
    data[index] = Math.random() * 2 - 1;
  }
  return buffer;
}
