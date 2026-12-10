import { DEFAULT_TERMINATION_GRACE_SECONDS } from "../k8sTiming";
import { roundTime } from "../timelineModel";

/**
 * Discrete-event simulation of one container and its probes, following the
 * kubelet prober (`pkg/kubelet/prober`) and restart back-off
 * (`kuberuntime doBackOff`, client-go `flowcontrol.Backoff`):
 *
 * - Each probe has a worker that ticks every `periodSeconds` from the pod's
 *   start (t=0). A tick probes only if the container runs, the worker is not
 *   on hold, `initialDelaySeconds` has passed since the container started,
 *   and the startup gate allows it (startup runs until it succeeds; liveness
 *   and readiness run only after that).
 * - `failureThreshold` failures or `successThreshold` successes in a row
 *   change the result. A liveness or startup failure kills the container.
 * - A probe that times out reports its failure `timeoutSeconds` later.
 * - When the container is started but not ready, a pod status sync runs the
 *   readiness probe at once and restarts its ticker (manual trigger).
 * - A killed container is restarted right away, unless the restart back-off
 *   (10s, doubling, max 300s) since the previous exited container is still
 *   running; then the kubelet waits (CrashLoopBackOff).
 */

export const PROBE_KINDS = ["startup", "liveness", "readiness"] as const;
export type ProbeKind = (typeof PROBE_KINDS)[number];

export type ProbeSpec = {
  readonly enabled: boolean;
  readonly initialDelaySeconds: number;
  readonly periodSeconds: number;
  readonly timeoutSeconds: number;
  readonly successThreshold: number;
  readonly failureThreshold: number;
};

export const FAULT_KINDS = ["none", "deadlock", "ready-fail", "slow"] as const;
export type FaultKind = (typeof FAULT_KINDS)[number];

export type ProbeSettings = {
  readonly startup: ProbeSpec;
  readonly liveness: ProbeSpec;
  readonly readiness: ProbeSpec;
  /** Seconds from container start until the app answers its probes. */
  readonly bootSeconds: number;
  readonly fault: FaultKind;
  readonly faultStartSeconds: number;
  /** Ignored for a deadlock, which lasts until the container is replaced. */
  readonly faultDurationSeconds: number;
  /** The app ignores SIGTERM, so a kill waits the whole grace period. */
  readonly ignoresSigterm: boolean;
  readonly durationSeconds: number;
};

export type ProbeOutcome = "success" | "failure";

export type ProbeRun = {
  readonly kind: ProbeKind;
  readonly container: number;
  readonly time: number;
  readonly resultTime: number;
  readonly outcome: ProbeOutcome;
  readonly reason: string;
  /** Run of the same outcome in a row, counted by the worker. */
  readonly streak: number;
  /** The streak reached the threshold, so the stored result changed. */
  readonly decided: boolean;
  /** Ran because a status sync triggered it, not on the ticker. */
  readonly triggered: boolean;
};

export type KillReason = "startup" | "liveness";

export type ContainerRecord = {
  readonly index: number;
  readonly startAt: number;
  readonly bootAt: number;
  /** Startup probe success, or the start itself without a startup probe. */
  readonly startedAt: number | null;
  readonly deadlockAt: number | null;
  readonly killAt: number | null;
  readonly killReason: KillReason | null;
  readonly exitAt: number | null;
  /** Back-off wait before the next container, when there was one. */
  readonly backoffSeconds: number | null;
};

export type ReadyChange = { readonly time: number; readonly ready: boolean };

export type SimulationLog = {
  readonly containers: readonly ContainerRecord[];
  readonly runs: readonly ProbeRun[];
  readonly readyChanges: readonly ReadyChange[];
};

export const SLOW_RESPONSE_SECONDS = 2.5;
/** An app that handles SIGTERM is gone this soon after the kill starts. */
export const QUICK_STOP_SECONDS = 1;
export const BACKOFF_INITIAL_SECONDS = 10;
export const BACKOFF_MAX_SECONDS = 300;
/** client-go resets a back-off entry that was not touched for 2 x max. */
const BACKOFF_RESET_SECONDS = BACKOFF_MAX_SECONDS * 2;

