import Link from "next/link";
import { GiftProductImage } from "../podarki/gift-site";
import { formatPersonalGiftPrice, personalGiftMarketingMediaEnabled, personalGiftPaths, type PersonalGiftProduct } from "@/lib/personal-gifts/registry";
import styles from "./seasonal-gifts.module.css";

export function SeasonalGifts({ products }: { products: readonly PersonalGiftProduct[] }) {
  if (!products.length) return null;
  return (
    <section id="personal-gifts" className={styles.section} data-motion-skip aria-labelledby="personal-gifts-title">
      <div className="slv-container">
        <h2 id="personal-gifts-title" className="slv-heading-2">Личные подарки</h2>
        <div className={styles.grid}>
          {products.map((product) => (
            <article key={product.type} className={`slv-card ${styles.card}`}>
              {personalGiftMarketingMediaEnabled(product) && <GiftProductImage product={product} sizes="(max-width: 760px) calc(100vw - 48px), 420px" />}
              <div className={styles.content}>
                <h3 className="slv-heading-3">{product.marketing.name}</h3>
                <p>{product.marketing.description}</p>
                <p className={styles.terms}><strong className="slv-price">{formatPersonalGiftPrice(product)}</strong>
                  <span>Создание и предпросмотр бесплатны</span>
                </p>
                <div className={styles.actions}>
                  <Link className="slv-button slv-button--primary" href={personalGiftPaths.product(product.slug)}>Интерактивный снежный шар</Link>
                  <Link className="slv-button slv-button--secondary" href={personalGiftPaths.catalog}>Все личные подарки</Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
