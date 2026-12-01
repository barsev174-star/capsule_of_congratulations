// The scene calls ready after its first complete frame.
export function attachGiftLoading(container) {
  const stage = container.closest(".stage");
  const viewport = stage.querySelector(".viewport");
  const message = container.querySelector("[role=status]");
  const address = container.querySelector("[data-gift-address]");
  const retry = container.querySelector("button");
  let state = "loading";

  const slow = setTimeout(() => {
    if (state !== "loading") return;
    message.textContent = "Сцена загружается дольше обычного.";
    retry.hidden = false;
  }, 10_000);
  const timeout = setTimeout(() => fail("Подарок не успел загрузиться."), 50_000);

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

  function fail(text = "Не удалось загрузить подарок.") {
    if (state === "error") return;
    finish();
    update("error");
    container.inert = false;
    container.removeAttribute("aria-hidden");
    message.textContent = text;
    retry.hidden = false;
  }

  retry.addEventListener("click", () => window.location.reload());
  window.addEventListener("pagehide", finish, { once: true });

  return {
    fail,
    setAddress(value) {
      const text = typeof value === "string" ? Array.from(value.trim()).slice(0, 60).join("") : "";
      address.textContent = text;
      address.hidden = !text;
    },
    ready() {
      if (state !== "loading") return;
      finish();
      update("ready");
      container.inert = true;
      container.setAttribute("aria-hidden", "true");
    }
  };
}
