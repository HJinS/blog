import type { TargetedKeyboardEvent } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  ChoiceButtons,
  primaryButton,
  secondaryButton,
  SelectField,
  StepButtons,
  WidgetFrame,
} from "../controls";
import { useStepPlayer } from "../useStepPlayer";
import {
  findReplicationPreset,
  REPLICATION_PRESETS,
  type ReplicationPresetId,
} from "./kafkaPresets";
import { Fact, FactGrid } from "./KafkaViews";
import {
  highWatermark,
  replay,
  type Acks,
  type Message,
  type ReplicationAction,
  type ReplicationState,
} from "./replication";

type Props = { initialPreset?: ReplicationPresetId };

const FORM_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);
const PLAY_INTERVAL_MS = 1400;

const ACKS_CHOICES: readonly { value: Acks; label: string }[] = [
  { value: "0", label: "acks=0" },
  { value: "1", label: "acks=1" },
  { value: "all", label: "acks=all" },
];

const MIN_ISR_OPTIONS = [1, 2, 3].map(value => ({
  value: String(value),
  label: String(value),
}));

function messageText(message: Message): string {
  if (message.lost) return "응답 뒤 사라짐";
  switch (message.status) {
    case "acked":
      return "확인 받음";
    case "sent":
      return "보냄 (확인 없음)";
    case "pending":
      return "응답 대기";
    case "rejected":
    case "failed":
      return `실패 ${message.error ?? ""}`;
  }
}

function messageTone(message: Message): string {
  if (
    message.lost ||
    message.status === "rejected" ||
    message.status === "failed"
  ) {
    return "text-red-600 dark:text-red-400 font-semibold";
  }
  if (message.status === "pending") return "text-amber-700 dark:text-amber-300";
  return "text-accent";
}

