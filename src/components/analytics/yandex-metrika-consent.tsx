"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ANALYTICS_CONSENT_STORAGE_KEY,
  hasAcceptedAnalyticsConsent,
  readAnalyticsConsent,
  saveAnalyticsConsent,
  type AnalyticsConsent,
  type AnalyticsConsentDecision
} from "@/lib/client-analytics-consent";
import {
  captureAdvertisingTouch, ensureCurrentLandingFirstTouch, removeAdvertisingTouchCookie, removeFirstTouchCookie, resetAdvertisingPage
} from "@/lib/client-landing-attribution";
import { isAdvertisingLanding, isMetrikaSafePageQuery, metrikaAdvertisingParams } from "@/lib/advertising/attribution";
import type { MetrikaPrivacyOutcome } from "@/lib/advertising/metrika-privacy-outcome";
import { captureMetrikaVisit, flushMetrikaWithdrawals, forgetMetrikaVisit, withdrawMetrikaVisit } from "@/lib/advertising/client-metrika-visit";
import { getMetrikaCounterId } from "@/lib/advertising/metrika-visit";
import { hasGiftAnalyticsTestCookie } from "@/lib/personal-gifts/analytics-test-cookie";
import { NEW_YEAR_LANDING_PATH } from "@/lib/landing-attribution";
import { ideaLandingType } from "@/lib/ideas/published";
import styles from "./yandex-metrika-consent.module.css";

export const YANDEX_METRIKA_ID = Number(getMetrikaCounterId());
const counterDisableKey = `disableYaCounter${YANDEX_METRIKA_ID}` as const;
export { ANALYTICS_CONSENT_STORAGE_KEY };
export const ANALYTICS_PREFERENCES_EVENT = "slovesto:analytics-preferences";

const PUBLIC_ANALYTICS_PATHS = new Set([
  "/podarki",
  "/podarki/snezhnyy-shar",
  "/podarki/snezhnyy-shar/demo",
  "/podarki/snezhnyy-shar/create",
  "/",
  "/example",
  "/gruppovaya-otkrytka/uchitelyu",
  "/gruppovaya-otkrytka/vospitatelyu",
  "/gruppovaya-otkrytka/kollege",
  "/gruppovaya-otkrytka/den-rozhdeniya",
  NEW_YEAR_LANDING_PATH
]);
const isPublicAnalyticsPath = (path: string) => PUBLIC_ANALYTICS_PATHS.has(path) || Boolean(ideaLandingType(path));

type MetrikaFunction = ((...args: unknown[]) => void) & { a?: unknown[][]; l?: number };
type MetrikaWindow = Window & {
  ym?: MetrikaFunction;
  __slovestoMetrikaInitialized?: boolean;
};

const safePageUrl = () => {
  const { origin, pathname, search } = window.location;
  const params = metrikaAdvertisingParams(search).toString();
  return `${origin}${pathname}${params ? "?" + params : ""}`;
};

const safeReferrer = () => {
  if (!document.referrer) return undefined;
  try {
    const referrer = new URL(document.referrer);
    if (!["http:", "https:"].includes(referrer.protocol)) return undefined;
    return referrer.origin === window.location.origin && isPublicAnalyticsPath(referrer.pathname)
      ? `${referrer.origin}${referrer.pathname}` : referrer.origin;
  } catch {
    return undefined;
  }
};

const documentUrlOutcome = (value: string, origin: string, context: "page" | "entry"): MetrikaPrivacyOutcome => {
  try {
    const url = new URL(value);
    if (url.origin !== origin || url.username || url.password || !isPublicAnalyticsPath(url.pathname)) return `${context}_context`;
    if (url.hash) return `${context}_fragment`;
    return isMetrikaSafePageQuery(url.search) ? "allowed" : `${context}_query`;
  } catch {
    return `${context}_context`;
  }
};

const metrikaDocumentOutcome = (): MetrikaPrivacyOutcome => {
  const { href, origin } = window.location;
  const pageOutcome = documentUrlOutcome(href, origin, "page");
  if (pageOutcome !== "allowed") return pageOutcome;
  try {
    const navigation = window.performance.getEntriesByType?.("navigation")[0];
    if (navigation) {
      const entryOutcome = documentUrlOutcome(navigation.name, origin, "entry");
      if (entryOutcome !== "allowed") return entryOutcome;
    }
  } catch {
    return "entry_context";
  }
  if (!document.referrer) return "allowed";
  try {
    const referrer = new URL(document.referrer);
    const safe = safeReferrer();
    return safe && new URL(safe).href === referrer.href ? "allowed" : "referrer";
  } catch {
    return "referrer";
  }
};

