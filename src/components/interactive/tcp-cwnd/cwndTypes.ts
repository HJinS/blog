/**
 * Shared types and constants of the cwnd simulators. A run advances one RTT
 * (round) at a time: round r sends `cwnd` segments, and a loss marked on
 * round r is detected at the end of that round, so its reaction shows up
 * from round r + 1.
 */

export type Algorithm = "tahoe" | "reno" | "cubic" | "bbr";
export type LossKind = "dupack" | "timeout";

export type LossEvent = {
  readonly round: number;
  readonly kind: LossKind;
};

export type Phase =
  | "slow-start"
  | "congestion-avoidance"
  | "fast-recovery"
  | "startup"
  | "drain"
  | "probe-bw"
  | "probe-rtt";

export type CwndSettings = {
  readonly algorithm: Algorithm;
  /** Initial window in segments (RFC 5681: 2~4, RFC 6928: up to 10). */
  readonly initialCwnd: number;
  /** Initial ssthresh in segments; RWND_SEGMENTS means "as high as rwnd". */
  readonly initialSsthresh: number;
  readonly rounds: number;
  readonly losses: readonly LossEvent[];
  /** Round-trip time, used by CUBIC (time based) and BBR (ProbeRTT timer). */
  readonly rttMs: number;
  /** Bottleneck bandwidth x min RTT in segments, used by BBR only. */
  readonly bdp: number;
};

export type RoundPoint = {
  readonly round: number;
  /** Window used to send in this round (BBR: data in flight). */
  readonly cwnd: number;
  /** ssthresh during this round; null for BBR, which has none. */
  readonly ssthresh: number | null;
  readonly phase: Phase;
  /** Loss the sender reacted to at the end of this round. */
  readonly loss: LossKind | null;
  /** How the window moves during this round. */
  readonly note: string;
  /** The loss reaction at the end of this round, if any. */
  readonly event: string | null;
};

export type CwndRun = {
  readonly algorithm: Algorithm;
  readonly points: readonly RoundPoint[];
  /** BDP line to draw (BBR only). */
  readonly bdp: number | null;
};

/** Receive window cap; cwnd never grows past what the receiver allows. */
export const RWND_SEGMENTS = 128;
/** RFC 5681 (4): ssthresh = max(FlightSize / 2, 2 * SMSS). */
export const MIN_SSTHRESH = 2;
/** Loss window after a retransmission timeout (RFC 5681: LW = 1 SMSS). */
export const LOSS_WINDOW = 1;
/** A lost segment plus three later ones are needed for three dup ACKs. */
export const MIN_SEGMENTS_FOR_DUPACK = 4;

export const ALGORITHM_LABELS: Readonly<Record<Algorithm, string>> = {
  tahoe: "Tahoe",
  reno: "Reno",
  cubic: "CUBIC",
  bbr: "BBR (개념)",
};

export const PHASE_LABELS: Readonly<Record<Phase, string>> = {
  "slow-start": "Slow Start",
  "congestion-avoidance": "혼잡 회피",
  "fast-recovery": "빠른 복구",
  startup: "Startup",
  drain: "Drain",
  "probe-bw": "ProbeBW",
  "probe-rtt": "ProbeRTT",
};

export const LOSS_LABELS: Readonly<Record<LossKind, string>> = {
  dupack: "3 dup ACK",
  timeout: "RTO",
};

export function lossAt(
  losses: readonly LossEvent[],
  round: number
): LossKind | null {
  return losses.find(loss => loss.round === round)?.kind ?? null;
}

/**
 * Three duplicate ACKs need at least four segments in flight; with fewer
 * the sender can only notice the loss by its retransmission timer.
 */
export function effectiveLoss(
  requested: LossKind | null,
  cwnd: number
): LossKind | null {
  if (requested === "dupack" && Math.floor(cwnd) < MIN_SEGMENTS_FOR_DUPACK) {
    return "timeout";
  }
  return requested;
}

export function dupackTooFewNote(cwnd: number): string {
  return `세그먼트가 ${Math.floor(cwnd)}개뿐이라 중복 ACK 3개가 생길 수 없어 타임아웃으로 처리한다. `;
}

/** Whole numbers as is, others with one decimal. */
export function formatSegments(value: number): string {
  if (!Number.isFinite(value)) return "∞";
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
