"use client";

export function LocalVerificationLink() {
  return <button className="slv-button slv-button--secondary" type="button" onClick={() => {
    const value = new URLSearchParams(location.hash.slice(1)).get("verify");
    if (!value) return;
    const url = new URL(value, location.origin);
    if (url.origin === location.origin && url.pathname === "/account/verify") location.assign(url.href);
  }}>Открыть тестовое подтверждение email</button>;
}
