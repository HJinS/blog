/**
 * Data model for <FlowSteps>: a top-to-bottom list of steps where a decision
 * either continues to the next step or leaves the main path. Leaving branches
 * end in a short result ("401 Unauthorized") or jump to another step by id
 * ("back to step 1"), which is the part mermaid draws as a tangle of edges.
 * A split runs two or more short lanes side by side; they join into the step
 * after the split, or end on their own when nothing follows. A step marked
 * `end` stops its path, so a graph with several end points can still be laid
 * out as one list.
 */

export type FlowTone = "default" | "accent" | "danger" | "muted";

export type FlowBranch = Readonly<{
  /** Edge text, e.g. "예", "실패"; omit for a plain line. */
  label?: string;
  /** Jump to the step with this id. */
  goto?: string;
  /** Leave the flow here with this outcome. */
  result?: string;
  tone?: FlowTone;
}>;

export type FlowStep = Readonly<{
  /** Needed only when a branch jumps here with `goto`. */
  id?: string;
  title: string;
  detail?: string;
  /** "decision" draws the step as a question with branches. */
  kind?: "step" | "decision";
  tone?: FlowTone;
  /**
   * At most one branch may have neither `goto` nor `result`: that one
   * continues to the next step and its label is drawn on the connector.
   * Two or more branches make the step a decision unless `kind` is given.
   */
  branches?: readonly FlowBranch[];
  /** Side inputs that feed into this step, e.g. a key or a message. */
  inputs?: readonly string[];
  /**
   * Side calls that go out of this step without leaving the path, e.g. the
   * webhooks an admission phase calls.
   */
  outputs?: readonly string[];
  /** The path stops here: no line to the next step, which a goto reaches. */
  end?: boolean;
}>;

export type FlowLaneStep = Readonly<{
  title: string;
  detail?: string;
  tone?: FlowTone;
  /** Text on the line into this step. */
  via?: string;
}>;

export type FlowLane = Readonly<{
  /** Text on the line into the lane, e.g. a decision's answer. */
  label?: string;
  tone?: FlowTone;
  steps: readonly FlowLaneStep[];
}>;

export type FlowSplit = Readonly<{ split: readonly FlowLane[] }>;

export type FlowItem = FlowStep | FlowSplit;

export type ResolvedExit = Readonly<{
  label?: string;
  tone: FlowTone;
  result?: string;
  target?: Readonly<{ number: number; title: string }>;
}>;

export type ResolvedStep = Readonly<{
  number: number;
  inputs: readonly string[];
  outputs: readonly string[];
  title: string;
  detail?: string;
  kind: "step" | "decision";
  tone: FlowTone;
  exits: readonly ResolvedExit[];
  /** Label on the line to the next step; undefined for a plain line. */
  continueLabel?: string;
  /** False when every branch leaves the path, so no line is drawn. */
  continues: boolean;
  /** Marked `end` and not the last step: draw an end mark, not a line. */
  ends: boolean;
}>;

export type ResolvedLane = Readonly<{
  label?: string;
  tone: FlowTone;
  steps: readonly Readonly<{
    title: string;
    detail?: string;
    tone: FlowTone;
    via?: string;
  }>[];
}>;

export type ResolvedSplit = Readonly<{
  kind: "split";
  lanes: readonly ResolvedLane[];
  /** A line comes in from the step above. */
  incoming: boolean;
  /** The lanes join into the step below. */
  merges: boolean;
}>;

export type ResolvedItem = ResolvedStep | ResolvedSplit;

function isSplit(item: FlowItem): item is FlowSplit {
  return "split" in item;
}

function isContinuing(branch: FlowBranch): boolean {
  return branch.goto === undefined && branch.result === undefined;
}

function indexById(steps: readonly FlowStep[]): Map<string, number> {
  const ids = new Map<string, number>();
  steps.forEach((step, index) => {
    if (step.id === undefined) return;
    if (ids.has(step.id)) {
      throw new Error(`FlowSteps: duplicate step id "${step.id}"`);
    }
    ids.set(step.id, index);
  });
  return ids;
}

