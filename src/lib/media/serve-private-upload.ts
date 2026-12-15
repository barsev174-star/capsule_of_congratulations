import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { NextRequest } from "next/server";
import { listCardMediaAssetsByCardId, getCardDraftByManagementId } from "@/lib/cards/repository";
import { getGiftMediaCardIdByFinalSlug } from "@/lib/cards/lifecycle-repository";
import { buildFinalCardViewModel } from "@/lib/final-card/view-model";
import { getCardManagementAccess } from "@/lib/manage/access";
import { canReadGiftPollImage } from "@/lib/gift-polls/repository";
import { resolvePhotoView } from "./photo-view-storage";
import { privateMediaCookieName, readMediaLinkGrant } from "./link-grants";
import { giftUploadFileName, privateUploadType, resolvePrivateUpload, type PrivateUploadKind } from "./private-upload-paths";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin"
};
const notFound = () => new Response(null, { status: 404, headers });
type Context = { params: Promise<{ path: string[] }> };

export function servePrivateUpload(kind: PrivateUploadKind) {
  return async (request: NextRequest, { params }: Context) => {
    const { path } = await params;
    if (path.length !== 2) return notFound();
    const [cardId, fileName] = path;
    const filePath = resolvePrivateUpload(kind, cardId, fileName);
    const contentType = privateUploadType(fileName);
    if (!filePath || !contentType) return notFound();

    const readGrant = (participant = false) =>
      readMediaLinkGrant(request.cookies.get(privateMediaCookieName(kind, participant))?.value, kind, cardId);
    const grant = (kind === "gift-options" && readGrant(true)) || readGrant();
    const hasManagementCookie = ["organizer_session", "admin_session", "slv_draft_session"].some((name) => request.cookies.has(name));
    if (!grant && !hasManagementCookie) return notFound();

    const url = `/uploads/${kind}/${cardId}/${fileName}`;
    const card = kind === "cards" || hasManagementCookie ? await getCardDraftByManagementId(cardId) : null;
    const manager = card && hasManagementCookie && (await getCardManagementAccess(card, { allowGuestDraft: true })).allowed;
    if (kind === "cards") {
      if (!card) return notFound();
      const assets = await listCardMediaAssetsByCardId(cardId);
      // fileName is the original client name. The URL identifies the stored upload.
      const asset = assets.find((item) => item.publicUrl === url);
      if (!asset) return notFound();
      if (!manager) {
        if (!grant || (await getGiftMediaCardIdByFinalSlug(grant.slug)) !== cardId) return notFound();
        const model = buildFinalCardViewModel(card, [], assets);
        const introAssets = assets.filter((item) => item.publicUrl).slice(0, 3);
        if (![...introAssets, ...model.messageMediaAssets, ...model.memoryMediaAssets].some((item) => item.id === asset.id)) return notFound();
      }
    } else if (manager) {
      // The organizer can preview their own normalized uploads before saving the poll options.
      if (!giftUploadFileName.test(fileName)) return notFound();
    } else if (!grant || !await canReadGiftPollImage(cardId, grant.slug, url, grant.participantHash)) {
      return notFound();
    }

    let file;
    try {
      const viewPath = kind === "cards" && request.nextUrl.searchParams.get("view") === "1"
        ? await resolvePhotoView(filePath) : filePath;
      file = await open(viewPath, "r");
      const stat = await file.stat();
      if (!stat.isFile()) {
        await file.close();
        return notFound();
      }
      const mediaHeaders = { ...headers, "Content-Type": viewPath === filePath ? contentType : "image/webp", "Content-Length": String(stat.size) };
      if (request.method === "HEAD") {
        await file.close();
        return new Response(null, { headers: mediaHeaders });
      }
      return new Response(Readable.toWeb(file.createReadStream()) as ReadableStream<Uint8Array>, { headers: mediaHeaders });
    } catch {
      await file?.close().catch(() => undefined);
      return notFound();
    }
  };
}
