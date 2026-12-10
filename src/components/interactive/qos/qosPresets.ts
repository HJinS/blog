/** Examples from requests-limits-qos-cgroup.mdx, as calculator presets. */
import type { ContainerSpec, PodSpec } from "./qosModel";

export type QosPreset = {
  readonly id: string;
  readonly label: string;
  readonly spec: PodSpec;
};

export const DEFAULT_NODE_MEMORY = "8Gi";

const EMPTY = {
  cpuRequest: "",
  cpuLimit: "",
  memoryRequest: "",
  memoryLimit: "",
} as const;

function app(name: string, values: Partial<ContainerSpec>): ContainerSpec {
  return { ...EMPTY, name, kind: "app", ...values };
}

function pod(...containers: ContainerSpec[]): PodSpec {
  return { containers, nodeMemory: DEFAULT_NODE_MEMORY, nodeCritical: false };
}

export const QOS_PRESETS: readonly QosPreset[] = [
  {
    id: "article",
    label: "글의 예시 (1절)",
    spec: pod(
      app("app", {
        cpuRequest: "250m",
        cpuLimit: "500m",
        memoryRequest: "64Mi",
        memoryLimit: "128Mi",
      })
    ),
  },
  {
    id: "guaranteed",
    label: "requests = limits",
    spec: pod(
      app("app", {
        cpuRequest: "500m",
        cpuLimit: "500m",
        memoryRequest: "128Mi",
        memoryLimit: "128Mi",
      })
    ),
  },
  {
    id: "limits-only",
    label: "limits만 지정",
    spec: pod(app("app", { cpuLimit: "500m", memoryLimit: "128Mi" })),
  },
  {
    id: "no-cpu-limit",
    label: "CPU limit 없음 (8절)",
    spec: pod(
      app("app", {
        cpuRequest: "250m",
        memoryRequest: "128Mi",
        memoryLimit: "128Mi",
      })
    ),
  },
  {
    id: "partial",
    label: "init만 값 없음",
    spec: pod(
      app("app", {
        cpuRequest: "500m",
        cpuLimit: "500m",
        memoryRequest: "128Mi",
        memoryLimit: "128Mi",
      }),
      { ...EMPTY, name: "migrate", kind: "init" }
    ),
  },
  {
    id: "besteffort",
    label: "아무것도 없음",
    spec: pod(app("app", {})),
  },
];

export const DEFAULT_PRESET = QOS_PRESETS[0];

/** Blank container appended by the "add" button. */
export function blankContainer(index: number): ContainerSpec {
  return { ...EMPTY, name: `c${index}`, kind: "app" };
}
