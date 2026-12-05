import { createHmac, timingSafeEqual } from "node:crypto";
import { giftAnalyticsTestLifetime } from "./analytics-test-cookie";

const sign = (expires: string) => {
  const secret = process.env.ADMIN_SESSION_SECRET?.trim();
  return secret ? createHmac("sha256", secret).update("personal-gift-analytics-test:v1:" + expires).digest("hex") : null;
};

export function createGiftAnalyticsTestCookie() {
  const expires = String(Math.floor(Date.now() / 1000) + giftAnalyticsTestLifetime);
  const signature = sign(expires);
  if (!signature) throw new Error("Missing admin session secret");
  return expires + "." + signature;
}

export function isGiftAnalyticsTest(value?: string) {
  if (!value || !/^\d{10}\.[a-f0-9]{64}$/.test(value)) return false;
  const [expires, signature] = value.split(".");
  const remaining = Number(expires) - Math.floor(Date.now() / 1000);
  const expected = sign(expires);
  return expected !== null && remaining > 0 && remaining <= giftAnalyticsTestLifetime &&
    timingSafeEqual(Buffer.from(signature,"hex"), Buffer.from(expected,"hex"));
}
