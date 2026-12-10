import { useMemo, useState } from "preact/hooks";
import {
  ChoiceButtons,
  primaryButton,
  secondaryButton,
  SelectField,
  WidgetFrame,
  type Choice,
} from "../controls";
import { additionRow, nextServerName, SERVER_NAMES } from "./hashRingModel";
import {
  EPSILON_CHOICES,
  findHashRingPreset,
  HASH_RING_PRESETS,
  KEY_CHOICES,
  VNODE_CHOICES,
  type HashRingMode,
  type HashRingPresetId,
  type HashRingState,
} from "./hashRingPresets";
import {
  buildHashRingScenario,
  type HashRingScenario,
} from "./hashRingScenario";
import {
  AdditionTable,
  KeyTable,
  LoadBars,
  MovedGrid,
  percent,
  RingFigure,
  serverTone,
} from "./HashRingViews";

type Props = {
  initialPreset?: HashRingPresetId;
};

const MIN_SERVERS = 1;
const MAX_TABLE_SERVERS = SERVER_NAMES.length - 1;

const MODE_CHOICES: readonly Choice<HashRingMode>[] = [
  { value: "ring", label: "링" },
  { value: "compare", label: "hash % N과 비교" },
];
const PRESET_CHOICES = HASH_RING_PRESETS.map(preset => ({
  value: preset.id,
  label: preset.label,
}));
const VNODE_OPTIONS = VNODE_CHOICES.map(value => ({
  value: String(value),
  label: String(value),
}));
const KEY_OPTIONS = KEY_CHOICES.map(value => ({
  value: String(value),
  label: String(value),
}));
const EPSILON_OPTIONS = EPSILON_CHOICES.map(value => ({
  value: String(value),
  label: value === 0 ? "끔" : `ε ${value}`,
}));

function moveText(scenario: HashRingScenario): string {
  const { move, keys } = scenario;
  if (!move) {
    return "서버를 추가·제거하거나 가상 노드 수를 바꾸면 이동한 키를 셉니다.";
  }
  const ideal =
    move.ideal === null ? "" : ` 이상적인 비율은 ${percent(move.ideal)}입니다.`;
  return (
    `직전 변경(${move.label})으로 키 ${keys.length}개 중 ${move.moved.size}개` +
    `(${percent(move.ratio, 1)})가 다른 서버로 옮겨졌습니다.${ideal}` +
    ` 같은 변경을 hash % N으로 하면 ${percent(move.modulo.ratio, 1)}가 옮겨집니다.`
  );
}

function ringLabel(state: HashRingState, scenario: HashRingScenario): string {
  return (
    `서버 ${state.servers.join(", ")}가 원 위에 서버당 ${state.vnodes}개 지점으로 놓이고 ` +
    `키 ${scenario.keys.length}개가 시계 방향 첫 서버에 배정된 그림. ` +
    `서버별 키 수: ${state.servers.map((server, index) => `${server} ${scenario.counts[index]}`).join(", ")}.`
  );
}

/**
 * A consistent hashing ring with virtual nodes. Adding or removing servers
 * counts the keys that move, next to what `hash % N` would move.
 */
