import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { ideaLandingType } from "@/lib/ideas/published";
import { landingPaths, parseLandingAttribution } from "@/lib/landing-attribution";
import { readMetrikaIdentifier } from "./metrika-visit";

export const ADVERTISING_COOKIE = "slv_advertising_touch";
export const EXAMPLE_LANDING_PATH = "/example";
export const advertisingLandings = {
  ...landingPaths, example: EXAMPLE_LANDING_PATH,
  personalGifts: "/podarki", snowGlobe: "/podarki/snezhnyy-shar",
  snowGlobeDemo: "/podarki/snezhnyy-shar/demo", snowGlobeEditor: "/podarki/snezhnyy-shar/create"
} as const;
const allowedPaths = new Set<string>(Object.values(advertisingLandings));
const creationPaths = new Set([...allowedPaths, "/manage/new", "/create"]);
const getWindowDays = () => {
  const configured = Number(process.env.NEXT_PUBLIC_ADVERTISING_ATTRIBUTION_DAYS);
  return Number.isInteger(configured) && configured >= 1 && configured <= 365 ? configured : 90;
};
export const advertisingWindowSeconds = () => getWindowDays() * 86_400;
export const isAdvertisingLanding = (path: string) => allowedPaths.has(path) || Boolean(ideaLandingType(path));

const utmKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
const coreDirectKeys = ["direct_campaign_id", "direct_group_id", "direct_ad_id"] as const;
const directIds = [...coreDirectKeys, "direct_phrase_id", "direct_retargeting_id"] as const;
const directCategories = { direct_source_type: ["search", "context"], direct_device: ["desktop", "mobile", "tablet"] } as const;
type Tags = Partial<Record<(typeof utmKeys)[number] | (typeof directIds)[number] |
  keyof typeof directCategories | "direct_placement", string>>;
const numericTag = /^[1-9]\d{0,19}$/;
const directPlacement = /^(?:[a-z][a-z\d-]{0,30}\.)+[a-z][a-z\d-]{0,30}$/i;
const isDirectPlacement = (value: string) => value.length <= 95 && directPlacement.test(value) && !/\d{7,}/.test(value);
const snowGlobeChannels: Record<string, string> = { "717022142": "search", "717047009": "context" };
type RecordValue = Record<string, unknown>;

export type AdvertisingTouch = Tags & {
  landing_path: string;
  landing_type: keyof typeof advertisingLandings | NonNullable<ReturnType<typeof ideaLandingType>>;
  at: string;
  kind: "unknown" | "organic" | "referral" | "tagged";
};

export type BrowserAttribution = {
  firstTouch: AdvertisingTouch;
  recipientTouch?: AdvertisingTouch;
  lastNonDirectTouch?: AdvertisingTouch;
  firstAdvertisingTouch?: AdvertisingTouch;
  advertisingTouch?: AdvertisingTouch;
  consentVersion: string;
  consentExpiresAt: string;
};

export type AdvertisingSnapshot = {
  version: 1;
  model: "last_tagged_direct";
  quality: "unknown" | "first_touch_only" | "partial" | "complete_tags";
  creationPath?: string;
  entryPoint?: "server_action" | "api";
  consentObserved?: true;
  consentVersion?: string;
  firstTouch?: AdvertisingTouch;
  recipientTouch?: AdvertisingTouch;
  lastNonDirectTouch?: AdvertisingTouch;
  firstAdvertisingTouch?: AdvertisingTouch;
  advertisingTouch?: AdvertisingTouch;
};

const asRecord = (value: unknown): RecordValue | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;

