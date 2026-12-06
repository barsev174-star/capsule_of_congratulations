import type { ReactElement } from "react";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readPhoto: vi.fn(), templateAsset: vi.fn() }));
vi.mock("./service", () => ({ getPublicSharePhotoForToken: mocks.readPhoto }));
vi.mock("@/app/api/template-export-asset/route", () => ({ GET: mocks.templateAsset }));
vi.mock("./media-storage", () => ({
  readPublicSharePhotoDerivative: async () => Buffer.from("photo"),
  preparePublicSharePhotoResponse: async () => ({ file: Buffer.from("photo"), contentType: "image/png" })
}));

import { inlineExportImages } from "./inline-export-images";

const origin = "http://local.invalid";
const photoId = "22cd5be0-92c7-4615-b5b9-7debfffb2204";

it("embeds transformed template assets and only derivatives authorized for the current share", async () => {
  mocks.templateAsset.mockResolvedValue(new Response("template", { headers: { "Content-Type": "image/png" } }));
  mocks.readPhoto.mockResolvedValue({ storagePath: "fixture", fileName: "photo.png" });
  const Card = () => <div style={{ color: undefined }}>
    {/* eslint-disable-next-line @next/next/no-img-element -- Export rasterizer input */}
    <img alt="" src={origin + "/api/template-export-asset?src=%2Ftemplates%2Fexample%2Fpage.webp"} />
    {/* eslint-disable-next-line @next/next/no-img-element -- Export rasterizer input */}
    <img alt="" src={origin + "/share/test/photo/" + photoId + "?export=1"} />
  </div>;
  const layout = await inlineExportImages(<Card />, origin, "test") as ReactElement<{ children: ReactElement<{src: string}>[] }>;
  expect(layout.props.children.map((image) => image.props.src)).toEqual([
    "data:image/png;base64,dGVtcGxhdGU=", "data:image/png;base64,cGhvdG8="
  ]);
  expect(mocks.readPhoto).toHaveBeenCalledWith("test", photoId);
  /* eslint-disable-next-line @next/next/no-img-element -- Export rasterizer input */
  await expect(inlineExportImages(<img alt="" src={origin + "/share/other/photo/" + photoId} />, origin, "test"))
    .rejects.toThrow("Unexpected export image path");
});
