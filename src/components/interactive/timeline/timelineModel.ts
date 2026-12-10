/**
 * Data model of the shared time-axis timeline.
 *
 * A scenario engine is a pure function that returns a `TimelineScenario`:
 * lanes (rows) with state segments and instant events, plus danger zones.
 * `Timeline` only draws it and moves a time cursor over `stops`, so a new post
 * needs a new engine, not a new renderer.
 */

/** Color slot of a segment, an event or a fact. */
export type Tone = "neutral" | "active" | "ok" | "warn" | "error";

/** A state that lasts from `start` to `end` (seconds, `end` exclusive). */
export type Segment = {
  readonly start: number;
  readonly end: number;
  /** Short state text such as "preStop sleep" or "Ready=False". */
  readonly label: string;
  readonly tone: Tone;
};

/** Something that happens at one moment, e.g. "SIGTERM". */
export type TimelineEvent = {
  readonly time: number;
  readonly label: string;
  readonly tone: Tone;
  /** One or two characters drawn above the marker, e.g. "✗2". */
  readonly mark?: string;
};

export type Lane = {
  readonly id: string;
  /** Component or object the row stands for, e.g. "kubelet". */
  readonly label: string;
  readonly segments: readonly Segment[];
  readonly events: readonly TimelineEvent[];
};

/** A time range drawn with a red hatch over every lane. */
export type DangerZone = {
  readonly start: number;
  readonly end: number;
  /** What goes wrong, e.g. "LB still sends requests to the dead Pod". */
  readonly label: string;
};

export type TimelineFact = {
  readonly label: string;
  readonly value: string;
  readonly tone?: Tone;
};

export type TimelineScenario = {
  /** Axis end in seconds; the axis always starts at 0. */
  readonly duration: number;
  readonly lanes: readonly Lane[];
  readonly dangers: readonly DangerZone[];
  /** Whole-run results shown above the timeline. */
  readonly facts: readonly TimelineFact[];
  /** Cursor positions: 0, every event, every segment edge and `duration`. */
  readonly stops: readonly number[];
  /** Horizontal scale floor; the track scrolls when the widget is narrower. */
  readonly pixelsPerSecond: number;
};

export type TimelineInput = Omit<TimelineScenario, "stops" | "dangers"> & {
  readonly dangers?: readonly DangerZone[];
};

/** A state change: from `time` on, the lane is in `label`. */
export type StateChange = {
  readonly time: number;
  readonly label: string;
  readonly tone: Tone;
};

export type Interval = { readonly start: number; readonly end: number };

const TIME_PRECISION = 1000;

/** Rounds away floating point noise such as 0.30000000000000004. */
export function roundTime(seconds: number): number {
  return Math.round(seconds * TIME_PRECISION) / TIME_PRECISION;
}

export function formatSeconds(seconds: number): string {
  return `${roundTime(seconds)}초`;
}

/** Sorted unique cursor positions inside [0, duration]. */
export function computeStops(
  duration: number,
  lanes: readonly Lane[],
  dangers: readonly DangerZone[]
): number[] {
  const times = [
    0,
    duration,
    ...lanes.flatMap(lane => [
      ...lane.events.map(event => event.time),
      ...lane.segments.flatMap(segment => [segment.start, segment.end]),
    ]),
    ...dangers.flatMap(zone => [zone.start, zone.end]),
  ]
    .map(roundTime)
    .filter(time => time >= 0 && time <= duration);
  return [...new Set(times)].sort((a, b) => a - b);
}

function clipRange<T extends Interval>(item: T, duration: number): T | null {
  const start = roundTime(Math.max(0, item.start));
  const end = roundTime(Math.min(duration, item.end));
  return end > start ? { ...item, start, end } : null;
}

function isPresent<T>(item: T | null): item is T {
  return item !== null;
}

/**
 * Clips everything to [0, duration], sorts events and computes the cursor
 * stops. Engines call this last.
 */
export function buildTimeline(input: TimelineInput): TimelineScenario {
  const { duration } = input;
  const lanes = input.lanes.map(lane => ({
    ...lane,
    segments: lane.segments
      .map(segment => clipRange(segment, duration))
      .filter(isPresent),
    events: lane.events
      .filter(event => event.time >= 0 && event.time <= duration)
      .map(event => ({ ...event, time: roundTime(event.time) }))
      .sort((a, b) => a.time - b.time),
  }));
  const dangers = (input.dangers ?? [])
    .map(zone => clipRange(zone, duration))
    .filter(isPresent);
  return {
    ...input,
    lanes,
    dangers,
    stops: computeStops(duration, lanes, dangers),
  };
}

/**
 * Turns a list of state changes into back-to-back segments that end at
 * `duration`. A later change at the same time replaces an earlier one, and a
 * change that repeats the current state does not split the segment.
 */
