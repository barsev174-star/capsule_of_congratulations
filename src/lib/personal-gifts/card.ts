import path from "node:path";
import QRCode from "qrcode";
import sharp, { type OverlayOptions } from "sharp";

const backgrounds: Record<string, string> = { "snow-globe": "snow-globe.png" };

export async function makeGiftCard(product: string, url: URL, name?: string) {
  const background = backgrounds[product];
  if (!background || url.protocol !== "https:") throw new Error("Unsupported gift card");
  const matrix = QRCode.create(url.href, { errorCorrectionLevel: "M" });
  const modules = matrix.modules.size + 8;
  const scale = Math.floor(540 / modules);
  const qr = await QRCode.toBuffer(url.href, { margin: 4, scale, errorCorrectionLevel: "M" });
  const layers: OverlayOptions[] = [{ input: qr, top: 1170 - Math.floor(modules * scale / 2), left: 620 - Math.floor(modules * scale / 2) }];
  if (name?.trim()) {
    const escaped = name.trim().replace(/[<>&]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);
    const label = await sharp({ text: { text: escaped, font: "sans 42", rgba: true } })
      .resize({ width: 950, height: 55, fit: "inside", withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
    layers.push({ input: label.data, top: 780 - Math.floor(label.info.height / 2), left: 620 - Math.floor(label.info.width / 2) });
  }
  return sharp(path.join(process.cwd(), "public", "gift-cards", background))
    .composite(layers).withMetadata({ density: 300 }).png().toBuffer();
}
