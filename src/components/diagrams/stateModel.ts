/**
 * Data model for <StateDiagram>: each state becomes a card that lists the
 * transitions leaving it, so a reader follows "from here, on this event, to
 * there" without tracing crossing arrows. "[*]" stands for start (as `from`)
 * and end (as `to`), as in mermaid.
 */

export type StateTone = "default" | "accent" | "danger" | "muted";

export const START_OR_END = "[*]";

export type StateNode = Readonly<{
  id: string;
  /** Shown name; defaults to the id. */
  label?: string;
  detail?: string;
  tone?: StateTone;
}>;

export type StateTransition = Readonly<{
  from: string;
  to: string;
  /** Event or condition, e.g. "election timeout". */
  label?: string;
}>;

export type ResolvedOutgoing =
  | Readonly<{ kind: "to" | "self"; target: string; label?: string }>
  | Readonly<{ kind: "end"; label?: string }>;

export type ResolvedState = Readonly<{
  id: string;
  label: string;
  detail?: string;
  tone: StateTone;
  /** One entry per start transition into this state (its label, if any). */
  starts: readonly (string | undefined)[];
  outgoing: readonly ResolvedOutgoing[];
}>;

function indexStates(states: readonly StateNode[]): Map<string, StateNode> {
  if (states.length === 0) {
    throw new Error("StateDiagram: states must not be empty");
  }
  const byId = new Map<string, StateNode>();
  states.forEach(state => {
    if (state.id === START_OR_END) {
      throw new Error(`StateDiagram: "${START_OR_END}" is reserved`);
    }
    if (byId.has(state.id)) {
      throw new Error(`StateDiagram: duplicate state id "${state.id}"`);
    }
    byId.set(state.id, state);
  });
  return byId;
}

function checkTransition(
  transition: StateTransition,
  byId: Map<string, StateNode>
): void {
  if (transition.from === START_OR_END && transition.to === START_OR_END) {
    throw new Error(
      "StateDiagram: a transition goes from start straight to end"
    );
  }
  [transition.from, transition.to].forEach(id => {
    if (id !== START_OR_END && !byId.has(id)) {
      throw new Error(`StateDiagram: unknown state "${id}"`);
    }
  });
}

function toOutgoing(
  transition: StateTransition,
  byId: Map<string, StateNode>
): ResolvedOutgoing {
  if (transition.to === START_OR_END) {
    return { kind: "end", label: transition.label };
  }
  const target = byId.get(transition.to);
  return {
    kind: transition.to === transition.from ? "self" : "to",
    target: target?.label ?? transition.to,
    label: transition.label,
  };
}

/** Groups transitions by source state; throws on unknown or reserved ids. */
export function resolveStates(
  states: readonly StateNode[],
  transitions: readonly StateTransition[]
): ResolvedState[] {
  const byId = indexStates(states);
  transitions.forEach(transition => checkTransition(transition, byId));
  return states.map(state => ({
    id: state.id,
    label: state.label ?? state.id,
    detail: state.detail,
    tone: state.tone ?? "default",
    starts: transitions
      .filter(t => t.from === START_OR_END && t.to === state.id)
      .map(t => t.label),
    outgoing: transitions
      .filter(t => t.from === state.id)
      .map(t => toOutgoing(t, byId)),
  }));
}
