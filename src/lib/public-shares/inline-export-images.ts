import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cloneElement, isValidElement, type CSSProperties, type ReactNode } from "react";
import { GET as getTemplateAsset } from "@/app/api/template-export-asset/route";
import { getPublicSharePhotoForToken } from "./service";
import { preparePublicSharePhotoResponse, readPublicSharePhotoDerivative } from "./media-storage";

const staticRaster = /^\/(?:templates|examples|brand)\/[a-z0-9][a-z0-9/_-]*\.(png|jpe?g|webp)$/iu;
const photoIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

const dataUrl = (bytes: Buffer, type: string) => "data:" + type + ";base64," + bytes.toString("base64");

async function resolveImage(src: string, origin: string, token: string) {
  const url = new URL(src, origin);
  if (url.origin !== origin) throw new Error("Unexpected export image origin");
  if (url.pathname === "/api/template-export-asset") {
    const response = await getTemplateAsset(new Request(url));
    if (!response.ok) return undefined;
    return dataUrl(Buffer.from(await response.arrayBuffer()), "image/png");
  }
  const prefix = "/share/" + encodeURIComponent(token) + "/photo/";
  if (url.pathname.startsWith(prefix)) {
    const photoId = url.pathname.slice(prefix.length);
    if (!photoIdPattern.test(photoId)) return undefined;
    const photo = await getPublicSharePhotoForToken(token, photoId);
    if (!photo) return undefined;
    const file = await readPublicSharePhotoDerivative(photo.storagePath);
    if (!file) return undefined;
    const prepared = await preparePublicSharePhotoResponse({ file, fileName: photo.fileName, exportCompatible: true });
    return dataUrl(prepared.file, prepared.contentType);
  }
  const raster = url.pathname.match(staticRaster);
  if (!raster) throw new Error("Unexpected export image path");
  const type = raster[1] === "png" ? "image/png" : raster[1] === "webp" ? "image/webp" : "image/jpeg";
  const bytes = await readFile(join(process.cwd(), "public", url.pathname.slice(1))).catch(() => null);
  return bytes ? dataUrl(bytes, type) : undefined;
}

type ExportProps = { children?: ReactNode; src?: string; style?: CSSProperties };

// Export templates use pure function components. Resolve their images before handing
// the tree to the rasterizer, which does not fetch loopback resources.
export async function inlineExportImages(root: ReactNode, origin: string, token: string) {
  const images = new Map<string, Promise<string | undefined>>();
  async function visit(node: ReactNode): Promise<ReactNode> {
    if (Array.isArray(node)) return Promise.all(node.map(visit));
    if (!isValidElement<ExportProps>(node)) return node;
    if (typeof node.type === "function") return visit((node.type as (props: ExportProps) => ReactNode)(node.props));
    const style = node.props.style && Object.fromEntries(Object.entries(node.props.style).filter(([, value]) => value != null));
    if (node.type === "img" && node.props.src) {
      const src = node.props.src;
      const image = images.get(src) ?? resolveImage(src, origin, token);
      images.set(src, image);
      const embedded = await image;
      return embedded ? cloneElement(node, { src: embedded, style }) : null;
    }
    return cloneElement(node, { style, children: await visit(node.props.children) });
  }
  return visit(root);
}
