/**
 * Pure model of how a Pod's CPU and memory requests and limits turn into a
 * QoS class, cgroup v2 values and oom_score_adj.
 *
 * Mirrors the Kubernetes code paths, not only the docs:
 * - API defaulting: a missing request takes the limit's value.
 * - QoS (pkg/apis/core/v1/helper/qos): every init and app container must
 *   have CPU and memory requests equal to non-zero limits for Guaranteed.
 * - Pod effective request/limit: max(sum of app containers, max of init).
 * - kubelet cm helpers: MilliCPUToShares, MilliCPUToQuota, ResourceConfigForPod.
 * - kubelet qos policy: GetContainerOOMScoreAdjust.
 * - runc / crun: cgroup v1 shares to v2 cpu.weight (new and legacy formulas).
 * Sidecar (restartable init) containers, Pod-level resources and Pod overhead
 * are out of scope.
 */
import { formatCpu, formatMemory, parseCpu, parseMemory } from "./quantity";

export const RESOURCES = ["cpu", "memory"] as const;
export type ResourceName = (typeof RESOURCES)[number];
export const RESOURCE_LABELS: Readonly<Record<ResourceName, string>> = {
  cpu: "CPU",
  memory: "메모리",
};

export type ContainerKind = "app" | "init";
export type QosClass = "Guaranteed" | "Burstable" | "BestEffort";
/** QoS shape of one resource in one container. */
export type ResourceShape = "guaranteed" | "burstable" | "besteffort";

export const MAX_CONTAINERS = 6;
export const CPU_PERIOD_US = 100_000;
export const MIN_SHARES = 2;
export const MAX_SHARES = 262_144;
const SHARES_PER_CPU = 1024;
const MIN_QUOTA_US = 1000;
export const GUARANTEED_OOM_SCORE_ADJ = -997;
export const BESTEFFORT_OOM_SCORE_ADJ = 1000;
/** Lowest Burstable value: 1000 + GUARANTEED_OOM_SCORE_ADJ in kubelet. */
export const BURSTABLE_MIN_OOM_SCORE_ADJ = 1000 + GUARANTEED_OOM_SCORE_ADJ;
const NAME_PATTERN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const MAX_NAME_LENGTH = 63;

/** What the user typed for one container. Empty string = not specified. */
export type ContainerSpec = {
  readonly name: string;
  readonly kind: ContainerKind;
  readonly cpuRequest: string;
  readonly cpuLimit: string;
  readonly memoryRequest: string;
  readonly memoryLimit: string;
};

export type PodSpec = {
  readonly containers: readonly ContainerSpec[];
  /** Node memory capacity, for the Burstable oom_score_adj formula. */
  readonly nodeMemory: string;
  /** priorityClassName: system-node-critical. */
  readonly nodeCritical: boolean;
};

/** Millicores for CPU, bytes for memory; null = not specified. */
export type Amounts = Readonly<Record<ResourceName, number | null>>;

export type ResolvedContainer = {
  readonly name: string;
  readonly kind: ContainerKind;
  /** After API defaulting (request <- limit). */
  readonly requests: Amounts;
  readonly limits: Amounts;
  /** Resources whose request was filled in from the limit. */
  readonly defaulted: readonly ResourceName[];
  readonly shapes: Readonly<Record<ResourceName, ResourceShape>>;
};

export type CgroupValues = {
  readonly cpuShares: number;
  readonly cpuWeight: number;
  readonly cpuWeightLegacy: number;
  /** `cpu.max` content: "<quota> <period>" or "max <period>". */
  readonly cpuMax: string;
  /** `memory.max` content: bytes or "max". */
  readonly memoryMax: string;
};

export type ContainerResult = CgroupValues & {
  readonly name: string;
  readonly kind: ContainerKind;
  readonly oomScoreAdj: number;
  readonly oomReason: string;
};

export type PodCgroup = CgroupValues & { readonly path: string };