export function segmentsFromChanges(
  changes: readonly StateChange[],
  duration: number
): Segment[] {
  const sorted = changes
    .map((change, index) => ({ change, index }))
    .sort((a, b) => a.change.time - b.change.time || a.index - b.index)
    .map(item => item.change);
  const lastPerTime = sorted.filter(
    (change, index) => sorted[index + 1]?.time !== change.time
  );
  const merged = lastPerTime.filter((change, index) => {
    const previous = lastPerTime[index - 1];
    return !(
      previous &&
      previous.label === change.label &&
      previous.tone === change.tone
    );
  });
  return merged
    .map((change, index) => ({
      start: change.time,
      end: merged[index + 1]?.time ?? duration,
      label: change.label,
      tone: change.tone,
    }))
    .filter(segment => segment.end > segment.start);
}

/** Segment that covers `time`; the last segment also covers its end. */
export function segmentAt(lane: Lane, time: number): Segment | null {
  const found = lane.segments.find(
    segment => segment.start <= time && time < segment.end
  );
  if (found) return found;
  const last = lane.segments[lane.segments.length - 1];
  return last && last.end === time ? last : null;
}

/** Events of `lane` at exactly `time`. */
export function eventsAt(lane: Lane, time: number): TimelineEvent[] {
  const rounded = roundTime(time);
  return lane.events.filter(event => event.time === rounded);
}

/** Latest event of `lane` at or before `time`. */
export function lastEventAtOrBefore(
  lane: Lane,
  time: number
): TimelineEvent | null {
  const before = lane.events.filter(event => event.time <= time);
  return before[before.length - 1] ?? null;
}

export function dangersAt(
  scenario: TimelineScenario,
  time: number
): DangerZone[] {
  return scenario.dangers.filter(zone => zone.start <= time && time < zone.end);
}

/**
 * Evaluates `stateAt` at 0 and every finite breakpoint, for lanes whose state
 * is easier to describe as "what is true at time t" than as a change list.
 */
export function statesAt(
  points: readonly number[],
  stateAt: (time: number) => Omit<StateChange, "time">
): StateChange[] {
  return [...new Set([0, ...points])]
    .filter(time => Number.isFinite(time) && time >= 0)
    .sort((a, b) => a - b)
    .map(time => ({ time, ...stateAt(time) }));
}

export function isInside(
  intervals: readonly Interval[],
  time: number
): boolean {
  return intervals.some(
    interval => interval.start <= time && time < interval.end
  );
}

/** Merges overlapping or touching intervals and drops empty ones. */
export function mergeIntervals(intervals: readonly Interval[]): Interval[] {
  const sorted = intervals
    .filter(interval => interval.end > interval.start)
    .map(interval => ({ start: interval.start, end: interval.end }))
    .sort((a, b) => a.start - b.start);
  return sorted.reduce<Interval[]>((merged, interval) => {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      return [
        ...merged.slice(0, -1),
        { start: last.start, end: Math.max(last.end, interval.end) },
      ];
    }
    return [...merged, interval];
  }, []);
}

/** Parts of `a` that overlap `b`. */
export function intersectIntervals(
  a: readonly Interval[],
  b: readonly Interval[]
): Interval[] {
  return mergeIntervals(
    a.flatMap(left =>
      b.map(right => ({
        start: Math.max(left.start, right.start),
        end: Math.min(left.end, right.end),
      }))
    )
  );
}

function cutOut(piece: Interval, cut: Interval): Interval[] {
  if (cut.end <= piece.start || cut.start >= piece.end) return [piece];
  return [
    { start: piece.start, end: cut.start },
    { start: cut.end, end: piece.end },
  ].filter(part => part.end > part.start);
}

/** Parts of `a` not covered by `b`. */
export function subtractIntervals(
  a: readonly Interval[],
  b: readonly Interval[]
): Interval[] {
  const cuts = mergeIntervals(b);
  return mergeIntervals(
    a.flatMap(interval =>
      cuts.reduce<Interval[]>(
        (pieces, cut) => pieces.flatMap(piece => cutOut(piece, cut)),
        [interval]
      )
    )
  );
}

export function totalLength(intervals: readonly Interval[]): number {
  return roundTime(
    mergeIntervals(intervals).reduce(
      (sum, interval) => sum + interval.end - interval.start,
      0
    )
  );
}

/** "3~7초 (4초)", or `none` when there is no interval. */
export function describeIntervals(
  intervals: readonly Interval[],
  none = "없음"
): string {
  const merged = mergeIntervals(intervals);
  if (merged.length === 0) return none;
  const ranges = merged
    .map(
      interval => `${roundTime(interval.start)}~${formatSeconds(interval.end)}`
    )
    .join(", ");
  return `${ranges} (${formatSeconds(totalLength(merged))})`;
}

const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300] as const;
const MIN_TICK_GAP_PX = 44;

/** Smallest "nice" tick step that keeps labels at least 44px apart. */
export function chooseTickStep(pixelsPerSecond: number): number {
  return (
    TICK_STEPS.find(step => step * pixelsPerSecond >= MIN_TICK_GAP_PX) ??
    TICK_STEPS[TICK_STEPS.length - 1]
  );
}

export function tickTimes(duration: number, step: number): number[] {
  return Array.from(
    { length: Math.floor(duration / step) + 1 },
    (_, index) => index * step
  );
}
