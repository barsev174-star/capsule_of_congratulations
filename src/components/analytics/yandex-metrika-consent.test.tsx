import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }));

import {
  ANALYTICS_CONSENT_STORAGE_KEY,
  ANALYTICS_PREFERENCES_EVENT,
  YANDEX_METRIKA_ID,
  YandexMetrikaConsent
} from "./yandex-metrika-consent";
import { readAnalyticsConsent, saveAnalyticsConsent } from "@/lib/client-analytics-consent";
import { ensureCurrentLandingFirstTouch, removeFirstTouchCookie } from "@/lib/client-landing-attribution";
import { ADVERTISING_COOKIE, parseBrowserAttribution } from "@/lib/advertising/attribution";
import { FIRST_TOUCH_COOKIE_NAME } from "@/lib/landing-attribution";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { METRIKA_VISIT_COOKIE, METRIKA_VISIT_PATH } from "@/lib/advertising/metrika-visit";

type TestWindow = Window & {
  ym?: ((...args: unknown[]) => void) & { a?: unknown[][] };
  __slovestoMetrikaInitialized?: boolean;
  disableYaCounter111957811?: boolean;
};

const testWindow = () => window as TestWindow;
const visitRequests = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === METRIKA_VISIT_PATH);
const privacyRequests = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === "/api/analytics/metrika-privacy");
const getCookie = (name: string) => document.cookie.split("; ").find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);

const storePreviousConsent = () => {
  const decidedAt = new Date(Date.now() - 86_400_000).toISOString();
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, JSON.stringify({
    decision: "accepted", consentVersion: "2026-12-02", privacyVersion: LEGAL_VERSIONS.privacy, decidedAt, expiresAt
  }));
  const legacy = {
    landing_type: "teacher", landing_path: "/gruppovaya-otkrytka/uchitelyu", first_touch_at: decidedAt,
    utm_source: "telegram", utm_medium: "social", utm_campaign: "original"
  };
  document.cookie = `${FIRST_TOUCH_COOKIE_NAME}=${encodeURIComponent(JSON.stringify(legacy))}; Path=/`;
  return legacy;
};

