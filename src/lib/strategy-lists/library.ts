/**
 * The library items a question can point to: the account's posted posts in
 * Notion. The chatbot app fills its own library from the same Notion database
 * and keeps the same ids, so an id means the same post in both apps.
 *
 * Guides, listings and blog posts live only in the chatbot app's library, and so
 * does its `gated` mark. Nothing here says a post is behind an email, so none is.
 *
 * A failed Notion read throws: an empty library would read as "no content yet".
 */
import { getPosts } from "@/lib/notion";
import type { LibraryItem } from "./types";

export async function getLibrary(account: {
  notion?: { postsDataSourceId?: string; topicsDataSourceId?: string };
}): Promise<LibraryItem[]> {
  const postsDataSourceId = account.notion?.postsDataSourceId;
  if (!postsDataSourceId) return [];
  const posts = await getPosts(
    { postsDataSourceId, topicsDataSourceId: account.notion?.topicsDataSourceId || "" },
    { status: "Posted" }
  );
  return posts.map((p) => ({ id: p.id, title: p.title, gated: false }));
}