function resolveLane(lane: FlowLane, index: number): ResolvedLane {
  if (lane.steps.length === 0) {
    throw new Error(`FlowSteps: split lane ${index + 1} has no steps`);
  }
  return {
    label: lane.label,
    tone: lane.tone ?? "default",
    steps: lane.steps.map(step => ({
      title: step.title,
      detail: step.detail,
      tone: step.tone ?? "default",
      via: step.via,
    })),
  };
}

function resolveSplit(
  split: FlowSplit,
  incoming: boolean,
  merges: boolean
): ResolvedSplit {
  if (split.split.length < 2) {
    throw new Error("FlowSteps: a split needs at least two lanes");
  }
  return {
    kind: "split",
    lanes: split.split.map(resolveLane),
    incoming,
    merges,
  };
}

function resolveExit(
  branch: FlowBranch,
  steps: readonly FlowStep[],
  ids: Map<string, number>
): ResolvedExit {
  if (branch.goto !== undefined && branch.result !== undefined) {
    throw new Error(
      `FlowSteps: branch "${branch.label ?? ""}" has both goto and result`
    );
  }
  const tone = branch.tone ?? "default";
  if (branch.goto === undefined) {
    return { label: branch.label, tone, result: branch.result };
  }
  const index = ids.get(branch.goto);
  if (index === undefined) {
    throw new Error(
      `FlowSteps: branch "${branch.label ?? ""}" jumps to unknown step "${branch.goto}"`
    );
  }
  return {
    label: branch.label,
    tone,
    target: { number: index + 1, title: steps[index].title },
  };
}

function resolveStep(
  step: FlowStep,
  index: number,
  isLast: boolean,
  steps: readonly FlowStep[],
  ids: Map<string, number>
): ResolvedStep {
  const branches = step.branches ?? [];
  const continuing = branches.filter(isContinuing);
  if (continuing.length > 1) {
    throw new Error(
      `FlowSteps: step "${step.title}" has more than one branch that continues`
    );
  }
  const ends = step.end ?? false;
  if (ends && continuing.length > 0) {
    throw new Error(
      `FlowSteps: step "${step.title}" ends but has a branch that continues`
    );
  }
  const continues =
    !isLast && !ends && (branches.length === 0 || continuing.length > 0);
  return {
    number: index + 1,
    inputs: step.inputs ?? [],
    outputs: step.outputs ?? [],
    title: step.title,
    detail: step.detail,
    kind: step.kind ?? (branches.length > 1 ? "decision" : "step"),
    tone: step.tone ?? "default",
    exits: branches
      .filter(branch => !isContinuing(branch))
      .map(branch => resolveExit(branch, steps, ids)),
    continueLabel: continues ? continuing[0]?.label : undefined,
    continues,
    ends: ends && !isLast,
  };
}

function rejectAdjacentSplits(items: readonly FlowItem[]): void {
  items.forEach((item, index) => {
    if (index > 0 && isSplit(item) && isSplit(items[index - 1])) {
      throw new Error("FlowSteps: two splits in a row; put a step between");
    }
  });
}

/**
 * Numbers the steps (splits are not numbered), resolves `goto` ids and works
 * out which lines to draw; throws on inconsistent data.
 */
export function resolveFlow(items: readonly FlowItem[]): ResolvedItem[] {
  if (items.length === 0) {
    throw new Error("FlowSteps: steps must not be empty");
  }
  rejectAdjacentSplits(items);
  const steps = items.filter((item): item is FlowStep => !isSplit(item));
  const ids = indexById(steps);
  let stepIndex = 0;
  const resolved: ResolvedItem[] = [];
  items.forEach((item, index) => {
    const isLast = index === items.length - 1;
    if (isSplit(item)) {
      const before = resolved.at(-1);
      const incoming =
        before !== undefined && before.kind !== "split" && before.continues;
      resolved.push(resolveSplit(item, incoming, !isLast));
      return;
    }
    resolved.push(resolveStep(item, stepIndex, isLast, steps, ids));
    stepIndex += 1;
  });
  return resolved;
}
