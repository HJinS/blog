import {
  HASH_SPACE,
  SERVER_NAMES,
  vnodeLabel,
  type AdditionRow,
  type KeyAssignment,
  type RingPoint,
} from "./hashRingModel";

type Tone = {
  readonly fill: string;
  readonly stroke: string;
  readonly bg: string;
};

/** One color per server name, readable on light and dark. */
const SERVER_TONES: Readonly<Record<string, Tone>> = {
  A: {
    fill: "fill-sky-500 dark:fill-sky-400",
    stroke: "stroke-sky-500 dark:stroke-sky-400",
    bg: "bg-sky-500 dark:bg-sky-400",
  },
  B: {
    fill: "fill-amber-500 dark:fill-amber-400",
    stroke: "stroke-amber-500 dark:stroke-amber-400",
    bg: "bg-amber-500 dark:bg-amber-400",
  },
  C: {
    fill: "fill-violet-500 dark:fill-violet-400",
    stroke: "stroke-violet-500 dark:stroke-violet-400",
    bg: "bg-violet-500 dark:bg-violet-400",
  },
  D: {
    fill: "fill-rose-500 dark:fill-rose-400",
    stroke: "stroke-rose-500 dark:stroke-rose-400",
    bg: "bg-rose-500 dark:bg-rose-400",
  },
  E: {
    fill: "fill-teal-500 dark:fill-teal-400",
    stroke: "stroke-teal-500 dark:stroke-teal-400",
    bg: "bg-teal-500 dark:bg-teal-400",
  },
  F: {
    fill: "fill-orange-600 dark:fill-orange-400",
    stroke: "stroke-orange-600 dark:stroke-orange-400",
    bg: "bg-orange-600 dark:bg-orange-400",
  },
  G: {
    fill: "fill-fuchsia-500 dark:fill-fuchsia-400",
    stroke: "stroke-fuchsia-500 dark:stroke-fuchsia-400",
    bg: "bg-fuchsia-500 dark:bg-fuchsia-400",
  },
  H: {
    fill: "fill-lime-600 dark:fill-lime-400",
    stroke: "stroke-lime-600 dark:stroke-lime-400",
    bg: "bg-lime-600 dark:bg-lime-400",
  },
};

export function serverTone(server: string): Tone {
  return SERVER_TONES[server] ?? SERVER_TONES[SERVER_NAMES[0]];
}

export function percent(value: number, digits = 0): string {
  return `${(value * 100).toFixed(digits)}%`;
}

/** Position on the 0~100 scale the post uses for its toy ring. */
export function ringScale(hash: number): string {
  return ((hash / HASH_SPACE) * 100).toFixed(1);
}

const SIZE = 300;
const CENTER = SIZE / 2;
const ARC_RADIUS = 112;
const ARC_WIDTH = 12;
const KEY_RADIUS = 88;
const LABEL_RADIUS = 136;
/** Label every vnode only when there are few of them. */
const MAX_LABELLED_POINTS = 12;
const MANY_KEYS = 200;

function angle(hash: number): number {
  return (hash / HASH_SPACE) * 2 * Math.PI - Math.PI / 2;
}

function polar(radius: number, theta: number): [number, number] {
  return [CENTER + radius * Math.cos(theta), CENTER + radius * Math.sin(theta)];
}

/** The arc that ends at `point`: every hash in it belongs to its server. */
function arcPath(from: number, to: number): string {
  const start = angle(from);
  const span = (((to - from) % HASH_SPACE) + HASH_SPACE) % HASH_SPACE;
  const end = start + (span / HASH_SPACE) * 2 * Math.PI;
  const [x1, y1] = polar(ARC_RADIUS, start);
  const [x2, y2] = polar(ARC_RADIUS, end);
  const large = span > HASH_SPACE / 2 ? 1 : 0;
  return `M${x1.toFixed(2)},${y1.toFixed(2)}A${ARC_RADIUS},${ARC_RADIUS} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)}`;
}

export function RingFigure({
  ring,
  assignments,
  moved,
  label,
  caption,
}: {
  ring: readonly RingPoint[];
  assignments: readonly KeyAssignment[];
  moved: ReadonlySet<string>;
  label: string;
  caption: string;
}) {
  const labelled = ring.length <= MAX_LABELLED_POINTS;
  const onePointEach = ring.every(point => point.replica === 0);
  const keyRadius = assignments.length > MANY_KEYS ? 1.4 : 2.2;
  return (
    <svg
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      class="mx-auto block w-full max-w-[340px]"
      role="img"
      aria-label={label}
    >
      {ring.length === 1 ? (
        <circle
          cx={CENTER}
          cy={CENTER}
          r={ARC_RADIUS}
          fill="none"
          class={serverTone(ring[0].server).stroke}
          stroke-width={ARC_WIDTH}
          opacity={0.35}
        />
      ) : (
        ring.map((point, index) => (
          <path
            key={`arc-${point.server}-${point.replica}`}
            d={arcPath(
              ring[(index - 1 + ring.length) % ring.length].position,
              point.position
            )}
            fill="none"
            class={serverTone(point.server).stroke}
            stroke-width={ARC_WIDTH}
            opacity={0.35}
          />
        ))
      )}
      {ring.map(point => {
        const theta = angle(point.position);
        const [x1, y1] = polar(ARC_RADIUS - ARC_WIDTH, theta);
        const [x2, y2] = polar(ARC_RADIUS + ARC_WIDTH / 2 + 3, theta);
        return (
          <line
            key={`tick-${point.server}-${point.replica}`}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            class={serverTone(point.server).stroke}
            stroke-width={labelled ? 2.5 : 1}
          />
        );
      })}
      {labelled &&
        ring.map(point => {
          const [x, y] = polar(LABEL_RADIUS, angle(point.position));
          return (
            <text
              key={`label-${point.server}-${point.replica}`}
              x={x}
              y={y + 4}
              text-anchor="middle"
              class="fill-foreground text-[11px] font-bold"
            >
              {onePointEach
                ? point.server
                : vnodeLabel(point.server, point.replica)}
            </text>
          );
        })}
      {assignments.map(item => {
        const [x, y] = polar(KEY_RADIUS, angle(item.hash));
        const wasMoved = moved.has(item.key);
        return (
          <circle
            key={item.key}
            cx={x}
            cy={y}
            r={wasMoved ? keyRadius + 1.6 : keyRadius}
            class={`${serverTone(item.server).fill} ${wasMoved ? "stroke-foreground" : ""}`}
            stroke-width={wasMoved ? 1.2 : 0}
          />
        );
      })}
      <text
        x={CENTER}
        y={CENTER - 4}
        text-anchor="middle"
        class="fill-foreground text-[12px] font-bold"
      >
        {caption}
      </text>
      <text
        x={CENTER}
        y={CENTER + 13}
        text-anchor="middle"
        class="fill-muted-foreground text-[10px]"
      >
        0 = 맨 위, 시계 방향
      </text>
    </svg>
  );
}

