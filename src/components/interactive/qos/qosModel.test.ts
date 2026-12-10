import { describe, expect, test } from "vitest";
import {
  analyzePod,
  burstableOomScoreAdj,
  milliCpuToQuota,
  milliCpuToShares,
  sharesToWeight,
  sharesToWeightLegacy,
  type ContainerSpec,
  type PodAnalysis,
  type PodSpec,
} from "./qosModel";
import { QOS_PRESETS } from "./qosPresets";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

function container(
  name: string,
  values: Partial<ContainerSpec> = {}
): ContainerSpec {
  return {
    name,
    kind: "app",
    cpuRequest: "",
    cpuLimit: "",
    memoryRequest: "",
    memoryLimit: "",
    ...values,
  };
}

function pod(
  containers: ContainerSpec[],
  extra: Partial<PodSpec> = {}
): PodSpec {
  return { containers, nodeMemory: "8Gi", nodeCritical: false, ...extra };
}

type Analysis = Extract<PodAnalysis, { ok: true }>;

function analyze(spec: PodSpec): Analysis {
  const result = analyzePod(spec);
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result;
}

function preset(id: string): PodSpec {
  const found = QOS_PRESETS.find(p => p.id === id);
  if (!found) throw new Error(`no preset ${id}`);
  return found.spec;
}

describe("kubelet conversions", () => {
  test.each([
    [0, 2],
    [1, 2],
    [100, 102],
    [250, 256],
    [1000, 1024],
    [300_000, 262_144],
  ])("milliCpuToShares(%i) = %i", (milli, shares) => {
    expect(milliCpuToShares(milli)).toBe(shares);
  });

  test.each([
    [0, 0],
    [1, 1000],
    [500, 50_000],
    [2000, 200_000],
  ])("milliCpuToQuota(%i) = %i", (milli, quota) => {
    expect(milliCpuToQuota(milli)).toBe(quota);
  });

  test("new shares to weight formula passes the three anchor points", () => {
    expect(sharesToWeight(2)).toBe(1);
    expect(sharesToWeight(1024)).toBe(100);
    expect(sharesToWeight(262_144)).toBe(10_000);
    expect(sharesToWeight(256)).toBe(35);
  });

  test("legacy linear formula maps 1 CPU to 39, below the v2 default 100", () => {
    expect(sharesToWeightLegacy(2)).toBe(1);
    expect(sharesToWeightLegacy(1024)).toBe(39);
    expect(sharesToWeightLegacy(256)).toBe(10);
    expect(sharesToWeightLegacy(262_144)).toBe(10_000);
  });

  test("Burstable oom_score_adj follows the kubelet heuristic and clamps", () => {
    expect(burstableOomScoreAdj(64 * MIB, 8 * GIB)).toBe(993);
    expect(burstableOomScoreAdj(0, 8 * GIB)).toBe(999);
    expect(burstableOomScoreAdj(8 * GIB, 8 * GIB)).toBe(3);
    expect(burstableOomScoreAdj(16 * GIB, 8 * GIB)).toBe(3);
  });
});

describe("analyzePod with the article examples", () => {
  test("250m/64Mi requests with 500m/128Mi limits is Burstable", () => {
    const result = analyze(preset("article"));
    expect(result.qosClass).toBe("Burstable");
    expect(result.reasons.join(" ")).toContain("250m ≠ limits 500m");
    const [app] = result.containerResults;
    expect(app).toMatchObject({
      cpuShares: 256,
      cpuWeight: 35,
      cpuWeightLegacy: 10,
      cpuMax: "50000 100000",
      memoryMax: "134217728",
      oomScoreAdj: 993,
    });
    expect(result.pod.path).toContain("kubepods-burstable-pod");
    expect(result.pod.cpuMax).toBe("50000 100000");
    expect(result.pod.memoryMax).toBe("134217728");
  });

  test("equal requests and limits is Guaranteed with -997", () => {
    const result = analyze(preset("guaranteed"));
    expect(result.qosClass).toBe("Guaranteed");
    expect(result.pod.path).toBe("kubepods.slice/kubepods-pod<uid>.slice");
    expect(result.containerResults[0]).toMatchObject({
      cpuShares: 512,
      cpuMax: "50000 100000",
      oomScoreAdj: -997,
    });
  });

  test("no values at all is BestEffort with minimum shares and 1000", () => {
    const result = analyze(preset("besteffort"));
    expect(result.qosClass).toBe("BestEffort");
    expect(result.effectiveRequests).toEqual({ cpu: null, memory: null });
    expect(result.pod).toMatchObject({
      cpuShares: 2,
      cpuWeight: 1,
      cpuMax: "max 100000",
      memoryMax: "max",
    });
    expect(result.containerResults[0].oomScoreAdj).toBe(1000);
  });

  test("CPU limit omitted leaves cpu.max unlimited but caps memory", () => {
    const result = analyze(preset("no-cpu-limit"));
    expect(result.qosClass).toBe("Burstable");
    expect(result.containerResults[0].cpuMax).toBe("max 100000");
    expect(result.containerResults[0].memoryMax).toBe("134217728");
    expect(result.pod.cpuMax).toBe("max 100000");
  });
});

