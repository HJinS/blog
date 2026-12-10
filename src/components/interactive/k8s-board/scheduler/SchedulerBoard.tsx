import { useMemo, useState } from "preact/hooks";
import ClusterBoard from "../ClusterBoard";
import {
  CheckboxField,
  ChoiceButtons,
  SelectField,
  WidgetFrame,
} from "../../controls";
import { SCORING_STRATEGIES, type ScoringStrategy } from "../scheduling";
import {
  CPU_REQUEST_OPTIONS,
  DEFAULT_CPU_REQUEST,
  presetHasTaint,
  SCHEDULER_PRESETS,
  simulateScheduling,
  type SchedulerPresetId,
} from "./schedulerModel";

type Props = {
  initialPreset?: SchedulerPresetId;
};

const STRATEGY_CHOICES = SCORING_STRATEGIES.map(strategy => ({
  value: strategy,
  label: strategy,
}));

const CPU_CHOICES = CPU_REQUEST_OPTIONS.map(cpu => ({
  value: String(cpu),
  label: `${cpu}m`,
}));

const PRESET_CHOICES = SCHEDULER_PRESETS.map(preset => ({
  value: preset.id,
  label: preset.label,
}));

const LEGEND = [{ tone: "secondary", label: "스케줄링할 Pod" }] as const;

export default function SchedulerBoard({ initialPreset = "article" }: Props) {
  const [preset, setPreset] = useState<SchedulerPresetId>(initialPreset);
  const [strategy, setStrategy] = useState<ScoringStrategy>("LeastAllocated");
  const [cpuRequest, setCpuRequest] = useState(DEFAULT_CPU_REQUEST);
  const [tolerate, setTolerate] = useState(false);

  const result = useMemo(
    () =>
      simulateScheduling({
        preset,
        strategy,
        cpuRequest,
        tolerateControlPlane: tolerate,
      }),
    [preset, strategy, cpuRequest, tolerate]
  );

  return (
    <WidgetFrame label="kube-scheduler 스케줄링 사이클 보드">
      <ChoiceButtons
        label="글의 예시"
        options={PRESET_CHOICES}
        value={preset}
        onChange={setPreset}
      />
      <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        <ChoiceButtons
          label="NodeResourcesFit 점수 전략"
          options={STRATEGY_CHOICES}
          value={strategy}
          onChange={setStrategy}
        />
        {preset === "article" && (
          <SelectField
            label="web Pod의 CPU requests"
            value={cpuRequest}
            options={CPU_CHOICES}
            onChange={raw => setCpuRequest(Number(raw))}
            width="w-40"
          />
        )}
        {presetHasTaint(preset) && (
          <CheckboxField
            label="control-plane taint를 견디는 toleration 추가"
            checked={tolerate}
            onChange={setTolerate}
          />
        )}
      </div>

      <ClusterBoard
        scenario={result.scenario}
        label="스케줄링 단계별 클러스터 상태"
        legend={LEGEND}
      />

      <p class="text-muted-foreground mt-3 text-xs">
        노드 막대의 위쪽은 requests 합, 아래쪽 주황 막대는 실제 사용량입니다.
        Filter와 Score는 requests만 봅니다. 점수는 NodeResourcesFit의 CPU와
        메모리 점수(정수 버림)를 같은 가중치로 평균한 값이며, 다른 Score
        플러그인은 생략했습니다.
      </p>
    </WidgetFrame>
  );
}