export type PodAnalysis =
  | { readonly ok: false; readonly errors: readonly string[] }
  | {
      readonly ok: true;
      readonly qosClass: QosClass;
      readonly reasons: readonly string[];
      readonly containers: readonly ResolvedContainer[];
      readonly effectiveRequests: Amounts;
      /** null when some container has no limit for that resource. */
      readonly effectiveLimits: Amounts;
      readonly pod: PodCgroup;
      readonly containerResults: readonly ContainerResult[];
      readonly warnings: readonly string[];
    };

/** kubelet cm.MilliCPUToShares. */
export function milliCpuToShares(milliCpu: number): number {
  if (milliCpu === 0) return MIN_SHARES;
  const shares = Math.floor((milliCpu * SHARES_PER_CPU) / 1000);
  return Math.min(Math.max(shares, MIN_SHARES), MAX_SHARES);
}

/** kubelet cm.MilliCPUToQuota. 0 means no quota (cpu.max "max"). */
export function milliCpuToQuota(
  milliCpu: number,
  period = CPU_PERIOD_US
): number {
  if (milliCpu === 0) return 0;
  return Math.max(Math.floor((milliCpu * period) / 1000), MIN_QUOTA_US);
}

/** runc >= 1.3.2, crun >= 1.23: quadratic fit on log2(shares). */
export function sharesToWeight(shares: number): number {
  if (shares === 0) return 0;
  if (shares <= MIN_SHARES) return 1;
  if (shares >= MAX_SHARES) return 10_000;
  const l = Math.log2(shares);
  const exponent = (l * l + 125 * l) / 612 - 7 / 34;
  return Math.ceil(10 ** exponent);
}

/** Older runc / crun: linear 1 + (shares - 2) * 9999 / 262142. */
export function sharesToWeightLegacy(shares: number): number {
  if (shares === 0) return 0;
  return 1 + Math.floor(((shares - MIN_SHARES) * 9999) / (MAX_SHARES - 2));
}

/** kubelet qos.GetContainerOOMScoreAdjust for a Burstable container. */
export function burstableOomScoreAdj(
  memoryRequest: number,
  nodeMemory: number
): number {
  const adjust = 1000 - Math.floor((1000 * memoryRequest) / nodeMemory);
  if (adjust < BURSTABLE_MIN_OOM_SCORE_ADJ) return BURSTABLE_MIN_OOM_SCORE_ADJ;
  if (adjust === BESTEFFORT_OOM_SCORE_ADJ) return BESTEFFORT_OOM_SCORE_ADJ - 1;
  return adjust;
}

function shapeOf(request: number | null, limit: number | null): ResourceShape {
  if (request !== limit) return "burstable";
  return request === null ? "besteffort" : "guaranteed";
}

const PARSERS: Readonly<Record<ResourceName, typeof parseCpu>> = {
  cpu: parseCpu,
  memory: parseMemory,
};

const RAW_FIELDS: Readonly<
  Record<
    ResourceName,
    readonly ["cpuRequest" | "memoryRequest", "cpuLimit" | "memoryLimit"]
  >
> = {
  cpu: ["cpuRequest", "cpuLimit"],
  memory: ["memoryRequest", "memoryLimit"],
};

export function formatAmount(resource: ResourceName, value: number): string {
  return resource === "cpu" ? formatCpu(value) : formatMemory(value);
}

type ResourcePair = {
  readonly request: number | null;
  readonly limit: number | null;
  readonly errors: readonly string[];
};

