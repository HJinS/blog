import { useId, useState } from "preact/hooks";
import {
  clampNdots,
  compareVariants,
  DEFAULT_CLUSTER_DOMAIN,
  defaultSearch,
  MAX_NDOTS,
  MIN_NDOTS,
  parseList,
  resolve,
  validate,
  type DnsSettings,
  type DnsWorld,
  type Resolver,
  type Variant,
} from "./dnsModel";
import {
  DEFAULT_EXTERNAL_NAMES,
  DEFAULT_PRESET,
  DEFAULT_SERVICES,
  DNS_PRESETS,
  presetSearch,
  type DnsPreset,
} from "./dnsPresets";
import { AttemptList, CompareTable, PacketSummary } from "./DnsViews";

const inputClass =
  "border-border bg-background text-foreground w-full min-w-0 rounded-md border px-2 py-1.5 font-mono text-sm";
const primaryButton =
  "bg-accent text-accent-foreground rounded-md px-3 py-1.5 text-sm font-semibold";
const secondaryButton =
  "border-border bg-muted text-foreground rounded-md border px-3 py-1.5 text-sm disabled:opacity-40";
const fieldClass = "flex min-w-0 flex-col gap-1 text-xs";

type Props = {
  /** Preset id to start with (see dnsPresets.ts). */
  initialPreset?: string;
};

function findPreset(id: string | undefined): DnsPreset {
  return DNS_PRESETS.find(preset => preset.id === id) ?? DEFAULT_PRESET;
}

