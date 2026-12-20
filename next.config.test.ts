import { expect, it } from "vitest";
import config from "./next.config";

// Fast responses can put metadata in head even when streaming is enabled.
// Guard the policy independently of timing in the production browser test.
it.each([
  "Mozilla/5.0", "Googlebot/2.1", "YandexBot/3.0", "bingbot/2.0",
  "Google-PageRenderer", "AdsBot-Google", "Twitterbot", "Slackbot",
  "TelegramBot", "WhatsApp", "facebookexternalhit", "Discordbot"
])("blocks metadata streaming for %s", (agent) => {
  expect(config.htmlLimitedBots?.test(agent)).toBe(true);
});