function resolvePair(
  spec: ContainerSpec,
  resource: ResourceName
): ResourcePair {
  const [requestField, limitField] = RAW_FIELDS[resource];
  const label = `${spec.name.trim()} ${RESOURCE_LABELS[resource]}`;
  const parse = PARSERS[resource];
  const request = parse(spec[requestField]);
  const limit = parse(spec[limitField]);
  const parseErrors = [
    request.ok ? null : `${label} requests: ${request.error}`,
    limit.ok ? null : `${label} limits: ${limit.error}`,
  ].filter((error): error is string => error !== null);
  const requestValue = request.ok ? request.value : null;
  const limitValue = limit.ok ? limit.value : null;
  const tooLarge =
    requestValue !== null && limitValue !== null && requestValue > limitValue
      ? [
          `${label}: requests ${formatAmount(resource, requestValue)}가 limits ${formatAmount(resource, limitValue)}보다 큽니다. API 서버가 거부하는 값입니다.`,
        ]
      : [];
  return {
    request: requestValue,
    limit: limitValue,
    errors: [...parseErrors, ...tooLarge],
  };
}

/** Parses, applies API defaulting (request <- limit) and validates. */
export function resolveContainer(spec: ContainerSpec): {
  readonly container: ResolvedContainer;
  readonly errors: readonly string[];
} {
  const cpu = resolvePair(spec, "cpu");
  const memory = resolvePair(spec, "memory");
  const pairs: Readonly<Record<ResourceName, ResourcePair>> = { cpu, memory };
  const requests: Amounts = {
    cpu: cpu.request ?? cpu.limit,
    memory: memory.request ?? memory.limit,
  };
  const limits: Amounts = { cpu: cpu.limit, memory: memory.limit };
  const container: ResolvedContainer = {
    name: spec.name.trim(),
    kind: spec.kind,
    requests,
    limits,
    defaulted: RESOURCES.filter(
      r => pairs[r].request === null && pairs[r].limit !== null
    ),
    shapes: {
      cpu: shapeOf(requests.cpu, limits.cpu),
      memory: shapeOf(requests.memory, limits.memory),
    },
  };
  return { container, errors: [...cpu.errors, ...memory.errors] };
}

function nameErrors(specs: readonly ContainerSpec[]): string[] {
  const names = specs.map(spec => spec.name.trim());
  const invalid = names
    .filter(name => !NAME_PATTERN.test(name) || name.length > MAX_NAME_LENGTH)
    .map(
      name =>
        `컨테이너 이름 "${name}"은 소문자, 숫자, 하이픈으로 된 63자 이하여야 합니다.`
    );
  const duplicated = [
    ...new Set(names.filter((name, index) => names.indexOf(name) !== index)),
  ].map(name => `컨테이너 이름 "${name}"이 중복됩니다.`);
  const noApp = specs.some(spec => spec.kind === "app")
    ? []
    : ["앱 컨테이너가 하나 이상 있어야 합니다."];
  const tooMany =
    specs.length > MAX_CONTAINERS
      ? [`컨테이너는 ${MAX_CONTAINERS}개까지 넣을 수 있습니다.`]
      : [];
  return [...invalid, ...duplicated, ...noApp, ...tooMany];
}

/** Same aggregation as ComputePodQOS: any mismatch makes the Pod Burstable. */
export function classify(containers: readonly ResolvedContainer[]): QosClass {
  const shapes = containers.flatMap(c => RESOURCES.map(r => c.shapes[r]));
  if (shapes.every(shape => shape === "besteffort")) return "BestEffort";
  if (shapes.every(shape => shape === "guaranteed")) return "Guaranteed";
  return "Burstable";
}

function kindLabel(container: ResolvedContainer): string {
  return container.kind === "init" ? `${container.name}(init)` : container.name;
}

function shapeReason(
  container: ResolvedContainer,
  resource: ResourceName
): string | null {
  const shape = container.shapes[resource];
  if (shape === "guaranteed") return null;
  const who = `${kindLabel(container)} ${RESOURCE_LABELS[resource]}`;
  if (shape === "besteffort") return `${who}: requests와 limits가 모두 없음`;
  const request = container.requests[resource];
  const limit = container.limits[resource];
  if (limit === null && request !== null) {
    return `${who}: requests ${formatAmount(resource, request)}만 있고 limits 없음`;
  }
  return `${who}: requests ${formatAmount(resource, request ?? 0)} ≠ limits ${formatAmount(resource, limit ?? 0)}`;
}

