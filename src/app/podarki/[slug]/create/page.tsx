import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPersonalGiftActions, getPersonalGiftProduct } from "@/lib/personal-gifts/registry";
import { GiftEditor } from "../../gift-site";
import { personalGiftServerEnabled } from "@/lib/personal-gifts/repository";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = getPersonalGiftProduct((await params).slug);
  if (!product || !getPersonalGiftActions(product).create) notFound();
  return { title: `Создать подарок «${product.marketing.name}»`, robots: { index: false, follow: false } };
}

export default async function CreateGift({ params }: Props) {
  const product = getPersonalGiftProduct((await params).slug);
  if (!product || !getPersonalGiftActions(product).create) notFound();
  return <GiftEditor product={product} server={personalGiftServerEnabled() ? "new" : undefined} />;
}
