import type { TargetedKeyboardEvent } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { useFlipAnimation } from "../useFlipAnimation";
import { useStepPlayer } from "../useStepPlayer";
import type { BoardScenario, PodTone } from "./boardModel";
import { ClusterView, EventLogGroup, FactList } from "./BoardViews";
import { primaryButton, secondaryButton } from "../controls";

const FORM_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);

const LEGEND_SWATCHES: Readonly<Record<PodTone, string>> = {
  primary: "border-sky-500/70 bg-sky-500/10",
  secondary: "border-violet-500/70 bg-violet-500/10",
  neutral: "border-border bg-muted",
};

export type LegendItem = { readonly tone: PodTone; readonly label: string };

type Props = {
  scenario: BoardScenario;
  /** What the board shows, read by screen readers. */
  label: string;
  legend?: readonly LegendItem[];
};

/**
 * Draws one snapshot of a scenario with step controls, a fact list, the
 * nodes and an event log. It holds no cluster logic of its own.
 */
export default function ClusterBoard({ scenario, label, legend }: Props) {
  const { snapshots } = scenario;
  const total = snapshots.length - 1;
  const player = useStepPlayer(total);
  const { goTo, reset } = player;
  const position = Math.min(player.position, total);
  const snapshot = snapshots[position];
  const atEnd = position >= total;
  const stageRef = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    // Only a new scenario resets the player, not a new `reset` function.
    reset();
  }, [scenario]);

  useFlipAnimation(stageRef, snapshot);

  useLayoutEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [position, scenario]);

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

  return (
    <div
      class="mt-4 grid gap-3"
      role="region"
      aria-label={label}
      onKeyDown={handleKeyDown}
    >
      <div
        class="flex flex-wrap items-center gap-2"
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
          단계 {position} / {total} · {snapshot.label}
        </span>
      </div>

      <input
        type="range"
        class="accent-accent w-full"
        min={0}
        max={total}
        value={position}
        aria-label="단계"
        aria-valuetext={`${position}단계, ${snapshot.label}`}
        onInput={event => goTo(Number(event.currentTarget.value))}
      />

      <p
        class="border-accent/60 bg-accent/10 min-h-10 rounded-md border px-3 py-2 text-sm wrap-break-word"
        role="status"
        aria-live="polite"
      >
        <span class="font-mono font-bold">{snapshot.label}</span>{" "}
        {snapshot.summary}
      </p>

      <FactList facts={snapshot.facts} />

      <div ref={stageRef}>
        <ClusterView snapshot={snapshot} />
      </div>

      {legend && legend.length > 0 && (
        <ul class="text-muted-foreground flex list-none flex-wrap gap-3 p-0 text-xs">
          {legend.map(item => (
            <li key={item.label} class="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                class={`inline-block size-3 rounded-sm border ${LEGEND_SWATCHES[item.tone]}`}
              />
              {item.label}
            </li>
          ))}
          <li>테두리 강조 = 이번 단계에서 바뀐 Pod</li>
        </ul>
      )}

      <div>
        <p class="mb-1 text-xs">이벤트 로그 (현재 단계까지)</p>
        <ol
          ref={logRef}
          class="border-border grid max-h-72 list-none gap-1 overflow-y-auto rounded-lg border p-1.5"
          aria-label="이벤트 로그"
          tabIndex={0}
        >
          {snapshots.slice(0, position + 1).map((item, index) => (
            <EventLogGroup
              key={index}
              snapshot={item}
              current={index === position}
            />
          ))}
        </ol>
      </div>

      <p class="text-muted-foreground text-xs">
        보드 안에서 왼쪽/오른쪽 화살표 키로 한 단계씩, Home/End로 처음과 끝으로
        이동합니다.
      </p>
    </div>
  );
}
