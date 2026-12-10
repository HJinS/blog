import {
  buildScenario,
  formatCpu,
  type BoardEvent,
  type BoardFact,
  type BoardScenario,
  type Frame,
  type NodeVerdict,
  type PlacedPod,
  type Resources,
} from "../boardModel";
import {
  CONTROL_PLANE_TAINT_KEY,
  formatTaint,
  schedulePod,
  schedulingNodes,
  type ClusterNode,
  type NodeEvaluation,
  type SchedulingDecision,
  type SchedulingPod,
  type ScoringStrategy,
} from "../scheduling";

/**
 * One scheduling cycle per pod: Filter, Score, then Reserve, Permit and Bind.
 * Pods in the queue are scheduled one at a time, and each one sees the
 * requests the previous ones reserved (the assumed state in the cache).
 */

export type SchedulerPresetId = "article" | "lab" | "greedy";

export type SchedulerInput = {
  readonly preset: SchedulerPresetId;
  readonly strategy: ScoringStrategy;
  /** CPU request of the pod in the "article" preset, in millicores. */
  readonly cpuRequest: number;
  /** Adds a toleration for the control-plane taint to every pod. */
  readonly tolerateControlPlane: boolean;
};

type QueuedPod = {
  readonly name: string;
  readonly requests: Resources;
};

type Preset = {
  readonly namespace: string;
  readonly nodes: readonly ClusterNode[];
  readonly pods: readonly QueuedPod[];
};

export type SchedulerResult = {
  readonly decisions: readonly SchedulingDecision[];
  readonly scenario: BoardScenario;
};

export const CPU_REQUEST_OPTIONS = [
  250, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500,
];
export const DEFAULT_CPU_REQUEST = 1500;

export const SCHEDULER_PRESETS: readonly {
  readonly id: SchedulerPresetId;
  readonly label: string;
}[] = [
  { id: "article", label: "4절 예시: 실사용과 requests" },
  { id: "lab", label: "3절 실습: 60% Pod 3개" },
  { id: "greedy", label: "8절 그리디: 2, 2, 3" },
];

const GIB = 1024;
const CONTROL_PLANE_TAINT = {
  key: CONTROL_PLANE_TAINT_KEY,
  effect: "NoSchedule",
} as const;
const FOUR_CPU: Resources = { cpu: 4000, memory: 8 * GIB };
const EXISTING_MEMORY = 2 * GIB;

/** Section 4 of the post: requests sum vs. actual use. */
function articlePreset(cpuRequest: number): Preset {
  const node = (
    name: string,
    cpu: number,
    usage: number,
    tainted = false
  ): ClusterNode => ({
    name,
    allocatable: FOUR_CPU,
    reserved: { cpu, memory: EXISTING_MEMORY },
    usage: { cpu: usage, memory: EXISTING_MEMORY },
    taints: tainted ? [CONTROL_PLANE_TAINT] : undefined,
  });
  return {
    namespace: "lab",
    nodes: [
      node("node-a", 1000, 3500),
      node("node-b", 2000, 300),
      node("node-c", 3000, 200),
      node("node-d", 0, 50, true),
    ],
    pods: [{ name: "web", requests: { cpu: cpuRequest, memory: GIB } }],
  };
}

/** Section 3 lab: three pods that each request 60% of a worker. */
const LAB_PRESET: Preset = {
  namespace: "lab",
  nodes: [
    {
      name: "lab-control-plane",
      allocatable: FOUR_CPU,
      taints: [CONTROL_PLANE_TAINT],
    },
    { name: "lab-worker", allocatable: FOUR_CPU },
    { name: "lab-worker2", allocatable: FOUR_CPU },
  ],
  pods: [1, 2, 3].map(index => ({
    name: `hog-${index}`,
    requests: { cpu: 2400, memory: 256 },
  })),
};

