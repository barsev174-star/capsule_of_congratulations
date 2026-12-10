import { configuredBySlug } from "@/lib/personal-gifts/product-settings";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatPersonalGiftPrice, getPersonalGiftActions, personalGiftCommercialHandoffEnabled, personalGiftMarketingMediaEnabled, personalGiftPaths, personalGiftPublicEnabled, personalGiftRetention } from "@/lib/personal-gifts/registry";
import { FaqSection } from "../../_home/faq-section";
import { PricingSection } from "../../_home/pricing-section";
import { createGiftLabel, GiftProductActions, GiftProductImage, GiftSite } from "../gift-site";
import { giftInsightsEnabled } from "@/lib/personal-gifts/insights";
import { ideaPath, publishedIdeaSlugs } from "@/lib/ideas/published";
import { GiftProductInsights } from "../gift-product-insights";
import { GiftVideo } from "../gift-video";
import { snowGlobeContentDescription } from "@/lib/personal-gifts/snow-globe-marketing";
import styles from "../gift-site.module.css";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await configuredBySlug((await params).slug);
  if (!product) notFound();
  const { title, seoDescription: description, image, video } = product.marketing;
  const url = personalGiftPaths.product(product.slug);
  const media = personalGiftMarketingMediaEnabled(product);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    robots: { index: personalGiftPublicEnabled(), follow: true },
    openGraph: {
      title, description, url,
      images: media ? [{ url: personalGiftPaths.marketingImage(product, image.file), alt: image.alt, width: image.width, height: image.height }]
        : ["/brand/og-default-1200x630.png"],
      videos: media ? [{ url: new URL(personalGiftPaths.runtime(product, video.file), "https://slovesto.ru").href, type: "video/mp4", width: video.width, height: video.height }] : undefined
    }
  };
}

