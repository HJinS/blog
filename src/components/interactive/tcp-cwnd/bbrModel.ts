import {
  formatSegments as f,
  LOSS_LABELS,
  lossAt,
  type CwndSettings,
  type Phase,
  type RoundPoint,
} from "./cwndTypes";

/**
 * A concept model of BBR (v1, Cardwell et al. 2017, Linux tcp_bbr.c),
 * one RTT at a time. It plots the data in flight against a fixed
 * bottleneck BDP; anything above the BDP waits in the bottleneck queue.
 *
 * - Startup: the sending rate roughly doubles per round (pacing gain
 *   2/ln2). The pipe counts as full after 3 rounds in which the delivery
 *   rate grew by less than 25%. In flight is capped at 2/ln2 x BDP.
 * - Drain: sends below the bottleneck rate (gain ln2/2) until in flight is
 *   back to the BDP.
 * - ProbeBW: cycles pacing gains 1.25, 0.75, 1, 1, 1, 1, 1, 1.
 * - ProbeRTT: if the min RTT has not been refreshed for 10 s, in flight
 *   drops to 4 segments for at least 200 ms.
 * - Loss is not used as a congestion signal, so marked losses change
 *   nothing here. Real implementations still recover lost packets, and
 *   BBRv2/v3 do react to loss.
 */

export const STARTUP_GAIN = 2 / Math.LN2;
export const FULL_PIPE_GROWTH = 1.25;
export const FULL_PIPE_ROUNDS = 3;
export const PROBE_BW_GAINS: readonly number[] = [1.25, 0.75, 1, 1, 1, 1, 1, 1];
export const PROBE_RTT_INTERVAL_MS = 10_000;
export const PROBE_RTT_DURATION_MS = 200;
export const PROBE_RTT_INFLIGHT = 4;

type BbrState = {
  readonly phase: Phase;
  readonly inflight: number;
  readonly maxBw: number;
  readonly plateauRounds: number;
  readonly cycleIndex: number;
  readonly probeRttLeft: number;
  /** Round in which the min RTT was last measured. */
  readonly minRttRound: number;
};

type BbrStep = {
  readonly note: string;
  readonly next: BbrState;
};

function queueNote(inflight: number, bdp: number): string {
  return inflight > bdp
    ? ` BDP ${f(bdp)}를 넘는 ${f(inflight - bdp)}만큼은 병목 큐에서 기다린다.`
    : "";
}

function startupStep(state: BbrState, bdp: number): BbrStep {
  const delivered = Math.min(state.inflight, bdp);
  const grew = delivered >= state.maxBw * FULL_PIPE_GROWTH;
  const maxBw = Math.max(state.maxBw, delivered);
  const plateauRounds = grew ? 0 : state.plateauRounds + 1;
  const full = plateauRounds >= FULL_PIPE_ROUNDS;
  const plateau = grew
    ? ""
    : ` 전달률이 25% 이상 늘지 않은 라운드 ${plateauRounds}/${FULL_PIPE_ROUNDS}.`;
  const note =
    `Startup: 보내는 속도를 라운드마다 약 두 배로 올려 병목 대역폭을 찾는다 (전달 ${f(delivered)}).` +
    plateau +
    queueNote(state.inflight, bdp) +
    (full ? " 파이프가 찼다고 보고 Drain으로 넘어간다." : "");
  const next: BbrState = full
    ? { ...state, phase: "drain", maxBw, plateauRounds }
    : {
        ...state,
        maxBw,
        plateauRounds,
        inflight: Math.min(state.inflight * 2, STARTUP_GAIN * maxBw),
      };
  return { note, next };
}

function drainStep(state: BbrState, bdp: number): BbrStep {
  const drained = Math.max(bdp, state.inflight - bdp * (1 - 1 / STARTUP_GAIN));
  const done = drained <= bdp;
  const note =
    `Drain: Startup에서 쌓은 큐를 비우려고 병목 속도보다 천천히 보낸다.` +
    queueNote(state.inflight, bdp) +
    (done ? " 큐가 비면 ProbeBW로 넘어간다." : "");
  const next: BbrState = done
    ? {
        ...state,
        phase: "probe-bw",
        cycleIndex: 0,
        inflight: bdp * PROBE_BW_GAINS[0],
      }
    : { ...state, inflight: drained };
  return { note, next };
}

function probeBwStep(state: BbrState, bdp: number): BbrStep {
  const gain = PROBE_BW_GAINS[state.cycleIndex];
  const cycleIndex = (state.cycleIndex + 1) % PROBE_BW_GAINS.length;
  const meaning =
    gain > 1
      ? "더 보내 대역폭이 늘었는지 재 본다"
      : gain < 1
        ? "앞 라운드에 쌓인 큐를 비운다"
        : "측정한 BDP만큼 보낸다";
  const note =
    `ProbeBW: 이득 ${gain} (1.25 -> 0.75 -> 1 x6 주기)로 ${meaning}.` +
    queueNote(state.inflight, bdp);
  return {
    note,
    next: { ...state, cycleIndex, inflight: bdp * PROBE_BW_GAINS[cycleIndex] },
  };
}

function probeRttStep(state: BbrState, bdp: number, round: number): BbrStep {
  const left = state.probeRttLeft - 1;
  const note = `ProbeRTT: 10초 동안 최소 RTT가 갱신되지 않아 in flight를 ${PROBE_RTT_INFLIGHT}로 줄이고 큐를 비워 RTprop을 다시 잰다 (200ms 이상).`;
  const next: BbrState =
    left > 0
      ? { ...state, probeRttLeft: left }
      : {
          ...state,
          phase: "probe-bw",
          probeRttLeft: 0,
          minRttRound: round,
          inflight: bdp * PROBE_BW_GAINS[state.cycleIndex],
        };
  return { note, next };
}

function enterProbeRtt(state: BbrState, rttMs: number): BbrState {
  return {
    ...state,
    phase: "probe-rtt",
    inflight: PROBE_RTT_INFLIGHT,
    probeRttLeft: Math.max(1, Math.ceil(PROBE_RTT_DURATION_MS / rttMs)),
  };
}

export function simulateBbr(settings: CwndSettings): RoundPoint[] {
  const { bdp } = settings;
  const intervalRounds = Math.ceil(PROBE_RTT_INTERVAL_MS / settings.rttMs);
  const points: RoundPoint[] = [];
  let state: BbrState = {
    phase: "startup",
    inflight: settings.initialCwnd,
    maxBw: 0,
    plateauRounds: 0,
    cycleIndex: 0,
    probeRttLeft: 0,
    minRttRound: 0,
  };

  for (let round = 0; round < settings.rounds; round += 1) {
    if (
      state.phase === "probe-bw" &&
      round - state.minRttRound >= intervalRounds
    ) {
      state = enterProbeRtt(state, settings.rttMs);
    }
    const step =
      state.phase === "startup"
        ? startupStep(state, bdp)
        : state.phase === "drain"
          ? drainStep(state, bdp)
          : state.phase === "probe-rtt"
            ? probeRttStep(state, bdp, round)
            : probeBwStep(state, bdp);
    const loss = lossAt(settings.losses, round);
    points.push({
      round,
      cwnd: state.inflight,
      ssthresh: null,
      phase: state.phase,
      loss,
      note: step.note,
      event: loss
        ? `${LOSS_LABELS[loss]}: BBR(v1) 개념 모형은 손실을 혼잡 신호로 쓰지 않아 보내는 양을 줄이지 않는다. 잃은 패킷은 재전송한다.`
        : null,
    });
    state = step.next;
  }
  return points;
}
