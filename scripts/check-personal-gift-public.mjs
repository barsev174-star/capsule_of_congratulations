import assert from "node:assert/strict";

const origin = new URL(process.argv[2] || "https://slovesto.ru");
const open = process.argv[3] === "--open";
const preview = open || process.argv[3] === "--preview";
const canonical = "https://slovesto.ru";
const product = "/podarki/snezhnyy-shar";
const api = "/api/personal-gifts/snezhnyy-shar";
const synthetic = "x".repeat(43);
const expected = {
  "/": 200, "/podarki": 200, [product]: 200, "/sitemap.xml": 200, "/robots.txt": 200,
  "/example": 200, "/manage/new": 200, [product + "/create"]: preview ? 200 : 404, [product + "/demo"]: preview ? 200 : 404,
  ["/p/" + synthetic]: 404, ["/p/edit/" + synthetic]: 404, ["/p/manage/" + synthetic]: 404,
  [api + "/runtime/v1/media/landscape.webp"]: 200,
  [api + "/runtime/v1/assets/audio/g/main_open.mp3"]: 404,
  [api + "/runtime/v1/assets/audio/g4/main_open.mp3"]: preview ? 200 : 404,
  [api + "/server?role=recipient&photo=1"]: 404
};
const entries = await Promise.all(Object.entries(expected).map(async ([path, status]) => {
  const response = await fetch(new URL(path, origin), {
    headers: { "User-Agent": "Slovesto-Release-Check/1" }, signal: AbortSignal.timeout(20000)
  });
  assert.equal(response.status, status, path);
  if (path.startsWith("/p/") || path.includes("/server?")) {
    assert.match(response.headers.get("x-robots-tag") ?? "", /noindex/);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  }
  return [path, { response, body: await response.text() }];
}));
const results = Object.fromEntries(entries);
for (const path of ["/", "/podarki", product]) {
  const { body } = results[path];
  assert.match(body, /<title>[^<]+<\/title>/);
  assert.match(body, /<meta name="description" content="[^"]+"/);
  assert(/<h1(?:\s|>)/.test(body), path + " H1");
  assert(body.includes(`rel="canonical" href="${canonical}${path}"`) ||
    (path === "/" && body.includes(`rel="canonical" href="${canonical}"`)), path);
  assert(body.includes('property="og:image"'), path + " Open Graph image");
}
assert(results["/"].body.includes('href="/podarki"'));
assert(results["/"].body.includes('href="' + product + '"'));
for (const path of ["/", "/podarki", product]) assert.match(results[path].body, /349(?: |\u00a0|\u202f)₽/u);
const jsonLd = [...results[product].body.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)]
  .map(([, json]) => JSON.parse(json)).find((item) => item["@type"] === "Product");
assert.equal(jsonLd?.offers?.price, "349.00");
assert.equal(jsonLd.offers.priceCurrency, "RUB");
assert.equal(jsonLd.offers.availability, open ? "https://schema.org/InStock" : "https://schema.org/OutOfStock");
assert.match(results["/"].body, /Создание и предпросмотр бесплатны/);
assert.match(results["/podarki"].body, /href="\/account"/);
assert.match(results[product].body, /Снежный шар/);
assert(results[product].body.includes("Вы сами выбираете, чем наполнить подарок"));
assert(results[product].body.includes("Можно ли подарить шар с одним главным письмом?"));
if (preview) {
  const { body } = results[product];
  assert(body.includes(`href="${product}/create"`) && body.includes(`href="${product}/demo"`));
  if (open) {
    for (const path of ["/", "/podarki", product]) {
      assert.doesNotMatch(results[path].body, /вручение пока недоступно|оплата и вручение пока недоступны|после открытия продаж/i);
    }
    assert(body.includes("Оплата перед вручением"));
  } else assert(body.includes("Вручение пока недоступно"));
  assert.match(results[product + "/create"].body, /<meta name="robots" content="noindex, nofollow"/);
  assert.match(results[product + "/create"].body, /editor\.html#server=new/);
  assert.match(results[product + "/demo"].response.headers.get("x-robots-tag") ?? "", /noindex/);
  assert.match(results[product + "/demo"].body, /\/runtime\/v1\/scene\.html\?mode=demo/);
}
assert.match(results[product].body, /property="og:image" content="[^"]*landscape\.webp"/);
assert.match(results["/sitemap.xml"].body, /https:\/\/slovesto\.ru\/podarki<\/loc>/);
assert(results["/sitemap.xml"].body.includes(canonical + product + "</loc>"));
assert.doesNotMatch(results["/sitemap.xml"].body, /\/p\/|\/create<|\/demo</);
assert.match(results[api+"/runtime/v1/media/landscape.webp"].response.headers.get("content-type") ?? "", /image\/webp/);
assert.match(results["/robots.txt"].body, /Sitemap:/i);
console.log(JSON.stringify({ origin: origin.origin, status: expected, metadata: "verified", sitemap: "verified" }, null, 2));
