import { useMemo, useState } from "preact/hooks";
import {
  ErrorList,
  rangeOptions,
  SelectField,
  TextField,
  WidgetFrame,
} from "../controls";
import { DEFAULT_KEYS } from "./kafkaPresets";
import { partitionTone } from "./KafkaViews";
import { partitionForKey } from "./murmur2";

type Props = {
  initialKeys?: string;
  initialPartitions?: number;
};

const MAX_KEYS = 24;
const MAX_KEY_LENGTH = 40;
const COMPARE_NONE = "0";

function parseKeys(raw: string): { keys: string[]; errors: string[] } {
  const keys = [
    ...new Set(
      raw
        .split(/[\s,]+/)
        .map(key => key.trim())
        .filter(key => key.length > 0)
    ),
  ];
  const errors = [
    ...(keys.length === 0 ? ["키를 하나 이상 적어 주세요."] : []),
    ...(keys.length > MAX_KEYS
      ? [`키는 ${MAX_KEYS}개까지 넣을 수 있습니다.`]
      : []),
    ...(keys.some(key => key.length > MAX_KEY_LENGTH)
      ? [`키 하나는 ${MAX_KEY_LENGTH}자까지입니다.`]
      : []),
  ];
  return { keys, errors };
}

export default function KafkaKeyPartitioner({
  initialKeys = DEFAULT_KEYS,
  initialPartitions = 4,
}: Props) {
  const [raw, setRaw] = useState(initialKeys);
  const [partitions, setPartitions] = useState(initialPartitions);
  const [compare, setCompare] = useState(COMPARE_NONE);
  const parsed = useMemo(() => parseKeys(raw), [raw]);
  const compareCount = Number(compare);
  const rows = useMemo(
    () =>
      parsed.errors.length > 0
        ? []
        : parsed.keys.map(key => ({
            placement: partitionForKey(key, partitions),
            after:
              compareCount > 0
                ? partitionForKey(key, compareCount).partition
                : null,
          })),
    [parsed, partitions, compareCount]
  );
  const moved = rows.filter(
    row => row.after !== null && row.after !== row.placement.partition
  ).length;

  return (
    <WidgetFrame label="Kafka 키 파티셔너">
      <div class="flex flex-wrap items-end gap-x-4 gap-y-3">
        <TextField
          label="키 (쉼표나 공백으로 구분)"
          value={raw}
          invalid={parsed.errors.length > 0}
          onInput={setRaw}
          width="w-full sm:w-96"
        />
        <SelectField
          label="파티션 수"
          value={partitions}
          options={rangeOptions(1, 12)}
          onChange={value => setPartitions(Number(value))}
          width="w-24"
        />
        <SelectField
          label="바꿀 파티션 수"
          value={compare}
          options={[
            { value: COMPARE_NONE, label: "비교 안 함" },
            ...rangeOptions(1, 12),
          ]}
          onChange={setCompare}
          width="w-28"
        />
      </div>

      {parsed.errors.length > 0 ? (
        <ErrorList errors={parsed.errors} />
      ) : (
        <div class="mt-4 grid gap-3">
          <ul
            class="grid list-none gap-1.5 p-0"
            aria-label="키별 해시와 파티션"
          >
            {rows.map(({ placement, after }) => (
              <li
                key={placement.key}
                class="border-border grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-md border px-2 py-1.5 text-xs sm:grid-cols-[10rem_minmax(0,1fr)_auto]"
              >
                <span class="font-mono font-bold break-all sm:col-start-1 sm:row-start-1">
                  {placement.key}
                </span>
                <span class="text-muted-foreground col-span-2 row-start-2 font-mono wrap-break-word sm:col-span-1 sm:col-start-2 sm:row-start-1">
                  murmur2 = {placement.hash} {"->"} toPositive ={" "}
                  {placement.positive} {"->"} % {partitions} ={" "}
                  {placement.partition}
                </span>
                <span class="col-start-2 row-start-1 flex items-center gap-1 justify-self-end sm:col-start-3">
                  <span
                    class={`rounded border px-1.5 font-mono font-bold ${partitionTone(placement.partition)}`}
                  >
                    P{placement.partition}
                  </span>
                  {after !== null && (
                    <>
                      <span aria-hidden="true">{"->"}</span>
                      <span
                        class={`rounded border px-1.5 font-mono font-bold ${partitionTone(after)} ${after !== placement.partition ? "ring-2 ring-red-500/70" : ""}`}
                      >
                        P{after}
                      </span>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>

          <ul
            class="grid list-none grid-cols-2 gap-1.5 p-0 sm:grid-cols-4"
            aria-label="파티션별 키"
          >
            {Array.from({ length: partitions }, (_, partition) => {
              const keys = rows
                .filter(row => row.placement.partition === partition)
                .map(row => row.placement.key);
              return (
                <li
                  key={partition}
                  class={`min-w-0 rounded-md border px-2 py-1 text-xs ${partitionTone(partition)}`}
                >
                  <span class="font-mono font-bold">Partition {partition}</span>
                  <span class="text-muted-foreground"> · {keys.length}개</span>
                  <div class="font-mono break-all">
                    {keys.length > 0 ? keys.join(", ") : "-"}
                  </div>
                </li>
              );
            })}
          </ul>

          <p class="text-sm" role="status" aria-live="polite">
            같은 키는 언제나 같은 파티션으로 갑니다.
            {compareCount > 0 &&
              ` 파티션을 ${partitions}개에서 ${compareCount}개로 바꾸면 키 ${rows.length}개 중 ${moved}개의 파티션이 바뀌어, 그 키의 이전 메시지와 새 메시지가 서로 다른 파티션에 놓입니다.`}
          </p>
        </div>
      )}

      <p class="text-muted-foreground mt-3 text-xs">
        Java 클라이언트의 기본 파티셔너(BuiltInPartitioner)는 키를 UTF-8로
        직렬화한 바이트에 murmur2를 적용하고, 부호 비트를 지운 값(toPositive,
        절댓값이 아님)을 파티션 수로 나눈 나머지를 씁니다. 키가 없으면 해시를
        쓰지 않고 배치 단위로 파티션을 고릅니다(스티키, 3.3부터는 브로커 부하를
        반영).
      </p>
    </WidgetFrame>
  );
}
