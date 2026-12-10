import { describe, expect, test } from "vitest";
import {
  resolveStates,
  type StateNode,
  type StateTransition,
} from "./stateModel";

const states: StateNode[] = [
  { id: "Follower", detail: "팔로워" },
  { id: "Candidate" },
  { id: "Leader", tone: "accent" },
];

const transitions: StateTransition[] = [
  { from: "[*]", to: "Follower" },
  { from: "Follower", to: "Candidate", label: "election timeout" },
  { from: "Candidate", to: "Candidate", label: "표가 갈림" },
  { from: "Candidate", to: "Leader", label: "과반 득표" },
  { from: "Leader", to: "[*]", label: "종료" },
];

describe("resolveStates", () => {
  test("keeps the state order and uses the id as the label by default", () => {
    const resolved = resolveStates(states, transitions);
    expect(resolved.map(state => state.label)).toEqual([
      "Follower",
      "Candidate",
      "Leader",
    ]);
    expect(resolved[0]).toMatchObject({ detail: "팔로워", tone: "default" });
    expect(resolved[2]).toMatchObject({ tone: "accent" });
  });

  test("marks start states with the start transition labels", () => {
    const [follower, candidate] = resolveStates(states, [
      ...transitions,
      { from: "[*]", to: "Follower", label: "처음 시작" },
    ]);
    expect(follower.starts).toEqual([undefined, "처음 시작"]);
    expect(candidate.starts).toEqual([]);
  });

  test("groups outgoing transitions under their source state", () => {
    const [follower, candidate, leader] = resolveStates(states, transitions);
    expect(follower.outgoing).toEqual([
      { kind: "to", target: "Candidate", label: "election timeout" },
    ]);
    expect(candidate.outgoing).toEqual([
      { kind: "self", target: "Candidate", label: "표가 갈림" },
      { kind: "to", target: "Leader", label: "과반 득표" },
    ]);
    expect(leader.outgoing).toEqual([{ kind: "end", label: "종료" }]);
  });

  test("uses the label of the target state", () => {
    const [first] = resolveStates(
      [
        { id: "a", label: "읽기 중" },
        { id: "b", label: "비어 있음" },
      ],
      [{ from: "a", to: "b" }]
    );
    expect(first.outgoing).toEqual([
      { kind: "to", target: "비어 있음", label: undefined },
    ]);
  });

  test("rejects empty, duplicate or reserved state ids", () => {
    expect(() => resolveStates([], [])).toThrow("must not be empty");
    expect(() => resolveStates([{ id: "a" }, { id: "a" }], [])).toThrow(
      'duplicate state id "a"'
    );
    expect(() => resolveStates([{ id: "[*]" }], [])).toThrow("reserved");
  });

  test("rejects unknown states and a start-to-end transition", () => {
    expect(() =>
      resolveStates(states, [{ from: "Follower", to: "Nope" }])
    ).toThrow('unknown state "Nope"');
    expect(() => resolveStates(states, [{ from: "[*]", to: "[*]" }])).toThrow(
      "from start straight to end"
    );
  });
});