/** Section 8: greedy placement of 2, 2, 3 on two nodes of 4. */
const GREEDY_PRESET: Preset = {
  namespace: "lab",
  nodes: ["node-1", "node-2"].map(name => ({ name, allocatable: FOUR_CPU })),
  pods: [
    { name: "pod-1", requests: { cpu: 2000, memory: 256 } },
    { name: "pod-2", requests: { cpu: 2000, memory: 256 } },
    { name: "pod-3", requests: { cpu: 3000, memory: 256 } },
  ],
};

function presetFor(id: SchedulerPresetId, cpuRequest: number): Preset {
  if (id === "lab") return LAB_PRESET;
  if (id === "greedy") return GREEDY_PRESET;
  return articlePreset(cpuRequest);
}

export function presetHasTaint(id: SchedulerPresetId): boolean {
  return presetFor(id, DEFAULT_CPU_REQUEST).nodes.some(
    node => (node.taints ?? []).length > 0
  );
}

function withVerdicts(
  nodes: readonly ClusterNode[],
  verdicts: ReadonlyMap<string, NodeVerdict>
): ClusterNode[] {
  return nodes.map(node => ({
    ...node,
    tags: (node.taints ?? []).map(taint => `taint ${formatTaint(taint)}`),
    verdict: verdicts.get(node.name),
  }));
}

function filterVerdict(evaluation: NodeEvaluation): NodeVerdict {
  const { filter } = evaluation;
  if (filter.passed) return { tone: "pass", text: "Filter 통과" };
  return {
    tone: "fail",
    text: `탈락 (${filter.plugin}): ${filter.reasons.join(", ")}`,
  };
}

function scoreText(evaluation: NodeEvaluation): string {
  const { score } = evaluation;
  if (!score) return "";
  return `점수 ${score.total} = (CPU ${score.cpu.score} + 메모리 ${score.memory.score}) / 2`;
}

/** "CPU (4000 - 2500) / 4000 x 100 = 37.5 -> 37" */
export function cpuScoreFormula(
  evaluation: NodeEvaluation,
  strategy: ScoringStrategy
): string {
  const cpu = evaluation.score?.cpu;
  if (!cpu) return "";
  const least = strategy === "LeastAllocated";
  const numerator = least
    ? `(${cpu.allocatable} - ${cpu.requested})`
    : `${cpu.requested}`;
  const exact =
    ((least ? cpu.allocatable - cpu.requested : cpu.requested) * 100) /
    cpu.allocatable;
  return `CPU ${numerator} / ${cpu.allocatable} x 100 = ${Number(exact.toFixed(2))} -> ${cpu.score}`;
}

type CycleContext = {
  readonly preset: Preset;
  readonly strategy: ScoringStrategy;
  /** Pods bound in earlier cycles. */
  readonly bound: readonly PlacedPod[];
  /** Pods that failed earlier cycles and wait in the unschedulable list. */
  readonly failed: readonly PlacedPod[];
  /** Pods still waiting in activeQ after this one. */
  readonly waiting: readonly PlacedPod[];
};

function boardPod(
  pod: QueuedPod,
  nodeName: string | null,
  note?: string
): PlacedPod {
  return {
    id: pod.name,
    name: pod.name,
    tone: "secondary",
    status: "Pending",
    requests: pod.requests,
    nodeName,
    note,
  };
}

function cyclePods(context: CycleContext, current: PlacedPod): PlacedPod[] {
  return [...context.bound, ...context.failed, current, ...context.waiting];
}

function cycleFacts(
  context: CycleContext,
  pod: QueuedPod,
  phase: string,
  boundCount = context.bound.length
): BoardFact[] {
  return [
    { label: "스케줄링 중인 Pod", value: pod.name },
    { label: "CPU requests", value: formatCpu(pod.requests.cpu) },
    { label: "단계", value: phase },
    { label: "점수 전략", value: context.strategy },
    { label: "바인딩된 Pod", value: `${boundCount}` },
  ];
}

function filterEvents(decision: SchedulingDecision): BoardEvent[] {
  return decision.evaluations.map(evaluation => ({
    source: "scheduler",
    tone: evaluation.filter.passed ? "ok" : "warn",
    text: `Filter ${evaluation.node}: ${filterVerdict(evaluation).text}`,
  }));
}

