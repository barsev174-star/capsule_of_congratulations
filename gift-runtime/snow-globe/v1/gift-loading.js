// The scene calls ready after its first complete frame.
export function attachGiftLoading(container, onFailure) {
  const stage = container.closest(".stage");
  const viewport = stage.querySelector(".viewport");
  const message = container.querySelector("[role=status]");
  const retry = container.querySelector("button");
  let state = "loading";

  const slow = setTimeout(() => {
    if (state !== "loading") return;
    message.textContent = "Сцена загружается дольше обычного.";
  }, 10_000);
  const timeout = setTimeout(() => fail("Подарок не успел загрузиться.", "timeout"), 50_000);

  function update(next) {
    state = next;
    stage.dataset.giftState = next;
    stage.setAttribute("aria-busy", String(next === "loading"));
    viewport.inert = next !== "ready";
  }

  function finish() {
    clearTimeout(slow);
    clearTimeout(timeout);
  }

  function fail(text = "Не удалось загрузить подарок.", kind = "initialization") {
    if (state === "error") return;
    finish();
    update("error");
    container.inert = false;
    container.removeAttribute("aria-hidden");
    message.textContent = text;
    retry.hidden = false;
    onFailure?.(kind);
  }

  retry.addEventListener("click", () => window.location.reload());
  window.addEventListener("pagehide", finish, { once: true });

  return {
    fail,
    ready() {
      if (state !== "loading") return;
      finish();
      update("ready");
      container.inert = true;
      container.setAttribute("aria-hidden", "true");
    }
  };
}
