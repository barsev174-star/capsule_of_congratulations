import { attachGiftLoading } from "./gift-loading.js";

const mode = new URLSearchParams(location.search).get("mode");
const embedded = window.parent !== window;
const demo = embedded && mode === "demo";
const send = (type, options = {}) => {
  if (demo) window.parent.postMessage({ type: "slovesto:demo-" + type, ...options }, location.origin);
};
let state;
let failure;
let resourceError = false;
const loading = attachGiftLoading(document.getElementById("giftLoading"), (detail) => {
  state = "error";
  failure = detail;
  send("error", {detail});
});
if (embedded && mode === "editor") document.body.classList.add("editor-scene");
if (demo) {
  document.addEventListener("gift-runtime:resource-error", () => {
    resourceError = true;
    send("error", {detail:"resource"});
  }, { once:true });
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== "slovesto:demo-status") return;
    if (resourceError && failure !== "resource") send("error", {detail:"resource"});
    if (state === "ready") send("ready");
    if (state === "error") send("error", {detail:failure});
  });
}
document.addEventListener("gift-runtime:first-frame", () => {
  loading.ready();
  if (state === "error") return;
  state = "ready";
  send("ready", {duration:performance.now()});
}, { once:true });
document.addEventListener("webglcontextlost", () => loading.fail("Браузер потерял связь с 3D-сценой.", "webgl"), true);

try {
  await import("./app.js");
} catch (error) {
  const unsupported = error?.name === "GiftWebGLUnavailable";
  loading.fail(unsupported ? "Для снежного шара нужен браузер с поддержкой WebGL 2." : undefined,
    unsupported ? "webgl" : resourceError ? "resource" : "initialization");
  console.warn("Снежный шар не запустился", error?.name);
}
