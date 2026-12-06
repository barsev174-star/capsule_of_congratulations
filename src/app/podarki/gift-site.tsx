import Image from "next/image";
import Link from "next/link";
import { HomeHeader } from "../_home/header";
import { HomeFooter } from "../_home/footer";
import { getPersonalGiftActions, personalGiftPaths } from "@/lib/personal-gifts/registry";
import { GiftRuntimeFrame } from "./gift-runtime-frame";
import styles from "./gift-site.module.css";

type Product = Parameters<typeof getPersonalGiftActions>[0];

export function GiftSite({ product, children }: Readonly<{ product?: Product; children: React.ReactNode }>) {
  const actions = product && getPersonalGiftActions(product);
  const navigation = actions ? {
    items: [
      { href: personalGiftPaths.catalog, label: "Личные подарки" },
      { href: "#how-it-works", label: "Как это работает" },
      { href: "#price", label: "Стоимость" },
      { href: "#faq", label: "FAQ" }
    ],
    action: actions.create
      ? { href: actions.create, label: "Создать подарок" }
      : actions.demo ? { href: actions.demo, label: "Открыть демо" }
        : { href: personalGiftPaths.catalog, label: "Личные подарки" }
  } : {
    items: [
      { href: "/", label: "Коллективные открытки" },
      { href: "#catalog", label: "Личные подарки" }
    ],
    action: { href: "/account", label: "Мои подарки" }
  };
  return (
    <div className={styles.site}>
      <HomeHeader product={navigation} />
      <main>{children}</main>
      <HomeFooter />
    </div>
  );
}

export function GiftProductImage({ product, image = product.marketing.image, eager = false, sizes }: {
  product: Product; image?: Product["marketing"]["image"]; eager?: boolean; sizes?: string
}) {
  const { file, alt, width, height } = image;
  return <Image src={personalGiftPaths.marketingImage(product, file)} alt={alt} width={width} height={height}
    sizes={sizes} loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : undefined} />;
}

export const createGiftLabel = "Создать подарок бесплатно";
export const demoGiftLabel = "Посмотреть, как это выглядит";

export function GiftProductActions({ product }: { product: Product }) {
  const actions = getPersonalGiftActions(product);
  return (
    <div className={styles.actions}>
      {actions.create && (
        <Link href={actions.create} prefetch={false} className="slv-button slv-button--primary">{createGiftLabel}</Link>
      )}
      {actions.demo && <Link href={actions.demo} prefetch={false} className={`slv-button ${actions.create ? "slv-button--secondary" : "slv-button--primary"}`}>
        {demoGiftLabel}
      </Link>}
    </div>
  );
}

export function GiftEditor({ product, server }: { product: Product; server?: string }) {
  const document = personalGiftPaths.runtime(product, product.runtime.editor);
  return (
    <main>
      <GiftRuntimeFrame
        key={server ?? document}
        className={styles.experience}
        slug={product.slug} entry="editor" token={server === "new" ? undefined : server}
        title={`Редактор подарка «${product.marketing.name}»`}
        src={server ? `${document}#server=${encodeURIComponent(server)}` : document}
      />
      <noscript>Для интерактивного подарка нужен JavaScript.</noscript>
    </main>
  );
}
