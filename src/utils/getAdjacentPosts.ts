import type { CollectionEntry } from "astro:content";
import { getPostCategoryPath } from "./getPostPaths";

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

/**
 * Reading order inside one category:
 * 1. `order` from frontmatter, ascending (posts without it come after)
 * 2. `pubDatetime`, ascending
 * 3. `id`, to keep posts with identical timestamps stable
 *
 * `modDatetime` is deliberately ignored so editing a post never moves it.
 */
function compareReadingOrder(a: Post, b: Post): number {
  const orderA = a.data.order ?? Number.POSITIVE_INFINITY;
  const orderB = b.data.order ?? Number.POSITIVE_INFINITY;
  if (orderA !== orderB) return orderA < orderB ? -1 : 1;

  const timeA = new Date(a.data.pubDatetime).getTime();
  const timeB = new Date(b.data.pubDatetime).getTime();
  if (timeA !== timeB) return timeA - timeB;

  return a.id.localeCompare(b.id);
}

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
 * (`group/sub` folder), following the reading order above.
 * Expects already-filtered posts (see `postFilter`).
 */
export function getAdjacentPosts(posts: Post[]): Map<string, AdjacentPosts> {
  const adjacent = new Map<string, AdjacentPosts>();
  for (const categoryPosts of groupByCategory(posts)) {
    const ordered = [...categoryPosts].sort(compareReadingOrder);
    ordered.forEach((post, index) => {
      adjacent.set(post.id, {
        prevPost: toAdjacent(ordered[index - 1]),
        nextPost: toAdjacent(ordered[index + 1]),
      });
    });
  }
  return adjacent;
}
