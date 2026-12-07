"use client";

import { useState, type FormEvent } from "react";
import type { AdminPeriod } from "@/lib/admin/format";
import type { ReportRange } from "@/lib/admin/report-range";
import { advertisingExportPath, maxExportDays } from "@/lib/advertising/export-range";
import styles from "../../admin.module.css";

export function AdvertisingExportForm({ days, product, range, currentPeriodOnly = false }: {
  days: AdminPeriod;
  product: string;
  range?: ReportRange;
  currentPeriodOnly?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const label = currentPeriodOnly ? "Скачать XLSX по личным подаркам" : "Скачать рекламную аналитику";

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const params = new URLSearchParams({ product, days: days === null ? "all" : String(days) });
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value) params.set(key, value);
    }
    if (range && !params.has("from") && !params.has("to")) {
      params.set("from", range.from);
      params.set("to", range.to);
    }
    if (currentPeriodOnly) params.set("zone", "Asia/Yekaterinburg");
    setError("");
    setPending(true);
    try {
      const response = await fetch(`${advertisingExportPath}?${params}`, { cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { message?: string } | null;
        setError(body?.message ?? "Не удалось скачать XLSX. Попробуйте ещё раз.");
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      const attachment = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/);
      link.download = attachment?.[1] ?? "slovesto-advertising.xlsx";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2_000);
    } catch {
      setError("Не удалось скачать XLSX. Проверьте подключение и попробуйте ещё раз.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className={styles.advertisingExport} onSubmit={download}
      aria-label={currentPeriodOnly ? "Выгрузка аналитики личных подарков" : "Выгрузка рекламной аналитики"}>
      <div className={styles.advertisingExportAction}>
        <button type="submit" className={currentPeriodOnly ? "slv-button slv-button--primary" : styles.filterButton} disabled={pending}>
          {pending ? "Готовим XLSX…" : label}
        </button>
        <p className={styles.analyticsNote}>
          {currentPeriodOnly ? "Период отчёта" : "По умолчанию"} · {range ? `${range.from} — ${range.to}` : days === null ? "всё время" : `${days} дней`}
        </p>
      </div>
      {!currentPeriodOnly && <details className={styles.disclosure}>
        <summary>Диапазон и часовой пояс</summary>
        <div className={styles.advertisingExportFields}>
          <label className={styles.filterField}>Дата с<input type="date" name="from" /></label>
          <label className={styles.filterField}>Дата по<input type="date" name="to" /></label>
          <div className={styles.filterField}>
            <label htmlFor="advertising-export-zone">Часовой пояс</label>
            <select id="advertising-export-zone" name="zone" defaultValue={range ? "Asia/Yekaterinburg" : "Europe/Moscow"}>
              <option value="Europe/Moscow">Москва (UTC+3)</option>
              <option value="Asia/Yekaterinburg">Екатеринбург (UTC+5)</option>
            </select>
          </div>
        </div>
        <p className={styles.analyticsNote}>Оставьте даты пустыми для текущего периода. Свой диапазон — до {maxExportDays} дней.</p>
      </details>}
      {error && <p role="alert" className={styles.advertisingExportError}>{error}</p>}
    </form>
  );
}
