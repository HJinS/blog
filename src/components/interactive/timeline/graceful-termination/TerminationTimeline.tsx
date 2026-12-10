import { useMemo, useState } from "preact/hooks";
import {
  CheckboxField,
  ChoiceButtons,
  SelectField,
  WidgetFrame,
  type Choice,
} from "../../controls";
import { ENDPOINTSLICE_UPDATE_SECONDS } from "../k8sTiming";
import Timeline from "../Timeline";
import {
  findTerminationPreset,
  simulateTermination,
  TERMINATION_PRESETS,
  type TerminationPresetId,
  type TerminationSettings,
} from "./terminationModel";

type Props = {
  initialPreset?: TerminationPresetId;
};

type NumericField = Exclude<keyof TerminationSettings, "ignoresSigterm">;

const PRESET_CHOICES = TERMINATION_PRESETS.map(preset => ({
  value: preset.id,
  label: preset.label,
}));

function secondsChoices(values: readonly number[]): Choice<string>[] {
  return values.map(value => ({ value: String(value), label: `${value}초` }));
}

const FIELDS: readonly {
  field: NumericField;
  label: string;
  options: Choice<string>[];
}[] = [
  {
    field: "preStopSeconds",
    label: "preStop sleep",
    options: secondsChoices([0, 2, 5, 8, 10, 15, 20, 30, 40]),
  },
  {
    field: "drainSeconds",
    label: "앱 drain 시간",
    options: secondsChoices([0, 1, 2, 5, 10, 15, 25]),
  },
  {
    field: "gracePeriodSeconds",
    label: "terminationGracePeriod",
    options: secondsChoices([2, 5, 10, 15, 20, 30, 40, 45, 60]),
  },
  {
    field: "kubeProxyDelaySeconds",
    label: "kube-proxy 반영 지연",
    options: secondsChoices([0, 1, 2, 5, 10]),
  },
  {
    field: "lbDelaySeconds",
    label: "Ingress/LB 반영 지연",
    options: secondsChoices([0, 2, 5, 10, 15, 30]),
  },
];

export default function TerminationTimeline({
  initialPreset = "article",
}: Props) {
  const [presetId, setPresetId] = useState<TerminationPresetId | null>(
    initialPreset
  );
  const [settings, setSettings] = useState<TerminationSettings>(
    findTerminationPreset(initialPreset).settings
  );
  const result = useMemo(() => simulateTermination(settings), [settings]);

  const choosePreset = (id: TerminationPresetId) => {
    setPresetId(id);
    setSettings(findTerminationPreset(id).settings);
  };

  const update = (field: NumericField) => (raw: string) => {
    setPresetId(null);
    setSettings(previous => ({ ...previous, [field]: Number(raw) }));
  };

  const updateSigterm = (ignoresSigterm: boolean) => {
    setPresetId(null);
    setSettings(previous => ({ ...previous, ignoresSigterm }));
  };

  return (
    <WidgetFrame label="Pod 종료 타임라인">
      <ChoiceButtons
        label="예시 (글의 설정)"
        options={PRESET_CHOICES}
        value={presetId}
        onChange={choosePreset}
      />
      <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        {FIELDS.map(item => (
          <SelectField
            key={item.field}
            label={item.label}
            value={settings[item.field]}
            options={item.options}
            onChange={update(item.field)}
            width="w-36"
          />
        ))}
        <CheckboxField
          label="앱이 SIGTERM을 무시 (PID 1)"
          checked={settings.ignoresSigterm}
          onChange={updateSigterm}
        />
      </div>

      <Timeline
        scenario={result.scenario}
        label="Pod 삭제 뒤 kubelet 경로와 엔드포인트 경로의 시간 흐름"
      />

      <p class="text-muted-foreground mt-3 text-xs">
        t=0은 삭제 요청입니다. EndpointSlice 갱신은 삭제{" "}
        {ENDPOINTSLICE_UPDATE_SECONDS}초 뒤로 두고, kube-proxy와 Ingress/LB
        지연은 그 뒤부터 잽니다. 앱은 SIGTERM을 받는 순간 새 연결을 거부하고
        진행 중 요청만 drain한다고 가정했습니다(preStop 동안에는 정상 처리).
        kubelet은 preStop을 grace 안에서만 기다리고, SIGTERM 뒤에는 남은 grace를
        주되 최소 2초는 보장합니다. 다른 정상 Pod가 있어 kube-proxy가
        terminating 엔드포인트를 쓰지 않는 경우입니다.
      </p>
    </WidgetFrame>
  );
}
