import assert from "node:assert/strict";

const profiles = [
  ["browser", undefined],
  ["Googlebot Smartphone", "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"],
  ["YandexBot", "Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)"]
];

export async function checkGiftMetadata(browser, baseUrl, repetitions = 1) {
  for (const [profile, userAgent] of profiles) {
    const context = await browser.newContext({ userAgent });
    try {
      const page = await context.newPage();
      for (const path of ["/podarki/snezhnyy-shar", "/podarki"]) {
        const url = baseUrl + path;
        for (let i = 1; i <= repetitions; i++) {
          const label = `${profile} ${path} #${i}`;
          const response = await page.goto(url, { waitUntil: "load" });
          assert.equal(response.status(), 200, label);
          assert.equal(response.request().redirectedFrom(), null, label);
          assert.doesNotMatch(response.headers()["x-robots-tag"] ?? "", /noindex|nofollow/i, label);
          const [source, rendered] = await page.evaluate(async (html) => {
            function read(doc) {
              const metadata = {};
              for (const selector of ["title", 'meta[name="description"]', 'meta[name="robots"]', 'link[rel~="canonical"]']) {
                const nodes = doc.querySelectorAll(selector);
                if (nodes.length !== 1 || nodes[0].parentElement !== doc.head) {
                  throw new Error(`${selector}: expected exactly one element in head, got ${nodes.length} in document (${nodes[0]?.parentElement?.tagName})`);
                }
                const node = nodes[0];
                metadata[selector] = (node.getAttribute("href") ?? node.getAttribute("content") ?? node.textContent).trim();
              }
              return metadata;
            }
            const raw = read(new DOMParser().parseFromString(html, "text/html"));
            await document.fonts.ready;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return [raw, read(document)];
          }, await response.text());
          assert.deepEqual(rendered, source, label);
          assert.ok(source.title && source['meta[name="description"]'], label);
          assert.match(source['meta[name="robots"]'], /^index,\s*follow$/i, label);
          assert.equal(source['link[rel~="canonical"]'], "https://slovesto.ru" + path, label);
        }
        console.log(`SEO head passed: ${profile} ${path} × ${repetitions}`);
      }
    } finally {
      await context.close();
    }
  }
}
