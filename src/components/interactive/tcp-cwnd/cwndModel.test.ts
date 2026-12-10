import { describe, expect, test } from "vitest";
import { CWND_PRESETS, findCwndPreset } from "./cwndPresets";
import {
  normalizeSettings,
  removeLoss,
  sanitizeLosses,
  simulate,
  simulateWith,
  toggleLoss,
} from "./cwndModel";
import { formatSegments, RWND_SEGMENTS } from "./cwndTypes";

const LOSSES = [
  { round: 4, kind: "dupack" as const },
  { round: 9, kind: "timeout" as const },
];

describe("loss editing", () => {
  test("adds a loss in round order", () => {
    expect(toggleLoss(LOSSES, 6, "dupack")).toEqual([
      LOSSES[0],
      { round: 6, kind: "dupack" },
      LOSSES[1],
    ]);
  });

  test("marking the same kind again removes it", () => {
    expect(toggleLoss(LOSSES, 4, "dupack")).toEqual([LOSSES[1]]);
  });

  test("marking another kind replaces it", () => {
    expect(toggleLoss(LOSSES, 4, "timeout")).toEqual([
      { round: 4, kind: "timeout" },
      LOSSES[1],
    ]);
  });

  test("does not change the input", () => {
    const before = JSON.stringify(LOSSES);
    toggleLoss(LOSSES, 6, "dupack");
    removeLoss(LOSSES, 4);
    expect(JSON.stringify(LOSSES)).toBe(before);
  });

  test("drops losses outside the run and keeps one per round", () => {
    expect(
      sanitizeLosses(
        [
          { round: 40, kind: "dupack" },
          { round: -1, kind: "dupack" },
          { round: 2.5, kind: "dupack" },
          { round: 3, kind: "dupack" },
          { round: 3, kind: "timeout" },
        ],
        30
      )
    ).toEqual([{ round: 3, kind: "timeout" }]);
  });
});

describe("normalizeSettings", () => {
  test("snaps values to the offered choices", () => {
    const normalized = normalizeSettings({
      algorithm: "reno",
      initialCwnd: 8,
      initialSsthresh: 1000,
      rounds: 59,
      losses: [{ round: 70, kind: "dupack" }],
      rttMs: 180,
      bdp: 41,
    });
    expect(normalized).toEqual({
      algorithm: "reno",
      initialCwnd: 10,
      initialSsthresh: RWND_SEGMENTS,
      rounds: 60,
      losses: [],
      rttMs: 200,
      bdp: 40,
    });
  });
});

describe("simulate", () => {
  test("every preset produces one point per round", () => {
    CWND_PRESETS.forEach(preset => {
      const run = simulate(preset.settings);
      expect(run.points).toHaveLength(preset.settings.rounds);
      expect(run.points.every(point => point.cwnd > 0)).toBe(true);
      expect(run.points.every(point => point.cwnd <= RWND_SEGMENTS)).toBe(true);
    });
  });

  test("the overlay runs the same losses with another algorithm", () => {
    const settings = findCwndPreset("article").settings;
    const tahoe = simulateWith(settings, "tahoe");
    expect(tahoe.algorithm).toBe("tahoe");
    expect(tahoe.points[20].cwnd).toBe(1);
  });
});

describe("formatSegments", () => {
  test("prints whole numbers plainly and others with one decimal", () => {
    expect(formatSegments(24)).toBe("24");
    expect(formatSegments(59.27)).toBe("59.3");
    expect(formatSegments(Infinity)).toBe("∞");
  });
});
