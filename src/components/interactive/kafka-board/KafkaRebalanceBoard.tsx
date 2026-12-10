import type { TargetedKeyboardEvent } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  ChoiceButtons,
  rangeOptions,
  SelectField,
  StepButtons,
  WidgetFrame,
} from "../controls";
import { useFlipAnimation } from "../useFlipAnimation";
import { useStepPlayer } from "../useStepPlayer";
import {
  protocolOf,
  STRATEGIES,
  STRATEGY_LABELS,
  type Strategy,
} from "./assignors";
import {
  findRebalancePreset,
  MAX_MEMBERS,
  MAX_PARTITIONS,
  memberNames,
  REBALANCE_PRESETS,
  type RebalancePresetId,
  type RebalanceSettings,
} from "./kafkaPresets";
import { Fact, FactGrid, memberTone } from "./KafkaViews";
import {
  buildRebalance,
  type InitialLayout,
  type RebalanceInput,
  type RebalanceRun,
  type RebalanceStep,
} from "./rebalance";

type Props = { initialPreset?: RebalancePresetId };

const FORM_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);
const PLAY_INTERVAL_MS = 1600;

const STRATEGY_CHOICES = STRATEGIES.map(value => ({
  value,
  label: STRATEGY_LABELS[value],
}));

const INITIAL_CHOICES: readonly { value: InitialLayout; label: string }[] = [
  { value: "strategy", label: "선택한 전략으로 처음부터" },
  { value: "range", label: "Range 모양 (글 5, 6절)" },
  { value: "roundrobin", label: "RoundRobin 모양 (글 3절)" },
];

const MEMBER_STATUS: Readonly<Record<string, string>> = {
  active: "",
  joining: "합류 중",
  dead: "장애",
};

function toInput(settings: RebalanceSettings): RebalanceInput {
  const members = memberNames(settings.memberCount);
  const change =
    settings.change !== "add" && members.includes(settings.change)
      ? { kind: "remove" as const, member: settings.change }
      : { kind: "add" as const, member: `C${settings.memberCount + 1}` };
  return {
    partitions: settings.partitions,
    members,
    strategy: settings.strategy,
    change,
    initial: settings.initial,
  };
}

