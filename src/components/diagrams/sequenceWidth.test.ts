import { describe, expect, test } from "vitest";
import { resolveSequence } from "./sequenceModel";
import {
  BOARD_REM,
  columnMinRem,
  headTokens,
  headWords,
  isCompact,
  labelTokens,
  labelWords,
  MAX_COLUMN_REM,
  MAX_LABEL_COLUMN_REM,
  MIN_COLUMN_REM,
  textWidthEm,
} from "./sequenceWidth";

function participants(labels: readonly string[]) {
  return labels.map((label, index) => ({ id: `P${index}`, label }));
}

describe("textWidthEm", () => {
  test("counts Latin as half an em and Hangul as a full em", () => {
    expect(textWidthEm("etcd")).toBe(2);
    expect(textWidthEm("저장")).toBe(2);
    expect(textWidthEm("Pod 생성")).toBe(4);
  });
});

describe("headWords", () => {
  test("splits a name into words and each word after its hyphens", () => {
    expect(headWords("kube-apiserver")).toEqual([["kube-", "apiserver"]]);
    expect(headWords("deployment 컨트롤러")).toEqual([
      ["deployment"],
      ["컨트롤러"],
    ]);
    expect(headWords("kube-proxy와 CNI")).toEqual([
      ["kube-", "proxy와"],
      ["CNI"],
    ]);
  });

  test("keeps a leading or trailing hyphen with its word", () => {
    expect(headWords("-x")).toEqual([["-x"]]);
    expect(headWords("a-")).toEqual([["a-"]]);
  });
});

describe("labelWords", () => {
  test("splits a label into words and each word after its slashes", () => {
    expect(labelWords("POST pods/web-a/eviction")).toEqual([
      ["POST"],
      ["pods/", "web-a/", "eviction"],
    ]);
  });

  test("never splits at a hyphen, so arrows and names stay whole", () => {
    expect(labelWords("allowed 1 -> 0")).toEqual([
      ["allowed"],
      ["1"],
      ["->"],
      ["0"],
    ]);
    expect(labelWords("ReplicaSet web-HASH 생성")[1]).toEqual(["web-HASH"]);
  });

  test("returns no words for an empty label", () => {
    expect(labelWords("  ")).toEqual([]);
  });
});

describe("labelTokens", () => {
  test("puts a space between words and a <wbr> after a slash", () => {
    expect(labelTokens("POST pods/x")).toEqual([
      { piece: "POST" },
      { gap: " " },
      { piece: "pods/" },
      { gap: "wbr" },
      { piece: "x" },
    ]);
  });
});

describe("headTokens", () => {
  test("joins pieces of one word with a <wbr>, not a space", () => {
    expect(headTokens("kube-proxy, LB")).toEqual([
      { piece: "kube-" },
      { gap: "wbr" },
      { piece: "proxy," },
      { gap: " " },
      { piece: "LB" },
    ]);
  });
});

describe("isCompact", () => {
  test("is true only below the usual minimum column", () => {
    expect(isCompact(6)).toBe(true);
    expect(isCompact(MIN_COLUMN_REM)).toBe(false);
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

  test("fits the longest piece of a participant name on one line", () => {
    // "kube-apiserver" may break after the hyphen, so "deployment" (10 Latin
    // characters: 5em at 0.875rem plus padding) is the widest piece.
    const sequence = resolveSequence(
      [
        { id: "A", label: "kube-apiserver" },
        { id: "B", label: "deployment 컨트롤러" },
      ],
      [{ from: "A", to: "B", text: "ok" }]
    );
    expect(columnMinRem(sequence)).toBe(6.5);
  });

  test("fits seven participants into the text column without scrolling", () => {
    const sequence = resolveSequence(
      participants([
        "kubectl",
        "kube-apiserver",
        "etcd",
        "deployment 컨트롤러",
        "replicaset 컨트롤러",
        "kube-scheduler",
        "kubelet",
      ]),
      [
        { from: "P0", to: "P1", text: "Deployment web apply" },
        { from: "P1", to: "P1", text: "인증, 인가, 어드미션" },
        { from: "P4", to: "P1", text: "Pod 3개 생성, nodeName 비어 있음" },
        {
          from: "P6",
          to: "P6",
          text: "CRI로 컨테이너 실행, 런타임이 CNI 호출",
        },
      ]
    );
    expect(columnMinRem(sequence) * 7).toBeLessThanOrEqual(BOARD_REM);
  });

  test("lets labels widen a column only as far as the text column allows", () => {
    const long = "가".repeat(40);
    const six = resolveSequence(participants(["A", "B", "C", "D", "E", "F"]), [
      { from: "P0", to: "P1", text: long },
    ]);
    expect(columnMinRem(six) * 6).toBeLessThanOrEqual(BOARD_REM);
    expect(columnMinRem(six)).toBeLessThan(MAX_LABEL_COLUMN_REM);
  });

  test("keeps the first word and the number badge on one line", () => {
    // A long first word on a one-column arrow: 16 Latin characters at
    // 0.75rem is 6rem, plus the badge and padding.
    const sequence = resolveSequence(participants(["A", "B"]), [
      { from: "P0", to: "P1", text: "EndpointSliceSet 갱신" },
    ]);
    expect(columnMinRem(sequence)).toBe(9);
  });

  test("fits the longest unbreakable piece of a label on one line", () => {
    const sequence = resolveSequence(participants(["A", "B", "C"]), [
      { from: "P0", to: "P1", text: "1 -> 0, disruptedPodsX에 기록" },
    ]);
    // "disruptedPodsX에" (14 Latin and 1 Hangul, 8em) cannot wrap, which
    // needs more than the three-line share of the whole label.
    expect(columnMinRem(sequence)).toBe(9);
  });

  test("lets an unbreakable label piece widen past the label cap", () => {
    // "blockOwnerDeletionXYZ:" is 22 Latin characters: 8.25rem plus chrome
    // is more than the 8.5rem label cap but within 4 columns' share.
    const sequence = resolveSequence(participants(["A", "B", "C", "D"]), [
      { from: "P0", to: "P1", text: "blockOwnerDeletionXYZ: true" },
    ]);
    const column = columnMinRem(sequence);
    expect(column).toBeGreaterThan(MAX_LABEL_COLUMN_REM);
    expect(column * 4).toBeLessThanOrEqual(BOARD_REM);
  });

  test("still scrolls when a name piece cannot fit the text column", () => {
    const sequence = resolveSequence(
      participants(["A", "B", "C", "D", "E", "F", "verylongidentifier"]),
      [{ from: "P0", to: "P1", text: "ok" }]
    );
    expect(columnMinRem(sequence) * 7).toBeGreaterThan(BOARD_REM);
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
    // Four 4-letter words: 17.5em, so three lines of 4.4rem plus chrome.
    const text = Array.from({ length: 4 }, () => "가나다라").join(" ");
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
    expect(columnMinRem(one)).toBe(7.5);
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
              items: [
                {
                  from: "A",
                  to: "B",
                  text: Array.from({ length: 15 }, () => "가나다라").join(" "),
                },
              ],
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