/** Same-time events run in this order. */
const PRIORITY = { result: 0, exit: 1, start: 2, trigger: 3, tick: 4 } as const;

type QueueItem =
  | { type: "result"; time: number; kind: ProbeKind; runIndex: number }
  | { type: "exit"; time: number }
  | { type: "start"; time: number; afterBackoff: boolean }
  | { type: "trigger"; time: number; kind: ProbeKind }
  | { type: "tick"; time: number; kind: ProbeKind; grid: number };

type Worker = {
  readonly kind: ProbeKind;
  readonly spec: ProbeSpec;
  /** Bumped when a manual trigger restarts the ticker. */
  grid: number;
  busy: boolean;
  pending: "tick" | "trigger" | null;
  onHold: boolean;
  lastOutcome: ProbeOutcome | null;
  streak: number;
  lastProbeAt: number;
};

type Container = {
  -readonly [K in keyof ContainerRecord]: ContainerRecord[K];
} & { readiness: ProbeOutcome };

type Backoff = { readonly seconds: number; readonly lastUpdate: number };

type PendingRun = Omit<ProbeRun, "streak" | "decided" | "resultTime">;

type Answer = {
  readonly outcome: ProbeOutcome;
  readonly seconds: number;
  readonly reason: string;
};

function inFaultWindow(settings: ProbeSettings, time: number): boolean {
  return (
    time >= settings.faultStartSeconds &&
    time < settings.faultStartSeconds + settings.faultDurationSeconds
  );
}

function slowAnswer(timeout: number): Answer {
  if (SLOW_RESPONSE_SECONDS > timeout) {
    return {
      outcome: "failure",
      seconds: timeout,
      reason: `응답 ${SLOW_RESPONSE_SECONDS}초 > timeout ${timeout}초`,
    };
  }
  return {
    outcome: "success",
    seconds: SLOW_RESPONSE_SECONDS,
    reason: `느리지만 timeout ${timeout}초 안에 응답`,
  };
}

/** What the app answers to a probe sent at `time`. */
export function answerProbe(
  settings: ProbeSettings,
  kind: ProbeKind,
  container: Pick<ContainerRecord, "bootAt" | "deadlockAt" | "killAt">,
  time: number
): Answer {
  const timeout = settings[kind].timeoutSeconds;
  if (container.killAt !== null && !settings.ignoresSigterm) {
    return { outcome: "failure", seconds: 0, reason: "종료 중" };
  }
  if (time < container.bootAt) {
    return { outcome: "failure", seconds: 0, reason: "기동 전, 연결 거부" };
  }
  if (container.deadlockAt !== null && time >= container.deadlockAt) {
    return {
      outcome: "failure",
      seconds: timeout,
      reason: `응답 없음, timeout ${timeout}초`,
    };
  }
  if (settings.fault === "slow" && inFaultWindow(settings, time)) {
    return slowAnswer(timeout);
  }
  if (
    settings.fault === "ready-fail" &&
    kind === "readiness" &&
    inFaultWindow(settings, time)
  ) {
    return { outcome: "failure", seconds: 0, reason: "의존 서비스 장애" };
  }
  return { outcome: "success", seconds: 0, reason: "정상 응답" };
}

/** Next back-off after `Backoff.Next(eventTime)` at `now`. */
export function nextBackoff(
  previous: Backoff | null,
  eventTime: number,
  now: number
): Backoff {
  const expired =
    previous === null ||
    eventTime - previous.lastUpdate > BACKOFF_RESET_SECONDS;
  return {
    seconds: expired
      ? BACKOFF_INITIAL_SECONDS
      : Math.min(previous.seconds * 2, BACKOFF_MAX_SECONDS),
    lastUpdate: now,
  };
}

/** `Backoff.IsInBackOffSince(eventTime)` at `now`. */
export function isInBackoff(
  backoff: Backoff | null,
  eventTime: number,
  now: number
): boolean {
  if (backoff === null) return false;
  if (eventTime - backoff.lastUpdate > BACKOFF_RESET_SECONDS) return false;
  return now - eventTime < backoff.seconds;
}

