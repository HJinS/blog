import { describe, expect, test } from "vitest";
import {
  clampNdots,
  compareVariants,
  countDots,
  defaultSearch,
  lookup,
  parseList,
  planNames,
  resolve,
  validate,
  type DnsSettings,
  type DnsWorld,
} from "./dnsModel";
import {
  DEFAULT_EXTERNAL_NAMES,
  DEFAULT_SERVICES,
  DNS_PRESETS,
  presetSearch,
} from "./dnsPresets";

const WORLD: DnsWorld = {
  services: DEFAULT_SERVICES,
  externalNames: DEFAULT_EXTERNAL_NAMES,
  clusterDomain: "cluster.local",
};

function settings(overrides: Partial<DnsSettings> = {}): DnsSettings {
  return {
    name: "api.example.com",
    namespace: "app",
    clusterDomain: "cluster.local",
    ndots: 5,
    search: defaultSearch("app", "cluster.local"),
    absolute: false,
    resolver: "glibc",
    ...overrides,
  };
}

function fromPreset(id: string): DnsSettings {
  const preset = DNS_PRESETS.find(p => p.id === id);
  if (!preset) throw new Error(`no preset ${id}`);
  return settings({
    name: preset.name,
    namespace: preset.namespace,
    ndots: preset.ndots,
    absolute: preset.absolute,
    search: presetSearch(preset),
  });
}

const names = (s: DnsSettings) => planNames(s).map(p => p.fqdn);

describe("helpers", () => {
  test("default search list follows kubelet ClusterFirst", () => {
    expect(defaultSearch("lab-dns", "cluster.local")).toEqual([
      "lab-dns.svc.cluster.local",
      "svc.cluster.local",
      "cluster.local",
    ]);
  });

  test("counts dots and parses lists", () => {
    expect(countDots("web")).toBe(0);
    expect(countDots("svc.ns.svc.cluster.local")).toBe(4);
    expect(parseList(" web.app, db.data\nWEB.app ")).toEqual([
      "web.app",
      "db.data",
    ]);
  });

  test("clamps ndots to 0~15", () => {
    expect(clampNdots(-1)).toBe(0);
    expect(clampNdots(20)).toBe(15);
    expect(clampNdots(Number.NaN)).toBe(5);
  });
});

describe("article examples", () => {
  test("external name tries 3 search suffixes then itself: 4 names, 8 packets", () => {
    const result = resolve(fromPreset("external"), WORLD);
    expect(result.attempts.map(a => a.fqdn)).toEqual([
      "api.example.com.app.svc.cluster.local.",
      "api.example.com.svc.cluster.local.",
      "api.example.com.cluster.local.",
      "api.example.com.",
    ]);
    expect(result.attempts.map(a => a.outcome)).toEqual([
      "nxdomain",
      "nxdomain",
      "nxdomain",
      "answer",
    ]);
    expect(result.attempts[3].responder).toBe("upstream");
    expect(result.queryPackets).toBe(8);
    expect(result.totalPackets).toBe(16);
  });

  test("one more node search domain makes it 10 packets (S = 4)", () => {
    const result = resolve(fromPreset("node-search"), WORLD);
    expect(result.attempts).toHaveLength(5);
    expect(result.queryPackets).toBe(10);
  });

  test("same-namespace Service answers on the first suffix", () => {
    const result = resolve(fromPreset("same-ns"), WORLD);
    expect(result.attempts).toHaveLength(1);
    expect(result.answer?.fqdn).toBe("web.app.svc.cluster.local.");
    expect(result.answer?.responder).toBe("coredns");
    expect(result.queryPackets).toBe(2);
  });

  test("other-namespace Service answers on the second suffix", () => {
    const result = resolve(fromPreset("other-ns"), WORLD);
    expect(result.attempts.map(a => a.fqdn)).toEqual([
      "db.data.app.svc.cluster.local.",
      "db.data.svc.cluster.local.",
    ]);
    expect(result.queryPackets).toBe(4);
  });

  test("a trailing dot sends only one pair", () => {
    const result = resolve(settings({ absolute: true }), WORLD);
    expect(result.attempts.map(a => a.fqdn)).toEqual(["api.example.com."]);
    expect(result.queryPackets).toBe(2);
  });
});

