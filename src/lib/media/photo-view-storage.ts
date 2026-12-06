import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import sharp from "sharp";

const views = new Map<string, Promise<string>>();
const sidecarPath = (source: string) => join(dirname(source), ".views", basename(source) + ".webp");

async function createView(source: string, preview: string) {
  const temp = join(dirname(preview), randomUUID() + ".tmp");
  await mkdir(dirname(preview), { recursive: true });
  try {
    const image = await sharp(await readFile(source), { limitInputPixels: 50_000_000 })
      .rotate()
      .resize(1152, 1152, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 87 })
      .toBuffer();
    await writeFile(temp, image, { flag: "wx" });
    await rename(temp, preview);
    return preview;
  } finally {
    await unlink(temp).catch(() => undefined);
  }
}

// The caller checks file access before resolving a view. Keep transformed bytes
// on the same private volume and reuse them across authorized page loads.
export async function resolvePhotoView(source: string) {
  if ((await stat(source)).size <= 96 * 1024) return source;
  const preview = sidecarPath(source);
  if (await stat(preview).then((file) => file.isFile(), () => false)) return preview;
  const pending = views.get(source);
  if (pending) return pending;
  const operation = createView(source, preview).catch(() => source).finally(() => views.delete(source));
  views.set(source, operation);
  return operation;
}

export const deletePhotoView = (source: string) => unlink(sidecarPath(source)).catch(() => undefined);
