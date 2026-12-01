import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { extname, join } from "node:path";
import { getPersonalGiftProduct, personalGiftMarketingMediaEnabled, personalGiftRuntimeEnabled } from "@/lib/personal-gifts/registry";
import snowGlobeFiles from "../../../../../../../gift-runtime/snow-globe/v1/files.json";

const runtimeFiles = new Map<string, ReadonlySet<string>>([
  ["snow-globe/v1", new Set(snowGlobeFiles)]
]);

const contentTypes: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".webp": "image/webp",
  ".woff2": "font/woff2"
};

type Context = { params: Promise<{ slug: string; asset: string[] }> };

async function serve(request: Request, { params }: Context) {
  const { slug, asset } = await params;
  const product = getPersonalGiftProduct(slug);
  const [version, ...segments] = asset;
  const file = segments.join("/");
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow"
  });
  if (!product || version !== product.templateVersion) return new Response(null, { status: 404, headers });
  const marketing = file.startsWith("media/") && file !== "media/loading.webp";
  if (marketing ? !personalGiftMarketingMediaEnabled(product) : !personalGiftRuntimeEnabled(product)) {
    return new Response(null, { status: 404, headers });
  }
  const directory = `${product.type}/${version}`;
  const extension = extname(file);
  const type = contentTypes[extension];
  if (!type || !runtimeFiles.get(directory)?.has(file)) return new Response(null, { status: 404, headers });

  const handle = await open(join(process.cwd(), "gift-runtime", directory, file)).catch(() => null);
  if (!handle) return new Response(null, { status: 404, headers });

  try {
    const { size } = await handle.stat();
    const video = type === "video/mp4";
    const requestedRange = video ? request.headers.get("range") : null;
    const range = requestedRange?.match(/^bytes=(\d+)-(\d*)$/);
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (video) headers.set("Accept-Ranges", "bytes");
    if (requestedRange && (!range || start > end)) {
      await handle.close();
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }

    headers.set("Content-Type", type);
    headers.set("Content-Length", String(end - start + 1));
    if (extension !== ".html") {
      const mutablePreviewFile = product.availability === "local-preview" && [".css", ".js", ".json"].includes(extension);
      headers.set("Cache-Control", mutablePreviewFile ? "private, no-cache"
        : product.availability === "local-preview" ? "private, max-age=3600" : "public, max-age=31536000, immutable");
    }
    if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    const status = range ? 206 : 200;
    if (request.method === "HEAD") {
      await handle.close();
      return new Response(null, { status, headers });
    }

    return new Response(Readable.toWeb(handle.createReadStream({ start, end })) as ReadableStream<Uint8Array>, { status, headers });
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export const GET = serve;
export const HEAD = serve;
