import { useMemo, useState } from "preact/hooks";
import ClusterBoard from "../ClusterBoard";
import {
  CheckboxField,
  ChoiceButtons,
  ErrorList,
  rangeOptions,
  SelectField,
  TextField,
  WidgetFrame,
} from "../../controls";
import {
  MAX_REPLICAS,
  MIN_REPLICAS,
  READY_SECONDS,
  RETRY_SECONDS,
  simulateDrain,
  type BudgetField,
  type UnhealthyPodEvictionPolicy,
} from "./pdbDrainModel";

const FIELD_CHOICES = [
  { value: "minAvailable", label: "minAvailable" },
  { value: "maxUnavailable", label: "maxUnavailable" },
] as const;

const POLICY_CHOICES = [
  { value: "IfHealthyBudget", label: "IfHealthyBudget (기본)" },
  { value: "AlwaysAllow", label: "AlwaysAllow" },
] as const;

const LEGEND = [
  { tone: "primary", label: "node-1에 있던 Pod" },
  { tone: "secondary", label: "ReplicaSet이 만든 대체 Pod" },
] as const;

export default function PdbDrainBoard() {
  const [replicas, setReplicas] = useState(3);
  const [budgetField, setBudgetField] = useState<BudgetField>("minAvailable");
  const [budgetValue, setBudgetValue] = useState("2");
  const [unhealthyPods, setUnhealthyPods] = useState(0);
  const [policy, setPolicy] =
    useState<UnhealthyPodEvictionPolicy>("IfHealthyBudget");
  const [pending, setPending] = useState(false);

  const result = useMemo(
    () =>
      simulateDrain({
        replicas,
        budgetField,
        budgetValue,
        unhealthyPods: Math.min(unhealthyPods, replicas),
        policy,
        replacementsPending: pending,
      }),
    [replicas, budgetField, budgetValue, unhealthyPods, policy, pending]
  );

  return (
    <WidgetFrame label="PDB와 kubectl drain 보드">
      <div class="flex flex-wrap items-end gap-x-4 gap-y-3">
        <SelectField
          label="replicas"
          value={replicas}
          options={rangeOptions(MIN_REPLICAS, MAX_REPLICAS)}
          onChange={raw => setReplicas(Number(raw))}
          width="w-24"
        />
        <ChoiceButtons
          label="PDB 필드"
          options={FIELD_CHOICES}
          value={budgetField}
          onChange={setBudgetField}
        />
        <TextField
          label="값 (2 또는 50%)"
          value={budgetValue}
          invalid={!result.ok}
          onInput={setBudgetValue}
          width="w-32"
        />
      </div>
      <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        <SelectField
          label="Ready가 아닌 Pod 수"
          value={Math.min(unhealthyPods, replicas)}
          options={rangeOptions(0, replicas)}
          onChange={raw => setUnhealthyPods(Number(raw))}
          width="w-36"
        />
        <ChoiceButtons
          label="unhealthyPodEvictionPolicy"
          options={POLICY_CHOICES}
          value={policy}
          onChange={setPolicy}
        />
        <CheckboxField
          label="다른 노드가 꽉 차 대체 Pod가 Pending"
          checked={pending}
          onChange={setPending}
        />
      </div>

      {result.ok ? (
        <ClusterBoard
          scenario={result.scenario}
          label="drain 단계별 클러스터 상태"
          legend={LEGEND}
        />
      ) : (
        <ErrorList errors={result.errors} />
      )}

      <p class="text-muted-foreground mt-3 text-xs">
        Deployment의 Pod가 모두 node-1에 있고 drain은 node-1을 비웁니다. drain은
        Pod마다 eviction을 보내고 429를 받으면 {RETRY_SECONDS}초 뒤 다시
        보냅니다. 대체 Pod는 생성 약 {READY_SECONDS}초 뒤 Ready가 되고, 축출된
        Pod는 3초 안에 종료된다고 가정했습니다.
      </p>
    </WidgetFrame>
  );
}
