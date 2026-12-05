import { configuredProduct } from "@/lib/personal-gifts/product-settings";
import { ADVERTISING_COOKIE, parseBrowserAttribution } from "@/lib/advertising/attribution";
import { GiftProductImage } from "@/app/podarki/gift-site";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requestOrganizerAccess } from "@/lib/organizer/service";
import { hasPendingPersonalGiftAccess } from "@/lib/organizer/repository";
import { getOrganizerSession } from "@/lib/organizer/session";
import {
  formatPersonalGiftPrice, getPersonalGiftTemplate, personalGiftCheckoutEnabled, personalGiftCommercialHandoffEnabled,
  personalGiftCreateEnabled, personalGiftPaths
} from "@/lib/personal-gifts/registry";
import { createPersonalGiftCheckout, latestPersonalGiftOrder, PersonalGiftPaymentError } from "@/lib/personal-gifts/payments";
import { recipientMailEnabled, recipientRightsVersion, sendPersonalGiftEmail } from "@/lib/personal-gifts/email";
import { logger } from "@/lib/logger";
import { LocalVerificationLink } from "./local-verification-link";
import { GiftStatusRefresh } from "../../gift-status-refresh";
import { recordGiftCheckoutSignal, recordGiftMilestone } from "@/lib/personal-gifts/insights";
import { isSnowGlobeDraft } from "@/lib/personal-gifts/snow-globe";
import styles from "../../gift-management.module.css";
import { CopyGiftLink, GiftCardDownload } from "./copy-gift-link";
import { RecipientEmailSubmit } from "./recipient-email-submit";
import {
  expiredPersonalGift, findPersonalGift, findPersonalGiftSignIn, getPersonalGiftHandoff, giftGuestCookie, giftSnapshot, giftTokenPattern,
  personalGiftServerEnabled, publishPersonalGift, publishPersonalGiftTest, testGiftHandoffEnabled
} from "@/lib/personal-gifts/repository";

// Native form submissions need an Origin even before hydration. Only the site origin may be sent.
export const metadata = { referrer: "strict-origin" } as const;

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ status?: string; preview?: string; view?: string }> };

async function readManage(token: string) {
  if (!personalGiftServerEnabled() || !personalGiftCreateEnabled()) notFound();
  const [session, jar] = await Promise.all([getOrganizerSession(), cookies()]);
  const guest = jar.get(giftGuestCookie)?.value;
  const gift = await findPersonalGift(token, "manage", session?.email, guest);
  const product = gift && await configuredProduct(getPersonalGiftTemplate(gift.product_type, gift.template_version));
  if (!gift || !product || !personalGiftCreateEnabled(product)) notFound();
  return { gift, product, email: session?.email, guest };
}

async function claim(token: string, form: FormData) {
  "use server";
  const { gift } = await readManage(token);
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (gift.buyer_email || String(form.get("website") ?? "")) notFound();
  const manage = personalGiftPaths.manage(token);
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) redirect(manage + "?status=email");
  await sendAccess(token, gift.id, email);
}

async function signInAgain(token: string) {
  "use server";
  if (!personalGiftServerEnabled() || !personalGiftCreateEnabled()) notFound();
  const jar = await cookies();
  const gift = await findPersonalGiftSignIn(token, "manage", jar.get(giftGuestCookie)?.value);
  if (!gift) notFound();
  await sendAccess(token, gift.id, gift.buyer_email);
}

async function sendAccess(token: string, giftId: string, email: string) {
  const manage = personalGiftPaths.manage(token);
  let status = "sent";
  let devAccessUrl: string | undefined;
  try {
    const result = await requestOrganizerAccess(email, { claimPersonalGiftId: giftId });
    if (result.limited) status = "limited";
    else devAccessUrl = result.devAccessUrl;
  } catch { status = "error"; }
  if (devAccessUrl && process.env.SLOVESTO_TEST_HANDOFF === "1") redirect(manage + "?status=sent#verify=" + encodeURIComponent(devAccessUrl));
  redirect(manage + "?status=" + status);
}

