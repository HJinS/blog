import {
  dupackTooFewNote,
  effectiveLoss,
  formatSegments as f,
  LOSS_WINDOW,
  lossAt,
  MIN_SSTHRESH,
  PHASE_LABELS,
  RWND_SEGMENTS,
  type CwndSettings,
  type LossKind,
  type Phase,
  type RoundPoint,
} from "./cwndTypes";

/**
 * Tahoe and Reno on whole segments, following RFC 5681 with one ACK per
 * segment (no delayed ACK) and every loss detected in the round it happens.
 *
 * - Slow start: +1 segment per ACK while cwnd < ssthresh.
 * - Congestion avoidance: byte counting, the RECOMMENDED way in RFC 5681
 *   3.1. Once acknowledged data reaches cwnd, cwnd grows by 1 segment.
 * - Three dup ACKs: ssthresh = max(FlightSize / 2, 2). Reno does fast
 *   retransmit and fast recovery and continues from cwnd = ssthresh; Tahoe
 *   (4.3BSD Tahoe, before fast recovery) restarts from cwnd = 1.
 * - Timeout: ssthresh = max(FlightSize / 2, 2), cwnd = LW = 1.
 *
 * The whole window is in flight, so FlightSize = cwnd.
 */

export type LossBasedVariant = "tahoe" | "reno";

type Growth = {
  readonly cwnd: number;
  /** Segments acknowledged in congestion avoidance, not yet worth +1. */
  readonly credit: number;
};

/** Applies the ACKs of one round (one per segment sent) to cwnd. */
export function growOneRound(
  cwnd: number,
  ssthresh: number,
  credit: number
): Growth {
  let next = cwnd;
  let acked = credit;
  for (let ack = 0; ack < Math.floor(cwnd); ack += 1) {
    if (next < ssthresh) {
      next += 1;
      continue;
    }
    acked += 1;
    if (acked >= next) {
      acked -= next;
      next += 1;
    }
  }
  if (next >= RWND_SEGMENTS) return { cwnd: RWND_SEGMENTS, credit: 0 };
  return { cwnd: next, credit: acked };
}

export function halvedSsthresh(flightSize: number): number {
  return Math.max(Math.floor(flightSize / 2), MIN_SSTHRESH);
}

function growthNote(
  phase: Phase,
  cwnd: number,
  ssthresh: number,
  next: number
) {
  if (next >= RWND_SEGMENTS && cwnd < RWND_SEGMENTS) {
    return `cwnd가 수신 윈도우 상한 ${RWND_SEGMENTS}에 닿아 더 늘지 않는다.`;
  }
  if (cwnd >= RWND_SEGMENTS) {
    return `수신 윈도우 상한 ${RWND_SEGMENTS}에 묶여 있다.`;
  }
  if (phase === "fast-recovery") {
    return (
      `빠른 복구: RFC 5681은 재전송 뒤 cwnd를 ssthresh + 3 = ${f(ssthresh + 3)}까지 부풀리고 ` +
      `중복 ACK마다 1씩 더하다가, 재전송에 대한 새 ACK가 오면 ssthresh ${f(ssthresh)}로 줄인다(deflate). ` +
      `그래프는 줄인 값으로 그린다. 다음 라운드 ${f(next)}.`
    );
  }
  if (phase === "slow-start") {
    const tail =
      next >= ssthresh
        ? ` ssthresh ${f(ssthresh)}에 닿아 다음 라운드부터 혼잡 회피다.`
        : "";
    return `Slow Start: ACK 하나에 +1이라 한 라운드에 약 두 배가 된다 (${f(cwnd)} -> ${f(next)}).${tail}`;
  }
  return `혼잡 회피: 확인된 데이터가 cwnd만큼 쌓일 때마다 +1, 곧 라운드당 약 +1 (${f(cwnd)} -> ${f(next)}).`;
}

export function lossRoundNote(phase: Phase, cwnd: number): string {
  return `${PHASE_LABELS[phase]} 중 ${f(cwnd)}개를 보낸 이 라운드에서 손실이 났다.`;
}

function lossNote(
  variant: LossBasedVariant,
  requested: LossKind,
  loss: LossKind,
  cwnd: number,
  ssthresh: number
): string {
  const prefix = requested !== loss ? dupackTooFewNote(cwnd) : "";
  const halving = `ssthresh = max(${f(cwnd)}/2, 2) = ${f(ssthresh)}`;
  if (loss === "timeout") {
    return (
      `${prefix}RTO: ${halving}, cwnd = 1로 되돌리고 Slow Start부터 다시 한다. ` +
      "실제로는 RTO(최소 1초)만큼 기다리지만 그래프는 한 라운드로 줄였다."
    );
  }
  if (variant === "tahoe") {
    return `중복 ACK 3개: ${halving}. Tahoe는 빠른 재전송만 하고 빠른 복구가 없어 cwnd = 1에서 Slow Start로 돌아간다.`;
  }
  return `중복 ACK 3개: ${halving}. 빠른 재전송 후 빠른 복구로 들어가 cwnd = ${f(ssthresh)}에서 혼잡 회피로 이어 간다.`;
}

export function simulateLossBased(
  settings: CwndSettings,
  variant: LossBasedVariant
): RoundPoint[] {
  const points: RoundPoint[] = [];
  let cwnd = Math.min(settings.initialCwnd, RWND_SEGMENTS);
  let ssthresh = settings.initialSsthresh;
  let credit = 0;
  let recovering = false;

  for (let round = 0; round < settings.rounds; round += 1) {
    const phase: Phase = recovering
      ? "fast-recovery"
      : cwnd < ssthresh
        ? "slow-start"
        : "congestion-avoidance";
    const requested = lossAt(settings.losses, round);
    const loss = effectiveLoss(requested, cwnd);

    if (requested && loss) {
      const nextSsthresh = halvedSsthresh(cwnd);
      const fastRecovery = loss === "dupack" && variant === "reno";
      points.push({
        round,
        cwnd,
        ssthresh,
        phase,
        loss,
        note: lossRoundNote(phase, cwnd),
        event: lossNote(variant, requested, loss, cwnd, nextSsthresh),
      });
      ssthresh = nextSsthresh;
      cwnd = fastRecovery ? nextSsthresh : LOSS_WINDOW;
      credit = 0;
      recovering = fastRecovery;
      continue;
    }

    const growth = growOneRound(cwnd, ssthresh, credit);
    points.push({
      round,
      cwnd,
      ssthresh,
      phase,
      loss: null,
      note: growthNote(phase, cwnd, ssthresh, growth.cwnd),
      event: null,
    });
    cwnd = growth.cwnd;
    credit = growth.credit;
    recovering = false;
  }
  return points;
}
