"use client";

import { useFormStatus } from "react-dom";

export function RecipientEmailSubmit() {
  const { pending } = useFormStatus();
  return <button type="submit" className="slv-button slv-button--secondary" disabled={pending}>
    {pending ? "Отправляем…" : "Отправить ссылку получателю"}
  </button>;
}
