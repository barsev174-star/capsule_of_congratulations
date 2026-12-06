// @vitest-environment node
import { randomBytes } from "node:crypto";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { expect, it } from "vitest";
import { deletePhotoView, resolvePhotoView } from "./photo-view-storage";

it("reuses a private WebP view and preserves the original pixels on disk", async () => {
  const temp = await mkdtemp(join(tmpdir(), "slv-view-"));
  const source = join(temp, "snapshot.png");
  try {
    const width = 1400;
    const height = 1200;
    await sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } }).png().toFile(source);
    const original = await readFile(source);
    const [first, second] = await Promise.all([resolvePhotoView(source), resolvePhotoView(source)]);
    expect(first).toBe(second);
    expect(first).not.toBe(source);
    expect((await readFile(first)).length).toBeLessThan(original.length);
    expect(await sharp(await readFile(first)).metadata()).toMatchObject({ format: "webp", width: 1152 });
    expect((await readFile(source)).equals(original)).toBe(true);
    await deletePhotoView(source);
    await expect(access(first)).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
});
