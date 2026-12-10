/**
 * Pure model of the stub resolver search algorithm in a Pod.
 *
 * Given resolv.conf settings it lists the names the resolver actually asks
 * for, in order, and predicts what cluster DNS answers for each:
 * - glibc (res_search): fewer dots than ndots -> search suffixes first, the
 *   name as is last. At least ndots dots -> the name as is first, and if that
 *   fails the search suffixes after it. A trailing dot -> only the name.
 * - musl: same, except that with at least ndots dots it asks only for the
 *   name as is and never uses the search list.
 * getaddrinfo asks for A and AAAA of every name, so each name costs two query
 * packets (and two responses). The first name with an answer ends the search.
 */

export type Resolver = "glibc" | "musl";
export const RESOLVERS: readonly Resolver[] = ["glibc", "musl"];

export const DEFAULT_CLUSTER_DOMAIN = "cluster.local";
export const DEFAULT_NDOTS = 5;
export const MIN_NDOTS = 0;
/** glibc caps ndots at 15. */
export const MAX_NDOTS = 15;
export const MAX_SEARCH = 6;
export const MAX_LIST_ITEMS = 8;
/** A and AAAA sent for every name. */
export const RECORD_TYPES_PER_NAME = 2;
/** The comparison table always shows ndots 1 through 5. */
const COMPARE_NDOTS = [1, 2, 3, 4, 5];

const LABEL = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/;
const NAMESPACE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const MAX_NAME_LENGTH = 253;

export type DnsSettings = {
  /** Name as typed, without the trailing dot. */
  readonly name: string;
  readonly namespace: string;
  readonly clusterDomain: string;
  readonly ndots: number;
  readonly search: readonly string[];
  /** Trailing dot (FQDN). */
  readonly absolute: boolean;
  readonly resolver: Resolver;
};

export type DnsWorld = {
  /** Services that exist, as `name.namespace`. */
  readonly services: readonly string[];
  /** Names outside the cluster domain that upstream DNS can answer. */
  readonly externalNames: readonly string[];
  readonly clusterDomain: string;
};

export type Outcome = "answer" | "nxdomain";
export type Responder = "coredns" | "upstream";

export type Attempt = {
  /** Fully qualified, with the trailing dot. */
  readonly fqdn: string;
  readonly via: "search" | "as-is";
  readonly outcome: Outcome;
  readonly responder: Responder;
  readonly note: string;
};

export type Resolution = {
  readonly dots: number;
  readonly rule: string;
  readonly attempts: readonly Attempt[];
  /** Names the resolver would try if every attempt failed. */
  readonly planned: number;
  readonly answer: Attempt | null;
  readonly queryPackets: number;
  readonly totalPackets: number;
};

type PlannedName = Pick<Attempt, "fqdn" | "via">;

export function normalizeName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.+$/, "");
}

export function countDots(name: string): number {
  return name.split(".").length - 1;
}

/** kubelet's ClusterFirst search list for a Pod in `namespace`. */
export function defaultSearch(
  namespace: string,
  clusterDomain: string
): string[] {
  const domain = normalizeName(clusterDomain);
  const ns = namespace.trim().toLowerCase();
  return [`${ns}.svc.${domain}`, `svc.${domain}`, domain];
}

/** Splits on spaces, commas or new lines and drops duplicates. */
export function parseList(raw: string): string[] {
  const items = raw
    .split(/[\s,]+/)
    .map(normalizeName)
    .filter(item => item.length > 0);
  return [...new Set(items)];
}

export function clampNdots(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_NDOTS;
  return Math.min(Math.max(Math.trunc(value), MIN_NDOTS), MAX_NDOTS);
}

/** The full order the resolver would walk if nothing answered. */
export function planNames(settings: DnsSettings): PlannedName[] {
  const name = normalizeName(settings.name);
  const asIs: PlannedName = { fqdn: `${name}.`, via: "as-is" };
  if (settings.absolute) return [asIs];
  const searched = settings.search.map(
    (suffix): PlannedName => ({
      fqdn: `${name}.${normalizeName(suffix)}.`,
      via: "search",
    })
  );
  if (countDots(name) < settings.ndots) return [...searched, asIs];
  return settings.resolver === "musl" ? [asIs] : [asIs, ...searched];
}

export function describeRule(settings: DnsSettings): string {
  const dots = countDots(normalizeName(settings.name));
  const count = `점 ${dots}개`;
  if (settings.absolute) {
    return "이름이 점으로 끝나(FQDN) search 목록 없이 이름 그대로 한 번만 질의합니다.";
  }
  if (dots < settings.ndots) {
    return `${count} < ndots ${settings.ndots}: search 접미사 ${settings.search.length}개를 먼저 차례로 붙여 보고, 모두 NXDOMAIN이면 이름 그대로 질의합니다.`;
  }
  if (settings.resolver === "musl") {
    return `${count} ≥ ndots ${settings.ndots}: 이름 그대로만 질의합니다. musl은 이 경우 search 목록을 쓰지 않습니다.`;
  }
  return `${count} ≥ ndots ${settings.ndots}: 이름 그대로 먼저 질의하고, NXDOMAIN이면 glibc는 search 목록을 이어서 시도합니다.`;
}

