import { simulateBbr } from "./bbrModel";
import { simulateCubic } from "./cubicModel";
import {
  RWND_SEGMENTS,
  type Algorithm,
  type CwndRun,
  type CwndSettings,
  type LossEvent,
  type LossKind,
} from "./cwndTypes";
import { simulateLossBased } from "./renoModel";

export const INITIAL_CWND_CHOICES: readonly number[] = [1, 2, 3, 4, 10];
export const SSTHRESH_CHOICES: readonly number[] = [
  8,
  16,
  24,
  32,
  48,
  64,
  RWND_SEGMENTS,
];
export const ROUND_CHOICES: readonly number[] = [30, 45, 60, 80];
export const RTT_CHOICES: readonly number[] = [50, 100, 200];
export const BDP_CHOICES: readonly number[] = [20, 40, 60];

function closest(choices: readonly number[], value: number): number {
  return choices.reduce((best, choice) =>
    Math.abs(choice - value) < Math.abs(best - value) ? choice : best
  );
}

/** Keeps losses inside the run, one per round, in round order. */
export function sanitizeLosses(
  losses: readonly LossEvent[],
  rounds: number
): LossEvent[] {
  const byRound = new Map<number, LossKind>();
  losses
    .filter(
      loss =>
        Number.isInteger(loss.round) && loss.round >= 0 && loss.round < rounds
    )
    .forEach(loss => byRound.set(loss.round, loss.kind));
  return [...byRound.entries()]
    .sort(([a], [b]) => a - b)
    .map(([round, kind]) => ({ round, kind }));
}

/** Snaps every number to the choices the widget offers. */
export function normalizeSettings(settings: CwndSettings): CwndSettings {
  const rounds = closest(ROUND_CHOICES, settings.rounds);
  return {
    algorithm: settings.algorithm,
    initialCwnd: closest(INITIAL_CWND_CHOICES, settings.initialCwnd),
    initialSsthresh: closest(SSTHRESH_CHOICES, settings.initialSsthresh),
    rounds,
    losses: sanitizeLosses(settings.losses, rounds),
    rttMs: closest(RTT_CHOICES, settings.rttMs),
    bdp: closest(BDP_CHOICES, settings.bdp),
  };
}

/**
 * Marks `kind` on `round`. Marking the same kind again removes it, a
 * different kind replaces it.
 */
export function toggleLoss(
  losses: readonly LossEvent[],
  round: number,
  kind: LossKind
): LossEvent[] {
  const existing = losses.find(loss => loss.round === round);
  const others = losses.filter(loss => loss.round !== round);
  if (existing?.kind === kind) return others;
  return [...others, { round, kind }].sort((a, b) => a.round - b.round);
}

export function removeLoss(
  losses: readonly LossEvent[],
  round: number
): LossEvent[] {
  return losses.filter(loss => loss.round !== round);
}

export function simulate(settings: CwndSettings): CwndRun {
  const normalized = normalizeSettings(settings);
  const { algorithm } = normalized;
  if (algorithm === "bbr") {
    return {
      algorithm,
      points: simulateBbr(normalized),
      bdp: normalized.bdp,
    };
  }
  const points =
    algorithm === "cubic"
      ? simulateCubic(normalized)
      : simulateLossBased(normalized, algorithm);
  return { algorithm, points, bdp: null };
}

/** The same settings run with another algorithm, for the overlay. */
export function simulateWith(
  settings: CwndSettings,
  algorithm: Algorithm
): CwndRun {
  return simulate({ ...settings, algorithm });
}
