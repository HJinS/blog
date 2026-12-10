import { describe, expect, test } from "vitest";
import { resolveFlow, type FlowStep } from "./flowModel";

const tokenCheck: FlowStep[] = [
  { id: "request", title: "요청 도착" },
  {
    title: "서명 검증",
    branches: [
      { label: "통과" },
      { label: "실패", result: "401", tone: "danger" },
    ],
  },
  {
    title: "다시 확인할까?",
    branches: [{ label: "아니오" }, { label: "예", goto: "request" }],
  },
  { title: "인가 단계" },
];

describe("resolveFlow", () => {
  test("numbers steps from 1 and keeps the order", () => {
    const steps = resolveFlow(tokenCheck);
    expect(steps.map(s => s.number)).toEqual([1, 2, 3, 4]);
    expect(steps.map(s => s.title)).toEqual([
      "요청 도착",
      "서명 검증",
      "다시 확인할까?",
      "인가 단계",
    ]);
  });

  test("treats a step with branches as a decision unless kind is given", () => {
    const steps = resolveFlow([
      ...tokenCheck,
      { title: "명시한 단계", kind: "step", branches: [{ label: "다음" }] },
    ]);
    expect(steps.map(s => s.kind)).toEqual([
      "step",
      "decision",
      "decision",
      "step",
      "step",
    ]);
  });

  test("puts the continuing branch label on the connector", () => {
    const [, check] = resolveFlow(tokenCheck);
    expect(check.continues).toBe(true);
    expect(check.continueLabel).toBe("통과");
  });

  test("turns other branches into exits with a result or a step number", () => {
    const [, check, again] = resolveFlow(tokenCheck);
    expect(check.exits).toEqual([
      { label: "실패", tone: "danger", result: "401" },
    ]);
    expect(again.exits).toEqual([
      {
        label: "예",
        tone: "default",
        target: { number: 1, title: "요청 도착" },
      },
    ]);
  });

  test("does not continue past the last step or when every branch leaves", () => {
    const steps = resolveFlow([
      {
        title: "결과",
        branches: [
          { label: "성공", result: "200" },
          { label: "실패", result: "500" },
        ],
      },
      { title: "도달하지 않음" },
    ]);
    expect(steps[0].continues).toBe(false);
    expect(steps[1].continues).toBe(false);
  });

  test("rejects an empty list", () => {
    expect(() => resolveFlow([])).toThrow("must not be empty");
  });

  test("rejects a jump to an unknown id", () => {
    expect(() =>
      resolveFlow([{ title: "a", branches: [{ label: "x", goto: "nope" }] }])
    ).toThrow('unknown step "nope"');
  });

  test("rejects duplicate ids", () => {
    expect(() =>
      resolveFlow([
        { id: "a", title: "1" },
        { id: "a", title: "2" },
      ])
    ).toThrow('duplicate step id "a"');
  });

  test("rejects two continuing branches", () => {
    expect(() =>
      resolveFlow([
        { title: "a", branches: [{ label: "x" }, { label: "y" }] },
        { title: "b" },
      ])
    ).toThrow("more than one branch that continues");
  });

  test("rejects a branch with both goto and result", () => {
    expect(() =>
      resolveFlow([
        {
          id: "a",
          title: "a",
          branches: [{ label: "x", goto: "a", result: "r" }],
        },
      ])
    ).toThrow("both goto and result");
  });
});