describe("YandexMetrikaConsent", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 }))));
    navigation.pathname = "/";
    window.history.replaceState({}, "", "/");
    window.localStorage.clear();
    document.querySelectorAll("script[data-yandex-metrika]").forEach((script) => script.remove());
    delete testWindow().ym;
    delete testWindow().__slovestoMetrikaInitialized;
    delete testWindow().disableYaCounter111957811;
    removeFirstTouchCookie();
    document.cookie = "_ym_uid=; Max-Age=0; Path=/";
    document.cookie = `${METRIKA_VISIT_COOKIE}=; Max-Age=0; Path=/`;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("does not load the counter before explicit consent", async () => {
    render(<YandexMetrikaConsent />);
    expect(await screen.findByRole("heading", { name: "Помочь нам улучшать Slovesto?" })).toBeInTheDocument();
    await waitFor(() => expect(testWindow().disableYaCounter111957811).toBe(true));
    expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports only the privacy outcome once after consent and leaves the SDK blocked", async () => {
    window.history.replaceState({}, "", "/?token=synthetic-secret");
    const { rerender } = render(<YandexMetrikaConsent />);
    const accept = await screen.findByRole("button", { name: "Разрешить" });
    expect(privacyRequests()).toHaveLength(0);
    await userEvent.click(accept);
    await waitFor(() => expect(privacyRequests()).toEqual([["/api/analytics/metrika-privacy", {
      method: "POST", body: "page_query", referrerPolicy: "no-referrer", keepalive: true
    }]]));
    expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
    navigation.pathname = "/example";
    window.history.replaceState({}, "", "/example");
    rerender(<YandexMetrikaConsent />);
    expect(privacyRequests()).toHaveLength(1);
  });

  it("asks again and reuses the previous first touch only after the new choice", async () => {
    const legacy = storePreviousConsent();
    document.cookie = `${ADVERTISING_COOKIE}=obsolete; Path=/`;
    window.history.replaceState({}, "", "/?utm_source=yandex&utm_medium=cpc&direct_ad_id=42&yclid=123&ClientID=456");
    render(<YandexMetrikaConsent />);
    const accept = await screen.findByRole("button", { name: "Разрешить" });
    await waitFor(() => expect(getCookie(ADVERTISING_COOKIE)).toBeUndefined());
    expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
    expect(decodeURIComponent(getCookie(FIRST_TOUCH_COOKIE_NAME) ?? "")).toContain("original");

    await userEvent.click(accept);
    expect(parseBrowserAttribution(getCookie(ADVERTISING_COOKIE))).toMatchObject({
      consentVersion: LEGAL_VERSIONS.analyticsConsent,
      firstTouch: { landing_path: legacy.landing_path, at: legacy.first_touch_at, utm_campaign: "original" },
      lastNonDirectTouch: { landing_path: "/", direct_ad_id: "42" },
      advertisingTouch: { landing_path: "/", direct_ad_id: "42" }
    });
    expect(decodeURIComponent(getCookie(ADVERTISING_COOKIE) ?? "")).not.toMatch(/yclid|ClientID/);
  });

  it("discards the previous first touch when the visitor declines the new choice", async () => {
    storePreviousConsent();
    render(<YandexMetrikaConsent />);
    await userEvent.click(await screen.findByRole("button", { name: "Не использовать" }));
    expect(readAnalyticsConsent()).toBe("declined");
    expect(getCookie(FIRST_TOUCH_COOKIE_NAME)).toBeUndefined();
    expect(getCookie(ADVERTISING_COOKIE)).toBeUndefined();
    expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
    act(() => window.dispatchEvent(new Event(ANALYTICS_PREFERENCES_EVENT)));
    await userEvent.click(await screen.findByRole("button", { name: "Разрешить" }));
    expect(parseBrowserAttribution(getCookie(ADVERTISING_COOKIE))).toMatchObject({ firstTouch: { landing_path: "/" } });
  });

  it("captures a direct example landing after late consent and clears it on withdrawal", async () => {
    navigation.pathname = "/example";
    window.history.replaceState({}, "", "/example?utm_source=yandex&utm_medium=cpc&direct_ad_id=42&yclid=123");
    render(<YandexMetrikaConsent />);
    expect(getCookie(ADVERTISING_COOKIE)).toBeUndefined();
    await userEvent.click(await screen.findByRole("button", { name: "Разрешить" }));
    expect(parseBrowserAttribution(getCookie(ADVERTISING_COOKIE))).toMatchObject({
      firstTouch: { landing_path: "/example" }, advertisingTouch: { direct_ad_id: "42" }
    });
    expect(getCookie(ADVERTISING_COOKIE)).not.toContain("yclid");
    expect(document.querySelector("script[data-yandex-metrika]")).not.toBeNull();
    act(() => window.dispatchEvent(new Event(ANALYTICS_PREFERENCES_EVENT)));
    await userEvent.click(await screen.findByRole("button", { name: "Не использовать" }));
    expect(getCookie(ADVERTISING_COOKIE)).toBeUndefined();
  });

  it("captures the original click and ClientID and keeps its binding through a direct example visit", async () => {
    window.history.replaceState({}, "", "/?yclid=123456789");
    const { rerender } = render(<YandexMetrikaConsent />);
    await userEvent.click(await screen.findByRole("button", { name: "Разрешить" }));
    const binding = getCookie(METRIKA_VISIT_COOKIE)!;
    const [grant, visit] = binding.split(".");
    const calls = () => visitRequests().map(([url, options]) => ({
      url, body: JSON.parse(String(options?.body)), referrerPolicy: options?.referrerPolicy
    }));
    expect(calls()).toEqual([{
      url: METRIKA_VISIT_PATH, body: expect.objectContaining({ grant, visit, direct: true, yclid: "123456789" }),
      referrerPolicy: "no-referrer"
    }]);
    const commands = testWindow().ym!.a!;
    const getClientId = commands.findIndex((args) => args[1] === "getClientID");
    expect(getClientId).toBeGreaterThan(commands.findIndex((args) => args[1] === "init"));
    expect(getClientId).toBeGreaterThan(commands.findIndex((args) => args[1] === "hit"));
    const receive = commands[getClientId][2] as (value: string) => void;
    receive("222222222");
    expect(calls()[1].body).toMatchObject({ grant, visit, yclid: "123456789", clientId: "222222222" });
    expect(document.cookie).not.toMatch(/123456789|222222222/);

    navigation.pathname = "/example";
    window.history.replaceState({}, "", "/example");
    rerender(<YandexMetrikaConsent />);
    expect(getCookie(METRIKA_VISIT_COOKIE)).toBe(binding);
    expect(calls()).toHaveLength(2);

    act(() => window.dispatchEvent(new Event(ANALYTICS_PREFERENCES_EVENT)));
    await userEvent.click(await screen.findByRole("button", { name: "Не использовать" }));
    expect(getCookie(METRIKA_VISIT_COOKIE)).toBeUndefined();
    expect(calls()[2].body).toEqual({ withdraw: grant });
    receive("333333333");
    expect(calls()).toHaveLength(3);
  });

  it("retries server withdrawal when connectivity is restored", async () => {
    saveAnalyticsConsent("accepted");
    render(<YandexMetrikaConsent />);
    await waitFor(() => expect(visitRequests()).toHaveLength(1));
    expect(privacyRequests()[0]?.[1]?.body).toBe("allowed");
    const token = getCookie(METRIKA_VISIT_COOKIE)!.split(".")[0];
    vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
    act(() => window.dispatchEvent(new Event(ANALYTICS_PREFERENCES_EVENT)));
    await userEvent.click(await screen.findByRole("button", { name: "Не использовать" }));
    expect(visitRequests()).toHaveLength(2);
    act(() => window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(visitRequests()).toHaveLength(3));
    expect(vi.mocked(fetch).mock.lastCall?.[1]?.body).toBe(JSON.stringify({ withdraw: token }));
  });

  it("does not run the external SDK if it could read a private referrer", async () => {
    const referrer = vi.spyOn(document, "referrer", "get").mockReturnValue(window.location.origin + "/manage/private?token=hidden");
    try {
      saveAnalyticsConsent("accepted");
      render(<YandexMetrikaConsent />);
      await waitFor(() => expect(fetch).toHaveBeenCalled());
      expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
      expect(testWindow().ym).toBeUndefined();
    } finally {
      referrer.mockRestore();
    }
  });

  it("retains validated attribution locally without starting the SDK on a page with private parameters", async () => {
    navigation.pathname = "/podarki/snezhnyy-shar/demo";
    window.history.replaceState({}, "", navigation.pathname
      + "?utm_source=yandex&utm_medium=cpc&utm_campaign=717047009&yclid=123456789&token=secret&utm_term=name@example.test");
    render(<YandexMetrikaConsent />);
    expect(testWindow().ym).toBeUndefined();
    await userEvent.click(await screen.findByRole("button", { name: "Разрешить" }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(JSON.parse(String(vi.mocked(fetch).mock.lastCall?.[1]?.body))).toMatchObject({ yclid: "123456789" });
    expect(parseBrowserAttribution(getCookie(ADVERTISING_COOKIE))?.advertisingTouch?.direct_source_type).toBe("context");
    expect(vi.mocked(fetch).mock.lastCall?.[1]?.body).not.toMatch(/token|secret|example\.test/);
    expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
  });

  it("does not load the SDK after an in-app transition from an unsafe document", async () => {
    const navigationEntry = vi.spyOn(window.performance, "getEntriesByType").mockReturnValue([
      { name: window.location.origin + "/?token=hidden" } as PerformanceEntry
    ]);
    try {
      saveAnalyticsConsent("accepted");
      render(<YandexMetrikaConsent />);
      await waitFor(() => expect(fetch).toHaveBeenCalled());
      expect(testWindow().ym).toBeUndefined();
    } finally {
      navigationEntry.mockRestore();
    }
  });

  it("keeps the validated placement in first-party attribution and removes it before the external SDK starts", async () => {
    navigation.pathname = "/podarki/snezhnyy-shar";
    window.history.replaceState({}, "", navigation.pathname + "?utm_source=yandex&utm_medium=cpc&utm_campaign=717047009"
      + "&yclid=123456789&direct_placement=com.block.juggle&direct_phrase_id=0");
    render(<YandexMetrikaConsent />);
    await userEvent.click(await screen.findByRole("button", { name: "Разрешить" }));
    await waitFor(() => expect(document.querySelector("script[data-yandex-metrika]")).not.toBeNull());
    expect(parseBrowserAttribution(getCookie(ADVERTISING_COOKIE))?.advertisingTouch?.direct_placement).toBe("com.block.juggle");
    expect(window.location.search).toContain("yclid=123456789");
    expect(window.location.search).not.toMatch(/direct_placement|direct_phrase_id/);
  });

  it("keeps Metrika disabled after refusal", async () => {
    const user = userEvent.setup();
    render(<YandexMetrikaConsent />);
    await user.click(await screen.findByRole("button", { name: "Не использовать" }));
    expect(readAnalyticsConsent()).toBe("declined");
    expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
    expect(testWindow().disableYaCounter111957811).toBe(true);
  });

  it("loads a privacy-restricted counter and sends a sanitized page hit after consent", async () => {
    const user = userEvent.setup();
    render(<YandexMetrikaConsent />);
    await user.click(await screen.findByRole("button", { name: "Разрешить" }));

    await waitFor(() => expect(document.querySelector("script[data-yandex-metrika]")).not.toBeNull());
    const script = document.querySelector("script[data-yandex-metrika]") as HTMLScriptElement;
    expect(script.src).toBe(`https://mc.yandex.ru/metrika/tag.js?id=${YANDEX_METRIKA_ID}`);
    expect(readAnalyticsConsent()).toBe("accepted");
    expect(JSON.parse(window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY) ?? "{}")).toMatchObject({
      decision: "accepted",
      consentVersion: LEGAL_VERSIONS.analyticsConsent,
      privacyVersion: LEGAL_VERSIONS.privacy
    });
    expect(testWindow().disableYaCounter111957811).toBe(false);
    expect(testWindow().ym?.a).toEqual(expect.arrayContaining([
      [YANDEX_METRIKA_ID, "init", expect.objectContaining({
        defer: true,
        webvisor: false,
        clickmap: false,
        ecommerce: false,
        trackLinks: false,
        sendTitle: false,
        disableYtm: true,
        ssr: false
      })],
      [YANDEX_METRIKA_ID, "hit", expect.stringMatching(/^http:\/\/localhost(?::\d+)?\/$/), expect.any(Object)]
    ]));
  });

  it("never offers or loads analytics outside the public marketing pages", async () => {
    navigation.pathname = "/join/private-slug";
    saveAnalyticsConsent("accepted");
    render(<YandexMetrikaConsent />);
    await waitFor(() => expect(testWindow().disableYaCounter111957811).toBe(true));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
  });

  it("reopens preferences and lets a visitor revoke a previous choice", async () => {
    const user = userEvent.setup();
    saveAnalyticsConsent("accepted");
    render(<YandexMetrikaConsent />);
    await waitFor(() => expect(document.querySelector("script[data-yandex-metrika]")).not.toBeNull());
    document.cookie = "slv_first_touch=test; Path=/";
    document.cookie = "_ym_uid=test; Path=/";
    window.localStorage.setItem("_ym_test", "test");
    window.dispatchEvent(new Event(ANALYTICS_PREFERENCES_EVENT));
    await user.click(await screen.findByRole("button", { name: "Не использовать" }));
    expect(readAnalyticsConsent()).toBe("declined");
    expect(testWindow().disableYaCounter111957811).toBe(true);
    expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
    expect(document.cookie).not.toContain("slv_first_touch=");
    expect(document.cookie).not.toContain("_ym_uid=");
    expect(window.localStorage.getItem("_ym_test")).toBeNull();
  });

  it("does not trust the legacy unversioned consent value", async () => {
    window.localStorage.setItem("slovesto_analytics_consent_v1", "accepted");
    render(<YandexMetrikaConsent />);
    expect(await screen.findByRole("heading", { name: "Помочь нам улучшать Slovesto?" })).toBeInTheDocument();
    expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
  });

  it("preserves the original campaign during hydration and disables the counter on private routes", async () => {
    window.history.replaceState({}, "", "/?utm_source=telegram&utm_campaign=launch");
    saveAnalyticsConsent("accepted");
    ensureCurrentLandingFirstTouch();
    const firstCookie = getCookie("slv_first_touch");
    window.history.replaceState({}, "", "/?utm_source=yandex&utm_medium=cpc");
    const { rerender } = render(<YandexMetrikaConsent />);
    await waitFor(() => expect(testWindow().disableYaCounter111957811).toBe(false));
    expect(getCookie("slv_first_touch")).toBe(firstCookie);
    expect(parseBrowserAttribution(getCookie(ADVERTISING_COOKIE))).toMatchObject({
      firstTouch: { utm_source: "telegram" },
      lastNonDirectTouch: { utm_source: "yandex" }
    });
    expect(testWindow().ym?.a?.filter((args) => args[1] === "hit")).toHaveLength(1);
    navigation.pathname = "/manage/private";
    window.history.replaceState({}, "", navigation.pathname);
    rerender(<YandexMetrikaConsent />);
    expect(testWindow().disableYaCounter111957811).toBe(true);
    expect(testWindow().ym).toBeUndefined();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    navigation.pathname = "/";
    window.history.replaceState({}, "", "/");
    rerender(<YandexMetrikaConsent />);
    expect(testWindow().disableYaCounter111957811).toBe(false);
    expect(getCookie("slv_first_touch")).toBe(firstCookie);
    expect(testWindow().ym?.a?.filter((args) => args[1] === "hit")).toHaveLength(1);
  });

  it("captures homepage UTM when consent is given after the page has loaded", async () => {
    window.history.replaceState({}, "", "/?utm_source=telegram&utm_campaign=launch");
    render(<YandexMetrikaConsent />);
    expect(document.cookie).not.toContain("slv_first_touch=");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Разрешить" }));
    expect(decodeURIComponent(document.cookie)).toContain('"utm_campaign":"launch"');
    expect(testWindow().ym).toBeUndefined();
  });

  it.each(["/gruppovaya-otkrytka/uchitelyu", "/gruppovaya-otkrytka/vospitatelyu", "/gruppovaya-otkrytka/kollege", "/gruppovaya-otkrytka/den-rozhdeniya"])("asks for consent on a direct visit to %s", async (pathname) => {
    navigation.pathname = pathname;
    window.history.replaceState({}, "", pathname);
    render(<YandexMetrikaConsent />);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(document.querySelector("script[data-yandex-metrika]")).toBeNull();
  });

  it("honors a refusal saved in another tab", async () => {
    saveAnalyticsConsent("accepted");
    render(<YandexMetrikaConsent />);
    await waitFor(() => expect(testWindow().disableYaCounter111957811).toBe(false));
    saveAnalyticsConsent("declined");
    window.dispatchEvent(new StorageEvent("storage", { key: ANALYTICS_CONSENT_STORAGE_KEY }));
    await waitFor(() => expect(document.querySelector("script[data-yandex-metrika]")).toBeNull());
    expect(document.cookie).not.toContain("slv_first_touch=");
  });
});
