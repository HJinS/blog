import {
  RECORD_TYPES_PER_NAME,
  type Attempt,
  type Resolution,
  type Variant,
} from "./dnsModel";

const ANSWER_TONE = "border-accent bg-accent/10 text-accent";
const NX_TONE = "border-red-500 bg-red-500/10 text-red-700 dark:text-red-300";

function OutcomeBadge({ attempt }: { attempt: Attempt }) {
  const answered = attempt.outcome === "answer";
  return (
    <span
      class={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-xs font-semibold ${
        answered ? ANSWER_TONE : NX_TONE
      }`}
    >
      {answered ? "응답" : "NXDOMAIN"}
    </span>
  );
}

/** The names the resolver sends, in order, with the predicted answer. */
export function AttemptList({ resolution }: { resolution: Resolution }) {
  const skipped = resolution.planned - resolution.attempts.length;
  return (
    <div>
      <ol class="grid list-none gap-1.5 p-0" aria-label="질의 순서">
        {resolution.attempts.map((attempt, index) => (
          <li
            key={attempt.fqdn}
            class="border-border flex min-w-0 items-start gap-2 rounded-md border px-2 py-1.5"
            aria-label={`${index + 1}번째 질의 ${attempt.fqdn}: ${
              attempt.outcome === "answer" ? "응답" : "NXDOMAIN"
            }, ${attempt.note}`}
          >
            <span class="text-muted-foreground w-5 shrink-0 font-mono text-sm">
              {index + 1}
            </span>
            <div class="min-w-0 flex-1">
              <p class="font-mono text-sm break-all">{attempt.fqdn}</p>
              <p class="text-muted-foreground text-xs">
                {attempt.via === "search" ? "search 접미사" : "이름 그대로"} ·{" "}
                {attempt.note}
              </p>
            </div>
            <OutcomeBadge attempt={attempt} />
          </li>
        ))}
      </ol>
      {skipped > 0 && (
        <p class="text-muted-foreground mt-1.5 text-xs">
          응답을 받아 남은 {skipped}개 이름은 질의하지 않습니다.
        </p>
      )}
    </div>
  );
}

/** Names tried and packets, the numbers the article's formula predicts. */
export function PacketSummary({ resolution }: { resolution: Resolution }) {
  const names = resolution.attempts.length;
  return (
    <dl class="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
      <Stat term="질의한 이름" value={`${names}개`} />
      <Stat
        term="질의 패킷 (A+AAAA)"
        value={`${names} × ${RECORD_TYPES_PER_NAME} = ${resolution.queryPackets}`}
      />
      <Stat term="응답 포함 패킷" value={`${resolution.totalPackets}`} />
      <Stat
        term="결과"
        value={resolution.answer ? "해석 성공" : "해석 실패"}
        tone={
          resolution.answer ? "text-accent" : "text-red-600 dark:text-red-400"
        }
      />
    </dl>
  );
}

function Stat(props: { term: string; value: string; tone?: string }) {
  return (
    <div class="border-border bg-muted/40 min-w-0 rounded-md border px-2 py-1.5">
      <dt class="text-muted-foreground text-xs">{props.term}</dt>
      <dd class={`font-mono font-semibold ${props.tone ?? ""}`}>
        {props.value}
      </dd>
    </div>
  );
}

/** Same lookup under each ndots and with a trailing dot. */
export function CompareTable(props: {
  variants: readonly Variant[];
  onApply: (variant: Variant) => void;
}) {
  const maxPackets = Math.max(
    1,
    ...props.variants.map(v => v.resolution.queryPackets)
  );
  return (
    <table class="w-full table-fixed border-collapse text-sm">
      <caption class="text-muted-foreground mb-1 text-left text-xs">
        같은 이름을 다른 설정으로 조회하면 (설정 이름을 누르면 적용)
      </caption>
      <thead>
        <tr class="text-muted-foreground border-border border-b text-left text-xs">
          <th scope="col" class="w-[38%] py-1 font-normal">
            설정
          </th>
          <th scope="col" class="py-1 font-normal">
            질의 패킷
          </th>
          <th scope="col" class="w-[22%] py-1 text-right font-normal">
            결과
          </th>
        </tr>
      </thead>
      <tbody>
        {props.variants.map(variant => {
          const { queryPackets, answer } = variant.resolution;
          return (
            <tr
              key={variant.key}
              class={`border-border border-b ${variant.current ? "bg-accent/10" : ""}`}
            >
              <th scope="row" class="py-1 pr-2 text-left font-normal">
                <button
                  type="button"
                  class="font-mono underline-offset-2 hover:underline"
                  aria-pressed={variant.current}
                  aria-label={`${variant.label} 설정 적용`}
                  onClick={() => props.onApply(variant)}
                >
                  {variant.label}
                  {variant.current && (
                    <span class="text-accent font-sans text-xs"> 현재</span>
                  )}
                </button>
              </th>
              <td class="py-1 pr-2">
                <div class="flex items-center gap-2">
                  <span class="w-6 shrink-0 text-right font-mono">
                    {queryPackets}
                  </span>
                  <span
                    class={`h-2 rounded-sm ${answer ? "bg-accent" : "bg-red-500"}`}
                    style={{ width: `${(queryPackets / maxPackets) * 100}%` }}
                    aria-hidden="true"
                  />
                </div>
              </td>
              <td class="py-1 text-right text-xs">
                {answer ? "성공" : "실패"}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
