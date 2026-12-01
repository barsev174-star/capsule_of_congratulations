// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, HEAD } from "./route";

const slug = "snezhnyy-shar";
const request = (path: string, init?: RequestInit) =>
  new Request(`http://localhost/api/personal-gifts/${slug}/runtime/v1/${path}`, init);
const context = (...segments: string[]) => ({ params: Promise.resolve({ slug, asset: ["v1", ...segments] }) });

afterEach(() => vi.unstubAllEnvs());

describe("personal gift runtime", () => {
  it("closes production URLs and only serves manifest files when enabled", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SLOVESTO_LOCAL_GIFT_PREVIEW", "");
    expect((await GET(request("scene.html"), context("scene.html"))).status).toBe(404);
    vi.stubEnv("SLOVESTO_LOCAL_GIFT_PREVIEW", "1");
    expect((await GET(request("scene.html"), context("scene.html"))).status).toBe(404);
    vi.stubEnv("NODE_ENV", "development");
    const scene = await GET(request("scene.html"), context("scene.html"));
    expect(scene.status).toBe(200);
    expect(scene.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(scene.headers.get("cache-control")).toBe("private, no-store");
    expect(await scene.text()).toContain("giftLoading");
    const styles = await HEAD(request("editor.css", { method: "HEAD" }), context("editor.css"));
    expect(styles.headers.get("cache-control")).toBe("private, no-cache");
    expect((await GET(request("server.mjs"), context("server.mjs"))).status).toBe(404);
    expect((await GET(request("scene.html"), context("..", "scene.html"))).status).toBe(404);
  });

  it("serves a video range while HEAD leaves the body empty", async () => {
    vi.stubEnv("SLOVESTO_LOCAL_GIFT_PREVIEW", "1");
    const video = await GET(request("media/story.mp4", { headers: { Range: "bytes=0-31" } }), context("media", "story.mp4"));
    expect(video.status).toBe(206);
    expect(video.headers.get("content-range")).toMatch(/^bytes 0-31\/\d+$/);
    expect((await video.arrayBuffer()).byteLength).toBe(32);
    const head = await HEAD(request("media/story.mp4", { method: "HEAD" }), context("media", "story.mp4"));
    expect(head.status).toBe(200);
    expect(head.headers.get("accept-ranges")).toBe("bytes");
    expect(head.body).toBeNull();
  });
});
