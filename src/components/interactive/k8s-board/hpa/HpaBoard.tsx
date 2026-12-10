import { useMemo, useState } from "preact/hooks";
import ClusterBoard from "../ClusterBoard";
import {
  CheckboxField,
  ChoiceButtons,
  ErrorList,
  rangeOptions,
  SelectField,
  WidgetFrame,
} from "../../controls";
import { MAX_REPLICAS_LIMIT, SYNC_SECONDS, simulateHpa } from "./hpaModel";
import {
  findHpaPreset,
  HPA_PRESETS,
  type HpaPresetId,
  type HpaSettings,
} from "./hpaPresets";

type Props = {
  initialPreset?: HpaPresetId;
};

const PRESET_CHOICES = HPA_PRESETS.map(preset => ({
  value: preset.id,
  label: preset.label,
}));

const TARGET_CHOICES = [30, 50, 60, 70, 80, 90].map(value => ({
  value: String(value),
  label: `${value}%`,
}));

const TOLERANCE_CHOICES = [0, 5, 10, 20].map(value => ({
  value: String(value),
  label: `${value}%`,
}));

const WINDOW_CHOICES = [0, 60, 300].map(value => ({
  value: String(value),
  label: `${value}초`,
}));

const LEGEND = [{ tone: "primary", label: "Deployment의 Pod" }] as const;

export default function HpaBoard({ initialPreset = "lab" }: Props) {
  const [presetId, setPresetId] = useState<HpaPresetId>(initialPreset);
  const preset = findHpaPreset(presetId);
  const [settings, setSettings] = useState<HpaSettings>(preset.settings);
  const [requestsMissing, setRequestsMissing] = useState(false);

  const result = useMemo(
    () => simulateHpa({ ...settings, preset, requestsMissing }),
    [settings, preset, requestsMissing]
  );

  const choosePreset = (id: HpaPresetId) => {
    setPresetId(id);
    setSettings(findHpaPreset(id).settings);
  };

  const update = (field: keyof HpaSettings) => (raw: string) =>
    setSettings(previous => ({ ...previous, [field]: Number(raw) }));

  return (
    <WidgetFrame label="HPA 알고리즘 보드">
      <ChoiceButtons
        label="부하 시나리오 (글의 예시)"
        options={PRESET_CHOICES}
        value={presetId}
        onChange={choosePreset}
      />
      <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        <SelectField
          label="목표 CPU Utilization"
          value={settings.targetUtilization}
          options={TARGET_CHOICES}
          onChange={update("targetUtilization")}
          width="w-36"
        />
        <SelectField
          label="tolerance"
          value={settings.tolerancePercent}
          options={TOLERANCE_CHOICES}
          onChange={update("tolerancePercent")}
          width="w-24"
        />
        <SelectField
          label="scale-down 안정화"
          value={settings.scaleDownWindowSeconds}
          options={WINDOW_CHOICES}
          onChange={update("scaleDownWindowSeconds")}
          width="w-32"
        />
        <SelectField
          label="minReplicas"
          value={settings.minReplicas}
          options={rangeOptions(1, 4)}
          onChange={update("minReplicas")}
          width="w-24"
        />
        <SelectField
          label="maxReplicas"
          value={settings.maxReplicas}
          options={rangeOptions(4, MAX_REPLICAS_LIMIT)}
          onChange={update("maxReplicas")}
          width="w-24"
        />
        <CheckboxField
          label="Pod에 CPU requests 없음"
          checked={requestsMissing}
          onChange={setRequestsMissing}
        />
      </div>

      {result.ok ? (
        <ClusterBoard
          scenario={result.scenario}
          label="HPA 계산 주기별 클러스터 상태"
          legend={LEGEND}
        />
      ) : (
        <ErrorList errors={result.errors} />
      )}

      <p class="text-muted-foreground mt-3 text-xs">
        한 단계는 HPA 컨트롤러의 {SYNC_SECONDS}초 주기 한 번입니다. Pod CPU
        requests는 {preset.cpuRequest}m이고, 새 Pod는 다음 주기에 메트릭 없이
        Ready, 그다음 주기부터 메트릭이 잡힌다고 가정했습니다. 속도 정책은
        기본값 (올릴 때 15초마다 +100% 또는 +4개 중 큰 쪽, 내릴 때 15초마다
        100%)이고 scale-up 안정화 윈도우는 0초입니다. tolerance는 올림과 내림에
        같이 적용합니다.
      </p>
    </WidgetFrame>
  );
}
