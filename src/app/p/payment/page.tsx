import styles from "../gift-management.module.css";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getOrganizerSession } from "@/lib/organizer/session";
import { getPersonalGiftOrder } from "@/lib/personal-gifts/payments";
import { giftLinks, personalGiftServerEnabled } from "@/lib/personal-gifts/repository";
import { getPersonalGiftTemplate, personalGiftCreateEnabled, personalGiftPaths } from "@/lib/personal-gifts/registry";
import { PaymentStatusRefresh } from "./payment-status-refresh";

export default async function PersonalGiftPayment({ searchParams }: {
  searchParams: Promise<{ order?: string; result?: string }>;
}) {
  const { order: id, result } = await searchParams;
  if (typeof id !== "string" || !personalGiftServerEnabled()) notFound();
  const session = await getOrganizerSession();
  if (!session) {
    return <main className={styles.page}><h1 className="slv-heading-1">Оплата подарка</h1>
      <p>Войдите с подтверждённым email и откройте подарок в кабинете.</p>
      <Link href="/account">Мои подарки</Link></main>;
  }
  const order = await getPersonalGiftOrder(id, session.email);
  const product = order && getPersonalGiftTemplate(order.product_type, order.template_version);
  if (!order || !product || !personalGiftCreateEnabled(product)) notFound();
  const pending = order.status === "CREATED";
  const title = order.status === "PAID" ? "Оплата подтверждена"
    : order.status === "REFUNDED" ? "Средства возвращены"
    : order.status === "REVOKED" ? "Доступ отозван"
    : order.status === "CANCELED" || (pending && result === "canceled") ? "Оплата не завершена"
      : pending ? "Ожидаем подтверждение оплаты" : "Оплата подарка";
  return <main className={styles.page}>
    <h1 className="slv-heading-1" aria-live="polite">{title}</h1>
    {order.status === "PAID" && <p>Вы можете ещё раз проверить содержимое и подготовить подарок к вручению.</p>}
    {pending && <>
      <PaymentStatusRefresh key={id} />
      <p>Подтверждение Robokassa может занять несколько минут. Статус обновится автоматически. Если деньги уже списались, повторная оплата не нужна.</p>
    </>}
    <Link className="slv-button slv-button--primary" href={personalGiftPaths.manage(giftLinks(order.gift_id).manage)} prefetch={false}>
      {order.status === "PAID" ? "Перейти к подготовке подарка" : "Управление подарком"}
    </Link>
  </main>;
}
