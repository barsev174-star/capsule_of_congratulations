import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdvertisingExportForm } from "./advertising-export-form";

const range = { from: "2026-12-01", to: "2026-12-07" };
const fetchExport = vi.fn<typeof fetch>();
const params = () => new URL(String(fetchExport.mock.lastCall?.[0]), "https://example.invalid").searchParams;

beforeEach(() => {
  fetchExport.mockReset();
  vi.stubGlobal("fetch", fetchExport);
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:report");
    static revokeObjectURL = vi.fn();
  });
  const setTimeout = window.setTimeout.bind(window);
  vi.spyOn(window, "setTimeout").mockImplementation((handler, delay, ...args) =>
    setTimeout(handler, delay === 2_000 ? 0 : delay, ...args));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("downloads the selected product and calendar range from the funnel", async () => {
  fetchExport.mockResolvedValue(new Response("workbook", { headers: {
    "Content-Disposition": 'attachment; filename="gifts.xlsx"'
  } }));
  const clicked = vi.mocked(HTMLAnchorElement.prototype.click);
  render(<AdvertisingExportForm days={7} product="snow-globe" range={range} currentPeriodOnly />);
  expect(screen.queryByText("Диапазон и часовой пояс")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Скачать XLSX по личным подаркам" }));

  await waitFor(() => expect(clicked).toHaveBeenCalledOnce());
  expect((clicked.mock.contexts[0] as HTMLAnchorElement).download).toBe("gifts.xlsx");
  expect(Object.fromEntries(params())).toEqual({ product: "snow-globe", days: "7", ...range, zone: "Asia/Yekaterinburg" });
});

it("uses the funnel preset and allows a retry after a failed download", async () => {
  fetchExport.mockRejectedValueOnce(new Error("offline"));
  fetchExport.mockResolvedValueOnce(new Response("workbook"));
  render(<AdvertisingExportForm days={null} product="personal" currentPeriodOnly />);
  const button = screen.getByRole("button", { name: "Скачать XLSX по личным подаркам" });
  fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("Проверьте подключение");
  fireEvent.click(button);
  const clicked = vi.mocked(HTMLAnchorElement.prototype.click);
  await waitFor(() => expect(clicked).toHaveBeenCalledOnce());
  expect((clicked.mock.contexts[0] as HTMLAnchorElement).download).toBe("slovesto-advertising.xlsx");
  expect(Object.fromEntries(params())).toEqual({ product: "personal", days: "all", zone: "Asia/Yekaterinburg" });
});

it("preserves the date and timezone overrides in the Sources form", async () => {
  fetchExport.mockResolvedValueOnce(Response.json({ message: "Сократите период." }, { status: 413 }));
  fetchExport.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
  render(<AdvertisingExportForm days={30} product="personal" range={range} />);
  fireEvent.change(screen.getByLabelText("Дата с"), { target: { value: "2026-11-01" } });
  fireEvent.change(screen.getByLabelText("Дата по"), { target: { value: "2026-11-10" } });
  fireEvent.change(screen.getByLabelText("Часовой пояс"), { target: { value: "Europe/Moscow" } });
  const button = screen.getByRole("button", { name: "Скачать рекламную аналитику" });
  fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("Сократите период.");
  expect(Object.fromEntries(params())).toEqual({
    product: "personal", days: "30", from: "2026-11-01", to: "2026-11-10", zone: "Europe/Moscow"
  });
  fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("Попробуйте ещё раз.");
});
