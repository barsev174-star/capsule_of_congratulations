import { notFound } from "next/navigation";
import { configuredBySlug } from "@/lib/personal-gifts/product-settings";
import { personalGiftDemoEnabled, personalGiftPaths } from "@/lib/personal-gifts/registry";
import { GiftRuntimeFrame } from "../../gift-runtime-frame";
import styles from "../../gift-site.module.css";

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" } as const;

export default async function GiftDemo({ params }: { params: Promise<{ slug: string }> }) {
  const product = await configuredBySlug((await params).slug);
  if (!product || !personalGiftDemoEnabled(product)) notFound();
  const scene = personalGiftPaths.runtime(product, product.runtime.scene);
  return <main><GiftRuntimeFrame slug={product.slug} entry="demo" src={scene + "?mode=demo"}
    className={styles.experience} title={product.marketing.name} /></main>;
}
