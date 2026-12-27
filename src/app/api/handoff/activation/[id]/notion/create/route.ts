/**
 * POST /api/handoff/activation/[id]/notion/create — A4, automatic: build "<Client> — Waterline"
 * from the Client Template (every database) and save notion.* on the account, only if it has none.
 * Caller: purser (run 1). Env: NOTION_CLIENTS_DATA_SOURCE_ID (the Clients database; NOTION_CLIENT_PAGES_PARENT_ID is a fallback), NOTION_CLIENT_TEMPLATE_ID (optional).
 */
import { createClientNotion } from "@/lib/handoff/notion-create";
import { getNotionClient } from "@/lib/notion/client";
import { accountsCol, failed, fromResult, refuse } from "@/lib/handoff/route-kit";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refuse(req, ["purser"]);
  if (no) return no;
  const { id } = await params;
  try {
    return fromResult(
      await createClientNotion(await accountsCol(), getNotionClient(), id, {
        templateId: process.env.NOTION_CLIENT_TEMPLATE_ID,
        clientsDataSourceId: process.env.NOTION_CLIENTS_DATA_SOURCE_ID,
        parentId: process.env.NOTION_CLIENT_PAGES_PARENT_ID,
      })
    );
  } catch (err) {
    return failed(err);
  }
}
