import type { UIStrings } from "../types";
import en from "./en";

/**
 * Korean UI strings. Only the list-page descriptions are translated so far;
 * every other key falls back to the English text until it is translated.
 */
export default {
  ...en,
  pages: {
    ...en.pages,
    categoryDesc: "{{category}} 카테고리에 속한 글을 모았습니다.",
    postsDesc: "지금까지 쓴 글 전체를 최근에 쓰거나 고친 순서로 모았습니다.",
    archivesDesc: "지금까지 쓴 글 전체를 연도와 월별로 정리했습니다.",
  },
} satisfies UIStrings;