function externalLookup(
  name: string,
  world: DnsWorld
): Pick<Attempt, "outcome" | "responder" | "note"> {
  return world.externalNames.map(normalizeName).includes(name)
    ? {
        outcome: "answer",
        responder: "upstream",
        note: "클러스터 밖 이름, forward로 상위 DNS가 응답",
      }
    : {
        outcome: "nxdomain",
        responder: "upstream",
        note: "클러스터 밖 이름, 상위 DNS에도 없음",
      };
}

/** What cluster DNS (CoreDNS) would answer for one fully qualified name. */
export function lookup(
  fqdn: string,
  world: DnsWorld
): Pick<Attempt, "outcome" | "responder" | "note"> {
  const name = normalizeName(fqdn);
  const domain = normalizeName(world.clusterDomain);
  if (name !== domain && !name.endsWith(`.${domain}`)) {
    return externalLookup(name, world);
  }
  const service = world.services
    .map(entry => entry.split("."))
    .find(([svc, ns]) => name === `${svc}.${ns}.svc.${domain}`);
  return service
    ? {
        outcome: "answer",
        responder: "coredns",
        note: `Service ${service[0]} (네임스페이스 ${service[1]})`,
      }
    : {
        outcome: "nxdomain",
        responder: "coredns",
        note: "클러스터 존에 없는 이름, CoreDNS가 바로 NXDOMAIN",
      };
}

export function resolve(settings: DnsSettings, world: DnsWorld): Resolution {
  const planned = planNames(settings);
  const looked = planned.map(entry => ({
    ...entry,
    ...lookup(entry.fqdn, world),
  }));
  const answerIndex = looked.findIndex(a => a.outcome === "answer");
  const attempts =
    answerIndex === -1 ? looked : looked.slice(0, answerIndex + 1);
  const queryPackets = attempts.length * RECORD_TYPES_PER_NAME;
  return {
    dots: countDots(normalizeName(settings.name)),
    rule: describeRule(settings),
    attempts,
    planned: planned.length,
    answer: answerIndex === -1 ? null : looked[answerIndex],
    queryPackets,
    totalPackets: queryPackets * 2,
  };
}

export type Variant = {
  readonly key: string;
  readonly label: string;
  readonly ndots: number;
  readonly absolute: boolean;
  readonly current: boolean;
  readonly resolution: Resolution;
};

/** Same lookup with ndots 1~5 (and the current ndots) and with a trailing dot. */
export function compareVariants(
  settings: DnsSettings,
  world: DnsWorld
): Variant[] {
  const ndotsValues = [...new Set([...COMPARE_NDOTS, settings.ndots])].sort(
    (a, b) => a - b
  );
  const relative = ndotsValues.map(ndots => ({
    key: `ndots-${ndots}`,
    label: `ndots:${ndots}`,
    ndots,
    absolute: false,
    current: !settings.absolute && ndots === settings.ndots,
  }));
  const fqdn = {
    key: "fqdn",
    label: "끝에 점 (FQDN)",
    ndots: settings.ndots,
    absolute: true,
    current: settings.absolute,
  };
  return [...relative, fqdn].map(variant => ({
    ...variant,
    resolution: resolve(
      { ...settings, ndots: variant.ndots, absolute: variant.absolute },
      world
    ),
  }));
}

function domainErrors(label: string, value: string): string[] {
  const name = normalizeName(value);
  if (name.length === 0) return [`${label}을 입력하세요.`];
  if (name.length > MAX_NAME_LENGTH) {
    return [`${label}은 ${MAX_NAME_LENGTH}자 이하여야 합니다.`];
  }
  const badLabel = name.split(".").find(part => !LABEL.test(part));
  return badLabel === undefined
    ? []
    : [
        `${label} "${name}"의 "${badLabel}" 부분이 올바른 DNS 레이블이 아닙니다.`,
      ];
}

function listErrors(
  label: string,
  items: readonly string[],
  max: number
): string[] {
  const tooMany =
    items.length > max ? [`${label}은 ${max}개까지 넣을 수 있습니다.`] : [];
  return [
    ...tooMany,
    ...items.flatMap(item => domainErrors(`${label} 항목`, item)),
  ];
}

function serviceErrors(services: readonly string[]): string[] {
  const shape = services
    .filter(entry => entry.split(".").length !== 2)
    .map(
      entry =>
        `Service "${entry}"는 "이름.네임스페이스" 모양(점 1개)으로 적어 주세요.`
    );
  return [...shape, ...listErrors("Service", services, MAX_LIST_ITEMS)];
}

/** Every problem with the inputs; empty when they can be resolved. */
export function validate(settings: DnsSettings, world: DnsWorld): string[] {
  const namespaceErrors = NAMESPACE.test(settings.namespace.trim())
    ? []
    : ["네임스페이스는 소문자, 숫자, 하이픈으로 된 63자 이하여야 합니다."];
  const longestSuffix = Math.max(
    0,
    ...settings.search.map(s => normalizeName(s).length + 1)
  );
  const tooLong =
    normalizeName(settings.name).length + longestSuffix > MAX_NAME_LENGTH
      ? [`search 접미사를 붙인 이름이 ${MAX_NAME_LENGTH}자를 넘습니다.`]
      : [];
  return [
    ...domainErrors("조회할 이름", settings.name),
    ...namespaceErrors,
    ...domainErrors("클러스터 도메인", settings.clusterDomain),
    ...listErrors("search 목록", settings.search, MAX_SEARCH),
    ...tooLong,
    ...serviceErrors(world.services),
    ...listErrors("외부 이름", world.externalNames, MAX_LIST_ITEMS),
  ];
}
