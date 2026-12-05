import { recordAdminAction } from "@/lib/admin/audit";
import { getAdminSession } from "@/lib/admin/session";
import { getAdminAuthEnv } from "@/lib/admin/auth";
import { isPostgresConfigured } from "@/lib/db/postgres";
import { AdvertisingExportLimitError, getAdvertisingExportData } from "@/lib/advertising/export-data";
import { maxExportCards, maxExportDays, parseExportRange } from "@/lib/advertising/export-range";
import { buildAdvertisingWorkbook } from "@/lib/advertising/export-workbook";
import { listPersonalGiftTemplates } from "@/lib/personal-gifts/registry";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff"
};
let exportInProgress = false;

const errorResponse = (message: string, status: number) =>
  Response.json({ message }, { status, headers: privateHeaders });

export async function GET(request: Request) {
  const admin = await getAdminSession();
  if (!admin) return errorResponse("Войдите в админку.", 401);
  if (admin.role !== "admin") return errorResponse("Скачивание доступно администратору.", 403);

  const params = new URL(request.url).searchParams;
  const range = parseExportRange(params);
  if (!range) return errorResponse(`Укажите обе даты и диапазон не больше ${maxExportDays} дней.`, 400);
  const product = params.get("product") ?? "collective";
  const giftType = listPersonalGiftTemplates().find((gift) => gift.type === product)?.type ?? null;
  if (!giftType && !["all", "collective", "personal"].includes(product)) {
    return errorResponse("Неизвестный тип подарка.", 400);
  }
  if (!isPostgresConfigured()) return errorResponse("Для выгрузки требуется PostgreSQL.", 503);
  if (exportInProgress) return errorResponse("Другая выгрузка ещё формируется. Повторите через несколько секунд.", 429);
  exportInProgress = true;
  try {
    const data = await getAdvertisingExportData(range, {
      collective: product === "all" || product === "collective",
      gifts: product !== "collective",
      giftType
    });
    const secret = process.env.ADVERTISING_EXPORT_ID_SECRET?.trim() || getAdminAuthEnv().sessionSecret;
    const file = await buildAdvertisingWorkbook(data, range, secret);
    await recordAdminAction({
      email: admin.email, action: "analytics.advertising_export",
      objectType: "report", objectId: `${range.zone}|${data.start_at ?? "all"}|${data.end_at}|${product}`
    });
    return new Response(new Uint8Array(file), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="slovesto-advertising-${data.as_of.slice(0, 10)}.xlsx"`
      }
    });
  } catch (error) {
    if (error instanceof AdvertisingExportLimitError) {
      return errorResponse(`В выборке больше ${maxExportCards} строк. Выберите период короче.`, 413);
    }
    const code = (error as { code?: string } | null)?.code;
    if (code === "57014" || code === "55P03") {
      return errorResponse("Не удалось прочитать данные вовремя. Укажите период короче или попробуйте позже.", 503);
    }
    logger.error("analytics.advertising_export_failed", "Advertising export failed", { code });
    return errorResponse("Не удалось сформировать XLSX. Попробуйте позже.", 500);
  } finally {
    exportInProgress = false;
  }
}
