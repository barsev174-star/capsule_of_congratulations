import { afterEach, describe, expect, it, vi } from "vitest";
import { getConfiguredSupportNotificationChannels, sendSupportNotification } from "./notifications";
import type { ClaimedSupportNotification } from "./types";

const delivery: ClaimedSupportNotification = {
  id: "delivery-1",
  supportRequestId: "11111111-1111-4111-8111-111111111111",
  channel: "email",
  status: "sending",
  attemptCount: 1,
  nextAttemptAt: "2026-08-09T00:00:00.000Z",
  lockedAt: "2026-08-09T00:00:00.000Z",
  lastError: null,
  sentAt: null,
  createdAt: "2026-08-09T00:00:00.000Z",
  updatedAt: "2026-08-09T00:00:00.000Z",
  request: {
    id: "11111111-1111-4111-8111-111111111111",
    category: "problem",
    contactName: "Анна <тест>",
    email: "anna@example.com",
    message: "Не работает <кнопка>",
    source: "support_page",
    status: "new",
    createdAt: "2026-08-09T00:00:00.000Z",
    updatedAt: "2026-08-09T00:00:00.000Z"
  }
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("support notifications", () => {
  it("always enables only email even if obsolete Telegram variables exist", () => {
    expect(getConfiguredSupportNotificationChannels()).toEqual(["email"]);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "token");
    vi.stubEnv("TELEGRAM_SUPPORT_CHAT_ID", "174");
    expect(getConfiguredSupportNotificationChannels()).toEqual(["email"]);
  });

  it("sends the notification to support and keeps the contact and message in the admin panel", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("EMAIL_PROVIDER", "postbox");
    vi.stubEnv("YANDEX_POSTBOX_ACCESS_KEY_ID", "access-key-id");
    vi.stubEnv("YANDEX_POSTBOX_SECRET_ACCESS_KEY", "secret-key");
    vi.stubEnv("EMAIL_FROM", "Slovesto <hello@slovesto.ru>");
    vi.stubEnv("SUPPORT_NOTIFICATION_EMAIL", "support@slovesto.ru");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await sendSupportNotification(delivery);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.Destination.ToAddresses).toEqual(["support@slovesto.ru"]);
    expect(body.ReplyToAddresses).toBeUndefined();
    expect(body.Content.Simple.Body.Html.Data).toContain("/admin/support?request=" + delivery.request.id);
    expect(body.Content.Simple.Body.Html.Data).not.toContain(delivery.request.email);
    expect(body.Content.Simple.Body.Text.Data).not.toContain(delivery.request.message);
  });

});
