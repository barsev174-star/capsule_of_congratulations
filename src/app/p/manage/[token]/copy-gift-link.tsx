"use client";

import { hasAcceptedAnalyticsConsent } from "@/lib/client-analytics-consent";
import { useState } from "react";

const invitation = "Для тебя есть небольшой сюрприз. Открой его, когда будет минутка, и насладись маленьким чудом.";

export function CopyGiftLink({ url, trackShare }: { url: string; trackShare: () => Promise<void> }) {
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState("");
  async function share(withMessage: boolean) {
    const text = withMessage ? invitation + "\n" + url : url;
    setManual("");
    try {
      if (withMessage && navigator.share) {
        await navigator.share({ text: invitation, url });
        if (hasAcceptedAnalyticsConsent()) void trackShare().catch(() => undefined);
        setMessage("Подарок передан в меню отправки.");
      } else {
        await navigator.clipboard.writeText(text);
        setMessage(withMessage ? "Приглашение и ссылка скопированы." : "Ссылка скопирована.");
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setManual(text);
      setMessage("Выделите и скопируйте текст.");
    }
  }
  return <><input aria-label="Персональная ссылка получателя" readOnly value={url} onFocus={e => e.target.select()} />
    <button className="slv-button slv-button--secondary" type="button" onClick={() => share(false)}>Скопировать ссылку</button>
    <button className="slv-button slv-button--primary" type="button" onClick={() => share(true)}>Поделиться подарком</button>
    <span role="status">{message}</span>
    {manual && <textarea aria-label="Текст для копирования" readOnly value={manual} onFocus={e => e.target.select()} />}</>;
}

export function GiftCardDownload({ path }: { path: string }) {
  const [named, setNamed] = useState(false);
  const card = path + "?name=" + Number(named);
  return <section><h2>Вручите подарок лично</h2>
    <p>Распечатайте карточку для личного вручения. Если отправляете её в мессенджере, приложите ссылку на подарок.</p>
    {/* The PNG is private and already generated at its print resolution. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={card} width="186" height="262" alt="Ваша подарочная QR-карточка" />
    <label><input type="checkbox" checked={named} onChange={e => setNamed(e.target.checked)} /> Указать имя получателя на карточке</label>
    <a className="slv-button slv-button--secondary" href={card} target="_blank" rel="noreferrer">Посмотреть карточку</a>
    <a className="slv-button slv-button--primary" href={card + "&download"} download="Slovesto.png">Скачать QR-карточку</a>
  </section>;
}
