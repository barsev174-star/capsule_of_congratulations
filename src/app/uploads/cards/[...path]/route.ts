import { servePrivateUpload } from "@/lib/media/serve-private-upload";

export const dynamic = "force-dynamic";
export const GET = servePrivateUpload("cards");
export const HEAD = GET;
