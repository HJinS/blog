/**
 * Data model for <BlockDiagram>: a structure diagram stacked top to bottom.
 * Blocks are boxes, groups frame other items (a cluster, a node, a layer),
 * rows put blocks side by side and links are labelled arrows between the
 * item above and the item below. Keeping arrows between neighbours only is
 * what lets the diagram lay itself out with plain CSS.
 */

export type BlockTone = "default" | "accent" | "danger" | "muted";

export type BlockNode = Readonly<{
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

export type ResolvedBlockNode = Readonly<{
  kind: "node";
  title: string;
  tag?: string;
  detail?: string;
  lines: readonly string[];
  tone: BlockTone;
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

function resolveNode(node: BlockNode): ResolvedBlockNode {
  return {
    kind: "node",
    title: node.title,
    tag: node.tag,
    detail: node.detail,
    lines: node.lines ?? [],
    tone: node.tone ?? "default",
  };
}

function resolveGroup(group: BlockGroup): ResolvedBlockGroup {
  if (group.items.length === 0) {
    throw new Error(`BlockDiagram: group "${group.group}" has no items`);
  }
  return {
    kind: "group",
    label: group.group,
    detail: group.detail,
    tone: group.tone ?? "default",
    items: resolveList(group.items),
  };
}

function resolveCell(cell: BlockNode | BlockGroup) {
  return isGroup(cell) ? resolveGroup(cell) : resolveNode(cell);
}

function resolveItem(item: BlockItem): ResolvedBlockItem {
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
    return { kind: "row", cells: item.row.map(resolveCell) };
  }
  return resolveCell(item);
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

function resolveList(items: readonly BlockItem[]): ResolvedBlockItem[] {
  checkLinks(items);
  return items.map(resolveItem);
}

/** Tags each item with its kind and checks the structure; throws on errors. */
export function resolveBlocks(
  items: readonly BlockItem[]
): ResolvedBlockItem[] {
  if (items.length === 0) {
    throw new Error("BlockDiagram: items must not be empty");
  }
  return resolveList(items);
}