class ProbeSimulator {
  private readonly queue: QueueItem[] = [];
  private readonly containers: Container[] = [];
  private readonly runs: ProbeRun[] = [];
  private readonly pendingRuns: PendingRun[] = [];
  private readonly readyChanges: ReadyChange[] = [{ time: 0, ready: false }];
  private readonly workers = new Map<ProbeKind, Worker>();
  private current: Container | null = null;
  private previousExitAt: number | null = null;
  private backoff: Backoff | null = null;

  constructor(private readonly settings: ProbeSettings) {
    for (const kind of PROBE_KINDS) {
      const spec = settings[kind];
      if (!spec.enabled) continue;
      this.workers.set(kind, {
        kind,
        spec,
        grid: 0,
        busy: false,
        pending: null,
        onHold: false,
        lastOutcome: null,
        streak: 0,
        lastProbeAt: -1,
      });
      this.push({ type: "tick", time: spec.periodSeconds, kind, grid: 0 });
    }
  }

  run(): SimulationLog {
    this.startContainer(0);
    while (this.queue.length > 0) {
      this.queue.sort(
        (a, b) => a.time - b.time || PRIORITY[a.type] - PRIORITY[b.type]
      );
      const item = this.queue.shift();
      if (item) this.dispatch(item);
    }
    return {
      containers: this.containers.map(
        ({ readiness: _readiness, ...record }) => record
      ),
      runs: this.runs,
      readyChanges: this.readyChanges,
    };
  }

  private dispatch(item: QueueItem): void {
    switch (item.type) {
      case "result":
        this.handleResult(item.kind, item.runIndex, item.time);
        return;
      case "exit":
        this.handleExit(item.time);
        return;
      case "start":
        if (item.afterBackoff && this.previousExitAt !== null) {
          this.backoff = nextBackoff(
            this.backoff,
            this.previousExitAt,
            item.time
          );
        }
        this.startContainer(item.time);
        return;
      case "trigger":
        this.handleTrigger(this.worker(item.kind), item.time);
        return;
      case "tick":
        this.handleTick(this.worker(item.kind), item.grid, item.time);
        return;
    }
  }

  private push(item: QueueItem): void {
    if (item.time <= this.settings.durationSeconds) this.queue.push(item);
  }

  private worker(kind: ProbeKind): Worker {
    const worker = this.workers.get(kind);
    if (!worker) throw new Error(`no ${kind} probe worker`);
    return worker;
  }

  private isReady(): boolean {
    const container = this.current;
    if (!container || container.startedAt === null) return false;
    return this.workers.has("readiness")
      ? container.readiness === "success"
      : true;
  }

  private syncReady(time: number): void {
    const ready = this.isReady();
    const last = this.readyChanges[this.readyChanges.length - 1];
    if (last.ready !== ready) this.readyChanges.push({ time, ready });
  }

  /** A pod status sync: runs readiness at once while started but not ready. */
  private statusSync(time: number): void {
    this.syncReady(time);
    const started = this.current !== null && this.current.startedAt !== null;
    if (this.workers.has("readiness") && started && !this.isReady()) {
      this.push({ type: "trigger", time, kind: "readiness" });
    }
  }

  private startContainer(time: number): void {
    const { fault, faultStartSeconds, bootSeconds } = this.settings;
    const container: Container = {
      index: this.containers.length + 1,
      startAt: time,
      bootAt: time + bootSeconds,
      startedAt: this.workers.has("startup") ? null : time,
      deadlockAt:
        fault === "deadlock" && faultStartSeconds >= time
          ? faultStartSeconds
          : null,
      killAt: null,
      killReason: null,
      exitAt: null,
      backoffSeconds: null,
      readiness: "failure",
    };
    this.current = container;
    this.containers.push(container);
    for (const worker of this.workers.values()) worker.onHold = false;
    this.statusSync(time);
  }

  private kill(time: number, reason: KillReason): void {
    const container = this.current;
    if (!container || container.killAt !== null) return;
    container.killAt = time;
    container.killReason = reason;
    const stopSeconds = this.settings.ignoresSigterm
      ? DEFAULT_TERMINATION_GRACE_SECONDS
      : QUICK_STOP_SECONDS;
    this.push({ type: "exit", time: time + stopSeconds });
  }