const queueMetrika = (target: MetrikaWindow) => {
  if (target.ym) return target.ym;
  const ym: MetrikaFunction = (...args: unknown[]) => {
    (ym.a ??= []).push(args);
  };
  ym.l = Date.now();
  target.ym = ym;
  return ym;
};

const loadMetrika = () => {
  const pageUrl = safePageUrl();
  const { searchParams } = new URL(pageUrl);
  if ([...new URLSearchParams(window.location.search)].some(([key]) => !searchParams.has(key))) {
    try {
      // The SDK also sends its own initialization request from the current address.
      window.history.replaceState(window.history.state, "", pageUrl);
    } catch {
      captureMetrikaVisit();
      return;
    }
  }
  const target = window as MetrikaWindow;
  Reflect.set(target, counterDisableKey, false);
  const ym = queueMetrika(target);

  if (!document.querySelector(`script[data-yandex-metrika="${YANDEX_METRIKA_ID}"]`)) {
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://mc.yandex.ru/metrika/tag.js?id=${YANDEX_METRIKA_ID}`;
    script.referrerPolicy = "no-referrer";
    script.dataset.yandexMetrika = String(YANDEX_METRIKA_ID);
    document.head.appendChild(script);
  }

  if (!target.__slovestoMetrikaInitialized) {
    ym(YANDEX_METRIKA_ID, "init", {
      defer: true,
      webvisor: false,
      clickmap: false,
      ecommerce: false,
      trackLinks: false,
      trackHash: false,
      sendTitle: false,
      accurateTrackBounce: false,
      disableYtm: true,
      ssr: false
    });
    target.__slovestoMetrikaInitialized = true;
  }

  ym(YANDEX_METRIKA_ID, "hit", pageUrl, { referer: safeReferrer() });
  captureMetrikaVisit((receive) => ym(YANDEX_METRIKA_ID, "getClientID", receive));
};

const suspendMetrika = () => {
  Reflect.set(window, counterDisableKey, true);
};

const stopMetrika = () => {
  const target = window as MetrikaWindow;
  suspendMetrika();
  target.ym?.(YANDEX_METRIKA_ID, "destruct");
  document.querySelectorAll(`script[data-yandex-metrika="${YANDEX_METRIKA_ID}"]`).forEach((script) => script.remove());
  delete target.__slovestoMetrikaInitialized;
  delete target.ym;
};

