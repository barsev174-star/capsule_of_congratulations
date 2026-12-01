import Image from "next/image";
import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-logo";
import { getPersonalGiftActions, personalGiftPaths } from "@/lib/personal-gifts/registry";
import styles from "./gift-site.module.css";

type Product = Parameters<typeof getPersonalGiftActions>[0];

export function GiftSite({ catalog = false, children }: Readonly<{ catalog?: boolean; children: React.ReactNode }>) {
  return (
    <div className={styles.site}>
      <header className={styles.nav}>
        <Link className={styles.brand} href="/" aria-label="Slovesto, главная"><BrandLogo variant="product" /></Link>
        <Link className={styles.catalogLink} href={catalog ? "/" : personalGiftPaths.catalog}>
          {catalog ? "Коллективные открытки" : "Личные подарки"}
        </Link>
      </header>
      <main className={styles.content}>{children}</main>
    </div>
  );
}

export function GiftProductImage({ product, image = product.marketing.image, eager = false }: {
  product: Product; image?: Product["marketing"]["image"]; eager?: boolean
}) {
  const { file, alt, width, height } = image;
  return <Image src={personalGiftPaths.runtime(product, file)} alt={alt} width={width} height={height}
    loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : "auto"} unoptimized />;
}

export function GiftProductActions({ product }: { product: Product }) {
  const actions = getPersonalGiftActions(product);
  return (
    <div className={styles.actions}>
      {actions.create && (
        <Link href={actions.create} prefetch={false} className={styles.button}>Создать свой подарок</Link>
      )}
      <Link href={actions.demo} prefetch={false} className={`${styles.button} ${actions.create ? styles.secondary : ""}`}>
        Попробовать демоподарок
      </Link>
    </div>
  );
}

export function GiftEditor({ product }: { product: Product }) {
  const document = personalGiftPaths.runtime(product, product.runtime.editor);
  return (
    <main>
      <iframe
        className={styles.experience}
        title={`Редактор подарка «${product.marketing.name}»`}
        src={document}
        referrerPolicy="no-referrer"
        allow="autoplay"
      />
      <noscript>Для интерактивного подарка нужен JavaScript.</noscript>
    </main>
  );
}
