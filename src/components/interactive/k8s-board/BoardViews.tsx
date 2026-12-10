import {
  allocatedOn,
  formatCpu,
  formatMemory,
  formatRequests,
  percentOf,
  type BoardEvent,
  type BoardFact,
  type BoardNode,
  type BoardPod,
  type BoardSnapshot,
  type EventTone,
  type FactTone,
  type PodStatus,
  type PodTone,
  type VerdictTone,
} from "./boardModel";

const POD_TONES: Readonly<Record<PodTone, string>> = {
  primary: "border-sky-500/70 bg-sky-500/10",
  secondary: "border-violet-500/70 bg-violet-500/10",
  neutral: "border-border bg-muted",
};

const VERSION_TONES: Readonly<Record<PodTone, string>> = {
  primary: "bg-sky-600 text-white dark:bg-sky-400 dark:text-black",
  secondary: "bg-violet-600 text-white dark:bg-violet-400 dark:text-black",
  neutral: "bg-muted text-foreground",
};

export const STATUS_LABELS: Readonly<Record<PodStatus, string>> = {
  Pending: "Pending",
  ContainerCreating: "ContainerCreating",
  Running: "Running, 미준비",
  Ready: "Running, Ready",
  Terminating: "Terminating",
  CrashLoopBackOff: "CrashLoopBackOff",
};

const STATUS_TONES: Readonly<Record<PodStatus, string>> = {
  Pending: "text-muted-foreground",
  ContainerCreating: "text-muted-foreground",
  Running: "text-amber-700 dark:text-amber-300",
  Ready: "text-accent font-semibold",
  Terminating: "text-red-600 dark:text-red-400",
  CrashLoopBackOff: "text-red-600 dark:text-red-400 font-semibold",
};

const VERDICT_TONES: Readonly<Record<VerdictTone, string>> = {
  pass: "border-accent/60 text-accent",
  fail: "border-red-500/60 text-red-700 dark:text-red-300",
  chosen: "border-accent bg-accent text-accent-foreground font-semibold",
  info: "border-border text-muted-foreground",
};

const EVENT_DOTS: Readonly<Record<EventTone, string>> = {
  info: "bg-muted-foreground",
  ok: "bg-accent",
  warn: "bg-amber-500",
  error: "bg-red-500",
};

const FACT_TONES: Readonly<Record<FactTone, string>> = {
  normal: "text-foreground",
  ok: "text-accent",
  warn: "text-amber-700 dark:text-amber-300",
  error: "text-red-600 dark:text-red-400",
};

export function PodCard({ pod }: { pod: BoardPod }) {
  const leaving = pod.status === "Terminating";
  const waiting = pod.status === "Pending";
  return (
    <li
      data-flip-key={pod.id}
      data-flip-pulse={pod.changed ? "" : undefined}
      class={`w-35 rounded-md border px-1.5 py-1 text-[11px] leading-tight ${POD_TONES[pod.tone]} ${waiting ? "border-dashed" : ""} ${leaving ? "opacity-60" : ""} ${pod.changed ? "ring-accent/60 ring-2" : ""}`}
    >
      <div class="flex items-center justify-between gap-1">
        <span
          class={`truncate font-mono ${leaving ? "line-through" : ""}`}
          title={pod.name}
        >
          {pod.name}
        </span>
        {pod.version && (
          <span
            class={`shrink-0 rounded px-1 font-mono text-[10px] ${VERSION_TONES[pod.tone]}`}
          >
            {pod.version}
          </span>
        )}
      </div>
      <div class={STATUS_TONES[pod.status]}>{STATUS_LABELS[pod.status]}</div>
      <div class="text-muted-foreground font-mono">
        {formatRequests(pod.requests)}
      </div>
      {pod.note && <div class="font-semibold wrap-break-word">{pod.note}</div>}
    </li>
  );
}

function PodList({
  pods,
  label,
}: {
  pods: readonly BoardPod[];
  label: string;
}) {
  if (pods.length === 0) {
    return <p class="text-muted-foreground text-xs">Pod 없음</p>;
  }
  return (
    <ul class="flex list-none flex-wrap gap-1.5 p-0" aria-label={label}>
      {pods.map(pod => (
        <PodCard key={pod.id} pod={pod} />
      ))}
    </ul>
  );
}

