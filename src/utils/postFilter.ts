import type { CollectionEntry } from "astro:content";
import config from "@/config";

/**
 * Determines whether a post is eligible to be listed/rendered.
 *
 * - In production, excludes drafts, and excludes scheduled posts until
 *   `pubDatetime` minus the configured margin
 * - In dev, shows every post, drafts and scheduled ones included, so drafts
 *   can be previewed locally (`pnpm dev`) before publishing
 */
export function postFilter({ data }: CollectionEntry<"posts">) {
  if (import.meta.env.DEV) return true;
  const isPublishTimePassed =
    Date.now() >
    new Date(data.pubDatetime).getTime() - config.posts.scheduledPostMargin;
  return !data.draft && isPublishTimePassed;
}
