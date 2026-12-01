import { notFound } from "next/navigation";
import { findPersonalGiftRecipient, testGiftHandoffEnabled } from "@/lib/personal-gifts/repository";
import { getPersonalGiftTemplate, personalGiftPaths } from "@/lib/personal-gifts/registry";
import styles from "../../podarki/gift-site.module.css";

export default async function GiftRecipient({ params }: { params: Promise<{ token: string }> }) {
  if (!testGiftHandoffEnabled()) notFound();
  const { token } = await params;
  const gift = await findPersonalGiftRecipient(token);
  const product = gift && getPersonalGiftTemplate(gift.product_type, gift.template_version);
  if (!product) notFound();
  return <main><iframe className={styles.experience} title="Личный подарок Slovesto" referrerPolicy="no-referrer"
    allow="autoplay" src={personalGiftPaths.runtime(product, product.runtime.scene) + "#recipient=" + token} /></main>;
}
