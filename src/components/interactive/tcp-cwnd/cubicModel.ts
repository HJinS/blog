import {
  dupackTooFewNote,
  effectiveLoss,
  formatSegments as f,
  LOSS_WINDOW,
  lossAt,
  MIN_SSTHRESH,
  RWND_SEGMENTS,
  type CwndSettings,
  type LossKind,
  type Phase,
  type RoundPoint,
} from "./cwndTypes";
import { lossRoundNote } from "./renoModel";

/**
 * CUBIC (RFC 9438), approximated one RTT at a time.
 *
 * - W_cubic(t) = C (t - K)^3 + W_max, C = 0.4, t in seconds since the
 *   current congestion avoidance stage began (Figure 1).
 * - K = cbrt((W_max - cwnd_epoch) / C) (Figure 2).
 * - Per RTT cwnd moves to target = W_cubic(t + RTT), kept within
 *   [cwnd, 1.5 cwnd] (Section 4.2). The per-ACK increments of
 *   (target - cwnd) / cwnd add up to about that over one RTT.
 * - Reno-friendly region: W_est starts at cwnd_epoch and grows by
 *   alpha = 3 (1 - beta) / (1 + beta) per RTT, 1 once W_est >= cwnd_prior.
 *   When W_cubic(t) < W_est, cwnd follows W_est (Section 4.3).
 * - Loss: W_max = cwnd, ssthresh = max(cwnd * beta, 2), beta = 0.7
 *   (Section 4.6). Fast convergence is off, as Section 4.7 advises for a
 *   single flow.
 * - Timeout: cwnd = 1 as in Reno, ssthresh with beta, and the first
 *   congestion avoidance stage after it uses K = 0 and W_max = cwnd_epoch
 *   (Section 4.8).
 * - Slow start doubles per round up to ssthresh (Reno slow start, which
 *   Section 4.10 allows; HyStart++ is not modelled).
 */

export const CUBIC_C = 0.4;
export const CUBIC_BETA = 0.7;
export const CUBIC_ALPHA = (3 * (1 - CUBIC_BETA)) / (1 + CUBIC_BETA);
/** target is never more than this many times cwnd (Section 4.2). */
const MAX_GROWTH_PER_RTT = 1.5;
/** W_cubic(0) equals cwnd_epoch = W_est; ignore rounding noise there. */
const EPSILON = 1e-9;

export type CubicEpoch = {
  readonly startRound: number;
  readonly cwndEpoch: number;
  readonly wMax: number;
  readonly k: number;
};

export type CubicRegion = "reno-friendly" | "concave" | "convex";

export function cubicK(wMax: number, cwndEpoch: number): number {
  return wMax > cwndEpoch ? Math.cbrt((wMax - cwndEpoch) / CUBIC_C) : 0;
}

export function wCubic(epoch: CubicEpoch, seconds: number): number {
  return CUBIC_C * (seconds - epoch.k) ** 3 + epoch.wMax;
}

export function startEpoch(
  round: number,
  cwnd: number,
  lastWMax: number | null,
  afterTimeout: boolean
): CubicEpoch {
  const wMax =
    lastWMax === null || afterTimeout || lastWMax < cwnd ? cwnd : lastWMax;
  return { startRound: round, cwndEpoch: cwnd, wMax, k: cubicK(wMax, cwnd) };
}

export type CubicStep = {
  readonly cwnd: number;
  readonly wEst: number;
  readonly region: CubicRegion;
  readonly target: number;
};

/** One RTT of congestion avoidance starting at `round` with `cwnd`. */
export function cubicStep(
  epoch: CubicEpoch,
  round: number,
  cwnd: number,
  wEst: number,
  cwndPrior: number,
  rttSeconds: number
): CubicStep {
  const t = (round - epoch.startRound) * rttSeconds;
  const target = Math.min(
    Math.max(wCubic(epoch, t + rttSeconds), cwnd),
    MAX_GROWTH_PER_RTT * cwnd
  );
  const alpha = wEst >= cwndPrior ? 1 : CUBIC_ALPHA;
  const nextWEst = wEst + alpha;
  if (wCubic(epoch, t) < wEst - EPSILON) {
    return {
      cwnd: Math.min(nextWEst, RWND_SEGMENTS),
      wEst: nextWEst,
      region: "reno-friendly",
      target,
    };
  }
  return {
    cwnd: Math.min(target, RWND_SEGMENTS),
    wEst: nextWEst,
    region: cwnd < epoch.wMax ? "concave" : "convex",
    target,
  };
}

