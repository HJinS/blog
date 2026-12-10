import { useId, useMemo, useRef, useState } from "preact/hooks";
import type { TargetedEvent, TargetedKeyboardEvent } from "preact";
import { useFlipAnimation } from "../useFlipAnimation";
import {
  ALGORITHM_LABELS,
  ALGORITHMS,
  clampFrames,
  DEFAULT_REFERENCE,
  describeStep,
  isAlgorithm,
  isBeladyAnomaly,
  MAX_FRAMES,
  MIN_FRAMES,
  parseReferenceString,
  simulate,
  type Algorithm,
  type Simulation,
} from "./pageReplacementModel";
import { ReferenceTimeline, SimulationPanel } from "./PageReplacementViews";
import { useStepPlayer } from "../useStepPlayer";

const DEFAULT_FRAMES = 3;
/** In compare mode the second panel uses one more frame. */
const FRAME_OPTIONS = Array.from(
  { length: MAX_FRAMES - MIN_FRAMES },
  (_, index) => MIN_FRAMES + index
);
const FORM_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);

const inputClass =
  "border-border bg-background text-foreground rounded-md border px-2 py-1.5 font-mono text-sm";
const primaryButton =
  "bg-accent text-accent-foreground rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-40";
const secondaryButton =
  "border-border bg-muted text-foreground rounded-md border px-3 py-1.5 text-sm disabled:opacity-40";

type Props = {
  initialAlgorithm?: Algorithm;
  initialFrames?: number;
  initialCompare?: boolean;
  initialReference?: string;
};