function defaultingNotes(containers: readonly ResolvedContainer[]): string[] {
  return containers.flatMap(container =>
    container.defaulted.map(
      resource =>
        `${kindLabel(container)} ${RESOURCE_LABELS[resource]} requests가 비어 있어 API 서버가 limits와 같은 값으로 채웁니다.`
    )
  );
}

/** Which rule decided the class, in the order the reader checks them. */
export function explain(
  qosClass: QosClass,
  containers: readonly ResolvedContainer[]
): string[] {
  const notes = defaultingNotes(containers);
  if (qosClass === "BestEffort") {
    return [
      "BestEffort: init을 포함한 어느 컨테이너에도 CPU·메모리 requests와 limits가 없습니다.",
    ];
  }
  if (qosClass === "Guaranteed") {
    return [
      "Guaranteed: init을 포함한 모든 컨테이너가 CPU와 메모리 모두 requests = limits입니다.",
      ...notes,
    ];
  }
  const broken = containers.flatMap(container =>
    RESOURCES.map(resource => shapeReason(container, resource)).filter(
      (reason): reason is string => reason !== null
    )
  );
  return [
    "Burstable: 값이 하나 이상 있어 BestEffort가 아니고, 다음 항목이 Guaranteed 조건(모든 컨테이너, CPU·메모리 모두 requests = limits)을 깨뜨립니다.",
    ...broken,
    ...notes,
  ];
}

/** max(sum of app containers, max of init containers), per resource. */
function effectiveAmount(
  containers: readonly ResolvedContainer[],
  pick: (container: ResolvedContainer) => number | null
): number | null {
  const sum = containers
    .filter(c => c.kind === "app")
    .reduce((total, c) => total + (pick(c) ?? 0), 0);
  const initMax = containers
    .filter(c => c.kind === "init")
    .reduce((max, c) => Math.max(max, pick(c) ?? 0), 0);
  const value = Math.max(sum, initMax);
  return value === 0 ? null : value;
}

function effectiveLimit(
  containers: readonly ResolvedContainer[],
  resource: ResourceName
): number | null {
  if (containers.some(c => c.limits[resource] === null)) return null;
  return effectiveAmount(containers, c => c.limits[resource]);
}

function cgroupValues(
  milliCpuRequest: number,
  milliCpuLimit: number | null,
  memoryLimit: number | null
): CgroupValues {
  const cpuShares = milliCpuToShares(milliCpuRequest);
  const quota = milliCpuLimit === null ? 0 : milliCpuToQuota(milliCpuLimit);
  return {
    cpuShares,
    cpuWeight: sharesToWeight(cpuShares),
    cpuWeightLegacy: sharesToWeightLegacy(cpuShares),
    cpuMax: `${quota === 0 ? "max" : quota} ${CPU_PERIOD_US}`,
    memoryMax: memoryLimit === null ? "max" : String(memoryLimit),
  };
}

const POD_PATHS: Readonly<Record<QosClass, string>> = {
  Guaranteed: "kubepods.slice/kubepods-pod<uid>.slice",
  Burstable:
    "kubepods.slice/kubepods-burstable.slice/kubepods-burstable-pod<uid>.slice",
  BestEffort:
    "kubepods.slice/kubepods-besteffort.slice/kubepods-besteffort-pod<uid>.slice",
};

/** ResourceConfigForPod: BestEffort gets minimum shares and no limits. */
function podCgroup(
  qosClass: QosClass,
  requests: Amounts,
  limits: Amounts
): PodCgroup {
  const values =
    qosClass === "BestEffort"
      ? cgroupValues(0, null, null)
      : cgroupValues(requests.cpu ?? 0, limits.cpu, limits.memory);
  return { path: POD_PATHS[qosClass], ...values };
}

