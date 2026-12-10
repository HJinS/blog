import type { SessionView, TableView, TxFrame, VersionView } from "./txFrames";
import { sessionTone, STATUS_LABELS } from "./txLabels";
import type { Dbms, StepResult, TxScenario, TxStatus } from "./txTypes";
import { displayValue, opSql } from "./txValues";

type Sessions = TxScenario["sessions"];

const ROW_COLUMNS: Readonly<Record<number, string>> = {
  2: "sm:grid-cols-[2.5rem_repeat(2,minmax(0,1fr))]",
  3: "sm:grid-cols-[2.5rem_repeat(3,minmax(0,1fr))]",
};

const CELL_START: Readonly<Record<number, string>> = {
  0: "sm:col-start-2",
  1: "sm:col-start-3",
  2: "sm:col-start-4",
};

const RESULT_TONES: Readonly<Record<StepResult["status"], string>> = {
  pending: "text-muted-foreground",
  queued: "text-amber-700 dark:text-amber-300",
  waiting: "text-amber-700 dark:text-amber-300 font-semibold",
  done: "text-foreground",
  error: "text-red-600 dark:text-red-400 font-semibold",
  skipped: "text-muted-foreground",
};

export function SessionChip({
  sessions,
  id,
}: {
  sessions: Sessions;
  id: string;
}) {
  return (
    <span
      class={`inline-block rounded px-1.5 font-mono text-[11px] font-bold ${sessionTone(sessions, id).chip}`}
    >
      {id}
    </span>
  );
}

function resultText(result: StepResult): string {
  if (result.status === "done" && result.text === "") return "";
  if (result.status === "queued") return "대기열: 앞 문장을 기다림";
  return result.text;
}

