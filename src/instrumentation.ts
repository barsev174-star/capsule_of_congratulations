export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerPersonalGiftHttpMetrics } = await import("./lib/personal-gifts/http-metrics");
    registerPersonalGiftHttpMetrics();
  }
}