function oomFor(
  qosClass: QosClass,
  container: ResolvedContainer,
  nodeMemory: number,
  nodeCritical: boolean
): Pick<ContainerResult, "oomScoreAdj" | "oomReason"> {
  if (nodeCritical) {
    return {
      oomScoreAdj: GUARANTEED_OOM_SCORE_ADJ,
      oomReason: "system-node-critical Pod는 클래스와 무관하게 -997",
    };
  }
  if (qosClass === "Guaranteed") {
    return { oomScoreAdj: GUARANTEED_OOM_SCORE_ADJ, oomReason: "Guaranteed" };
  }
  if (qosClass === "BestEffort") {
    return { oomScoreAdj: BESTEFFORT_OOM_SCORE_ADJ, oomReason: "BestEffort" };
  }
  const request = container.requests.memory ?? 0;
  const raw = 1000 - Math.floor((1000 * request) / nodeMemory);
  const oomScoreAdj = burstableOomScoreAdj(request, nodeMemory);
  const formula = `1000 - ⌊1000 × ${request === 0 ? "0" : formatMemory(request)} / ${formatMemory(nodeMemory)}⌋ = ${raw}`;
  const clamp =
    oomScoreAdj === raw
      ? ""
      : oomScoreAdj === BURSTABLE_MIN_OOM_SCORE_ADJ
        ? `, 하한 ${BURSTABLE_MIN_OOM_SCORE_ADJ}로 올림`
        : ", BestEffort보다 낮게 999로 내림";
  return { oomScoreAdj, oomReason: `${formula}${clamp}` };
}

function podWarnings(requests: Amounts, nodeMemory: number): string[] {
  if ((requests.memory ?? 0) <= nodeMemory) return [];
  return [
    `Pod 메모리 requests ${formatMemory(requests.memory ?? 0)}가 노드 메모리보다 커서 이 노드에는 스케줄되지 않습니다.`,
  ];
}

function nodeMemoryOf(raw: string): {
  readonly value: number | null;
  readonly errors: readonly string[];
} {
  const node = parseMemory(raw);
  if (!node.ok) return { value: null, errors: [`노드 메모리: ${node.error}`] };
  if (node.value === null) {
    return { value: null, errors: ["노드 메모리를 입력하세요."] };
  }
  return { value: node.value, errors: [] };
}

export function analyzePod(spec: PodSpec): PodAnalysis {
  const resolved = spec.containers.map(resolveContainer);
  const node = nodeMemoryOf(spec.nodeMemory);
  const errors = [
    ...nameErrors(spec.containers),
    ...resolved.flatMap(r => r.errors),
    ...node.errors,
  ];
  if (errors.length > 0 || node.value === null) return { ok: false, errors };
  const nodeMemory = node.value;
  const containers = resolved.map(r => r.container);
  const qosClass = classify(containers);
  const effectiveRequests: Amounts = {
    cpu: effectiveAmount(containers, c => c.requests.cpu),
    memory: effectiveAmount(containers, c => c.requests.memory),
  };
  const effectiveLimits: Amounts = {
    cpu: effectiveLimit(containers, "cpu"),
    memory: effectiveLimit(containers, "memory"),
  };
  const containerResults = containers.map(container => ({
    name: container.name,
    kind: container.kind,
    ...cgroupValues(
      container.requests.cpu ?? 0,
      container.limits.cpu,
      container.limits.memory
    ),
    ...oomFor(qosClass, container, nodeMemory, spec.nodeCritical),
  }));
  return {
    ok: true,
    qosClass,
    reasons: explain(qosClass, containers),
    containers,
    effectiveRequests,
    effectiveLimits,
    pod: podCgroup(qosClass, effectiveRequests, effectiveLimits),
    containerResults,
    warnings: podWarnings(effectiveRequests, nodeMemory),
  };
}
