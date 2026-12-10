/** Korean labels and session colors shared by the stepper views. */
import type { AnomalyKind, Dbms, IsolationLevel, TxStatus } from "./txTypes";

export const DBMS_LABELS: Readonly<Record<Dbms, string>> = {
  postgres: "PostgreSQL",
  mysql: "MySQL InnoDB",
};

export const LEVEL_SHORT: Readonly<Record<IsolationLevel, string>> = {
  "READ UNCOMMITTED": "RU",
  "READ COMMITTED": "RC",
  "REPEATABLE READ": "RR",
  SERIALIZABLE: "SER",
};

export const ANOMALY_LABELS: Readonly<Record<AnomalyKind, string>> = {
  "dirty-read": "더티 리드",
  "non-repeatable-read": "반복 불가능한 읽기",
  phantom: "팬텀",
  "lost-update": "갱신 손실",
  "write-skew": "쓰기 스큐",
};

export const STATUS_LABELS: Readonly<Record<TxStatus, string>> = {
  idle: "시작 전",
  active: "진행 중",
  waiting: "락 대기",
  committed: "커밋됨",
  rolledback: "롤백함",
  aborted: "abort (롤백됨)",
};

const SESSION_TONES = [
  {
    chip: "bg-sky-600 text-white dark:bg-sky-400 dark:text-black",
    box: "border-sky-500/70 bg-sky-500/10",
  },
  {
    chip: "bg-violet-600 text-white dark:bg-violet-400 dark:text-black",
    box: "border-violet-500/70 bg-violet-500/10",
  },
  {
    chip: "bg-amber-600 text-white dark:bg-amber-400 dark:text-black",
    box: "border-amber-500/70 bg-amber-500/10",
  },
] as const;

export type SessionTone = (typeof SESSION_TONES)[number];

export function sessionTone(
  sessions: readonly { id: string }[],
  id: string
): SessionTone {
  const index = Math.max(
    0,
    sessions.findIndex(session => session.id === id)
  );
  return SESSION_TONES[index % SESSION_TONES.length];
}

/** "40001", "1213" or "40P01" from an error text. */
export function errorCode(text: string): string {
  const match = text.match(/\((\w{5})\)\s*$/) ?? text.match(/ERROR (\d{4})/);
  return match ? match[1] : "오류";
}
