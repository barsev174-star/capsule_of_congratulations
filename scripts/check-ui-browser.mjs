import assert from "node:assert/strict";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import sharp from "sharp";

const productPath = "/podarki/snezhnyy-shar";
const layouts = {
  desktop: { width: 1440, height: 1000 },
  mobile: { width: 390, height: 844 }
};
const type = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing"];
const button = [...type, "borderRadius", "paddingInlineStart", "paddingInlineEnd", "minHeight", "boxShadow"];
const fieldGeometry = ["borderRadius", "minHeight", "paddingBlockStart", "paddingInlineStart"];
const paint = ["color", "backgroundColor", "backgroundImage", "borderColor"];
const rgb = {
  primary: "rgb(233, 101, 47)",
  hover: "rgb(223, 95, 46)",
  active: "rgb(199, 83, 42)",
  white: "rgb(255, 255, 255)",
  error: "rgb(162, 38, 51)"
};

function style(locator, properties) {
  return locator.evaluate((element, properties) => {
    const rule = getComputedStyle(element);
    return Object.fromEntries(properties.map((property) => [property, rule[property]]));
  }, properties);
}

async function difference(expected, actual) {
  const decode = (file) => sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const [a, b] = await Promise.all([decode(expected), decode(actual)]);
  assert.deepEqual([b.info.width, b.info.height], [a.info.width, a.info.height], actual + " dimensions");
  let changed = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if ([0, 1, 2, 3].some((channel) => Math.abs(a.data[i + channel] - b.data[i + channel]) > 12)) changed++;
  }
  return changed / (a.info.width * a.info.height);
}

