import { describe, expect, test } from "vitest";
import { resolveBlocks, type BlockItem } from "./blockModel";

const kafka: BlockItem[] = [
  { title: "Producer", detail: "메시지 전송" },
  { link: "ProduceRequest", detail: "Leader로" },
  {
    group: "Kafka 클러스터",
    items: [
      {
        row: [
          {
            group: "Broker 0",
            items: [
              { title: "Partition 0", tag: "Leader", tone: "accent" },
              { title: "Partition 1", tag: "Follower", tone: "muted" },
            ],
          },
          { group: "Broker 1", items: [{ title: "Partition 1" }] },
        ],
      },
      { link: "Metadata", dashed: true, direction: "up" },
      { title: "Controller", lines: ["Leader 선출"] },
    ],
  },
];

describe("resolveBlocks", () => {
  test("tags every item with its kind and fills defaults", () => {
    const [producer, link, cluster] = resolveBlocks(kafka);
    expect(producer).toEqual({
      kind: "node",
      title: "Producer",
      detail: "메시지 전송",
      lines: [],
      tone: "default",
    });
    expect(link).toEqual({
      kind: "link",
      label: "ProduceRequest",
      detail: "Leader로",
      dashed: false,
      direction: "down",
    });
    expect(cluster).toMatchObject({ kind: "group", label: "Kafka 클러스터" });
  });

  test("resolves rows of groups and nested items", () => {
    const [, , cluster] = resolveBlocks(kafka);
    if (cluster.kind !== "group") throw new Error("expected a group");
    const [row, metadata, controller] = cluster.items;
    if (row.kind !== "row") throw new Error("expected a row");
    expect(row.cells.map(cell => cell.kind)).toEqual(["group", "group"]);
    const [broker0] = row.cells;
    if (broker0.kind !== "group") throw new Error("expected a group");
    expect(broker0.items).toEqual([
      {
        kind: "node",
        title: "Partition 0",
        tag: "Leader",
        lines: [],
        tone: "accent",
      },
      {
        kind: "node",
        title: "Partition 1",
        tag: "Follower",
        lines: [],
        tone: "muted",
      },
    ]);
    expect(metadata).toMatchObject({ dashed: true, direction: "up" });
    expect(controller).toMatchObject({ lines: ["Leader 선출"] });
  });

  test("rejects empty lists, groups and rows", () => {
    expect(() => resolveBlocks([])).toThrow("items must not be empty");
    expect(() => resolveBlocks([{ group: "빈 묶음", items: [] }])).toThrow(
      'group "빈 묶음" has no items'
    );
    expect(() => resolveBlocks([{ row: [] }])).toThrow("row has no cells");
  });

  test("rejects a link that does not sit between two blocks", () => {
    expect(() => resolveBlocks([{ link: "a" }, { title: "b" }])).toThrow(
      'link "a" must sit between two blocks'
    );
    expect(() => resolveBlocks([{ title: "a" }, { link: "b" }])).toThrow(
      'link "b" must sit between two blocks'
    );
    expect(() =>
      resolveBlocks([
        { title: "a" },
        { link: "b" },
        { link: "c" },
        { title: "d" },
      ])
    ).toThrow('link "b" must sit between two blocks');
  });
});
