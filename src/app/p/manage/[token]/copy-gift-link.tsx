"use client";

import { useState } from "react";

export function CopyGiftLink({ path }: { path: string }) {
  const [message, setMessage] = useState("");
  return <>
    <button className="slv-button slv-button--secondary" type="button" onClick={async () => {
      try {
        await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
        setMessage("Ссылка скопирована.");
      } catch {
        setMessage("Скопируйте адрес ссылки вручную.");
      }
    }}>Скопировать ссылку</button>
    <span role="status">{message}</span>
  </>;
}
