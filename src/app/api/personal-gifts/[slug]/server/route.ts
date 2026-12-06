import { configuredBySlug } from "@/lib/personal-gifts/product-settings";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ADVERTISING_COOKIE, buildAdvertisingSnapshot } from "@/lib/advertising/attribution";
import { bindMetrikaVisit } from "@/lib/advertising/metrika-identifiers";
import { METRIKA_VISIT_COOKIE } from "@/lib/advertising/metrika-visit";
import { getOrganizerSession } from "@/lib/organizer/session";
import { personalGiftCreateEnabled, personalGiftPaths } from "@/lib/personal-gifts/registry";
import { giftInsightsEnabled, giftDevice, linkGiftVisit } from "@/lib/personal-gifts/insights";
import { isGiftAnalyticsTest } from "@/lib/personal-gifts/analytics-test";
import { giftAnalyticsTestCookie } from "@/lib/personal-gifts/analytics-test-cookie";
import { maxPhotoBytes, parseGiftCrop, prepareGiftPhoto } from "@/lib/personal-gifts/photo";
import { consumePublicRateLimit, getPublicClientKey, rateLimitHeaders } from "@/lib/security/public-rate-limit";
import {
  createPersonalGift, findPersonalGift, findPersonalGiftRecipient, getPersonalGiftPhoto, giftGuestCookie,
  giftSnapshot, giftTokenPattern, giftUuidPattern, personalGiftServerEnabled, personalGuestSecret, savePersonalGift,
  withPersonalGiftTransaction
} from "@/lib/personal-gifts/repository";

type Context = { params: Promise<{ slug: string }> };
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow"
};
const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: privateHeaders });
const missing = () => reply({ error: "Подарок не найден." }, 404);
const invalid = (error = "Проверьте данные подарка.") => reply({ error }, 400);
const bearer = (request: Request) => request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1] ?? "";

function mutationLimit(request: Request, scope: string, limit: number, windowMs: number, giftId?: string) {
  const key = getPublicClientKey(request.headers);
  const result = consumePublicRateLimit({ scope, clientKey: giftId ? `${key}:${giftId}` : key, limit, windowMs });
  return result.allowed ? null : NextResponse.json({ error: "Слишком много запросов. Попробуйте позже." }, {
    status: 429, headers: { ...privateHeaders, ...rateLimitHeaders(result) }
  });
}

function refreshGuestCookie(response: NextResponse, guest: string) {
  response.cookies.set(giftGuestCookie, guest, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 90 * 86400
  });
  return response;
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return origin && (origin === new URL(request.url).origin || origin === process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, ""));
}

async function boundedBody(request: Request, limit: number) {
  if (!request.body || Number(request.headers.get("content-length")) > limit) return null;
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(parts, size);
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return null; }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
}

export async function GET(request: Request, { params }: Context) {
  const product = await configuredBySlug((await params).slug);
  if (!product || !personalGiftServerEnabled()) return missing();
  const query = new URL(request.url).searchParams;
  const token = bearer(request);
  if (query.get("role") === "recipient") {
    const gift = await findPersonalGiftRecipient(token);
    if (!gift || gift.product_type !== product.type || gift.template_version !== product.templateVersion) return missing();
    if (query.has("photo")) return sendPhoto(gift.photo_id, gift.gift_id);
    return reply({ id: gift.id, draft: gift.draft, photo: gift.photo_id ? { crop: gift.photo_crop } : null });
  }
  if (!personalGiftCreateEnabled(product)) return missing();
  const [session, jar] = await Promise.all([getOrganizerSession(), cookies()]);
  const gift = await findPersonalGift(token, "edit", session?.email, jar.get(giftGuestCookie)?.value);
  if (!gift || gift.product_type !== product.type || gift.template_version !== product.templateVersion) return missing();
  if (query.get("role") === "owner") {
    const snapshot = giftSnapshot(gift,true,product);
    if (!snapshot.ready || snapshot.revoked || (!snapshot.freeAccess && !["PAID", "UNPAID"].includes(gift.payment_status))) return missing();
    if (query.has("photo")) return sendPhoto(gift.photo_id, gift.id);
    return reply({ id: gift.id, draft: gift.draft, photo: snapshot.photo });
  }
  if (query.has("photo")) return sendPhoto(gift.photo_id, gift.id);
  return reply(giftSnapshot(gift,true,product));
}

async function sendPhoto(id: string | null, giftId: string) {
  if (!id) return missing();
  const photo = await getPersonalGiftPhoto(id, giftId);
  if (!photo) return missing();
  return new Response(new Uint8Array(photo.file_bytes), {
    headers: { ...privateHeaders, "Content-Type": photo.mime_type, "Cross-Origin-Resource-Policy": "same-origin" }
  });
}

