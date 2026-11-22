import { describe, expect, it } from "vitest";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import {
  advertisingLandings, buildAdvertisingSnapshot, getCreationPath, parseBrowserAttribution,
  readLandingTouch, readLegacyFirstTouch, updateBrowserAttribution, type BrowserAttribution
} from "./attribution";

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
      utm_campaign: "campaign", utm_content: "banner", utm_term: "teachers",
      direct_campaign_id: "9007199254740993", direct_group_id: "25", direct_ad_id: "30"
    });
    expect(JSON.stringify(value)).not.toMatch(/40"|50"|private|yclid|ClientID/);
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

  it("expires touches independently and requires current observed consent", () => {
    const old = updateBrowserAttribution(null, touch("/", "?utm_source=yandex&utm_medium=cpc", 91), consentTill);
    const current = updateBrowserAttribution(old, touch("/example", "?utm_source=telegram", 8), consentTill);
    expect(parseBrowserAttribution(format(current), now)).toMatchObject({ firstTouch: { landing_path: "/example" } });
    expect(parseBrowserAttribution(format({ ...current, consentVersion: "expired" }), now)).toBeNull();
    expect(parseBrowserAttribution(format({ ...current, consentVersion: "2026-08-26" }), now)).toBeNull();
    expect(buildAdvertisingSnapshot(undefined, "api")).toMatchObject({ quality: "unknown", entryPoint: "api" });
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
