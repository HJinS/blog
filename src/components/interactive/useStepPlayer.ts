import { useEffect, useState } from "preact/hooks";

const PLAY_INTERVAL_MS = 1000;

export type StepPlayer = {
  /** 0 = before the first access, `total` = after the last one. */
  readonly position: number;
  readonly playing: boolean;
  readonly goTo: (position: number) => void;
  readonly togglePlay: () => void;
  readonly reset: () => void;
};

/**
 * Step position over `total` steps with auto play. Manual navigation stops
 * playback; playing from the end starts over.
 */
export function useStepPlayer(
  total: number,
  intervalMs: number = PLAY_INTERVAL_MS
): StepPlayer {
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    if (position >= total) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(
      () => setPosition(current => Math.min(total, current + 1)),
      intervalMs
    );
    return () => window.clearTimeout(timer);
  }, [playing, position, total, intervalMs]);

  const goTo = (next: number) => {
    setPlaying(false);
    setPosition(Math.min(total, Math.max(0, next)));
  };

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (position >= total) setPosition(0);
    setPlaying(true);
  };

  const reset = () => {
    setPlaying(false);
    setPosition(0);
  };

  return { position, playing, goTo, togglePlay, reset };
}
