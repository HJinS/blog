import type { RunSummary } from "./txEngine";
import { PRIMARY } from "./innodbLocks";
import type { IndexLine, LockLine, TxFrame } from "./txFrames";
import {
  ANOMALY_LABELS,
  DBMS_LABELS,
  errorCode,
  LEVEL_SHORT,
  sessionTone,
} from "./txLabels";
import type { Dbms, IsolationLevel, TxScenario } from "./txTypes";
import { SessionChip } from "./TxViews";

type Sessions = TxScenario["sessions"];

function LockBadge({ sessions, lock }: { sessions: Sessions; lock: LockLine }) {
  const tone = sessionTone(sessions, lock.session);
  return (
    <li
      class={`rounded border px-1 py-0.5 text-[10px] leading-tight ${tone.box} ${lock.waiting ? "border-dashed" : ""}`}
    >
      <span class="font-mono font-bold">{lock.session}</span> {lock.text}
      {lock.waiting && (
        <span class="font-semibold text-amber-700 dark:text-amber-300">
          {" "}
          대기
        </span>
      )}
    </li>
  );
}

function IndexLineView({
  sessions,
  line,
}: {
  sessions: Sessions;
  line: IndexLine;
}) {
  const name =
    line.index === PRIMARY
      ? `${line.table} PRIMARY (클러스터드 인덱스)`
      : `${line.table}.${line.index} 인덱스`;
  return (
    <div>
      <p class="mb-1 font-mono text-xs">{name}</p>
      <ol
        class="flex list-none flex-wrap items-stretch gap-1 p-0"
        aria-label={`${name}의 레코드와 갭`}
      >
        {line.slots.map((slot, index) => (
          <li
            key={index}
            class={`flex min-w-12 flex-col gap-0.5 rounded px-1 py-0.5 ${slot.kind === "gap" ? "border-border border border-dashed" : "border-foreground/40 bg-muted border"}`}
          >
            <span
              class={`text-center font-mono text-[11px] ${slot.kind === "gap" ? "text-muted-foreground" : "font-bold"}`}
            >
              {slot.kind === "gap" ? `갭 ${slot.label}` : `[${slot.label}]`}
            </span>
            {slot.locks.length > 0 && (
              <ul class="grid list-none gap-0.5 p-0">
                {slot.locks.map((lock, at) => (
                  <LockBadge key={at} sessions={sessions} lock={lock} />
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function LockPanel({
  sessions,
  frame,
  dbms,
}: {
  sessions: Sessions;
  frame: TxFrame;
  dbms: Dbms;
}) {
  const empty =
    frame.locks.length === 0 &&
    frame.sireads.length === 0 &&
    frame.edges.length === 0;
  return (
    <div class="grid gap-2">
      {empty && <p class="text-muted-foreground text-xs">잡힌 락 없음</p>}
      {frame.indexLines.map(line => (
        <IndexLineView
          key={`${line.table}|${line.index}`}
          sessions={sessions}
          line={line}
        />
      ))}
      {frame.locks.length > 0 && (
        <ul class="grid list-none gap-0.5 p-0 text-xs" aria-label="락 목록">
          {frame.locks.map((lock, index) => (
            <li key={index} class="flex flex-wrap items-center gap-1.5">
              <SessionChip sessions={sessions} id={lock.session} />
              <span class="font-mono wrap-break-word">{lock.text}</span>
              <span
                class={
                  lock.waiting
                    ? "font-semibold text-amber-700 dark:text-amber-300"
                    : "text-muted-foreground"
                }
              >
                {lock.waiting ? "대기 중" : "보유"}
              </span>
            </li>
          ))}
        </ul>
      )}
      {dbms === "postgres" && frame.sireads.length > 0 && (
        <div>
          <p class="text-muted-foreground mb-0.5 text-xs">
            SIREAD 락 (막지 않고 &quot;읽었다&quot;는 표시만 남김)
          </p>
          <ul class="flex list-none flex-wrap gap-1 p-0">
            {frame.sireads.map((lock, index) => (
              <LockBadge key={index} sessions={sessions} lock={lock} />
            ))}
          </ul>
        </div>
      )}
      {frame.edges.length > 0 && (
        <p class="text-xs">
          <span class="text-muted-foreground">rw 의존: </span>
          <span class="font-mono">
            {frame.edges.map(edge => `${edge.from} -> ${edge.to}`).join(", ")}
          </span>
        </p>
      )}
    </div>
  );
}

export function VerdictPanel({
  frame,
  final,
}: {
  frame: TxFrame;
  final: boolean;
}) {
  const { anomalies, invariant } = frame;
  return (
    <div class="grid gap-1.5 text-sm">
      <p class="text-muted-foreground text-xs">
        {final ? "최종 판정" : "지금까지 판정 (끝까지 가면 확정)"}
      </p>
      {anomalies.length === 0 ? (
        <p class="text-accent">발견된 이상 현상 없음</p>
      ) : (
        <ul class="grid list-none gap-1 p-0">
          {anomalies.map(item => (
            <li key={item.text} class="wrap-break-word">
              <span class="font-semibold text-red-600 dark:text-red-400">
                {ANOMALY_LABELS[item.kind]}
              </span>
              : {item.text}
            </li>
          ))}
        </ul>
      )}
      {invariant && (
        <p
          class={
            invariant.ok
              ? "text-accent"
              : "font-semibold text-red-600 dark:text-red-400"
          }
        >
          규칙 {invariant.ok ? "지켜짐" : "깨짐"}: {invariant.text}
        </p>
      )}
    </div>
  );
}

export type CompareCell = {
  readonly dbms: Dbms;
  readonly level: IsolationLevel;
  readonly summary: RunSummary;
};

function cellText(summary: RunSummary): string {
  const parts = [
    ...summary.anomalies.map(item => ANOMALY_LABELS[item.kind]),
    ...summary.aborted.map(
      item => `${item.session} abort (${errorCode(item.text)})`
    ),
  ];
  const unique = [...new Set(parts)];
  return unique.length === 0 ? "이상 현상 없음" : unique.join(", ");
}

/** Final outcome of the scenario under every DBMS and level it offers. */
export function CompareTable({
  cells,
  dbms,
  level,
  onSelect,
}: {
  cells: readonly CompareCell[];
  dbms: Dbms;
  level: IsolationLevel;
  onSelect: (dbms: Dbms, level: IsolationLevel) => void;
}) {
  const groups = [...new Set(cells.map(cell => cell.dbms))];
  return (
    <div class="grid gap-2 sm:grid-cols-2">
      {groups.map(group => (
        <div key={group}>
          <p class="mb-1 text-xs font-semibold">{DBMS_LABELS[group]}</p>
          <ul class="grid list-none gap-1 p-0">
            {cells
              .filter(cell => cell.dbms === group)
              .map(cell => {
                const selected = cell.dbms === dbms && cell.level === level;
                const broken =
                  cell.summary.anomalies.length > 0 ||
                  cell.summary.invariant?.ok === false;
                return (
                  <li key={cell.level}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      class={`grid w-full grid-cols-[2.5rem_minmax(0,1fr)] gap-2 rounded-md border px-2 py-1 text-left text-xs ${selected ? "border-accent ring-accent/40 ring-1" : "border-border"}`}
                      onClick={() => onSelect(cell.dbms, cell.level)}
                    >
                      <span class="font-mono font-bold" title={cell.level}>
                        {LEVEL_SHORT[cell.level]}
                      </span>
                      <span
                        class={`wrap-break-word ${broken ? "text-red-600 dark:text-red-400" : "text-accent"}`}
                      >
                        {cellText(cell.summary)}
                        {cell.summary.invariant &&
                          ` · ${cell.summary.invariant.text}`}
                      </span>
                    </button>
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
    </div>
  );
}
