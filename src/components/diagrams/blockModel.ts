/**
 * Data model for <BlockDiagram>: a structure diagram stacked top to bottom.
 * Blocks are boxes, groups frame other items (a cluster, a node, a layer),
 * rows put blocks side by side and links are labelled arrows between the
 * item above and the item below. Keeping arrows between neighbours only is
 * what lets the diagram lay itself out with plain CSS. Any other edge (say,
 * from a box in one row to a box elsewhere) is a connection between two box
 * ids, listed inside both boxes instead of drawn as a line.
 */

export type BlockTone = "default" | "accent" | "danger" | "muted";

export type BlockNode = Readonly<{
  /** Needed only when a connection points at this box. */
  id?: string;
  title: string;
  /** Small badge next to the title, e.g. "Leader". */
  tag?: string;
  detail?: string;
  /** Short bullet lines under the title. */
  lines?: readonly string[];
  tone?: BlockTone;
}>;

export type BlockGroup = Readonly<{
  group: string;
  detail?: string;
  tone?: BlockTone;
  items: readonly BlockItem[];
}>;

export type BlockRow = Readonly<{ row: readonly (BlockNode | BlockGroup)[] }>;

export type BlockLink = Readonly<{
  link: string;
  detail?: string;
  dashed?: boolean;
  /** Arrow head direction; "down" points at the item below. */
  direction?: "down" | "up" | "both";
}>;

export type BlockItem = BlockNode | BlockGroup | BlockRow | BlockLink;

export type BlockConnection = Readonly<{
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
}>;

export type ResolvedConnection = Readonly<{
  /** "out" in the box the connection starts from, "in" in its target. */
  direction: "out" | "in";
  /** Title of the box at the other end. */
  other: string;
  label?: string;
  dashed: boolean;
}>;

export type ResolvedBlockNode = Readonly<{
  kind: "node";
  id?: string;
  title: string;
  tag?: string;
  detail?: string;
  lines: readonly string[];
  tone: BlockTone;
  connections: readonly ResolvedConnection[];
}>;

export type ResolvedBlockGroup = Readonly<{
  kind: "group";
  label: string;
  detail?: string;
  tone: BlockTone;
  items: readonly ResolvedBlockItem[];
}>;

export type ResolvedBlockRow = Readonly<{
  kind: "row";
  cells: readonly (ResolvedBlockNode | ResolvedBlockGroup)[];
}>;

export type ResolvedBlockLink = Readonly<{
  kind: "link";
  label: string;
  detail?: string;
  dashed: boolean;
  direction: "down" | "up" | "both";
}>;

export type ResolvedBlockItem =
  | ResolvedBlockNode
  | ResolvedBlockGroup
  | ResolvedBlockRow
  | ResolvedBlockLink;

function isLink(item: BlockItem): item is BlockLink {
  return "link" in item;
}

function isGroup(item: BlockItem): item is BlockGroup {
  return "group" in item;
}

function isRow(item: BlockItem): item is BlockRow {
  return "row" in item;
}

type ConnectionsById = ReadonlyMap<string, readonly ResolvedConnection[]>;

function resolveNode(
  node: BlockNode,
  connections: ConnectionsById
): ResolvedBlockNode {
  return {
    kind: "node",
    id: node.id,
    title: node.title,
    tag: node.tag,
    detail: node.detail,
    lines: node.lines ?? [],
    tone: node.tone ?? "default",
    connections: node.id === undefined ? [] : (connections.get(node.id) ?? []),
  };
}

function resolveGroup(
  group: BlockGroup,
  connections: ConnectionsById
): ResolvedBlockGroup {
  if (group.items.length === 0) {
    throw new Error(`BlockDiagram: group "${group.group}" has no items`);
  }
  return {
    kind: "group",
    label: group.group,
    detail: group.detail,
    tone: group.tone ?? "default",
    items: resolveList(group.items, connections),
  };
}

