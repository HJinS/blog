import type { Algorithm, CwndSettings } from "./cwndTypes";

export type CwndPresetId = "article" | "tahoe" | "cubic" | "bbr";

export type CwndPreset = {
  readonly id: CwndPresetId;
  readonly label: string;
  readonly settings: CwndSettings;
  /** Algorithm drawn as a second, dashed line; null for none. */
  readonly compare: Algorithm | null;
};

/**
 * The example of section 4 of the post: IW 4, ssthresh 32, three dup ACKs
 * once cwnd reaches 48, then a timeout the next time it reaches 48. With
 * the real +1 per RTT the first 48 comes at round 19 and the second at 44.
 */
const ARTICLE: CwndSettings = {
  algorithm: "reno",
  initialCwnd: 4,
  initialSsthresh: 32,
  rounds: 60,
  losses: [
    { round: 19, kind: "dupack" },
    { round: 44, kind: "timeout" },
  ],
  rttMs: 200,
  bdp: 40,
};

const CUBIC_RACE: CwndSettings = {
  algorithm: "cubic",
  initialCwnd: 10,
  initialSsthresh: 128,
  rounds: 60,
  losses: [
    { round: 3, kind: "dupack" },
    { round: 35, kind: "dupack" },
  ],
  rttMs: 200,
  bdp: 40,
};

export const CWND_PRESETS: readonly CwndPreset[] = [
  {
    id: "article",
    label: "글 4절 예시 (Reno)",
    settings: ARTICLE,
    compare: null,
  },
  {
    id: "tahoe",
    label: "같은 손실, Tahoe와 Reno",
    settings: { ...ARTICLE, algorithm: "tahoe" },
    compare: "reno",
  },
  {
    id: "cubic",
    label: "CUBIC과 Reno",
    settings: CUBIC_RACE,
    compare: "reno",
  },
  {
    id: "bbr",
    label: "BBR 개념과 CUBIC",
    settings: { ...CUBIC_RACE, algorithm: "bbr" },
    compare: "cubic",
  },
];

export function findCwndPreset(id: CwndPresetId | undefined): CwndPreset {
  return CWND_PRESETS.find(preset => preset.id === id) ?? CWND_PRESETS[0];
}
