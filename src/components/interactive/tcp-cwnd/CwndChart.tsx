import type { TargetedMouseEvent } from "preact";
import {
  RWND_SEGMENTS,
  type CwndRun,
  type LossKind,
  type Phase,
  type RoundPoint,
} from "./cwndTypes";

export const CHART_HEIGHT = 260;
const PAD = { left: 34, right: 12, top: 22, bottom: 40 } as const;
const STRIP_GAP = 4;
const STRIP_HEIGHT = 6;
const TARGET_Y_TICKS = 4;
const DOT_RADIUS = 2.5;
const CURSOR_RADIUS = 5;
/** Leave this much room above the highest value. */
const HEADROOM = 1.08;

export const PHASE_FILLS: Readonly<Record<Phase, string>> = {
  "slow-start": "fill-sky-500 dark:fill-sky-400",
  startup: "fill-sky-500 dark:fill-sky-400",
  "congestion-avoidance": "fill-accent",
  "probe-bw": "fill-accent",
  "fast-recovery": "fill-amber-500 dark:fill-amber-400",
  drain: "fill-amber-500 dark:fill-amber-400",
  "probe-rtt": "fill-violet-500 dark:fill-violet-400",
};

export const LOSS_STROKES: Readonly<Record<LossKind, string>> = {
  dupack: "stroke-amber-500 dark:stroke-amber-400",
  timeout: "stroke-red-500 dark:stroke-red-400",
};

export const SSTHRESH_STROKE = "stroke-red-500 dark:stroke-red-400";
export const COMPARE_STROKE = "stroke-fuchsia-600 dark:stroke-fuchsia-400";

type Props = {
  run: CwndRun;
  compare: CwndRun | null;
  cursor: number;
  width: number;
  onRoundClick: (round: number) => void;
};

/** A round, readable step (1, 2, 5 x 10^n) for about TARGET_Y_TICKS ticks. */
export function niceStep(max: number): number {
  const raw = max / TARGET_Y_TICKS;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find(factor => factor * magnitude >= raw) ?? 10;
  return step * magnitude;
}

/**
 * ssthresh "as high as rwnd" means no limit yet; drawing it would only
 * squash the cwnd line, so it stays off the chart (the summary shows it).
 */
function drawnSsthresh(point: RoundPoint): number | null {
  return point.ssthresh === null || point.ssthresh >= RWND_SEGMENTS
    ? null
    : point.ssthresh;
}

function chartMax(run: CwndRun, compare: CwndRun | null): number {
  const values = [run, compare]
    .flatMap(item => item?.points ?? [])
    .flatMap(point => [point.cwnd, drawnSsthresh(point) ?? 0]);
  const max = Math.max(...values, run.bdp ?? 0, 1) * HEADROOM;
  const step = niceStep(max);
  return Math.ceil(max / step) * step;
}