function resolveCell(
  cell: BlockNode | BlockGroup,
  connections: ConnectionsById
) {
  return isGroup(cell)
    ? resolveGroup(cell, connections)
    : resolveNode(cell, connections);
}

function resolveItem(
  item: BlockItem,
  connections: ConnectionsById
): ResolvedBlockItem {
  if (isLink(item)) {
    return {
      kind: "link",
      label: item.link,
      detail: item.detail,
      dashed: item.dashed ?? false,
      direction: item.direction ?? "down",
    };
  }
  if (isRow(item)) {
    if (item.row.length === 0)
      throw new Error("BlockDiagram: row has no cells");
    return {
      kind: "row",
      cells: item.row.map(cell => resolveCell(cell, connections)),
    };
  }
  return resolveCell(item, connections);
}

/** Every box in the tree, depth first. */
function nodesOf(items: readonly BlockItem[]): BlockNode[] {
  return items.flatMap(item => {
    if (isLink(item)) return [];
    if (isRow(item)) return nodesOf(item.row);
    if (isGroup(item)) return nodesOf(item.items);
    return [item];
  });
}

function titlesById(items: readonly BlockItem[]): Map<string, string> {
  const titles = new Map<string, string>();
  nodesOf(items).forEach(node => {
    if (node.id === undefined) return;
    if (titles.has(node.id)) {
      throw new Error(`BlockDiagram: duplicate block id "${node.id}"`);
    }
    titles.set(node.id, node.title);
  });
  return titles;
}

function titleOf(
  titles: ReadonlyMap<string, string>,
  id: string,
  end: "from" | "to"
): string {
  const title = titles.get(id);
  if (title === undefined) {
    throw new Error(`BlockDiagram: connection ${end} unknown block "${id}"`);
  }
  return title;
}

/** Each box id with its connections, outgoing ones first. */
function indexConnections(
  items: readonly BlockItem[],
  connections: readonly BlockConnection[]
): ConnectionsById {
  const titles = titlesById(items);
  const resolved = connections.map(connection => {
    const from = titleOf(titles, connection.from, "from");
    const to = titleOf(titles, connection.to, "to");
    if (connection.from === connection.to) {
      throw new Error(
        `BlockDiagram: connection from "${connection.from}" to itself`
      );
    }
    const shared = {
      label: connection.label,
      dashed: connection.dashed ?? false,
    };
    return {
      from: connection.from,
      to: connection.to,
      out: { direction: "out", other: to, ...shared } as const,
      in: { direction: "in", other: from, ...shared } as const,
    };
  });
  return new Map(
    [...titles.keys()].map(id => [
      id,
      [
        ...resolved.filter(c => c.from === id).map(c => c.out),
        ...resolved.filter(c => c.to === id).map(c => c.in),
      ],
    ])
  );
}

function checkLinks(items: readonly BlockItem[]): void {
  items.forEach((item, index) => {
    if (!isLink(item)) return;
    const before = items[index - 1];
    const after = items[index + 1];
    const between =
      before !== undefined &&
      after !== undefined &&
      !isLink(before) &&
      !isLink(after);
    if (!between) {
      throw new Error(
        `BlockDiagram: link "${item.link}" must sit between two blocks`
      );
    }
  });
}

function resolveList(
  items: readonly BlockItem[],
  connections: ConnectionsById
): ResolvedBlockItem[] {
  checkLinks(items);
  return items.map(item => resolveItem(item, connections));
}

/**
 * Tags each item with its kind, checks the structure and puts each
 * connection into the boxes at both ends; throws on errors.
 */
export function resolveBlocks(
  items: readonly BlockItem[],
  connections: readonly BlockConnection[] = []
): ResolvedBlockItem[] {
  if (items.length === 0) {
    throw new Error("BlockDiagram: items must not be empty");
  }
  return resolveList(items, indexConnections(items, connections));
}