function MemberCards({ step }: { step: RebalanceStep }) {
  return (
    <ul
      class="grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-3 lg:grid-cols-4"
      aria-label="컨슈머"
    >
      {step.members.map(member => {
        const stopped = new Set(
          step.partitions
            .filter(item => item.state === "stopped")
            .map(item => item.partition)
        );
        return (
          <li
            key={member.id}
            class={`min-w-0 rounded-lg border p-2 ${member.status === "dead" ? "border-red-500/60 opacity-70" : member.status === "joining" ? "border-dashed border-amber-500/70" : "border-border"}`}
          >
            <div class="flex items-center justify-between gap-1 text-xs">
              <span class="font-mono font-bold">{member.id}</span>
              <span
                class={
                  member.status === "dead"
                    ? "text-red-600 dark:text-red-400"
                    : "text-amber-700 dark:text-amber-300"
                }
              >
                {MEMBER_STATUS[member.status]}
              </span>
            </div>
            <ul
              class="mt-1.5 flex min-h-6 list-none flex-wrap gap-1 p-0"
              aria-label={`${member.id}의 파티션`}
            >
              {member.partitions.length === 0 && (
                <li class="text-muted-foreground text-xs">파티션 없음</li>
              )}
              {member.partitions.map(partition => {
                const moved = step.partitions[partition]?.moved;
                return (
                  <li
                    key={partition}
                    data-flip-key={`p${partition}`}
                    class={`rounded border px-1.5 font-mono text-xs ${memberTone(member.id)} ${stopped.has(partition) ? "opacity-50" : ""} ${moved ? "ring-accent/70 ring-2" : ""}`}
                  >
                    P{partition}
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}

function PartitionStrip({ step }: { step: RebalanceStep }) {
  return (
    <ol
      class="grid list-none grid-cols-6 gap-1 p-0 sm:grid-cols-12"
      aria-label="파티션별 처리 상태"
    >
      {step.partitions.map(item => (
        <li
          key={item.partition}
          class={`rounded border px-1 py-0.5 text-center font-mono text-[11px] leading-tight ${item.state === "stopped" ? "border-dashed border-red-500/70 bg-red-500/10" : memberTone(item.owner)}`}
          aria-label={`P${item.partition}: ${item.state === "stopped" ? "멈춤" : `처리 중 (${item.owner})`}`}
        >
          <div class="font-bold">P{item.partition}</div>
          <div>{item.state === "stopped" ? "멈춤" : item.owner}</div>
        </li>
      ))}
    </ol>
  );
}

function CompareRows({
  input,
  current,
  onPick,
}: {
  input: RebalanceInput;
  current: Strategy;
  onPick: (strategy: Strategy) => void;
}) {
  const rows = STRATEGIES.map(strategy => ({
    strategy,
    run: buildRebalance({ ...input, strategy }),
  }));
  return (
    <ul class="grid list-none gap-1 p-0" aria-label="전략별 비교">
      {rows.map(({ strategy, run }) => (
        <li key={strategy}>
          <button
            type="button"
            aria-pressed={strategy === current}
            class={`grid w-full grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-2 rounded-md border px-2 py-1 text-left text-xs ${strategy === current ? "border-accent ring-accent/40 ring-1" : "border-border"}`}
            onClick={() => onPick(strategy)}
          >
            <span class="font-mono font-bold">
              {STRATEGY_LABELS[strategy]}
              <span class="text-muted-foreground block font-normal">
                {run.protocol}
              </span>
            </span>
            <span class="wrap-break-word">
              살아 있는 컨슈머 사이 이동 {run.movedBetweenLive.length}개 · 한
              번에 가장 많이 멈춘 파티션 {run.maxStopped}개
              <span class="text-muted-foreground block font-mono">
                {Object.entries(run.after)
                  .map(([member, list]) => `${member}[${list.join(",")}]`)
                  .join(" ")}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function facts(run: RebalanceRun, input: RebalanceInput) {
  const live = run.movedBetweenLive.length;
  return (
    <FactGrid>
      <Fact label="프로토콜">{run.protocol}</Fact>
      <Fact label="담당이 바뀐 파티션">{run.moved.length}개</Fact>
      <Fact label="살아 있는 컨슈머 사이 이동" tone={live > 0 ? "warn" : "ok"}>
        {live}개
      </Fact>
      <Fact
        label="한 번에 가장 많이 멈춘 파티션"
        tone={run.maxStopped === input.partitions ? "error" : "ok"}
      >
        {run.maxStopped} / {input.partitions}
      </Fact>
    </FactGrid>
  );
}

export default function KafkaRebalanceBoard({ initialPreset = "sec6" }: Props) {
  const [presetId, setPresetId] = useState<RebalancePresetId>(initialPreset);
  const [settings, setSettings] = useState<RebalanceSettings>(
    findRebalancePreset(initialPreset).settings
  );
  const input = useMemo(() => toInput(settings), [settings]);
  const run = useMemo(() => buildRebalance(input), [input]);
  const total = run.steps.length - 1;
  const player = useStepPlayer(total, PLAY_INTERVAL_MS);
  const position = Math.min(player.position, total);
  const step = run.steps[position];
  const stageRef = useRef<HTMLDivElement>(null);
  const { reset, goTo } = player;

  useEffect(() => {
    reset();
  }, [run]);
  useFlipAnimation(stageRef, step);

  const update = (patch: Partial<RebalanceSettings>) =>
    setSettings(previous => ({ ...previous, ...patch }));

  const choosePreset = (id: RebalancePresetId) => {
    setPresetId(id);
    setSettings(findRebalancePreset(id).settings);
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

  const changeOptions = [
    { value: "add", label: `C${settings.memberCount + 1} 합류` },
    ...memberNames(settings.memberCount).map(member => ({
      value: member,
      label: `${member} 장애`,
    })),
  ];

  return (
    <WidgetFrame label="Kafka 컨슈머 그룹 리밸런싱 보드">
      <ChoiceButtons
        label="예시 (글의 절)"
        options={REBALANCE_PRESETS.map(item => ({
          value: item.id,
          label: item.label,
        }))}
        value={presetId}
        onChange={choosePreset}
      />
      <div class="mt-3 grid gap-3">
        <ChoiceButtons
          label="할당 전략 (partition.assignment.strategy)"
          options={STRATEGY_CHOICES}
          value={settings.strategy}
          onChange={strategy => update({ strategy })}
        />
        <div class="flex flex-wrap items-end gap-x-4 gap-y-3">
          <SelectField
            label="파티션 수"
            value={settings.partitions}
            options={rangeOptions(1, MAX_PARTITIONS)}
            onChange={value => update({ partitions: Number(value) })}
            width="w-24"
          />
          <SelectField
            label="컨슈머 수"
            value={settings.memberCount}
            options={rangeOptions(1, MAX_MEMBERS - 1)}
            onChange={value =>
              update({ memberCount: Number(value), change: "add" })
            }
            width="w-24"
          />
          <SelectField
            label="그룹 변경"
            value={settings.change}
            options={changeOptions}
            onChange={change => update({ change })}
            width="w-32"
          />
          <SelectField
            label="변경 전 할당"
            value={settings.initial}
            options={INITIAL_CHOICES}
            onChange={value => update({ initial: value as InitialLayout })}
            width="w-56"
          />
        </div>
      </div>

      <div
        class="mt-4 grid gap-3"
        role="region"
        aria-label={`${STRATEGY_LABELS[settings.strategy]} 리밸런싱 단계`}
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
          <span class="font-bold">{step.label}</span> {step.summary}
        </p>
        {facts(run, input)}
        <div ref={stageRef} class="grid gap-3">
          <MemberCards step={step} />
          <PartitionStrip step={step} />
        </div>
        <ul class="text-muted-foreground flex list-none flex-wrap gap-3 p-0 text-xs">
          <li>테두리 강조 = 변경 전과 담당 컨슈머가 다른 파티션</li>
          <li>흐린 칸, 빨간 점선 = 지금 아무도 처리하지 않는 파티션</li>
        </ul>
        <div>
          <p class="mb-1 text-xs font-semibold">
            같은 변경을 전략별로 (누르면 그 전략으로 바뀜)
          </p>
          <CompareRows
            input={input}
            current={settings.strategy}
            onPick={strategy => update({ strategy })}
          />
        </div>
        <p class="text-muted-foreground text-xs">
          Range, RoundRobin, Sticky는 {protocolOf("range")} 프로토콜만,
          CooperativeSticky는 {protocolOf("cooperative-sticky")} 프로토콜을
          씁니다. 할당 규칙은 Kafka 자바 클라이언트(RangeAssignor,
          RoundRobinAssignor, AbstractStickyAssignor)를 옮겼고, 컨슈머 id는
          문자열 순서(C1, C2, ...)로 정렬합니다. 화살표 키와 Home/End로 단계를
          옮길 수 있습니다.
        </p>
      </div>
    </WidgetFrame>
  );
}
