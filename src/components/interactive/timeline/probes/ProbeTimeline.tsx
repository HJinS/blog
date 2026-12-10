import { useMemo, useState } from "preact/hooks";
import {
  CheckboxField,
  ChoiceButtons,
  ErrorList,
  SelectField,
  WidgetFrame,
  type Choice,
} from "../../controls";
import Timeline from "../Timeline";
import {
  findProbePreset,
  PROBE_PRESETS,
  type ProbePresetId,
} from "./probePresets";
import {
  QUICK_STOP_SECONDS,
  SLOW_RESPONSE_SECONDS,
  type FaultKind,
  type ProbeKind,
  type ProbeSettings,
  type ProbeSpec,
} from "./probeSimulation";
import { simulateProbeTimeline } from "./probesModel";

type Props = {
  initialPreset?: ProbePresetId;
};

type SpecField = Exclude<keyof ProbeSpec, "enabled">;
type AppField = "bootSeconds" | "faultStartSeconds" | "faultDurationSeconds";

const PRESET_CHOICES = PROBE_PRESETS.map(preset => ({
  value: preset.id,
  label: preset.label,
}));

function choices(values: readonly number[], unit = ""): Choice<string>[] {
  return values.map(value => ({
    value: String(value),
    label: `${value}${unit}`,
  }));
}

const SPEC_FIELDS: readonly {
  field: SpecField;
  label: string;
  options: Choice<string>[];
}[] = [
  {
    field: "initialDelaySeconds",
    label: "initialDelay",
    options: choices([0, 5, 10, 15, 20, 30, 60], "초"),
  },
  {
    field: "periodSeconds",
    label: "period",
    options: choices([1, 2, 3, 5, 10], "초"),
  },
  {
    field: "timeoutSeconds",
    label: "timeout",
    options: choices([1, 2, 3, 5], "초"),
  },
  {
    field: "failureThreshold",
    label: "failureThreshold",
    options: choices([1, 2, 3, 5, 10, 30]),
  },
  {
    field: "successThreshold",
    label: "successThreshold",
    options: choices([1, 2, 3]),
  },
];

const ONLY_ONE = choices([1]);

const FAULT_CHOICES: readonly Choice<FaultKind>[] = [
  { value: "none", label: "없음" },
  { value: "deadlock", label: "데드락 (재시작해야 풀림)" },
  { value: "ready-fail", label: "/ready만 실패 (의존 서비스)" },
  { value: "slow", label: `응답 ${SLOW_RESPONSE_SECONDS}초로 느려짐` },
];

const APP_FIELDS: readonly {
  field: AppField;
  label: string;
  options: Choice<string>[];
}[] = [
  {
    field: "bootSeconds",
    label: "앱 기동 시간",
    options: choices([0, 5, 10, 20, 30, 60, 90], "초"),
  },
  {
    field: "faultStartSeconds",
    label: "장애 시작",
    options: choices([10, 30, 40, 60, 70, 90, 120], "초"),
  },
  {
    field: "faultDurationSeconds",
    label: "장애 길이 (데드락 제외)",
    options: choices([10, 20, 30, 60], "초"),
  },
];

const DURATION_CHOICES = choices([60, 120, 150, 180, 300], "초");

const PROBE_TITLES: Readonly<Record<ProbeKind, string>> = {
  startup: "startupProbe",
  liveness: "livenessProbe",
  readiness: "readinessProbe",
};

