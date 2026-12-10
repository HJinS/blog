import {
  ALGORITHM_LABELS,
  emptyFrames,
  type Algorithm,
  type FrameSlot,
  type ReplacementStep,
  type Simulation,
} from "./pageReplacementModel";

const HIT_TONE = "border-accent bg-accent/10 ring-2 ring-accent/40";
const FAULT_TONE =
  "border-red-500 bg-red-500/10 ring-2 ring-red-500/30 text-red-700 dark:text-red-300";
const IDLE_TONE = "border-border bg-background";
const EMPTY_TONE = "border-dashed border-border text-muted-foreground";
const HIT_TEXT = "text-accent";
const FAULT_TEXT = "text-red-600 dark:text-red-400";

const FRAME_HINTS: Partial<Record<Algorithm, string>> = {
  clock: "r = 참조 비트, 바늘 = 폴트 때 다음에 검사할 프레임",
  opt: "다음 n = n번째 접근에서 다시 쓰임. 가장 먼 페이지를 내보냄",
};

const ORDER_TITLES: Partial<Record<Algorithm, string>> = {
  fifo: "FIFO 큐 (오래된 -> 새것)",
  lru: "사용 순서 (오래 안 쓴 -> 최근)",
};

type TimelineProps = {
  references: readonly string[];
  position: number;
  onSelect: (position: number) => void;
};

