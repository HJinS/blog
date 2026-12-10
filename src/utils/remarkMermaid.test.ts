import { describe, expect, test } from "vitest";
import type { Root } from "mdast";
import { remarkMermaid } from "./remarkMermaid";

function code(lang: string, value: string) {
  return { type: "code" as const, lang, value };
}

describe("remarkMermaid", () => {
  test("replaces a top-level mermaid block with a pending placeholder", () => {
    const tree: Root = {
      type: "root",
      children: [code("mermaid", "flowchart TD\n  A --> B")],
    };
    remarkMermaid()(tree);
    const [node] = tree.children;
    expect(node.data?.hName).toBe("div");
    expect(node.data?.hProperties).toMatchObject({
      className: ["mermaid-diagram", "not-prose"],
      dataState: "pending",
      dataPagefindIgnore: true,
    });
    expect(node.data?.hChildren).toEqual([
      {
        type: "element",
        tagName: "div",
        properties: { className: ["mermaid-source"] },
        children: [{ type: "text", value: "flowchart TD\n  A --> B" }],
      },
    ]);
  });

  test("keeps HTML-like label text as plain text", () => {
    const source = 'flowchart LR\n  A["a<br/>b & c"]';
    const tree: Root = { type: "root", children: [code("mermaid", source)] };
    remarkMermaid()(tree);
    const [source_] = tree.children[0].data?.hChildren ?? [];
    expect(source_).toMatchObject({
      children: [{ type: "text", value: source }],
    });
  });

  test("replaces blocks nested in a list item", () => {
    const tree: Root = {
      type: "root",
      children: [
        {
          type: "list",
          children: [
            { type: "listItem", children: [code("mermaid", "graph TD")] },
          ],
        },
      ],
    };
    remarkMermaid()(tree);
    const list = tree.children[0];
    const item = list.type === "list" ? list.children[0] : undefined;
    expect(item?.children[0].data?.hName).toBe("div");
  });

  test("leaves other code blocks alone", () => {
    const block = code("ts", "const a = 1;");
    const tree: Root = { type: "root", children: [block] };
    remarkMermaid()(tree);
    expect(tree.children[0]).toBe(block);
  });
});
