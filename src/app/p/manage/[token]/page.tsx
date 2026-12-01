import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requestOrganizerAccess } from "@/lib/organizer/service";
import { getOrganizerSession } from "@/lib/organizer/session";
import {
  formatPersonalGiftPrice, getPersonalGiftTemplate, personalGiftCheckoutEnabled, personalGiftCommercialHandoffEnabled,
  personalGiftCreateEnabled, personalGiftPaths
} from "@/lib/personal-gifts/registry";
import { createPersonalGiftCheckout, PersonalGiftPaymentError } from "@/lib/personal-gifts/payments";
import { sendPersonalGiftEmail } from "@/lib/personal-gifts/email";
import { logger } from "@/lib/logger";
import { LocalVerificationLink } from "./local-verification-link";
import { CopyGiftLink } from "./copy-gift-link";
import {
  findPersonalGift, getPersonalGiftHandoff, giftGuestCookie, giftSnapshot, giftTokenPattern,
  personalGiftServerEnabled, publishPersonalGift, publishPersonalGiftTest, testGiftHandoffEnabled
} from "@/lib/personal-gifts/repository";

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ status?: string; preview?: string }> };

async function readManage(token: string) {
  if (!personalGiftServerEnabled() || !personalGiftCreateEnabled()) notFound();
  const [session, jar] = await Promise.all([getOrganizerSession(), cookies()]);
  const guest = jar.get(giftGuestCookie)?.value;
  const gift = await findPersonalGift(token, "manage", session?.email, guest);
  const product = gift && getPersonalGiftTemplate(gift.product_type, gift.template_version);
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
  let status = "sent";
  let devAccessUrl: string | undefined;
  try {
    const result = await requestOrganizerAccess(email, { claimPersonalGiftId: gift.id });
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
  if (!email || !gift.buyer_email || !personalGiftCheckoutEnabled(product)) notFound();
  let url: string;
  try {
    url = await createPersonalGiftCheckout({
      giftId: gift.id, product, email, offerAccepted: form.get("offer") === "on", privacyAccepted: form.get("privacy") === "on"
    });
  } catch (error) {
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
  redirect(personalGiftPaths.manage(token) + (recipient ? "?status=published" : "?status=unavailable"));
}

async function emailLink(token: string, form: FormData) {
  "use server";
  const { gift, email } = await readManage(token);
  if (!email || gift.buyer_email !== email) notFound();
  const kind = form.get("kind");
  if (kind !== "manage" && kind !== "recipient" && kind !== "paid") notFound();
  const recipient = String(form.get("recipient") ?? "").trim();
  if (kind === "recipient" && (recipient.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient))) {
    redirect(personalGiftPaths.manage(token) + "?status=email");
  }
  const status = await sendPersonalGiftEmail(gift.id, kind, { email, recipient, retry: true }).catch(() => "error");
  redirect(personalGiftPaths.manage(token) + "?status=" + (status === "sent" ? "delivered" : status));
}

const statusText = {
  email: "Укажите действующий email.",
  sent: "Отправили одноразовую ссылку. Она действует 15 минут.",
  limited: "Ссылку уже отправляли несколько раз. Попробуйте позже.",
  error: "Не удалось отправить письмо. Попробуйте ещё раз.",
  unavailable: "Действие сейчас недоступно. Проверьте состояние подарка.",
  checkout: "Проверьте готовность подарка и подтверждение условий оплаты.",
  published: "Подарок готов к вручению. Скопируйте ссылку получателя.",
  delivered: "Письмо отправлено."
} as const;

export default async function ManageGift({ params, searchParams }: Props) {
  const { token } = await params;
  const { gift, product, email } = await readManage(token);
  const { status, preview } = await searchParams;
  const item = giftSnapshot(gift);
  const test = testGiftHandoffEnabled();
  const editable = gift.publication_status === "DRAFT" && ["UNPAID", "PAID"].includes(gift.payment_status);
  const canCheckout = gift.payment_status === "UNPAID" && personalGiftCheckoutEnabled(product);
  const canPublish = gift.payment_status === "PAID" && editable && personalGiftCommercialHandoffEnabled(product);
  const delivery = email && gift.publication_status === "PUBLISHED" && await getPersonalGiftHandoff(gift.id, email);
  return (
    <main className="slv-container" style={{ paddingBlock: 36, color: "var(--slv-text)" }}>
      <h1 className="slv-heading-1">Управление подарком</h1>
      <p>Подарок хранится до {gift.expires_at.toLocaleDateString("ru-RU")}.</p>
      {gift.payment_status === "PAID" && <p>Оплата подтверждена</p>}
      {gift.payment_status === "REFUNDED" && <p>Средства возвращены</p>}
      {gift.payment_status === "REVOKED" && <p>Доступ к вручению отозван</p>}
      {status && Object.hasOwn(statusText, status) && (status !== "published" || delivery)
        && <p role="status">{statusText[status as keyof typeof statusText]}</p>}
      {status === "sent" && test && <p><LocalVerificationLink /></p>}
      {editable && <p><Link className="slv-button slv-button--secondary" referrerPolicy="no-referrer" href={personalGiftPaths.edit(item.edit)} prefetch={false}>Продолжить редактирование</Link></p>}
      {gift.buyer_email ? <p>Доступ закреплён за вашим аккаунтом. <Link href="/account">Мои подарки</Link></p> : (
        <form action={claim.bind(null, token)} style={{ maxWidth: 380 }}>
          <label className="slv-field">Email для восстановления доступа<input name="email" type="email" maxLength={254} required autoComplete="email" /></label>
          <input name="website" tabIndex={-1} autoComplete="off" hidden />
          <p>Подтвердите адрес, чтобы открывать подарок в кабинете и редактировать с другого устройства.</p>
          <button className="slv-button slv-button--secondary" type="submit">Отправить ссылку</button>
        </form>
      )}
      {canCheckout && <section style={{ marginBlock: 24 }}>
        <h2 className="slv-heading-3">Оплата подарка</h2>
        {!gift.buyer_email ? <p>Подтвердите email выше, чтобы перейти к оплате.</p> : !item.ready
          ? <p>Заполните обязательные поля, добавьте главное письмо или не менее трёх посланий в игрушках и сохраните подарок.</p> :
          <form action={checkout.bind(null, token)}>
            <p><label><input name="offer" type="checkbox" required /> Принимаю <Link href="/p/payment/terms">условия покупки личного подарка</Link> и <Link href="/refunds">правила возврата</Link></label></p>
            <p><label><input name="privacy" type="checkbox" required /> Принимаю <Link href="/privacy">политику обработки данных</Link></label></p>
            <button type="submit" className="slv-button slv-button--primary">Оплатить · {formatPersonalGiftPrice(product)}</button>
          </form>}
      </section>}
      {canPublish && <section style={{ marginBlock: 24 }}>
        <h2 className="slv-heading-3">Вручение</h2>
        <form action={publish.bind(null, token)}>
          <p>После подготовки подарка к вручению изменить его содержимое будет нельзя. Убедитесь, что всё готово.</p>
          <p><label><input name="confirm" type="checkbox" required /> Подтверждаю, что подарок готов</label></p>
          <button type="submit" className="slv-button slv-button--primary" disabled={!item.ready}>Подготовить к вручению</button>
        </form>
      </section>}
      {delivery && <section style={{ marginBlock: 24 }}>
        <h2 className="slv-heading-3">Подарок готов к вручению</h2>
        <p><Link prefetch={false} href={delivery.path}>Открыть ссылку получателя</Link></p>
        <CopyGiftLink path={delivery.path} />
        <form action={emailLink.bind(null, token)} style={{ marginBlock: 16, maxWidth: 380 }}>
          <input type="hidden" name="kind" value="recipient" />
          <label className="slv-field">Email получателя<input name="recipient" type="email" maxLength={254} required /></label>
          <button type="submit" className="slv-button slv-button--secondary">Отправить ссылку получателю</button>
        </form>
      </section>}
      {gift.buyer_email && <form action={emailLink.bind(null, token)}>
        <button type="submit" name="kind" value="manage" className="slv-button slv-button--secondary">Отправить ссылку управления на мой email</button>
        {gift.payment_status === "PAID" && <button type="submit" name="kind" value="paid" className="slv-button slv-button--secondary">Повторить письмо об оплате</button>}
      </form>}
      {test && (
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
