import { describe, expect, test } from "vitest";
import { resolveSequence } from "./sequenceModel";
import {
  columnMinRem,
  MAX_COLUMN_REM,
  MAX_LABEL_COLUMN_REM,
  MIN_COLUMN_REM,
  textWidthEm,
} from "./sequenceWidth";

describe("textWidthEm", () => {
  test("counts Latin as half an em and Hangul as a full em", () => {
    expect(textWidthEm("etcd")).toBe(2);
    expect(textWidthEm("저장")).toBe(2);
    expect(textWidthEm("Pod 생성")).toBe(4);
  });
});

describe("columnMinRem", () => {
  test("keeps the old minimum for short labels", () => {
    const sequence = resolveSequence(
      [
        { id: "A", label: "A" },
        { id: "B", label: "B" },
      ],
      [{ from: "A", to: "B", text: "ok" }]
    );
    expect(columnMinRem(sequence)).toBe(MIN_COLUMN_REM);
  });

  test("fits the longest word of a participant name on one line", () => {
    // "kube-apiserver" is 14 Latin characters: 7em at 0.875rem plus padding.
    const sequence = resolveSequence(
      [
        { id: "A", label: "kube-apiserver" },
        { id: "B", label: "deployment 컨트롤러" },
      ],
      [{ from: "A", to: "B", text: "ok" }]
    );
    expect(columnMinRem(sequence)).toBe(7.75);
  });

  test("widens columns so a self message fits in three lines", () => {
    const sequence = resolveSequence(
      [
        { id: "A", label: "A" },
        { id: "K", label: "kubelet" },
      ],
      [{ from: "K", to: "K", text: "CRI로 컨테이너 실행, 런타임이 CNI 호출" }]
    );
    expect(columnMinRem(sequence)).toBe(7.25);
  });

  test("shares a long message label across the columns it spans", () => {
    const text = "가".repeat(20);
    const one = resolveSequence(
      [
        { id: "A", label: "A" },
        { id: "B", label: "B" },
      ],
      [{ from: "A", to: "B", text }]
    );
    const three = resolveSequence(
      [
        { id: "A", label: "A" },
        { id: "B", label: "B" },
        { id: "C", label: "C" },
        { id: "D", label: "D" },
      ],
      [{ from: "A", to: "D", text }]
    );
    expect(columnMinRem(one)).toBe(8);
    expect(columnMinRem(three)).toBe(MIN_COLUMN_REM);
  });

  test("looks inside frames and caps very long labels", () => {
    const sequence = resolveSequence(
      [
        { id: "A", label: "A" },
        { id: "B", label: "B" },
      ],
      [
        {
          frame: "alt",
          sections: [
            {
              label: "성공",
              items: [{ from: "A", to: "B", text: "가".repeat(60) }],
            },
          ],
        },
      ]
    );
    expect(columnMinRem(sequence)).toBe(MAX_LABEL_COLUMN_REM);
  });

  test("caps a very long participant name at the column maximum", () => {
    const sequence = resolveSequence(
      [
        { id: "A", label: "a".repeat(40) },
        { id: "B", label: "B" },
      ],
      [{ from: "A", to: "B", text: "ok" }]
    );
    expect(columnMinRem(sequence)).toBe(MAX_COLUMN_REM);
  });
});
