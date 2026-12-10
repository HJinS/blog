/**
 * Load profiles for the HPA board, one entry per 15 s sync of the HPA
 * controller. Each preset follows an example of the HPA post.
 */

/** `perPod`: every Ready pod burns this much of its request (a CPU burner).
 * `total`: this many millicores are spread evenly over the Ready pods. */
export type LoadPoint =
  | { readonly kind: "perPod"; readonly percent: number }
  | { readonly kind: "total"; readonly millicores: number };

export type HpaPresetId = "lab" | "ratio" | "tolerance" | "stabilize";

export type HpaSettings = {
  readonly targetUtilization: number;
  readonly tolerancePercent: number;
  readonly scaleDownWindowSeconds: number;
  readonly minReplicas: number;
  readonly maxReplicas: number;
};

export type HpaPreset = {
  readonly id: HpaPresetId;
  readonly label: string;
  readonly deployment: string;
  readonly initialReplicas: number;
  readonly cpuRequest: number;
  /** CPU limit as a percent of the request; usage cannot go above it. */
  readonly limitPercent?: number;
  readonly loads: readonly LoadPoint[];
  readonly settings: HpaSettings;
};

const repeat = (point: LoadPoint, times: number): LoadPoint[] =>
  Array.from({ length: times }, () => point);

const perPod = (percent: number): LoadPoint => ({ kind: "perPod", percent });
const total = (millicores: number): LoadPoint => ({
  kind: "total",
  millicores,
});

const DEFAULT_SETTINGS: HpaSettings = {
  targetUtilization: 50,
  tolerancePercent: 10,
  scaleDownWindowSeconds: 300,
  minReplicas: 1,
  maxReplicas: 10,
};

export const HPA_PRESETS: readonly HpaPreset[] = [
  {
    id: "lab",
    label: "5, 6절 실습: 200% 부하 후 종료",
    deployment: "burn",
    initialReplicas: 1,
    cpuRequest: 100,
    limitPercent: 200,
    loads: [...repeat(perPod(200), 6), ...repeat(perPod(0), 6)],
    settings: {
      ...DEFAULT_SETTINGS,
      maxReplicas: 8,
      scaleDownWindowSeconds: 60,
    },
  },
  {
    id: "ratio",
    label: "3절 예시: 4개, 평균 90%",
    deployment: "web",
    initialReplicas: 4,
    cpuRequest: 100,
    loads: repeat(total(360), 5),
    settings: DEFAULT_SETTINGS,
  },
  {
    id: "tolerance",
    label: "4절 tolerance: 비율 1.04와 1.2",
    deployment: "web",
    initialReplicas: 4,
    cpuRequest: 100,
    loads: [...repeat(total(210), 3), ...repeat(total(240), 4)],
    settings: DEFAULT_SETTINGS,
  },
  {
    id: "stabilize",
    label: "6절 안정화 윈도우: 추천 10, 8, 6, 9, 5, 4",
    deployment: "web",
    initialReplicas: 10,
    cpuRequest: 100,
    loads: [
      ...repeat(total(500), 2),
      total(400),
      total(300),
      total(425),
      total(250),
      ...repeat(total(200), 22),
    ],
    settings: DEFAULT_SETTINGS,
  },
];

export const DEFAULT_HPA_PRESET = HPA_PRESETS[0];

export function findHpaPreset(id: string | undefined): HpaPreset {
  return HPA_PRESETS.find(preset => preset.id === id) ?? DEFAULT_HPA_PRESET;
}
