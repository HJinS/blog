import { visit, SKIP } from "unist-util-visit";
import type { Code, Paragraph, Root } from "mdast";

/** Class of the wrapper `src/scripts/mermaid.ts` looks for. */
export const MERMAID_BLOCK_CLASS = "mermaid-diagram";
export const MERMAID_SOURCE_CLASS = "mermaid-source";

/**
 * Replaces a ```mermaid code block with a placeholder that the client script
 * renders into an SVG:
 *
 *   <div class="mermaid-diagram not-prose" data-state="pending" data-pagefind-ignore>
 *     <div class="mermaid-source">flowchart TD ...</div>
 *   </div>
 *
 * The source stays a text node, so `<`, `&` and `<br/>` in labels reach
 * mermaid unchanged and nothing in it is parsed as HTML.
 */
export function mermaidBlock(source: string): Paragraph {
  return {
    type: "paragraph",
    children: [],
    data: {
      hName: "div",
      hProperties: {
        className: [MERMAID_BLOCK_CLASS, "not-prose"],
        dataState: "pending",
        dataPagefindIgnore: true,
      },
      hChildren: [
        {
          type: "element",
          tagName: "div",
          properties: { className: [MERMAID_SOURCE_CLASS] },
          children: [{ type: "text", value: source }],
        },
      ],
    },
  };
}

export function remarkMermaid() {
  return (tree: Root) => {
    visit(tree, "code", (node: Code, index, parent) => {
      if (node.lang !== "mermaid" || !parent || index === undefined) return;
      // Code blocks can sit inside lists or blockquotes, so replace the node
      // in its own parent rather than in the root.
      parent.children.splice(index, 1, mermaidBlock(node.value));
      return SKIP;
    });
  };
}
