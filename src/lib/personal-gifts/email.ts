import { createHmac } from "node:crypto";
import {consumePublicRateLimit} from "@/lib/security/public-rate-limit";
import { getPostgresPool } from "@/lib/db/postgres";
import { hasConfiguredEmailTransport, sendTransactionalEmail } from "@/lib/email/transport";
import { personalGiftPaths } from "./registry";
import { getPersonalGiftHandoff, giftLinks } from "./repository";

export const recipientMailEnabled = (test: boolean) =>
  process.env.NODE_ENV !== "production" || test || process.env.SLOVESTO_GIFT_RECIPIENT_MAIL === "1";
export const recipientRightsVersion = "personal-gift-recipient-address-v1";

type Delivery = "ready" | "paid" | "manage" | "recipient";
const messages = {
  ready: { subject: "Ваш подарок готов!", text: "Осталось вручить его близкому человеку. Перешлите получателю первую ссылку. Вторую сохраните для себя." },
  paid: { subject: "Подарок Slovesto оплачен", text: "Оплата подтверждена. Теперь вы можете завершить редактирование и подготовить подарок к вручению." },
  manage: { subject: "Управление подарком Slovesto", text: "Откройте подарок в кабинете. При необходимости войдите с этим адресом электронной почты." },
  recipient: { subject: "Для вас подготовили подарок в Slovesto", text: "Даритель указал этот адрес для вручения личного подарка. Открыть подарок можно по ссылке ниже. По вопросам использования адреса и для прекращения приглашений напишите на support@slovesto.ru." }
} as const;

export async function sendPersonalGiftEmail(giftId: string, kind: Delivery, options: {
  email?: string; recipient?: string; retry?: boolean; rightsVersion?: string;
} = {}) {
  if (!hasConfiguredEmailTransport()) return "unavailable";
  const pool = getPostgresPool();
  const { rows: [gift] } = await pool.query<{ buyer_email: string; payment_status: string; is_test:boolean }>(
    "SELECT buyer_email,payment_status,is_test FROM personal_gifts WHERE id=$1 AND buyer_email IS NOT NULL AND expires_at>now()",
    [giftId]
  );
  if (!gift || (options.email && gift.buyer_email !== options.email) || (kind === "paid" && gift.payment_status !== "PAID")) return "unavailable";
  const handoff = (kind === "recipient" || kind === "ready") && await getPersonalGiftHandoff(giftId, gift.buyer_email);
  if (kind === "recipient" && (!handoff || !options.recipient)) return "unavailable";
  if(kind==="recipient") {
    if (!recipientMailEnabled(gift.is_test) || options.rightsVersion !== recipientRightsVersion || options.email !== gift.buyer_email) return "unavailable";
    const address=options.recipient!.trim();
    if(address.length>254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(address)) return "unavailable";
    const key = process.env.PERSONAL_GIFT_TOKEN_SECRET;
    if (!key) return "unavailable";
    const addressKey = createHmac("sha256", key).update("recipient-mail:" + address.toLowerCase()).digest("hex");
    if ((await pool.query("SELECT 1 FROM personal_gift_email_suppressions WHERE address_key=$1", [addressKey])).rowCount) return "unavailable";
    if(!consumePublicRateLimit({scope:"gift-email-owner",clientKey:gift.buyer_email,limit:10,windowMs:86400000}).allowed) return "limited";
    if(!consumePublicRateLimit({scope:"gift-email-recipient",clientKey:address.toLowerCase(),limit:5,windowMs:86400000}).allowed) return "limited";
  }
  if (kind === "ready" && !handoff) return "unavailable";
  const claim = await pool.query(`INSERT INTO personal_gift_email_deliveries(gift_id,kind,rights_version) VALUES($1,$2,$4)
    ON CONFLICT(gift_id,kind) DO UPDATE SET last_attempt_at=now(),rights_version=EXCLUDED.rights_version
    WHERE personal_gift_email_deliveries.last_attempt_at<now()-interval '5 minutes'
      AND ($3::boolean OR personal_gift_email_deliveries.sent_at IS NULL)
    RETURNING last_attempt_at`, [giftId, kind, options.retry ?? false, kind === "recipient" ? recipientRightsVersion : null]);
  if (!claim.rowCount) return "limited";
  const path = handoff ? handoff.path : personalGiftPaths.manage(giftLinks(giftId).manage);
  const url = new URL(path, process.env.NEXT_PUBLIC_SITE_URL || "https://slovesto.ru").toString();
  const manage = new URL(personalGiftPaths.manage(giftLinks(giftId).manage), url).href;
  const links = kind === "ready" ? [["Открыть подарок получателя", url], ["Управление подарком для покупателя", manage]]
    : [[kind === "recipient" ? "Открыть подарок" : "Управление подарком", url]];
  const { subject, text } = messages[kind];
  try {
    await sendTransactionalEmail({
      to: kind === "recipient" ? options.recipient! : gift.buyer_email,
      subject, text: [text, ...links.map(([label, href]) => label + "\n" + href)].join("\n\n"),
      html: `<h1>${subject}</h1><p>${text}</p>` + links.map(([label, href]) => `<p><a href="${href}">${label}</a></p>`).join(""),
      idempotencyKey: `personal-gift-${kind}-${giftId}-${claim.rows[0].last_attempt_at.valueOf()}`
    });
    await pool.query("UPDATE personal_gift_email_deliveries SET sent_at=now() WHERE gift_id=$1 AND kind=$2", [giftId, kind]);
    return "sent";
  } catch {
    return "error";
  }
}
