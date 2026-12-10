import type { ComponentChildren } from "preact";
import {
  formatAmount,
  RESOURCES,
  RESOURCE_LABELS,
  type Amounts,
  type CgroupValues,
  type ContainerKind,
  type ContainerResult,
  type ContainerSpec,
  type PodCgroup,
  type QosClass,
} from "./qosModel";

export const inputClass =
  "border-border bg-background text-foreground w-full min-w-0 rounded-md border px-2 py-1.5 font-mono text-sm";
export const primaryButton =
  "bg-accent text-accent-foreground rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-40";
export const secondaryButton =
  "border-border bg-muted text-foreground rounded-md border px-3 py-1.5 text-sm disabled:opacity-40";

export type EditableContainer = ContainerSpec & { readonly id: string };
export type ContainerField = keyof ContainerSpec;

const FIELDS: readonly {
  readonly field: ContainerField;
  readonly label: string;
}[] = [
  { field: "cpuRequest", label: "CPU requests" },
  { field: "cpuLimit", label: "CPU limits" },
  { field: "memoryRequest", label: "메모리 requests" },
  { field: "memoryLimit", label: "메모리 limits" },
];

const CLASS_TONES: Readonly<Record<QosClass, string>> = {
  Guaranteed: "border-accent bg-accent/10 text-accent",
  Burstable:
    "border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  BestEffort: "border-red-500 bg-red-500/10 text-red-700 dark:text-red-300",
};

type EditorProps = {
  container: EditableContainer;
  index: number;
  canRemove: boolean;
  onChange: (id: string, field: ContainerField, value: string) => void;
  onRemove: (id: string) => void;
};

/** One container's name, kind and four resource fields. */
export function ContainerEditor({
  container,
  index,
  canRemove,
  onChange,
  onRemove,
}: EditorProps) {
  const title = `컨테이너 ${index + 1}`;
  return (
    <fieldset class="border-border min-w-0 rounded-lg border p-3">
      <legend class="px-1 text-xs font-semibold">{title}</legend>
      <div class="flex flex-wrap items-end gap-2">
        <label class="flex min-w-0 flex-1 basis-28 flex-col gap-1 text-xs">
          이름
          <input
            class={inputClass}
            value={container.name}
            spellcheck={false}
            autocomplete="off"
            aria-label={`${title} 이름`}
            onInput={e => onChange(container.id, "name", e.currentTarget.value)}
          />
        </label>
        <label class="flex flex-col gap-1 text-xs">
          종류
          <select
            class={inputClass}
            value={container.kind}
            onChange={e =>
              onChange(
                container.id,
                "kind",
                e.currentTarget.value as ContainerKind
              )
            }
          >
            <option value="app">앱 컨테이너</option>
            <option value="init">init 컨테이너</option>
          </select>
        </label>
        <button
          type="button"
          class={secondaryButton}
          disabled={!canRemove}
          aria-label={`${title} ${container.name} 삭제`}
          onClick={() => onRemove(container.id)}
        >
          삭제
        </button>
      </div>
      <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {FIELDS.map(({ field, label }) => (
          <label key={field} class="flex min-w-0 flex-col gap-1 text-xs">
            {label}
            <input
              class={inputClass}
              value={container[field]}
              placeholder="미지정"
              spellcheck={false}
              autocomplete="off"
              aria-label={`${container.name || title} ${label}`}
              onInput={e =>
                onChange(container.id, field, e.currentTarget.value)
              }
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The class badge and the rules that decided it. */
export function QosVerdict(props: {
  qosClass: QosClass;
  reasons: readonly string[];
}) {
  const [headline, ...details] = props.reasons;
  return (
    <div class={`rounded-lg border px-3 py-2 ${CLASS_TONES[props.qosClass]}`}>
      <p class="text-base font-bold">QoS 클래스: {props.qosClass}</p>
      <p class="text-foreground mt-1 text-sm">{headline}</p>
      {details.length > 0 && (
        <ul class="text-foreground mt-1 list-disc pl-5 text-sm">
          {details.map(detail => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function amountText(
  amounts: Amounts,
  resource: (typeof RESOURCES)[number],
  none: string
): string {
  const value = amounts[resource];
  return value === null ? none : formatAmount(resource, value);
}

function Row(props: { term: string; children: ComponentChildren }) {
  return (
    <div class="flex min-w-0 flex-wrap justify-between gap-x-3">
      <dt class="text-muted-foreground">{props.term}</dt>
      <dd class="font-mono break-all">{props.children}</dd>
    </div>
  );
}

function CgroupRows({ values }: { values: CgroupValues }) {
  return (
    <>
      <Row term="cpu.weight">
        {values.cpuWeight}
        <span class="text-muted-foreground ml-1.5">
          (예전 식 {values.cpuWeightLegacy}, shares {values.cpuShares})
        </span>
      </Row>
      <Row term="cpu.max">{values.cpuMax}</Row>
      <Row term="memory.max">{values.memoryMax}</Row>
    </>
  );
}

/** Pod effective requests/limits and the Pod-level cgroup. */
export function PodSummary(props: {
  requests: Amounts;
  limits: Amounts;
  pod: PodCgroup;
}) {
  return (
    <section
      class="border-border min-w-0 rounded-lg border p-3 text-sm"
      aria-label="Pod 수준 값"
    >
      <p class="font-semibold">Pod 유효 값과 Pod cgroup</p>
      <dl class="mt-2 grid gap-1">
        {RESOURCES.map(resource => (
          <Row
            key={resource}
            term={`${RESOURCE_LABELS[resource]} 유효 requests / limits`}
          >
            {amountText(props.requests, resource, "없음")} /{" "}
            {amountText(props.limits, resource, "상한 없음")}
          </Row>
        ))}
        <CgroupRows values={props.pod} />
      </dl>
      <p class="text-muted-foreground mt-2 text-xs break-all">
        경로: <span class="font-mono">{props.pod.path}</span>
      </p>
    </section>
  );
}

/** Per-container cgroup values and oom_score_adj, as cards. */
export function ContainerResults(props: {
  results: readonly ContainerResult[];
}) {
  return (
    <ul
      class="grid list-none gap-3 p-0 sm:grid-cols-2"
      aria-label="컨테이너별 값"
    >
      {props.results.map(result => (
        <li
          key={result.name}
          class="border-border min-w-0 rounded-lg border p-3 text-sm"
        >
          <p class="font-semibold">
            {result.name}
            {result.kind === "init" && (
              <span class="text-muted-foreground font-normal"> (init)</span>
            )}
          </p>
          <dl class="mt-2 grid gap-1">
            <CgroupRows values={result} />
            <Row term="oom_score_adj">{result.oomScoreAdj}</Row>
          </dl>
          <p class="text-muted-foreground mt-1 text-xs break-all">
            {result.oomReason}
          </p>
        </li>
      ))}
    </ul>
  );
}
