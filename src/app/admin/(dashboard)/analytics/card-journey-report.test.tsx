import { cleanup, render, screen, within } from "@testing-library/react";
import { CardAttributionReport, CardJourneyReport } from "./card-journey-report";
import CardJourneyCardsPage from "./cards/page";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), list: vi.fn() }));
vi.mock("@/lib/admin/session", () => ({ requireAdminRole: mocks.authorize }));
vi.mock("@/lib/admin/card-journey", async original => ({
  ...await original<typeof import("@/lib/admin/card-journey")>(), getCardJourneyCards: mocks.list
}));

afterEach(cleanup);

it("uses one denominator and links every independent result to its period", () => {
  render(<CardJourneyReport days={30} counts={{
    created: 4, empty: 1, started: 2, basics: 1, external: 1, three: 0, paid: 2, unavailable: 0
  }} />);
  const region = screen.getByRole("region", { name: "Путь открыток" });
  const paid = within(region).getByRole("link", { name: /Оплачены/ });
  expect(paid).toHaveTextContent("50%");
  expect(paid).toHaveAttribute("href", "/admin/analytics/cards?stage=paid&days=30");
  expect(within(region).getByRole("link", { name: /Три различимых/ })).toHaveTextContent("0%");
  expect(within(region).getByRole("link", { name: /С внешними/ })).toHaveTextContent("25%");
});

it("keeps the three attribution dimensions independently unknown", () => {
  render(<CardAttributionReport groups={[
    { dimension: "creation_path", value: "/example", count: 2, legacy: 0 },
    { dimension: "first_landing", value: null, count: 2, legacy: 0 },
    { dimension: "ad_source", value: null, count: 2, legacy: 0 }
  ]} />);
  expect(within(screen.getByRole("region", { name: "Страница создания" })).getByText("Пример")).toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "Первая посадочная страница" })).getByText("Не определено")).toBeInTheDocument();
  expect(screen.getByText("0 из 2 (0%)")).toBeInTheDocument();
  expect(screen.queryByText(/согласия/)).not.toBeInTheDocument();
});

it("checks authorization before reading the list", async () => {
  mocks.list.mockClear();
  mocks.authorize.mockRejectedValueOnce(new Error("Forbidden"));
  await expect(CardJourneyCardsPage({ searchParams: Promise.resolve({ stage: "paid" }) })).rejects.toThrow("Forbidden");
  expect(mocks.authorize).toHaveBeenCalledWith("admin");
  expect(mocks.list).not.toHaveBeenCalled();
});

it("shows missing evidence honestly and carries period and filters into pagination", async () => {
  mocks.authorize.mockResolvedValueOnce({ role: "admin" });
  mocks.list.mockResolvedValueOnce({ hasNext: true, cards: [{
    id: "12345678-0000-0000-0000-000000000000", recipient_name: "Анна",
    created_at: new Date("2026-11-23T09:15:12Z"), last_action_at: null, filling: "basics",
    external_submissions: 0, identities: 0, paid: true, is_test: false, creation_path: "/example",
    first_landing: null, ad_source: null, ad_full_tags: false, ad_campaign: null, legacy_first_touch: false
  }] });
  render(await CardJourneyCardsPage({ searchParams: Promise.resolve({ stage: "paid", days: "90", payment: "yes" }) }));
  expect(screen.getByText("Нет данных")).toBeInTheDocument();
  expect(screen.getByText("14:15:12", { exact: false })).toBeInTheDocument();
  expect(screen.getByText("Не определена")).toBeInTheDocument();
  const next = new URL(screen.getByRole("link", { name: "Далее" }).getAttribute("href")!, "http://example.test");
  expect(Object.fromEntries(next.searchParams)).toMatchObject({ stage: "paid", days: "90", payment: "yes", page: "2" });
});