export function cubicSsthresh(cwnd: number): number {
  return Math.max(cwnd * CUBIC_BETA, MIN_SSTHRESH);
}

const REGION_NOTES: Readonly<Record<CubicRegion, string>> = {
  "reno-friendly":
    "Reno 친화 구간: 3차 함수보다 Reno 추정치 W_est가 커서 W_est를 따른다",
  concave: "오목 구간: W_max 쪽으로 빠르게 오르다가 가까워질수록 느려진다",
  convex: "볼록 구간: W_max를 지나 처음엔 천천히, 점점 빠르게 새 한계를 찾는다",
};

function caNote(step: CubicStep, epoch: CubicEpoch, cwnd: number): string {
  return (
    `${REGION_NOTES[step.region]} ` +
    `(W_max ${f(epoch.wMax)}, K ${epoch.k.toFixed(2)}초, ${f(cwnd)} -> ${f(step.cwnd)}).`
  );
}

function lossNote(
  requested: LossKind,
  loss: LossKind,
  cwnd: number,
  ssthresh: number
): string {
  const prefix = requested !== loss ? dupackTooFewNote(cwnd) : "";
  const reduce = `W_max = ${f(cwnd)}, ssthresh = ${f(cwnd)} x 0.7 = ${f(ssthresh)}`;
  if (loss === "timeout") {
    return `${prefix}RTO: ${reduce}, cwnd = 1에서 Slow Start. 다음 혼잡 회피는 K = 0으로 시작한다.`;
  }
  return `중복 ACK 3개: ${reduce}. Reno의 절반 대신 30%만 줄이고 빠른 복구 뒤 cwnd = ${f(ssthresh)}에서 3차 함수로 다시 오른다.`;
}

export function simulateCubic(settings: CwndSettings): RoundPoint[] {
  const rttSeconds = settings.rttMs / 1000;
  const points: RoundPoint[] = [];
  let cwnd = Math.min(settings.initialCwnd, RWND_SEGMENTS);
  let ssthresh = settings.initialSsthresh;
  let lastWMax: number | null = null;
  let cwndPrior = 0;
  let epoch: CubicEpoch | null = null;
  let wEst = 0;
  let recovering = false;
  let afterTimeout = false;

  for (let round = 0; round < settings.rounds; round += 1) {
    const inSlowStart = !recovering && cwnd < ssthresh;
    const phase: Phase = recovering
      ? "fast-recovery"
      : inSlowStart
        ? "slow-start"
        : "congestion-avoidance";
    const requested = lossAt(settings.losses, round);
    const loss = effectiveLoss(requested, cwnd);

    if (requested && loss) {
      const nextSsthresh = cubicSsthresh(cwnd);
      points.push({
        round,
        cwnd,
        ssthresh,
        phase,
        loss,
        note: lossRoundNote(phase, cwnd),
        event: lossNote(requested, loss, cwnd, nextSsthresh),
      });
      lastWMax = cwnd;
      cwndPrior = cwnd;
      ssthresh = nextSsthresh;
      cwnd =
        loss === "dupack" ? Math.max(nextSsthresh, MIN_SSTHRESH) : LOSS_WINDOW;
      epoch = null;
      recovering = loss === "dupack";
      afterTimeout = loss === "timeout";
      continue;
    }

    if (inSlowStart) {
      const next = Math.min(cwnd * 2, ssthresh, RWND_SEGMENTS);
      const tail =
        next >= ssthresh ? " ssthresh에 닿아 다음 라운드부터 혼잡 회피다." : "";
      points.push({
        round,
        cwnd,
        ssthresh,
        phase,
        loss: null,
        note: `Slow Start: Reno와 같이 라운드마다 두 배 (${f(cwnd)} -> ${f(next)}).${tail}`,
        event: null,
      });
      cwnd = next;
      continue;
    }

    if (epoch === null) {
      epoch = startEpoch(round, cwnd, lastWMax, afterTimeout);
      wEst = cwnd;
      if (lastWMax === null) cwndPrior = cwnd;
      afterTimeout = false;
    }
    const step = cubicStep(epoch, round, cwnd, wEst, cwndPrior, rttSeconds);
    const recoveryNote = recovering
      ? "빠른 복구: 줄어든 cwnd로 한 RTT 동안 손실을 복구한다. 혼잡 회피 시간 t는 여기서 0부터 센다. "
      : "";
    points.push({
      round,
      cwnd,
      ssthresh,
      phase,
      loss: null,
      note: recoveryNote + caNote(step, epoch, cwnd),
      event: null,
    });
    cwnd = step.cwnd;
    wEst = step.wEst;
    recovering = false;
  }
  return points;
}
