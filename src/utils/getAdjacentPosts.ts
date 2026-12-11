import type { CollectionEntry } from "astro:content";
import { getPostCategoryPath } from "./getPostPaths";
import { sortByReadingOrder } from "./readingOrder";

type Post = CollectionEntry<"posts">;

export type AdjacentPost = {
  id: string;
  title: string;
  filePath: string | undefined;
} | null;

export type AdjacentPosts = {
  prevPost: AdjacentPost;
  nextPost: AdjacentPost;
};

function toAdjacent(post: Post | undefined): AdjacentPost {
  if (!post) return null;
  return { id: post.id, title: post.data.title, filePath: post.filePath };
}

function groupByCategory(posts: Post[]): Post[][] {
  const groups = new Map<string, Post[]>();
  for (const post of posts) {
    const key = getPostCategoryPath(post.filePath).join("/");
    groups.set(key, [...(groups.get(key) ?? []), post]);
  }
  return [...groups.values()];
}

/**
 * Maps each post id to its previous/next post within the same category
 * (`group/sub` folder), following the reading order in `readingOrder.ts`
 * (the same order the category pages list posts in).
 * Expects already-filtered posts (see `postFilter`).
 */
export function getAdjacentPosts(posts: Post[]): Map<string, AdjacentPosts> {
  const adjacent = new Map<string, AdjacentPosts>();
  for (const categoryPosts of groupByCategory(posts)) {
    const ordered = sortByReadingOrder(categoryPosts);
    ordered.forEach((post, index) => {
      adjacent.set(post.id, {
        prevPost: toAdjacent(ordered[index - 1]),
        nextPost: toAdjacent(ordered[index + 1]),
      });
    });
  }
  return adjacent;
}
