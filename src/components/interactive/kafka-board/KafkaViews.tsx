/** Pieces shared by the Kafka boards. */
import type { ComponentChildren } from "preact";

const MEMBER_TONES = [
  "border-sky-500/70 bg-sky-500/15",
  "border-violet-500/70 bg-violet-500/15",
  "border-amber-500/70 bg-amber-500/15",
  "border-emerald-500/70 bg-emerald-500/15",
  "border-rose-500/70 bg-rose-500/15",
  "border-teal-500/70 bg-teal-500/15",
  "border-orange-500/70 bg-orange-500/15",
  "border-fuchsia-500/70 bg-fuchsia-500/15",
] as const;

/** Color of member "C3" or partition owner index. */
export function memberTone(member: string | null): string {
  if (member === null) return "border-border bg-muted";
  const index = Number(member.replace(/\D/g, "")) - 1;
  return MEMBER_TONES[
    (Number.isFinite(index) ? index : 0) % MEMBER_TONES.length
  ];
}

export function partitionTone(partition: number): string {
  return MEMBER_TONES[partition % MEMBER_TONES.length];
}

export function Fact({
  label,
  children,
  tone = "normal",
}: {
  label: string;
  children: ComponentChildren;
  tone?: "normal" | "ok" | "warn" | "error";
}) {
  const tones = {
    normal: "text-foreground",
    ok: "text-accent",
    warn: "text-amber-700 dark:text-amber-300",
    error: "text-red-600 dark:text-red-400",
  } as const;
  return (
    <div class="border-border bg-muted/40 min-w-0 rounded-md border px-2 py-1">
      <dt class="text-muted-foreground text-[11px] wrap-break-word">{label}</dt>
      <dd class={`font-mono text-sm wrap-break-word ${tones[tone]}`}>
        {children}
      </dd>
    </div>
  );
}

export function FactGrid({ children }: { children: ComponentChildren }) {
  return (
    <dl class="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
      {children}
    </dl>
  );
}
