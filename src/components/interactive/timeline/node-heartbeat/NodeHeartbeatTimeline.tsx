import { useMemo, useState } from "preact/hooks";
import {
  ChoiceButtons,
  SelectField,
  WidgetFrame,
  type Choice,
} from "../../controls";
import {
  ENDPOINTSLICE_UPDATE_SECONDS,
  KUBE_PROXY_SYNC_SECONDS,
  LEASE_RENEW_SECONDS,
} from "../k8sTiming";
import Timeline from "../Timeline";
import {
  findNodePreset,
  NODE_PRESETS,
  simulateNodeHeartbeat,
  type NodeFailure,
  type NodePresetId,
  type NodeSettings,
  type Workload,
} from "./nodeHeartbeatModel";

type Props = {
  initialPreset?: NodePresetId;
};

type NumericField =
  | "monitorPeriodSeconds"
  | "gracePeriodSeconds"
  | "tolerationSeconds"
  | "podStartSeconds";

const NEVER = "never";

const PRESET_CHOICES = NODE_PRESETS.map(preset => ({
  value: preset.id,
  label: preset.label,
}));

function seconds(values: readonly number[]): Choice<string>[] {
  return values.map(value => ({ value: String(value), label: `${value}초` }));
}

const FAILURE_CHOICES: readonly Choice<NodeFailure>[] = [
  { value: "power-off", label: "노드 전원 꺼짐" },
  { value: "kubelet-stop", label: "kubelet만 멈춤 (컨테이너는 실행)" },
];

const WORKLOAD_CHOICES: readonly Choice<Workload>[] = [
  { value: "deployment", label: "Deployment" },
  { value: "statefulset", label: "StatefulSet" },
];

const RECOVER_CHOICES: readonly Choice<string>[] = [
  { value: NEVER, label: "돌아오지 않음" },
  ...seconds([30, 60, 120, 300, 420]),
];

const NUMERIC_FIELDS: readonly {
  field: NumericField;
  label: string;
  options: Choice<string>[];
}[] = [
  {
    field: "monitorPeriodSeconds",
    label: "node-monitor-period",
    options: seconds([1, 2, 5, 10]),
  },
  {
    field: "gracePeriodSeconds",
    label: "node-monitor-grace-period",
    options: seconds([20, 40, 50, 60, 120]),
  },
  {
    field: "tolerationSeconds",
    label: "tolerationSeconds",
    options: seconds([0, 30, 60, 120, 300, 600]),
  },
  {
    field: "podStartSeconds",
    label: "Pod 기동~Ready",
    options: seconds([5, 10, 30, 60]),
  },
];

export default function NodeHeartbeatTimeline({
  initialPreset = "article",
}: Props) {
  const [presetId, setPresetId] = useState<NodePresetId | null>(initialPreset);
  const [settings, setSettings] = useState<NodeSettings>(
    findNodePreset(initialPreset).settings
  );
  const result = useMemo(() => simulateNodeHeartbeat(settings), [settings]);

  const choosePreset = (id: NodePresetId) => {
    setPresetId(id);
    setSettings(findNodePreset(id).settings);
  };

  const change = (patch: Partial<NodeSettings>) => {
    setPresetId(null);
    setSettings(previous => ({ ...previous, ...patch }));
  };

  return (
    <WidgetFrame label="노드 하트비트 타임라인">
      <ChoiceButtons
        label="예시"
        options={PRESET_CHOICES}
        value={presetId}
        onChange={choosePreset}
      />
      <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        <SelectField
          label="장애 종류"
          value={settings.failure}
          options={FAILURE_CHOICES}
          onChange={raw => change({ failure: raw as NodeFailure })}
          width="w-60"
        />
        <SelectField
          label="워크로드"
          value={settings.workload}
          options={WORKLOAD_CHOICES}
          onChange={raw => change({ workload: raw as Workload })}
          width="w-36"
        />
        {NUMERIC_FIELDS.map(item => (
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
          label="kubelet 복귀"
          value={settings.recoverAtSeconds ?? NEVER}
          options={RECOVER_CHOICES}
          onChange={raw =>
            change({ recoverAtSeconds: raw === NEVER ? null : Number(raw) })
          }
          width="w-36"
        />
      </div>

      <Timeline
        scenario={result.scenario}
        label="노드가 끊긴 뒤 Lease, Node 상태, taint, Pod 축출의 시간 흐름"
      />

      <p class="text-muted-foreground mt-3 text-xs">
        t=0은 마지막 Lease 갱신이고, 노드 컨트롤러가 이 시각의 검사에서 그
        갱신을 봤다고 가정했습니다(실제로는 관측까지 검사 주기만큼 늦을 수
        있습니다). kubelet은 {LEASE_RENEW_SECONDS}초마다 갱신합니다. 엔드포인트
        반영은 EndpointSlice {ENDPOINTSLICE_UPDATE_SECONDS}초, kube-proxy{" "}
        {KUBE_PROXY_SYNC_SECONDS}초로 두었습니다. 존 단위 축출 속도 제한은 노드
        하나라 넣지 않았고, DaemonSet Pod는 축출되지 않습니다.
      </p>
    </WidgetFrame>
  );
}
