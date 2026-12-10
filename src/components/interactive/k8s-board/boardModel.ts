/**
 * Data model of the shared Kubernetes cluster board.
 *
 * A scenario engine is a pure function that returns a `BoardScenario`: the
 * list of cluster snapshots, one per step. `ClusterBoard` only draws them, so
 * a new post needs a new engine, not a new renderer.
 */

/** CPU in millicores, memory in MiB. */
export type Resources = { readonly cpu: number; readonly memory: number };

export const POD_STATUSES = [
  "Pending",
  "ContainerCreating",
  "Running",
  "Ready",
  "Terminating",
  "CrashLoopBackOff",
] as const;
/** `Running` means running but not Ready; `Ready` means Running and Ready. */
export type PodStatus = (typeof POD_STATUSES)[number];

/** Color slot of a pod card, e.g. old and new ReplicaSet. */
export type PodTone = "primary" | "secondary" | "neutral";

export type BoardPod = {
  /** Stable across snapshots; used for the move animation. */
  readonly id: string;
  readonly name: string;
  /** Short badge such as "v1". */
  readonly version?: string;
  readonly tone: PodTone;
  readonly status: PodStatus;
  readonly requests: Resources;
  /** One extra line such as "CPU 200%" or "429". */
  readonly note?: string;
  /** Set by `buildScenario` when the pod is new or changed in this step. */
  readonly changed?: boolean;
};

export type VerdictTone = "pass" | "fail" | "chosen" | "info";

export type NodeVerdict = { readonly tone: VerdictTone; readonly text: string };

export type BoardNode = {
  readonly name: string;
  readonly allocatable: Resources;
  readonly pods: readonly BoardPod[];
  /** Requests of pods that are not drawn as cards (e.g. "existing Pods"). */
  readonly reserved?: Resources;
  /** Actual usage, drawn next to the requests bar when given. */
  readonly usage?: Resources;
  /** Short chips such as "cordon" or a taint. */
  readonly tags?: readonly string[];
  readonly verdict?: NodeVerdict;
};

export type EventTone = "info" | "ok" | "warn" | "error";

export type BoardEvent = {
  /** Component that reports the event, e.g. "scheduler". */
  readonly source: string;
  readonly text: string;
  readonly tone: EventTone;
};

export type FactTone = "normal" | "ok" | "warn" | "error";

export type BoardFact = {
  readonly label: string;
  readonly value: string;
  readonly tone?: FactTone;
};

export type BoardSnapshot = {
  /** Short step label such as "t3" or "15s". */
  readonly label: string;
  /** One sentence that says what happened in this step. */
  readonly summary: string;
  readonly nodes: readonly BoardNode[];
  /** Pods that have no node yet. */
  readonly queue: readonly BoardPod[];
  readonly facts: readonly BoardFact[];
  readonly events: readonly BoardEvent[];
};

/** `snapshots[0]` is the initial state; every later entry is one step. */
export type BoardScenario = { readonly snapshots: readonly BoardSnapshot[] };

/** A pod together with the node it is bound to (`null` = not scheduled). */
export type PlacedPod = BoardPod & { readonly nodeName: string | null };

/** A node without its pods; pods are attached from `PlacedPod.nodeName`. */
export type NodeSpec = Omit<BoardNode, "pods">;

export type Frame = {
  readonly label: string;
  readonly summary: string;
  readonly nodes: readonly NodeSpec[];
  readonly pods: readonly PlacedPod[];
  readonly facts?: readonly BoardFact[];
  readonly events?: readonly BoardEvent[];
};

export const ZERO_RESOURCES: Resources = { cpu: 0, memory: 0 };

export function addResources(a: Resources, b: Resources): Resources {
  return { cpu: a.cpu + b.cpu, memory: a.memory + b.memory };
}

export function sumResources(items: readonly Resources[]): Resources {
  return items.reduce(addResources, ZERO_RESOURCES);
}

/**
 * Requests the scheduler counts on a node: drawn pods (Terminating included,
 * they still hold their requests) plus `reserved`.
 */
export function allocatedOn(node: BoardNode): Resources {
  return addResources(
    node.reserved ?? ZERO_RESOURCES,
    sumResources(node.pods.map(pod => pod.requests))
  );
}

/** Requests of the placed pods on `node`, plus its `reserved`. */
export function requestedOn(
  node: NodeSpec,
  pods: readonly PlacedPod[]
): Resources {
  return addResources(
    node.reserved ?? ZERO_RESOURCES,
    sumResources(
      pods.filter(pod => pod.nodeName === node.name).map(pod => pod.requests)
    )
  );
}

export function formatCpu(millicores: number): string {
  return `${millicores}m`;
}

const MIB_PER_GIB = 1024;

export function formatMemory(mebibytes: number): string {
  if (mebibytes >= MIB_PER_GIB && mebibytes % MIB_PER_GIB === 0) {
    return `${mebibytes / MIB_PER_GIB}Gi`;
  }
  return `${mebibytes}Mi`;
}

export function formatRequests(requests: Resources): string {
  return `${formatCpu(requests.cpu)} / ${formatMemory(requests.memory)}`;
}

export function percentOf(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 100);
}

function stripNodeName(pod: PlacedPod): BoardPod {
  const { nodeName: _nodeName, ...rest } = pod;
  return rest;
}

/** Groups `frame.pods` under their nodes. */
export function toSnapshot(frame: Frame): BoardSnapshot {
  return {
    label: frame.label,
    summary: frame.summary,
    nodes: frame.nodes.map(node => ({
      ...node,
      pods: frame.pods
        .filter(pod => pod.nodeName === node.name)
        .map(stripNodeName),
    })),
    queue: frame.pods.filter(pod => pod.nodeName === null).map(stripNodeName),
    facts: frame.facts ?? [],
    events: frame.events ?? [],
  };
}

function podKey(pod: PlacedPod): string {
  return `${pod.nodeName ?? "-"}|${pod.status}|${pod.note ?? ""}`;
}

/**
 * Turns frames into a scenario and marks pods that are new or whose node,
 * status or note changed since the previous frame.
 */
export function buildScenario(frames: readonly Frame[]): BoardScenario {
  const snapshots = frames.map((frame, index) => {
    if (index === 0) return toSnapshot(frame);
    const before = new Map(
      frames[index - 1].pods.map(pod => [pod.id, podKey(pod)] as const)
    );
    const pods = frame.pods.map(pod =>
      before.get(pod.id) === podKey(pod) ? pod : { ...pod, changed: true }
    );
    return toSnapshot({ ...frame, pods });
  });
  return { snapshots };
}

const SUFFIX_ALPHABET = "bcdfghjklmnpqrstvwxz2456789";
const SUFFIX_LENGTH = 5;
const SUFFIX_MULTIPLIER = 2654435761;

/**
 * Deterministic five-character suffix that looks like the random suffix of a
 * generated pod name.
 */
export function podSuffix(seed: number): string {
  let value = Math.imul(seed + 1, SUFFIX_MULTIPLIER) >>> 0;
  let suffix = "";
  for (let index = 0; index < SUFFIX_LENGTH; index++) {
    suffix += SUFFIX_ALPHABET[value % SUFFIX_ALPHABET.length];
    value = Math.floor(value / SUFFIX_ALPHABET.length);
  }
  return suffix;
}
