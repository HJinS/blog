import type { TargetedKeyboardEvent } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  ChoiceButtons,
  secondaryButton,
  SelectField,
  StepButtons,
  WidgetFrame,
  type Choice,
} from "../controls";
import { useElementWidth } from "../useElementWidth";
import { useStepPlayer } from "../useStepPlayer";
import CwndChart from "./CwndChart";
import {
  BDP_CHOICES,
  INITIAL_CWND_CHOICES,
  removeLoss,
  ROUND_CHOICES,
  RTT_CHOICES,
  simulate,
  simulateWith,
  SSTHRESH_CHOICES,
  toggleLoss,
} from "./cwndModel";
import { CWND_PRESETS, findCwndPreset, type CwndPresetId } from "./cwndPresets";
import {
  ALGORITHM_LABELS,
  LOSS_LABELS,
  RWND_SEGMENTS,
  type Algorithm,
  type CwndSettings,
  type LossKind,
} from "./cwndTypes";
import { CwndLegend, RoundSummary, RoundTable } from "./CwndViews";

type Props = {
  initialPreset?: CwndPresetId;
};

const PLAY_INTERVAL_MS = 350;
const FALLBACK_WIDTH = 640;
const FORM_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);
const NO_COMPARE = "none";

const ALGORITHMS: readonly Algorithm[] = ["tahoe", "reno", "cubic", "bbr"];
const ALGORITHM_CHOICES: readonly Choice<Algorithm>[] = ALGORITHMS.map(
  value => ({ value, label: ALGORITHM_LABELS[value] })
);
const COMPARE_CHOICES: readonly Choice<string>[] = [
  { value: NO_COMPARE, label: "없음" },
  ...ALGORITHM_CHOICES,
];
const LOSS_CHOICES: readonly Choice<LossKind>[] = [
  { value: "dupack", label: LOSS_LABELS.dupack },
  { value: "timeout", label: LOSS_LABELS.timeout },
];
const PRESET_CHOICES = CWND_PRESETS.map(preset => ({
  value: preset.id,
  label: preset.label,
}));

function numberChoices(
  values: readonly number[],
  format: (value: number) => string = String
): Choice<string>[] {
  return values.map(value => ({ value: String(value), label: format(value) }));
}

const CWND_OPTIONS = numberChoices(INITIAL_CWND_CHOICES);
const SSTHRESH_OPTIONS = numberChoices(SSTHRESH_CHOICES, value =>
  value === RWND_SEGMENTS ? `${value} (rwnd)` : String(value)
);
const ROUND_OPTIONS = numberChoices(ROUND_CHOICES);
const RTT_OPTIONS = numberChoices(RTT_CHOICES, value => `${value}ms`);
const BDP_OPTIONS = numberChoices(BDP_CHOICES);

const KEY_HELP =
  "왼쪽/오른쪽 화살표로 라운드 이동, Home/End로 처음과 끝, D는 3 dup ACK, R은 RTO, Delete는 손실 지우기";

/**
 * cwnd and ssthresh per RTT for Tahoe, Reno, CUBIC and a BBR concept model.
 * Losses are marked by clicking the chart or with the buttons and keys.
 */