function ProbeFields({
  kind,
  spec,
  onChange,
}: {
  kind: ProbeKind;
  spec: ProbeSpec;
  onChange: (spec: ProbeSpec) => void;
}) {
  return (
    <fieldset class="border-border min-w-0 rounded-md border px-2.5 pt-1 pb-2.5">
      <legend class="px-1 font-mono text-xs font-bold">
        {PROBE_TITLES[kind]}
      </legend>
      <CheckboxField
        label="정의함"
        checked={spec.enabled}
        onChange={enabled => onChange({ ...spec, enabled })}
      />
      {spec.enabled && (
        <div class="grid grid-cols-2 gap-x-2 gap-y-2">
          {SPEC_FIELDS.map(item => {
            const fixed =
              item.field === "successThreshold" && kind !== "readiness";
            return (
              <SelectField
                key={item.field}
                label={fixed ? `${item.label} (1 고정)` : item.label}
                value={spec[item.field]}
                options={fixed ? ONLY_ONE : item.options}
                onChange={raw =>
                  onChange({ ...spec, [item.field]: Number(raw) })
                }
                width="w-full min-w-0"
              />
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

export default function ProbeTimeline({ initialPreset = "lab" }: Props) {
  const [presetId, setPresetId] = useState<ProbePresetId | null>(initialPreset);
  const [settings, setSettings] = useState<ProbeSettings>(
    findProbePreset(initialPreset).settings
  );
  const result = useMemo(() => simulateProbeTimeline(settings), [settings]);

  const choosePreset = (id: ProbePresetId) => {
    setPresetId(id);
    setSettings(findProbePreset(id).settings);
  };

  const change = (patch: Partial<ProbeSettings>) => {
    setPresetId(null);
    setSettings(previous => ({ ...previous, ...patch }));
  };

  return (
    <WidgetFrame label="probe 타임라인">
      <ChoiceButtons
        label="예시 (글의 설정)"
        options={PRESET_CHOICES}
        value={presetId}
        onChange={choosePreset}
      />

      <div class="mt-3 grid gap-2 lg:grid-cols-3">
        {(["startup", "liveness", "readiness"] as const).map(kind => (
          <ProbeFields
            key={kind}
            kind={kind}
            spec={settings[kind]}
            onChange={spec => change({ [kind]: spec })}
          />
        ))}
      </div>

      <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        {APP_FIELDS.map(item => (
          <SelectField
            key={item.field}
            label={item.label}
            value={settings[item.field]}
            options={item.options}
            onChange={raw => change({ [item.field]: Number(raw) })}
            width="w-36"
          />
        ))}
        <SelectField
          label="일시 장애"
          value={settings.fault}
          options={FAULT_CHOICES}
          onChange={raw => change({ fault: raw as FaultKind })}
          width="w-56"
        />
        <SelectField
          label="보는 시간"
          value={settings.durationSeconds}
          options={DURATION_CHOICES}
          onChange={raw => change({ durationSeconds: Number(raw) })}
          width="w-28"
        />
        <CheckboxField
          label="앱이 SIGTERM을 무시 (실습의 sh)"
          checked={settings.ignoresSigterm}
          onChange={ignoresSigterm => change({ ignoresSigterm })}
        />
      </div>

      {result.ok ? (
        <Timeline
          scenario={result.scenario}
          label="컨테이너 시작 뒤 probe 실행과 Ready 전환, 재시작의 시간 흐름"
        />
      ) : (
        <ErrorList errors={result.errors} />
      )}

      <p class="text-muted-foreground mt-3 text-xs">
        t=0은 Pod의 첫 컨테이너 시작이고, probe 워커도 이때 같이 시작한다고
        가정했습니다. kubelet 코드대로 probe는 워커 시작 기준 periodSeconds
        간격으로 돌고, initialDelaySeconds는 컨테이너 시작 시각부터 잽니다.
        Ready가 아닐 때 상태 동기화가 readiness를 즉시 한 번 더 돌리는 동작과
        재시작 백오프(직전에 죽은 컨테이너의 종료 시각부터 10초, 20초, 40초
        식으로 두 배, 상한 300초가 아직 안 지났을 때만 기다리므로 첫 재시작은
        바로 일어남)도 kubelet 코드를 따랐습니다. SIGTERM을 처리하는 앱은{" "}
        {QUICK_STOP_SECONDS}초 안에, 무시하는 앱은 grace 30초 뒤 SIGKILL로
        끝납니다.
      </p>
    </WidgetFrame>
  );
}
