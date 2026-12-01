import { attachGiftLoading } from "./gift-loading.js";

const loading = attachGiftLoading(document.getElementById("giftLoading"));
document.addEventListener("gift-runtime:first-frame", () => loading.ready(), { once: true });
document.addEventListener("webglcontextlost", () => loading.fail("Браузер потерял связь с 3D-сценой."), true);

try {
  await import("./app.js");
} catch (error) {
  loading.fail(error?.name === "GiftWebGLUnavailable"
    ? "Для снежного шара нужен браузер с поддержкой WebGL 2."
    : undefined);
  console.warn("Снежный шар не запустился", error?.name);
}
