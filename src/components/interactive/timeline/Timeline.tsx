import type { TargetedKeyboardEvent, TargetedMouseEvent } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { primaryButton, secondaryButton } from "../controls";
import { useStepPlayer } from "../useStepPlayer";
import {
  dangersAt,
  eventsAt,
  formatSeconds,
  type TimelineScenario,
} from "./timelineModel";
import {
  Axis,
  AXIS_HEIGHT,
  Cursor,
  DangerOverlay,
  FactGrid,
  LANE_HEIGHT,
  LaneSummary,
  LaneTrack,
  Legend,
} from "./TimelineViews";

const FORM_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);
const PLAY_INTERVAL_MS = 800;
/** Keep the cursor this far from the edge of the scrolled track. */
const SCROLL_MARGIN_PX = 48;

type Props = {
  scenario: TimelineScenario;
  /** What the timeline shows, read by screen readers. */
  label: string;
};

function nearestStopIndex(stops: readonly number[], time: number): number {
  return stops.reduce(
    (best, stop, index) =>
      Math.abs(stop - time) < Math.abs(stops[best] - time) ? index : best,
    0
  );
}

/** Text for the live region: the cursor time, its events and dangers. */
function describeMoment(scenario: TimelineScenario, time: number): string {
  const events = scenario.lanes.flatMap(lane =>
    eventsAt(lane, time).map(event => `${lane.label}: ${event.label}`)
  );
  const dangers = dangersAt(scenario, time).map(zone => `위험: ${zone.label}`);
  const parts = [...events, ...dangers];
  return parts.length > 0 ? parts.join(" / ") : "이 시각에 새 이벤트 없음";
}

/**
 * Draws a time axis with one row per lane, danger zones and a cursor that
 * steps over the scenario's stops. It holds no domain logic of its own.
 */
export default function Timeline({ scenario, label }: Props) {
  const { stops, duration, lanes, pixelsPerSecond } = scenario;
  const total = stops.length - 1;
  const player = useStepPlayer(total, PLAY_INTERVAL_MS);
  const { goTo } = player;
  const position = Math.min(player.position, total);
  const time = stops[position];
  const atEnd = position >= total;
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastTimeRef = useRef(time);

  useEffect(() => {
    // A new scenario keeps the cursor near the time the reader was looking at.
    const index = nearestStopIndex(stops, lastTimeRef.current);
    if (index !== player.position) goTo(index);
  }, [scenario]);

  useEffect(() => {
    lastTimeRef.current = time;
  }, [time]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const content = scroller.firstElementChild as HTMLElement | null;
    if (!content) return;
    const x = (time / duration) * content.offsetWidth;
    const left = scroller.scrollLeft;
    const right = left + scroller.clientWidth;
    if (x < left + SCROLL_MARGIN_PX || x > right - SCROLL_MARGIN_PX) {
      scroller.scrollLeft = Math.max(0, x - scroller.clientWidth / 2);
    }
  }, [time, duration]);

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

  const handleTrackClick = (event: TargetedMouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const clicked = ((event.clientX - rect.left) / rect.width) * duration;
    goTo(nearestStopIndex(stops, clicked));
  };

  return (
    <div
      class="mt-4 grid grid-cols-1 gap-3"
      role="region"
      aria-label={label}
      onKeyDown={handleKeyDown}
    >
      <FactGrid facts={scenario.facts} />

      <div
        class="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="시각 이동"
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
          t = {formatSeconds(time)}
        </span>
      </div>

      <input
        type="range"
        class="accent-accent w-full"
        min={0}
        max={total}
        value={position}
        aria-label="현재 시각"
        aria-valuetext={`t = ${formatSeconds(time)}`}
        onInput={event => goTo(Number(event.currentTarget.value))}
      />

      <p
        class="border-accent/60 bg-accent/10 min-h-10 rounded-md border px-3 py-2 text-sm wrap-break-word"
        role="status"
        aria-live="polite"
      >
        <span class="font-mono font-bold">t = {formatSeconds(time)}</span>{" "}
        {describeMoment(scenario, time)}
      </p>

      <div class="border-border flex rounded-lg border">
        <div class="border-border w-24 shrink-0 border-r sm:w-36">
          <div class={`border-border ${AXIS_HEIGHT} border-b`} />
          {lanes.map(lane => (
            <div
              key={lane.id}
              class={`border-border/60 flex ${LANE_HEIGHT} items-center border-b px-1.5 text-[11px] leading-tight wrap-break-word sm:text-xs`}
            >
              {lane.label}
            </div>
          ))}
        </div>
        <div
          ref={scrollRef}
          class="min-w-0 flex-1 overflow-x-auto"
          tabIndex={0}
          aria-label="시간축 그림, 가로로 스크롤됩니다. 같은 내용이 아래 상태 요약에 글로 나옵니다."
        >
          <div
            class="relative mx-3 cursor-pointer"
            style={{ minWidth: `${Math.ceil(duration * pixelsPerSecond)}px` }}
            onClick={handleTrackClick}
          >
            <Axis duration={duration} pixelsPerSecond={pixelsPerSecond} />
            {lanes.map(lane => (
              <LaneTrack key={lane.id} lane={lane} duration={duration} />
            ))}
            <DangerOverlay zones={scenario.dangers} duration={duration} />
            <Cursor time={time} duration={duration} />
          </div>
        </div>
      </div>

      <Legend />

      <div>
        <p class="mb-1 text-xs">t = {formatSeconds(time)}의 각 행 상태</p>
        <LaneSummary lanes={lanes} time={time} />
      </div>

      <p class="text-muted-foreground text-xs">
        위젯 안에서 왼쪽/오른쪽 화살표 키로 이벤트 시각을 하나씩, Home/End로
        처음과 끝으로 이동합니다. 시간축을 누르면 가까운 시각으로 갑니다.
      </p>
    </div>
  );
}