describe("ndots boundary", () => {
  test("dots one below ndots still goes through the search list first", () => {
    const fourDots = settings({ name: "web.app.svc.cluster.local" });
    expect(names(fourDots)[0]).toBe(
      "web.app.svc.cluster.local.app.svc.cluster.local."
    );
    const result = resolve(fourDots, WORLD);
    expect(result.attempts).toHaveLength(4);
    expect(result.answer?.fqdn).toBe("web.app.svc.cluster.local.");
  });

  test("dots equal to ndots asks for the name as is first", () => {
    const result = resolve(settings({ ndots: 2 }), WORLD);
    expect(result.attempts.map(a => a.fqdn)).toEqual(["api.example.com."]);
  });

  test("ndots 0 asks for even a single label as is first", () => {
    expect(names(settings({ name: "web", ndots: 0 }))[0]).toBe("web.");
  });

  test("glibc falls back to the search list when the name as is fails", () => {
    const partial = settings({ name: "db.data", ndots: 1 });
    const result = resolve(partial, WORLD);
    expect(result.attempts.map(a => a.fqdn)).toEqual([
      "db.data.",
      "db.data.app.svc.cluster.local.",
      "db.data.svc.cluster.local.",
    ]);
    expect(result.answer?.note).toContain("data");
  });

  test("musl stops after the name as is when dots reach ndots", () => {
    const partial = settings({ name: "db.data", ndots: 1, resolver: "musl" });
    const result = resolve(partial, WORLD);
    expect(result.attempts.map(a => a.fqdn)).toEqual(["db.data."]);
    expect(result.answer).toBeNull();
  });

  test("both resolvers agree when dots are below ndots", () => {
    const glibc = names(settings());
    expect(names(settings({ resolver: "musl" }))).toEqual(glibc);
  });

  test("an unknown name walks the whole list and fails", () => {
    const result = resolve(settings({ name: "nope" }), WORLD);
    expect(result.answer).toBeNull();
    expect(result.attempts).toHaveLength(result.planned);
    expect(result.queryPackets).toBe(8);
  });
});

describe("lookup", () => {
  test("cluster zone names are answered or refused by CoreDNS", () => {
    expect(lookup("web.app.svc.cluster.local.", WORLD)).toMatchObject({
      outcome: "answer",
      responder: "coredns",
    });
    expect(lookup("web.svc.cluster.local.", WORLD)).toMatchObject({
      outcome: "nxdomain",
      responder: "coredns",
    });
  });

  test("respects a custom cluster domain", () => {
    const world = { ...WORLD, clusterDomain: "k8s.internal" };
    expect(lookup("web.app.svc.k8s.internal.", world).outcome).toBe("answer");
    expect(lookup("web.app.svc.cluster.local.", world).responder).toBe(
      "upstream"
    );
  });
});

describe("compareVariants", () => {
  test("shows packets shrinking as ndots drops or a dot is added", () => {
    const rows = compareVariants(settings(), WORLD);
    const packets = Object.fromEntries(
      rows.map(row => [row.label, row.resolution.queryPackets])
    );
    expect(packets).toEqual({
      "ndots:1": 2,
      "ndots:2": 2,
      "ndots:3": 8,
      "ndots:4": 8,
      "ndots:5": 8,
      "끝에 점 (FQDN)": 2,
    });
    expect(rows.filter(row => row.current).map(row => row.label)).toEqual([
      "ndots:5",
    ]);
  });

  test("adds the current ndots when it is outside 1~5", () => {
    const rows = compareVariants(settings({ ndots: 8 }), WORLD);
    expect(rows.map(row => row.label)).toContain("ndots:8");
  });

  test("marks the FQDN row as current for an absolute name", () => {
    const rows = compareVariants(settings({ absolute: true }), WORLD);
    expect(rows.find(row => row.current)?.key).toBe("fqdn");
  });
});

describe("validate", () => {
  test("accepts the defaults", () => {
    expect(validate(settings(), WORLD)).toEqual([]);
  });

  test("rejects bad names, namespaces and service entries", () => {
    expect(validate(settings({ name: "" }), WORLD)).toHaveLength(1);
    expect(validate(settings({ name: "bad..name" }), WORLD)).toHaveLength(1);
    expect(validate(settings({ namespace: "App" }), WORLD)).toHaveLength(1);
    const world = { ...WORLD, services: ["web"] };
    expect(validate(settings(), world).join(" ")).toContain(
      "이름.네임스페이스"
    );
  });

  test("limits the search list length", () => {
    const search = ["a", "b", "c", "d", "e", "f", "g"];
    expect(validate(settings({ search }), WORLD).join(" ")).toContain(
      "6개까지"
    );
  });
});
