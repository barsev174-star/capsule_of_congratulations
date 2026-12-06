import { notFound } from "next/navigation";
import { findPersonalGiftRecipient } from "@/lib/personal-gifts/repository";
import { getPersonalGiftTemplate, personalGiftPaths } from "@/lib/personal-gifts/registry";
import styles from "../../podarki/gift-site.module.css";

export default async function GiftRecipient({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const gift = await findPersonalGiftRecipient(token);
  const product = gift && getPersonalGiftTemplate(gift.product_type, gift.template_version);
  if (!product) notFound();
  const recipientCredit = process.env.SLOVESTO_GIFT_RECIPIENT_CREDIT === "1" ? "?credit=1" : "";
  return <main><iframe key={token} className={styles.experience} title="Личный подарок Slovesto" referrerPolicy="no-referrer"
    allow="autoplay" src={personalGiftPaths.runtime(product, product.runtime.scene) + recipientCredit + "#recipient=" + encodeURIComponent(token)} /></main>;
}