function ResourceBar({
  label,
  used,
  total,
  format,
  usage,
}: {
  label: string;
  used: number;
  total: number;
  format: (value: number) => string;
  usage?: number;
}) {
  const percent = percentOf(used, total);
  const over = used > total;
  return (
    <div class="text-[11px]">
      <div class="flex flex-wrap justify-between gap-x-2 font-mono">
        <span class="whitespace-nowrap">{label} requests</span>
        <span
          class={`whitespace-nowrap ${over ? "text-red-600 dark:text-red-400" : ""}`}
        >
          {format(used)} / {format(total)} ({percent}%)
        </span>
      </div>
      <div
        class="bg-muted mt-0.5 h-1.5 overflow-hidden rounded-full"
        role="meter"
        aria-label={`${label} requests 할당률`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(percent, 100)}
      >
        <div
          class={`h-full rounded-full ${over ? "bg-red-500" : "bg-accent"}`}
          style={{ width: `${Math.min(percent, 100)}%` }}
        />
      </div>
      {usage !== undefined && (
        <div class="mt-1">
          <div class="text-muted-foreground flex flex-wrap justify-between gap-x-2 font-mono">
            <span>실사용</span>
            <span class="whitespace-nowrap">
              {format(usage)} ({percentOf(usage, total)}%)
            </span>
          </div>
          <div class="bg-muted mt-0.5 h-1 overflow-hidden rounded-full">
            <div
              class="h-full rounded-full bg-amber-500"
              style={{ width: `${Math.min(percentOf(usage, total), 100)}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Lets a taint or label such as `node-role.kubernetes.io/control-plane:...`
 * wrap after `/`, `:` and `=` instead of in the middle of a word.
 */
function withPathBreaks(text: string) {
  return text
    .split(/(?<=[/:=])/)
    .flatMap((part, index) =>
      index === 0 ? [part] : [<wbr key={index} />, part]
    );
}

export function NodeCard({ node }: { node: BoardNode }) {
  const allocated = allocatedOn(node);
  const chosen = node.verdict?.tone === "chosen";
  return (
    <li
      class={`rounded-lg border p-2.5 ${chosen ? "border-accent ring-accent/40 ring-2" : "border-border"}`}
      aria-label={`노드 ${node.name}`}
    >
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="font-mono text-sm font-bold">{node.name}</span>
        {node.tags?.map(tag => (
          <span
            key={tag}
            class="border-border text-muted-foreground rounded border px-1 font-mono text-[10px] wrap-break-word"
          >
            {withPathBreaks(tag)}
          </span>
        ))}
      </div>
      {node.verdict && (
        <p
          class={`mt-1.5 rounded border px-1.5 py-0.5 text-[11px] wrap-break-word ${VERDICT_TONES[node.verdict.tone]}`}
        >
          {node.verdict.text}
        </p>
      )}
      <div class="mt-2 grid gap-1">
        <ResourceBar
          label="CPU"
          used={allocated.cpu}
          total={node.allocatable.cpu}
          format={formatCpu}
          usage={node.usage?.cpu}
        />
        <ResourceBar
          label="메모리"
          used={allocated.memory}
          total={node.allocatable.memory}
          format={formatMemory}
        />
      </div>
      {node.reserved && (
        <p class="text-muted-foreground mt-1 text-[11px]">
          그림에 없는 기존 Pod requests {formatRequests(node.reserved)} 포함
        </p>
      )}
      <div class="mt-2">
        <PodList pods={node.pods} label={`${node.name}의 Pod`} />
      </div>
    </li>
  );
}

const NODE_COLUMNS: Readonly<Record<number, string>> = {
  1: "lg:grid-cols-1",
  2: "lg:grid-cols-2",
  3: "lg:grid-cols-3",
  4: "lg:grid-cols-4",
};

export function ClusterView({ snapshot }: { snapshot: BoardSnapshot }) {
  const columns = NODE_COLUMNS[Math.min(snapshot.nodes.length, 4)] ?? "";
  return (
    <div class="grid gap-3">
      {snapshot.queue.length > 0 && (
        <div class="border-border rounded-lg border border-dashed p-2.5">
          <p class="mb-1.5 text-xs">노드가 정해지지 않은 Pod (스케줄링 대기)</p>
          <PodList pods={snapshot.queue} label="노드가 없는 Pod" />
        </div>
      )}
      <ul
        class={`grid list-none gap-3 p-0 sm:grid-cols-2 ${columns}`}
        aria-label="노드"
      >
        {snapshot.nodes.map(node => (
          <NodeCard key={node.name} node={node} />
        ))}
      </ul>
    </div>
  );
}

export function FactList({ facts }: { facts: readonly BoardFact[] }) {
  if (facts.length === 0) return null;
  return (
    <dl class="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
      {facts.map(fact => (
        <div
          key={fact.label}
          class="border-border bg-muted/40 min-w-0 rounded-md border px-2 py-1"
        >
          <dt class="text-muted-foreground text-[11px] wrap-break-word">
            {fact.label}
          </dt>
          <dd
            class={`font-mono text-sm wrap-break-word ${FACT_TONES[fact.tone ?? "normal"]}`}
          >
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function EventLine({ event }: { event: BoardEvent }) {
  return (
    <li class="flex gap-1.5">
      <span
        aria-hidden="true"
        class={`mt-1.5 size-1.5 shrink-0 rounded-full ${EVENT_DOTS[event.tone]}`}
      />
      <span class="min-w-0 wrap-break-word">
        <span class="text-muted-foreground font-mono">{event.source}</span>{" "}
        {event.text}
      </span>
    </li>
  );
}

export function EventLogGroup({
  snapshot,
  current,
}: {
  snapshot: BoardSnapshot;
  current: boolean;
}) {
  return (
    <li
      class={`rounded-md px-2 py-1.5 ${current ? "bg-accent/10 ring-accent/40 ring-1" : ""}`}
      aria-current={current ? "step" : undefined}
    >
      <span class="font-mono text-xs font-bold">{snapshot.label}</span>
      <ul class="mt-0.5 grid list-none gap-0.5 p-0 text-xs">
        {snapshot.events.map((event, index) => (
          <EventLine key={index} event={event} />
        ))}
      </ul>
    </li>
  );
}
