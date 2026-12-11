import { describe, expect, it } from "vitest";
import {
  compareReadingOrder,
  sortByGroupReadingOrder,
  sortByReadingOrder,
} from "./readingOrder";

type TestPost = {
  id: string;
  sub?: string;
  data: { order?: number; pubDatetime: Date };
};

const post = (
  id: string,
  pubDate: string,
  order?: number,
  sub?: string
): TestPost => ({ id, sub, data: { order, pubDatetime: new Date(pubDate) } });

const ids = (posts: readonly TestPost[]) => posts.map(p => p.id);

describe("compareReadingOrder", () => {
  it("puts a lower order first regardless of publish date", () => {
    const first = post("a", "2026-12-01", 1);
    const second = post("b", "2026-01-01", 2);

    expect(compareReadingOrder(first, second)).toBeLessThan(0);
    expect(compareReadingOrder(second, first)).toBeGreaterThan(0);
  });

  it("puts posts with an order before posts without one", () => {
    const ordered = post("a", "2026-12-01", 99);
    const unordered = post("b", "2020-01-01");

    expect(compareReadingOrder(ordered, unordered)).toBeLessThan(0);
  });

  it("falls back to the earlier publish date when order is equal or missing", () => {
    expect(
      compareReadingOrder(post("a", "2026-02-01"), post("b", "2026-01-01"))
    ).toBeGreaterThan(0);
    expect(
      compareReadingOrder(
        post("a", "2026-02-01", 3),
        post("b", "2026-01-01", 3)
      )
    ).toBeGreaterThan(0);
  });

  it("breaks a full tie by id", () => {
    expect(
      compareReadingOrder(post("b", "2026-01-01"), post("a", "2026-01-01"))
    ).toBeGreaterThan(0);
    expect(
      compareReadingOrder(post("a", "2026-01-01"), post("a", "2026-01-01"))
    ).toBe(0);
  });
});

describe("sortByReadingOrder", () => {
  it("orders by order ascending, then unordered posts by publish date", () => {
    // Arrange
    const posts = [
      post("late-unordered", "2026-03-01"),
      post("third", "2026-01-01", 3),
      post("early-unordered", "2026-02-01"),
      post("first", "2026-12-01", 1),
      post("second", "2025-01-01", 2),
    ];

    // Act
    const sorted = sortByReadingOrder(posts);

    // Assert
    expect(ids(sorted)).toEqual([
      "first",
      "second",
      "third",
      "early-unordered",
      "late-unordered",
    ]);
  });

  it("does not mutate the input array", () => {
    const posts = [post("b", "2026-01-01", 2), post("a", "2026-01-01", 1)];

    sortByReadingOrder(posts);

    expect(ids(posts)).toEqual(["b", "a"]);
  });
});

describe("sortByGroupReadingOrder", () => {
  const subOf = (p: TestPost) => p.sub;

  it("orders by sub-category order first, then reading order inside each", () => {
    // Arrange
    const posts = [
      post("os-2", "2026-01-01", 2, "os"),
      post("db-1", "2026-12-01", 1, "database"),
      post("os-1", "2026-12-01", 1, "os"),
      post("db-2", "2026-01-01", 2, "database"),
      post("algo-1", "2026-06-01", 1, "algorithm"),
    ];

    // Act
    const sorted = sortByGroupReadingOrder(
      posts,
      ["algorithm", "database", "os"],
      subOf
    );

    // Assert
    expect(ids(sorted)).toEqual(["algo-1", "db-1", "db-2", "os-1", "os-2"]);
  });

  it("lists posts placed directly in the group before any sub-category", () => {
    const posts = [
      post("in-sub", "2026-01-01", 1, "os"),
      post("group-level", "2026-12-01"),
    ];

    const sorted = sortByGroupReadingOrder(posts, ["os"], subOf);

    expect(ids(sorted)).toEqual(["group-level", "in-sub"]);
  });

  it("puts sub-categories missing from the given order last", () => {
    const posts = [
      post("unknown", "2026-01-01", 1, "zzz"),
      post("known", "2026-12-01", 5, "os"),
    ];

    const sorted = sortByGroupReadingOrder(posts, ["os"], subOf);

    expect(ids(sorted)).toEqual(["known", "unknown"]);
  });

  it("does not mutate the input array", () => {
    const posts = [
      post("b", "2026-01-01", 1, "os"),
      post("a", "2026-01-01", 1, "algorithm"),
    ];

    sortByGroupReadingOrder(posts, ["algorithm", "os"], subOf);

    expect(ids(posts)).toEqual(["b", "a"]);
  });
});
