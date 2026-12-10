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
      connections: [],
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
        connections: [],
      },
      {
        kind: "node",
        title: "Partition 1",
        tag: "Follower",
        lines: [],
        tone: "muted",
        connections: [],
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

describe("resolveBlocks with connections", () => {
  const control: BlockItem[] = [
    {
      row: [
        { id: "kubectl", title: "kubectl" },
        { id: "kubelet", title: "kubelet" },
      ],
    },
    { link: "API 호출" },
    { group: "컨트롤 플레인", items: [{ id: "api", title: "kube-apiserver" }] },
  ];

  test("lists a connection on both ends, outgoing first", () => {
    const [row, , plane] = resolveBlocks(control, [
      { from: "api", to: "kubelet", label: "logs, exec", dashed: true },
      { from: "kubectl", to: "api" },
    ]);
    if (row.kind !== "row" || plane.kind !== "group") {
      throw new Error("expected a row and a group");
    }
    const [kubectl, kubelet] = row.cells;
    const [api] = plane.items;
    expect(kubelet).toMatchObject({
      id: "kubelet",
      connections: [
        {
          direction: "in",
          other: "kube-apiserver",
          label: "logs, exec",
          dashed: true,
        },
      ],
    });
    expect(kubectl).toMatchObject({
      connections: [
        { direction: "out", other: "kube-apiserver", dashed: false },
      ],
    });
    expect(api).toMatchObject({
      connections: [
        {
          direction: "out",
          other: "kubelet",
          label: "logs, exec",
          dashed: true,
        },
        { direction: "in", other: "kubectl", dashed: false },
      ],
    });
  });

  test("gives nodes without connections an empty list", () => {
    const [node] = resolveBlocks([{ title: "etcd" }]);
    expect(node).toMatchObject({ connections: [] });
  });

  test("rejects duplicate ids", () => {
    expect(() =>
      resolveBlocks([
        {
          row: [
            { id: "a", title: "1" },
            { id: "a", title: "2" },
          ],
        },
      ])
    ).toThrow('duplicate block id "a"');
  });

  test("rejects a connection to an unknown id or to itself", () => {
    expect(() => resolveBlocks(control, [{ from: "api", to: "etcd" }])).toThrow(
      'connection to unknown block "etcd"'
    );
    expect(() => resolveBlocks(control, [{ from: "nope", to: "api" }])).toThrow(
      'connection from unknown block "nope"'
    );
    expect(() => resolveBlocks(control, [{ from: "api", to: "api" }])).toThrow(
      'connection from "api" to itself'
    );
  });
});