function scoreEvents(
  decision: SchedulingDecision,
  strategy: ScoringStrategy
): BoardEvent[] {
  const events: BoardEvent[] = decision.evaluations
    .filter(evaluation => evaluation.score)
    .map(evaluation => ({
      source: "scheduler",
      tone: evaluation.node === decision.chosen ? "ok" : "info",
      text: `Score ${evaluation.node}: ${cpuScoreFormula(evaluation, strategy)}, ${scoreText(evaluation)}`,
    }));
  if (decision.tied.length > 1) {
    events.push({
      source: "scheduler",
      tone: "info",
      text: `동점: ${decision.tied.join(", ")}. 실제 스케줄러는 그중 무작위로 고르고, 여기서는 첫 노드를 고름`,
    });
  }
  return events;
}

function filterFrame(
  context: CycleContext,
  pod: QueuedPod,
  decision: SchedulingDecision
): Frame {
  const passed = decision.evaluations.filter(e => e.filter.passed).length;
  return {
    label: `${pod.name} Filter`,
    summary: `Filter로 받을 수 없는 노드를 탈락시킵니다. 통과 ${passed}개.`,
    nodes: withVerdicts(
      context.preset.nodes,
      new Map(decision.evaluations.map(e => [e.node, filterVerdict(e)]))
    ),
    pods: cyclePods(context, boardPod(pod, null)),
    facts: cycleFacts(context, pod, "Filter"),
    events: filterEvents(decision),
  };
}

function failureFrame(
  context: CycleContext,
  pod: QueuedPod,
  decision: SchedulingDecision
): Frame {
  return {
    label: `${pod.name} 실패`,
    summary: `후보가 0개라 Pending으로 남습니다. PodScheduled=False, reason Unschedulable.`,
    nodes: withVerdicts(
      context.preset.nodes,
      new Map(decision.evaluations.map(e => [e.node, filterVerdict(e)]))
    ),
    pods: cyclePods(context, boardPod(pod, null, "Unschedulable")),
    facts: cycleFacts(context, pod, "FailedScheduling"),
    events: [
      {
        source: "scheduler",
        tone: "error",
        text: `FailedScheduling: ${decision.failureMessage}`,
      },
      {
        source: "scheduler",
        tone: "info",
        text: "스케줄 불가 목록에서 조건을 바꾸는 이벤트를 기다림. priority가 더 높으면 PostFilter가 선점을 시도함",
      },
    ],
  };
}

function scoreVerdicts(decision: SchedulingDecision): Map<string, NodeVerdict> {
  return new Map(
    decision.evaluations.map(evaluation => {
      const verdict: NodeVerdict = evaluation.score
        ? {
            tone: evaluation.node === decision.chosen ? "chosen" : "pass",
            text: scoreText(evaluation),
          }
        : filterVerdict(evaluation);
      return [evaluation.node, verdict] as const;
    })
  );
}

function successFrames(
  context: CycleContext,
  pod: QueuedPod,
  decision: SchedulingDecision,
  chosen: string
): Frame[] {
  const { preset, strategy } = context;
  const nodes = withVerdicts(preset.nodes, scoreVerdicts(decision));
  return [
    {
      label: `${pod.name} Score`,
      summary: `통과한 노드에 ${strategy} 점수를 매깁니다. 최고점 노드는 ${chosen}.`,
      nodes,
      pods: cyclePods(context, boardPod(pod, null)),
      facts: cycleFacts(context, pod, "Score"),
      events: scoreEvents(decision, strategy),
    },
    {
      label: `${pod.name} Bind`,
      summary: `Reserve로 ${chosen}에 있다고 가정하고, Bind로 nodeName을 씁니다.`,
      nodes,
      pods: cyclePods(context, boardPod(pod, chosen, "nodeName 기록")),
      facts: cycleFacts(
        context,
        pod,
        "Reserve, Permit, Bind",
        context.bound.length + 1
      ),
      events: [
        {
          source: "scheduler",
          tone: "info",
          text: `Reserve: 캐시에 "${pod.name} -> ${chosen}" 배치를 가정. 다음 Pod는 이 requests를 포함해 계산함`,
        },
        {
          source: "scheduler",
          tone: "ok",
          text: `Scheduled: Successfully assigned ${preset.namespace}/${pod.name} to ${chosen}`,
        },
      ],
    },
  ];
}

