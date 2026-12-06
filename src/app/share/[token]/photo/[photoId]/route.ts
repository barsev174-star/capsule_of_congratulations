import { NextResponse } from "next/server";
import { preparePublicSharePhotoResponse, readPublicSharePhotoDerivative, readPublicSharePhotoView } from "@/lib/public-shares/media-storage";
import { getPublicSharePhotoForToken } from "@/lib/public-shares/service";

export async function GET(request: Request, { params }: { params: Promise<{ token: string; photoId: string }> }) {
  const { token, photoId } = await params;
  const photo = await getPublicSharePhotoForToken(token, photoId);
  if (!photo) return new NextResponse(null, { status: 404 });
  const search = new URL(request.url).searchParams;
  const exportCompatible = search.get("export") === "1";
  const shouldResize = !exportCompatible && search.get("view") === "1";
  const view = shouldResize ? await readPublicSharePhotoView(photo.storagePath, photo.fileName) : null;
  const file = view?.file ?? await readPublicSharePhotoDerivative(photo.storagePath);
  if (!file) return new NextResponse(null, { status: 404 });
  const responsePhoto = await preparePublicSharePhotoResponse({
    file,
    fileName: view?.fileName ?? photo.fileName,
    exportCompatible
  });
  return new NextResponse(new Uint8Array(responsePhoto.file), { headers: { "Content-Type": responsePhoto.contentType, "Content-Length": String(responsePhoto.file.length), "Cache-Control": "private, no-store" } });
}
