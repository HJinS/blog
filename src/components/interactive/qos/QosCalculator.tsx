import { useId, useMemo, useRef, useState } from "preact/hooks";
import { analyzePod, MAX_CONTAINERS, type ContainerSpec } from "./qosModel";
import {
  blankContainer,
  DEFAULT_PRESET,
  QOS_PRESETS,
  type QosPreset,
} from "./qosPresets";
import {
  ContainerEditor,
  ContainerResults,
  inputClass,
  PodSummary,
  primaryButton,
  QosVerdict,
  secondaryButton,
  type ContainerField,
  type EditableContainer,
} from "./QosViews";

type Props = {
  /** Preset id to start with (see qosPresets.ts). */
  initialPreset?: string;
};

function findPreset(id: string | undefined): QosPreset {
  return QOS_PRESETS.find(preset => preset.id === id) ?? DEFAULT_PRESET;
}

export default function QosCalculator({ initialPreset }: Props) {
  const start = findPreset(initialPreset);
  const nextId = useRef(0);
  const withIds = (specs: readonly ContainerSpec[]): EditableContainer[] =>
    specs.map(spec => ({ ...spec, id: `c${nextId.current++}` }));

  const [containers, setContainers] = useState<readonly EditableContainer[]>(
    () => withIds(start.spec.containers)
  );
  const [nodeMemory, setNodeMemory] = useState(start.spec.nodeMemory);
  const [nodeCritical, setNodeCritical] = useState(start.spec.nodeCritical);
  const [presetId, setPresetId] = useState<string | null>(start.id);
  const presetLabelId = useId();

  const analysis = useMemo(
    () => analyzePod({ containers, nodeMemory, nodeCritical }),
    [containers, nodeMemory, nodeCritical]
  );

  const applyPreset = (preset: QosPreset) => {
    setContainers(withIds(preset.spec.containers));
    setNodeMemory(preset.spec.nodeMemory);
    setNodeCritical(preset.spec.nodeCritical);
    setPresetId(preset.id);
  };

  const edit = (update: () => void) => {
    update();
    setPresetId(null);
  };

  const changeField = (id: string, field: ContainerField, value: string) =>
    edit(() =>
      setContainers(previous =>
        previous.map(c => (c.id === id ? { ...c, [field]: value } : c))
      )
    );

  const removeContainer = (id: string) =>
    edit(() => setContainers(previous => previous.filter(c => c.id !== id)));

  const addContainer = () =>
    edit(() =>
      setContainers(previous => [
        ...previous,
        ...withIds([blankContainer(previous.length + 1)]),
      ])
    );

  return (
    <div
      class="not-prose border-border bg-background text-foreground my-8 rounded-xl border p-3 sm:p-5"
      data-pagefind-ignore
      role="group"
      aria-label="QoS 클래스와 cgroup 값 계산기"
    >
      <div class="flex flex-col gap-1 text-xs">
        <span id={presetLabelId}>글의 예시</span>
        <div
          class="flex flex-wrap gap-1.5"
          role="group"
          aria-labelledby={presetLabelId}
        >
          {QOS_PRESETS.map(preset => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={preset.id === presetId}
              class={preset.id === presetId ? primaryButton : secondaryButton}
              onClick={() => applyPreset(preset)}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div class="mt-4 grid gap-3">
        {containers.map((container, index) => (
          <ContainerEditor
            key={container.id}
            container={container}
            index={index}
            canRemove={containers.length > 1}
            onChange={changeField}
            onRemove={removeContainer}
          />
        ))}
      </div>

      <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
        <button
          type="button"
          class={secondaryButton}
          disabled={containers.length >= MAX_CONTAINERS}
          onClick={addContainer}
        >
          컨테이너 추가
        </button>
        <label class="flex w-28 flex-col gap-1 text-xs">
          노드 메모리 용량
          <input
            class={inputClass}
            value={nodeMemory}
            spellcheck={false}
            autocomplete="off"
            onInput={e => edit(() => setNodeMemory(e.currentTarget.value))}
          />
        </label>
        <label class="flex items-center gap-2 py-1.5 text-sm">
          <input
            type="checkbox"
            class="accent-accent size-4"
            checked={nodeCritical}
            onChange={e => edit(() => setNodeCritical(e.currentTarget.checked))}
          />
          system-node-critical Pod
        </label>
      </div>

      <p class="text-muted-foreground mt-2 text-xs">
        빈 칸은 지정하지 않은 값입니다. CPU는 250m, 0.5, 메모리는 64Mi, 1Gi처럼
        씁니다. 사이드카(restartPolicy: Always) init 컨테이너와 Pod 수준
        resources는 다루지 않습니다.
      </p>

      <p class="sr-only" role="status" aria-live="polite">
        {analysis.ok
          ? `QoS 클래스 ${analysis.qosClass}`
          : `입력 오류 ${analysis.errors.length}개`}
      </p>
      <div class="mt-4 grid gap-3">
        {analysis.ok ? (
          <>
            <QosVerdict
              qosClass={analysis.qosClass}
              reasons={analysis.reasons}
            />
            {analysis.warnings.map(warning => (
              <p
                key={warning}
                class="text-sm text-amber-700 dark:text-amber-300"
              >
                {warning}
              </p>
            ))}
          </>
        ) : (
          <ul class="list-disc pl-5 text-sm text-red-600 dark:text-red-400">
            {analysis.errors.map(error => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        )}
      </div>

      {analysis.ok && (
        <div class="mt-3 grid gap-3">
          <PodSummary
            requests={analysis.effectiveRequests}
            limits={analysis.effectiveLimits}
            pod={analysis.pod}
          />
          <ContainerResults results={analysis.containerResults} />
        </div>
      )}

      <p class="text-muted-foreground mt-3 text-xs">
        cpu.weight는 runc 1.3.2, crun 1.23 이후의 새 변환식 값이고, 괄호 안은
        예전 선형식 값입니다. memory.max의 max와 cpu.max의 max는 상한
        없음입니다. pause(sandbox) 컨테이너는 -998, kubelet은 -999로 고정입니다.
      </p>
    </div>
  );
}