async function handoff(token: string) {
  "use server";
  const { email, guest } = await readManage(token);
  const recipient = await publishPersonalGiftTest(token, email, guest);
  const manage = personalGiftPaths.manage(token);
  if (!recipient) redirect(manage + "?status=unavailable");
  redirect(manage + "?preview=" + encodeURIComponent(recipient));
}

async function checkout(token: string, form: FormData) {
  "use server";
  const { gift, product, email } = await readManage(token);
  if (!email || gift.buyer_email !== email) notFound();
  const jar = await cookies();
  const track = Boolean(parseBrowserAttribution(jar.get(ADVERTISING_COOKIE)?.value));
  if (track) await recordGiftCheckoutSignal(gift.id).catch(() => undefined);
  let url: string;
  try {
    url = await createPersonalGiftCheckout({
      giftId: gift.id, product, email, offerAccepted: form.get("offer") === "on", privacyAccepted: form.get("privacy") === "on"
    });
  } catch (error) {
    if (track) await recordGiftCheckoutSignal(gift.id,
      error instanceof PersonalGiftPaymentError ? error.analyticsKind : "internal").catch(() => undefined);
    if (!(error instanceof PersonalGiftPaymentError)) {
      logger.error("payment.personal_gift_checkout_failed", "Personal gift checkout failed", { failure: error });
    }
    redirect(personalGiftPaths.manage(token) + (error instanceof PersonalGiftPaymentError ? "?status=checkout" : "?status=error"));
  }
  redirect(url);
}

async function publish(token: string, form: FormData) {
  "use server";
  const { email, product } = await readManage(token);
  if (!email || !personalGiftCommercialHandoffEnabled(product)) notFound();
  const recipient = form.get("confirm") === "on" && await publishPersonalGift(token, email);
  if (recipient) {
    const { gift } = await readManage(token);
    await sendPersonalGiftEmail(gift.id, "ready", { email }).catch(() => "error");
  }
  redirect(personalGiftPaths.manage(token) + (recipient ? "?status=published" : "?status=unavailable"));
}

async function emailLink(token: string, form: FormData) {
  "use server";
  const { gift, email } = await readManage(token);
  if (!email || gift.buyer_email !== email) notFound();
  const kind = form.get("kind");
  if (kind !== "manage" && kind !== "recipient" && kind !== "paid" && kind !== "ready") notFound();
  const recipient = String(form.get("recipient") ?? "").trim();
  if (kind === "recipient" && !recipientMailEnabled(gift.is_test)) notFound();
  if (kind === "recipient" && form.get("confirmRecipient") !== "on") redirect(personalGiftPaths.manage(token)+"?status=recipient-confirm#recipient-email");
  if (kind === "recipient" && (recipient.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient))) {
    redirect(personalGiftPaths.manage(token) + "?status=recipient-email#recipient-email");
  }
  const status = await sendPersonalGiftEmail(gift.id, kind, { email, recipient, retry: true, rightsVersion: recipientRightsVersion }).catch(() => "error");
  const result = status === "sent" ? "delivered" : status;
  redirect(personalGiftPaths.manage(token) + (kind === "recipient" ? "?status=recipient-" + result + "#recipient-email" : "?status=" + result));
}

async function trackShare(token: string) {
  "use server";
  const { gift, email } = await readManage(token);
  const jar = await cookies();
  if (email && parseBrowserAttribution(jar.get(ADVERTISING_COOKIE)?.value) && await getPersonalGiftHandoff(gift.id, email)) {
    await recordGiftMilestone(gift.id, "share");
  }
}

const statusText = {
  confirm: "Подтвердите право использовать адрес получателя.",
  email: "Укажите действующий email.",
  limited: "Ссылку уже отправляли несколько раз. Попробуйте позже.",
  error: "Не удалось отправить письмо. Попробуйте ещё раз.",
  unavailable: "Действие сейчас недоступно. Проверьте состояние подарка.",
  expired: "Ссылка больше не действует. Подарок сохранён. Запросите новое письмо.",
  checkout: "Платёж не начат. Проверьте готовность подарка и подтверждение условий оплаты.",
  published: "Подарок готов к вручению. Скопируйте ссылку получателя.",
  delivered: "Почтовый сервис принял письмо к отправке."
} as const;