const readTags = (get: (key: string) => unknown): Tags => {
  const tags: Tags = {};
  const yandex = String(get("utm_source") ?? "").toLowerCase() === "yandex" &&
    String(get("utm_medium") ?? "").toLowerCase() === "cpc";
  for (const key of directIds) {
    const value = get(key);
    if (typeof value === "string" && numericTag.test(value)) tags[key] = value;
  }
  for (const key of utmKeys) {
    const value = get(key);
    if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(value)) continue;
    if (key === "utm_term" && !(yandex && numericTag.test(value))) continue;
    if (/[A-Za-z0-9_-]{43}/.test(value)) continue; // Private gift capabilities must never become campaign labels.
    const directNumericUtm = yandex && key !== "utm_source" && key !== "utm_medium" && numericTag.test(value);
    if (/\d{7,}/.test(value) && !directNumericUtm && !directIds.some((directKey) => tags[directKey] === value)) continue;
    tags[key] = key === "utm_source" || key === "utm_medium" ? value.toLowerCase() : value;
  }
  if (yandex) {
    if (!tags.direct_campaign_id && tags.utm_campaign && numericTag.test(tags.utm_campaign)) tags.direct_campaign_id = tags.utm_campaign;
    if (!tags.direct_ad_id && tags.utm_content && numericTag.test(tags.utm_content)) tags.direct_ad_id = tags.utm_content;
    for (const [key, values] of Object.entries(directCategories) as [keyof typeof directCategories, readonly string[]][]) {
      const value = get(key);
      if (typeof value === "string" && values.includes(value)) tags[key] = value;
    }
    const campaignChannel = snowGlobeChannels[tags.direct_campaign_id ?? ""];
    if (!tags.direct_source_type && campaignChannel) tags.direct_source_type = campaignChannel;
    const placement = get("direct_placement");
    if (tags.direct_source_type === "context" && typeof placement === "string" && isDirectPlacement(placement)) {
      tags.direct_placement = placement.toLowerCase();
    }
  }
  return tags;
};

// Keep only structured advertising identifiers in the external page hit.
export function metrikaAdvertisingParams(search: string): URLSearchParams {
  const input = new URLSearchParams(search);
  const get = (key: string) => input.getAll(key).length === 1 ? input.get(key) : null;
  const tags = readTags(get);
  const safe = new URLSearchParams();
  const yclid = readMetrikaIdentifier(get("yclid"));
  if (yclid) safe.set("yclid", yclid);
  if (tags.utm_source !== "yandex" || tags.utm_medium !== "cpc") return safe;
  safe.set("utm_source", "yandex");
  safe.set("utm_medium", "cpc");
  for (const key of ["utm_campaign", "utm_content", "utm_term", ...directIds] as const) {
    const value = tags[key];
    if (value && numericTag.test(value)) safe.set(key, value);
  }
  for (const key of ["direct_source_type", "direct_device"] as const) {
    const value = tags[key];
    if (value) safe.set(key, value);
  }
  return safe;
}

export function isMetrikaSafePageQuery(search: string): boolean {
  const raw = new URLSearchParams(search);
  const safe = metrikaAdvertisingParams(search);
  const isDirect = safe.get("utm_source") === "yandex" && safe.get("utm_medium") === "cpc";
  return [...raw].every(([key, value]) => {
    if (raw.getAll(key).length !== 1) return false;
    if (safe.get(key) === value) return true;
    if (!isDirect) return false;
    if (key === "direct_placement") {
      return value === "" || value === "none" || (safe.get("direct_source_type") === "context" && isDirectPlacement(value));
    }
    return (key === "utm_term" || key === "direct_phrase_id" || key === "direct_retargeting_id") && (value === "" || value === "0");
  });
}

const landingType = (path: string) =>
  ideaLandingType(path) ?? (Object.keys(advertisingLandings) as (keyof typeof advertisingLandings)[])
    .find((key) => advertisingLandings[key] === path);

const isTaggedDirect = (touch: AdvertisingTouch) =>
  touch.utm_source?.toLowerCase() === "yandex" && touch.utm_medium?.toLowerCase() === "cpc";

