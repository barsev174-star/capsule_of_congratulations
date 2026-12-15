// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { servePrivateUpload } from "./serve-private-upload";

const cardId = "11111111-2222-4333-8444-555555555555";
const stored = "memory-a-1234567890123-11111111-2222-4333-8444-555555555555.jpg";
const asset = { id: "photo", fileName: "original.jpg", publicUrl: `/uploads/cards/${cardId}/${stored}` };

vi.mock("@/lib/cards/repository", () => ({
  getCardDraftByManagementId: async () => ({ id: cardId }),
  listCardMediaAssetsByCardId: async () => [asset]
}));
vi.mock("@/lib/manage/access", () => ({ getCardManagementAccess: async () => ({ allowed: true }) }));
vi.mock("@/lib/cards/lifecycle-repository", () => ({ getGiftMediaCardIdByFinalSlug: async () => cardId }));
vi.mock("@/lib/final-card/view-model", () => ({
  buildFinalCardViewModel: () => ({ messageMediaAssets: [], memoryMediaAssets: [] })
}));
vi.mock("@/lib/gift-polls/repository", () => ({}));
vi.mock("./link-grants", () => ({
  privateMediaCookieName: () => "slv_recipient_media",
  readMediaLinkGrant: (value?: string) => value === "valid" ? { slug: "gift" } : null
}));
vi.mock("./photo-view-storage", () => ({ resolvePhotoView: (path: string) => path + ".webp" }));
vi.mock("node:fs/promises", () => ({
  open: async () => ({ stat: async () => ({ isFile: () => true, size: 42 }), close: async () => {} })
}));

function photo(cookie: string, name = stored, query = "") {
  const request = new NextRequest(`https://example.org/uploads/cards/${cardId}/${name}${query}`, {
    method: "HEAD", headers: { cookie }
  });
  return servePrivateUpload("cards")(request, { params: Promise.resolve({ path: [cardId, name] }) });
}

describe("private card photos", () => {
  it("serves the generated upload URL even when the original name differs", async () => {
    expect((await photo("organizer_session=valid")).status).toBe(200);
  });

  it("serves the preview to the authorized recipient", async () => {
    const response = await photo("slv_recipient_media=valid", stored, "?view=1");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
  });

  it("rejects anonymous access and names outside the saved URL", async () => {
    expect((await photo("")).status).toBe(404);
    expect((await photo("organizer_session=valid", asset.fileName)).status).toBe(404);
    expect((await photo("organizer_session=valid", "other.jpg")).status).toBe(404);
  });
});
