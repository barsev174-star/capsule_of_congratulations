import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requestOrganizerAccess } from "@/lib/organizer/service";
import { getOrganizerSession } from "@/lib/organizer/session";
import { personalGiftCreateEnabled, personalGiftPaths } from "@/lib/personal-gifts/registry";
import { LocalVerificationLink } from "./local-verification-link";
import {
  findPersonalGift, giftGuestCookie, giftSnapshot, giftTokenPattern, isGiftOwner,
  personalGiftServerEnabled, publishPersonalGiftTest, testGiftHandoffEnabled
} from "@/lib/personal-gifts/repository";

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ status?: string; preview?: string }> };

async function readManage(token: string) {
  if (!personalGiftServerEnabled() || !personalGiftCreateEnabled()) notFound();
  const [session, jar] = await Promise.all([getOrganizerSession(), cookies()]);
  const gift = await findPersonalGift(token, "manage", session?.email);
  if (!gift) notFound();
  const guest = jar.get(giftGuestCookie)?.value;
  return { gift, email: session?.email, guest, owner: isGiftOwner(gift, session?.email, guest) };
}

async function claim(token: string, form: FormData) {
  "use server";
  const { gift, owner } = await readManage(token);
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!owner || gift.buyer_email || String(form.get("website") ?? "")) notFound();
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

const statusText = {
  email: "Укажите действующий email.",
  sent: "Отправили одноразовую ссылку. Она действует 15 минут.",
  limited: "Ссылку уже отправляли несколько раз. Попробуйте позже.",
  error: "Не удалось отправить письмо. Попробуйте ещё раз.",
  unavailable: "Сохраните готовый подарок в редакторе и повторите попытку."
} as const;

export default async function ManageGift({ params, searchParams }: Props) {
  const { token } = await params;
  const { gift, owner } = await readManage(token);
  const { status, preview } = await searchParams;
  const item = giftSnapshot(gift);
  const test = testGiftHandoffEnabled() && owner;
  return (
    <main className="slv-container" style={{ paddingBlock: 36, color: "var(--slv-text)" }}>
      <h1 className="slv-heading-1">Управление подарком</h1>
      <p>Черновик хранится до {gift.expires_at.toLocaleDateString("ru-RU")}.</p>
      {status && Object.hasOwn(statusText, status) && <p role="status">{statusText[status as keyof typeof statusText]}</p>}
      {status === "sent" && test && <p><LocalVerificationLink /></p>}
      <p><Link className="slv-button slv-button--primary" referrerPolicy="no-referrer" href={personalGiftPaths.edit(item.edit)} prefetch={false}>Продолжить редактирование</Link></p>
      {gift.buyer_email ? <p>Доступ закреплён за вашим аккаунтом. <Link href="/account">Мои подарки</Link></p> : owner && (
        <form action={claim.bind(null, token)} style={{ maxWidth: 380 }}>
          <label className="slv-field">Email для восстановления доступа<input name="email" type="email" maxLength={254} required autoComplete="email" /></label>
          <input name="website" tabIndex={-1} autoComplete="off" hidden />
          <p>Подтвердите адрес, чтобы открывать подарок в кабинете и редактировать с другого устройства.</p>
          <button className="slv-button slv-button--secondary" type="submit">Отправить ссылку</button>
        </form>
      )}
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
