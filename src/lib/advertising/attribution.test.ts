import { describe, expect, it, vi } from "vitest";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { ideaPath, IDEAS_PATH, publishedIdeaSlugs } from "@/lib/ideas/published";
import {
  advertisingLandings, buildAdvertisingSnapshot, getCreationPath, parseBrowserAttribution,
  isMetrikaSafePageQuery, metrikaAdvertisingParams, readLandingTouch, readLegacyFirstTouch, updateBrowserAttribution, type BrowserAttribution
} from "./attribution";

const secondArticle = vi.hoisted(() => "/idei/second-published-article");
vi.mock("@/lib/ideas/published", async (importOriginal) => {
  const published = await importOriginal<typeof import("@/lib/ideas/published")>();
  return {
    ...published,
    ideaLandingType: (path: string) => path === secondArticle ? "ideaArticle" : published.ideaLandingType(path)
  };
});

const format = (attribution: BrowserAttribution) => encodeURIComponent(JSON.stringify({
  ...attribution, privacyVersion: LEGAL_VERSIONS.privacy
}));

describe("advertising attribution", () => {
  const now = new Date();
  const day = 86_400_000;
  const consentTill = new Date(+now + day).toISOString();
  const touch = (path: string, query: string, daysAgo: number, referrer = "") =>
    readLandingTouch(path, query, referrer, "https://slovesto.ru", new Date(+now - daysAgo * day))!;

  it.each(Object.values(advertisingLandings))("captures only controlled parameters on %s", (path) => {
    const value = touch(path, "?utm_source=yandex&utm_medium=cpc&utm_campaign=campaign&utm_content=banner&utm_term=teachers&direct_campaign_id=9007199254740993&direct_group_id=25&direct_ad_id=30&yclid=40&ClientID=50&key=private", 1);
    expect(value).toMatchObject({
      landing_path: path, kind: "tagged", utm_source: "yandex", utm_medium: "cpc",
      utm_campaign: "campaign", utm_content: "banner",
      direct_campaign_id: "9007199254740993", direct_group_id: "25", direct_ad_id: "30"
    });
    expect(JSON.stringify(value)).not.toMatch(/40"|50"|private|yclid|ClientID|teachers/);
  });

  it("preserves first touch, separates the last indirect visit and chooses the last Direct touch", () => {
    let state = updateBrowserAttribution(null, touch("/", "?utm_source=yandex&utm_medium=cpc&utm_campaign=first", 7), consentTill);
    state = updateBrowserAttribution(state, touch("/example", "", 6, "https://google.com/search?q=private"), consentTill);
    state = updateBrowserAttribution(state, touch(advertisingLandings.teacher,
      "?utm_source=yandex&utm_medium=cpc&utm_campaign=second&direct_campaign_id=1&direct_group_id=2&direct_ad_id=3", 4), consentTill);
    state = updateBrowserAttribution(state, touch("/example", "", 2, "https://google.com/"), consentTill);
    state = updateBrowserAttribution(state, touch("/", "", 1), consentTill);
    expect(buildAdvertisingSnapshot(format(state), "server_action", "/manage/new")).toMatchObject({
      quality: "complete_tags", entryPoint: "server_action", creationPath: "/manage/new",
      firstTouch: { landing_path: "/", utm_campaign: "first" },
      lastNonDirectTouch: { landing_path: "/example", utm_source: "google" },
      advertisingTouch: { landing_path: advertisingLandings.teacher, utm_campaign: "second", direct_ad_id: "3" }
    });
  });

  it("preserves the catalog entry as first touch through a registered article and product", () => {
    const article = ideaPath(publishedIdeaSlugs.newYear);
    let state = updateBrowserAttribution(null, touch(IDEAS_PATH, "", 2, "https://yandex.ru/search/?text=private"), consentTill);
    state = updateBrowserAttribution(state, touch(article, "", 1, "https://slovesto.ru/idei"), consentTill);
    state = updateBrowserAttribution(state, touch(advertisingLandings.snowGlobe, "", 0), consentTill);
    expect(buildAdvertisingSnapshot(format(state))).toMatchObject({
      firstTouch: { landing_path: IDEAS_PATH, landing_type: "ideasCatalog", utm_medium: "organic", utm_source: "yandex" }
    });
    expect(readLandingTouch("/idei/unpublished", "", "", "https://slovesto.ru", now)).toBeNull();
    expect(readLandingTouch(`${article}/private-path`, "", "", "https://slovesto.ru", now)).toBeNull();
  });

  it("keeps the original source and article after opening a second published article", () => {
    const article = ideaPath(publishedIdeaSlugs.newYear);
    let state = updateBrowserAttribution(null, touch(article, "", 2, "https://google.com/"), consentTill);
    state = updateBrowserAttribution(state, touch(secondArticle, "", 1, `https://slovesto.ru${article}`), consentTill);
    state = updateBrowserAttribution(state, touch(advertisingLandings.snowGlobe, "", 0, `https://slovesto.ru${secondArticle}`), consentTill);
    expect(buildAdvertisingSnapshot(format(state))).toMatchObject({
      firstTouch: { landing_path: article, landing_type: "ideaArticle", utm_medium: "organic", utm_source: "google" },
      lastNonDirectTouch: { landing_path: article, utm_source: "google" }
    });
  });

  it("preserves Direct numeric IDs and separates the first and last campaign from untagged returns", () => {
    const first = touch(advertisingLandings.snowGlobeDemo,
      "?utm_source=yandex&utm_medium=cpc&utm_campaign=717022142&utm_content=9007199254740993", 5);
    const second = touch(advertisingLandings.snowGlobeEditor,
      "?utm_source=yandex&utm_medium=cpc&utm_campaign=717047009&utm_content=120000001&direct_placement=com.block.juggle", 4);
    let state = updateBrowserAttribution(null, first, consentTill);
    state = updateBrowserAttribution(state, second, consentTill);
    state = updateBrowserAttribution(state, touch("/podarki/snezhnyy-shar", "?utm_source=yandex&utm_medium=cpc", 2), consentTill);
    expect(buildAdvertisingSnapshot(format(state))).toMatchObject({
      firstAdvertisingTouch: { direct_campaign_id:"717022142", direct_ad_id:"9007199254740993", direct_source_type:"search" },
      advertisingTouch: { direct_campaign_id:"717047009", direct_source_type:"context", direct_placement:"com.block.juggle" }
    });
  });

  it("allows only structured, nonambiguous fields in the external query", () => {
    const query = metrikaAdvertisingParams("?utm_source=yandex&utm_medium=cpc&utm_campaign=717022142&yclid=12345678"
      + "&utm_content=11&utm_content=22&utm_term=private.person&direct_device=mobile&private=/p/edit/token&email=x@example.test");
    expect(Object.fromEntries(query)).toEqual({ yclid:"12345678",utm_source:"yandex",utm_medium:"cpc",utm_campaign:"717022142",
      direct_campaign_id:"717022142",direct_source_type:"search",direct_device:"mobile" });
  });

  it("permits the known Direct landing formats without adding placement or empty macros to the manual hit", () => {
    const search = "?utm_source=yandex&utm_medium=cpc&utm_campaign=717022142&direct_source_type=search&direct_placement=none&direct_device=desktop&direct_phrase_id=123&direct_retargeting_id=0";
    const context = "?utm_source=yandex&utm_medium=cpc&utm_campaign=717047009&direct_source_type=context&direct_placement=com.block.juggle&direct_device=mobile&direct_phrase_id=0&utm_term=0&direct_retargeting_id=";
    expect(isMetrikaSafePageQuery(search)).toBe(true);
    expect(isMetrikaSafePageQuery(context)).toBe(true);
    expect(isMetrikaSafePageQuery(context + "&token=qa")).toBe(false);
    expect(isMetrikaSafePageQuery(context.replace("com.block.juggle", "name@example.test"))).toBe(false);
    expect(isMetrikaSafePageQuery(context.replace("utm_term=0", "utm_term=private-phrase"))).toBe(false);
    expect(metrikaAdvertisingParams(context).has("direct_placement")).toBe(false);
    expect(metrikaAdvertisingParams(context).has("direct_retargeting_id")).toBe(false);
  });

  it.each([
    ["yandex", "https://ya.ru/", "https://yandex.ru/search/?text=synthetic-phrase"],
    ["google", "https://www.google.com/", "https://www.google.co.uk/search?q=synthetic-phrase"]
  ])("retains the organic provider name for %s without recording the referring URL or search", (source, origin, search) => {
    const landing = advertisingLandings.snowGlobe;
    const expected = { landing_path: landing, landing_type: "snowGlobe", kind: "organic", utm_source: source, utm_medium: "organic" };
    expect(touch(landing, "", 1, origin)).toEqual({ ...expected, at: expect.any(String) });
    expect(touch(landing, "?utm_term=synthetic-phrase", 1, search)).toEqual({ ...expected, at: expect.any(String) });
    expect(touch(landing, "?utm_source=yandex&utm_medium=cpc&utm_term=12345", 1, search)).toMatchObject({
      kind: "tagged", utm_source: "yandex", utm_medium: "cpc", utm_term: "12345"
    });
  });

  it("attributes a recipient link locally without changing Direct or forwarding its marker to Metrika", () => {
    const landing = advertisingLandings.snowGlobe;
    const query = "?from=gift_recipient";
    const referral = touch(landing, query, 0);
    expect(referral).toMatchObject({ kind: "referral", utm_source: "gift_recipient", utm_medium: "referral" });
    expect(touch("/", query, 0).kind).toBe("unknown");
    expect(touch(landing, query + "&from=gift_recipient", 0).kind).toBe("unknown");
    expect(metrikaAdvertisingParams(query).toString()).toBe("");
    expect(isMetrikaSafePageQuery(query)).toBe(false);

    const paid = touch(landing, "?utm_source=yandex&utm_medium=cpc&direct_campaign_id=123", 1);
    const state = updateBrowserAttribution(null, paid, consentTill);
    const returned = buildAdvertisingSnapshot(format(updateBrowserAttribution(state, referral, consentTill)));
    expect(returned.lastNonDirectTouch?.utm_source).toBe("gift_recipient");
    expect(returned.advertisingTouch?.direct_campaign_id).toBe("123");
    const later = updateBrowserAttribution(updateBrowserAttribution(state, referral, consentTill),
      touch("/example", "?utm_source=telegram", 0), consentTill);
    expect(buildAdvertisingSnapshot(format(later))).toMatchObject({
      firstTouch: { utm_source: "yandex" },
      lastNonDirectTouch: { utm_source: "telegram" },
      recipientTouch: { kind: "referral", utm_source: "gift_recipient", landing_path: landing }
    });
  });

  it("expires touches independently and requires current observed consent", () => {
    const old = updateBrowserAttribution(null, touch("/", "?utm_source=yandex&utm_medium=cpc", 91), consentTill);
    const current = updateBrowserAttribution(old, touch("/example", "?utm_source=telegram", 8), consentTill);
    expect(parseBrowserAttribution(format(current), now)).toMatchObject({ firstTouch: { landing_path: "/example" } });
    expect(parseBrowserAttribution(format({ ...current, consentVersion: "expired" }), now)).toBeNull();
    expect(parseBrowserAttribution(format({ ...current, consentVersion: "2026-08-26" }), now)).toBeNull();
    expect(buildAdvertisingSnapshot(undefined, "api")).toMatchObject({ quality: "unknown", entryPoint: "api" });
  });

  it("keeps a Direct touch from a slightly fast browser and caps its timestamp on the server", () => {
    const direct = touch(advertisingLandings.snowGlobe, "?utm_source=yandex&utm_medium=cpc&utm_campaign=717022142", 0);
    const skewed = (offset: number) => format(updateBrowserAttribution(null, {
      ...direct, at: new Date(+now + offset).toISOString()
    }, consentTill));
    expect(parseBrowserAttribution(skewed(500), now)?.advertisingTouch).toMatchObject({
      direct_campaign_id: "717022142", at: now.toISOString()
    });
    expect(parseBrowserAttribution(skewed(60_001), now)).toBeNull();
  });

  it("imports the allowed legacy fields without creating an advertising touch", () => {
    const old = readLegacyFirstTouch(JSON.stringify({
      landing_type: "home", landing_path: "/", first_touch_at: new Date(+now - day).toISOString(),
      utm_source: "yandex", utm_medium: "cpc", utm_campaign: "prior",
      utm_term: "ignored", direct_ad_id: "123", referrer_host: "private.example", yclid: "123"
    }), now);
    const state = updateBrowserAttribution(null, touch("/example", "", 0), consentTill, old);
    const snapshot = buildAdvertisingSnapshot(format(state), "api");
    expect(snapshot.quality).toBe("first_touch_only");
    expect(snapshot.advertisingTouch).toBeUndefined();
    expect(snapshot.lastNonDirectTouch).toBeUndefined();
    expect(snapshot.firstTouch).toEqual({
      landing_type: "home", landing_path: "/", at: old?.at, kind: "tagged",
      utm_source: "yandex", utm_medium: "cpc", utm_campaign: "prior"
    });
  });

  it.each([-1, 91])("rejects a legacy first touch outside the attribution window (%d days ago)", (daysAgo) => {
    expect(readLegacyFirstTouch(JSON.stringify({
      landing_type: "home", landing_path: "/", first_touch_at: new Date(+now - daysAgo * day).toISOString()
    }), now)).toBeUndefined();
  });

  it("discards private routes and unvalidated values", () => {
    expect(readLandingTouch("/manage/token", "?utm_source=yandex", "", "https://slovesto.ru", now)).toBeNull();
    const value = touch("/example", "?utm_source=https%3A%2F%2Fexample.com&utm_term=foo%40example.com&direct_campaign_id=bad", 1);
    expect(value).toEqual({ landing_path: "/example", landing_type: "example", at: value.at, kind: "unknown" });
    expect(getCreationPath(new Headers({ host: "slovesto.ru", referer: "https://slovesto.ru/manage/token" }))).toBeUndefined();
  });
});
