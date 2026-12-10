import { describe, expect, test } from "vitest";
import {
  resolveFlow,
  type FlowItem,
  type FlowStep,
  type ResolvedStep,
} from "./flowModel";

/** Steps only, for tests of flows without splits. */
function stepsOf(items: readonly FlowItem[]): ResolvedStep[] {
  return resolveFlow(items).filter(
    (item): item is ResolvedStep => item.kind !== "split"
  );
}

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
    const steps = stepsOf(tokenCheck);
    expect(steps.map(s => s.number)).toEqual([1, 2, 3, 4]);
    expect(steps.map(s => s.title)).toEqual([
      "요청 도착",
      "서명 검증",
      "다시 확인할까?",
      "인가 단계",
    ]);
  });

  test("treats a step with two or more branches as a decision", () => {
    const steps = stepsOf([
      ...tokenCheck,
      { title: "명시한 판단", kind: "decision" },
      { title: "선에 라벨만", branches: [{ label: "다음" }] },
      { title: "되돌아감", branches: [{ label: "다시", goto: "request" }] },
    ]);
    expect(steps.map(s => s.kind)).toEqual([
      "step",
      "decision",
      "decision",
      "step",
      "decision",
      "step",
      "step",
    ]);
  });

  test("puts the continuing branch label on the connector", () => {
    const [, check] = stepsOf(tokenCheck);
    expect(check.continues).toBe(true);
    expect(check.continueLabel).toBe("통과");
  });

  test("turns other branches into exits with a result or a step number", () => {
    const [, check, again] = stepsOf(tokenCheck);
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
    const steps = stepsOf([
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

describe("resolveFlow with splits and inputs", () => {
  const cow: FlowItem[] = [
    { title: "쓰기 시도" },
    { title: "참조 카운트가 1인가", kind: "decision" },
    {
      split: [
        { label: "예", steps: [{ title: "쓰기 권한만 복구" }] },
        {
          label: "아니오",
          tone: "accent",
          steps: [
            { title: "새 페이지 할당" },
            { title: "PTE 교체", via: "복사 후", tone: "accent" },
          ],
        },
      ],
    },
    { title: "쓰기 명령 재실행" },
  ];

  test("numbers steps only and resolves lanes in order", () => {
    const items = resolveFlow(cow);
    expect(items.map(item => item.kind)).toEqual([
      "step",
      "decision",
      "split",
      "step",
    ]);
    expect(
      items.map(item => (item.kind === "split" ? null : item.number))
    ).toEqual([1, 2, null, 3]);
    const split = items[2];
    if (split.kind !== "split") throw new Error("expected a split");
    expect(split.lanes).toEqual([
      {
        label: "예",
        tone: "default",
        steps: [{ title: "쓰기 권한만 복구", tone: "default" }],
      },
      {
        label: "아니오",
        tone: "accent",
        steps: [
          { title: "새 페이지 할당", tone: "default" },
          { title: "PTE 교체", via: "복사 후", tone: "accent" },
        ],
      },
    ]);
  });

  test("joins the lanes when a step follows the split", () => {
    const items = resolveFlow(cow);
    expect(items[1]).toMatchObject({ continues: true });
    expect(items[2]).toMatchObject({ incoming: true, merges: true });
  });

  test("lets lanes end on their own when the split is last or first", () => {
    const [split] = resolveFlow([
      {
        split: [{ steps: [{ title: "해시" }] }, { steps: [{ title: "MAC" }] }],
      },
    ]);
    expect(split).toMatchObject({ incoming: false, merges: false });
  });

  test("starts a split without a line when the step before ends", () => {
    const items = resolveFlow([
      { title: "끝", branches: [{ label: "x", result: "r" }] },
      { split: [{ steps: [{ title: "a" }] }, { steps: [{ title: "b" }] }] },
    ]);
    expect(items[1]).toMatchObject({ incoming: false });
  });

  test("keeps side inputs of a step", () => {
    const [step, plain] = resolveFlow([
      { title: "안쪽 해시", inputs: ["K′ ⊕ ipad", "메시지 m"] },
      { title: "tag" },
    ]);
    expect(step).toMatchObject({ inputs: ["K′ ⊕ ipad", "메시지 m"] });
    expect(plain).toMatchObject({ inputs: [] });
  });

  test("rejects a split with fewer than two lanes or an empty lane", () => {
    expect(() =>
      resolveFlow([{ split: [{ steps: [{ title: "a" }] }] }])
    ).toThrow("at least two lanes");
    expect(() =>
      resolveFlow([{ split: [{ steps: [{ title: "a" }] }, { steps: [] }] }])
    ).toThrow("lane 2 has no steps");
  });

  test("rejects two splits in a row", () => {
    const split: FlowItem = {
      split: [{ steps: [{ title: "a" }] }, { steps: [{ title: "b" }] }],
    };
    expect(() => resolveFlow([split, split])).toThrow("two splits in a row");
  });
});

describe("resolveFlow with outputs, ends and unlabelled branches", () => {
  test("keeps side outputs of a step, empty by default", () => {
    const [mutating, plain] = resolveFlow([
      { title: "mutating 단계", outputs: ["mutating webhook과 정책"] },
      { title: "스키마 검증" },
    ]);
    expect(mutating).toMatchObject({ outputs: ["mutating webhook과 정책"] });
    expect(plain).toMatchObject({ outputs: [] });
  });

  test("stops the line after a step marked as an end", () => {
    const steps = stepsOf([
      {
        title: "Ready인가",
        branches: [{ label: "예" }, { label: "아니오", goto: "late" }],
      },
      { title: "Progressing 시간 갱신", end: true },
      { id: "late", title: "기한이 지났는가" },
    ]);
    expect(steps[1]).toMatchObject({ continues: false, ends: true });
    expect(steps[0]).toMatchObject({ ends: false });
    expect(steps[2]).toMatchObject({ continues: false, ends: false });
  });

  test("does not mark the last step as an end", () => {
    const [only] = stepsOf([{ title: "끝", end: true }]);
    expect(only).toMatchObject({ continues: false, ends: false });
  });

  test("rejects an end step with a branch that continues", () => {
    expect(() =>
      resolveFlow([
        { title: "a", end: true, branches: [{ label: "다음" }] },
        { title: "b" },
      ])
    ).toThrow('step "a" ends but has a branch that continues');
  });

  test("allows branches without a label", () => {
    const steps = stepsOf([
      { id: "watch", title: "watch" },
      {
        title: "인증",
        kind: "step",
        branches: [{}, { label: "실패", result: "401", tone: "danger" }],
      },
      { title: "상태 갱신", branches: [{ goto: "watch" }] },
    ]);
    expect(steps[1]).toMatchObject({
      kind: "step",
      continues: true,
      continueLabel: undefined,
    });
    expect(steps[2].exits).toEqual([
      { tone: "default", target: { number: 1, title: "watch" } },
    ]);
  });
});