export function readLandingTouch(path: string, search: string, externalReferrer: string, siteOrigin: string, now: Date): AdvertisingTouch | null {
  const type = landingType(path);
  if (!type) return null;
  const params = new URLSearchParams(search);
  const tags = readTags((key) => params.getAll(key).length === 1 ? params.get(key) : null);
  const touch: AdvertisingTouch = { landing_path: path, landing_type: type, at: now.toISOString(), kind: "unknown", ...tags };
  if (Object.keys(tags).length) return { ...touch, kind: "tagged" };
  const entry = params.getAll("from");
  if (path === advertisingLandings.snowGlobe && entry.length === 1 && entry[0] === "gift_recipient") {
    return { ...touch, kind: "referral", utm_source: "gift_recipient", utm_medium: "referral" };
  }
  try {
    const referrer = new URL(externalReferrer);
    if (!["http:", "https:"].includes(referrer.protocol) ||
        referrer.hostname.replace(/^www\./, "") === new URL(siteOrigin).hostname.replace(/^www\./, "")) return touch;
    const host = referrer.hostname.toLowerCase().replace(/^www\./, "");
    if (/^(?:yandex\.(?:ru|com|kz|by|uz|com\.tr)|ya\.ru)$/.test(host)) {
      return { ...touch, kind: "organic", utm_source: "yandex", utm_medium: "organic" };
    }
    if (/^google\.(?:com|ru|[a-z]{2}|co\.[a-z]{2})$/.test(host)) {
      return { ...touch, kind: "organic", utm_source: "google", utm_medium: "organic" };
    }
    return { ...touch, kind: "referral", utm_source: "referral", utm_medium: "referral" };
  } catch {
    return touch;
  }
}

function parseTouch(value: unknown, now: Date): AdvertisingTouch | undefined {
  const raw = asRecord(value);
  if (!raw || typeof raw.landing_path !== "string" || typeof raw.at !== "string") return;
  const type = landingType(raw.landing_path);
  const time = Date.parse(raw.at);
  const kind = raw.kind;
  if (!type || type !== raw.landing_type || !Number.isFinite(time) ||
      time > now.getTime() + 60_000 || time < now.getTime() - advertisingWindowSeconds() * 1_000 ||
      (kind !== "unknown" && kind !== "tagged" && kind !== "referral" && kind !== "organic")) return;
  return { landing_path: raw.landing_path, landing_type: type, at: new Date(Math.min(time, now.getTime())).toISOString(), kind,
    ...readTags((key) => raw[key]) };
}

export function readLegacyFirstTouch(value: string | undefined, now: Date): AdvertisingTouch | undefined {
  const legacy = parseLandingAttribution(value);
  const first = legacy && parseTouch({ ...legacy, at: legacy.first_touch_at, kind: "tagged" }, now);
  if (!first) return;
  if (first.utm_medium === "organic" || first.utm_medium === "referral") {
    return { ...first, kind: first.utm_medium };
  }
  return { ...first, kind: first.utm_source || first.utm_medium || first.utm_campaign ? "tagged" : "unknown" };
}

export const isGiftRecipientLanding = (path: string, search: string) => {
  const entry = new URLSearchParams(search).getAll("from");
  return path === advertisingLandings.snowGlobe && entry.length === 1 && entry[0] === "gift_recipient";
};

const recipientReferral = (touch?: AdvertisingTouch): AdvertisingTouch | undefined =>
  touch?.kind === "referral" && touch.landing_path === advertisingLandings.snowGlobe &&
  touch.utm_source === "gift_recipient" && touch.utm_medium === "referral"
    ? { kind: "referral", landing_path: touch.landing_path, landing_type: "snowGlobe", at: touch.at,
        utm_source: "gift_recipient", utm_medium: "referral" }
    : undefined;

