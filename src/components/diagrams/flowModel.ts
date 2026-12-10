/**
 * Data model for <FlowSteps>: a top-to-bottom list of steps where a decision
 * either continues to the next step or leaves the main path. Leaving branches
 * end in a short result ("401 Unauthorized") or jump to another step by id
 * ("back to step 1"), which is the part mermaid draws as a tangle of edges.
 */

export type FlowTone = "default" | "accent" | "danger" | "muted";

export type FlowBranch = Readonly<{
  /** Edge text, e.g. "예", "실패". */
  label: string;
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
   */
  branches?: readonly FlowBranch[];
}>;

export type ResolvedExit = Readonly<{
  label: string;
  tone: FlowTone;
  result?: string;
  target?: Readonly<{ number: number; title: string }>;
}>;

export type ResolvedStep = Readonly<{
  number: number;
  title: string;
  detail?: string;
  kind: "step" | "decision";
  tone: FlowTone;
  exits: readonly ResolvedExit[];
  /** Label on the line to the next step; undefined for a plain line. */
  continueLabel?: string;
  /** False when every branch leaves the path, so no line is drawn. */
  continues: boolean;
}>;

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

function resolveExit(
  branch: FlowBranch,
  steps: readonly FlowStep[],
  ids: Map<string, number>
): ResolvedExit {
  if (branch.goto !== undefined && branch.result !== undefined) {
    throw new Error(
      `FlowSteps: branch "${branch.label}" has both goto and result`
    );
  }
  const tone = branch.tone ?? "default";
  if (branch.goto === undefined) {
    return { label: branch.label, tone, result: branch.result };
  }
  const index = ids.get(branch.goto);
  if (index === undefined) {
    throw new Error(
      `FlowSteps: branch "${branch.label}" jumps to unknown step "${branch.goto}"`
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
  const isLast = index === steps.length - 1;
  const continues = !isLast && (branches.length === 0 || continuing.length > 0);
  return {
    number: index + 1,
    title: step.title,
    detail: step.detail,
    kind: step.kind ?? (branches.length > 0 ? "decision" : "step"),
    tone: step.tone ?? "default",
    exits: branches
      .filter(branch => !isContinuing(branch))
      .map(branch => resolveExit(branch, steps, ids)),
    continueLabel: continues ? continuing[0]?.label : undefined,
    continues,
  };
}

/** Numbers the steps and resolves `goto` ids; throws on inconsistent data. */
export function resolveFlow(steps: readonly FlowStep[]): ResolvedStep[] {
  if (steps.length === 0) {
    throw new Error("FlowSteps: steps must not be empty");
  }
  const ids = indexById(steps);
  return steps.map((step, index) => resolveStep(step, index, steps, ids));
}