export default async function PersonalGiftProduct({ params }: Props) {
  const product = await configuredBySlug((await params).slug);
  if (!product) notFound();
  const { marketing } = product;
  const { salesOpen, create, demo } = getPersonalGiftActions(product);
  const media = personalGiftMarketingMediaEnabled(product);
  const launchStatus = create ? "Создание и предпросмотр уже доступны." : demo ? "Пока можно открыть демоподарок." : "Редактор готовится к открытию.";
  const price = formatPersonalGiftPrice(product);
  const site = "https://slovesto.ru";
  const productUrl = new URL(personalGiftPaths.product(product.slug), site).href;
  const structuredProduct = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: marketing.name,
    description: marketing.description,
    url: productUrl,
    ...(media && { image: new URL(personalGiftPaths.marketingImage(product, marketing.image.file), site).href }),
    offers: {
      "@type": "Offer",
      url: productUrl,
      price: (product.priceKopecks / 100).toFixed(2),
      priceCurrency: "RUB",
      availability: salesOpen ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    },
  };
  const retention = `${product.settings?.months ?? personalGiftRetention.paidMonthsSincePayment} месяцев с момента оплаты`;
  const questions = [
    ...marketing.questions.slice(0, 1),
    {
      question: "Можно ли подарить шар с одним главным письмом?",
      answer: "Да. Можно написать только главное письмо, дополнить его любым количеством посланий в игрушках или заполнить от трёх до семи игрушек без главного письма. Цена во всех случаях одинакова."
    },
    {
      question: "Что можно сделать бесплатно?",
      answer: `Можно создать снежный шар и пройти весь подарок в предпросмотре, включая письма и снегопад. ${salesOpen ? `Вручение стоит ${price}, это разовый платёж.` : launchStatus}`
    },
    {
      question: "Как подарить снежный шар человеку в другом городе?",
      answer: salesOpen && personalGiftCommercialHandoffEnabled(product)
        ? "После оплаты подготовьте подарок к вручению и пришлите личную ссылку в мессенджере. Близкий человек откроет шар прямо в браузере в удобное время. Также можно скачать подарочную QR-карточку."
        : "Оплата и вручение пока недоступны."
    },
    { question: "Как долго хранится подарок?", answer: `Доступ к оплаченному подарку действует ${retention}.` },
    ...marketing.questions.slice(1).map((question) => demo ? question
      : { ...question, answer: "Снежный шар работает в браузере на компьютере и смартфоне с поддержкой WebGL 2." })
  ];
  return (
    <GiftSite product={product}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredProduct).replace(/</g, "\\u003c") }} />
      {giftInsightsEnabled() && <GiftProductInsights slug={product.slug} />}
      <section id="hero" className={`slv-container ${styles.hero} ${!media ? styles.withoutMedia : ""}`}>
        <div className={styles.heroBody}>
          <h1 className="slv-heading-1 text-balance">{marketing.headline}</h1>
          <p>{marketing.intro}</p>
          <div className={styles.heroPrice}><strong className="slv-price">{price}</strong><span>за вручение</span></div>
          <GiftProductActions product={product} />
          {create && <ul className={styles.chips} aria-label="Условия создания подарка">
            <li className="slv-chip">Создание и полный предпросмотр бесплатны</li>
            <li className="slv-chip">Без регистрации</li>
            {!salesOpen && <li className="slv-chip">Вручение пока недоступно</li>}
          </ul>}
        </div>
        {media && <div className={styles.heroArt}>
          <GiftProductImage product={product} image={marketing.heroImage} eager sizes="(max-width: 900px) calc(100vw - 32px), (max-width: 1240px) 49vw, 600px" />
        </div>}
      </section>

      <section id="how-it-works" className={`slv-container ${styles.section} ${styles.story} ${!media ? styles.withoutMedia : ""}`}>
        {media && <GiftVideo src={personalGiftPaths.runtime(product, marketing.video.file)}
          poster={personalGiftPaths.marketingImage(product, marketing.video.poster)}
          width={marketing.video.width} height={marketing.video.height} label="Как оживает снежный шар" />}
        <div>
          <h2 className="slv-heading-2">Что ждёт близкого внутри снежного шара</h2>
          <ol className={styles.moments}>
            {marketing.moments.map(({ title, text }) => <li key={title}><h3 className="slv-heading-3">{title}</h3><p>{text}</p></li>)}
          </ol>
          {demo && <Link className="slv-button slv-button--secondary" href={demo} prefetch={false}>Открыть интерактивное демо</Link>}
        </div>
      </section>

      <section className={`slv-container ${styles.section}`}>
        <h2 className="slv-heading-2">Фото и слова, в которых узнают вас</h2>
        <div className={styles.featureGrid}>
          {marketing.features.map(({ title, text, images }) => (
            <article key={title} className={`slv-card ${styles.feature}`}>
              {media && <div className={images.length > 1 ? styles.featurePair : styles.featureMedia}>
                {images.map((image, index) => images.length === 1
                  ? <GiftProductImage key={image.file} product={product} image={image} sizes="(max-width: 640px) calc(100vw - 32px), 380px" />
                  : <figure key={image.file}>
                      <GiftProductImage product={product} image={image} sizes="(max-width: 640px) 48vw, 190px" />
                      <figcaption>{index === 0 ? "Рассвет" : "Вечер"}</figcaption>
                    </figure>)}
              </div>}
              <div className={styles.featureBody}><h3 className="slv-heading-3">{title}</h3><p>{text}</p></div>
            </article>
          ))}
        </div>
        <p className={styles.guide}>
          <Link href={ideaPath(publishedIdeaSlugs.newYearPhoto)} prefetch={false}>Как сделать новогоднюю открытку с фото и своими пожеланиями</Link>
        </p>
      </section>

      <PricingSection compact content={{
        title: "Сначала посмотрите, каким получился подарок",
        description: "Создание и полный предпросмотр бесплатны. Оплата нужна только перед вручением.",
        price,
        before: {
          description: snowGlobeContentDescription,
          features: [
            "Создание без регистрации",
            "Личная фотография и надпись", "Выбор атмосферы", "Полный интерактивный предпросмотр"
          ]
        },
        after: {
          description: "Один платёж открывает все возможности вручения.",
          features: [
            "Подготовка подарка к вручению", "Персональная ссылка получателя", "Скачиваемая подарочная QR-карточка",
            "Все послания, анимации и звуковые эффекты", "Неограниченное количество просмотров в течение срока хранения",
            `Доступ в течение ${retention}`
          ]
        },
        action: create && <Link className="slv-button slv-button--primary" href={create} prefetch={false}>{createGiftLabel}</Link>,
        actionHint: salesOpen
          ? "Все настройки входят в стоимость подарка."
          : `Оплата и вручение пока недоступны. ${launchStatus}`
      }} />

      <section className={`slv-container ${styles.section} ${styles.steps}`}>
        <h2 className="slv-heading-2">Как создать и отправить снежный шар</h2>
        <ol>
          <li className="slv-card"><h3 className="slv-heading-3">Оформите подарок</h3><p>Напишите, для кого шар, и выберите атмосферу.</p></li>
          <li className="slv-card"><h3 className="slv-heading-3">Наполните подарок</h3><p>Напишите главное письмо, спрячьте послания в игрушках или сделайте и то и другое.</p></li>
          <li className="slv-card"><h3 className="slv-heading-3">Посмотрите результат</h3><p>Пройдите весь подарок в бесплатном предпросмотре.</p></li>
          <li className="slv-card"><h3 className="slv-heading-3">Оплатите и вручите</h3><p>{salesOpen
            ? "Отправьте личную ссылку или подарочную QR-карточку."
            : "После открытия продаж подарок можно будет вручить по ссылке или QR-карточке."}</p></li>
        </ol>
      </section>

      <FaqSection compact title="Частые вопросы о снежном шаре" items={questions.map(({ question, answer }) => [question, answer])} />

      <section className={`slv-container ${styles.section} ${styles.closing}`}>
        <h2 className="slv-heading-2 text-balance">Подарите близкому человеку немного волшебства</h2>
        <GiftProductActions product={product} />
      </section>
    </GiftSite>
  );
}
