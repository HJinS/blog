import { describe, expect, test } from "vitest";
import {
  DEFAULT_PROBE,
  findProbePreset,
  PROBE_PRESETS,
  type ProbePresetId,
} from "./probePresets";
import {
  isInBackoff,
  nextBackoff,
  simulateProbes,
  type ProbeKind,
  type ProbeSettings,
} from "./probeSimulation";
import { simulateProbeTimeline, validateProbeSettings } from "./probesModel";

const OFF = { ...DEFAULT_PROBE, enabled: false };

function settingsOf(
  id: ProbePresetId,
  overrides: Partial<ProbeSettings> = {}
): ProbeSettings {
  return { ...findProbePreset(id).settings, ...overrides };
}

function runTimes(settings: ProbeSettings, kind: ProbeKind): number[] {
  return simulateProbes(settings)
    .runs.filter(run => run.kind === kind)
    .map(run => run.time);
}

describe("startup probe gate (3절 실습)", () => {
  const settings = settingsOf("lab", { fault: "none" });
  const log = simulateProbes(settings);

  test("startup runs every 2s and passes at 20s when the app is up", () => {
    const startup = log.runs.filter(run => run.kind === "startup");
    expect(startup.map(run => run.time)).toEqual([
      2, 4, 6, 8, 10, 12, 14, 16, 18, 20,
    ]);
    expect(startup[8]).toMatchObject({ outcome: "failure", streak: 9 });
    expect(startup[9]).toMatchObject({ outcome: "success", decided: true });
    expect(log.containers[0].startedAt).toBe(20);
  });

  test("liveness and readiness do not run before startup passes", () => {
    const early = log.runs.filter(
      run => run.kind !== "startup" && run.time < 20
    );
    expect(early).toEqual([]);
  });

  test("readiness runs at once on startup success, so Ready at 20s", () => {
    const readiness = log.runs.filter(run => run.kind === "readiness");
    expect(readiness[0]).toMatchObject({ time: 20, triggered: true });
    expect(readiness[1].time).toBe(23);
    expect(log.readyChanges).toEqual([
      { time: 0, ready: false },
      { time: 20, ready: true },
    ]);
  });

  test("liveness keeps its own 3s grid from the pod start", () => {
    expect(runTimes(settings, "liveness").slice(0, 3)).toEqual([21, 24, 27]);
  });
});

describe("deadlock with liveness failureThreshold 2", () => {
  const log = simulateProbes(settingsOf("lab"));

  test("two timed-out probes (60s, 63s) restart the container at 64s", () => {
    expect(log.containers[0]).toMatchObject({
      deadlockAt: 60,
      killAt: 64,
      killReason: "liveness",
      exitAt: 65,
    });
  });

  test("readiness probe at 62s times out and drops Ready at 63s", () => {
    expect(log.readyChanges).toContainEqual({ time: 63, ready: false });
  });

  test("the first restart is immediate and needs startup again", () => {
    expect(log.containers[0].backoffSeconds).toBeNull();
    expect(log.containers[1]).toMatchObject({ startAt: 65, startedAt: 86 });
  });

  test("traffic fails while Ready but deadlocked", () => {
    const result = simulateProbeTimeline(settingsOf("lab"));
    if (!result.ok) throw new Error(result.errors.join());
    expect(result.failingTraffic).toEqual([{ start: 60, end: 63 }]);
  });

  test("an app that ignores SIGTERM stays in the kill for 30s", () => {
    const slowStop = simulateProbes(
      settingsOf("lab", { ignoresSigterm: true })
    );
    expect(slowStop.containers[0].exitAt).toBe(94);
  });
});

describe("failureThreshold boundary", () => {
  const base = settingsOf("lab", { fault: "none" });

  test("startup 10 x 2s covers a 20s boot", () => {
    const log = simulateProbes({
      ...base,
      startup: { ...base.startup, failureThreshold: 10 },
    });
    expect(log.containers[0]).toMatchObject({ killAt: null, startedAt: 20 });
  });

  test("startup 9 x 2s kills the container at 18s", () => {
    const log = simulateProbes({
      ...base,
      startup: { ...base.startup, failureThreshold: 9 },
    });
    expect(log.containers[0]).toMatchObject({
      killAt: 18,
      killReason: "startup",
    });
  });
});

