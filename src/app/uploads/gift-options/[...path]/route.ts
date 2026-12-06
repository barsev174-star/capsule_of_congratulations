import { servePrivateUpload } from "@/lib/media/serve-private-upload";

export const dynamic = "force-dynamic";
export const GET = servePrivateUpload("gift-options");
export const HEAD = GET;
