/**
 * Data model for <LaneTimeline>: a few lanes (one per case being compared)
 * laid over the same left-to-right time axis. The axis is cut into equal
 * slots and each bar covers the half-open slot range [start, end), so bars
 * in different lanes line up when they happen at the same point in time.
 * A bar sits on its own line inside its lane, which lets bars overlap.
 */

export type LaneTone = "default" | "accent" | "danger" | "muted";

export type LaneBar = Readonly<{
  label: string;
  /** First slot the bar covers, counted from 0. */
  start: number;
  /** Slot right after the last one the bar covers (at most `slots`). */
  end: number;
  tone?: LaneTone;
  /** Draws an arrow head at the end: the bar keeps going past the axis. */
  ongoing?: boolean;
}>;

export type Lane = Readonly<{
  label: string;
  /** Short summary next to the lane label. */
  detail?: string;
  bars: readonly LaneBar[];
}>;

export type ResolvedLaneBar = Readonly<{
  label: string;
  tone: LaneTone;
  ongoing: boolean;
  /** CSS grid-column value, e.g. "2 / 5". */
  column: string;
  /** The span in words for screen readers, e.g. "구간 2-4". */
  span: string;
}>;

export type ResolvedLane = Readonly<{
  label: string;
  detail?: string;
  bars: readonly ResolvedLaneBar[];
}>;

function checkSlots(slots: number): void {
  if (!Number.isInteger(slots) || slots < 1) {
    throw new Error(
      `LaneTimeline: slots must be a positive integer, got ${slots}`
    );
  }
}

function resolveBar(bar: LaneBar, slots: number): ResolvedLaneBar {
  const valid =
    Number.isInteger(bar.start) &&
    Number.isInteger(bar.end) &&
    bar.start >= 0 &&
    bar.end <= slots &&
    bar.start < bar.end;
  if (!valid) {
    throw new Error(
      `LaneTimeline: bar "${bar.label}" must cover slots inside 0-${slots} ` +
        `with start < end, got ${bar.start}-${bar.end}`
    );
  }
  const first = bar.start + 1;
  const last = bar.end;
  return {
    label: bar.label,
    tone: bar.tone ?? "default",
    ongoing: bar.ongoing ?? false,
    column: `${first} / ${last + 1}`,
    span: first === last ? `구간 ${first}` : `구간 ${first}-${last}`,
  };
}

function resolveLane(lane: Lane, slots: number): ResolvedLane {
  if (lane.bars.length === 0) {
    throw new Error(`LaneTimeline: lane "${lane.label}" has no bars`);
  }
  return {
    label: lane.label,
    detail: lane.detail,
    bars: lane.bars.map(bar => resolveBar(bar, slots)),
  };
}

/** Checks the lanes against the axis and computes grid columns; throws on errors. */
export function resolveLanes(
  lanes: readonly Lane[],
  slots: number
): ResolvedLane[] {
  checkSlots(slots);
  if (lanes.length === 0) {
    throw new Error("LaneTimeline: lanes must not be empty");
  }
  return lanes.map(lane => resolveLane(lane, slots));
}