export default function CwndGraph({ initialPreset }: Props) {
  const preset = findCwndPreset(initialPreset);
  const [presetId, setPresetId] = useState<CwndPresetId | null>(preset.id);
  const [settings, setSettings] = useState<CwndSettings>(preset.settings);
  const [compare, setCompare] = useState<Algorithm | null>(preset.compare);
  const [markKind, setMarkKind] = useState<LossKind>("dupack");
  const [chartRef, width] = useElementWidth<HTMLDivElement>(FALLBACK_WIDTH);

  const run = useMemo(() => simulate(settings), [settings]);
  const compareRun = useMemo(
    () =>
      compare && compare !== settings.algorithm
        ? simulateWith(settings, compare)
        : null,
    [settings, compare]
  );
  const total = run.points.length - 1;
  const player = useStepPlayer(total, PLAY_INTERVAL_MS);
  const cursor = Math.min(player.position, total);
  const point = run.points[cursor];
  const usesTime = [settings.algorithm, compare].some(
    algorithm => algorithm === "cubic" || algorithm === "bbr"
  );
  const usesBdp = [settings.algorithm, compare].includes("bbr");

  useEffect(() => {
    if (player.position > total) player.goTo(total);
  }, [total]);

  const update = (patch: Partial<CwndSettings>) => {
    setPresetId(null);
    setSettings(current => ({ ...current, ...patch }));
  };

  const choosePreset = (id: CwndPresetId) => {
    const next = findCwndPreset(id);
    setPresetId(id);
    setSettings(next.settings);
    setCompare(next.compare);
    player.reset();
  };

  const markLoss = (round: number, kind: LossKind) => {
    update({ losses: toggleLoss(settings.losses, round, kind) });
    player.goTo(round);
  };

  const clearLoss = (round: number) =>
    update({ losses: removeLoss(settings.losses, round) });

  const handleKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target && FORM_TAGS.has(target.tagName)) return;
    const moves: Record<string, number> = {
      ArrowLeft: cursor - 1,
      ArrowRight: cursor + 1,
      Home: 0,
      End: total,
    };
    const key = event.key.toLowerCase();
    if (event.key in moves) {
      player.goTo(moves[event.key]);
    } else if (key === "d" || key === "r") {
      markLoss(cursor, key === "d" ? "dupack" : "timeout");
    } else if (event.key === "Delete" || event.key === "Backspace") {
      clearLoss(cursor);
    } else {
      return;
    }
    event.preventDefault();
  };

  return (
    <WidgetFrame label="TCP 혼잡 윈도우(cwnd) 그래프">
      <div class="grid gap-3">
        <ChoiceButtons
          label="예시"
          options={PRESET_CHOICES}
          value={presetId}
          onChange={choosePreset}
        />
        <ChoiceButtons
          label="알고리즘"
          options={ALGORITHM_CHOICES}
          value={settings.algorithm}
          onChange={algorithm => update({ algorithm })}
        />
        <div class="flex flex-wrap gap-2">
          <SelectField
            label="겹쳐 볼 알고리즘"
            value={compare ?? NO_COMPARE}
            options={COMPARE_CHOICES}
            onChange={raw =>
              setCompare(raw === NO_COMPARE ? null : (raw as Algorithm))
            }
            width="w-32"
          />
          <SelectField
            label="초기 cwnd"
            value={settings.initialCwnd}
            options={CWND_OPTIONS}
            onChange={raw => update({ initialCwnd: Number(raw) })}
            width="w-20"
          />
          <SelectField
            label="초기 ssthresh"
            value={settings.initialSsthresh}
            options={SSTHRESH_OPTIONS}
            onChange={raw => update({ initialSsthresh: Number(raw) })}
            width="w-32"
          />
          <SelectField
            label="라운드 수"
            value={settings.rounds}
            options={ROUND_OPTIONS}
            onChange={raw => update({ rounds: Number(raw) })}
            width="w-20"
          />
          {usesTime && (
            <SelectField
              label="RTT"
              value={settings.rttMs}
              options={RTT_OPTIONS}
              onChange={raw => update({ rttMs: Number(raw) })}
              width="w-24"
            />
          )}
          {usesBdp && (
            <SelectField
              label="BDP (세그먼트)"
              value={settings.bdp}
              options={BDP_OPTIONS}
              onChange={raw => update({ bdp: Number(raw) })}
              width="w-28"
            />
          )}
        </div>
      </div>

      <div
        class="mt-4 grid grid-cols-1 gap-3"
        role="region"
        aria-label="cwnd 그래프와 라운드 이동"
        onKeyDown={handleKeyDown}
      >
        <StepButtons player={player} total={total} label="라운드 이동">
          <span class="text-muted-foreground font-mono text-sm">
            라운드 {cursor} / {total}
          </span>
        </StepButtons>
        <input
          type="range"
          class="accent-accent w-full"
          min={0}
          max={total}
          value={cursor}
          aria-label="현재 라운드"
          aria-valuetext={`라운드 ${cursor}`}
          onInput={event => player.goTo(Number(event.currentTarget.value))}
        />

        <div
          ref={chartRef}
          class="border-border min-w-0 overflow-hidden rounded-lg border focus-visible:outline-2"
          tabIndex={0}
          aria-label={`cwnd 그래프. ${KEY_HELP}. 같은 내용이 아래 요약과 표에 글로 나옵니다.`}
        >
          <CwndChart
            run={run}
            compare={compareRun}
            cursor={cursor}
            width={width}
            onRoundClick={round => markLoss(round, markKind)}
          />
        </div>

        <CwndLegend run={run} compare={compareRun} />

        <div class="flex flex-wrap items-end gap-2">
          <ChoiceButtons
            label="그래프를 누르면 찍을 손실"
            options={LOSS_CHOICES}
            value={markKind}
            onChange={setMarkKind}
          />
          <button
            type="button"
            class={secondaryButton}
            onClick={() => markLoss(cursor, markKind)}
          >
            라운드 {cursor}에 {LOSS_LABELS[markKind]} 찍기/지우기
          </button>
          <button
            type="button"
            class={secondaryButton}
            disabled={settings.losses.length === 0}
            onClick={() => update({ losses: [] })}
          >
            손실 모두 지우기
          </button>
        </div>
        <LossList
          losses={settings.losses}
          onSelect={round => player.goTo(round)}
        />

        <RoundSummary
          point={point}
          comparePoint={compareRun?.points[cursor] ?? null}
          compareAlgorithm={
            compareRun ? ALGORITHM_LABELS[compareRun.algorithm] : null
          }
          bbr={run.algorithm === "bbr"}
        />
        <RoundTable run={run} compare={compareRun} />

        <p class="text-muted-foreground text-xs leading-relaxed">
          그래프를 누르면 그 라운드에 손실을 찍고, 같은 종류를 다시 누르면
          지웁니다. 그래프에 초점을 두고 {KEY_HELP}입니다. 가정: 세그먼트마다
          ACK 하나(지연 ACK 없음), 보낼 데이터는 늘 있음, rwnd {RWND_SEGMENTS}
          세그먼트, 손실은 찍은 라운드에 하나. RTO 대기 시간은 한 라운드로
          줄였습니다. CUBIC은 RFC 9438을 RTT 단위로 근사했고(C = 0.4, β = 0.7,
          fast convergence 끔, HyStart++ 없음), BBR은 v1의 단계 전환만 그린 개념
          모형입니다.
        </p>
      </div>
    </WidgetFrame>
  );
}

function LossList({
  losses,
  onSelect,
}: {
  losses: CwndSettings["losses"];
  onSelect: (round: number) => void;
}) {
  if (losses.length === 0) {
    return <p class="text-muted-foreground text-xs">찍힌 손실이 없습니다.</p>;
  }
  return (
    <ul
      class="m-0 flex list-none flex-wrap gap-1.5 p-0 text-xs"
      aria-label="찍힌 손실"
    >
      {losses.map(loss => (
        <li key={loss.round}>
          <button
            type="button"
            class="border-border bg-muted/40 rounded-md border px-2 py-0.5 font-mono"
            onClick={() => onSelect(loss.round)}
          >
            라운드 {loss.round}: {LOSS_LABELS[loss.kind]}
          </button>
        </li>
      ))}
    </ul>
  );
}