function kubeletFrame(
  preset: Preset,
  bound: readonly PlacedPod[],
  failed: readonly PlacedPod[]
): Frame {
  return {
    label: "kubelet",
    summary:
      bound.length > 0
        ? "각 노드의 kubelet이 nodeName을 보고 컨테이너를 띄웁니다. 스케줄러의 일은 끝났습니다."
        : "바인딩된 Pod가 없어 kubelet이 띄울 것이 없습니다.",
    nodes: withVerdicts(preset.nodes, new Map()),
    pods: [
      ...bound.map(pod => ({ ...pod, status: "Ready" as const })),
      ...failed,
    ],
    facts: [
      { label: "Running Pod", value: `${bound.length}`, tone: "ok" },
      {
        label: "Pending Pod",
        value: `${failed.length}`,
        tone: failed.length > 0 ? "error" : "normal",
      },
    ],
    events: [
      ...bound.map(
        (pod): BoardEvent => ({
          source: "kubelet",
          tone: "ok",
          text: `${pod.nodeName}: ${pod.name} 컨테이너 시작, Running`,
        })
      ),
      ...failed.map(
        (pod): BoardEvent => ({
          source: "scheduler",
          tone: "error",
          text: `${pod.name}: 여전히 Pending`,
        })
      ),
    ],
  };
}

function schedulingPod(pod: QueuedPod, tolerate: boolean): SchedulingPod {
  return tolerate
    ? { requests: pod.requests, tolerations: [CONTROL_PLANE_TAINT_KEY] }
    : { requests: pod.requests };
}

export function simulateScheduling(input: SchedulerInput): SchedulerResult {
  const preset = presetFor(input.preset, input.cpuRequest);
  const queued = preset.pods.map(pod => boardPod(pod, null));
  const frames: Frame[] = [
    {
      label: "시작",
      summary: `Pod ${preset.pods.length}개가 nodeName 없이 스케줄링 큐에 있습니다. 다음을 눌러 진행합니다.`,
      nodes: withVerdicts(preset.nodes, new Map()),
      pods: queued,
      facts: [
        { label: "큐의 Pod", value: `${queued.length}` },
        { label: "점수 전략", value: input.strategy },
      ],
      events: [
        {
          source: "scheduler",
          tone: "info",
          text: `activeQ: ${preset.pods.map(pod => pod.name).join(", ")}. 한 번에 하나씩 스케줄링 사이클을 돎`,
        },
      ],
    },
  ];
  let bound: PlacedPod[] = [];
  let failed: PlacedPod[] = [];
  const decisions: SchedulingDecision[] = [];

  preset.pods.forEach((pod, index) => {
    const decision = schedulePod(
      schedulingNodes(preset.nodes, bound),
      schedulingPod(pod, input.tolerateControlPlane),
      input.strategy
    );
    decisions.push(decision);
    const context: CycleContext = {
      preset,
      strategy: input.strategy,
      bound,
      failed,
      waiting: queued.slice(index + 1),
    };
    frames.push(filterFrame(context, pod, decision));
    if (decision.chosen) {
      frames.push(...successFrames(context, pod, decision, decision.chosen));
      bound = [...bound, boardPod(pod, decision.chosen)];
    } else {
      frames.push(failureFrame(context, pod, decision));
      failed = [...failed, boardPod(pod, null, "Unschedulable")];
    }
  });

  frames.push(kubeletFrame(preset, bound, failed));
  return { decisions, scenario: buildScenario(frames) };
}