function BrokerCards({
  state,
  onAction,
}: {
  state: ReplicationState;
  onAction: (action: ReplicationAction) => void;
}) {
  const hw = highWatermark(state);
  return (
    <ul class="grid list-none gap-2 p-0 sm:grid-cols-3" aria-label="브로커">
      {state.brokers.map(broker => {
        const leader = state.leader === broker.id;
        const inIsr = state.isr.includes(broker.id);
        const role = !broker.alive
          ? "중지"
          : leader
            ? "리더"
            : inIsr
              ? "팔로워 (ISR)"
              : "팔로워 (ISR 밖)";
        const log = state.logs[broker.id];
        return (
          <li
            key={broker.id}
            class={`min-w-0 rounded-lg border p-2.5 ${leader ? "border-accent ring-accent/40 ring-2" : broker.alive ? "border-border" : "border-red-500/60 opacity-70"}`}
          >
            <div class="flex flex-wrap items-center justify-between gap-1">
              <span class="font-mono text-sm font-bold">
                Broker {broker.id}
              </span>
              <span
                class={`text-xs ${leader ? "text-accent font-semibold" : broker.alive ? "" : "text-red-600 dark:text-red-400"}`}
              >
                {role}
                {broker.slow && broker.alive ? " · 느림" : ""}
              </span>
            </div>
            <ol
              class="mt-2 flex min-h-7 list-none flex-wrap gap-1 p-0"
              aria-label={`Broker ${broker.id}의 로그`}
            >
              {log.length === 0 && (
                <li class="text-muted-foreground text-xs">빈 로그</li>
              )}
              {log.map((id, offset) => (
                <li
                  key={`${offset}-${id}`}
                  class={`rounded border px-1.5 font-mono text-xs ${offset < hw && inIsr ? "border-accent/70 bg-accent/10" : "border-border border-dashed"}`}
                  title={`offset ${offset}`}
                >
                  {offset}:{id}
                </li>
              ))}
            </ol>
            <div class="mt-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                class={secondaryButton}
                onClick={() =>
                  onAction({
                    kind: broker.alive ? "crash" : "restart",
                    broker: broker.id,
                  })
                }
              >
                {broker.alive ? "중지" : "시작"}
              </button>
              <button
                type="button"
                class={secondaryButton}
                disabled={!broker.alive}
                aria-pressed={broker.slow}
                onClick={() =>
                  onAction({
                    kind: "slow",
                    broker: broker.id,
                    slow: !broker.slow,
                  })
                }
              >
                {broker.slow ? "회복" : "느리게"}
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default function KafkaReplicationBoard({
  initialPreset = "leader-crash",
}: Props) {
  const preset = findReplicationPreset(initialPreset);
  const [presetId, setPresetId] = useState<ReplicationPresetId>(preset.id);
  const [minIsr, setMinIsr] = useState(preset.minIsr);
  const [actions, setActions] = useState<readonly ReplicationAction[]>(
    preset.actions
  );
  const [acks, setAcks] = useState<Acks>("all");
  const steps = useMemo(() => replay(minIsr, actions), [minIsr, actions]);
  const total = steps.length - 1;
  const player = useStepPlayer(total, PLAY_INTERVAL_MS);
  const position = Math.min(player.position, total);
  const step = steps[position];
  const { goTo, reset } = player;
  const followEnd = useRef(false);

  useEffect(() => {
    // After a button adds a step, show it.
    if (followEnd.current) {
      followEnd.current = false;
      goTo(total);
    }
  }, [actions]);

  const choosePreset = (id: ReplicationPresetId) => {
    const next = findReplicationPreset(id);
    setPresetId(id);
    setMinIsr(next.minIsr);
    setActions(next.actions);
    reset();
  };

  /** Drops the steps after the one shown, then adds `action`. */
  const act = (action: ReplicationAction) => {
    followEnd.current = true;
    setActions(previous => [...previous.slice(0, position), action]);
  };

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

  const { state } = step;
  const told = state.messages.filter(
    message => message.status === "acked" || message.status === "sent"
  );
  const lost = state.messages.filter(message => message.lost);

  return (
    <WidgetFrame label="Kafka 복제와 ISR 보드">
      <ChoiceButtons
        label="예시"
        options={REPLICATION_PRESETS.map(item => ({
          value: item.id,
          label: item.label,
        }))}
        value={presetId}
        onChange={choosePreset}
      />
      <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        <ChoiceButtons
          label="다음 쓰기의 acks"
          options={ACKS_CHOICES}
          value={acks}
          onChange={setAcks}
        />
        <SelectField
          label="min.insync.replicas"
          value={minIsr}
          options={MIN_ISR_OPTIONS}
          onChange={value => setMinIsr(Number(value))}
          width="w-36"
        />
      </div>
      <div class="mt-3 flex flex-wrap gap-2" role="group" aria-label="동작">
        <button
          type="button"
          class={primaryButton}
          onClick={() => act({ kind: "write", acks })}
        >
          메시지 쓰기 (acks={acks})
        </button>
        <button
          type="button"
          class={secondaryButton}
          onClick={() => act({ kind: "fetch" })}
        >
          팔로워 fetch
        </button>
        <button
          type="button"
          class={secondaryButton}
          onClick={() => act({ kind: "lag-timeout" })}
        >
          replica.lag.time.max.ms 경과
        </button>
      </div>

      <div
        class="mt-4 grid gap-3"
        role="region"
        aria-label="복제 단계"
        tabIndex={0}
        onKeyDown={handleKeyDown}
      >
        <StepButtons player={player} total={total}>
          <span class="text-muted-foreground font-mono text-sm">
            단계 {position} / {total} · {step.label}
          </span>
        </StepButtons>
        <p
          class="border-accent/60 bg-accent/10 min-h-10 rounded-md border px-3 py-2 text-sm wrap-break-word"
          role="status"
          aria-live="polite"
        >
          <span class="font-bold">{step.label}</span> {step.events.join(" ")}
        </p>
        <FactGrid>
          <Fact label="리더" tone={state.leader === null ? "error" : "normal"}>
            {state.leader === null
              ? "없음 (오프라인)"
              : `Broker ${state.leader}`}
          </Fact>
          <Fact label="ISR">[{state.isr.join(", ")}]</Fact>
          <Fact label="high watermark">{highWatermark(state)}</Fact>
          <Fact label="leader epoch">{state.epoch}</Fact>
          <Fact label="응답 받은 메시지">{told.length}개</Fact>
          <Fact
            label="응답 뒤 사라진 메시지"
            tone={lost.length > 0 ? "error" : "ok"}
          >
            {lost.length}개
          </Fact>
        </FactGrid>
        <BrokerCards state={state} onAction={act} />
        {state.messages.length > 0 && (
          <ul
            class="grid list-none gap-0.5 p-0 text-xs"
            aria-label="프로듀서가 본 결과"
          >
            {state.messages.map(message => (
              <li key={message.id} class="flex flex-wrap gap-2">
                <span class="font-mono font-bold">{message.id}</span>
                <span class="text-muted-foreground">acks={message.acks}</span>
                <span class={messageTone(message)}>{messageText(message)}</span>
              </li>
            ))}
          </ul>
        )}
        <p class="text-muted-foreground text-xs">
          복제본 순서는 [0, 1, 2]이고, 리더가 멈추면 컨트롤러가 이 순서에서 살아
          있는 첫 ISR 멤버를 새 리더로 고릅니다(unclean 리더 선출 끔). 팔로워는
          &quot;팔로워 fetch&quot;를 누를 때만 따라잡고, acks=all 쓰기는 느리지
          않은 ISR 팔로워에 바로 복제된 뒤 응답합니다. 색이 칠해진 칸이 high
          watermark 아래, 곧 컨슈머가 읽을 수 있는 메시지입니다. 앞 단계로
          돌아가 동작 버튼을 누르면 그 뒤 단계는 지워집니다.
        </p>
      </div>
    </WidgetFrame>
  );
}
