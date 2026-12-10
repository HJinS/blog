import { useMemo, useState } from "preact/hooks";
import ClusterBoard from "../ClusterBoard";
import {
  CheckboxField,
  ErrorList,
  rangeOptions,
  SelectField,
  TextField,
  WidgetFrame,
  secondaryButton,
} from "../../controls";
import {
  MAX_REPLICAS,
  MIN_REPLICAS,
  NEW_HASH,
  OLD_HASH,
  simulateRollingUpdate,
} from "./rollingUpdateModel";

type Props = {
  initialReplicas?: number;
  initialMaxSurge?: string;
  initialMaxUnavailable?: string;
};

const PRESETS = [
  { label: "글의 예시 (4, 1, 1)", replicas: 4, surge: "1", unavailable: "1" },
  {
    label: "기본값 (3, 25%, 25%)",
    replicas: 3,
    surge: "25%",
    unavailable: "25%",
  },
  {
    label: "surge만 (4, 100%, 0)",
    replicas: 4,
    surge: "100%",
    unavailable: "0",
  },
] as const;

const LEGEND = [
  { tone: "primary", label: `v1, 옛 RS web-${OLD_HASH}` },
  { tone: "secondary", label: `v2, 새 RS web-${NEW_HASH}` },
] as const;

export default function RollingUpdateBoard({
  initialReplicas = 4,
  initialMaxSurge = "1",
  initialMaxUnavailable = "1",
}: Props) {
  const [replicas, setReplicas] = useState(initialReplicas);
  const [maxSurge, setMaxSurge] = useState(initialMaxSurge);
  const [maxUnavailable, setMaxUnavailable] = useState(initialMaxUnavailable);
  const [broken, setBroken] = useState(false);

  const result = useMemo(
    () =>
      simulateRollingUpdate({
        replicas,
        maxSurge,
        maxUnavailable,
        newPodsBecomeReady: !broken,
      }),
    [replicas, maxSurge, maxUnavailable, broken]
  );

  return (
    <WidgetFrame label="Deployment 롤링 업데이트 보드">
      <div class="flex flex-wrap gap-1.5" role="group" aria-label="예시 설정">
        {PRESETS.map(preset => (
          <button
            key={preset.label}
            type="button"
            class={secondaryButton}
            onClick={() => {
              setReplicas(preset.replicas);
              setMaxSurge(preset.surge);
              setMaxUnavailable(preset.unavailable);
            }}
          >
            {preset.label}
          </button>
        ))}
      </div>
      <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        <SelectField
          label="replicas"
          value={replicas}
          options={rangeOptions(MIN_REPLICAS, MAX_REPLICAS)}
          onChange={raw => setReplicas(Number(raw))}
          width="w-24"
        />
        <TextField
          label="maxSurge (1 또는 25%)"
          value={maxSurge}
          invalid={!result.ok}
          onInput={setMaxSurge}
          width="w-36"
        />
        <TextField
          label="maxUnavailable (1 또는 25%)"
          value={maxUnavailable}
          invalid={!result.ok}
          onInput={setMaxUnavailable}
          width="w-44"
        />
        <CheckboxField
          label="새 Pod가 Ready가 되지 않음 (readiness 실패)"
          checked={broken}
          onChange={setBroken}
        />
      </div>

      {result.ok ? (
        <>
          <p class="mt-3 text-sm">
            surge {result.fenceposts.surge}개(올림), unavailable{" "}
            {result.fenceposts.unavailable}개(내림
            {result.fenceposts.bumped ? ", 둘 다 0이라 1로 올림" : ""}): RS 합
            상한 <strong>{result.maxTotal}</strong>, available 하한{" "}
            <strong>{result.minAvailable}</strong>
          </p>
          <ClusterBoard
            scenario={result.scenario}
            label="롤링 업데이트 단계별 클러스터 상태"
            legend={LEGEND}
          />
        </>
      ) : (
        <ErrorList errors={result.errors} />
      )}

      <p class="text-muted-foreground mt-3 text-xs">
        Pod requests는 250m / 256Mi, minReadySeconds는 0입니다. 컨트롤러는 한
        번의 동기화에서 새 RS를 늘리거나 옛 RS를 줄이는 것 중 하나만 하고, 할
        일이 없으면 Pod가 Ready가 되거나 사라지기를 기다립니다.
      </p>
    </WidgetFrame>
  );
}