describe("analyzePod edge cases", () => {
  test("limits only: requests default to limits, so the Pod is Guaranteed", () => {
    const result = analyze(preset("limits-only"));
    expect(result.qosClass).toBe("Guaranteed");
    expect(result.containers[0].defaulted).toEqual(["cpu", "memory"]);
    expect(result.containers[0].requests).toEqual({
      cpu: 500,
      memory: 128 * MIB,
    });
    expect(result.reasons.join(" ")).toContain("limits와 같은 값으로 채웁니다");
    expect(result.containerResults[0].cpuShares).toBe(512);
  });

  test("requests only is Burstable with no cgroup limits", () => {
    const spec = pod([
      container("app", { cpuRequest: "250m", memoryRequest: "64Mi" }),
    ]);
    const result = analyze(spec);
    expect(result.qosClass).toBe("Burstable");
    expect(result.reasons.join(" ")).toContain("250m만 있고 limits 없음");
    expect(result.effectiveLimits).toEqual({ cpu: null, memory: null });
    expect(result.containerResults[0]).toMatchObject({
      cpuShares: 256,
      cpuMax: "max 100000",
      memoryMax: "max",
      oomScoreAdj: 993,
    });
  });

  test("a CPU limit alone is Burstable because memory has no values", () => {
    const result = analyze(pod([container("app", { cpuLimit: "1" })]));
    expect(result.qosClass).toBe("Burstable");
    expect(result.reasons.join(" ")).toContain(
      "app 메모리: requests와 limits가 모두 없음"
    );
  });

  test("one Guaranteed and one empty container make the Pod Burstable", () => {
    const result = analyze(
      pod([
        container("app", {
          cpuRequest: "1",
          cpuLimit: "1",
          memoryRequest: "1Gi",
          memoryLimit: "1Gi",
        }),
        container("log-agent"),
      ])
    );
    expect(result.qosClass).toBe("Burstable");
    expect(result.effectiveRequests).toEqual({ cpu: 1000, memory: GIB });
    expect(result.effectiveLimits).toEqual({ cpu: null, memory: null });
    expect(result.pod.cpuMax).toBe("max 100000");
    expect(result.pod.memoryMax).toBe("max");
    const [app, agent] = result.containerResults;
    expect(app.oomScoreAdj).toBe(1000 - Math.floor((1000 * GIB) / (8 * GIB)));
    expect(agent.oomScoreAdj).toBe(999);
    expect(agent.cpuMax).toBe("max 100000");
  });

  test("an init container without values also breaks Guaranteed", () => {
    const result = analyze(preset("partial"));
    expect(result.qosClass).toBe("Burstable");
    expect(result.reasons.join(" ")).toContain("migrate(init) CPU");
    expect(result.effectiveRequests.cpu).toBe(500);
  });

  test("effective request is the larger of app sum and init max", () => {
    const result = analyze(
      pod([
        container("a", { cpuRequest: "100m", memoryRequest: "64Mi" }),
        container("b", { cpuRequest: "200m", memoryRequest: "64Mi" }),
        container("setup", {
          kind: "init",
          cpuRequest: "1",
          memoryRequest: "32Mi",
        }),
      ])
    );
    expect(result.effectiveRequests).toEqual({ cpu: 1000, memory: 128 * MIB });
    expect(result.pod.cpuShares).toBe(1024);
  });

  test("Pod limits apply only when every container declares them", () => {
    const limited = (name: string, cpu: string) =>
      container(name, { cpuRequest: cpu, cpuLimit: cpu, memoryLimit: "256Mi" });
    const result = analyze(pod([limited("a", "200m"), limited("b", "300m")]));
    expect(result.qosClass).toBe("Guaranteed");
    expect(result.effectiveLimits).toEqual({ cpu: 500, memory: 512 * MIB });
    expect(result.pod.cpuMax).toBe("50000 100000");
    expect(result.pod.memoryMax).toBe(String(512 * MIB));
  });

  test("system-node-critical gets -997 even when BestEffort", () => {
    const result = analyze(pod([container("app")], { nodeCritical: true }));
    expect(result.qosClass).toBe("BestEffort");
    expect(result.containerResults[0].oomScoreAdj).toBe(-997);
  });

  test("a memory request larger than the node clamps to 3 and warns", () => {
    const result = analyze(pod([container("app", { memoryRequest: "9Gi" })]));
    expect(result.containerResults[0].oomScoreAdj).toBe(3);
    expect(result.containerResults[0].oomReason).toContain("하한 3");
    expect(result.warnings).toHaveLength(1);
  });
});

describe("analyzePod validation", () => {
  function errorsOf(spec: PodSpec): readonly string[] {
    const result = analyzePod(spec);
    return result.ok ? [] : result.errors;
  }

  test("rejects requests larger than limits like the API server", () => {
    const errors = errorsOf(
      pod([container("app", { cpuRequest: "1", cpuLimit: "500m" })])
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("requests 1가 limits 500m보다 큽니다");
  });

  test("rejects duplicate and invalid names", () => {
    const errors = errorsOf(pod([container("app"), container("app")]));
    expect(errors.join(" ")).toContain("중복");
    expect(errorsOf(pod([container("App_1")])).join(" ")).toContain("소문자");
  });

  test("needs at least one app container", () => {
    const errors = errorsOf(pod([container("init", { kind: "init" })]));
    expect(errors.join(" ")).toContain("앱 컨테이너");
  });

  test("reports unreadable quantities and node memory", () => {
    const errors = errorsOf(
      pod([container("app", { memoryLimit: "128m" })], { nodeMemory: "" })
    );
    expect(errors).toHaveLength(2);
  });
});