export function parseBrowserAttribution(value: string | undefined, now = new Date()): BrowserAttribution | null {
  if (!value || value.length > 3_800) return null;
  try {
    const raw = asRecord(JSON.parse(value.startsWith("%") ? decodeURIComponent(value) : value));
    if (!raw || raw.consentVersion !== LEGAL_VERSIONS.analyticsConsent || raw.privacyVersion !== LEGAL_VERSIONS.privacy ||
        typeof raw.consentExpiresAt !== "string" || !(Date.parse(raw.consentExpiresAt) > now.getTime())) return null;
    const last = parseTouch(raw.lastNonDirectTouch, now);
    const ad = parseTouch(raw.advertisingTouch, now);
    const lastNonDirectTouch = last?.kind !== "unknown" ? last : undefined;
    const advertisingTouch = ad?.kind === "tagged" && isTaggedDirect(ad) ? ad : undefined;
    const firstAd = parseTouch(raw.firstAdvertisingTouch, now);
    const firstAdvertisingTouch = firstAd && isTaggedDirect(firstAd) ? firstAd : advertisingTouch;
    const firstTouch = [parseTouch(raw.firstTouch, now), lastNonDirectTouch, advertisingTouch, firstAdvertisingTouch]
      .filter((touch): touch is AdvertisingTouch => Boolean(touch))
      .sort((left, right) => left.at.localeCompare(right.at))[0];
    if (!firstTouch) return null;
    const recipientTouch = recipientReferral(parseTouch(raw.recipientTouch, now)) ?? recipientReferral(lastNonDirectTouch) ?? recipientReferral(firstTouch);
    return { firstTouch, lastNonDirectTouch, firstAdvertisingTouch, advertisingTouch, recipientTouch,
      consentVersion: raw.consentVersion, consentExpiresAt: raw.consentExpiresAt };
  } catch {
    return null;
  }
}

export function updateBrowserAttribution(
  existing: BrowserAttribution | null,
  touch: AdvertisingTouch,
  consentExpiresAt: string,
  legacyFirstTouch?: AdvertisingTouch
): BrowserAttribution {
  const previousAd = existing?.advertisingTouch;
  const identified = (value: AdvertisingTouch) => Boolean(value.direct_campaign_id || value.utm_campaign);
  const ad = isTaggedDirect(touch) && (!previousAd || !identified(previousAd) || identified(touch)) ? touch : previousAd;
  return {
    consentVersion: LEGAL_VERSIONS.analyticsConsent,
    consentExpiresAt,
    firstTouch: existing?.firstTouch ?? legacyFirstTouch ?? touch,
    recipientTouch: recipientReferral(touch) ?? existing?.recipientTouch,
    lastNonDirectTouch: touch.kind !== "unknown" ? touch : existing?.lastNonDirectTouch,
    firstAdvertisingTouch: existing?.firstAdvertisingTouch ?? existing?.advertisingTouch ?? (isTaggedDirect(touch) ? touch : undefined),
    advertisingTouch: ad
  };
}

export function getCreationPath(headers: Headers): string | undefined {
  try {
    const referrer = new URL(headers.get("referer") ?? "");
    const host = process.env.NEXT_PUBLIC_SITE_URL
      ? new URL(process.env.NEXT_PUBLIC_SITE_URL).host
      : headers.get("host");
    return referrer.host === host && creationPaths.has(referrer.pathname) ? referrer.pathname : undefined;
  } catch {
    return undefined;
  }
}

export function buildAdvertisingSnapshot(value?: string, entryPoint?: AdvertisingSnapshot["entryPoint"], creationPath?: string): AdvertisingSnapshot {
  const attribution = parseBrowserAttribution(value);
  const advertisingTouch = attribution?.advertisingTouch;
  const quality = advertisingTouch
    ? coreDirectKeys.every((key) => advertisingTouch[key]) ? "complete_tags" : "partial"
    : attribution ? "first_touch_only" : "unknown";
  return {
    version: 1, model: "last_tagged_direct", quality, entryPoint, creationPath,
    consentObserved: attribution ? true : undefined,
    consentVersion: attribution?.consentVersion,
    firstTouch: attribution?.firstTouch,
    recipientTouch: attribution?.recipientTouch,
    lastNonDirectTouch: attribution?.lastNonDirectTouch,
    firstAdvertisingTouch: attribution?.firstAdvertisingTouch,
    advertisingTouch
  };
}