export async function POST(request: Request, { params }: Context) {
  const product = await configuredBySlug((await params).slug);
  if (!product || product.settings?.creation===false || !personalGiftCreateEnabled(product) || !personalGiftServerEnabled() || !sameOrigin(request)) return missing();
  const limited = mutationLimit(request, "personal-gift-create", 12, 3_600_000);
  if (limited) return limited;
  const body = await boundedBody(request, 2048);
  if (!body) return invalid();
  let creationKey: string;
  let visit: unknown;
  try { ({ creationKey, visit } = JSON.parse(body.toString())); } catch { return invalid(); }
  if (typeof creationKey !== "string" || !giftUuidPattern.test(creationKey)) return invalid();
  const jar = await cookies();
  const existing = jar.get(giftGuestCookie)?.value;
  const guest = existing && giftTokenPattern.test(existing) ? existing : personalGuestSecret(creationKey);
  const session = await getOrganizerSession();
  const attribution = buildAdvertisingSnapshot(giftInsightsEnabled() ? jar.get(ADVERTISING_COOKIE)?.value : undefined, "api", personalGiftPaths.product(product.slug));
  const { metrikaVisitKey } = bindMetrikaVisit(attribution, jar.get(METRIKA_VISIT_COOKIE)?.value);
  const test = isGiftAnalyticsTest(jar.get(giftAnalyticsTestCookie)?.value);
  const agent = request.headers.get("user-agent") ?? "";
  const created = await createPersonalGift(product, creationKey, guest, session?.email, attribution, giftDevice(agent), metrikaVisitKey, test);
  if (!created) return missing();
  if (attribution.consentObserved && typeof visit === "string" && giftUuidPattern.test(visit)) {
    await withPersonalGiftTransaction((client) => linkGiftVisit(
      client, visit, created.id, product.type, attribution, agent, test ? undefined : metrikaVisitKey, test
    )).catch(() => undefined);
  }
  return refreshGuestCookie(reply(created, 201), guest);
}

export async function PUT(request: Request, { params }: Context) {
  const product = await configuredBySlug((await params).slug);
  if (!product || !personalGiftCreateEnabled(product) || !personalGiftServerEnabled() || !sameOrigin(request)) return missing();
  const token = bearer(request);
  const [session, jar] = await Promise.all([getOrganizerSession(), cookies()]);
  const guest = jar.get(giftGuestCookie)?.value;
  const gift = await findPersonalGift(token, "edit", session?.email, guest);
  if (!gift || gift.product_type !== product.type) return missing();
  if (gift.access_revoked_at || gift.publication_status === "PUBLISHED" || (!gift.free_granted_at && !["UNPAID", "PAID"].includes(gift.payment_status))) {
    return reply({ error: "Содержимое подарка зафиксировано." }, 409);
  }
  const multipart = request.headers.get("content-type")?.startsWith("multipart/form-data;");
  const limited = multipart ? mutationLimit(request, "personal-gift-photo", 24, 3_600_000, gift.id)
    : mutationLimit(request, "personal-gift-save", 180, 60_000, gift.id);
  if (limited) return limited;
  const body = await boundedBody(request, multipart ? maxPhotoBytes + 65536 : 65536);
  if (!body) return reply({ error: "Файл фотографии слишком большой." }, 413);
  let payload: { revision: number; mutation: string; draft: unknown; photo: {id?: string; crop?: unknown; consent?: string} | null };
  let file: FormDataEntryValue | null = null;
  try {
    if (multipart) {
      const form = await new Response(new Uint8Array(body), { headers: { "Content-Type": request.headers.get("content-type")! } }).formData();
      payload = JSON.parse(String(form.get("draft")));
      file = form.get("photo");
      if (!(file instanceof File)) return invalid();
    } else {
      payload = JSON.parse(body.toString());
    }
  } catch { return invalid(); }
  if (!payload || !Number.isSafeInteger(payload.revision) || payload.revision < 0
    || typeof payload.mutation !== "string" || !giftUuidPattern.test(payload.mutation) || !product.validateDraft(payload.draft)) return invalid();
  if (gift.revision === payload.revision + 1 && gift.last_mutation_id === payload.mutation) return reply(giftSnapshot(gift, false,product));
  if (gift.revision !== payload.revision) return reply({ conflict: true, revision: gift.revision }, 409);
  const crop = parseGiftCrop(payload.photo?.crop);
  const photoId = payload.photo?.id;
  if ((payload.photo !== null && !crop) || (file && !crop)
    || (photoId && (!giftUuidPattern.test(photoId) || photoId !== gift.photo_id))
    || (crop && !file && !photoId)) return invalid();
  let upload = null;
  if (file instanceof File) {
    try { upload = await prepareGiftPhoto(file, payload.photo?.consent); }
    catch { return invalid("Проверьте формат и размер фото и подтвердите права на него."); }
  }
  const saved = await savePersonalGift(product, token, session?.email, guest, payload.revision, payload.mutation, payload.draft,
    crop ? { id: photoId ?? "", crop } : null, upload, giftInsightsEnabled() && Boolean(buildAdvertisingSnapshot(jar.get(ADVERTISING_COOKIE)?.value).consentObserved));
  if (!saved) return missing();
  if ("locked" in saved) return reply({ error: "Содержимое подарка зафиксировано." }, 409);
  if ("conflict" in saved) return reply(saved, 409);
  if ("invalid" in saved) return invalid();
  const response = reply(saved.snapshot);
  return !gift.buyer_email && guest ? refreshGuestCookie(response, guest) : response;
}
