/** Examples from cluster-dns-ndots-coredns.mdx, as calculator presets. */
import {
  DEFAULT_CLUSTER_DOMAIN,
  DEFAULT_NDOTS,
  defaultSearch,
} from "./dnsModel";

export type DnsPreset = {
  readonly id: string;
  readonly label: string;
  readonly name: string;
  readonly namespace: string;
  readonly ndots: number;
  readonly absolute: boolean;
  /** Extra node search domains appended after the kubelet defaults. */
  readonly nodeSearch: readonly string[];
};

/** Services and external names every preset shares. */
export const DEFAULT_SERVICES = ["web.app", "db.data"];
export const DEFAULT_EXTERNAL_NAMES = ["api.example.com"];

const BASE = {
  namespace: "app",
  ndots: DEFAULT_NDOTS,
  absolute: false,
  nodeSearch: [],
} as const;

export const DNS_PRESETS: readonly DnsPreset[] = [
  { ...BASE, id: "external", label: "외부 도메인", name: "api.example.com" },
  { ...BASE, id: "same-ns", label: "같은 네임스페이스 Service", name: "web" },
  {
    ...BASE,
    id: "other-ns",
    label: "다른 네임스페이스 Service",
    name: "db.data",
  },
  {
    ...BASE,
    id: "node-search",
    label: "노드 search 도메인 추가",
    name: "api.example.com",
    nodeSearch: ["corp.internal"],
  },
];

export const DEFAULT_PRESET = DNS_PRESETS[0];

export function presetSearch(preset: DnsPreset): string[] {
  return [
    ...defaultSearch(preset.namespace, DEFAULT_CLUSTER_DOMAIN),
    ...preset.nodeSearch,
  ];
}