/** Clickable reference string; the current access is highlighted. */
export function ReferenceTimeline({
  references,
  position,
  onSelect,
}: TimelineProps) {
  return (
    <ol class="flex list-none flex-wrap gap-1.5 p-0" aria-label="참조열">
      {references.map((page, index) => {
        const stepNumber = index + 1;
        const isCurrent = stepNumber === position;
        const isDone = stepNumber < position;
        const tone = isCurrent
          ? "border-accent bg-accent text-accent-foreground font-bold"
          : isDone
            ? "border-border bg-muted text-foreground"
            : "border-border bg-background text-muted-foreground";
        return (
          <li key={index}>
            <button
              type="button"
              class={`min-w-9 rounded-md border px-2 py-1 font-mono text-sm ${tone}`}
              aria-current={isCurrent ? "step" : undefined}
              aria-label={`${stepNumber}번째 접근, 페이지 ${page}까지 실행`}
              onClick={() => onSelect(stepNumber)}
            >
              {page}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

type PanelProps = {
  /** Distinguishes FLIP keys when two panels are shown. */
  id: string;
  simulation: Simulation;
  position: number;
};

/** Frames, counters and per-algorithm details of one simulation at `position`. */
export function SimulationPanel({ id, simulation, position }: PanelProps) {
  const { algorithm, frameCount, steps } = simulation;
  const step = position > 0 ? steps[position - 1] : null;
  const frames = step?.frames ?? emptyFrames(frameCount);
  const hand = algorithm === "clock" ? (step?.hand ?? 0) : null;
  const faults = step?.faults ?? 0;
  const hits = step?.hits ?? 0;

  return (
    <section
      class="border-border min-w-0 rounded-lg border p-3 sm:p-4"
      aria-label={`프레임 ${frameCount}개, ${ALGORITHM_LABELS[algorithm]}`}
    >
      <div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span class="text-sm font-semibold">
          프레임 {frameCount}개 · {ALGORITHM_LABELS[algorithm]}
        </span>
        <span class="font-mono text-sm">
          누적 폴트 <strong class={FAULT_TEXT}>{faults}</strong>
          <span class="text-muted-foreground"> / 적중 </span>
          <strong class={HIT_TEXT}>{hits}</strong>
        </span>
      </div>

      <FramesView
        id={id}
        frames={frames}
        step={step}
        hand={hand}
        nextUse={step?.nextUse ?? null}
        showOptHint={algorithm === "opt"}
      />

      {FRAME_HINTS[algorithm] && (
        <p class="text-muted-foreground mt-2 text-xs">
          {FRAME_HINTS[algorithm]}
        </p>
      )}

      <div class="mt-3 flex min-h-8 flex-wrap items-center gap-2 text-sm">
        <span class="text-muted-foreground">퇴출</span>
        {step?.evicted ? (
          <span
            key={`${id}:evicted:${step.position}`}
            data-flip-key={`${id}:evicted:${step.position}`}
            class="rounded-md border border-dashed border-red-500/70 px-2 py-0.5 font-mono text-red-600 line-through dark:text-red-400"
          >
            {step.evicted}
          </span>
        ) : (
          <span class="text-muted-foreground font-mono">-</span>
        )}
      </div>

      {ORDER_TITLES[algorithm] && (
        <OrderView
          id={id}
          title={ORDER_TITLES[algorithm] ?? ""}
          order={step?.order ?? []}
          activePage={step?.page ?? null}
        />
      )}

      <ResultStrip steps={steps} position={position} />
    </section>
  );
}

type FramesViewProps = {
  id: string;
  frames: readonly FrameSlot[];
  step: ReplacementStep | null;
  hand: number | null;
  nextUse: readonly (number | null)[] | null;
  showOptHint: boolean;
};

function FramesView({
  id,
  frames,
  step,
  hand,
  nextUse,
  showOptHint,
}: FramesViewProps) {
  return (
    <ul class="flex list-none flex-wrap gap-2 p-0" aria-label="물리 프레임">
      {frames.map((frame, slot) => {
        const touched = step?.slot === slot;
        const tone = touched
          ? step?.hit
            ? HIT_TONE
            : FAULT_TONE
          : frame.page === null
            ? EMPTY_TONE
            : IDLE_TONE;
        const isHand = hand === slot;
        const detail = frameDetail(frame, hand, nextUse?.[slot], showOptHint);
        return (
          <li key={slot} class="flex w-14 flex-col items-center gap-1">
            {hand !== null && (
              <span
                class={`h-4 text-xs font-semibold ${isHand ? "text-accent" : "invisible"}`}
                aria-hidden="true"
              >
                바늘
              </span>
            )}
            <div
              key={`${id}:slot:${slot}:${frame.page ?? ""}`}
              data-flip-key={`${id}:slot:${slot}:${frame.page ?? ""}`}
              data-flip-pulse={touched ? "" : undefined}
              class={`flex h-18 w-14 flex-col items-center justify-center rounded-md border font-mono ${tone}`}
              aria-label={frameLabel(slot, frame, isHand, detail)}
              role="group"
            >
              <span class="text-muted-foreground text-[10px]">F{slot}</span>
              <span class="text-lg leading-6 font-bold">
                {frame.page ?? "·"}
              </span>
              <span class="text-[11px] leading-4">{detail}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function frameDetail(
  frame: FrameSlot,
  hand: number | null,
  nextUse: number | null | undefined,
  showOptHint: boolean
): string {
  if (frame.page === null) return "";
  if (hand !== null) return `r=${frame.refBit ? 1 : 0}`;
  if (showOptHint) return nextUse ? `다음 ${nextUse}` : "다음 없음";
  return "";
}

function frameLabel(
  slot: number,
  frame: FrameSlot,
  isHand: boolean,
  detail: string
): string {
  const content = frame.page === null ? "비어 있음" : `페이지 ${frame.page}`;
  const extra = detail ? `, ${detail}` : "";
  return `F${slot}: ${content}${extra}${isHand ? ", 바늘 위치" : ""}`;
}

function OrderView(props: {
  id: string;
  title: string;
  order: readonly string[];
  activePage: string | null;
}) {
  return (
    <div class="mt-2 text-sm">
      <span class="text-muted-foreground">{props.title}</span>
      <ol class="mt-1 flex min-h-8 list-none flex-wrap items-center gap-1.5 p-0">
        {props.order.length === 0 && (
          <li class="text-muted-foreground font-mono">-</li>
        )}
        {props.order.map(page => (
          <li
            key={`${props.id}:order:${page}`}
            data-flip-key={`${props.id}:order:${page}`}
            class={`rounded-md border px-2 py-0.5 font-mono ${
              page === props.activePage ? HIT_TONE : IDLE_TONE
            }`}
          >
            {page}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Hit/fault result of every access so far, like the table's last column. */
function ResultStrip(props: {
  steps: readonly ReplacementStep[];
  position: number;
}) {
  const done = props.steps.slice(0, props.position);
  const summary =
    done.length === 0
      ? "아직 접근 없음"
      : done.map(step => (step.hit ? "적중" : "폴트")).join(", ");
  return (
    <div class="mt-3 text-sm">
      <span class="text-muted-foreground">결과 (F 폴트, H 적중)</span>
      <p
        class="mt-1 flex min-h-6 flex-wrap gap-1 font-mono"
        aria-label={`결과: ${summary}`}
      >
        {props.steps.map((step, index) => {
          const shown = index < props.position;
          const tone = !shown
            ? "text-muted-foreground opacity-40"
            : step.hit
              ? HIT_TEXT
              : FAULT_TEXT;
          return (
            <span
              key={index}
              class={`w-4 text-center ${tone}`}
              aria-hidden="true"
            >
              {shown ? (step.hit ? "H" : "F") : "·"}
            </span>
          );
        })}
      </p>
    </div>
  );
}
