import { useRef, useState } from "preact/hooks";
import type { TargetedEvent } from "preact";
import { useFlipAnimation } from "../useFlipAnimation";
import {
  applyOperation,
  clampCapacity,
  createLruState,
  describeOperation,
  describeStep,
  MAX_CAPACITY,
  MAX_TOKEN_LENGTH,
  MIN_CAPACITY,
  sanitizeOperations,
  validateToken,
  type LruOperation,
  type LruState,
} from "./lruModel";
import { HashMapView, LinkedListView, StepLog } from "./LruViews";

const DEFAULT_CAPACITY = 3;
const DEFAULT_EXAMPLE_CAPACITY = 3;
const DEFAULT_EXAMPLE: readonly LruOperation[] = [
  { kind: "put", key: "1", value: "A" },
  { kind: "put", key: "2", value: "B" },
  { kind: "put", key: "3", value: "C" },
  { kind: "get", key: "1" },
  { kind: "put", key: "4", value: "D" },
  { kind: "get", key: "2" },
  { kind: "put", key: "3", value: "Z" },
  { kind: "put", key: "5", value: "E" },
];
const CAPACITY_OPTIONS = Array.from(
  { length: MAX_CAPACITY - MIN_CAPACITY + 1 },
  (_, index) => MIN_CAPACITY + index
);

const inputClass =
  "border-border bg-background text-foreground w-20 rounded-md border px-2 py-1.5 font-mono text-sm";
const primaryButton =
  "bg-accent text-accent-foreground rounded-md px-3 py-1.5 text-sm font-semibold";
const secondaryButton =
  "border-border bg-muted text-foreground rounded-md border px-3 py-1.5 text-sm";

type Props = {
  /** Capacity the widget starts with (1~6). */
  initialCapacity?: number;
  /** Capacity the step-by-step example resets to (1~6). */
  exampleCapacity?: number;
  /** Operations the example button replays one at a time. */
  exampleOperations?: readonly LruOperation[];
};

export default function LruCacheVisualizer({
  initialCapacity = DEFAULT_CAPACITY,
  exampleCapacity = DEFAULT_EXAMPLE_CAPACITY,
  exampleOperations = DEFAULT_EXAMPLE,
}: Props) {
  const demoCapacity = clampCapacity(exampleCapacity);
  const demoScript = sanitizeOperations(exampleOperations);
  const [state, setState] = useState<LruState>(() =>
    createLruState(initialCapacity)
  );
  const [keyInput, setKeyInput] = useState("");
  const [valueInput, setValueInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [demoIndex, setDemoIndex] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);

  useFlipAnimation(stageRef, state);

  const run = (op: LruOperation) => {
    setError(null);
    setState(previous => applyOperation(previous, op));
  };

  const handleGet = () => {
    const problem = validateToken("키", keyInput);
    if (problem) return setError(problem);
    run({ kind: "get", key: keyInput.trim() });
  };

  const handlePut = () => {
    const problem =
      validateToken("키", keyInput) ?? validateToken("값", valueInput);
    if (problem) return setError(problem);
    run({ kind: "put", key: keyInput.trim(), value: valueInput.trim() });
  };

  const handleSubmit = (event: TargetedEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (valueInput.trim()) handlePut();
    else handleGet();
  };

  const reset = (capacity: number) => {
    setError(null);
    setDemoIndex(0);
    setState(createLruState(capacity));
  };

  const handleDemoStep = () => {
    if (demoScript.length === 0) return;
    const isFresh = demoIndex === 0 || demoIndex >= demoScript.length;
    const base = isFresh ? createLruState(demoCapacity) : state;
    const index = isFresh ? 0 : demoIndex;
    setError(null);
    setState(applyOperation(base, demoScript[index]));
    setDemoIndex(index + 1);
  };

  const lastStep = state.lastStep;
  const activeKey =
    lastStep?.outcome.kind === "miss" ? null : (lastStep?.outcome.key ?? null);
  const evicted = lastStep?.evicted ?? null;
  const nextDemo = demoIndex < demoScript.length ? demoScript[demoIndex] : null;

  return (
    <div
      class="not-prose border-border bg-background text-foreground my-8 rounded-xl border p-3 sm:p-5"
      data-pagefind-ignore
    >
      <form
        class="flex flex-wrap items-end gap-x-3 gap-y-3"
        onSubmit={handleSubmit}
      >
        <label class="flex flex-col gap-1 text-xs">
          capacity
          <select
            name="capacity"
            class={inputClass}
            value={state.capacity}
            onChange={event =>
              reset(clampCapacity(Number(event.currentTarget.value)))
            }
          >
            {CAPACITY_OPTIONS.map(option => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <label class="flex flex-col gap-1 text-xs">
          key
          <input
            class={inputClass}
            name="key"
            value={keyInput}
            maxLength={MAX_TOKEN_LENGTH}
            placeholder="1"
            onInput={event => setKeyInput(event.currentTarget.value)}
          />
        </label>
        <label class="flex flex-col gap-1 text-xs">
          value
          <input
            class={inputClass}
            name="value"
            value={valueInput}
            maxLength={MAX_TOKEN_LENGTH}
            placeholder="A"
            onInput={event => setValueInput(event.currentTarget.value)}
          />
        </label>
        <div class="flex flex-wrap gap-2">
          <button type="button" class={primaryButton} onClick={handleGet}>
            get
          </button>
          <button type="button" class={primaryButton} onClick={handlePut}>
            put
          </button>
          <button
            type="button"
            class={secondaryButton}
            onClick={() => reset(state.capacity)}
          >
            초기화
          </button>
        </div>
        <button type="submit" class="hidden" tabIndex={-1} aria-hidden="true" />
      </form>

      {demoScript.length > 0 && (
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            class={secondaryButton}
            onClick={handleDemoStep}
          >
            {nextDemo
              ? `예시 ${demoIndex + 1}/${demoScript.length}: ${describeOperation(nextDemo)}`
              : "예시 처음부터 다시"}
          </button>
          <span class="text-muted-foreground text-xs">
            capacity {demoCapacity}로 초기화한 뒤 한 단계씩 실행합니다.
          </span>
        </div>
      )}

      <p
        class={`mt-3 min-h-6 font-mono text-sm wrap-break-word ${error ? "text-red-600 dark:text-red-400" : ""}`}
        role="status"
        aria-live="polite"
      >
        {error ??
          (lastStep
            ? `${describeOperation(lastStep.op)} -> ${describeStep(lastStep)}`
            : "key와 value를 넣고 put, key만 넣고 get을 눌러 보세요.")}
      </p>

      <div ref={stageRef} class="mt-3 grid gap-3 lg:grid-cols-2">
        <HashMapView
          nodes={state.nodes}
          capacity={state.capacity}
          activeKey={activeKey}
          evicted={evicted}
        />
        <StepLog log={state.log} />
        <div class="min-w-0 lg:col-span-2">
          <LinkedListView
            nodes={state.nodes}
            capacity={state.capacity}
            activeKey={activeKey}
            evicted={evicted}
          />
        </div>
      </div>
    </div>
  );
}
