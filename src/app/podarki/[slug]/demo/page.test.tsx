import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import GiftDemo, { metadata } from "./page";

vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not found"); }
}));

afterEach(() => vi.unstubAllEnvs());

const context = { params: Promise.resolve({ slug: "snezhnyy-shar" }) };

it("keeps the demo behind the product gate and outside the search index", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SLOVESTO_GIFTS_PUBLIC", "");
  await expect(GiftDemo(context)).rejects.toThrow("not found");

  vi.stubEnv("NODE_ENV", "development");
  const demo = await GiftDemo(context);
  expect(renderToStaticMarkup(demo)).not.toContain('src="');
  render(demo);
  expect(metadata.robots).toEqual({ index: false, follow: false });
  expect(screen.getByTitle("Снежный шар")).toHaveAttribute("src",
    "/api/personal-gifts/snezhnyy-shar/runtime/v1/scene.html?mode=demo");
  expect(screen.getByTitle("Снежный шар")).toHaveAttribute("referrerpolicy", "no-referrer");
});
