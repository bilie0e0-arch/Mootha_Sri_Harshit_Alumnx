/**
 * Main page route (/). Redirects signed-in admins straight to /analytics on the
 * server unless they intentionally opened chat via /?view=chat.
 */

import { redirect } from "next/navigation";
import { ChatWorkspace } from "@/components/chat/ChatWorkspace";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const viewMode = typeof params.view === "string" ? params.view : null;
  const user = await getSessionUser();

  if (user?.role === "admin" && viewMode !== "chat") {
    redirect("/analytics");
  }

  return <ChatWorkspace />;
}
