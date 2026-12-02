import { parseClientTelemetry, reportCriticalError } from "@/lib/telemetry";

describe("telemetry", () => {
  it("restricts homepage counts to fixed page and placement labels without identifiers", () => {
    expect(parseClientTelemetry({ event: "home_create_click", context: {
      placement: "hero", landing_type: "teacher", landing_path: "/private", cardId: "secret",
      utm_source: "private", first_touch_at: "private", referrer_host: "private", ip: "private"
    } })).toEqual({ event: "home_create_click", context: { landing_type: "home", landing_path: "/", placement: "hero" } });
    expect(parseClientTelemetry({ event: "home_page_view", context: { placement: "hero", cardId: "secret" } }))
      .toEqual({ event: "home_page_view", context: { landing_type: "home", landing_path: "/" } });
    expect(parseClientTelemetry({ event: "home_example_click", context: { placement: "private text" } }))
      .toEqual({ event: "home_example_click", context: { landing_type: "home", landing_path: "/" } });
  });
  it("accepts allowlisted events and fields only", () => {
    expect(parseClientTelemetry({
      event: "gift_first_opened",
      context: { cardId: "card_1", route: "gift", message: "private", arbitrary: "no" }
    })).toEqual({ event: "gift_first_opened", context: { cardId: "card_1", route: "gift" } });
  });

  it("redacts private gift paths before persistence", () => {
    expect(parseClientTelemetry({event:"client.unhandled_error",context:{route:"/p/manage/"+ "a".repeat(43)}}))
      .toEqual({event:"client.unhandled_error",context:{route:"/p/[personal-gift]"}});
  });

  it("rejects unknown events", () => {
    expect(parseClientTelemetry({ event: "payment.started", context: {} })).toBeNull();
  });

  it("accepts reveal editor events without retaining draft data", () => {
    expect(parseClientTelemetry({
      event: "REVEAL_EXAMPLE_OPENED",
      context: {
        templateId: "school-scrapbook",
        previewedRevealType: "collect-messages",
        savedRevealType: "envelope",
        source: "reveal_modal",
        manageToken: "private-token",
        greeting: "private greeting"
      }
    })).toEqual({
      event: "REVEAL_EXAMPLE_OPENED",
      context: {
        templateId: "school-scrapbook",
        previewedRevealType: "collect-messages",
        savedRevealType: "envelope",
        source: "reveal_modal"
      }
    });
  });

  it("accepts the teacher landing events and safe attribution fields", () => {
    expect(parseClientTelemetry({
      event: "seo_create_click",
      context: {
        landing_type: "teacher",
        landing_path: "/gruppovaya-otkrytka/uchitelyu",
        placement: "hero",
        template: "school-classic",
        utm_source: "yandex",
        utm_medium: "organic",
        utm_campaign: "teacher",
        referrer_host: "yandex.ru",
        first_touch_at: "2026-08-21T08:00:00.000Z",
        recipientName: "private"
      }
    })).toEqual({
      event: "seo_create_click",
      context: {
        landing_type: "teacher",
        landing_path: "/gruppovaya-otkrytka/uchitelyu",
        placement: "hero",
        template: "school-classic",
        utm_source: "yandex",
        utm_medium: "organic",
        utm_campaign: "teacher",
        referrer_host: "yandex.ru",
        first_touch_at: "2026-08-21T08:00:00.000Z"
      }
    });
  });

  it("keeps safe upload timing fields for photo diagnostics", () => {
    expect(parseClientTelemetry({
      event: "photo_preparation_completed",
      context: {
        cardId: "card_1",
        durationMs: "184",
        originalBytes: "5314542",
        uploadBytes: "1048576",
        optimized: "true",
        fileName: "private-photo.jpg"
      }
    })).toEqual({
      event: "photo_preparation_completed",
      context: {
        cardId: "card_1",
        durationMs: "184",
        originalBytes: "5314542",
        uploadBytes: "1048576",
        optimized: "true"
      }
    });
  });

  it("gives critical errors a searchable id without logging their message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const errorId = await reportCriticalError("database", new Error("private database detail"), { cardId: "card_1" });
    const payload = spy.mock.calls[0][0] as string;

    expect(errorId).toMatch(/^[0-9a-f-]{36}$/);
    expect(payload).toContain(errorId);
    expect(payload).not.toContain("private database detail");
    spy.mockRestore();
  });
});
