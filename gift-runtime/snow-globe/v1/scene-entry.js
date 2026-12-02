import { attachGiftLoading } from "./gift-loading.js";

const loading = attachGiftLoading(document.getElementById("giftLoading"));
const editorPreview = new URLSearchParams(location.search).get("mode") === "editor" && window.parent !== window;
if (editorPreview) document.body.classList.add("editor-scene");
document.addEventListener("gift-runtime:first-frame", () => {
  loading.ready();
  if (!document.cookie.split('; ').some(c => c.startsWith('slv_advertising_touch='))) return;
  const slug = location.pathname.match(/^\/podarki\/([a-z0-9-]+)\/demo$/)?.[1];
  if (!slug || !document.cookie.split('; ').some(cookie=>cookie.startsWith('slv_advertising_touch='))) return;
  try {
    const [visit, lastActivity] = (sessionStorage.getItem('slovesto:gift-visit:'+slug) ?? '').split(':');
    if (!visit || Date.now()-Number(lastActivity) >= 30*60_000) return;
    void fetch('/api/personal-gifts/'+slug+'/insights?event=demo&visit='+encodeURIComponent(visit),
      {method:'POST',keepalive:true,referrerPolicy:'strict-origin'}).catch(()=>undefined);
  } catch { /* Optional reporting. */ }
}, { once: true });
document.addEventListener("webglcontextlost", () => loading.fail("Браузер потерял связь с 3D-сценой."), true);

try {
  await import("./app.js");
} catch (error) {
  loading.fail(error?.name === "GiftWebGLUnavailable"
    ? "Для снежного шара нужен браузер с поддержкой WebGL 2."
    : undefined);
  console.warn("Снежный шар не запустился", error?.name);
}
