import {
  COMPARE_STROKE,
  LOSS_STROKES,
  PHASE_FILLS,
  SSTHRESH_STROKE,
} from "./CwndChart";
import {
  ALGORITHM_LABELS,
  formatSegments as f,
  LOSS_LABELS,
  PHASE_LABELS,
  type CwndRun,
  type Phase,
  type RoundPoint,
} from "./cwndTypes";

function LineSample({ stroke, dash }: { stroke: string; dash?: string }) {
  return (
    <svg width="22" height="8" aria-hidden="true" class="shrink-0">
      <line
        x1="1"
        x2="21"
        y1="4"
        y2="4"
        class={stroke}
        stroke-width="2"
        stroke-dasharray={dash}
      />
    </svg>
  );
}

function PhaseSample({ phase }: { phase: Phase }) {
  return (
    <svg width="10" height="10" aria-hidden="true" class="shrink-0">
      <circle cx="5" cy="5" r="4" class={PHASE_FILLS[phase]} />
    </svg>
  );
}

const LOSS_BASED_PHASES: readonly Phase[] = [
  "slow-start",
  "congestion-avoidance",
  "fast-recovery",
];
const BBR_PHASES: readonly Phase[] = [
  "startup",
  "drain",
  "probe-bw",
  "probe-rtt",
];

export function CwndLegend({
  run,
  compare,
}: {
  run: CwndRun;
  compare: CwndRun | null;
}) {
  const bbr = run.algorithm === "bbr";
  const phases = bbr ? BBR_PHASES : LOSS_BASED_PHASES;
  const item = "flex items-center gap-1.5";
  return (
    <ul class="text-muted-foreground flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs">
      <li class={item}>
        <LineSample stroke="stroke-foreground" />
        {bbr ? "in flight (BBR)" : `cwnd (${ALGORITHM_LABELS[run.algorithm]})`}
      </li>
      {!bbr && (
        <li class={item}>
          <LineSample stroke={SSTHRESH_STROKE} dash="5 4" />
          ssthresh
        </li>
      )}
      {compare && (
        <li class={item}>
          <LineSample stroke={COMPARE_STROKE} dash="6 3" />
          비교: {ALGORITHM_LABELS[compare.algorithm]}
        </li>
      )}
      {run.bdp !== null && (
        <li class={item}>
          <LineSample stroke="stroke-muted-foreground" dash="1 4" />
          BDP (그 위는 큐)
        </li>
      )}
      {phases.map(phase => (
        <li key={phase} class={item}>
          <PhaseSample phase={phase} />
          {PHASE_LABELS[phase]}
        </li>
      ))}
      <li class={item}>
        <svg width="12" height="10" aria-hidden="true">
          <path d="M2,1L10,1L6,9Z" class="fill-amber-500 dark:fill-amber-400" />
        </svg>
        3 dup ACK
      </li>
      <li class={item}>
        <svg width="12" height="10" aria-hidden="true">
          <path
            d="M2,1L10,9M10,1L2,9"
            class={LOSS_STROKES.timeout}
            stroke-width="2"
            stroke-linecap="round"
          />
        </svg>
        RTO
      </li>
    </ul>
  );
}

function ssthreshText(point: RoundPoint): string {
  return point.ssthresh === null ? "-" : f(point.ssthresh);
}

/** The round under the cursor: numbers, phase and what happens. */
export function RoundSummary({
  point,
  comparePoint,
  compareAlgorithm,
  bbr,
}: {
  point: RoundPoint;
  comparePoint: RoundPoint | null;
  compareAlgorithm: string | null;
  bbr: boolean;
}) {
  const facts = [
    { label: "라운드", value: String(point.round) },
    { label: bbr ? "in flight" : "cwnd", value: f(point.cwnd) },
    { label: "ssthresh", value: ssthreshText(point) },
    { label: "단계", value: PHASE_LABELS[point.phase] },
  ];
  return (
    <div class="grid gap-2">
      <dl class="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {facts.map(fact => (
          <div
            key={fact.label}
            class="border-border bg-muted/40 min-w-0 rounded-md border px-2 py-1"
          >
            <dt class="text-muted-foreground text-[11px]">{fact.label}</dt>
            <dd class="font-mono text-sm wrap-break-word">{fact.value}</dd>
          </div>
        ))}
      </dl>
      <div
        class="border-accent/60 bg-accent/10 min-h-16 rounded-md border px-3 py-2 text-sm wrap-break-word"
        role="status"
        aria-live="polite"
      >
        <p>
          <span class="font-mono font-bold">
            라운드 {point.round} · {bbr ? "in flight" : "cwnd"} {f(point.cwnd)}
            {bbr ? "" : ` · ssthresh ${ssthreshText(point)}`}
          </span>{" "}
          {point.note}
        </p>
        {point.event && <p class="mt-1 font-semibold">{point.event}</p>}
        {comparePoint && compareAlgorithm && (
          <p class="text-muted-foreground mt-1 text-xs">
            비교({compareAlgorithm}): cwnd {f(comparePoint.cwnd)}
            {comparePoint.ssthresh === null
              ? ""
              : `, ssthresh ${f(comparePoint.ssthresh)}`}
            , {PHASE_LABELS[comparePoint.phase]}
          </p>
        )}
      </div>
    </div>
  );
}

/** Every round as a table, for reading the exact numbers. */
export function RoundTable({
  run,
  compare,
}: {
  run: CwndRun;
  compare: CwndRun | null;
}) {
  const bbr = run.algorithm === "bbr";
  const cell = "border-border border-b px-2 py-0.5";
  return (
    <details class="text-sm">
      <summary class="cursor-pointer text-xs">라운드별 값 표 보기</summary>
      <div class="mt-2 max-h-72 overflow-auto">
        <table class="w-full border-collapse text-left font-mono text-xs">
          <thead>
            <tr>
              <th class={cell}>라운드</th>
              <th class={cell}>단계</th>
              <th class={cell}>{bbr ? "in flight" : "cwnd"}</th>
              {!bbr && <th class={cell}>ssthresh</th>}
              <th class={cell}>손실</th>
              {compare && (
                <th class={cell}>{ALGORITHM_LABELS[compare.algorithm]}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {run.points.map(point => (
              <tr key={point.round}>
                <td class={cell}>{point.round}</td>
                <td class={cell}>{PHASE_LABELS[point.phase]}</td>
                <td class={cell}>{f(point.cwnd)}</td>
                {!bbr && <td class={cell}>{ssthreshText(point)}</td>}
                <td class={cell}>
                  {point.loss ? LOSS_LABELS[point.loss] : ""}
                </td>
                {compare && (
                  <td class={cell}>
                    {f(compare.points[point.round]?.cwnd ?? 0)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
