import { describe, expect, it } from "vitest";
import { tplStr, useTranslations } from "./index";
import en from "./lang/en";

describe("useTranslations", () => {
  it("returns Korean list-page descriptions for the ko locale", () => {
    const t = useTranslations("ko");

    expect(t.pages.postsDesc).toBe(
      "지금까지 쓴 글 전체를 최근에 쓰거나 고친 순서로 모았습니다."
    );
    expect(t.pages.archivesDesc).toBe(
      "지금까지 쓴 글 전체를 연도와 월별로 정리했습니다."
    );
  });

  it("keeps untranslated ko strings identical to English", () => {
    const t = useTranslations("ko");

    expect(t.nav).toEqual(en.nav);
    expect(t.pages.postsTitle).toBe(en.pages.postsTitle);
    expect(t.pages.searchDesc).toBe(en.pages.searchDesc);
  });

  it("falls back to English for an unknown locale", () => {
    expect(useTranslations("xx")).toBe(en);
  });
});

describe("categoryDesc template", () => {
  it("puts the category name where each locale wants it", () => {
    const vars = { category: "dev / cache" };

    expect(tplStr(useTranslations("ko").pages.categoryDesc, vars)).toBe(
      "dev / cache 카테고리에 속한 글을 모았습니다."
    );
    expect(tplStr(useTranslations("en").pages.categoryDesc, vars)).toBe(
      'All the articles in the category "dev / cache".'
    );
  });
});
