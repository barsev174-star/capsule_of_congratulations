import { NextResponse } from "next/server";
import { getCardDraftByPublicSlug } from "@/lib/cards/repository";
import { getCardLifecycleByPublicSlug } from "@/lib/cards/lifecycle-repository";
import { getClosedGiftPollParticipantState, getGiftPollTeaser, getParticipantGiftPoll, upsertGiftVote } from "@/lib/gift-polls/repository";
import { mediaLinkSlug, setMediaLinkGrant } from "@/lib/media/link-grants";
import { canJoinCollection } from "@/lib/cards/lifecycle";
import { hashParticipantToken, isParticipantToken } from "@/lib/participants/token";

const tokenFrom = (request: Request) => request.headers.get("x-participant-token") ?? "";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const reply = (data: unknown) => NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  if (!mediaLinkSlug.test(slug)) return reply({ poll: null, teaser: null });
  const lifecycle = await getCardLifecycleByPublicSlug(slug);
  if (!lifecycle || lifecycle.deletedAt || lifecycle.purgedAt || lifecycle.isHidden || lifecycle.collectionStatus === "DRAFT") {
    return reply({ poll: null, teaser: null });
  }
  const token = tokenFrom(request);
  const participantHash = isParticipantToken(token) ? hashParticipantToken(token) : undefined;
  const { id } = lifecycle;
  const open = canJoinCollection(lifecycle);
  const teaser = open && !participantHash ? await getGiftPollTeaser(id) : null;
  const poll = open && participantHash ? await getParticipantGiftPoll(id, participantHash) : null;
  const closed = !poll && participantHash ? await getClosedGiftPollParticipantState(id, participantHash) : null;
  const response = reply(poll ? { poll } : participantHash ? { poll: null, closed } : { poll: null, teaser });
  if (poll || teaser || closed) {
    setMediaLinkGrant(response, "gift-options", id, { slug, participantHash });
  }
  return response;
}

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const card = await getCardDraftByPublicSlug(slug);
  const lifecycle = await getCardLifecycleByPublicSlug(slug);
  const body = await request.json().catch(() => null) as { optionId?: unknown; participantToken?: unknown } | null;
  if (!card || !body || typeof body.optionId !== "string" || !isParticipantToken(body.participantToken)) {
    return NextResponse.json({ ok: false, message: "Не удалось учесть голос." }, { status: 400 });
  }
  if (!lifecycle || lifecycle.collectionStatus !== "OPEN" || lifecycle.deliveryStatus !== "PREPARING") {
    return NextResponse.json({ ok: false, message: "Голосование уже закрыто организатором." }, { status: 409 });
  }
  const vote = await upsertGiftVote(card.id, body.optionId, hashParticipantToken(body.participantToken));
  if (!vote) return NextResponse.json({ ok: false, message: "Голосование уже закрыто или вариант недоступен." }, { status: 409 });
  return NextResponse.json({ ok: true });
}