export default function DnsNdotsCalculator({ initialPreset }: Props) {
  const start = findPreset(initialPreset);
  const [name, setName] = useState(start.name);
  const [absolute, setAbsolute] = useState(start.absolute);
  const [namespace, setNamespace] = useState(start.namespace);
  const [clusterDomain, setClusterDomain] = useState(DEFAULT_CLUSTER_DOMAIN);
  const [ndots, setNdots] = useState(start.ndots);
  const [resolver, setResolver] = useState<Resolver>("glibc");
  const [searchText, setSearchText] = useState(presetSearch(start).join(" "));
  const [searchEdited, setSearchEdited] = useState(start.nodeSearch.length > 0);
  const [servicesText, setServicesText] = useState(DEFAULT_SERVICES.join(" "));
  const [externalText, setExternalText] = useState(
    DEFAULT_EXTERNAL_NAMES.join(" ")
  );
  const [presetId, setPresetId] = useState<string | null>(start.id);
  const presetLabelId = useId();

  const search = searchEdited
    ? parseList(searchText)
    : defaultSearch(namespace, clusterDomain);
  const settings: DnsSettings = {
    name,
    namespace,
    clusterDomain,
    ndots,
    search,
    absolute,
    resolver,
  };
  const world: DnsWorld = {
    services: parseList(servicesText),
    externalNames: parseList(externalText),
    clusterDomain,
  };
  const errors = validate(settings, world);
  const resolution = errors.length === 0 ? resolve(settings, world) : null;
  const variants = resolution ? compareVariants(settings, world) : [];

  const edit = (update: () => void) => {
    update();
    setPresetId(null);
  };

  const changeName = (raw: string) =>
    edit(() => {
      const trailingDot = /\.\s*$/.test(raw) && raw.trim().length > 1;
      setName(trailingDot ? raw.trim().replace(/\.+$/, "") : raw);
      if (trailingDot) setAbsolute(true);
    });

  /** Namespace and domain feed the default search list unless edited. */
  const changeScope = (nextNamespace: string, nextDomain: string) =>
    edit(() => {
      setNamespace(nextNamespace);
      setClusterDomain(nextDomain);
      if (!searchEdited) {
        setSearchText(defaultSearch(nextNamespace, nextDomain).join(" "));
      }
    });

  const resetSearch = () =>
    edit(() => {
      setSearchEdited(false);
      setSearchText(defaultSearch(namespace, clusterDomain).join(" "));
    });

  const applyPreset = (preset: DnsPreset) => {
    setName(preset.name);
    setAbsolute(preset.absolute);
    setNamespace(preset.namespace);
    setClusterDomain(DEFAULT_CLUSTER_DOMAIN);
    setNdots(preset.ndots);
    setSearchText(presetSearch(preset).join(" "));
    setSearchEdited(preset.nodeSearch.length > 0);
    setServicesText(DEFAULT_SERVICES.join(" "));
    setExternalText(DEFAULT_EXTERNAL_NAMES.join(" "));
    setPresetId(preset.id);
  };

  const applyVariant = (variant: Variant) =>
    edit(() => {
      setNdots(variant.ndots);
      setAbsolute(variant.absolute);
    });

  return (
    <div
      class="not-prose border-border bg-background text-foreground my-8 rounded-xl border p-3 sm:p-5"
      data-pagefind-ignore
      role="group"
      aria-label="ndots와 search 목록 질의 계산기"
    >
      <div class="flex flex-col gap-1 text-xs">
        <span id={presetLabelId}>글의 예시</span>
        <div
          class="flex flex-wrap gap-1.5"
          role="group"
          aria-labelledby={presetLabelId}
        >
          {DNS_PRESETS.map(preset => (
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

      <div class="mt-4 flex flex-wrap items-end gap-x-3 gap-y-2">
        <label class={`${fieldClass} flex-1 basis-48`}>
          조회할 이름
          <input
            class={inputClass}
            value={name}
            spellcheck={false}
            autocomplete="off"
            onInput={e => changeName(e.currentTarget.value)}
          />
        </label>
        <label class="flex items-center gap-2 py-1.5 text-sm">
          <input
            type="checkbox"
            class="accent-accent size-4"
            checked={absolute}
            onChange={e => edit(() => setAbsolute(e.currentTarget.checked))}
          />
          끝에 점 (FQDN)
        </label>
      </div>

      <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label class={fieldClass}>
          Pod 네임스페이스
          <input
            class={inputClass}
            value={namespace}
            spellcheck={false}
            autocomplete="off"
            onInput={e => changeScope(e.currentTarget.value, clusterDomain)}
          />
        </label>
        <label class={fieldClass}>
          클러스터 도메인
          <input
            class={inputClass}
            value={clusterDomain}
            spellcheck={false}
            autocomplete="off"
            onInput={e => changeScope(namespace, e.currentTarget.value)}
          />
        </label>
        <label class={fieldClass}>
          ndots ({MIN_NDOTS}~{MAX_NDOTS})
          <input
            class={inputClass}
            type="number"
            min={MIN_NDOTS}
            max={MAX_NDOTS}
            value={ndots}
            onInput={e => {
              const raw = e.currentTarget.value;
              if (raw === "") return;
              edit(() => setNdots(clampNdots(Number(raw))));
            }}
          />
        </label>
        <label class={fieldClass}>
          resolver
          <select
            class={inputClass}
            value={resolver}
            onChange={e =>
              edit(() => setResolver(e.currentTarget.value as Resolver))
            }
          >
            <option value="glibc">glibc</option>
            <option value="musl">musl (Alpine)</option>
          </select>
        </label>
      </div>

      <div class="mt-2 flex flex-wrap items-end gap-2">
        <label class={`${fieldClass} flex-1 basis-64`}>
          search 목록 (순서대로, 공백 구분)
          <input
            class={inputClass}
            value={searchText}
            spellcheck={false}
            autocomplete="off"
            onInput={e =>
              edit(() => {
                setSearchText(e.currentTarget.value);
                setSearchEdited(true);
              })
            }
          />
        </label>
        <button
          type="button"
          class={secondaryButton}
          disabled={!searchEdited}
          onClick={resetSearch}
        >
          네임스페이스로 다시 만들기
        </button>
      </div>

      <div class="mt-2 grid gap-2 sm:grid-cols-2">
        <label class={fieldClass}>
          있는 Service (이름.네임스페이스, 공백 구분)
          <input
            class={inputClass}
            value={servicesText}
            spellcheck={false}
            autocomplete="off"
            onInput={e => edit(() => setServicesText(e.currentTarget.value))}
          />
        </label>
        <label class={fieldClass}>
          상위 DNS에 있는 외부 이름 (공백 구분)
          <input
            class={inputClass}
            value={externalText}
            spellcheck={false}
            autocomplete="off"
            onInput={e => edit(() => setExternalText(e.currentTarget.value))}
          />
        </label>
      </div>

      <p class="sr-only" role="status" aria-live="polite">
        {resolution
          ? `이름 ${resolution.attempts.length}개 질의, 질의 패킷 ${resolution.queryPackets}개, ${resolution.answer ? "해석 성공" : "해석 실패"}`
          : `입력 오류 ${errors.length}개`}
      </p>

      {resolution ? (
        <div class="mt-4 grid gap-3">
          <p class="text-sm">
            <span class="font-mono">options ndots:{ndots}</span> ·{" "}
            {resolution.rule}
          </p>
          <AttemptList resolution={resolution} />
          <PacketSummary resolution={resolution} />
          <CompareTable variants={variants} onApply={applyVariant} />
        </div>
      ) : (
        <ul class="mt-4 list-disc pl-5 text-sm text-red-600 dark:text-red-400">
          {errors.map(error => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}

      <p class="text-muted-foreground mt-3 text-xs">
        각 이름마다 A와 AAAA를 함께 보낸다고 가정합니다(getaddrinfo 기본 동작).
        응답은 CoreDNS kubernetes 플러그인 규칙(서비스.네임스페이스.svc.도메인만
        존재)과 위에 적은 외부 이름으로만 판단합니다.
      </p>
    </div>
  );
}
