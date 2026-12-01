import type { Metadata } from "next";
import Link from "next/link";
import { listPersonalGiftProducts, personalGiftPaths } from "@/lib/personal-gifts/registry";
import { GiftProductImage, GiftSite } from "./gift-site";
import styles from "./gift-site.module.css";

const description = "Интерактивные подарки Slovesto, которые можно оформить для одного близкого человека.";

export function generateMetadata(): Metadata {
  const visible = listPersonalGiftProducts();
  const product = visible[0];
  return {
    title: { absolute: "Личные интерактивные подарки — Slovesto" },
    description,
    alternates: { canonical: personalGiftPaths.catalog },
    robots: { index: visible.some((gift) => gift.availability !== "local-preview"), follow: true },
    openGraph: {
      title: "Личные подарки Slovesto",
      description,
      url: personalGiftPaths.catalog,
      images: product ? [personalGiftPaths.runtime(product, product.marketing.image.file)] : []
    }
  };
}

export default function PersonalGiftCatalog() {
  return (
    <GiftSite catalog>
      <section className={styles.intro}>
        <h1>Личные подарки</h1>
        <p>Интерактивные подарки, которые можно оформить для одного близкого человека.</p>
      </section>
      <div className={styles.catalogGrid}>
        {listPersonalGiftProducts().map((product) => (
          <article className={styles.card} key={product.type}>
            <GiftProductImage product={product} />
            <div className={styles.cardBody}>
              <h2>{product.marketing.name}</h2>
              <p>{product.marketing.description}</p>
              <Link className={styles.button} href={personalGiftPaths.product(product.slug)}>О подарке</Link>
            </div>
          </article>
        ))}
      </div>
    </GiftSite>
  );
}
