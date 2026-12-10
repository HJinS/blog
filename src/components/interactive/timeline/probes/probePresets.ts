import type { ProbeSettings, ProbeSpec } from "./probeSimulation";

/** Kubernetes defaults for a probe that is defined. */
export const DEFAULT_PROBE: ProbeSpec = {
  enabled: true,
  initialDelaySeconds: 0,
  periodSeconds: 10,
  timeoutSeconds: 1,
  successThreshold: 1,
  failureThreshold: 3,
};

const OFF: ProbeSpec = { ...DEFAULT_PROBE, enabled: false };

function probe(overrides: Partial<ProbeSpec>): ProbeSpec {
  return { ...DEFAULT_PROBE, ...overrides };
}

export type ProbePresetId =
  | "lab"
  | "no-startup"
  | "initial-delay"
  | "recommended"
  | "slow";

export type ProbePreset = {
  readonly id: ProbePresetId;
  readonly label: string;
  readonly settings: ProbeSettings;
};

const NO_FAULT = {
  fault: "none",
  faultStartSeconds: 60,
  faultDurationSeconds: 30,
  ignoresSigterm: false,
} as const;

export const PROBE_PRESETS: readonly ProbePreset[] = [
  {
    id: "lab",
    label: "3절 실습 + 60초에 데드락",
    settings: {
      ...NO_FAULT,
      startup: probe({ periodSeconds: 2, failureThreshold: 30 }),
      liveness: probe({ periodSeconds: 3, failureThreshold: 2 }),
      readiness: probe({ periodSeconds: 3, failureThreshold: 1 }),
      bootSeconds: 20,
      fault: "deadlock",
      faultStartSeconds: 60,
      durationSeconds: 120,
    },
  },
  {
    id: "no-startup",
    label: "4절 startup 없이 짧은 liveness",
    settings: {
      ...NO_FAULT,
      startup: OFF,
      liveness: probe({ periodSeconds: 2, failureThreshold: 2 }),
      readiness: probe({ periodSeconds: 3, failureThreshold: 1 }),
      bootSeconds: 20,
      durationSeconds: 180,
    },
  },
  {
    id: "initial-delay",
    label: "3절 기동 60초 + initialDelay 5",
    settings: {
      ...NO_FAULT,
      startup: OFF,
      liveness: probe({ initialDelaySeconds: 5 }),
      readiness: OFF,
      bootSeconds: 60,
      durationSeconds: 180,
    },
  },
  {
    id: "recommended",
    label: "7절 권장 설정 + 의존 서비스 장애",
    settings: {
      ...NO_FAULT,
      startup: probe({ periodSeconds: 2, failureThreshold: 30 }),
      liveness: probe({}),
      readiness: probe({ periodSeconds: 5, failureThreshold: 1 }),
      bootSeconds: 30,
      fault: "ready-fail",
      faultStartSeconds: 70,
      faultDurationSeconds: 30,
      durationSeconds: 150,
    },
  },
  {
    id: "slow",
    label: "7절 timeout 1초 + 느린 응답",
    settings: {
      ...NO_FAULT,
      startup: OFF,
      liveness: probe({}),
      readiness: probe({ periodSeconds: 5, failureThreshold: 1 }),
      bootSeconds: 10,
      fault: "slow",
      faultStartSeconds: 30,
      faultDurationSeconds: 60,
      durationSeconds: 120,
    },
  },
];

export function findProbePreset(id: ProbePresetId): ProbePreset {
  return PROBE_PRESETS.find(preset => preset.id === id) ?? PROBE_PRESETS[0];
}