export default async function ManageGift({ params, searchParams }: Props) {
  const { token } = await params;
  if (!personalGiftServerEnabled() || !personalGiftCreateEnabled()) notFound();
  const [{ status, preview, view }, session, jar] = await Promise.all([searchParams, getOrganizerSession(), cookies()]);
  const email = session?.email;
  const guest = jar.get(giftGuestCookie)?.value;
  const gift = await findPersonalGift(token, "manage", email, guest);
  if (!gift) {
    if (await expiredPersonalGift(token, email, guest)) {
      return <main className={styles.page}><h1 className="slv-heading-1">Срок хранения подарка истёк</h1>
        <p>Послания и фотография больше недоступны.</p><Link href="/podarki">Личные подарки</Link></main>;
    }
    const signIn = await findPersonalGiftSignIn(token, "manage", guest);
    if (!signIn) notFound();
    const waiting = await hasPendingPersonalGiftAccess(signIn.id);
    return <main className={styles.page}>
      <h1 className="slv-heading-1">Войдите, чтобы продолжить</h1>
      <GiftStatusRefresh />
      <p role="status">{waiting
        ? "Письмо для входа отправлено. Откройте ссылку из письма в этом браузере, чтобы вернуться к подарку."
        : "Email подтверждён, подарок сохранён. Чтобы продолжить в этом браузере, войдите по новой ссылке. Мы отправим её на подтверждённый адрес."}</p>
      {status && !(waiting && status === "expired") && Object.hasOwn(statusText, status)
        && <p role="status">{statusText[status as keyof typeof statusText]}</p>}
      {status === "sent" && waiting && testGiftHandoffEnabled() && <p><LocalVerificationLink /></p>}
      {!waiting && <form action={signInAgain.bind(null, token)}>
        <button className="slv-button slv-button--primary" type="submit">Получить ссылку для входа</button>
      </form>}
    </main>;
  }
  const product = await configuredProduct(getPersonalGiftTemplate(gift.product_type, gift.template_version));
  if (!product || !personalGiftCreateEnabled(product)) notFound();
  const item = giftSnapshot(gift, true, product);
  const waiting = !gift.buyer_email && await hasPendingPersonalGiftAccess(gift.id);
  const justVerified = Boolean(gift.buyer_email && (status === "sent" || status === "verified"));
  const price = formatPersonalGiftPrice({ priceKopecks: item.checkoutPriceKopecks ?? product.priceKopecks });
  const test = testGiftHandoffEnabled();
  const editable = !gift.access_revoked_at && gift.publication_status === "DRAFT" && (item.freeAccess || ["UNPAID", "PAID"].includes(gift.payment_status));
  const canCheckout = !item.freeAccess && !item.revoked && gift.payment_status === "UNPAID" && personalGiftCheckoutEnabled(product);
  const latestOrder = canCheckout && email ? await latestPersonalGiftOrder(gift.id, email) : undefined;
  const canPublish = (item.freeAccess || gift.payment_status === "PAID") && editable && personalGiftCommercialHandoffEnabled(product);
  const delivery = email && gift.publication_status === "PUBLISHED" && await getPersonalGiftHandoff(gift.id, email);
  const draft = isSnowGlobeDraft(item.draft) ? item.draft : null;
  const notes = draft?.notes.filter(note => note.body.trim()).length ?? 0;
  const main = Boolean(draft?.main?.enabled && draft.main.body.trim());
  const missing = [
    !draft?.recipient.trim() && "имя получателя", !draft?.sender.trim() && "имя отправителя",
    !draft?.title.trim() && "надпись на шаре", !main && notes < 3 && "главное письмо или три послания в игрушках"
  ].filter(Boolean);
  const previewHref = personalGiftPaths.manage(token) + "?view=preview";
  if (view === "preview" && item.ready && (editable || delivery)) {
    return <main><iframe key={item.edit} className={styles.experience} referrerPolicy="no-referrer" allow="autoplay"
      title="Предпросмотр подарка" src={personalGiftPaths.runtime(product, product.runtime.scene) + "#owner=" + item.edit} /></main>;
  }
  return (
    <main className={styles.page}>
      <Link href="/account">Мои подарки</Link>
      <div className={styles.hero}>
        <GiftProductImage product={product} eager />
        <div><h1 className="slv-heading-1">{delivery ? "Ваш подарок готов!" : gift.payment_status === "PAID" ? "Подарок оплачен" : "Ваш подарок"}</h1>
          <p>{delivery ? "Осталось вручить его близкому человеку" : canPublish ? "Посмотрите подарок ещё раз и подготовьте его к вручению." : product.marketing.name}</p>
          <strong>{product.marketing.name}{draft?.recipient && " · " + draft.recipient}</strong>
          <p>{[notes > 0 && `Посланий в игрушках — ${notes}`, main && "Главное письмо", item.photo && "Личная фотография"].filter(Boolean).join(" · ")}</p>
          <p>{delivery ? "Доступен" : "Хранится"} до {gift.expires_at.toLocaleDateString("ru-RU", {dateStyle:"long", timeZone:"Europe/Moscow"})}</p>
        </div>
      </div>
      {editable && <p>{item.freeAccess ? "Вручение предоставлено бесплатно" : gift.payment_status === "PAID" ? "Оплата подтверждена" : price} · {item.ready ? "Подарок заполнен" : "Добавьте " + missing.join(", ") + "."}</p>}
      {!item.freeAccess && gift.payment_status === "REFUNDED" && <p>Средства возвращены. Вручение недоступно.</p>}
      {(item.revoked || gift.payment_status === "REVOKED") && <p>Доступ к вручению отозван.</p>}
      {item.ready && (editable || delivery) && <Link className="slv-button slv-button--secondary" href={previewHref} prefetch={false}>{delivery ? "Посмотреть готовый подарок" : "Полный предпросмотр"}</Link>}
      {status !== "published" && status && !(waiting && status === "expired") && Object.hasOwn(statusText, status)
        && <p role="status">{statusText[status as keyof typeof statusText]}</p>}
      {justVerified && <p role="status">Email подтверждён. Подарок сохранён.</p>}
      {justVerified && canCheckout && item.ready && <p><a className="slv-button slv-button--primary" href="#payment">Продолжить оплату</a></p>}
      {status === "sent" && waiting && test && <p><LocalVerificationLink /></p>}
      {editable && <p><Link className="slv-button slv-button--secondary" referrerPolicy="no-referrer" href={personalGiftPaths.edit(item.edit)} prefetch={false}>Продолжить редактирование</Link></p>}
      {waiting && <section>
        <h2 className="slv-heading-3">Проверьте почту</h2>
        <p role="status">Письмо отправлено. Подарок сохранён. Подтвердите email по ссылке из письма, чтобы продолжить оплату. Ссылка действует 15 минут.</p>
        <GiftStatusRefresh />
      </section>}
      {!waiting && !gift.buyer_email && status === "sent" && <p role="status">{statusText.expired}</p>}
      {!gift.buyer_email && (
        <form action={claim.bind(null, token)} style={{ maxWidth: 380 }} hidden={waiting}>
          <label className="slv-field">Email для восстановления доступа<input name="email" type="email" maxLength={254} required autoComplete="email" /></label>
          <input name="website" tabIndex={-1} autoComplete="off" hidden />
          <p>Подтвердите адрес, чтобы открывать подарок в кабинете и редактировать с другого устройства.</p>
          <button className="slv-button slv-button--secondary" type="submit">Отправить ссылку</button>
        </form>
      )}
      {canCheckout && <section id="payment" style={{ marginBlock: 24 }}>
        <h2 className="slv-heading-3">Оплата подарка</h2>
        {latestOrder?.status === "CREATED" && <p role="status">Счёт создан. Если вы уже оплатили подарок, <Link href={"/p/payment?order=" + latestOrder.id}>проверьте подтверждение оплаты</Link>.</p>}
        {latestOrder?.status === "CANCELED" && <p>Платёж не завершён. Вы можете повторить оплату.</p>}
        {!gift.buyer_email ? <p>Подтвердите email выше, чтобы перейти к оплате.</p> : !item.ready
          ? <p>Заполните обязательные поля, добавьте главное письмо или не менее трёх посланий в игрушках и сохраните подарок.</p> :
          <form action={checkout.bind(null, token)}>
            <p><label><input name="offer" type="checkbox" required /> Принимаю <Link href="/offer">публичную оферту</Link>, <Link href="/p/payment/terms">условия покупки личного подарка</Link> и <Link href="/refunds">правила возврата</Link></label></p>
            <p><label><input name="privacy" type="checkbox" required /> Я ознакомился с <Link href="/privacy">политикой обработки персональных данных</Link></label></p>
            <button type="submit" className="slv-button slv-button--primary">Оплатить подарок · {price}</button>
          </form>}
      </section>}
      {canPublish && <section id="payment" style={{ marginBlock: 24 }}>
        <h2 className="slv-heading-3">Вручение</h2>
        <form action={publish.bind(null, token)}>
          <p>После подготовки подарка к вручению изменить его содержимое будет нельзя. Убедитесь, что всё готово.</p>
          <p><label><input name="confirm" type="checkbox" required /> Подтверждаю, что подарок готов</label></p>
          <button type="submit" className="slv-button slv-button--primary" disabled={!item.ready}>Подготовить к вручению</button>
        </form>
      </section>}
      {delivery && <section id="payment" style={{ marginBlock: 24 }}>
        <h2 className="slv-heading-3">Отправьте персональную ссылку</h2>
        <CopyGiftLink trackShare={trackShare.bind(null, token)} url={new URL(delivery.path, process.env.NEXT_PUBLIC_SITE_URL || "https://slovesto.ru").href} />
        {recipientMailEnabled(gift.is_test) && <details id="recipient-email" open={status?.startsWith("recipient-")}>
          <summary>Отправить по email</summary>
          {status?.startsWith("recipient-") && Object.hasOwn(statusText, status.slice(10)) &&
            <p className={styles.recipientNotice} role="status">{statusText[status.slice(10) as keyof typeof statusText]}</p>}
          <form action={emailLink.bind(null, token)} className={styles.recipientForm}>
          <input type="hidden" name="kind" value="recipient" />
          <label className="slv-field">Email получателя<input name="recipient" type="email" maxLength={254} required /></label>
          <label className="slv-checkbox"><input type="checkbox" required name="confirmRecipient"/><span>Подтверждаю, что вправе использовать указанный адрес электронной почты для вручения подарка.</span></label>
          <RecipientEmailSubmit />
        </form></details>}
      </section>}
      {delivery && <GiftCardDownload path={personalGiftPaths.manage(token) + "/card"} />}
      {gift.buyer_email && <details><summary>Письма и уведомления</summary><form action={emailLink.bind(null, token)}>
        <button type="submit" name="kind" value="manage" className="slv-button slv-button--secondary">Отправить ссылку управления на мой email</button>
        {delivery && <button type="submit" name="kind" value="ready" className="slv-button slv-button--secondary">Повторить письмо о вручении</button>}
        {gift.payment_status === "PAID" && <button type="submit" name="kind" value="paid" className="slv-button slv-button--secondary">Повторить письмо об оплате</button>}
      </form></details>}
      {test && editable && (
        <section style={{ marginTop: 32 }}>
          <h2 className="slv-heading-3">Тестовое вручение</h2>
          <p>Ссылка откроет сохранённую версию подарка в локальной тестовой среде. Она действует 7 дней.</p>
          <form action={handoff.bind(null, token)}><button className="slv-button slv-button--secondary" disabled={!item.ready}>Создать тестовую ссылку</button></form>
          {preview && giftTokenPattern.test(preview) && <p><Link href={personalGiftPaths.recipient(preview)} prefetch={false}>Открыть подарок получателя</Link></p>}
        </section>
      )}
    </main>
  );
}
