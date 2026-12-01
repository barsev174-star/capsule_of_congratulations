import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPersonalGiftActions, getPersonalGiftProduct, personalGiftPaths } from "@/lib/personal-gifts/registry";
import { GiftProductActions, GiftProductImage, GiftSite } from "../gift-site";
import styles from "../gift-site.module.css";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = getPersonalGiftProduct((await params).slug);
  if (!product) notFound();
  const { title, description, image, video } = product.marketing;
  const url = personalGiftPaths.product(product.slug);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    robots: { index: product.availability !== "local-preview", follow: true },
    openGraph: {
      title, description, url,
      images: [{ url: personalGiftPaths.runtime(product, image.file), alt: image.alt, width: image.width, height: image.height }],
      videos: [{ url: personalGiftPaths.runtime(product, video), type: "video/mp4" }]
    }
  };
}

export default async function PersonalGiftProduct({ params }: Props) {
  const product = getPersonalGiftProduct((await params).slug);
  if (!product) notFound();
  const { marketing } = product;
  const price = new Intl.NumberFormat("ru-RU", {
    style: "currency", currency: "RUB", maximumFractionDigits: 2, minimumFractionDigits: 0
  }).format(product.priceKopecks / 100);
  return (
    <GiftSite>
      <section className={styles.hero}>
        <div className={styles.heroBody}>
          <h1>{marketing.name}</h1>
          <p>{marketing.description}</p>
          <ul className={styles.features}>
            {marketing.features.map((feature) => <li key={feature}>{feature}</li>)}
          </ul>
          <GiftProductActions product={product} />
          <p>{getPersonalGiftActions(product).salesOpen ? `${price} · все возможности включены` : "Редактор и полный предпросмотр доступны бесплатно. Продажи ещё закрыты."}</p>
        </div>
        <GiftProductImage product={product} />
      </section>
      <section className={styles.video}>
        <h2>Как выглядит финал</h2>
        <video aria-label="Демонстрация финала без звука" controls playsInline muted preload="none"
          src={personalGiftPaths.runtime(product, marketing.video)}
          poster={personalGiftPaths.runtime(product, marketing.image.file)}
        />
      </section>
    </GiftSite>
  );
}