/** Statements in time order, one column per session (one column on phones). */
export function StepTimeline({
  scenario,
  frame,
  position,
}: {
  scenario: TxScenario;
  frame: TxFrame;
  position: number;
}) {
  const { sessions, steps } = scenario;
  const columns = ROW_COLUMNS[sessions.length] ?? ROW_COLUMNS[3];
  return (
    <div class="grid gap-1">
      <div
        class={`hidden gap-2 px-1 text-xs sm:grid ${columns}`}
        aria-hidden="true"
      >
        <span>시점</span>
        {sessions.map(session => (
          <span key={session.id} class="flex items-center gap-1">
            <SessionChip sessions={sessions} id={session.id} />
            {session.label && (
              <span class="text-muted-foreground">{session.label}</span>
            )}
          </span>
        ))}
      </div>
      <ol class="grid list-none gap-1 p-0" aria-label="실행 순서">
        {steps.map((step, index) => {
          const column = sessions.findIndex(item => item.id === step.session);
          const ran = index < position;
          const current = index === position - 1;
          const result = frame.results[index];
          const text = ran ? resultText(result) : "";
          return (
            <li
              key={index}
              class={`grid grid-cols-[2.5rem_minmax(0,1fr)] items-start gap-2 rounded-md px-1 py-1 ${columns} ${current ? "bg-accent/10 ring-accent/50 ring-1" : ""} ${ran ? "" : "opacity-45"}`}
              aria-current={current ? "step" : undefined}
            >
              <span class="text-muted-foreground pt-0.5 font-mono text-xs">
                t{index + 1}
              </span>
              <div
                class={`min-w-0 rounded border px-2 py-1 text-xs ${sessionTone(sessions, step.session).box} ${CELL_START[column] ?? ""}`}
              >
                <span class="mr-1.5 sm:hidden">
                  <SessionChip sessions={sessions} id={step.session} />
                </span>
                <span class="font-mono wrap-break-word">
                  {step.sql ?? opSql(step.op, scenario.tables)}
                </span>
                {text && (
                  <div
                    class={`mt-0.5 text-xs wrap-break-word ${RESULT_TONES[result.status]} ${result.status === "skipped" ? "line-through decoration-1" : ""}`}
                  >
                    {text}
                  </div>
                )}
                {step.guard && (
                  <div class="text-muted-foreground mt-0.5 text-[11px]">
                    앱 조건: {step.guard.label}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const STATUS_TONES: Readonly<Record<TxStatus, string>> = {
  idle: "text-muted-foreground",
  active: "text-accent",
  waiting: "text-amber-700 dark:text-amber-300",
  committed: "text-accent font-semibold",
  rolledback: "text-muted-foreground",
  aborted: "text-red-600 dark:text-red-400 font-semibold",
};

function SessionCard({
  sessions,
  session,
}: {
  sessions: Sessions;
  session: SessionView;
}) {
  return (
    <li class="border-border min-w-0 rounded-lg border p-2 text-xs">
      <div class="flex flex-wrap items-center gap-1.5">
        <SessionChip sessions={sessions} id={session.id} />
        {session.label && <span>{session.label}</span>}
        <span class={`ml-auto ${STATUS_TONES[session.status]}`}>
          {STATUS_LABELS[session.status]}
        </span>
      </div>
      {session.status !== "idle" && (
        <p class="text-muted-foreground mt-1 wrap-break-word">{session.view}</p>
      )}
      {session.waitText && (
        <p class="mt-1 wrap-break-word text-amber-700 dark:text-amber-300">
          {session.waitText}
        </p>
      )}
      {session.error && (
        <p class="mt-1 font-mono wrap-break-word text-red-600 dark:text-red-400">
          {session.error}
        </p>
      )}
      {session.doomed && !session.error && (
        <p class="mt-1 text-red-600 dark:text-red-400">
          SSI가 pivot으로 표시: 다음 문장이나 커밋에서 실패
        </p>
      )}
    </li>
  );
}

export function SessionCards({
  sessions,
  frame,
}: {
  sessions: Sessions;
  frame: TxFrame;
}) {
  return (
    <ul class="grid list-none gap-2 p-0 sm:grid-cols-3" aria-label="세션 상태">
      {frame.sessions.map(session => (
        <SessionCard key={session.id} sessions={sessions} session={session} />
      ))}
    </ul>
  );
}

const VERSION_STATE_TEXT: Readonly<Record<VersionView["state"], string>> = {
  committed: "커밋됨",
  uncommitted: "커밋 전",
  rolledback: "롤백됨",
};

function valuesText(table: TableView, version: VersionView): string {
  if (!version.values) return "(삭제)";
  const others = table.columns.filter(column => column !== table.key);
  return (others.length > 0 ? others : [table.key])
    .map(
      column => `${column} ${displayValue(version.values?.[column] ?? null)}`
    )
    .join(", ");
}

function VersionChip({
  sessions,
  table,
  version,
  older,
}: {
  sessions: Sessions;
  table: TableView;
  version: VersionView;
  /** Not the newest: drawn after an arrow from the newer version. */
  older: boolean;
}) {
  const gone = version.state === "rolledback";
  const pending = version.state === "uncommitted";
  const creator = version.creator === "init" ? "초기 데이터" : version.creator;
  return (
    <li class="flex min-w-0 items-start gap-1">
      {older && (
        <span
          class="text-muted-foreground pt-1 font-mono text-xs"
          aria-hidden="true"
        >
          {"<-"}
        </span>
      )}
      <div
        class={`min-w-0 rounded-md border px-1.5 py-1 text-[11px] leading-tight ${pending ? "border-dashed border-amber-500/70" : "border-border"} ${gone ? "opacity-50" : ""}`}
      >
        <div class={`font-mono font-semibold ${gone ? "line-through" : ""}`}>
          {valuesText(table, version)}
        </div>
        <div class="text-muted-foreground">
          {version.id} · {creator} · {VERSION_STATE_TEXT[version.state]}
        </div>
        {version.seenBy.length > 0 && (
          <div class="mt-0.5 flex flex-wrap items-center gap-1">
            <span class="text-muted-foreground">지금 읽으면:</span>
            {version.seenBy.map(id => (
              <SessionChip key={id} sessions={sessions} id={id} />
            ))}
          </div>
        )}
      </div>
    </li>
  );
}

export function VersionChains({
  sessions,
  frame,
  dbms,
}: {
  sessions: Sessions;
  frame: TxFrame;
  dbms: Dbms;
}) {
  return (
    <div class="grid gap-3">
      <p class="text-muted-foreground text-xs">
        {dbms === "postgres"
          ? "행 버전(튜플): 새 버전이 왼쪽. 버전마다 만든 트랜잭션(xmin)이 있고, 다음 버전을 만든 트랜잭션이 이전 버전의 xmax가 됩니다."
          : "행 버전: 새 버전이 왼쪽. 최신 버전은 테이블에 있고, 이전 버전은 undo 로그의 롤백 포인터로 되짚어 만듭니다."}
      </p>
      {frame.tables.map(table => (
        <div key={table.name}>
          <p class="mb-1 font-mono text-xs font-bold">{table.name}</p>
          <ul class="grid list-none gap-1.5 p-0">
            {table.rows.map(row => (
              <li
                key={String(row.key)}
                class="grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)] items-start gap-2"
              >
                <span class="pt-1 font-mono text-xs break-all">
                  {table.key}={displayValue(row.key)}
                </span>
                <ol
                  class="flex list-none flex-wrap items-start gap-1 p-0"
                  aria-label={`${table.key}=${displayValue(row.key)}의 버전, 최신부터`}
                >
                  {row.versions.map((version, index) => (
                    <VersionChip
                      key={version.id}
                      sessions={sessions}
                      table={table}
                      version={version}
                      older={index > 0}
                    />
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
