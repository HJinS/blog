import type { ComponentChildren } from "preact";
import {
  describeOperation,
  describeStep,
  toHashMapEntries,
  type LruNode,
  type LruStep,
} from "./lruModel";

const EVICTED_TONE =
  "border-dashed border-red-500/70 text-red-600 opacity-60 dark:text-red-400";
const ACTIVE_TONE = "border-accent bg-accent/10 ring-2 ring-accent/40";
const IDLE_TONE = "border-border bg-background";

export function formatAddr(addr: number): string {
  return `0x${addr.toString(16).padStart(2, "0")}`;
}

function Panel(props: {
  title: string;
  hint?: string;
  children: ComponentChildren;
}) {
  return (
    <section class="border-border min-w-0 rounded-lg border p-3 sm:p-4">
      <div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span class="text-sm font-semibold">{props.title}</span>
        {props.hint && (
          <span class="text-muted-foreground text-xs">{props.hint}</span>
        )}
      </div>
      {props.children}
    </section>
  );
}

type StateViewProps = {
  nodes: readonly LruNode[];
  capacity: number;
  activeKey: string | null;
  evicted: LruNode | null;
};

export function HashMapView({
  nodes,
  capacity,
  activeKey,
  evicted,
}: StateViewProps) {
  const entries = toHashMapEntries(nodes);
  return (
    <Panel
      title="HashMap<key, Node*>"
      hint={`size ${nodes.length} / capacity ${capacity}`}
    >
      <div class="flex min-h-12 flex-wrap gap-2">
        {entries.length === 0 && !evicted && (
          <span class="text-muted-foreground self-center text-sm">
            비어 있음
          </span>
        )}
        {entries.map(node => (
          <span
            key={`map:${node.key}`}
            data-flip-key={`map:${node.key}`}
            data-flip-pulse={node.key === activeKey ? "" : undefined}
            class={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 font-mono text-sm ${
              node.key === activeKey ? ACTIVE_TONE : IDLE_TONE
            }`}
          >
            <strong>{node.key}</strong>
            <span class="text-muted-foreground">-&gt;</span>
            <span>{formatAddr(node.addr)}</span>
          </span>
        ))}
        {evicted && (
          <span
            key={`map:${evicted.key}`}
            data-flip-key={`map:${evicted.key}`}
            class={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 font-mono text-sm line-through ${EVICTED_TONE}`}
          >
            {evicted.key} -&gt; {formatAddr(evicted.addr)}
          </span>
        )}
      </div>
    </Panel>
  );
}

function Link() {
  return (
    <span
      aria-hidden="true"
      class="text-muted-foreground shrink-0 rotate-90 self-center font-mono text-sm lg:rotate-0"
    >
      &lt;-&gt;
    </span>
  );
}

function Sentinel({ label }: { label: string }) {
  return (
    <div class="border-border text-muted-foreground flex h-12 w-full shrink-0 items-center justify-center rounded-md border border-dashed font-mono text-xs lg:h-20 lg:w-14">
      {label}
    </div>
  );
}

function NodeBox({
  node,
  tone,
  badge,
}: {
  node: LruNode;
  tone: string;
  badge?: string;
}) {
  return (
    <div
      class={`flex w-full shrink-0 items-center justify-between gap-3 rounded-md border px-3 py-2 font-mono lg:h-20 lg:w-20 lg:flex-col lg:justify-center lg:gap-0.5 lg:px-1 ${tone}`}
    >
      <span class="text-lg font-bold">{node.key}</span>
      <span class="truncate text-sm">{node.value}</span>
      <span class="text-muted-foreground text-xs">
        {badge ?? formatAddr(node.addr)}
      </span>
    </div>
  );
}

export function LinkedListView({ nodes, activeKey, evicted }: StateViewProps) {
  return (
    <Panel
      title="이중 연결 리스트"
      hint="head 쪽 = 최근 사용, tail 쪽 = 가장 오래 안 씀"
    >
      <div class="flex flex-col items-stretch gap-1.5 lg:flex-row lg:flex-wrap lg:items-center">
        <Sentinel label="head" />
        {nodes.map(node => (
          <div
            key={`node:${node.key}`}
            data-flip-key={`node:${node.key}`}
            data-flip-pulse={node.key === activeKey ? "" : undefined}
            class="flex flex-col gap-1.5 rounded-md lg:flex-row"
          >
            <Link />
            <NodeBox
              node={node}
              tone={node.key === activeKey ? ACTIVE_TONE : IDLE_TONE}
            />
          </div>
        ))}
        <Link />
        <Sentinel label="tail" />
        {evicted && (
          <div
            key={`node:${evicted.key}`}
            data-flip-key={`node:${evicted.key}`}
            class="mt-2 flex flex-col gap-1 lg:ms-4 lg:mt-0"
          >
            <NodeBox
              node={evicted}
              tone={`line-through ${EVICTED_TONE}`}
              badge="evicted"
            />
          </div>
        )}
      </div>
    </Panel>
  );
}

export function StepLog({ log }: { log: readonly LruStep[] }) {
  return (
    <Panel title="연산 기록" hint="최근 연산이 위">
      {log.length === 0 ? (
        <p class="text-muted-foreground text-sm">아직 연산이 없습니다.</p>
      ) : (
        <ol class="list-none space-y-1 p-0 text-sm">
          {log.map((step, index) => (
            <li
              key={step.id}
              class={`font-mono wrap-break-word ${index === 0 ? "" : "text-muted-foreground"}`}
            >
              <strong>{describeOperation(step.op)}</strong> {describeStep(step)}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
