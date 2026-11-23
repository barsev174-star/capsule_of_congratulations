import { timingSafeEqual } from "node:crypto";
import { deliverMetrikaConversions } from "@/lib/advertising/metrika-delivery";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret ?? ""}`);
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return Response.json({ ok: false }, { status: 401 });
  }

  try {
    const result = await deliverMetrikaConversions();
    const ok = !result.results.worker_error;
    return Response.json({ ok, ...result }, { status: ok ? 200 : 503 });
  } catch {
    return Response.json({ ok: false, message: "Metrika offline delivery unavailable" }, { status: 503 });
  }
}