export function LoadBars({
  servers,
  counts,
  shares,
  capacity,
}: {
  servers: readonly string[];
  counts: readonly number[];
  shares: readonly number[];
  capacity: number | null;
}) {
  const total = counts.reduce((sum, value) => sum + value, 0);
  const mean = servers.length === 0 ? 0 : total / servers.length;
  const scale = Math.max(...counts, capacity ?? 0, 1);
  const position = (value: number) => `${(value / scale) * 100}%`;
  return (
    <ul class="m-0 grid list-none gap-1.5 p-0" aria-label="서버별 부하">
      {servers.map((server, index) => (
        <li
          key={server}
          class="grid grid-cols-[1.5rem_1fr_auto] items-center gap-2 text-xs"
        >
          <span class="font-mono font-bold">{server}</span>
          <span class="bg-muted relative h-4 overflow-hidden rounded-sm">
            <span
              class={`absolute inset-y-0 left-0 ${serverTone(server).bg}`}
              style={{ width: position(counts[index]) }}
            />
            <span
              class="bg-foreground absolute inset-y-0 w-0.5"
              style={{ left: position(mean) }}
              title="평균"
            />
            {capacity !== null && (
              <span
                class="absolute inset-y-0 w-0.5 bg-red-500"
                style={{ left: position(capacity) }}
                title="상한"
              />
            )}
          </span>
          <span class="font-mono whitespace-nowrap">
            {counts[index]}개 · 링 {percent(shares[index])}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One cell per key; filled cells are keys that changed server. */
export function MovedGrid({
  title,
  keys,
  moved,
  ratio,
}: {
  title: string;
  keys: readonly string[];
  moved: ReadonlySet<string>;
  ratio: number;
}) {
  return (
    <figure class="m-0 min-w-0">
      <figcaption class="mb-1 text-xs">
        {title}:{" "}
        <span class="font-mono font-bold">
          {moved.size}/{keys.length} ({percent(ratio, 1)})
        </span>
      </figcaption>
      <div class="flex flex-wrap gap-px" aria-hidden="true">
        {keys.map(key => (
          <span
            key={key}
            class={`block size-1.5 rounded-[1px] ${moved.has(key) ? "bg-red-500 dark:bg-red-400" : "bg-muted"}`}
          />
        ))}
      </div>
    </figure>
  );
}

export function AdditionTable({ rows }: { rows: readonly AdditionRow[] }) {
  const cell = "border-border border-b px-2 py-0.5";
  return (
    <table class="w-full border-collapse text-left font-mono text-xs">
      <caption class="mb-1 text-left font-sans">
        서버를 한 대 늘릴 때 이동하는 키 비율 (지금의 가상 노드 수와 키로 계산)
      </caption>
      <thead>
        <tr>
          <th class={cell}>N -&gt; N+1</th>
          <th class={cell}>hash % N</th>
          <th class={cell}>링</th>
          <th class={cell}>이상적 1/(N+1)</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.from}>
            <td class={cell}>
              {row.from} -&gt; {row.from + 1}
            </td>
            <td class={cell}>{percent(row.modulo)}</td>
            <td class={cell}>{percent(row.ring)}</td>
            <td class={cell}>{percent(row.ideal)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function KeyTable({
  assignments,
  previous,
  moved,
}: {
  assignments: readonly KeyAssignment[];
  previous: ReadonlyMap<string, string> | null;
  moved: ReadonlySet<string>;
}) {
  const cell = "border-border border-b px-2 py-0.5";
  return (
    <details class="text-sm">
      <summary class="cursor-pointer text-xs">키별 담당 서버 표 보기</summary>
      <div class="mt-2 max-h-72 overflow-auto">
        <table class="w-full border-collapse text-left font-mono text-xs">
          <thead>
            <tr>
              <th class={cell}>키</th>
              <th class={cell}>위치 (0~100)</th>
              <th class={cell}>담당</th>
              {previous && <th class={cell}>직전 담당</th>}
            </tr>
          </thead>
          <tbody>
            {assignments.map(item => (
              <tr
                key={item.key}
                class={moved.has(item.key) ? "bg-red-500/10" : undefined}
              >
                <td class={cell}>{item.key}</td>
                <td class={cell}>{ringScale(item.hash)}</td>
                <td class={cell}>
                  {item.server}
                  {item.overflow ? " (넘침)" : ""}
                </td>
                {previous && (
                  <td class={cell}>{previous.get(item.key) ?? "-"}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
