import { parseFilterDate, type AdminPeriod } from "@/lib/admin/format";

export const exportTimeZones = ["Europe/Moscow", "Asia/Yekaterinburg"] as const;
export const maxExportDays = 366;
export const maxExportCards = 10_000;
export const advertisingExportPath = "/api/admin/advertising-export";

export type ExportRange = {
  zone: (typeof exportTimeZones)[number];
  days: AdminPeriod;
  from: string | null;
  to: string | null;
};

export function parseExportRange(params: URLSearchParams): ExportRange | null {
  const rawZone = params.get("zone") ?? "Europe/Moscow";
  const zone = exportTimeZones.find((value) => value === rawZone);
  if (!zone) return null;

  const from = params.get("from") || null;
  const to = params.get("to") || null;
  if (from || to) {
    if (!from || !to || !parseFilterDate(from) || !parseFilterDate(to) || from < "1970-01-01") return null;
    const span = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    return span >= 1 && span <= maxExportDays ? { zone, days: null, from, to } : null;
  }

  const preset = params.get("days") ?? "7";
  if (preset !== "7" && preset !== "30" && preset !== "90" && preset !== "all") return null;
  return { zone, days: preset === "all" ? null : Number(preset) as 7 | 30 | 90, from, to };
}
