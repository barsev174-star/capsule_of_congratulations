import Link from "next/link";
import { notFound } from "next/navigation";
import { getOrganizerSession } from "@/lib/organizer/session";
import { getPersonalGiftOrder } from "@/lib/personal-gifts/payments";
import { giftLinks, personalGiftServerEnabled } from "@/lib/personal-gifts/repository";
import { getPersonalGiftTemplate, personalGiftCreateEnabled, personalGiftPaths } from "@/lib/personal-gifts/registry";

export default async function PersonalGiftPayment({ searchParams }: {
  searchParams: Promise<{ order?: string; result?: string }>;
}) {
  const { order: id, result } = await searchParams;
  if (typeof id !== "string" || !personalGiftServerEnabled()) notFound();
  const session = await getOrganizerSession();
  if (!session) {
    return <main className="slv-container"><h1 className="slv-heading-1">Оплата подарка</h1>
      <p>Войдите с подтверждённым email и откройте подарок в кабинете.</p>
      <Link href="/account">Мои подарки</Link></main>;
  }
  const order = await getPersonalGiftOrder(id, session.email);
  const product = order && getPersonalGiftTemplate(order.product_type, order.template_version);
  if (!order || !product || !personalGiftCreateEnabled(product)) notFound();
  const pending = order.status === "CREATED";
  const title = order.status === "PAID" ? "Оплата подтверждена"
    : pending && result === "canceled" ? "Оплата не завершена"
      : pending ? "Ожидаем подтверждение оплаты" : "Оплата подарка";
  return <main className="slv-container" style={{ paddingBlock: 36 }}>
    <h1 className="slv-heading-1">{title}</h1>
    {pending && <p>Если деньги списались, дождитесь подтверждения Robokassa и обновите страницу.</p>}
    <Link className="slv-button slv-button--primary" href={personalGiftPaths.manage(giftLinks(order.gift_id).manage)} prefetch={false}>
      Управление подарком
    </Link>
  </main>;
}
