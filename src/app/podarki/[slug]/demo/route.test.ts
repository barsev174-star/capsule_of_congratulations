// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

const request = new Request("http://localhost/podarki/snezhnyy-shar/demo");
const context = { params: Promise.resolve({ slug: "snezhnyy-shar" }) };

it("keeps the direct demo behind the product gate and resolves assets from the versioned folder", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SLOVESTO_LOCAL_GIFT_PREVIEW", "");
  expect((await GET(request, context)).status).toBe(404);
  vi.stubEnv("SLOVESTO_LOCAL_GIFT_PREVIEW", "1");
  expect((await GET(request, context)).status).toBe(404);
  vi.stubEnv("NODE_ENV", "development");
  const response = await GET(request, context);
  expect(response.status).toBe(200);
  expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  const html = await response.text();
  expect(html).toContain('<base href="/api/personal-gifts/snezhnyy-shar/runtime/v1/">');
  expect(html).toContain('id="giftLoading"');
  expect(html).not.toContain("<iframe");
});