export default function PageReplacementVisualizer({
  initialAlgorithm = "fifo",
  initialFrames = DEFAULT_FRAMES,
  initialCompare = false,
  initialReference = DEFAULT_REFERENCE,
}: Props) {
  const initialParse = parseReferenceString(initialReference);
  const [references, setReferences] = useState<readonly string[]>(() =>
    initialParse.ok ? initialParse.pages : DEFAULT_REFERENCE.split(" ")
  );
  const [draft, setDraft] = useState(references.join(" "));
  const [error, setError] = useState<string | null>(null);
  const [algorithm, setAlgorithm] = useState<Algorithm>(
    isAlgorithm(initialAlgorithm) ? initialAlgorithm : "fifo"
  );
  const [frames, setFrames] = useState(() =>
    Math.min(clampFrames(initialFrames), MAX_FRAMES - 1)
  );
  const [compare, setCompare] = useState(initialCompare);
  const player = useStepPlayer(references.length);
  const stageRef = useRef<HTMLDivElement>(null);
  const algorithmLabelId = useId();

  const simulations = useMemo<Simulation[]>(() => {
    const primary = simulate(algorithm, references, frames);
    return compare
      ? [primary, simulate(algorithm, references, frames + 1)]
      : [primary];
  }, [algorithm, references, frames, compare]);

  useFlipAnimation(
    stageRef,
    `${algorithm}:${frames}:${compare}:${references.join(",")}:${player.position}`
  );

  const { position, goTo } = player;
  const total = references.length;
  const atEnd = position >= total;

  const applyReference = (raw: string) => {
    const parsed = parseReferenceString(raw);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(null);
    setReferences(parsed.pages);
    setDraft(parsed.pages.join(" "));
    player.reset();
  };

  const handleSubmit = (event: TargetedEvent<HTMLFormElement>) => {
    event.preventDefault();
    applyReference(draft);
  };

  const changeConfig = (update: () => void) => {
    update();
    player.reset();
  };

  const handleKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target && FORM_TAGS.has(target.tagName)) return;
    const moves: Record<string, number> = {
      ArrowLeft: position - 1,
      ArrowRight: position + 1,
      Home: 0,
      End: total,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    goTo(moves[event.key]);
  };

  const status = statusText(simulations, position, error);

  return (
    <div
      class="not-prose border-border bg-background text-foreground my-8 rounded-xl border p-3 sm:p-5"
      data-pagefind-ignore
      role="group"
      aria-label="페이지 교체 알고리즘 시뮬레이터"
      onKeyDown={handleKeyDown}
    >
      <form class="flex flex-wrap items-end gap-2" onSubmit={handleSubmit}>
        <label class="flex min-w-0 flex-1 basis-56 flex-col gap-1 text-xs">
          참조열 (공백이나 쉼표로 구분)
          <input
            class={`${inputClass} w-full`}
            name="reference"
            value={draft}
            spellcheck={false}
            autocomplete="off"
            aria-invalid={error ? true : undefined}
            onInput={event => setDraft(event.currentTarget.value)}
          />
        </label>
        <div class="flex gap-2">
          <button type="submit" class={primaryButton}>
            적용
          </button>
          <button
            type="button"
            class={secondaryButton}
            onClick={() => applyReference(DEFAULT_REFERENCE)}
          >
            글의 예시
          </button>
        </div>
      </form>

      <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        <div class="flex flex-col gap-1 text-xs">
          <span id={algorithmLabelId}>알고리즘</span>
          <div
            class="flex flex-wrap gap-1"
            role="group"
            aria-labelledby={algorithmLabelId}
          >
            {ALGORITHMS.map(option => (
              <button
                key={option}
                type="button"
                aria-pressed={option === algorithm}
                class={option === algorithm ? primaryButton : secondaryButton}
                onClick={() => changeConfig(() => setAlgorithm(option))}
              >
                {ALGORITHM_LABELS[option]}
              </button>
            ))}
          </div>
        </div>
        <label class="flex flex-col gap-1 text-xs">
          프레임 수
          <select
            name="frames"
            class={inputClass}
            value={frames}
            onChange={event =>
              changeConfig(() =>
                setFrames(Number(event.currentTarget.value) || DEFAULT_FRAMES)
              )
            }
          >
            {FRAME_OPTIONS.map(option => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <label class="flex items-center gap-2 py-1.5 text-sm">
          <input
            type="checkbox"
            name="compare"
            class="accent-accent size-4"
            checked={compare}
            onChange={event =>
              changeConfig(() => setCompare(event.currentTarget.checked))
            }
          />
          {frames}개와 {frames + 1}개 나란히 비교
        </label>
      </div>

      <div
        class="mt-4 flex flex-wrap items-center gap-2"
        role="group"
        aria-label="단계 이동"
      >
        <button
          type="button"
          class={secondaryButton}
          disabled={position === 0}
          onClick={() => goTo(0)}
        >
          처음
        </button>
        <button
          type="button"
          class={secondaryButton}
          disabled={position === 0}
          onClick={() => goTo(position - 1)}
        >
          이전
        </button>
        <button
          type="button"
          class={primaryButton}
          aria-pressed={player.playing}
          onClick={player.togglePlay}
        >
          {player.playing ? "일시정지" : atEnd ? "다시 재생" : "자동 재생"}
        </button>
        <button
          type="button"
          class={secondaryButton}
          disabled={atEnd}
          onClick={() => goTo(position + 1)}
        >
          다음
        </button>
        <button
          type="button"
          class={secondaryButton}
          disabled={atEnd}
          onClick={() => goTo(total)}
        >
          끝
        </button>
        <span class="text-muted-foreground font-mono text-sm">
          단계 {position} / {total}
        </span>
      </div>

      <div class="mt-3">
        <ReferenceTimeline
          references={references}
          position={position}
          onSelect={goTo}
        />
      </div>

      <p
        class={`mt-3 min-h-6 text-sm wrap-break-word ${error ? "text-red-600 dark:text-red-400" : ""}`}
        role="status"
        aria-live="polite"
      >
        {status}
      </p>

      <div
        ref={stageRef}
        class={`mt-3 grid gap-3 ${compare ? "sm:grid-cols-2" : ""}`}
      >
        {simulations.map(simulation => (
          <SimulationPanel
            key={simulation.frameCount}
            id={`f${simulation.frameCount}`}
            simulation={simulation}
            position={position}
          />
        ))}
      </div>

      {compare && atEnd && <CompareSummary simulations={simulations} />}

      <p class="text-muted-foreground mt-3 text-xs">
        위젯 안에서 왼쪽/오른쪽 화살표 키로 한 단계씩, Home/End로 처음과 끝으로
        이동합니다. 참조열 칸을 누르면 그 접근까지 바로 실행합니다.
      </p>
    </div>
  );
}

function statusText(
  simulations: readonly Simulation[],
  position: number,
  error: string | null
): string {
  if (error) return error;
  if (position === 0) {
    return "다음 또는 자동 재생을 눌러 참조열을 한 접근씩 실행해 보세요.";
  }
  const [primary, secondary] = simulations;
  const first = describeStep(primary.steps[position - 1]);
  if (!secondary) return first;
  const other = secondary.steps[position - 1];
  const otherResult = other.hit ? "적중" : "폴트";
  return `${first} | 프레임 ${secondary.frameCount}개: ${otherResult}`;
}

function CompareSummary({
  simulations,
}: {
  simulations: readonly Simulation[];
}) {
  const [fewer, more] = simulations;
  if (!more) return null;
  const anomaly = isBeladyAnomaly(fewer, more);
  const verdict = anomaly
    ? "프레임을 늘렸는데 폴트가 늘었습니다. Belady 모순입니다."
    : more.totalFaults < fewer.totalFaults
      ? "프레임을 늘리자 폴트가 줄었습니다."
      : "프레임을 늘려도 폴트 수가 같습니다.";
  return (
    <p
      class={`mt-3 rounded-lg border px-3 py-2 text-sm ${
        anomaly
          ? "border-red-500/60 bg-red-500/10"
          : "border-accent/60 bg-accent/10"
      }`}
    >
      프레임 {fewer.frameCount}개 폴트 <strong>{fewer.totalFaults}회</strong>,
      프레임 {more.frameCount}개 폴트 <strong>{more.totalFaults}회</strong>.{" "}
      {verdict}
    </p>
  );
}
