import {configuredProduct} from "@/lib/personal-gifts/product-settings";
import Link from "next/link";
import Image from "next/image";
import { BrandLogo } from "@/components/brand/brand-logo";
import { redirect } from "next/navigation";
import { listCardDraftsByOrganizerEmail } from "@/lib/cards/repository";
import { getCardLifecycleLabel } from "@/lib/cards/lifecycle";
import { getOrganizerSession } from "@/lib/organizer/session";
import { templateRegistry } from "@/lib/templates/registry";
import { deletePersonalDraft, deleteOrganizerCardAction, logoutOrganizerAction, restoreOrganizerCardAction } from "./actions";
import { startCardFromShowcaseAction } from "@/app/home-actions";
import styles from "./account.module.css";
import { listPersonalGiftDrafts } from "@/lib/personal-gifts/repository";
import { GiftProductImage } from "../podarki/gift-site";
import { isSnowGlobeDraft } from "@/lib/personal-gifts/snow-globe";
import { personalGiftCheckoutEnabled, getPersonalGiftTemplate, personalGiftCreateEnabled, personalGiftPaths } from "@/lib/personal-gifts/registry";

const filters = [
  ["all", "Все", "Здесь появятся ваши подарки"],
  ["collective", "Коллективные открытки", "У вас пока нет коллективных открыток"],
  ["personal", "Личные подарки", "У вас пока нет личных подарков"]
] as const;

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const session = await getOrganizerSession();
  if (!session) redirect("/account/login");
  const { type } = await searchParams;
  const [filter, , empty] = filters.find(([id]) => id === type) ?? filters[0];
  const personalEnabled = personalGiftCreateEnabled();
  const [cards, gifts] = await Promise.all([
    filter === "personal" ? [] : listCardDraftsByOrganizerEmail(session.email),
    filter !== "collective" && personalEnabled ? listPersonalGiftDrafts(session.email) : []
  ]);
  const entries = [
    ...cards.map(card => ({ kind: "collective" as const, date: new Date(card.updatedAt).getTime(), card })),
    ...gifts.map(gift => ({ kind: "personal" as const, date: gift.updatedAt.getTime(), gift }))
  ].sort((a, b) => b.date - a.date);

  return (
    <main className={styles.page}>
      <div className={styles.dashboardShell}>
        <header className={styles.dashboardHeader}>
          <div><Link href="/" className={styles.brand}><BrandLogo /></Link><p>{session.email}</p></div>
          <form action={logoutOrganizerAction}><button type="submit" className={styles.secondaryButton}>Выйти</button></form>
        </header>
        <section className={styles.dashboardIntro}>
          <h1>Мои подарки</h1>
          <details className={styles.createMenu}>
            <summary className="slv-button slv-button--primary">Создать подарок</summary>
            <form action={startCardFromShowcaseAction}><button type="submit" className="slv-button slv-button--secondary">Коллективная открытка</button></form>
            <Link href={personalGiftPaths.catalog} className="slv-button slv-button--secondary">Личный подарок</Link>
          </details>
        </section>
        <nav className={styles.accountFilters} aria-label="Тип подарка">
          {filters.map(([id, label]) => <Link key={id} href={id === "all" ? "/account" : `/account?type=${id}`}
            className={`slv-button slv-button--${filter === id ? "primary" : "secondary"}`} aria-current={filter === id ? "page" : undefined}>{label}</Link>)}
        </nav>
        {entries.length === 0 ? <section className={styles.emptyCard}><h2>{empty}</h2></section> :
          <section className={styles.cardGrid}>
            {entries.map((entry) => {
              if (entry.kind === "personal") return <PersonalCard key={entry.gift.id} gift={entry.gift} />;
              const card = entry.card;
              const lifecycle = {
                paymentStatus: card.paymentStatus,
                collectionStatus: card.collectionStatus ?? "DRAFT",
                deliveryStatus: card.deliveryStatus ?? "PREPARING"
              };
              const delivered = lifecycle.paymentStatus === "PAID" && lifecycle.deliveryStatus === "DELIVERED";
              const isDeleted = Boolean(card.deletedAt);
              return (
                <article key={card.id} className={`${styles.card} ${isDeleted ? styles.deletedCard : ""}`}>
                  <div className={styles.cardTop}><span>{isDeleted ? "Удалена" : getCardLifecycleLabel(lifecycle)}</span><time>{new Date(card.updatedAt).toLocaleDateString("ru-RU")}</time></div>
                  <img src={templateRegistry.get(card.templateId ?? "")?.catalog?.preview ?? "/brand/og-default-1200x630.png"} alt="Обложка открытки" width="320" height="130"/>
                  <h2>{card.recipientName || "Новая открытка"}</h2>
                  <p>{isDeleted && (card.purgeAt ?? card.purgeAfter)
                    ? `Скрыта. Можно восстановить до ${new Date(card.purgeAt ?? card.purgeAfter ?? "").toLocaleDateString("ru-RU")}.`
                    : card.occasionText || "Событие пока не указано"}</p>
                  {isDeleted ? (
                    <form action={restoreOrganizerCardAction} className={styles.cardActions}>
                      <input type="hidden" name="cardId" value={card.id} />
                      <button type="submit" className={styles.secondaryButton}>Восстановить</button>
                    </form>
                  ) : (
                    <div className={styles.cardActions}>
                      <Link href={`/manage/${card.id}`} className="slv-button slv-button--primary">Управлять</Link>
                      <Link href={delivered ? `/gift/${card.finalSlug}` : `/preview/${card.id}`} className={styles.secondaryLink}>{delivered ? "Открыть" : "Предпросмотр"}</Link>
                      <form action={deleteOrganizerCardAction}>
                        <input type="hidden" name="cardId" value={card.id} />
                        <button type="submit" className={styles.secondaryButton}>Удалить</button>
                      </form>
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        }
      </div>
    </main>
  );
}

async function PersonalCard({ gift }: { gift: Awaited<ReturnType<typeof listPersonalGiftDrafts>>[number] }) {
  const product = await configuredProduct(getPersonalGiftTemplate(gift.productType, gift.templateVersion));
  const draft = isSnowGlobeDraft(gift.draft) ? gift.draft : null;
  const expired = gift.expiresAt <= new Date();
  const accessClosed = expired || gift.revoked || !gift.freeAccess && ["REFUNDED", "REVOKED"].includes(gift.paymentStatus);
  const published = gift.publicationStatus === "PUBLISHED";
  const paid = gift.paymentStatus === "PAID";
  const canPay = !gift.freeAccess && !accessClosed && !paid && gift.ready && product && personalGiftCheckoutEnabled(product);
  const edit = !accessClosed && !published && !paid && !gift.freeAccess && !canPay;
  const state = expired ? "Срок хранения истёк" : gift.revoked ? "Доступ отозван" : !gift.freeAccess && gift.paymentStatus === "REFUNDED" ? "Возврат выполнен"
    : gift.paymentStatus === "REVOKED" ? "Доступ отозван" : published ? "Готов к вручению"
      : gift.freeAccess ? "Бесплатное вручение" : paid ? "Оплачен" : gift.ready ? "Черновик готов" : "Черновик";
  const label = accessClosed || published ? "Управлять подарком" : paid || gift.freeAccess ? "Подготовить к вручению"
    : canPay ? "Оплатить" : "Продолжить оформление";
  return <article className={styles.card}>
    <div className={styles.cardTop}><span data-ready={gift.ready && !accessClosed}>{state}</span><time dateTime={gift.updatedAt.toISOString()}>{gift.updatedAt.toLocaleDateString("ru-RU")}</time></div>
    {product && (product.type === "snow-globe"
      ? <Image src={personalGiftPaths.runtime(product, "media/loading.webp")} alt="Снежный шар у зимнего окна"
          width={420} height={240} loading="lazy" unoptimized />
      : <GiftProductImage product={product} sizes="(max-width: 640px) 160px, 220px" />)}
    <h2>{product?.marketing.name ?? "Личный подарок"}</h2>
    {draft?.recipient && <p>{draft.recipient}</p>}
    <p>{expired ? "Срок истёк" : "Доступен"} {expired ? "" : "до "}{gift.expiresAt.toLocaleDateString("ru-RU", {timeZone:"Europe/Moscow"})}</p>
    <div className={styles.cardActions}>
      <Link href={edit ? personalGiftPaths.edit(gift.edit) : personalGiftPaths.manage(gift.manage!)} prefetch={false}
        className="slv-button slv-button--primary">{label}</Link>
      {!accessClosed && !published && !edit && <Link href={personalGiftPaths.edit(gift.edit)} prefetch={false}
        className="slv-button slv-button--secondary">Редактировать</Link>}
    </div>
    {!gift.freeAccess && gift.paymentStatus==="UNPAID" && !published && <details><summary>Удалить черновик</summary><form action={deletePersonalDraft}>
      <input type="hidden" name="id" value={gift.id}/><label><input type="checkbox" name="confirm" required/> Удалить содержимое без восстановления</label>
      <button type="submit">Удалить</button></form></details>}
  </article>;
}