export async function checkBrowserStyles(base, args) {
  const origin = new URL(base);
  assert(["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname), "Use a local development server");
  const option = (name) => args.find((item) => item.startsWith(name + "="))?.slice(name.length + 1);
  const output = option("--screenshots");
  const baseline = option("--baseline");
  assert(!baseline || output, "--baseline requires --screenshots");
  if (output) await mkdir(output, { recursive: true });

  const browser = await chromium.launch({
    channel: process.env.SLOVESTO_UI_BROWSER || "chrome",
    args: ["--no-proxy-server", ...(process.platform === "win32" ? ["--use-angle=d3d11", "--disable-software-rasterizer"] : [])]
  });
  const measurements = {};
  const written = new Set();

  try {
    for (const [layout, viewport] of Object.entries(layouts)) {
      const context = await browser.newContext({ viewport, ignoreHTTPSErrors: origin.protocol === "https:", reducedMotion: "reduce" });
      async function open(path) {
        const page = await context.newPage();
        const response = await page.goto(new URL(path, origin).href, { waitUntil: "domcontentloaded" });
        assert.equal(response.status(), 200, path);
        await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, path + " overflows");
        return page;
      }
      async function capture(target, name, page = false) {
        if (!output) return;
        const file = name + "-" + layout + ".png";
        await target.screenshot({ path: join(output, file), animations: "disabled", caret: "initial", ...(page ? { fullPage: true } : {}) });
        written.add(file);
      }
      const home = await open("/");
      await home.addStyleTag({ content: '#personal-gifts, header a[href="/podarki"], footer a[href="/podarki"]{display:none!important}' });
      const gift = await open(productPath);
      const design = await open("/design-system");
      const catalog = await open("/podarki");
      const editor = await context.newPage();
      await editor.goto(new URL(productPath + "/create", origin).href);
      if (await editor.locator("iframe").getAttribute("src").then((source) => source?.endsWith("#server=new")).catch(() => false)) {
        await editor.waitForURL("**/p/edit/*");
      }
      await editor.addStyleTag({ content: "nextjs-portal{display:none!important}" });
      const native = editor.frameLocator("iframe");
      const editorForm = native.locator("main.shell");
      await editorForm.waitFor();

      const homePrimary = home.locator("#hero .slv-button--showcase");
      const giftPrimary = gift.locator("#hero .slv-button--primary");
      const homeSecondary = home.locator("#hero .slv-button--secondary");
      const giftSecondary = gift.locator("#hero .slv-button--secondary");
      const giftPrice = gift.locator("#price strong").first();
      const designPrimary = design.locator("#components .slv-button--primary").first();
      const designField = design.locator('.slv-field input[placeholder="Имя получателя"]');
      const editorField = native.locator("#design .slv-field input").first();

      for (const selector of ["#price h2", "#price h3", "#faq h2"]) {
        assert.deepEqual(await style(gift.locator(selector).first(), [...type, "color"]),
          await style(home.locator(selector).first(), [...type, "color"]), selector);
      }
      assert.deepEqual(await style(gift.locator("h1"), type), await style(home.locator("h1"), type));
      assert.deepEqual(await style(giftPrimary, button), await style(homePrimary, button));
      assert.deepEqual(await style(giftSecondary, [...button, ...paint]), await style(homeSecondary, [...button, ...paint]));
      assert.deepEqual(await style(giftPrimary, [...button, ...paint]), await style(designPrimary, [...button, ...paint]));
      assert.deepEqual(await style(giftPrimary, [...button, ...paint]),
        await style(native.locator('#design .slv-button--primary'), [...button, ...paint]));
      const field = [...type, "color", ...fieldGeometry];
      assert.deepEqual(await style(editorField, field), await style(designField, field));
      assert.deepEqual(await style(editorField, ["backgroundColor", "borderColor"]), {
        backgroundColor: "rgb(255, 252, 248)", borderColor: "rgb(232, 222, 212)"
      });
      assert.deepEqual(await style(editorField, fieldGeometry), {
        borderRadius: "16px", minHeight: "44px", paddingBlockStart: "14px", paddingInlineStart: "16px"
      });
      assert.equal((await style(design.locator('[aria-invalid="true"]'), ["borderColor"])).borderColor, rgb.error);
      assert.equal((await style(giftPrice, ["color"])).color, rgb.primary);
      assert.match(await giftPrice.innerText(), /349\s*₽ единоразово/u);
      assert.match(await gift.locator("#price").innerText(), args.includes("--test-checkout")
        ? /Все настройки входят в стоимость подарка/ : /Оплата и вручение пока недоступны/);
      assert.equal(await gift.locator("#price li").count(), 10);
      assert.deepEqual(await style(giftPrimary, ["backgroundColor", "color"]), { backgroundColor: rgb.primary, color: rgb.white });
      await designPrimary.hover();
      assert.equal((await style(designPrimary, ["backgroundColor"])).backgroundColor, rgb.hover);
      await design.mouse.down();
      assert.equal((await style(designPrimary, ["backgroundColor"])).backgroundColor, rgb.active);
      await design.mouse.up();
      await design.mouse.move(0, 0);
      await design.evaluate(() => window.scrollTo(0, 0));

      const header = ["position", "height", "backgroundColor", ...type];
      assert.deepEqual(await style(home.locator("header").first(), header), await style(gift.locator("header").first(), header));
      await gift.evaluate(() => window.scrollTo(0, 1200));
      assert.equal(Math.round((await gift.locator("header").first().boundingBox()).y), 0);
      await gift.evaluate(() => window.scrollTo(0, 0));
      if (layout === "mobile") {
        const menu = gift.getByRole("button", { name: "Открыть меню" });
        await menu.click();
        await gift.getByRole("navigation", { name: "Мобильная навигация" }).waitFor();
        assert.equal(await gift.evaluate(() => document.body.style.overflow), "hidden");
        await capture(gift, "menu", true);
        await gift.keyboard.press("Escape");
        assert.equal(await menu.getAttribute("aria-expanded"), "false");
        assert.equal(await gift.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Открыть меню");
      }
      const faq = gift.locator("#faq button");
      await faq.first().click();
      assert.equal(await faq.first().getAttribute("aria-expanded"), "true");
      await faq.nth(1).click();
      assert.equal(await faq.first().getAttribute("aria-expanded"), "false");
      await faq.nth(1).click();
      assert.equal(await faq.nth(1).getAttribute("aria-expanded"), "false");

      const player = gift.locator("video");
      assert.equal(await player.getAttribute("src"), null);
      const playerSize = await player.boundingBox();
      await gift.getByRole("button", { name: "Смотреть короткий ролик" }).click();
      await player.evaluate((element) => {
        if (element.readyState >= 1) return;
        return new Promise((resolve, reject) => {
          element.addEventListener("loadedmetadata", resolve, { once: true });
          element.addEventListener("error", reject, { once: true });
        });
      });
      const video = await player.evaluate((element) => ({ width: element.videoWidth, height: element.videoHeight, duration: element.duration }));
      assert.deepEqual([video.width, video.height], [540, 960]);
      assert(video.duration >= 17 && video.duration <= 20, "Marketing video duration");
      await gift.waitForFunction(() => document.querySelector("video")?.currentTime > .1);
      const playedSize = await player.boundingBox();
      assert.equal(playedSize.width, playerSize.width);
      assert.equal(playedSize.height, playerSize.height);

      await gift.reload({ waitUntil: "domcontentloaded" });
      await gift.addStyleTag({ content: "nextjs-portal{display:none!important}" });
      await gift.evaluate(() => document.fonts.ready);
      await gift.mouse.move(1, 1);
      for (const page of [gift, catalog]) {
        for (const image of await page.locator("main img").all()) {
          await image.scrollIntoViewIfNeeded();
          await image.evaluate((img) => img.decode());
        }
      }
      assert.match(await catalog.getByRole("link", { name: /О подарке «Снежный шар»/ }).getAttribute("href"), /snezhnyy-shar$/);
      assert.equal(await giftPrimary.getAttribute("href"), productPath + "/create");
      assert.equal(await giftSecondary.getAttribute("href"), productPath + "/demo");
      if (layout === "mobile") {
        await capture(editor, "editor", true);
        await native.locator('.sections [data-section-button="preview"]').click();
      }
      await native.locator(".scene-mount iframe").waitFor();
      const scene = native.frameLocator(".scene-mount iframe");
      await scene.locator('#stage[data-gift-state="ready"]').waitFor({ timeout: 45_000 });

      for (const id of ["hero", "price", "faq"]) {
        const section = home.locator("#" + id);
        await section.scrollIntoViewIfNeeded();
        await home.waitForTimeout(500);
        await capture(section, id);
      }
      await capture(gift.locator("#hero"), "gift-hero");
      await capture(gift.locator("#price"), "gift-price");
      await gift.evaluate(() => window.scrollTo(0, 0));
      await capture(gift, "product", true);
      await capture(catalog, "catalog", true);
      await capture(design, "design-system", true);
      await capture(editor, layout === "mobile" ? "editor-preview" : "editor", true);
      measurements[layout] = {
        heading: await style(gift.locator("h1"), type),
        primary: await style(giftPrimary, [...button, ...paint]),
        collectivePrimary: await style(homePrimary, [...button, ...paint]),
        secondary: await style(giftSecondary, [...button, ...paint]),
        header: await style(gift.locator("header"), header),
        field: await style(editorField, field),
        video
      };
      console.log("Browser styles and interactions passed on " + layout + ".");
      await context.close();
    }
  } finally {
    await browser.close();
  }

  if (baseline) {
    const snapshots = (await readdir(baseline)).filter((file) => file.endsWith(".png"));
    assert(snapshots.length, "No PNG snapshots in baseline");
    measurements.snapshots = {};
    for (const file of snapshots) {
      assert(written.has(file), "Unknown snapshot name: " + file);
      const ratio = await difference(join(baseline, file), join(output, file));
      measurements.snapshots[file] = ratio;
      assert(ratio <= .005, "Visual change in " + file + ": " + (ratio * 100).toFixed(2) + "%");
    }
  }
  if (output) await writeFile(join(output, "browser-checks.json"), JSON.stringify(measurements, null, 2) + "\n");
}
