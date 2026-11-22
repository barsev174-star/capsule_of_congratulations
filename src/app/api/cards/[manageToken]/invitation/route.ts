import { getCardDraftByManageToken } from "@/lib/cards/repository";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import { CardManagementAccessError, requireCardManagementAccess } from "@/lib/manage/access";
import { trackFunnel } from "@/lib/telemetry";

export async function POST(request: Request, { params }: { params: Promise<{ manageToken: string }> }) {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ ok: false }, { status: 415 });
  }
  const body = await request.json().catch(() => null) as { method?: unknown } | null;
  const method = body?.method;
  if (method !== "copy_link" && method !== "copy_invitation" && method !== "native_share") {
    return Response.json({ ok: false }, { status: 400 });
  }
  const { manageToken } = await params;
  const card = await getCardDraftByManageToken(manageToken);
  if (!card) return Response.json({ ok: false }, { status: 404 });
  try {
    await requireCardManagementAccess(card.id, { allowGuestDraft: true });
  } catch (error) {
    if (error instanceof CardManagementAccessError) return Response.json({ ok: false }, { status: 403 });
    throw error;
  }
  if (isPostgresConfigured()) {
    await getPostgresPool().query(
      `UPDATE cards SET first_invitation_at = now(), first_invitation_method = $2
       WHERE id = $1 AND first_invitation_at IS NULL AND purged_at IS NULL AND deleted_at IS NULL`,
      [card.id, method]
    );
  }
  await trackFunnel(method === "native_share" ? "funnel.participant_link_shared" : "funnel.participant_link_copied", {
    cardId: card.id, source: "manager", method
  });
  return new Response(null, { status: 204 });
}
