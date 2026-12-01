import sharp from "sharp";

export const photoConsentVersion = "personal-gift-photo-rights-v1";
export const maxPhotoBytes = 8 * 1024 * 1024;
const maxPixels = 40_000_000;
const longSide = 1920;
export type GiftCrop = { mode: "fill" | "whole"; rotation: number; scale: number; x: number; y: number };
export type PreparedGiftPhoto = { bytes: Buffer; width: number; height: number; consentVersion: string };

function isSimpleWebp(bytes: Buffer) {
  if (bytes.length < 20 || bytes.toString("ascii", 0, 4) !== "RIFF"
    || bytes.readUInt32LE(4) !== bytes.length - 8 || bytes.toString("ascii", 8, 12) !== "WEBP") return false;
  const chunkLength = bytes.readUInt32LE(16);
  return ["VP8 ", "VP8L"].includes(bytes.toString("ascii", 12, 16))
    && 20 + chunkLength + (chunkLength % 2) === bytes.length;
}

export function parseGiftCrop(value: unknown): GiftCrop | null {
  if (!value || typeof value !== "object") return null;
  const { mode, rotation, scale, x, y } = value as Partial<GiftCrop>;
  const inRange = (value: unknown, min: number, max: number): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
  if ((mode !== "fill" && mode !== "whole") || !inRange(rotation, 0, 3) || !Number.isInteger(rotation)
    || !inRange(scale, 1, 3.5) || !inRange(x, -1, 1) || !inRange(y, -1, 1)) return null;
  return { mode, rotation, scale, x, y };
}

export async function prepareGiftPhoto(file: File, consent: unknown): Promise<PreparedGiftPhoto> {
  if (consent !== photoConsentVersion || !file.size || file.size > maxPhotoBytes) {
    throw new Error("Подтвердите права на фотографию и выберите файл до 8 МБ.");
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const image = sharp(bytes, { limitInputPixels: maxPixels, failOn: "warning" });
  const metadata = await image.metadata();
  if (!metadata.format || !["jpeg", "png", "webp"].includes(metadata.format) || (metadata.pages ?? 1) > 1) {
    throw new Error("Поддерживаются статичные изображения JPEG, PNG и WebP.");
  }
  if (metadata.format === "webp" && !metadata.hasAlpha && metadata.width <= longSide && metadata.height <= longSide && isSimpleWebp(bytes)) {
    await image.raw().toBuffer();
    return { bytes, width: metadata.width, height: metadata.height, consentVersion: photoConsentVersion };
  }
  const { data, info } = await image.rotate().resize(longSide, longSide, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#e5e6e4" }).webp({ quality: 92 }).toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height, consentVersion: photoConsentVersion };
}
