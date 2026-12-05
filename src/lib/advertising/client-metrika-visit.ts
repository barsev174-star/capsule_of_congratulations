import { acceptedAnalyticsConsentExpiresAt, hasAcceptedAnalyticsConsent } from "@/lib/client-analytics-consent";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { metrikaAdvertisingParams } from "./attribution";
import { isMetrikaKey, METRIKA_IDENTIFIER_TTL_DAYS, METRIKA_VISIT_COOKIE, METRIKA_VISIT_PATH,
  readMetrikaIdentifier, readMetrikaVisitCookie } from "./metrika-visit";

const pendingKey = "slv_metrika_pending_withdrawals";
const cookie = () => readMetrikaVisitCookie(document.cookie.split("; ")
  .find((item) => item.startsWith(METRIKA_VISIT_COOKIE + "="))?.slice(METRIKA_VISIT_COOKIE.length + 1));
const setCookie = (value: string, age: number) => {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${METRIKA_VISIT_COOKIE}=${value}; Max-Age=${age}; Path=/; SameSite=Lax${secure}`;
};

const key = () => window.crypto.randomUUID().replaceAll("-", "");
const request = (body: object) => fetch(METRIKA_VISIT_PATH, {
  method: "POST", credentials: "same-origin", keepalive: true, referrerPolicy: "no-referrer",
  headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
});

let current: ReturnType<typeof cookie> = null;
let currentYclid: string | undefined;
let currentUrl = "";
let saveCurrent: ((clientId?: string) => void) | undefined;
let requestedClientId = false;
const withdrawals = new Set<string>();
const sendingWithdrawals = new Set<string>();

const readWithdrawals = (): string[] => {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(pendingKey) ?? "[]");
    return Array.isArray(saved) ? saved.filter(isMetrikaKey) : [];
  } catch { return []; }
};

const saveWithdrawals = () => {
  try {
    if (withdrawals.size) window.localStorage.setItem(pendingKey, JSON.stringify([...withdrawals]));
    else window.localStorage.removeItem(pendingKey);
  } catch { /* In-memory retry is available until the tab closes. */ }
};

export function flushMetrikaWithdrawals() {
  for (const grant of readWithdrawals()) withdrawals.add(grant);
  for (const grant of withdrawals) {
    if (sendingWithdrawals.has(grant)) continue;
    sendingWithdrawals.add(grant);
    void request({ withdraw: grant }).then((response) => {
      if (response.ok) {
        // Merge withdrawals added by another tab before rewriting the shared list.
        for (const saved of readWithdrawals()) withdrawals.add(saved);
        withdrawals.delete(grant);
        saveWithdrawals();
      }
    }).catch(() => undefined).finally(() => sendingWithdrawals.delete(grant));
  }
}

export function withdrawMetrikaVisit() {
  const binding = cookie();
  if (binding) {
    for (const grant of readWithdrawals()) withdrawals.add(grant);
    withdrawals.add(binding.grant);
    saveWithdrawals();
  }
  forgetMetrikaVisit();
  flushMetrikaWithdrawals();
}

export function forgetMetrikaVisit() {
  setCookie("", 0);
  current = null;
  currentYclid = undefined;
  currentUrl = "";
  saveCurrent = undefined;
  requestedClientId = false;
}

export function captureMetrikaVisit(getClientId?: (receive: (value: unknown) => void) => void) {
  const startedAt = new Date();
  const consentExpiresAt = acceptedAnalyticsConsentExpiresAt(startedAt);
  if (!consentExpiresAt || !window.crypto.randomUUID) return;
  const params = metrikaAdvertisingParams(window.location.search);
  const yclid = readMetrikaIdentifier(params.get("yclid"));
  const direct = Boolean(yclid) || (params.get("utm_source")?.toLowerCase() === "yandex" &&
    params.get("utm_medium")?.toLowerCase() === "cpc");
  const previous = cookie();
  const url = window.location.pathname + window.location.search;
  const sameEntry = previous?.visit === current?.visit && (url === currentUrl || Boolean(yclid && yclid === currentYclid));
  if (sameEntry && saveCurrent && current) {
    captureClientId(current.grant, saveCurrent);
    return;
  }
  if (previous && !direct) return;

  const binding = { grant: previous?.grant ?? key(), visit: key() };
  setCookie(`${binding.grant}.${binding.visit}`, METRIKA_IDENTIFIER_TTL_DAYS * 86_400);
  current = binding;
  currentYclid = yclid;
  currentUrl = url;
  requestedClientId = false;
  const body = {
    ...binding, startedAt: startedAt.toISOString(), consentExpiresAt, yclid, direct,
    consentVersion: LEGAL_VERSIONS.analyticsConsent, privacyVersion: LEGAL_VERSIONS.privacy
  };
  const save = (clientId?: string) => void request({ ...body, clientId }).catch(() => undefined);
  saveCurrent = save;
  save();
  captureClientId(binding.grant, save);

  function captureClientId(grant: string, store: (clientId: string) => void) {
    if (!getClientId || requestedClientId) return;
    requestedClientId = true;
    getClientId((value) => {
      const clientId = readMetrikaIdentifier(value);
      if (clientId && hasAcceptedAnalyticsConsent() && cookie()?.grant === grant) store(clientId);
    });
  }
}
