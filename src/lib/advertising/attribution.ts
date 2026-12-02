import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { landingPaths, parseLandingAttribution } from "@/lib/landing-attribution";

export const ADVERTISING_COOKIE = "slv_advertising_touch";
export const EXAMPLE_LANDING_PATH = "/example";
export const advertisingLandings = {
  ...landingPaths, example: EXAMPLE_LANDING_PATH,
  personalGifts: "/podarki", snowGlobe: "/podarki/snezhnyy-shar"
} as const;
const allowedPaths = new Set<string>(Object.values(advertisingLandings));
const creationPaths = new Set([...allowedPaths, "/manage/new", "/create"]);
const getWindowDays = () => {
  const configured = Number(process.env.NEXT_PUBLIC_ADVERTISING_ATTRIBUTION_DAYS);
  return Number.isInteger(configured) && configured >= 1 && configured <= 365 ? configured : 90;
};
export const advertisingWindowSeconds = () => getWindowDays() * 86_400;
export const isAdvertisingLanding = (path: string) => allowedPaths.has(path);

const utmKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
const directKeys = ["direct_campaign_id", "direct_group_id", "direct_ad_id"] as const;
type Tags = Partial<Record<(typeof utmKeys)[number] | (typeof directKeys)[number], string>>;
type RecordValue = Record<string, unknown>;

export type AdvertisingTouch = Tags & {
  landing_path: string;
  landing_type: keyof typeof advertisingLandings;
  at: string;
  kind: "unknown" | "organic" | "referral" | "tagged";
};

export type BrowserAttribution = {
  firstTouch: AdvertisingTouch;
  lastNonDirectTouch?: AdvertisingTouch;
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
  lastNonDirectTouch?: AdvertisingTouch;
  advertisingTouch?: AdvertisingTouch;
};

const asRecord = (value: unknown): RecordValue | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;

const readTags = (get: (key: string) => unknown): Tags => {
  const tags: Tags = {};
  for (const key of directKeys) {
    const value = get(key);
    if (typeof value === "string" && /^[1-9]\d{0,19}$/.test(value)) tags[key] = value;
  }
  for (const key of utmKeys) {
    const value = get(key);
    if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(value)) continue;
    if (/\d{7,}/.test(value) && !directKeys.some((directKey) => tags[directKey] === value)) continue;
    tags[key] = key === "utm_source" || key === "utm_medium" ? value.toLowerCase() : value;
  }
  return tags;
};

const landingType = (path: string) =>
  (Object.keys(advertisingLandings) as (keyof typeof advertisingLandings)[])
    .find((key) => advertisingLandings[key] === path);

const isTaggedDirect = (touch: AdvertisingTouch) =>
  touch.utm_source?.toLowerCase() === "yandex" && touch.utm_medium?.toLowerCase() === "cpc";

export function readLandingTouch(path: string, search: string, externalReferrer: string, siteOrigin: string, now: Date): AdvertisingTouch | null {
  const type = landingType(path);
  if (!type) return null;
  const params = new URLSearchParams(search);
  const tags = readTags((key) => params.get(key));
  const touch: AdvertisingTouch = { landing_path: path, landing_type: type, at: now.toISOString(), kind: "unknown", ...tags };
  if (Object.keys(tags).length) return { ...touch, kind: "tagged" };
  if (!externalReferrer && (type === "snowGlobe" || type === "personalGifts")) return {...touch,utm_source:"direct"};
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
      time > now.getTime() || time < now.getTime() - advertisingWindowSeconds() * 1_000 ||
      (kind !== "unknown" && kind !== "tagged" && kind !== "referral" && kind !== "organic")) return;
  return { landing_path: raw.landing_path, landing_type: type, at: new Date(time).toISOString(), kind,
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
    const firstTouch = [parseTouch(raw.firstTouch, now), lastNonDirectTouch, advertisingTouch]
      .filter((touch): touch is AdvertisingTouch => Boolean(touch))
      .sort((left, right) => left.at.localeCompare(right.at))[0];
    if (!firstTouch) return null;
    return { firstTouch, lastNonDirectTouch, advertisingTouch, consentVersion: raw.consentVersion, consentExpiresAt: raw.consentExpiresAt };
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
  return {
    consentVersion: LEGAL_VERSIONS.analyticsConsent,
    consentExpiresAt,
    firstTouch: existing?.firstTouch ?? legacyFirstTouch ?? touch,
    lastNonDirectTouch: touch.kind !== "unknown" ? touch : existing?.lastNonDirectTouch,
    advertisingTouch: isTaggedDirect(touch) ? touch : existing?.advertisingTouch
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
    ? directKeys.every((key) => advertisingTouch[key]) ? "complete_tags" : "partial"
    : attribution ? "first_touch_only" : "unknown";
  return {
    version: 1, model: "last_tagged_direct", quality, entryPoint, creationPath,
    consentObserved: attribution ? true : undefined,
    consentVersion: attribution?.consentVersion,
    firstTouch: attribution?.firstTouch,
    lastNonDirectTouch: attribution?.lastNonDirectTouch,
    advertisingTouch
  };
}