function linePath(
  points: readonly RoundPoint[],
  x: (round: number) => number,
  y: (value: number) => number
): string {
  return points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${x(point.round).toFixed(1)},${y(point.cwnd).toFixed(1)}`
    )
    .join("");
}

/** ssthresh as a step line; a change shows from the round it applies to. */
function ssthreshPath(
  points: readonly RoundPoint[],
  x: (round: number) => number,
  y: (value: number) => number,
  half: number
): string {
  return points
    .map((point, index) => {
      const level = drawnSsthresh(point);
      if (level === null) return "";
      const left = x(point.round) - half;
      const right = x(point.round) + half;
      const joined = index > 0 && drawnSsthresh(points[index - 1]) !== null;
      return `${joined ? "L" : "M"}${left.toFixed(1)},${y(level).toFixed(1)}H${right.toFixed(1)}`;
    })
    .join("");
}

function xTickStep(rounds: number): number {
  return rounds > 50 ? 10 : 5;
}

function LossMarker({ x, kind }: { x: number; kind: LossKind }) {
  const top = PAD.top - 12;
  const size = 4.5;
  return (
    <g class={LOSS_STROKES[kind]} stroke-width={2} fill="none">
      {kind === "dupack" ? (
        <path
          d={`M${x - size},${top - size}L${x + size},${top - size}L${x},${top + size}Z`}
          class="fill-amber-500 dark:fill-amber-400"
          stroke-linejoin="round"
        />
      ) : (
        <path
          d={`M${x - size},${top - size}L${x + size},${top + size}M${x + size},${top - size}L${x - size},${top + size}`}
          stroke-linecap="round"
        />
      )}
    </g>
  );
}

/**
 * cwnd per round as an SVG line chart. Rounds after the cursor are faded so
 * step playback reads as the line being drawn.
 */
export default function CwndChart({
  run,
  compare,
  cursor,
  width,
  onRoundClick,
}: Props) {
  const { points } = run;
  const rounds = points.length;
  const plotWidth = Math.max(width - PAD.left - PAD.right, 1);
  const plotHeight = CHART_HEIGHT - PAD.top - PAD.bottom;
  const step = plotWidth / Math.max(rounds - 1, 1);
  const max = chartMax(run, compare);
  const x = (round: number) => PAD.left + round * step;
  const y = (value: number) => PAD.top + plotHeight * (1 - value / max);
  const plotBottom = PAD.top + plotHeight;
  const stripTop = plotBottom + STRIP_GAP;
  const yStep = niceStep(max);
  const yTicks = Array.from(
    { length: Math.floor(max / yStep) + 1 },
    (_, index) => index * yStep
  );
  const xStep = xTickStep(rounds);
  const xTicks = Array.from(
    { length: Math.floor((rounds - 1) / xStep) + 1 },
    (_, index) => index * xStep
  );
  const shown = points.slice(0, cursor + 1);
  const rest = points.slice(cursor);
  const current = points[cursor];
  const compareCurrent = compare?.points[cursor];

  const handleClick = (event: TargetedMouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const localX = ((event.clientX - rect.left) / rect.width) * width;
    const round = Math.round((localX - PAD.left) / step);
    onRoundClick(Math.min(rounds - 1, Math.max(0, round)));
  };

  return (
    <svg
      width={width}
      height={CHART_HEIGHT}
      viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
      class="block cursor-crosshair touch-manipulation select-none"
      aria-hidden="true"
      onClick={handleClick}
    >
      {yTicks.map(tick => (
        <g key={tick}>
          <line
            x1={PAD.left}
            x2={width - PAD.right}
            y1={y(tick)}
            y2={y(tick)}
            class="stroke-border"
            stroke-width={1}
          />
          <text
            x={PAD.left - 5}
            y={y(tick) + 3.5}
            text-anchor="end"
            class="fill-muted-foreground text-[10px]"
          >
            {tick}
          </text>
        </g>
      ))}
      {xTicks.map(tick => (
        <text
          key={tick}
          x={x(tick)}
          y={stripTop + STRIP_HEIGHT + 13}
          text-anchor="middle"
          class="fill-muted-foreground text-[10px]"
        >
          {tick}
        </text>
      ))}
      <text
        x={width - PAD.right}
        y={CHART_HEIGHT - 3}
        text-anchor="end"
        class="fill-muted-foreground text-[10px]"
      >
        라운드(RTT)
      </text>
      <text x={2} y={11} class="fill-muted-foreground text-[10px]">
        세그먼트
      </text>

      {points.map(point => (
        <rect
          key={point.round}
          x={x(point.round) - step / 2}
          y={stripTop}
          width={Math.max(step, 1)}
          height={STRIP_HEIGHT}
          class={PHASE_FILLS[point.phase]}
          opacity={point.round <= cursor ? 0.9 : 0.3}
        />
      ))}

      {points
        .filter(point => point.loss !== null)
        .map(point => (
          <g key={`loss-${point.round}`}>
            <line
              x1={x(point.round)}
              x2={x(point.round)}
              y1={PAD.top - 4}
              y2={plotBottom}
              class={LOSS_STROKES[point.loss ?? "dupack"]}
              stroke-width={1}
              stroke-dasharray="2 3"
              opacity={0.7}
            />
            <LossMarker x={x(point.round)} kind={point.loss ?? "dupack"} />
          </g>
        ))}

      {run.bdp !== null && (
        <g>
          <line
            x1={PAD.left}
            x2={width - PAD.right}
            y1={y(run.bdp)}
            y2={y(run.bdp)}
            class="stroke-muted-foreground"
            stroke-width={1.5}
            stroke-dasharray="1 4"
            stroke-linecap="round"
          />
          <text
            x={PAD.left + 4}
            y={y(run.bdp) - 4}
            class="fill-muted-foreground text-[10px]"
          >
            BDP {run.bdp}
          </text>
        </g>
      )}

      <path
        d={ssthreshPath(points, x, y, step / 2)}
        fill="none"
        class={SSTHRESH_STROKE}
        stroke-width={1.5}
        stroke-dasharray="5 4"
      />

      {compare && (
        <path
          d={linePath(compare.points, x, y)}
          fill="none"
          class={COMPARE_STROKE}
          stroke-width={1.75}
          stroke-dasharray="6 3"
          stroke-linejoin="round"
        />
      )}

      <path
        d={linePath(rest, x, y)}
        fill="none"
        class="stroke-foreground"
        stroke-width={2}
        stroke-linejoin="round"
        opacity={0.25}
      />
      <path
        d={linePath(shown, x, y)}
        fill="none"
        class="stroke-foreground"
        stroke-width={2}
        stroke-linejoin="round"
      />
      {shown.map(point => (
        <circle
          key={point.round}
          cx={x(point.round)}
          cy={y(point.cwnd)}
          r={DOT_RADIUS}
          class={PHASE_FILLS[point.phase]}
        />
      ))}

      <line
        x1={x(cursor)}
        x2={x(cursor)}
        y1={PAD.top - 4}
        y2={stripTop + STRIP_HEIGHT}
        class="stroke-foreground"
        stroke-width={1}
        opacity={0.5}
      />
      {compareCurrent && (
        <circle
          cx={x(cursor)}
          cy={y(compareCurrent.cwnd)}
          r={CURSOR_RADIUS - 1}
          class={`fill-background ${COMPARE_STROKE}`}
          stroke-width={2}
        />
      )}
      {current && (
        <circle
          cx={x(cursor)}
          cy={y(current.cwnd)}
          r={CURSOR_RADIUS}
          class={`stroke-foreground ${PHASE_FILLS[current.phase]}`}
          stroke-width={2}
        />
      )}
    </svg>
  );
}
