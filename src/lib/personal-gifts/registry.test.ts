import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getPersonalGiftActions, getPersonalGiftProduct, personalGiftPaths, personalGiftRetention
} from "./registry";

afterEach(() => vi.unstubAllEnvs());

describe("personal gift preview", () => {
  it("only exposes the snow globe locally and keeps sales closed", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SLOVESTO_LOCAL_GIFT_PREVIEW", "");
    expect(getPersonalGiftProduct("snezhnyy-shar")).toBeUndefined();
    vi.stubEnv("SLOVESTO_LOCAL_GIFT_PREVIEW", "1");
    expect(getPersonalGiftProduct("snezhnyy-shar")).toBeUndefined();
    vi.stubEnv("NODE_ENV", "development");
    const product = getPersonalGiftProduct("snezhnyy-shar")!;
    expect(getPersonalGiftProduct("zvezdnoe-nebo")).toBeUndefined();
    expect(product.priceKopecks).toBe(34900);
    expect(getPersonalGiftActions(product)).toEqual({
      create: "/podarki/snezhnyy-shar/create",
      demo: "/podarki/snezhnyy-shar/demo",
      salesOpen: false
    });
    expect(personalGiftRetention).toEqual({ unpaidDaysSinceModification: 90, paidMonthsSincePayment: 12 });
    expect(personalGiftPaths.recipient("sample/token")).toBe("/p/sample%2Ftoken");
  });

  it("supports an indexable text-only rollout with commercial actions closed", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SLOVESTO_GIFTS_PUBLIC", "1");
    vi.stubEnv("SLOVESTO_GIFT_RUNTIME_CLEARED", "");
    vi.stubEnv("SLOVESTO_GIFT_CHECKOUT", "1");
    expect(getPersonalGiftActions(getPersonalGiftProduct("snezhnyy-shar")!)).toEqual({ create: null, demo: null, salesOpen: false });
  });

  it("can open production demo and free creation independently of sales", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SLOVESTO_GIFTS_PUBLIC", "1");
    vi.stubEnv("SLOVESTO_GIFT_RUNTIME_CLEARED", "1");
    vi.stubEnv("SLOVESTO_GIFT_DEMO", "1");
    vi.stubEnv("SLOVESTO_GIFT_CREATE", "1");
    vi.stubEnv("SLOVESTO_GIFT_CHECKOUT", "0");
    vi.stubEnv("ROBOKASSA_MODE", "live");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("PERSONAL_GIFT_TOKEN_SECRET", "");
    const product = getPersonalGiftProduct("snezhnyy-shar")!;
    expect(getPersonalGiftActions(product)).toEqual({ create: null, demo: "/podarki/snezhnyy-shar/demo", salesOpen: false });
    vi.stubEnv("DATABASE_URL", "postgres://isolated-test");
    vi.stubEnv("PERSONAL_GIFT_TOKEN_SECRET", "test-only-personal-gift-token-secret");
    expect(getPersonalGiftActions(product)).toEqual({
      create: "/podarki/snezhnyy-shar/create", demo: "/podarki/snezhnyy-shar/demo", salesOpen: false
    });
    vi.stubEnv("SLOVESTO_GIFT_CHECKOUT", "1");
    expect(getPersonalGiftActions(product).salesOpen).toBe(true);
    expect(getPersonalGiftActions({ ...product, settings: { catalog:true, demo:true, creation:true, checkout:false, months:12 } }).salesOpen).toBe(false);
  });

  it("validates the draft independently of photo and checks readiness", () => {
    vi.stubEnv("SLOVESTO_LOCAL_GIFT_PREVIEW", "1");
    const product = getPersonalGiftProduct("snezhnyy-shar")!;
    const draft = { recipient: "Маша", sender: "Андрей", title: "Тепло этой зимы", theme: "evening", main: null };
    const note = { toy: 1, title: "", body: "Первое письмо" };
    expect(product.validateDraft({ ...draft, notes: [note] })).toBe(true);
    expect(product.isReady({ ...draft, notes: [note] })).toBe(false);
    expect(product.isReady({ ...draft, notes: [note, { ...note, toy: 2 }, { ...note, toy: 3 }] })).toBe(true);
    expect(product.validateDraft({ ...draft, notes: [note, note] })).toBe(false);
    expect(product.validateDraft({ ...draft, notes: [{ ...note, body: "я".repeat(501) }] })).toBe(false);
  });

  it("uses the same content rule for every number of filled ornaments", () => {
    vi.stubEnv("SLOVESTO_LOCAL_GIFT_PREVIEW", "1");
    const product = getPersonalGiftProduct("snezhnyy-shar")!;
    const base = { recipient: "Маша", sender: "Андрей", title: "Тепло зимы", theme: "dawn" };
    const main = { enabled: true, title: "", body: "  Тёплое письмо  " };
    for (let count = 0; count <= 7; count++) {
      const notes = Array.from({ length: count }, (_, index) => ({ toy: index + 1, title: "", body: "Послание" }));
      expect(product.validateDraft({ ...base, notes, main: null })).toBe(true);
      expect(product.isReady({ ...base, notes, main: null }), `${count} toy letters`).toBe(count >= 3);
      expect(product.isReady({ ...base, notes, main }), `main and ${count} toy letters`).toBe(true);
      expect(product.isReady({ ...base, notes, main: { ...main, body: " \n\t " } })).toBe(count >= 3);
      expect(product.isReady({ ...base, notes, main: { ...main, enabled: false } })).toBe(count >= 3);
    }
    const notes = [1, 2, 3].map((toy) => ({ toy, title: "Заголовок", body: " \n\t " }));
    expect(product.isReady({ ...base, notes, main: null })).toBe(false);
    expect(product.isReady({ ...base, notes: [], main, title: "  " })).toBe(false);
  });
});
