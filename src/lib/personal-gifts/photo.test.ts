// @vitest-environment node
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { parseGiftCrop, photoConsentVersion, prepareGiftPhoto } from "./photo";

const input = (bytes: Buffer, type = "image/png") => new File([new Uint8Array(bytes)], "photo.png", { type });

describe("private personal gift photos", () => {
  it("uses the actual image format, downsizes, rotates and removes EXIF", async () => {
    const bytes = await sharp({ create: { width: 2400, height: 800, channels: 3, background: "#657487" } })
      .jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const photo = await prepareGiftPhoto(input(bytes), photoConsentVersion);
    const metadata = await sharp(photo.bytes).metadata();
    expect([metadata.format, metadata.width, metadata.height]).toEqual(["webp", 640, 1920]);
    expect(metadata.exif).toBeUndefined();
    expect(photo.consentVersion).toBe(photoConsentVersion);
  });

  it("keeps a fully decoded metadata-free WebP without another encode", async () => {
    const bytes = await sharp({ create: { width: 100, height: 90, channels: 3, background: "#657487" } }).webp().toBuffer();
    const photo = await prepareGiftPhoto(input(bytes, "image/webp"), photoConsentVersion);
    expect(photo.bytes.equals(bytes)).toBe(true);
    expect([photo.width, photo.height]).toEqual([100, 90]);
  });

  it("requires the current consent and validates both file and crop", async () => {
    expect(parseGiftCrop({ mode: "fill", rotation: 0, scale: 2, x: -0.5, y: 1 })).toEqual({
      mode: "fill", rotation: 0, scale: 2, x: -0.5, y: 1
    });
    expect(parseGiftCrop({ mode: "fill", rotation: 4, scale: 2, x: -0.5, y: 1 })).toBeNull();
    await expect(prepareGiftPhoto(input(Buffer.from("invalid")), null)).rejects.toThrow("Подтвердите права");
    await expect(prepareGiftPhoto(input(Buffer.from("invalid")), photoConsentVersion)).rejects.toThrow();
  });
});
