import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPersonalGiftProduct } from "@/lib/personal-gifts/registry";
import { GiftExperience } from "../../gift-site";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = getPersonalGiftProduct((await params).slug);
  if (!product) notFound();
  return { title: `Демо подарка «${product.marketing.name}»`, robots: { index: false, follow: false } };
}

export default async function GiftDemo({ params }: Props) {
  const product = getPersonalGiftProduct((await params).slug);
  if (!product) notFound();
  return <GiftExperience product={product} mode="scene" />;
}
