import { configuredBySlug } from "@/lib/personal-gifts/product-settings";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { personalGiftDemoEnabled, personalGiftPaths } from "@/lib/personal-gifts/registry";

type Context = { params: Promise<{ slug: string }> };

export async function GET(_request: Request, { params }: Context) {
  const product = await configuredBySlug((await params).slug);
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow"
  };
  if (!product || !personalGiftDemoEnabled(product)) return new Response(null, { status: 404, headers });

  const path = join(process.cwd(), "gift-runtime", product.type, product.templateVersion, product.runtime.scene);
  const document = await readFile(path, "utf8").catch(() => null);
  if (!document) return new Response(null, { status: 404, headers });

  const base = personalGiftPaths.runtime(product, "");
  return new Response(document.replace("<head>", `<head>\n  <base href="${base}">`), { headers });
}
