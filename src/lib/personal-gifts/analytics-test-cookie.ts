export const giftAnalyticsTestCookie = "slv_gift_analytics_test";
export const giftAnalyticsTestLifetime = 60 * 60;

export function hasGiftAnalyticsTestCookie(cookies: string) {
  const prefix = giftAnalyticsTestCookie + "=";
  const value = cookies.split(";").map((item) => item.trim()).find((item) => item.startsWith(prefix))?.slice(prefix.length);
  const [expires, signature] = value?.split(".") ?? [];
  return /^\d{10}$/.test(expires ?? "") && /^[a-f0-9]{64}$/.test(signature ?? "") && Number(expires) > Date.now() / 1000;
}
