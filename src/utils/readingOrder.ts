/**
 * Reading order of posts inside a category, shared by the prev/next post
 * navigation and the category pages so both always list posts the same way.
 *
 * Kept free of `astro:*` imports so it stays a plain, unit-testable module.
 */

/** The fields reading order depends on (a subset of a posts collection entry). */
export type ReadingOrderPost = {
  id: string;
  data: { order?: number; pubDatetime: Date };
};

/**
 * Reading order inside one category:
 * 1. `order` from frontmatter, ascending (posts without it come after)
 * 2. `pubDatetime`, ascending (the earlier written post first)
 * 3. `id`, to keep posts with identical timestamps stable
 *
 * `modDatetime` is deliberately ignored so editing a post never moves it.
 */
export function compareReadingOrder(
  a: ReadingOrderPost,
  b: ReadingOrderPost
): number {
  const orderA = a.data.order ?? Number.POSITIVE_INFINITY;
  const orderB = b.data.order ?? Number.POSITIVE_INFINITY;
  if (orderA !== orderB) return orderA < orderB ? -1 : 1;

  const timeA = new Date(a.data.pubDatetime).getTime();
  const timeB = new Date(b.data.pubDatetime).getTime();
  if (timeA !== timeB) return timeA - timeB;

  return a.id.localeCompare(b.id);
}

/** Returns a new array of the posts of one category in reading order. */
export function sortByReadingOrder<T extends ReadingOrderPost>(
  posts: readonly T[]
): T[] {
  return [...posts].sort(compareReadingOrder);
}

/**
 * Returns a new array of the posts of one group (`/categories/<group>/`):
 * sub-categories in `subOrder` (the order the category list and sidebar show),
 * each in reading order. Posts placed directly in the group (no sub) come
 * first; subs missing from `subOrder` come last.
 */
export function sortByGroupReadingOrder<T extends ReadingOrderPost>(
  posts: readonly T[],
  subOrder: readonly string[],
  subOf: (post: T) => string | undefined
): T[] {
  const rankOf = (post: T): number => {
    const sub = subOf(post);
    if (sub === undefined) return -1;
    const index = subOrder.indexOf(sub);
    return index === -1 ? subOrder.length : index;
  };

  return [...posts].sort((a, b) => {
    const rankA = rankOf(a);
    const rankB = rankOf(b);
    if (rankA !== rankB) return rankA - rankB;
    // Two unknown subs share a rank; keep each one's posts together.
    const subCompare = (subOf(a) ?? "").localeCompare(subOf(b) ?? "");
    return subCompare !== 0 ? subCompare : compareReadingOrder(a, b);
  });
}
