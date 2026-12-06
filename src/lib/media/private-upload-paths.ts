import { join } from "node:path";

export const privateUploadRoot = join(process.cwd(), "data", "private-card-media");
export type PrivateUploadKind = "cards" | "gift-options";
export const cardMediaId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const giftUploadFileName = /^\d{10,16}-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:jpe?g|png|webp)$/i;

const mediaTypes = new Map([
  ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["png", "image/png"], ["webp", "image/webp"]
]);

export const privateUploadType = (fileName: string) =>
  mediaTypes.get(fileName.match(/^[a-z0-9_-]+\.(jpe?g|png|webp)$/i)?.[1]?.toLowerCase() ?? "");

export const resolvePrivateUpload = (kind: PrivateUploadKind, cardId: string, fileName: string) =>
  cardMediaId.test(cardId) && privateUploadType(fileName) ? join(privateUploadRoot, kind, cardId, fileName) : null;

// Existing rows may contain absolute paths from an older container or Windows workstation.
export const resolveStoredCardPhoto = (storagePath: string) => {
  const match = storagePath.replaceAll("\\", "/").match(/(?:^|\/)(?:public\/uploads|data\/private-card-media)\/cards\/([^/]+)\/([^/]+)$/);
  return match ? resolvePrivateUpload("cards", match[1], match[2]) : null;
};