export default function HashRingVisualizer({ initialPreset }: Props) {
  const preset = findHashRingPreset(initialPreset);
  const [presetId, setPresetId] = useState<HashRingPresetId | null>(preset.id);
  const [state, setState] = useState<HashRingState>(preset.state);
  const scenario = useMemo(() => buildHashRingScenario(state), [state]);
  const additionRows = useMemo(
    () =>
      state.mode === "compare"
        ? Array.from({ length: MAX_TABLE_SERVERS }, (_, index) =>
            additionRow(index + 1, state.vnodes, scenario.keys)
          )
        : [],
    [state.mode, state.vnodes, scenario.keys]
  );
  const next = nextServerName(state.servers);

  const change = (patch: Partial<HashRingState>, label: string | null) => {
    setPresetId(null);
    setState(current => ({
      ...current,
      ...patch,
      previous:
        label === null
          ? current.previous
          : { servers: current.servers, vnodes: current.vnodes, label },
    }));
  };

  const addServer = () => {
    if (!next) return;
    const servers = SERVER_NAMES.filter(
      name => state.servers.includes(name) || name === next
    );
    change({ servers }, `${next} 추가`);
  };

  const removeServer = (server: string) =>
    change(
      { servers: state.servers.filter(name => name !== server) },
      `${server} 제거`
    );

  const choosePreset = (id: HashRingPresetId) => {
    setPresetId(id);
    setState(findHashRingPreset(id).state);
  };

  return (
    <WidgetFrame label="일관된 해싱 링">
      <div class="grid gap-3">
        <ChoiceButtons
          label="예시"
          options={PRESET_CHOICES}
          value={presetId}
          onChange={choosePreset}
        />
        <ChoiceButtons
          label="보기"
          options={MODE_CHOICES}
          value={state.mode}
          onChange={mode => change({ mode }, null)}
        />
        <div class="flex flex-col gap-1 text-xs">
          <span>서버 (누르면 제거)</span>
          <div class="flex flex-wrap gap-1.5">
            {state.servers.map(server => (
              <button
                key={server}
                type="button"
                class={`${secondaryButton} flex items-center gap-1.5 font-mono`}
                disabled={state.servers.length <= MIN_SERVERS}
                aria-label={`서버 ${server} 제거`}
                onClick={() => removeServer(server)}
              >
                <span
                  aria-hidden="true"
                  class={`inline-block size-2.5 rounded-full ${serverTone(server).bg}`}
                />
                {server} ✕
              </button>
            ))}
            <button
              type="button"
              class={primaryButton}
              disabled={!next}
              onClick={addServer}
            >
              {next ? `서버 ${next} 추가` : "서버는 8대까지"}
            </button>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <SelectField
            label="서버당 가상 노드"
            value={state.vnodes}
            options={VNODE_OPTIONS}
            onChange={raw =>
              change(
                { vnodes: Number(raw) },
                `가상 노드 ${state.vnodes} -> ${raw}`
              )
            }
            width="w-28"
          />
          <SelectField
            label="키 수"
            value={state.keyCount}
            options={KEY_OPTIONS}
            onChange={raw => change({ keyCount: Number(raw) }, null)}
            width="w-24"
          />
          <SelectField
            label="bounded loads (c = 1 + ε)"
            value={state.epsilon}
            options={EPSILON_OPTIONS}
            onChange={raw => change({ epsilon: Number(raw) }, null)}
            width="w-36"
          />
        </div>
      </div>

      <div class="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:items-start">
        <RingFigure
          ring={scenario.ring}
          assignments={scenario.assignments}
          moved={scenario.move?.moved ?? new Set()}
          label={ringLabel(state, scenario)}
          caption={`서버 ${state.servers.length}대 · 지점 ${scenario.ring.length}개`}
        />
        <div class="grid min-w-0 gap-3">
          <p
            class="border-accent/60 bg-accent/10 rounded-md border px-3 py-2 text-sm wrap-break-word"
            role="status"
            aria-live="polite"
          >
            {moveText(scenario)}
          </p>
          <BalanceFacts scenario={scenario} />
          <LoadBars
            servers={state.servers}
            counts={scenario.counts}
            shares={scenario.shares}
            capacity={scenario.capacity}
          />
          <p class="text-muted-foreground text-xs">
            막대는 맡은 키 수, 검은 세로선은 평균
            {scenario.capacity === null ? "" : ", 빨간 세로선은 상한"}입니다.
            「링」은 원에서 그 서버가 차지한 구간의 비율입니다.
          </p>
        </div>
      </div>

      {state.mode === "compare" && (
        <CompareSection scenario={scenario} rows={additionRows} />
      )}

      <div class="mt-4 grid gap-2">
        <KeyTable
          assignments={scenario.assignments}
          previous={scenario.move?.previousOwners ?? null}
          moved={scenario.move?.moved ?? new Set()}
        />
        <p class="text-muted-foreground text-xs leading-relaxed">
          원 안쪽 점이 키이고 색이 담당 서버입니다. 직전 변경으로 서버가 바뀐
          키는 크게, 테두리를 둘러 표시합니다. 해시: FNV-1a 32비트 결과를
          MurmurHash3의 fmix32로 한 번 더 섞어 0~2^32-1의 위치로 씁니다. 가상
          노드는 「A#0」, 「A#1」…, 키는 「key-0」, 「key-1」… 문자열의
          해시입니다. FNV-1a만 쓰면 비슷한 문자열이 원 위 한곳에 몰려 가상 노드
          효과가 드러나지 않습니다. bounded loads는 키를 key-0부터 차례로
          넣으며, 담당 서버가 상한 ⌈c·키 수/서버 수⌉에 찼으면 시계 방향 다음
          서버로 넘깁니다(넘침).
        </p>
      </div>
    </WidgetFrame>
  );
}

function BalanceFacts({ scenario }: { scenario: HashRingScenario }) {
  const facts = [
    { label: "평균 키 수", value: scenario.stats.mean.toFixed(1) },
    { label: "최대 / 평균", value: scenario.stats.maxOverMean.toFixed(2) },
    { label: "표준편차 / 평균", value: percent(scenario.stats.spread, 1) },
    {
      label: scenario.capacity === null ? "링 구간 최대 / 평균" : "상한 · 넘침",
      value:
        scenario.capacity === null
          ? scenario.shareStats.maxOverMean.toFixed(2)
          : `${scenario.capacity} · ${scenario.overflowCount}개`,
    },
  ];
  return (
    <dl class="grid grid-cols-2 gap-1.5">
      {facts.map(fact => (
        <div
          key={fact.label}
          class="border-border bg-muted/40 min-w-0 rounded-md border px-2 py-1"
        >
          <dt class="text-muted-foreground text-[11px]">{fact.label}</dt>
          <dd class="font-mono text-sm">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function CompareSection({
  scenario,
  rows,
}: {
  scenario: HashRingScenario;
  rows: ReturnType<typeof additionRow>[];
}) {
  const { move } = scenario;
  return (
    <section class="mt-4 grid gap-3" aria-label="hash % N과 비교">
      {move ? (
        <div class="grid gap-3 sm:grid-cols-2">
          <MovedGrid
            title={`링 (${move.label})`}
            keys={scenario.keys}
            moved={move.moved}
            ratio={move.ratio}
          />
          <MovedGrid
            title={`hash % N (${move.label})`}
            keys={scenario.keys}
            moved={move.modulo.moved}
            ratio={move.modulo.ratio}
          />
        </div>
      ) : (
        <p class="text-muted-foreground text-xs">
          서버를 추가하거나 제거하면 두 방식에서 이동한 키를 칸으로 비교합니다.
        </p>
      )}
      <p class="text-muted-foreground text-xs">
        칸 하나가 키 하나이고, 빨간 칸이 담당 서버가 바뀐 키입니다.
      </p>
      <AdditionTable rows={rows} />
    </section>
  );
}
