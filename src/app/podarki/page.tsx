import { configuredCatalog } from "@/lib/personal-gifts/product-settings";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatPersonalGiftPrice, personalGiftMarketingMediaEnabled, personalGiftPaths, personalGiftPublicEnabled } from "@/lib/personal-gifts/registry";
import { GiftProductImage, GiftSite } from "./gift-site";
import styles from "./gift-site.module.css";

const description = "Оформите цифровой подарок с фотографией и личными посланиями. Бесплатно посмотрите результат и вручите по ссылке или QR-карточке.";
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const visible = (await configuredCatalog());
  const product = visible[0];
  return {
    title: { absolute: "Личные интерактивные подарки онлайн — Slovesto" },
    description,
    alternates: { canonical: personalGiftPaths.catalog },
    robots: { index: personalGiftPublicEnabled(), follow: true },
    openGraph: {
      title: "Личные подарки Slovesto",
      description,
      url: personalGiftPaths.catalog,
      images: product && personalGiftMarketingMediaEnabled(product) ? [personalGiftPaths.marketingImage(product, product.marketing.image.file)] : ["/brand/og-default-1200x630.png"]
    }
  };
}

export default async function PersonalGiftCatalog() {
  const products = (await configuredCatalog());
  if (!products.length) notFound();
  return (
    <GiftSite>
      <section className={`slv-container ${styles.intro}`}>
        <h1 className="slv-heading-1">Интерактивные подарки для близких</h1>
        <p>{description}</p>
      </section>
      <section id="catalog" aria-label="Каталог личных подарков" className={`slv-container ${styles.catalogGrid}`}>
        {products.map((product, index) => (
          <article className="slv-card" key={product.type}>
            <Link className={styles.catalogCard} href={personalGiftPaths.product(product.slug)} aria-label={`Открыть страницу подарка «${product.marketing.name}»`}>
              {personalGiftMarketingMediaEnabled(product) && <GiftProductImage product={product} eager={index === 0} sizes="(max-width: 640px) calc(100vw - 32px), (max-width: 900px) 48vw, (max-width: 1240px) 32vw, 400px" />}
              <div className={styles.cardBody}>
              <h2 className="slv-heading-3">{product.marketing.name}</h2>
              <p>{product.marketing.description}</p>
              <strong className={styles.cardPrice}>{formatPersonalGiftPrice(product)}</strong>
              <span className={styles.cardMore}>Посмотреть снежный шар <span aria-hidden="true">→</span></span>
              </div>
            </Link>
          </article>
        ))}
      </section>
    </GiftSite>
  );
}