const clearMetrikaCookies = () => {
  const names = document.cookie
    .split(";")
    .map((cookie) => cookie.trim().split("=", 1)[0])
    .filter((name) => name.startsWith("_ym_"));
  const hostname = window.location.hostname;
  const domains = new Set<string | undefined>([undefined, hostname, `.${hostname}`]);
  const parentDomain = hostname.split(".").slice(-2).join(".");
  if (parentDomain.includes(".")) {
    domains.add(parentDomain);
    domains.add(`.${parentDomain}`);
  }

  for (const name of names) {
    for (const domain of domains) {
      document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax${domain ? `; Domain=${domain}` : ""}`;
    }
  }
};

const clearMetrikaStorage = (storage: Storage) => {
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (key?.startsWith("_ym_") || key?.startsWith("slovesto:gift-visit:")) storage.removeItem(key);
  }
};

const revokeMetrika = (consent: "unset" | "declined") => {
  if (consent === "declined") withdrawMetrikaVisit();
  stopMetrika();
  clearMetrikaCookies();
  try { clearMetrikaStorage(window.localStorage); } catch { /* Storage can be blocked. */ }
  try { clearMetrikaStorage(window.sessionStorage); } catch { /* Storage can be blocked. */ }
  // Keep the older cookie until the visitor decides whether to reuse the first touch.
  if (consent === "declined") removeFirstTouchCookie();
  else removeAdvertisingTouchCookie();
};

export function openAnalyticsPreferences() {
  window.dispatchEvent(new Event(ANALYTICS_PREFERENCES_EVENT));
}

export function AnalyticsPreferencesButton({ className }: { className?: string }) {
  return <button className={className} type="button" onClick={openAnalyticsPreferences}>Настройки аналитики</button>;
}

export function YandexMetrikaConsent() {
  const pathname = usePathname();
  const isPublicAnalyticsPage = isPublicAnalyticsPath(pathname);
  const canCaptureAdvertisingTouch = isAdvertisingLanding(pathname);
  const [consent, setConsent] = useState<AnalyticsConsent | null>(null);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const trackedPath = useRef<string | null>(null);
  const reportedPrivacyCheck = useRef(false);

  useEffect(() => {
    const consentFrame = window.requestAnimationFrame(() => setConsent(readAnalyticsConsent()));
    const syncConsent = (event: StorageEvent) => {
      if (event.key === ANALYTICS_CONSENT_STORAGE_KEY || event.key === null) setConsent(readAnalyticsConsent());
    };
    const openPreferences = () => setPreferencesOpen(true);
    const stopOnUnsafeNavigation = () => {
      if (trackedPath.current && metrikaDocumentOutcome() !== "allowed") {
        stopMetrika();
        trackedPath.current = null;
      }
    };
    window.addEventListener("storage", syncConsent);
    window.addEventListener(ANALYTICS_PREFERENCES_EVENT, openPreferences);
    window.addEventListener("hashchange", stopOnUnsafeNavigation);
    window.addEventListener("popstate", stopOnUnsafeNavigation);
    window.addEventListener("online", flushMetrikaWithdrawals);
    window.addEventListener("focus", flushMetrikaWithdrawals);
    flushMetrikaWithdrawals();
    return () => {
      window.cancelAnimationFrame(consentFrame);
      window.removeEventListener("storage", syncConsent);
      window.removeEventListener(ANALYTICS_PREFERENCES_EVENT, openPreferences);
      window.removeEventListener("hashchange", stopOnUnsafeNavigation);
      window.removeEventListener("popstate", stopOnUnsafeNavigation);
      window.removeEventListener("online", flushMetrikaWithdrawals);
      window.removeEventListener("focus", flushMetrikaWithdrawals);
    };
  }, []);

  useEffect(() => {
    // Initial hydration is not a refusal: keep an existing first touch intact.
    if (consent === null) return;
    if (consent !== "accepted") {
      revokeMetrika(consent);
      trackedPath.current = null;
      return;
    }
    if (canCaptureAdvertisingTouch) captureAdvertisingTouch();
    else resetAdvertisingPage();
    if (!isPublicAnalyticsPage || (pathname.startsWith("/podarki/") && hasGiftAnalyticsTestCookie(document.cookie))) {
      stopMetrika();
      trackedPath.current = null;
      return;
    }
    const outcome = metrikaDocumentOutcome();
    if (!reportedPrivacyCheck.current && hasAcceptedAnalyticsConsent()) {
      reportedPrivacyCheck.current = true;
      void fetch("/api/analytics/metrika-privacy", {
        method: "POST", body: outcome, referrerPolicy: "no-referrer", keepalive: true
      }).catch(() => undefined);
    }
    if (outcome !== "allowed") {
      // The SDK can read the original address and referrer independently of the manual hit.
      stopMetrika();
      captureMetrikaVisit();
      trackedPath.current = null;
      return;
    }
    if (trackedPath.current === pathname) return;
    ensureCurrentLandingFirstTouch();
    loadMetrika();
    trackedPath.current = pathname;
    return suspendMetrika;
  }, [canCaptureAdvertisingTouch, consent, isPublicAnalyticsPage, pathname]);

  if (!canCaptureAdvertisingTouch || consent === null || (consent !== "unset" && !preferencesOpen)) return null;

  const choose = (value: AnalyticsConsentDecision) => {
    if (value === "accepted" && consent === "unset") forgetMetrikaVisit();
    saveAnalyticsConsent(value);
    setConsent(value);
    setPreferencesOpen(false);
    if (value === "accepted") {
      captureAdvertisingTouch();
      ensureCurrentLandingFirstTouch();
    }
    else revokeMetrika(value);
    window.dispatchEvent(new Event("slovesto:analytics-decision"));
  };

  return (
    <section className={styles.banner} role="dialog" aria-labelledby="analytics-consent-title">
      <div className={styles.copy}>
        <h2 id="analytics-consent-title">Помочь нам улучшать Slovesto?</h2>
        <p>С вашего разрешения мы используем Яндекс Метрику и статистику создания, оплаты и вручения подарков. Без доступа к личным письмам и фотографиям.</p>
        <p>Вы можете отказаться без ограничений.</p>
        <p><Link href="/analytics-consent" target="_blank" rel="noreferrer">Подробнее об аналитике и согласии</Link></p>
      </div>
      <div className={styles.actions}>
        <button className={styles.secondary} type="button" onClick={() => choose("declined")}>Не использовать</button>
        <button className={styles.primary} type="button" onClick={() => choose("accepted")}>Разрешить</button>
      </div>
    </section>
  );
}
