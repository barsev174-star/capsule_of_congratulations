import Image from "next/image";
import Link from "next/link";
import { getPersonalGiftActions, personalGiftPaths } from "@/lib/personal-gifts/registry";
import styles from "./gift-site.module.css";

type Product = Parameters<typeof getPersonalGiftActions>[0];

export function GiftSite({ catalog = false, children }: Readonly<{ catalog?: boolean; children: React.ReactNode }>) {
  return (
    <div className={styles.site}>
      <header className={styles.nav}>
        <Link className={styles.brand} href="/" aria-label="Slovesto, главная">slovesto<span>.</span></Link>
        <Link className={styles.catalogLink} href={catalog ? "/" : personalGiftPaths.catalog}>
          {catalog ? "Коллективные открытки" : "Личные подарки"}
        </Link>
      </header>
      <main className={styles.content}>{children}</main>
    </div>
  );
}

export function GiftProductImage({ product }: { product: Product }) {
  const { file, alt, width, height } = product.marketing.image;
  return <Image src={personalGiftPaths.runtime(product, file)} alt={alt} width={width} height={height} unoptimized />;
}

export function GiftProductActions({ product }: { product: Product }) {
  const actions = getPersonalGiftActions(product);
  return (
    <div className={styles.actions}>
      {actions.create && (
        <Link href={actions.create} prefetch={false} className={styles.button}>Создать подарок</Link>
      )}
      <Link href={actions.demo} prefetch={false} className={`${styles.button} ${actions.create ? styles.secondary : ""}`}>
        Открыть демо
      </Link>
    </div>
  );
}

export function GiftExperience({ product, mode }: { product: Product; mode: "editor" | "scene" }) {
  const document = personalGiftPaths.runtime(product, product.runtime[mode]);
  return (
    <main>
      <iframe
        className={styles.experience}
        title={mode === "editor" ? `Редактор подарка «${product.marketing.name}»` : `Демоподарок «${product.marketing.name}»`}
        src={mode === "scene" ? `${document}?mode=demo` : document}
        referrerPolicy="no-referrer"
        allow="autoplay"
      />
      <noscript>Для интерактивного подарка нужен JavaScript.</noscript>
    </main>
  );
}