  /** The kill finished; restart now or after the back-off. */
  private handleExit(time: number): void {
    const exited = this.current;
    if (!exited) return;
    exited.exitAt = time;
    const finishedBefore = this.previousExitAt;
    this.previousExitAt = time;
    this.current = null;
    this.syncReady(time);
    if (finishedBefore === null) {
      this.push({ type: "start", time, afterBackoff: false });
      return;
    }
    if (isInBackoff(this.backoff, finishedBefore, time) && this.backoff) {
      exited.backoffSeconds = this.backoff.seconds;
      this.push({
        type: "start",
        time: time + this.backoff.seconds,
        afterBackoff: true,
      });
      return;
    }
    this.backoff = nextBackoff(this.backoff, finishedBefore, time);
    this.push({ type: "start", time, afterBackoff: false });
  }

  private canProbe(worker: Worker, time: number): boolean {
    const container = this.current;
    if (!container || worker.onHold) return false;
    if (time - container.startAt < worker.spec.initialDelaySeconds) {
      return false;
    }
    const started = container.startedAt !== null;
    if (worker.kind === "startup" ? started : !started) return false;
    return worker.lastProbeAt !== time;
  }

  private runProbe(worker: Worker, time: number, triggered: boolean): void {
    const container = this.current;
    if (!container || !this.canProbe(worker, time)) return;
    worker.lastProbeAt = time;
    worker.busy = true;
    const answer = answerProbe(this.settings, worker.kind, container, time);
    this.pendingRuns.push({
      kind: worker.kind,
      container: container.index,
      time,
      outcome: answer.outcome,
      reason: answer.reason,
      triggered,
    });
    this.push({
      type: "result",
      time: roundTime(time + answer.seconds),
      kind: worker.kind,
      runIndex: this.pendingRuns.length - 1,
    });
  }

  /** The streak reached its threshold: the stored result changes. */
  private applyDecision(worker: Worker, outcome: ProbeOutcome, time: number) {
    const container = this.current;
    if (!container) return;
    if (worker.kind === "readiness") {
      const changed = container.readiness !== outcome;
      container.readiness = outcome;
      if (changed) this.statusSync(time);
      return;
    }
    if (worker.kind === "liveness" && outcome === "success") return;
    worker.onHold = true;
    worker.streak = 0;
    if (worker.kind === "startup" && outcome === "success") {
      container.startedAt = time;
      this.statusSync(time);
      return;
    }
    this.kill(time, worker.kind);
  }

  private handleResult(kind: ProbeKind, runIndex: number, time: number) {
    const worker = this.worker(kind);
    const run = this.pendingRuns[runIndex];
    worker.busy = false;
    if (this.current?.index === run.container) {
      worker.streak =
        worker.lastOutcome === run.outcome ? worker.streak + 1 : 1;
      worker.lastOutcome = run.outcome;
      const threshold =
        run.outcome === "failure"
          ? worker.spec.failureThreshold
          : worker.spec.successThreshold;
      const decided = worker.streak >= threshold;
      this.runs.push({
        ...run,
        resultTime: time,
        streak: worker.streak,
        decided,
      });
      if (decided) this.applyDecision(worker, run.outcome, time);
    }
    const pending = worker.pending;
    worker.pending = null;
    if (pending === "trigger") this.handleTrigger(worker, time);
    if (pending === "tick") this.runProbe(worker, time, false);
  }

  private handleTrigger(worker: Worker, time: number): void {
    if (worker.busy) {
      worker.pending = "trigger";
      return;
    }
    worker.grid += 1;
    this.push({
      type: "tick",
      time: time + worker.spec.periodSeconds,
      kind: worker.kind,
      grid: worker.grid,
    });
    this.runProbe(worker, time, true);
  }

  private handleTick(worker: Worker, grid: number, time: number): void {
    if (grid !== worker.grid) return;
    this.push({
      type: "tick",
      time: time + worker.spec.periodSeconds,
      kind: worker.kind,
      grid,
    });
    if (worker.busy) {
      worker.pending = worker.pending ?? "tick";
      return;
    }
    this.runProbe(worker, time, false);
  }
}

/** Runs the simulation from t=0 to `settings.durationSeconds`. */
export function simulateProbes(settings: ProbeSettings): SimulationLog {
  return new ProbeSimulator(settings).run();
}
