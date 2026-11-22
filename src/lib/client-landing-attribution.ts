import {
  HOME_LANDING_PATH,
  buildHomeLandingAttribution,
  type HomeLandingAttribution,
  BIRTHDAY_LANDING_PATH,
  buildBirthdayLandingAttribution,
  type BirthdayLandingAttribution,
  CAREGIVER_LANDING_PATH,
  COLLEAGUE_LANDING_PATH,
  FIRST_TOUCH_COOKIE_NAME,
  FIRST_TOUCH_MAX_AGE_SECONDS,
  NEW_YEAR_LANDING_PATH,
  TEACHER_LANDING_PATH,
  buildCaregiverLandingAttribution,
  buildColleagueLandingAttribution,
  buildNewYearLandingAttribution,
  buildTeacherLandingAttribution,
  parseLandingAttribution,
  serializeLandingAttribution,
  type CaregiverLandingAttribution,
  type ColleagueLandingAttribution,
  type LandingAttribution,
  type NewYearLandingAttribution,
  type TeacherLandingAttribution
} from "@/lib/landing-attribution";
import { acceptedAnalyticsConsentExpiresAt, hasAcceptedAnalyticsConsent } from "@/lib/client-analytics-consent";
import {
  ADVERTISING_COOKIE, advertisingWindowSeconds, isAdvertisingLanding,
  parseBrowserAttribution, readLandingTouch, readLegacyFirstTouch, updateBrowserAttribution
} from "@/lib/advertising/attribution";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";

const readCookie = (name: string) => {
  const prefix = `${name}=`;
  const item = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return item?.slice(prefix.length);
};

let capturedUrl: string | undefined;

export function captureAdvertisingTouch() {
  const now = new Date();
  const consentExpiresAt = acceptedAnalyticsConsentExpiresAt(now);
  if (!consentExpiresAt) return;
  const { origin, pathname, search, protocol } = window.location;
  const currentUrl = pathname + search;
  if (capturedUrl === currentUrl || !isAdvertisingLanding(pathname)) return;

  // document.referrer describes the initial document, including after soft navigation.
  const navigation = performance.getEntriesByType?.("navigation")[0];
  const referrer = !capturedUrl && (!navigation || navigation.name === origin + currentUrl)
    ? document.referrer : "";
  const touch = readLandingTouch(pathname, search, referrer, origin, now);
  if (!touch) return;
  const existing = parseBrowserAttribution(readCookie(ADVERTISING_COOKIE), now);
  const legacyFirstTouch = existing ? undefined : readLegacyFirstTouch(readCookie(FIRST_TOUCH_COOKIE_NAME), now);
  const updated = updateBrowserAttribution(existing, touch, consentExpiresAt, legacyFirstTouch);
  const encoded = encodeURIComponent(JSON.stringify({ ...updated, privacyVersion: LEGAL_VERSIONS.privacy }));
  const secure = protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ADVERTISING_COOKIE}=${encoded}; Max-Age=${advertisingWindowSeconds()}; Path=/; SameSite=Lax${secure}`;
  capturedUrl = currentUrl;
}

export function resetAdvertisingPage() {
  capturedUrl = undefined;
}

const ensureFirstTouch = <T extends LandingAttribution>(
  landingPath: string,
  buildAttribution: (input: {
    pathname: string;
    search: string;
    referrer?: string;
    siteHost?: string;
  }) => T | null
): T | null => {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  if (!hasAcceptedAnalyticsConsent()) return null;
  captureAdvertisingTouch();

  const existing = parseLandingAttribution(readCookie(FIRST_TOUCH_COOKIE_NAME));
  if (existing) return existing.landing_path === landingPath ? existing as T : null;

  const attribution = buildAttribution({
    pathname: window.location.pathname,
    search: window.location.search,
    referrer: document.referrer,
    siteHost: window.location.hostname
  });
  if (!attribution) return null;

  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${FIRST_TOUCH_COOKIE_NAME}=${serializeLandingAttribution(attribution)}; Max-Age=${FIRST_TOUCH_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`;
  return attribution;
};

const expireCookie = (name: string) => {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
};

export const removeAdvertisingTouchCookie = () => {
  expireCookie(ADVERTISING_COOKIE);
  resetAdvertisingPage();
};

export const removeFirstTouchCookie = () => {
  expireCookie(FIRST_TOUCH_COOKIE_NAME);
  removeAdvertisingTouchCookie();
};

export const ensureTeacherFirstTouch = (): TeacherLandingAttribution | null =>
  ensureFirstTouch(TEACHER_LANDING_PATH, buildTeacherLandingAttribution);

export const ensureHomeFirstTouch = (): HomeLandingAttribution | null =>
  ensureFirstTouch(HOME_LANDING_PATH, buildHomeLandingAttribution);

export const ensureCaregiverFirstTouch = (): CaregiverLandingAttribution | null =>
  ensureFirstTouch(CAREGIVER_LANDING_PATH, buildCaregiverLandingAttribution);

export const ensureColleagueFirstTouch = (): ColleagueLandingAttribution | null =>
  ensureFirstTouch(COLLEAGUE_LANDING_PATH, buildColleagueLandingAttribution);

export const ensureBirthdayFirstTouch = (): BirthdayLandingAttribution | null =>
  ensureFirstTouch(BIRTHDAY_LANDING_PATH, buildBirthdayLandingAttribution);

export const ensureNewYearFirstTouch = (): NewYearLandingAttribution | null =>
  ensureFirstTouch(NEW_YEAR_LANDING_PATH, buildNewYearLandingAttribution);

export const ensureCurrentLandingFirstTouch = (): LandingAttribution | null => {
  if (typeof window === "undefined") return null;
  if (window.location.pathname === HOME_LANDING_PATH) return ensureHomeFirstTouch();
  if (window.location.pathname === TEACHER_LANDING_PATH) return ensureTeacherFirstTouch();
  if (window.location.pathname === CAREGIVER_LANDING_PATH) return ensureCaregiverFirstTouch();
  if (window.location.pathname === COLLEAGUE_LANDING_PATH) return ensureColleagueFirstTouch();
  if (window.location.pathname === BIRTHDAY_LANDING_PATH) return ensureBirthdayFirstTouch();
  if (window.location.pathname === NEW_YEAR_LANDING_PATH) return ensureNewYearFirstTouch();
  return null;
};

export const getBirthdayTelemetryContext = (): Record<string, string> =>
  ensureBirthdayFirstTouch() ?? {
    landing_type: "birthday",
    landing_path: BIRTHDAY_LANDING_PATH
  };

export const getNewYearTelemetryContext = (): Record<string, string> =>
  ensureNewYearFirstTouch() ?? {
    landing_type: "new-year",
    landing_path: NEW_YEAR_LANDING_PATH
  };

export const getTeacherTelemetryContext = (): Record<string, string> => {
  const attribution = ensureTeacherFirstTouch();
  return attribution ?? {
    landing_type: "teacher",
    landing_path: TEACHER_LANDING_PATH
  };
};

export const getCaregiverTelemetryContext = (): Record<string, string> => {
  const attribution = ensureCaregiverFirstTouch();
  return attribution ?? {
    landing_type: "caregiver",
    landing_path: CAREGIVER_LANDING_PATH
  };
};

export const getColleagueTelemetryContext = (): Record<string, string> => {
  const attribution = ensureColleagueFirstTouch();
  return attribution ?? {
    landing_type: "colleague",
    landing_path: COLLEAGUE_LANDING_PATH
  };
};