describe("liveness without startup (4절)", () => {
  const log = simulateProbes(settingsOf("no-startup"));

  test("failureThreshold 2 x period 2 kills a 20s-boot app at 4s", () => {
    expect(log.containers[0].killAt).toBe(4);
  });

  test("restarts follow the kubelet back-off", () => {
    expect(log.containers.map(container => container.startAt)).toEqual([
      0, 5, 9, 23, 47, 91, 175,
    ]);
    expect(log.containers.map(container => container.backoffSeconds)).toEqual([
      null,
      null,
      10,
      20,
      40,
      80,
      160,
    ]);
  });

  test("the app never becomes Ready", () => {
    expect(log.readyChanges).toEqual([{ time: 0, ready: false }]);
  });
});

describe("initialDelaySeconds is counted from the container start", () => {
  test("delay 5 with period 10 probes at 10, 20, 30 and kills at 30s", () => {
    const log = simulateProbes(settingsOf("initial-delay"));
    const first = log.runs.filter(run => run.container === 1);
    expect(first.map(run => run.time)).toEqual([10, 20, 30]);
    expect(log.containers[0].killAt).toBe(30);
  });

  test("with a startup probe the delay overlaps the startup phase", () => {
    const settings = settingsOf("lab", {
      fault: "none",
      liveness: { ...DEFAULT_PROBE, initialDelaySeconds: 15, periodSeconds: 3 },
    });
    expect(runTimes(settings, "liveness")[0]).toBe(21);
  });
});

describe("readiness only failure (7절)", () => {
  const settings = settingsOf("recommended");
  const log = simulateProbes(settings);

  test("Ready drops at 70s and returns at 100s", () => {
    const later = log.readyChanges.filter(change => change.time > 30);
    expect(later).toEqual([
      { time: 70, ready: false },
      { time: 100, ready: true },
    ]);
  });

  test("liveness keeps passing, so nothing restarts", () => {
    expect(log.containers).toHaveLength(1);
  });

  test("successThreshold 3 needs three passes in a row", () => {
    const strict = simulateProbes({
      ...settings,
      readiness: { ...settings.readiness, successThreshold: 3 },
    });
    expect(strict.readyChanges.find(change => change.ready)?.time).toBe(40);
  });
});

describe("timeoutSeconds against a slow app", () => {
  test("timeout 1s fails 2.5s answers and liveness restarts a live app", () => {
    const log = simulateProbes(settingsOf("slow"));
    expect(log.containers[0]).toMatchObject({
      killAt: 51,
      killReason: "liveness",
    });
  });

  test("timeout 3s accepts the same answers", () => {
    const settings = settingsOf("slow");
    const log = simulateProbes({
      ...settings,
      liveness: { ...settings.liveness, timeoutSeconds: 3 },
      readiness: { ...settings.readiness, timeoutSeconds: 3 },
    });
    expect(log.containers).toHaveLength(1);
    expect(log.readyChanges.filter(change => !change.ready)).toHaveLength(1);
  });
});

describe("restart back-off (client-go flowcontrol.Backoff)", () => {
  test("starts at 10s and doubles up to 300s", () => {
    const first = nextBackoff(null, 0, 5);
    expect(first.seconds).toBe(10);
    expect(nextBackoff(first, 5, 20).seconds).toBe(20);
    expect(nextBackoff({ seconds: 300, lastUpdate: 0 }, 1, 2).seconds).toBe(
      300
    );
  });

  test("resets after 10 minutes without a restart", () => {
    const stale = { seconds: 160, lastUpdate: 0 };
    expect(nextBackoff(stale, 601, 601).seconds).toBe(10);
  });

  test("is in back-off only within the window after the exit", () => {
    const backoff = { seconds: 20, lastUpdate: 10 };
    expect(isInBackoff(backoff, 15, 34)).toBe(true);
    expect(isInBackoff(backoff, 15, 35)).toBe(false);
    expect(isInBackoff(null, 15, 16)).toBe(false);
  });
});

describe("validation and defaults", () => {
  test("liveness successThreshold must be 1", () => {
    const settings = settingsOf("lab");
    expect(
      validateProbeSettings({
        ...settings,
        liveness: { ...settings.liveness, successThreshold: 2 },
      })
    ).toEqual(["liveness probe의 successThreshold는 1만 허용됩니다."]);
  });

  test("every preset is valid", () => {
    for (const preset of PROBE_PRESETS) {
      expect(validateProbeSettings(preset.settings)).toEqual([]);
    }
  });

  test("without probes the Pod is Ready at start, before the app is up", () => {
    const result = simulateProbeTimeline(
      settingsOf("lab", {
        fault: "none",
        startup: OFF,
        liveness: OFF,
        readiness: OFF,
      })
    );
    if (!result.ok) throw new Error(result.errors.join());
    expect(result.log.readyChanges[1]).toEqual({ time: 0, ready: true });
    expect(result.failingTraffic).toEqual([{ start: 0, end: 20 }]);
  });
});
